import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  detectExitImpact,
  detectPoolAwareExitImpact,
  estimateExitImpact,
  estimateMultiPoolExitImpact,
  estimatePoolExitImpact,
  poolModelForDex,
} from "../src/lib/signals/exit-impact";
import { exitPool, makeInput } from "./fixtures";

const QUOTE_TS = "2026-12-09T06:00:00.000Z";

describe("exit-impact (constant-product estimate)", () => {
  it("estimates the constant-product payout correctly", () => {
    // Reserve $1,000,000 (liquidity $2,000,000 / 2), sell $100,000:
    // received = 1,000,000 * 100,000 / 1,100,000 = 90,909.09
    // impact = 100,000 / 1,100,000 = 9.0909%
    const { receivedUsd, impactPct } = estimateExitImpact(2_000_000, 100_000);
    assert.ok(Math.abs(receivedUsd - 90909.09) < 0.01);
    assert.ok(Math.abs(impactPct - 9.0909) < 0.001);
  });

  it("flags selling 1% of supply at >20% impact as high", () => {
    // 1% of 10M tokens @ $1 = $100,000 sell into $6,300 liquidity:
    // reserve $3,150 → impact = 100,000 / 103,150 ≈ 96.9%
    const { findings } = detectExitImpact(makeInput({ liquidityUsd: 6_300 }));
    const f = findings.find((x) => x.id === "exit-impact-severe");
    assert.ok(f && f.severity === "high");
    assert.ok(f.uncertainty.includes("Estimate only"));
    assert.ok(f.evidence.some((e) => e.label.includes("Selling 1% of supply")));
  });

  it("flags a 5% sell at >20% impact as watch", () => {
    // 5% sell = $500,000 into $200,000 liquidity (reserve $100,000):
    // impact = 500,000 / 600,000 ≈ 83% — wait, 1% sell = $100,000 into
    // reserve $100,000 → impact 50% > 20%, so this is "severe".
    // Use liquidity $1,000,000 instead: 1% sell $100k, reserve $500k →
    // impact 16.7% (not severe); 5% sell $500k → impact 50% (watch).
    const { findings } = detectExitImpact(makeInput({ liquidityUsd: 1_000_000 }));
    assert.ok(findings.some((x) => x.id === "exit-impact-high" && x.severity === "watch"));
  });

  it("reports info when exit impact is modest", () => {
    const { findings } = detectExitImpact(makeInput()); // liquidity $20M
    const f = findings.find((x) => x.id === "exit-impact-modest");
    assert.ok(f && f.severity === "info");
    // 1% sell $100k into reserve $10M → impact ≈ 1.0%
    assert.ok(f.summary.includes("1.0%"));
  });

  it("labels every finding as an estimate, never a prediction", () => {
    const { findings } = detectExitImpact(makeInput());
    for (const f of findings) {
      assert.ok(f.uncertainty.includes("not a prediction"), f.id);
    }
  });

  it("omits the check and says why when liquidity is missing", () => {
    const { findings, unavailable } = detectExitImpact(makeInput({ liquidityUsd: null }));
    assert.equal(findings.length, 0);
    assert.ok(unavailable.some((u) => u.includes("Liquidity was not reported")));
  });

  it("omits the check and says why when decimals are missing", () => {
    const { findings, unavailable } = detectExitImpact(makeInput({ decimals: null }));
    assert.equal(findings.length, 0);
    assert.ok(unavailable.some((u) => u.includes("decimals were not reported")));
  });

  it("is deterministic", () => {
    const input = makeInput({ liquidityUsd: 6_300 });
    assert.deepEqual(detectExitImpact(input), detectExitImpact(input));
  });
});

describe("poolModelForDex", () => {
  it("classifies constant-product AMMs", () => {
    assert.equal(poolModelForDex("raydium"), "constant-product");
    assert.equal(poolModelForDex("pumpswap"), "constant-product");
    assert.equal(poolModelForDex("RAYDIUM"), "constant-product");
  });

  it("classifies concentrated-liquidity venues as unsupported", () => {
    for (const dex of ["raydium-clmm", "orca", "orca-whirlpool", "meteora", "meteora-dlmm"]) {
      assert.equal(poolModelForDex(dex), "concentrated-liquidity", dex);
    }
  });

  it("treats unknown and missing DEX ids as unknown, never assumed", () => {
    assert.equal(poolModelForDex("some-new-dex"), "unknown");
    assert.equal(poolModelForDex(null), "unknown");
    assert.equal(poolModelForDex(undefined), "unknown");
  });
});

