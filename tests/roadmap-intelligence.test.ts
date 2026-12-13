/**
 * Roadmap §4.1/§4.3/§4.4/§4.5/§4.6 unit tests: snapshot collector,
 * relationship edges, Jupiter quote parsing, detector outcomes and
 * case grouping. All offline fixtures — no network.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { PoolInfo } from "../src/lib/coingecko";
import {
  clearSnapshotStore,
  recordPoolSnapshots,
  summariseSnapshots,
  SNAPSHOT_MIN_CAPTURES,
} from "../src/lib/snapshots";
import { buildRelationships } from "../src/lib/relationships";
import { parseJupiterQuote, getJupiterQuote } from "../src/lib/jupiter";
import { DETECTOR_SPECS, detectorSpec } from "../src/lib/signals/specs";
import {
  addCaseItem,
  buildCaseExport,
  clearCaseStore,
  createCase,
  validateCaseItem,
} from "../src/lib/cases";
import type { OnChainInfo } from "../src/lib/signals/types";

const MINT = "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3";
const POOL_A = "7qbRF6YsyGuLUVs6Y1q64bdVrfe4ZcUUz1JRdoVNUJnm";
const POOL_B = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";

function pool(address: string, reserveUsd: number): PoolInfo {
  return {
    address,
    name: "PYTH / SOL",
    dexId: "raydium",
    reserveUsd,
    volume24hUsd: 1000,
    feePct: 0.25,
    baseTokenPriceUsd: null,
    poolCreatedAt: null,
    sourceUrl: `https://www.geckoterminal.com/solana/pools/${address}`,
  };
}

test("snapshots: empty store reports no history, never fabricated", () => {
  clearSnapshotStore();
  const s = summariseSnapshots(MINT);
  assert.equal(s.snapshotCount, 0);
  assert.equal(s.confidence, "none");
  assert.equal(s.migrationReady, false);
  assert.match(s.note, /No liquidity snapshots/);
});

test("snapshots: sparse history is low-confidence with migration figures withheld", () => {
  clearSnapshotStore();
  const t0 = Date.now() - 2 * 60 * 60 * 1000;
  recordPoolSnapshots(MINT, [pool(POOL_A, 100_000)], new Date(t0).toISOString());
  recordPoolSnapshots(MINT, [pool(POOL_A, 90_000)], new Date(t0 + 2 * 60 * 60 * 1000).toISOString());
  const s = summariseSnapshots(MINT);
  assert.equal(s.snapshotCount, 2);
  assert.equal(s.confidence, "low");
  assert.equal(s.migrationReady, false);
  assert.equal(s.perPool[0]?.changePct, null);
  assert.match(s.note, /Sparse history/);
});

test("snapshots: repeat collection inside a minute is deduplicated", () => {
  clearSnapshotStore();
  const t0 = Date.now() - 60 * 1000;
  const first = recordPoolSnapshots(MINT, [pool(POOL_A, 100_000)], new Date(t0).toISOString());
  const second = recordPoolSnapshots(MINT, [pool(POOL_A, 100_000)], new Date(t0 + 30 * 1000).toISOString());
  assert.equal(first, 1);
  assert.equal(second, 0);
});

test("snapshots: enough captures unlock migration figures", () => {
  clearSnapshotStore();
  const t0 = Date.now() - SNAPSHOT_MIN_CAPTURES * 60 * 60 * 1000;
  for (let i = 0; i < SNAPSHOT_MIN_CAPTURES; i++) {
    recordPoolSnapshots(
      MINT,
      [pool(POOL_A, 100_000 - i * 10_000), pool(POOL_B, 50_000 + i * 10_000)],
      new Date(t0 + i * 60 * 60 * 1000).toISOString(),
    );
  }
  const s = summariseSnapshots(MINT);
  assert.equal(s.migrationReady, true);
  assert.notEqual(s.confidence, "low");
  const a = s.perPool.find((p) => p.poolAddress === POOL_A);
  assert.ok(a && a.changePct !== null && a.changePct < 0);
  assert.ok(a.shareFirstPct !== null && a.shareLastPct !== null);
  assert.ok((a.shareLastPct as number) < (a.shareFirstPct as number));
});

const ONCHAIN: OnChainInfo = {
  mintAuthority: "Auth111111111111111111111111111111111111111",
  freezeAuthority: null,
  mintAuthorityState: {
    status: "active",
    address: "Auth111111111111111111111111111111111111111",
  },
  freezeAuthorityState: { status: "revoked" },
  supply: "1000000",
  topHolders: [
    {
      address: "Owner11111111111111111111111111111111111111",
      amount: "500",
      pct: 50,
      attribution: "owner",
      tokenAccounts: ["Acct111111111111111111111111111111111111111"],
    },
  ],
  topTokenAccounts: [],
};

test("relationships: authority, owner and pool edges are evidence-labelled", () => {
  const edges = buildRelationships({
    mint: MINT,
    onchain: ONCHAIN,
    pools: [
      {
        poolAddress: POOL_A,
        dexId: "raydium",
        reserveUsd: 100_000,
        feePct: 0.25,
      },
    ],
    fetchedAt: "2026-12-13T00:00:00.000Z",
  });
  const kinds = edges.map((e) => e.kind).sort();
  assert.deepEqual(kinds, ["authority", "owner", "pool-membership"]);
  for (const e of edges) {
    assert.ok(e.evidence.length > 0);
    assert.equal(e.observedAt, "2026-12-13T00:00:00.000Z");
  }
});

test("jupiter: parses a quote fixture with route pools and impact", () => {
  const quote = parseJupiterQuote(
    {
      inputMint: MINT,
      outputMint: "So11111111111111111111111111111111111111112",
      inAmount: "1000000",
      outAmount: "2500000000",
      priceImpactPct: "1.25",
      contextSlot: 123,
      routePlan: [
        { swapInfo: { label: "Raydium CLMM" }, percent: 60 },
        { swapInfo: { label: "Orca" }, percent: 40 },
      ],
    },
    "2026-12-13T00:00:00.000Z",
    100,
  );
  assert.ok(quote);
  assert.equal(quote.outAmountSol, 2.5);
  assert.equal(quote.priceImpactPct, 1.25);
  assert.equal(quote.routePools.length, 2);
  assert.equal(quote.routePools[0]?.label, "Raydium CLMM");
});

test("jupiter: malformed body parses to null; bad inputs throw typed errors", async () => {
  assert.equal(parseJupiterQuote({ nope: true }, "2026-12-13T00:00:00.000Z", 100), null);
  await assert.rejects(getJupiterQuote("not-an-address", "100"), /valid Solana mint/);
  await assert.rejects(getJupiterQuote(MINT, "0"), /positive integer/);
  await assert.rejects(getJupiterQuote(MINT, "abc"), /positive integer/);
});

test("detector specs: every check declares required inputs and unavailable states", () => {
  assert.equal(DETECTOR_SPECS.length, 5);
  for (const spec of DETECTOR_SPECS) {
    assert.ok(spec.requiredInputs.length > 0, spec.checkId);
    assert.ok(spec.minimumEvidence.length > 0, spec.checkId);
    assert.ok(spec.unavailableWhen.length > 0, spec.checkId);
    assert.ok(spec.assumptions.length > 0, spec.checkId);
  }
  assert.ok(detectorSpec("exit-impact"));
  assert.equal(detectorSpec("nope"), null);
});

test("cases: create, add validated items, dedupe, export bundle", () => {
  clearCaseStore();
  const c = createCase("Suspicious launch");
  const good = validateCaseItem("token", MINT, "primary");
  assert.ok(good.ok);
  if (good.ok) {
    const added = addCaseItem(c.id, good.item);
    assert.ok(added.ok && !added.duplicate);
    const again = addCaseItem(c.id, good.item);
    assert.ok(again.ok && again.duplicate);
  }
  const badAddress = validateCaseItem("wallet", "not-an-address");
  assert.equal(badAddress.ok, false);
  const badSig = validateCaseItem("transaction", MINT);
  assert.equal(badSig.ok, false);
  const bundle = buildCaseExport(c, { fingerprint: "abc123" });
  assert.equal(bundle.fingerprint, "abc123");
  assert.equal(bundle.case.items.length, 1);
  assert.match(bundle.note, /does not prove the report is true/);
});
