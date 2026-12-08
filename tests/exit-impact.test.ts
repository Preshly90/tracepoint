import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { detectExitImpact, estimateExitImpact } from "../src/lib/signals/exit-impact";
import { makeInput } from "./fixtures";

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
