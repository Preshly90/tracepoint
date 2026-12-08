import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildMemo } from "../src/lib/memo";
import { runAllSignals } from "../src/lib/signals/index";
import { buildFixtureInvestigation } from "../src/lib/data-source";
import { baseOnchain, baseToken, makeInput } from "./fixtures";

describe("memo builder", () => {
  it("builds all six sections with sourced figures", () => {
    const input = makeInput();
    const { findings, unavailable } = runAllSignals(input);
    const memo = buildMemo({
      token: input.token,
      chart: [],
      onchain: input.onchain,
      findings,
      unavailable,
      generatedAt: "2026-12-08T05:00:00.000Z",
    });
    assert.deepEqual(
      memo.sections.map((s) => s.id),
      ["overview", "price-action", "liquidity-health", "holders-authority", "red-flags", "verdict"],
    );
    const overview = memo.sections[0];
    assert.ok(overview.figures.length >= 5);
    for (const fig of overview.figures) {
      assert.ok(fig.sourceUrl, `figure ${fig.label} must carry a source`);
    }
    assert.ok(memo.disclaimer.includes("not financial advice"));
    assert.ok(memo.verdict.text.length > 0);
  });

  it("is deterministic given the same inputs", () => {
    const build = () =>
      buildMemo({
        token: baseToken(),
        chart: [],
        onchain: baseOnchain(),
        findings: runAllSignals(makeInput()).findings,
        unavailable: [],
        generatedAt: "2026-12-08T05:00:00.000Z",
      });
    assert.deepEqual(build(), build());
  });

  it("verdict is high when two or more high findings exist", () => {
    const fixture = buildFixtureInvestigation("FIXT", "2026-12-08T05:00:00.000Z");
    const { findings, unavailable } = runAllSignals({
      token: fixture.token,
      chart: fixture.chart,
      onchain: fixture.onchain,
      series: { volume: fixture.volumeSeries ?? undefined, liquidity: fixture.liquiditySeries ?? undefined },
    });
    const highs = findings.filter((f) => f.severity === "high");
    assert.ok(highs.length >= 2, `expected >=2 highs, got ${highs.length}: ${highs.map((f) => f.id).join(", ")}`);
    const memo = buildMemo({
      token: fixture.token,
      chart: fixture.chart,
      onchain: fixture.onchain,
      findings,
      unavailable,
      generatedAt: "2026-12-08T05:00:00.000Z",
    });
    assert.equal(memo.verdict.level, "high");
    assert.ok(memo.verdict.text.includes("not a claim that the token is a scam"));
  });

  it("verdict is low when nothing fires and says data gaps exist", () => {
    const input = makeInput();
    const { findings } = runAllSignals(input);
    assert.ok(!findings.some((f) => f.severity === "high" || f.severity === "watch"));
    const memo = buildMemo({
      token: input.token,
      chart: [],
      onchain: input.onchain,
      findings,
      unavailable: ["No liquidity history was available."],
      generatedAt: "2026-12-08T05:00:00.000Z",
    });
    assert.equal(memo.verdict.level, "low");
  });

  it("writes 'unavailable' instead of inventing a figure", () => {
    const memo = buildMemo({
      token: baseToken({ priceUsd: null, marketCapUsd: null, volume24hUsd: null, liquidityUsd: null }),
      chart: [],
      onchain: baseOnchain({ topHolders: [] }),
      findings: [],
      unavailable: ["Liquidity was not reported."],
      generatedAt: "2026-12-08T05:00:00.000Z",
    });
    const overview = memo.sections[0];
    assert.ok(overview.figures.some((f) => f.label === "Price (USD)" && f.value === "unavailable"));
    assert.ok(overview.figures.some((f) => f.label === "Market cap" && f.value === "unavailable"));
    assert.ok(memo.sections[3].paragraphs.some((p) => p.includes("No holder data was available")));
  });

  it("the fixture investigation raises findings in every signal family", () => {
    const fixture = buildFixtureInvestigation("FIXT", "2026-12-08T05:00:00.000Z");
    const { findings } = runAllSignals({
      token: fixture.token,
      chart: fixture.chart,
      onchain: fixture.onchain,
      series: { volume: fixture.volumeSeries ?? undefined, liquidity: fixture.liquiditySeries ?? undefined },
    });
    const ids = findings.map((f) => f.id);
    assert.ok(ids.includes("liq-thin-vs-mcap"), "liquidity family");
    assert.ok(ids.includes("vol-spike-vs-median"), "volume family");
    assert.ok(ids.includes("div-price-up-liq-down"), "divergence family");
    assert.ok(ids.includes("exit-impact-severe"), "exit-impact family");
    assert.ok(ids.includes("auth-mint-active"), "holder/authority family");
  });
});
