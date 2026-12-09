import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  __setHistoryStorage,
  alignSeries,
  aggregatePoolVolumeSeries,
  clearMemos,
  deleteMemo,
  listMemos,
  loadMemo,
  saveMemo,
  validateSeries,
} from "../src/lib/history";
import {
  clearCoinGeckoCache,
  getPoolOhlcv,
  getTokenPoolHistory,
  getTokenPools,
} from "../src/lib/coingecko";
import { buildMemo } from "../src/lib/memo";
import { baseOnchain, baseToken, dailySeries } from "./fixtures";

process.env.COINGECKO_API_KEY = "test-key-123";

const DAY_MS = 86_400_000;

function freshStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

describe("history (localStorage)", () => {
  beforeEach(() => {
    __setHistoryStorage(freshStorage());
  });

  function memoAt(time: string) {
    return buildMemo({
      token: baseToken(),
      chart: [],
      onchain: baseOnchain(),
      findings: [],
      unavailable: [],
      generatedAt: time,
    });
  }

  it("starts empty, saves, lists newest first, loads by id", () => {
    assert.deepEqual(listMemos(), []);
    saveMemo(memoAt("2026-12-08T05:00:00.000Z"));
    saveMemo(memoAt("2026-12-08T06:00:00.000Z"));
    const memos = listMemos();
    assert.equal(memos.length, 2);
    assert.equal(memos[0].generatedAt, "2026-12-08T06:00:00.000Z");
    assert.equal(loadMemo(memos[1].id)?.generatedAt, "2026-12-08T05:00:00.000Z");
  });

  it("upserts by id instead of duplicating", () => {
    const memo = memoAt("2026-12-08T05:00:00.000Z");
    saveMemo(memo);
    saveMemo(memo);
    assert.equal(listMemos().length, 1);
  });

  it("deletes by id and clears everything", () => {
    const a = memoAt("2026-12-08T05:00:00.000Z");
    saveMemo(a);
    saveMemo(memoAt("2026-12-08T06:00:00.000Z"));
    assert.equal(deleteMemo(a.id).length, 1);
    assert.equal(loadMemo(a.id), null);
    clearMemos();
    assert.deepEqual(listMemos(), []);
  });

  it("returns empty (never throws) on corrupt stored JSON", () => {
    const storage = freshStorage();
    storage.setItem("tracepoint:memos:v1", "{not json");
    __setHistoryStorage(storage);
    assert.deepEqual(listMemos(), []);
  });
});

describe("validateSeries (historical-analysis cases)", () => {
  const opts = {
    minPoints: 2,
    expectedIntervalMs: DAY_MS,
    maxAgeMs: 2 * DAY_MS,
    seriesLabel: "liquidity",
    checkLabel: "liquidity-trend",
  };

  it("complete series: ok, sorted, with coverage", () => {
    const v = validateSeries(dailySeries([100_000, 90_000, 80_000, 70_000]), opts);
    assert.equal(v.status, "ok");
    assert.equal(v.points.length, 4);
    assert.equal(v.reason, null);
    assert.equal(v.gapCount, 0);
    assert.equal(v.droppedCount, 0);
    assert.ok(v.ageMs !== null && v.ageMs < DAY_MS);
  });

  it("missing series: undefined, null and empty all report missing", () => {
    for (const raw of [undefined, null, []]) {
      const v = validateSeries(raw, opts);
      assert.equal(v.status, "missing");
      assert.ok(v.reason?.includes("No liquidity history was available"));
    }
  });

  it("sparse series: too few usable points report sparse", () => {
    const v = validateSeries(dailySeries([100_000]), opts);
    assert.equal(v.status, "sparse");
    assert.ok(v.reason?.includes("only 1 usable point"));
  });

  it("sparse series: more than half the expected intervals missing", () => {
    // Two points ten days apart: 11 expected daily points, 9 gaps.
    const now = Date.now();
    const v = validateSeries(
      [
        { t: now - 10 * DAY_MS, value: 100_000 },
        { t: now, value: 60_000 },
      ],
      opts,
    );
    assert.equal(v.status, "sparse");
    assert.ok(v.reason?.includes("9 gaps"));
  });

  it("stale series: latest point older than maxAgeMs reports stale", () => {
    const v = validateSeries(
      dailySeries([100_000, 90_000, 80_000, 70_000], 5 * DAY_MS),
      opts,
    );
    assert.equal(v.status, "stale");
    assert.ok(v.reason?.includes("stale"));
    assert.ok(v.reason?.includes("5 days"));
  });

  it("zero/negative values: negatives are dropped, zeros are kept and counted", () => {
    const v = validateSeries(
      dailySeries([100_000, -50, 0, 90_000, 80_000]),
      { ...opts, minPoints: 4 },
    );
    assert.equal(v.status, "ok");
    assert.equal(v.droppedCount, 1);
    assert.equal(v.zeroCount, 1);
    assert.equal(v.points.length, 4);
    assert.ok(v.points.every((p) => p.value >= 0));
  });

  it("zero/negative values: an all-zero series is invalid", () => {
    const v = validateSeries(dailySeries([0, 0, 0, 0]), opts);
    assert.equal(v.status, "invalid");
    assert.ok(v.reason?.includes("all zeros"));
  });

  it("zero/negative values: an all-negative series is invalid", () => {
    const v = validateSeries(dailySeries([-1, -2, -3]), opts);
    assert.equal(v.status, "invalid");
    assert.equal(v.points.length, 0);
    assert.equal(v.droppedCount, 3);
  });

  it("mismatched timestamps: unsorted input is sorted, duplicates collapse", () => {
    const now = Date.now();
    const v = validateSeries(
      [
        { t: now, value: 70_000 },
        { t: now - 2 * DAY_MS, value: 90_000 },
        { t: now - 2 * DAY_MS, value: 95_000 }, // duplicate: later wins
        { t: now - DAY_MS, value: 80_000 },
        { t: NaN, value: 1 },
      ],
      opts,
    );
    assert.equal(v.status, "ok");
    assert.equal(v.droppedCount, 1);
    assert.equal(v.duplicateCount, 1);
    assert.deepEqual(
      v.points.map((p) => p.value),
      [95_000, 80_000, 70_000],
    );
  });
});