describe("estimatePoolExitImpact (single pool)", () => {
  it("matches the constant-product maths with no fee", () => {
    // Reserve $2,000,000 → quote-side reserve $1,000,000; sell $100,000.
    const est = estimatePoolExitImpact(exitPool({ feePct: null }), 100_000);
    assert.equal(est.status, "ok");
    assert.ok(Math.abs((est.receivedUsd ?? 0) - 90909.09) < 0.01);
    assert.ok(Math.abs((est.impactPct ?? 0) - 9.0909) < 0.001);
    assert.equal(est.feeUsd, 0);
  });

  it("charges the reported fee on the input before the pool maths", () => {
    // Fee 0.25% on $100,000 = $250; $99,750 enters a $1,000,000 reserve.
    const est = estimatePoolExitImpact(exitPool({ feePct: 0.25 }), 100_000);
    assert.equal(est.status, "ok");
    assert.equal(est.feeUsd, 250);
    const expected = (1_000_000 * 99_750) / 1_099_750;
    assert.ok(Math.abs((est.receivedUsd ?? 0) - expected) < 0.01);
    assert.ok((est.impactPct ?? 0) < 9.0909, "fees reduce the effective sell");
  });

  it("warns when the fee was not reported", () => {
    const est = estimatePoolExitImpact(exitPool({ feePct: null }), 100_000);
    assert.ok(est.warnings?.some((w) => w.includes("Fee not reported")));
  });

  it("missing reserves → unavailable with a reason, never a number", () => {
    const est = estimatePoolExitImpact(exitPool({ reserveUsd: null }), 100_000);
    assert.equal(est.status, "unavailable");
    assert.ok(est.reason?.includes("did not report reserves"));
    assert.equal(est.receivedUsd, undefined);
  });

  it("zero reserves → unavailable", () => {
    const est = estimatePoolExitImpact(exitPool({ reserveUsd: 0 }), 100_000);
    assert.equal(est.status, "unavailable");
    assert.ok(est.reason?.includes("zero reserves"));
  });

  it("unsupported pool model → unavailable with a reason", () => {
    const est = estimatePoolExitImpact(
      exitPool({ dexId: "raydium-clmm", reserveUsd: 5_000_000 }),
      100_000,
    );
    assert.equal(est.status, "unavailable");
    assert.ok(est.reason?.includes("concentrated-liquidity"));
    assert.ok(est.reason?.includes("constant-product estimate does not apply"));
  });

  it("unknown pool model → unavailable, the model is not assumed", () => {
    const est = estimatePoolExitImpact(
      exitPool({ dexId: "brand-new-dex", reserveUsd: 5_000_000 }),
      100_000,
    );
    assert.equal(est.status, "unavailable");
    assert.ok(est.reason?.includes("unrecognised pool model"));
  });

  it("large trade sizes: a sell above the quote-side reserve warns but still estimates", () => {
    // Sell $3,000,000 into a $2,000,000 pool (quote reserve $1,000,000).
    const est = estimatePoolExitImpact(exitPool({ feePct: null }), 3_000_000);
    assert.equal(est.status, "ok");
    assert.ok(Math.abs((est.receivedUsd ?? 0) - 750_000) < 0.01);
    assert.ok(Math.abs((est.impactPct ?? 0) - 75) < 0.001);
    assert.ok(est.warnings?.some((w) => w.includes("exceeds this pool's quote-side reserve")));
  });
});

