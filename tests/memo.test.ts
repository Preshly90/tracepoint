import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildMemo, METHODOLOGY_VERSION, REPORT_VERSION } from "../src/lib/memo";
import { fingerprintMemo } from "../src/lib/proof";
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

  it("never claims revoked when the authority state is unknown", () => {
    const memo = buildMemo({
      token: baseToken(),
      chart: [],
      onchain: baseOnchain({
        mintAuthority: null,
        freezeAuthority: null,
        mintAuthorityState: { status: "unknown", reason: "RPC failed." },
        freezeAuthorityState: { status: "unknown", reason: "RPC failed." },
        topHolders: [],
      }),
      findings: [],
      unavailable: ["Mint authority state could not be verified."],
      generatedAt: "2026-12-08T05:00:00.000Z",
    });
    const section = memo.sections.find((s) => s.id === "holders-authority");
    assert.ok(section, "holders-authority section must exist");
    const text = section.paragraphs.join(" ");
    assert.ok(text.includes("could not be verified"), "unknown mint authority must be worded as unverified");
    assert.ok(!text.includes("Mint authority is revoked"), "must never claim revoked on unknown");
    assert.ok(!text.includes("Freeze authority is not set"), "must never claim not set on unknown");
    assert.ok(!text.includes("Freeze authority is revoked"), "must never claim revoked on unknown");
    const mintFig = section.figures.find((f) => f.label === "Mint authority");
    assert.equal(mintFig?.value, "unknown — could not be verified");
    const freezeFig = section.figures.find((f) => f.label === "Freeze authority");
    assert.equal(freezeFig?.value, "unknown — could not be verified");
  });

  it("renders verified revoked and active states distinctly", () => {
    const revoked = buildMemo({
      token: baseToken(),
      chart: [],
      onchain: baseOnchain({
        mintAuthority: null,
        freezeAuthority: null,
        mintAuthorityState: { status: "revoked" },
        freezeAuthorityState: { status: "revoked" },
      }),
      findings: [],
      unavailable: [],
      generatedAt: "2026-12-08T05:00:00.000Z",
    });
    const revokedSection = revoked.sections.find((s) => s.id === "holders-authority");
    assert.ok(revokedSection?.paragraphs.join(" ").includes("Mint authority is revoked"));
    assert.ok(revokedSection?.paragraphs.join(" ").includes("Freeze authority is revoked"));
    assert.equal(
      revokedSection?.figures.find((f) => f.label === "Mint authority")?.value,
      "revoked (verified)",
    );

    const active = buildMemo({
      token: baseToken(),
      chart: [],
      onchain: baseOnchain({
        mintAuthority: "MintAuth11111111111111111111111111111111",
        freezeAuthority: "FreezeAuth111111111111111111111111111111",
        mintAuthorityState: { status: "active", address: "MintAuth11111111111111111111111111111111" },
        freezeAuthorityState: { status: "active", address: "FreezeAuth111111111111111111111111111111" },
      }),
      findings: [],
      unavailable: [],
      generatedAt: "2026-12-08T05:00:00.000Z",
    });
    const activeSection = active.sections.find((s) => s.id === "holders-authority");
    assert.ok(activeSection?.paragraphs.join(" ").includes("Mint authority is still active"));
    assert.ok(activeSection?.paragraphs.join(" ").includes("Freeze authority is still active"));
    assert.equal(
      activeSection?.figures.find((f) => f.label === "Mint authority")?.value,
      "MintAuth11111111111111111111111111111111",
    );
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

describe("memo report payload (spec §6 — fingerprint coverage)", () => {
  function build(generatedAt = "2026-12-08T05:00:00.000Z") {
    return buildMemo({
      token: baseToken(),
      chart: [],
      onchain: baseOnchain(),
      findings: [],
      unavailable: [],
      generatedAt,
    });
  }

  it("carries report version, methodology version and generation time", () => {
    const memo = build();
    assert.equal(memo.version, REPORT_VERSION);
    assert.equal(memo.version, 1);
    assert.equal(memo.methodologyVersion, METHODOLOGY_VERSION);
    assert.equal(memo.methodologyVersion, "1.1.0");
    assert.equal(memo.generatedAt, "2026-12-08T05:00:00.000Z");
  });

  it("carries evidence references with data-source capture times", () => {
    const memo = build();
    assert.ok(memo.evidence.length >= 2, "expected at least coingecko + solscan refs");
    const sources = memo.evidence.map((e) => e.source).sort();
    assert.deepEqual(sources, ["coingecko", "solscan"]);
    for (const entry of memo.evidence) {
      assert.ok(entry.url, `evidence ${entry.source} must carry a URL`);
      // Captured at the data-source retrieval time, never invented.
      assert.equal(entry.capturedAt, "2026-12-08T05:00:00.000Z");
    }
    const cg = memo.evidence.find((e) => e.source === "coingecko");
    assert.equal(cg?.url, "https://www.coingecko.com/en/coins/test-token");
  });

  it("uses supplied evidence as-is when the caller passes it", () => {
    const supplied = [
      { source: "CoinGecko token page", url: "https://example.invalid/cg", capturedAt: "2026-12-08T04:59:00.000Z" },
      { source: "Solscan token account", url: null, capturedAt: "2026-12-08T04:59:30.000Z" },
    ];
    const memo = buildMemo({
      token: baseToken(),
      chart: [],
      onchain: baseOnchain(),
      findings: [],
      unavailable: [],
      generatedAt: "2026-12-08T05:00:00.000Z",
      evidence: supplied,
    });
    assert.deepEqual(memo.evidence, supplied);
  });

  it("fingerprints identically for identical builds, differently when a covered field changes", async () => {
    const fp = await fingerprintMemo(build());
    assert.equal(fp, await fingerprintMemo(build()));
    // A different capture time is different content.
    assert.notEqual(fp, await fingerprintMemo(build("2026-12-08T05:00:01.000Z")));
  });
});
