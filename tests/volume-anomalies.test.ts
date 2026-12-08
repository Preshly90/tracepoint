import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { detectVolumeAnomalies } from "../src/lib/signals/volume-anomalies";
import { flatVolumeSeries, makeInput } from "./fixtures";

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
});
