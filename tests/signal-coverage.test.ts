import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { assessCoverage, runAllSignals } from "../src/lib/signals/index";
import { flatVolumeSeries, liquiditySeries, makeInput } from "./fixtures";

describe("coverage verdicts (runAllSignals)", () => {
  it("reports adequate when every check ran", () => {
    const input = makeInput(
      {},
      {},
      {
        volume: flatVolumeSeries(),
        liquidity: liquiditySeries(10_000_000, 9_000_000),
      },
    );
    const { coverage } = runAllSignals(input);
    assert.equal(coverage.coverage, "adequate");
    assert.equal(coverage.checksCompleted.length, 5);
    assert.deepEqual(coverage.checksSkipped, []);
    assert.deepEqual(coverage.wouldImprove, []);
    assert.deepEqual(coverage.checksAttempted, [
      "liquidity-deterioration",
      "volume-anomalies",
      "price-liquidity-divergence",
      "exit-impact",
      "holder-authority",
    ]);
  });

  it("reports partial when some checks ran, including a key check", () => {
    // Liquidity snapshot present, but no series: divergence cannot run.
    const input = makeInput({}, {}, { volume: flatVolumeSeries() });
    const { coverage } = runAllSignals(input);
    assert.equal(coverage.coverage, "partial");
    assert.ok(coverage.checksCompleted.includes("liquidity-deterioration"));
    assert.ok(coverage.checksCompleted.includes("exit-impact"));
    assert.ok(coverage.checksCompleted.includes("holder-authority"));
    const skipped = coverage.checksSkipped.find(
      (s) => s.check === "price-liquidity-divergence",
    );
    assert.ok(skipped, "divergence should be skipped without a liquidity series");
    assert.ok(skipped.reason.length > 0);
    assert.ok(
      coverage.wouldImprove.some((w) => w.includes("liquidity history")),
      "wouldImprove should name the missing liquidity history",
    );
  });

  it("reports insufficient when no check ran", () => {
    const input = makeInput(
      {
        priceUsd: null,
        marketCapUsd: null,
        fdvUsd: null,
        volume24hUsd: null,
        liquidityUsd: null,
        priceChange24h: null,
        priceChange7d: null,
        priceChange30d: null,
        totalSupply: null,
      },
      {
        mintAuthorityState: { status: "unknown", reason: "RPC failed." },
        freezeAuthorityState: { status: "unknown", reason: "RPC failed." },
        topHolders: [],
      },
      {},
    );
    const { coverage, findings, unavailable } = runAllSignals(input);
    assert.equal(coverage.coverage, "insufficient");
    assert.deepEqual(coverage.checksCompleted, []);
    assert.equal(coverage.checksSkipped.length, 5);
    assert.equal(coverage.wouldImprove.length, 5);
    // No reassuring verdict: no findings at all, and every skip is recorded.
    assert.equal(findings.length, 0);
    assert.ok(unavailable.length > 0);
  });

  it("reports insufficient when only non-key checks ran", () => {
    // Volume + divergence can run, but holder/liquidity/exit cannot:
    // no key check ran, so the verdict is insufficient, not partial.
    const input = makeInput(
      {
        priceUsd: null,
        marketCapUsd: null,
        liquidityUsd: null,
        volume24hUsd: 500_000,
        priceChange24h: 30,
        totalSupply: null,
      },
      {
        mintAuthorityState: { status: "unknown", reason: "RPC failed." },
        freezeAuthorityState: { status: "unknown", reason: "RPC failed." },
        topHolders: [],
      },
      {
        volume: flatVolumeSeries(),
        liquidity: liquiditySeries(10_000_000, 6_000_000),
      },
    );
    const { coverage } = runAllSignals(input);
    assert.equal(coverage.coverage, "insufficient");
    assert.ok(coverage.checksCompleted.includes("volume-anomalies"));
    assert.ok(coverage.checksCompleted.includes("price-liquidity-divergence"));
    assert.ok(!coverage.checksCompleted.includes("holder-authority"));
    assert.ok(!coverage.checksCompleted.includes("liquidity-deterioration"));
    assert.ok(!coverage.checksCompleted.includes("exit-impact"));
  });

  it("is deterministic", () => {
    const input = makeInput({}, {}, { volume: flatVolumeSeries() });
    assert.deepEqual(runAllSignals(input), runAllSignals(input));
  });
});

describe("assessCoverage", () => {
  it("adequate only when all checks ran", () => {
    const all = assessCoverage([
      { checkId: "a", ran: true },
      { checkId: "b", ran: true },
    ]);
    assert.equal(all.coverage, "adequate");
  });

  it("insufficient when nothing ran", () => {
    const none = assessCoverage([
      { checkId: "holder-authority", ran: false, skippedReason: "RPC down." },
      { checkId: "liquidity-deterioration", ran: false },
    ]);
    assert.equal(none.coverage, "insufficient");
    assert.equal(none.checksSkipped[0]?.reason, "RPC down.");
    assert.equal(none.checksCompleted.length, 0);
  });
});
