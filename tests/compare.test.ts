/**
 * Tests for token comparison (Phase 4, spec §6): aligned windows
 * compare, misaligned windows are flagged and never silently compared,
 * missing figures are reported rather than invented. All fixtures are
 * invented test data.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  alignWindows,
  compareTokens,
  topPoolSharePct,
  totalPoolReserves,
  type ComparableToken,
  type PoolInfo,
} from "../src/lib/compare";

function pool(overrides: Partial<PoolInfo> = {}): PoolInfo {
  return {
    address: "PoolA111111111111111111111111111111111111",
    name: "TEST / USDC",
    dexId: "raydium",
    reserveUsd: 1_000_000,
    volume24hUsd: 50_000,
    feePct: 0.25,
    baseTokenPriceUsd: 0.01,
    poolCreatedAt: "2026-01-01T00:00:00.000Z",
    sourceUrl: "https://www.geckoterminal.com/solana/pools/PoolA111111111111111111111111111111111111",
    ...overrides,
  };
}

const WINDOW_24H = {
  start: "2026-12-08T07:00:00.000Z",
  end: "2026-12-09T07:00:00.000Z",
  label: "24h ending 2026-12-09T07:00:00Z",
};

function token(overrides: Partial<ComparableToken> = {}): ComparableToken {
  return {
    address: "TokA111111111111111111111111111111111111111",
    name: "Token A",
    symbol: "TOKA",
    liquidityUsd: 500_000,
    marketCapUsd: 5_000_000,
    volume24hUsd: 200_000,
    priceChangePct: 4.5,
    top5HoldersSharePct: 32,
    pools: [
      pool({ address: "PoolA1", reserveUsd: 300_000 }),
      pool({ address: "PoolA2", reserveUsd: 200_000, dexId: "orca" }),
    ],
    window: WINDOW_24H,
    ...overrides,
  };
}

describe("window alignment", () => {
  it("identical windows align", () => {
    assert.equal(alignWindows(WINDOW_24H, WINDOW_24H), null);
  });

  it("windows within fetch skew (60 s) align", () => {
    const skewed = {
      ...WINDOW_24H,
      start: "2026-12-08T07:00:30.000Z",
      end: "2026-12-09T07:00:30.000Z",
      label: "24h ending 2026-12-09T07:00:30Z",
    };
    assert.equal(alignWindows(WINDOW_24H, skewed), null);
  });

  it("windows a day apart misalign, with the difference named", () => {
    const other = {
      start: "2026-12-09T07:00:00.000Z",
      end: "2026-12-10T07:00:00.000Z",
      label: "24h ending 2026-12-10T07:00:00Z",
    };
    const mis = alignWindows(WINDOW_24H, other);
    assert.ok(mis !== null);
    assert.equal(mis.startDiffMs, 86_400_000);
    assert.equal(mis.endDiffMs, 86_400_000);
    assert.match(mis.detail, /different windows/i);
    assert.match(mis.detail, /24h ending 2026-12-10/);
  });

  it("an invalid window cannot align", () => {
    const bad = { start: "not-a-date", end: "2026-12-09T07:00:00.000Z", label: "bad" };
    const mis = alignWindows(WINDOW_24H, bad);
    assert.ok(mis !== null);
    assert.match(mis.detail, /invalid/i);
  });
});

describe("compareTokens", () => {
  it("compares all rows when windows align", () => {
    const a = token();
    const b = token({
      address: "TokB222222222222222222222222222222222222222",
      name: "Token B",
      symbol: "TOKB",
      liquidityUsd: 100_000,
      marketCapUsd: 5_000_000,
      volume24hUsd: 400_000,
      priceChangePct: -2,
      top5HoldersSharePct: 60,
      pools: [pool({ address: "PoolB1", reserveUsd: 100_000 })],
    });
    const result = compareTokens(a, b);
    assert.equal(result.aligned, true);
    if (!result.aligned) return;
    const byId = new Map(result.rows.map((r) => [r.id, r]));
    assert.equal(byId.get("liquidity")?.leader, "a");
    assert.equal(byId.get("liquidity")?.a, 500_000);
    assert.equal(byId.get("liquidity")?.b, 100_000);
    // Liquidity / market cap: A 10%, B 2% — A leads.
    assert.equal(byId.get("liquidity-mcap")?.leader, "a");
    // Top pool share: A 60% (300k/500k), B 100% — B is higher.
    assert.equal(byId.get("top-pool-share")?.a, 60);
    assert.equal(byId.get("top-pool-share")?.b, 100);
    assert.equal(byId.get("top-pool-share")?.leader, "b");
    // Concentration: A 32%, B 60% — B is higher (more concentrated).
    assert.equal(byId.get("concentration")?.leader, "b");
    // Volume: B higher.
    assert.equal(byId.get("volume-24h")?.leader, "b");
    // Price change: A higher.
    assert.equal(byId.get("price-change")?.leader, "a");
    assert.equal(result.rows.length, 8);
  });

  it("misaligned windows are flagged and produce NO rows", () => {
    const a = token();
    const b = token({
      symbol: "TOKB",
      window: {
        start: "2026-12-07T07:00:00.000Z",
        end: "2026-12-08T07:00:00.000Z",
        label: "24h ending 2026-12-08T07:00:00Z",
      },
    });
    const result = compareTokens(a, b);
    assert.equal(result.aligned, false);
    if (result.aligned) return;
    assert.deepEqual(result.rows, []);
    assert.ok(result.misalignment.detail.length > 0);
    assert.equal(result.misalignment.a.label, WINDOW_24H.label);
    assert.equal(result.misalignment.b.label, "24h ending 2026-12-08T07:00:00Z");
  });

  it("missing figures are unavailable, never zero or invented", () => {
    const a = token({ liquidityUsd: null, pools: [] });
    const b = token();
    const result = compareTokens(a, b);
    assert.equal(result.aligned, true);
    if (!result.aligned) return;
    const byId = new Map(result.rows.map((r) => [r.id, r]));
    assert.equal(byId.get("liquidity")?.a, null);
    assert.equal(byId.get("liquidity")?.leader, "unknown");
    assert.equal(byId.get("liquidity-mcap")?.a, null);
    assert.equal(byId.get("top-pool-share")?.a, null);
    assert.equal(byId.get("pool-count")?.a, null);
    // The side that has data still reports it.
    assert.equal(byId.get("liquidity")?.b, 500_000);
  });

  it("a tie is reported as a tie, not as a leader", () => {
    const result = compareTokens(token(), token());
    assert.equal(result.aligned, true);
    if (!result.aligned) return;
    for (const row of result.rows) {
      if (row.a !== null && row.b !== null) assert.equal(row.leader, "tie");
    }
  });
});

describe("pool distribution helpers", () => {
  it("totalPoolReserves sums reported reserves and ignores nulls", () => {
    assert.equal(
      totalPoolReserves([
        pool({ reserveUsd: 300_000 }),
        pool({ reserveUsd: null }),
        pool({ reserveUsd: 200_000 }),
      ]),
      500_000,
    );
    assert.equal(totalPoolReserves([pool({ reserveUsd: null })]), null);
    assert.equal(totalPoolReserves([]), null);
  });

  it("topPoolSharePct is the largest pool's share of total reserves", () => {
    assert.equal(
      topPoolSharePct([
        pool({ reserveUsd: 300_000 }),
        pool({ reserveUsd: 200_000 }),
      ]),
      60,
    );
    assert.equal(topPoolSharePct([]), null);
    assert.equal(topPoolSharePct([pool({ reserveUsd: null })]), null);
  });
});