describe("alignSeries / aggregatePoolVolumeSeries", () => {
  it("aligns on common timestamps and reports dropped ones", () => {
    const now = Date.now();
    const a = dailySeries([10, 20, 30]);
    const b = [
      { t: now - 2 * DAY_MS, value: 1 },
      { t: now, value: 3 }, // missing the middle day
    ];
    const aligned = alignSeries([a, b]);
    assert.deepEqual(aligned.timestamps, [now - 2 * DAY_MS, now]);
    assert.deepEqual(aligned.droppedTimestamps, [now - DAY_MS]);
    assert.deepEqual(
      aligned.series.map((s) => s.map((p) => p.value)),
      [
        [10, 30],
        [1, 3],
      ],
    );
  });

  it("aggregates per-pool volume on common timestamps only", () => {
    const now = Date.now();
    const agg = aggregatePoolVolumeSeries([
      { poolAddress: "PoolA", points: dailySeries([10, 20, 30]) },
      {
        poolAddress: "PoolB",
        points: [
          { t: now - 2 * DAY_MS, value: 1 },
          { t: now, value: 3 },
        ],
      },
      { poolAddress: "PoolEmpty", points: [] },
    ]);
    assert.equal(agg.poolsIncluded, 2);
    assert.equal(agg.poolsTotal, 3);
    assert.equal(agg.commonTimestamps, 2);
    assert.equal(agg.droppedTimestamps, 1);
    assert.deepEqual(
      agg.points.map((p) => p.value),
      [11, 33],
    );
  });

  it("aggregates nothing when no pool has points", () => {
    const agg = aggregatePoolVolumeSeries([
      { poolAddress: "PoolA", points: [] },
      { poolAddress: "PoolB", points: [] },
    ]);
    assert.deepEqual(agg.points, []);
    assert.equal(agg.poolsIncluded, 0);
  });
});

