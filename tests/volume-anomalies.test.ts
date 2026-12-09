import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { detectVolumeAnomalies } from "../src/lib/signals/volume-anomalies";
import { dailySeries, flatVolumeSeries, makeInput } from "./fixtures";

const DAY_MS = 86_400_000;

describe("volume-anomalies", () => {
  it("flags a >3x volume spike vs the 7-day median as high", () => {
    const { findings } = detectVolumeAnomalies(
      makeInput({ volume24hUsd: 400_000 }, {}, { volume: flatVolumeSeries(400_000) }),
    );
    const spike = findings.find((f) => f.id === "vol-spike-vs-median");
    assert.ok(spike && spike.severity === "high");
    assert.ok(spike.evidence.some((e) => e.label === "Volume / 7-day median" && e.value === "4.00x"));
  });

  it("flags a 2–3x volume elevation as watch", () => {
    const { findings } = detectVolumeAnomalies(
      makeInput({ volume24hUsd: 250_000 }, {}, { volume: flatVolumeSeries(250_000) }),
    );
    assert.ok(findings.some((f) => f.id === "vol-elevated-vs-median" && f.severity === "watch"));
  });

  it("flags a volume drought (<0.25x median) as watch", () => {
    const { findings } = detectVolumeAnomalies(
      makeInput({ volume24hUsd: 10_000 }, {}, { volume: flatVolumeSeries(10_000) }),
    );
    assert.ok(findings.some((f) => f.id === "vol-drought-vs-median" && f.severity === "watch"));
  });

  it("flags 24h volume above the whole market cap as high", () => {
    const { findings } = detectVolumeAnomalies(makeInput({ volume24hUsd: 12_000_000 }));
    assert.ok(findings.some((f) => f.id === "vol-turnover-extreme" && f.severity === "high"));
  });

  it("flags near-dormant volume (<0.1% of mcap) as watch", () => {
    const { findings } = detectVolumeAnomalies(makeInput({ volume24hUsd: 5_000 }));
    assert.ok(findings.some((f) => f.id === "vol-dormant" && f.severity === "watch"));
  });

  it("raises nothing when volume matches its median and mcap ratio is ordinary", () => {
    const { findings } = detectVolumeAnomalies(
      makeInput({ volume24hUsd: 100_000 }, {}, { volume: flatVolumeSeries(100_000) }),
    );
    assert.equal(findings.length, 0);
  });

  it("omits everything and says why when volume is missing", () => {
    const { findings, unavailable } = detectVolumeAnomalies(makeInput({ volume24hUsd: null }));
    assert.equal(findings.length, 0);
    assert.ok(unavailable.some((u) => u.includes("24h volume was not reported")));
  });

  it("is deterministic", () => {
    const input = makeInput({ volume24hUsd: 400_000 }, {}, { volume: flatVolumeSeries(400_000) });
    assert.deepEqual(detectVolumeAnomalies(input), detectVolumeAnomalies(input));
  });

  it("sparse series: 3 daily points cannot support a 7-day median check", () => {
    const { findings, unavailable } = detectVolumeAnomalies(
      makeInput({ volume24hUsd: 400_000 }, {}, { volume: dailySeries([100_000, 100_000, 400_000]) }),
    );
    assert.ok(!findings.some((f) => f.id === "vol-spike-vs-median"));
    assert.ok(unavailable.some((u) => u.includes("only 3 usable points")));
  });

  it("stale series: a series ending 5 days ago does not run the median check", () => {
    const { findings, unavailable } = detectVolumeAnomalies(
      makeInput({ volume24hUsd: 400_000 }, {}, { volume: dailySeries([100_000, 100_000, 100_000, 100_000, 100_000, 100_000, 100_000, 400_000], 5 * DAY_MS) }),
    );
    assert.ok(!findings.some((f) => f.id === "vol-spike-vs-median"));
    assert.ok(unavailable.some((u) => u.includes("stale")));
  });

  it("zero/negative values: a negative day is dropped and the median still runs", () => {
    // 9 days, one negative dropped → 8 usable points, prior-week median 100k.
    const { findings } = detectVolumeAnomalies(
      makeInput({ volume24hUsd: 400_000 }, {}, {
        volume: dailySeries([100_000, 100_000, -50, 100_000, 100_000, 100_000, 100_000, 100_000, 400_000]),
      }),
    );
    const spike = findings.find((f) => f.id === "vol-spike-vs-median");
    assert.ok(spike && spike.severity === "high");
  });

  it("zero/negative values: an all-zero series cannot run the median check", () => {
    const { findings, unavailable } = detectVolumeAnomalies(
      makeInput({ volume24hUsd: 0 }, {}, { volume: dailySeries([0, 0, 0, 0, 0, 0, 0, 0]) }),
    );
    assert.ok(!findings.some((f) => f.id.includes("median")));
    assert.ok(unavailable.some((u) => u.includes("all zeros")));
  });

  it("mismatched timestamps: unsorted points are aligned before the median is read", () => {
    const series = flatVolumeSeries(400_000);
    const shuffled = [series[7], series[0], series[4], series[2], series[6], series[1], series[5], series[3]];
    const { findings } = detectVolumeAnomalies(
      makeInput({ volume24hUsd: 400_000 }, {}, { volume: shuffled }),
    );
    assert.ok(findings.some((f) => f.id === "vol-spike-vs-median"));
  });
});