describe("estimateMultiPoolExitImpact (multiple pools)", () => {
  it("splits the sell by reserve, aggregates honestly, and reports coverage", () => {
    const pools = [
      exitPool({ poolAddress: "PoolA111111111111111111111111111111111111", reserveUsd: 2_000_000, feePct: 0.25 }),
      exitPool({ poolAddress: "PoolB111111111111111111111111111111111111", reserveUsd: 1_000_000, feePct: null }),
      exitPool({ poolAddress: "PoolC111111111111111111111111111111111111", dexId: "raydium-clmm", reserveUsd: 5_000_000, feePct: null }),
      exitPool({ poolAddress: "PoolD111111111111111111111111111111111111", reserveUsd: null, feePct: null }),
    ];
    const est = estimateMultiPoolExitImpact(pools, 300_000, QUOTE_TS);
    // Usable reserves $3M of $8M reported → 37.5% coverage.
    assert.ok(Math.abs((est.coveragePct ?? 0) - 37.5) < 0.001);
    assert.equal(est.coveredReserveUsd, 3_000_000);
    assert.equal(est.totalReserveUsd, 8_000_000);
    assert.equal(est.pools.length, 4);
    assert.equal(est.pools.filter((p) => p.status === "ok").length, 2);
    assert.ok(est.pools[2].reason?.includes("concentrated-liquidity"));
    assert.ok(est.pools[3].reason?.includes("did not report reserves"));
    // Split 2:1 → A $200,000 (fee $500), B $100,000 (no fee).
    assert.equal(est.feesTotalUsd, 500);
    assert.equal(est.feesKnown, true);
    const expectedReceived =
      (1_000_000 * 199_500) / 1_199_500 + (500_000 * 100_000) / 600_000;
    assert.ok(Math.abs(est.totalReceivedUsd - expectedReceived) < 0.01);
    assert.ok(est.aggregateImpactPct > 0 && est.aggregateImpactPct < 20);
    assert.equal(est.quoteTimestamp, QUOTE_TS);
    assert.ok(est.assumptions.includes("not a guaranteed execution price"));
    assert.ok(est.warnings.some((w) => w.includes("Route covers only 37.5%")));
  });

  it("a single pool is the same as the per-pool estimate", () => {
    const pools = [exitPool({ reserveUsd: 2_000_000, feePct: null })];
    const multi = estimateMultiPoolExitImpact(pools, 100_000, QUOTE_TS);
    const single = estimatePoolExitImpact(pools[0], 100_000);
    assert.equal(multi.totalReceivedUsd, single.receivedUsd);
    assert.ok(Math.abs(multi.aggregateImpactPct - (single.impactPct ?? 0)) < 0.001);
    assert.equal(multi.coveragePct, 100);
  });

  it("no usable pools → aggregate covers nothing, with reasons", () => {
    const est = estimateMultiPoolExitImpact(
      [exitPool({ dexId: "orca-whirlpool", reserveUsd: 5_000_000, feePct: null })],
      100_000,
      QUOTE_TS,
    );
    assert.equal(est.totalReceivedUsd, 0);
    assert.equal(est.coveragePct, 0);
    assert.ok(est.warnings.some((w) => w.includes("No pool could be estimated")));
  });
});

describe("detectPoolAwareExitImpact", () => {
  const deepPools = [
    exitPool({ poolAddress: "PoolA111111111111111111111111111111111111", reserveUsd: 20_000_000, feePct: 0.25 }),
    exitPool({ poolAddress: "PoolB111111111111111111111111111111111111", reserveUsd: 10_000_000, feePct: null }),
  ];

  it("reports info with a per-pool breakdown when exits are modest", () => {
    const { findings, unavailable } = detectPoolAwareExitImpact(makeInput(), deepPools, QUOTE_TS);
    assert.equal(unavailable.length, 0);
    const f = findings.find((x) => x.id === "exit-pool-modest");
    assert.ok(f && f.severity === "info");
    // 1% sell $100k split 2:1 across $20M/$10M pools → ≈ 0.8% aggregate impact.
    assert.ok(f.summary.includes("0.8%"), f.summary);
    assert.ok(f.evidence.some((e) => e.label === "Quote timestamp (reserves as of)" && e.value === QUOTE_TS));
    assert.ok(f.evidence.some((e) => e.label === "Route coverage" && e.value.includes("100.0%")));
    assert.ok(f.evidence.some((e) => e.label === "Fees"));
    assert.ok(f.evidence.some((e) => e.label.includes("PoolA111")));
    assert.ok(f.uncertainty.includes("not a guaranteed execution price"));
    assert.ok(f.uncertainty.includes("no route quotes were compared"));
  });

  it("flags a 1% sell at >20% impact as high", () => {
    const thin = [exitPool({ reserveUsd: 6_300, feePct: null })];
    const { findings } = detectPoolAwareExitImpact(makeInput(), thin, QUOTE_TS);
    const f = findings.find((x) => x.id === "exit-pool-severe");
    assert.ok(f && f.severity === "high");
  });

  it("omits the check and says why when no pool data is supplied", () => {
    const { findings, unavailable } = detectPoolAwareExitImpact(makeInput(), [], QUOTE_TS);
    assert.equal(findings.length, 0);
    assert.ok(unavailable.some((u) => u.includes("No pool-level reserve data")));
    const { findings: f2, unavailable: u2 } = detectPoolAwareExitImpact(makeInput(), null, QUOTE_TS);
    assert.equal(f2.length, 0);
    assert.ok(u2.some((u) => u.includes("No pool-level reserve data")));
  });

  it("omits the check and gives per-pool reasons when no pool can be modelled", () => {
    const { findings, unavailable } = detectPoolAwareExitImpact(
      makeInput(),
      [exitPool({ dexId: "orca-whirlpool", reserveUsd: 5_000_000, feePct: null })],
      QUOTE_TS,
    );
    assert.equal(findings.length, 0);
    assert.ok(unavailable.some((u) => u.includes("concentrated-liquidity")));
    assert.ok(unavailable.some((u) => u.includes("No pool could be modelled")));
  });

  it("is deterministic", () => {
    const input = makeInput();
    assert.deepEqual(
      detectPoolAwareExitImpact(input, deepPools, QUOTE_TS),
      detectPoolAwareExitImpact(input, deepPools, QUOTE_TS),
    );
  });
});
