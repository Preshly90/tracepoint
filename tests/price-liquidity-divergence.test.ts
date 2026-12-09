import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { detectPriceLiquidityDivergence } from "../src/lib/signals/price-liquidity-divergence";
import { dailySeries, liquiditySeries, makeInput } from "./fixtures";

const DAY_MS = 86_400_000;

describe("price-liquidity-divergence", () => {
  it("flags price up >=20% while liquidity down >=15% as high", () => {
    const { findings } = detectPriceLiquidityDivergence(
      makeInput({ priceChange24h: 38 }, {}, { liquidity: liquiditySeries(100_000, 80_000) }),
    );
    const div = findings.find((f) => f.id === "div-price-up-liq-down");
    assert.ok(div && div.severity === "high");
    assert.ok(div.evidence.some((e) => e.label === "Price change (24h)" && e.value === "+38.0%"));
    assert.ok(div.evidence.some((e) => e.label === "Liquidity change" && e.value === "-20.0%"));
  });

  it("flags a milder price-up / liquidity-down move as watch", () => {
    const { findings } = detectPriceLiquidityDivergence(
      makeInput({ priceChange24h: 12 }, {}, { liquidity: liquiditySeries(100_000, 92_000) }),
    );
    assert.ok(findings.some((f) => f.id === "div-price-up-liq-down-mild" && f.severity === "watch"));
  });

  it("flags price down >=20% while liquidity grows as watch", () => {
    const { findings } = detectPriceLiquidityDivergence(
      makeInput({ priceChange24h: -25 }, {}, { liquidity: liquiditySeries(100_000, 120_000) }),
    );
    assert.ok(findings.some((f) => f.id === "div-price-down-liq-up" && f.severity === "watch"));
  });

  it("raises nothing when price and liquidity move together", () => {
    const { findings } = detectPriceLiquidityDivergence(
      makeInput({ priceChange24h: 5 }, {}, { liquidity: liquiditySeries(100_000, 105_000) }),
    );
    assert.equal(findings.length, 0);
  });

  it("falls back to the 7d price change when 24h is missing", () => {
    const { findings } = detectPriceLiquidityDivergence(
      makeInput({ priceChange24h: null, priceChange7d: 30 }, {}, { liquidity: liquiditySeries(100_000, 80_000) }),
    );
    const div = findings.find((f) => f.id === "div-price-up-liq-down");
    assert.ok(div && div.severity === "high");
    assert.ok(div.evidence.some((e) => e.label === "Price change (7d)"));
  });

  it("omits the check and says why when there is no liquidity series", () => {
    const { findings, unavailable } = detectPriceLiquidityDivergence(makeInput());
    assert.equal(findings.length, 0);
    assert.ok(unavailable.some((u) => u.includes("No liquidity history")));
  });

  it("omits the check and says why when no price change is reported", () => {
    const { findings, unavailable } = detectPriceLiquidityDivergence(
      makeInput({ priceChange24h: null, priceChange7d: null }, {}, { liquidity: liquiditySeries(100_000, 80_000) }),
    );
    assert.equal(findings.length, 0);
    assert.ok(unavailable.some((u) => u.includes("Neither a 24h nor a 7d price change")));
  });

  it("is deterministic", () => {
    const input = makeInput({ priceChange24h: 38 }, {}, { liquidity: liquiditySeries(100_000, 80_000) });
    assert.deepEqual(detectPriceLiquidityDivergence(input), detectPriceLiquidityDivergence(input));
  });

  it("sparse series: a single point cannot support a divergence finding", () => {
    const { findings, unavailable } = detectPriceLiquidityDivergence(
      makeInput({ priceChange24h: 38 }, {}, { liquidity: dailySeries([100_000]) }),
    );
    assert.equal(findings.length, 0);
    assert.ok(unavailable.some((u) => u.includes("only 1 usable point")));
  });

  it("stale series: a series ending 5 days ago does not run the divergence check", () => {
    const { findings, unavailable } = detectPriceLiquidityDivergence(
      makeInput({ priceChange24h: 38 }, {}, { liquidity: dailySeries([100_000, 80_000], 5 * DAY_MS) }),
    );
    assert.equal(findings.length, 0);
    assert.ok(unavailable.some((u) => u.includes("stale")));
  });

  it("zero/negative values: a series starting at zero cannot compute a change", () => {
    const { findings, unavailable } = detectPriceLiquidityDivergence(
      makeInput({ priceChange24h: 38 }, {}, { liquidity: dailySeries([0, 100_000]) }),
    );
    assert.equal(findings.length, 0);
    assert.ok(unavailable.some((u) => u.includes("starts at zero")));
  });

  it("zero/negative values: negative points are dropped, the check runs on the rest", () => {
    const { findings } = detectPriceLiquidityDivergence(
      makeInput({ priceChange24h: 38 }, {}, {
        liquidity: dailySeries([100_000, -5, 90_000, 80_000]),
      }),
    );
    // Cleaned first→last is 100k → 80k (-20%) with price +38%: high divergence.
    assert.ok(findings.some((f) => f.id === "div-price-up-liq-down"));
  });

  it("mismatched timestamps: unsorted points are aligned before the change is read", () => {
    const series = dailySeries([100_000, 95_000, 90_000, 85_000, 80_000]);
    const shuffled = [series[4], series[0], series[3], series[1], series[2]];
    const { findings } = detectPriceLiquidityDivergence(
      makeInput({ priceChange24h: 38 }, {}, { liquidity: shuffled }),
    );
    assert.ok(findings.some((f) => f.id === "div-price-up-liq-down"));
  });
});
