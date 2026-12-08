import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { detectLiquidityDeterioration } from "../src/lib/signals/liquidity-deterioration";
import { liquiditySeries, makeInput } from "./fixtures";

describe("liquidity-deterioration", () => {
  it("flags thin liquidity vs market cap as high", () => {
    const { findings, unavailable } = detectLiquidityDeterioration(
      makeInput({ liquidityUsd: 100_000, marketCapUsd: 10_000_000 }),
    );
    assert.equal(unavailable.length, 1); // no liquidity series
    const thin = findings.find((f) => f.id === "liq-thin-vs-mcap");
    assert.ok(thin, "expected liq-thin-vs-mcap finding");
    assert.equal(thin.severity, "high");
    assert.ok(thin.evidence.some((e) => e.label === "Liquidity / market cap" && e.value === "1.00%"));
    assert.ok(thin.uncertainty.length > 0);
  });

  it("flags absolute liquidity under $10k as high even without a market cap", () => {
    const { findings } = detectLiquidityDeterioration(
      makeInput({ liquidityUsd: 5_000, marketCapUsd: null }),
    );
    assert.ok(findings.some((f) => f.id === "liq-absolute-thin" && f.severity === "high"));
  });

  it("reports a watch for a modest 2–10% ratio", () => {
    const { findings } = detectLiquidityDeterioration(
      makeInput({ liquidityUsd: 500_000, marketCapUsd: 10_000_000 }),
    );
    assert.ok(findings.some((f) => f.id === "liq-watch-vs-mcap" && f.severity === "watch"));
  });

  it("reports info when depth is adequate (>= 10%)", () => {
    const { findings } = detectLiquidityDeterioration(makeInput());
    assert.ok(findings.some((f) => f.id === "liq-depth-adequate" && f.severity === "info"));
  });

  it("flags a >30% liquidity fall over the series as high", () => {
    const { findings } = detectLiquidityDeterioration(
      makeInput({}, {}, { liquidity: liquiditySeries(100_000, 60_000) }),
    );
    const trend = findings.find((f) => f.id === "liq-trend-falling-fast");
    assert.ok(trend && trend.severity === "high");
    assert.ok(trend.summary.includes("-40.0%"));
  });

  it("flags a 15–30% liquidity fall as watch", () => {
    const { findings } = detectLiquidityDeterioration(
      makeInput({}, {}, { liquidity: liquiditySeries(100_000, 80_000) }),
    );
    assert.ok(findings.some((f) => f.id === "liq-trend-falling" && f.severity === "watch"));
  });

  it("omits the ratio check and says why when liquidity is missing", () => {
    const { findings, unavailable } = detectLiquidityDeterioration(makeInput({ liquidityUsd: null }));
    assert.equal(findings.length, 0);
    assert.ok(unavailable.some((u) => u.includes("Liquidity (USD) was not reported")));
  });

  it("is deterministic: same input, same output", () => {
    const input = makeInput({ liquidityUsd: 100_000 }, {}, { liquidity: liquiditySeries(100_000, 60_000) });
    assert.deepEqual(detectLiquidityDeterioration(input), detectLiquidityDeterioration(input));
  });
});
