import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { detectPriceLiquidityDivergence } from "../src/lib/signals/price-liquidity-divergence";
import { liquiditySeries, makeInput } from "./fixtures";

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
});