describe("pool history client (CoinGecko onchain pools + OHLCV)", () => {
  const originalFetch = globalThis.fetch;

  function jsonResponse(status: number, body: unknown): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  }

  beforeEach(() => {
    clearCoinGeckoCache();
  });

  // Restore fetch after each test in this block.
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  const POOLS_BODY = {
    data: [
      {
        attributes: {
          address: "PoolB111111111111111111111111111111111111",
          name: "TEST / USDC",
          reserve_in_usd: "500000",
          volume_usd: { h24: "12000" },
          pool_fee_percentage: "0.3",
          base_token_price_usd: "1.0",
          pool_created_at: "2026-01-01T00:00:00.000Z",
        },
        relationships: { dex: { data: { id: "raydium-clmm" } } },
      },
      {
        attributes: {
          address: "PoolA111111111111111111111111111111111111",
          name: "TEST / SOL",
          reserve_in_usd: "2000000",
          volume_usd: { h24: "80000" },
          pool_fee_percentage: "0.25",
          base_token_price_usd: "1.0",
          pool_created_at: "2026-01-02T00:00:00.000Z",
        },
        relationships: { dex: { data: { id: "raydium" } } },
      },
      {
        attributes: {
          // No address: skipped, never a pool.
          name: "Broken",
          reserve_in_usd: "999",
        },
        relationships: { dex: { data: { id: "raydium" } } },
      },
    ],
  };

  function ohlcvBody(pool: string) {
    // Newest first, Unix seconds. PoolA trades every day; PoolB misses a day.
    const nowSec = Math.floor(Date.now() / 1000);
    const day = 86_400;
    const rows =
      pool === "PoolA"
        ? [
            [nowSec, 1, 1, 1, 1, 300],
            [nowSec - day, 1, 1, 1, 1, 200],
            [nowSec - 2 * day, 1, 1, 1, 1, 100],
          ]
        : [
            [nowSec, 1, 1, 1, 1, 30],
            [nowSec - 2 * day, 1, 1, 1, 1, 10],
            ["bad", 1, 1, 1, 1, 5],
            [nowSec - 3 * day, 1, 1, 1, 1, -7],
          ];
    return { data: { attributes: { ohlcv_list: rows } } };
  }

  function mockPoolFetch() {
    globalThis.fetch = ((url: string) => {
      if (url.includes("/tokens/") && url.includes("/pools")) {
        return Promise.resolve(jsonResponse(200, POOLS_BODY));
      }
      if (url.includes("/pools/PoolA") && url.includes("/ohlcv/day")) {
        return Promise.resolve(jsonResponse(200, ohlcvBody("PoolA")));
      }
      if (url.includes("/pools/PoolB") && url.includes("/ohlcv/day")) {
        return Promise.resolve(jsonResponse(200, ohlcvBody("PoolB")));
      }
      return Promise.resolve(jsonResponse(404, { error: "not found" }));
    }) as typeof fetch;
  }

  it("getTokenPools parses pools, sorts by reserve, reads fee and DEX", async () => {
    mockPoolFetch();
    const pools = await getTokenPools("TestToken1111111111111111111111111111111111");
    assert.equal(pools.length, 2);
    assert.equal(pools[0].address, "PoolA111111111111111111111111111111111111");
    assert.equal(pools[0].reserveUsd, 2_000_000);
    assert.equal(pools[0].feePct, 0.25);
    assert.equal(pools[0].dexId, "raydium");
    assert.equal(pools[1].dexId, "raydium-clmm");
    assert.equal(pools[1].feePct, 0.3);
    assert.ok(pools[0].sourceUrl.includes("geckoterminal.com/solana/pools/PoolA"));
  });

  it("getPoolOhlcv converts seconds to ms, sorts oldest first, drops bad candles", async () => {
    mockPoolFetch();
    const candles = await getPoolOhlcv(
      "PoolB111111111111111111111111111111111111",
      "day",
      { limit: 30 },
    );
    // Bad timestamp row and negative-volume row are dropped.
    assert.equal(candles.length, 2);
    assert.ok(candles[0].t < candles[1].t);
    assert.deepEqual(
      candles.map((c) => c.volumeUsd),
      [10, 30],
    );
  });

  it("getTokenPoolHistory aggregates real per-pool volume and reports liquidity history unavailable", async () => {
    mockPoolFetch();
    const history = await getTokenPoolHistory(
      "TestToken1111111111111111111111111111111111",
      3,
    );
    assert.equal(history.pools.length, 2);
    assert.equal(history.volume.poolsIncluded, 2);
    assert.equal(history.volume.poolsTotal, 2);
    // Common timestamps: today and 2 days ago (PoolB misses yesterday).
    assert.equal(history.volume.aggregated.length, 2);
    assert.deepEqual(
      history.volume.aggregated.map((p) => p.value),
      [110, 330],
    );
    assert.equal(history.volume.droppedTimestamps, 1);
    assert.equal(history.liquidity.available, false);
    assert.ok(
      history.liquidity.reason.includes("no historical liquidity series"),
    );
    assert.deepEqual(
      history.liquidity.currentReserves.map((r) => r.reserveUsd),
      [2_000_000, 500_000],
    );
    assert.ok(history.fetchedAt.length > 0);
  });

  it("getTokenPoolHistory excludes a pool whose candles fail, never zero-fills it", async () => {
    globalThis.fetch = ((url: string) => {
      if (url.includes("/tokens/") && url.includes("/pools")) {
        return Promise.resolve(jsonResponse(200, POOLS_BODY));
      }
      if (url.includes("/pools/PoolA") && url.includes("/ohlcv/day")) {
        return Promise.resolve(jsonResponse(200, ohlcvBody("PoolA")));
      }
      if (url.includes("/pools/PoolB") && url.includes("/ohlcv/day")) {
        return Promise.resolve(jsonResponse(500, { error: "boom" }));
      }
      return Promise.resolve(jsonResponse(404, { error: "not found" }));
    }) as typeof fetch;
    const history = await getTokenPoolHistory(
      "TestToken1111111111111111111111111111111111",
      3,
    );
    assert.equal(history.volume.poolsIncluded, 1);
    assert.equal(history.volume.aggregated.length, 3);
    assert.deepEqual(
      history.volume.aggregated.map((p) => p.value),
      [100, 200, 300],
    );
  });

  it("pool endpoints map 401 to unauthorized without leaking the key", async () => {
    globalThis.fetch = (() =>
      Promise.resolve(jsonResponse(401, { error: "bad key" }))) as typeof fetch;
    await assert.rejects(getTokenPools("TestToken1111111111111111111111111111111111"), (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.ok(!err.message.includes("test-key-123"));
      assert.equal((err as { kind?: string }).kind, "unauthorized");
      return true;
    });
  });
});
