import test from "node:test";
import assert from "node:assert/strict";
import {
  CoinGeckoError,
  clearCoinGeckoCache,
  getCoinMarket,
  getMarketChart,
  getOnchainToken,
  searchCoins,
} from "./coingecko";

process.env.COINGECKO_API_KEY = "test-key-123";

const originalFetch = globalThis.fetch;

function jsonResponse(
  status: number,
  body: unknown,
  headers?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function mockFetch(handler: (url: string) => Response | Promise<Response>) {
  globalThis.fetch = ((url: string) => handler(url)) as typeof fetch;
}

test.beforeEach(() => {
  clearCoinGeckoCache();
});

test.afterEach(() => {
  globalThis.fetch = originalFetch;
});

const ONCHAIN_USDC = {
  data: {
    id: "solana_EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    type: "token",
    attributes: {
      address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      name: "USD Coin",
      symbol: "USDC",
      decimals: 6,
      total_supply: "8633197594646484.0",
      normalized_total_supply: "8633197594.64648",
      price_usd: "1.0000759833",
      fdv_usd: "8633853573.48866",
      total_reserve_in_usd: "294168030.72",
      coingecko_coin_id: "usd-coin",
      image_url: "https://example.invalid/usdc.png",
    },
  },
};

test("getOnchainToken parses a token record", async () => {
  mockFetch((url) => {
    assert.ok(url.includes("/onchain/networks/solana/tokens/EPjF"));
    return jsonResponse(200, ONCHAIN_USDC);
  });
  const t = await getOnchainToken(
    "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  );
  assert.equal(t.name, "USD Coin");
  assert.equal(t.symbol, "USDC");
  assert.equal(t.decimals, 6);
  assert.equal(t.totalSupply, 8633197594.64648);
  assert.equal(t.totalSupplyRaw, "8633197594646484.0");
  assert.equal(t.priceUsd, 1.0000759833);
  assert.equal(t.coingeckoCoinId, "usd-coin");
  assert.equal(t.source.label, "CoinGecko Onchain API");
});

test("getOnchainToken maps 404 to a typed not-found", async () => {
  mockFetch(() => jsonResponse(404, { error: "not found" }));
  await assert.rejects(
    getOnchainToken("11111111111111111111111111111111"),
    (err: unknown) => {
      assert.ok(err instanceof CoinGeckoError);
      assert.equal(err.kind, "not-found");
      assert.equal(err.status, 404);
      return true;
    },
  );
});

test("rate limit maps to rate-limited with retry-after", async () => {
  mockFetch(() =>
    jsonResponse(429, { error: "too many" }, { "retry-after": "30" }),
  );
  await assert.rejects(getOnchainToken("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"), (err: unknown) => {
    assert.ok(err instanceof CoinGeckoError);
    assert.equal(err.kind, "rate-limited");
    assert.equal(err.status, 429);
    assert.equal(err.retryAfterSeconds, 30);
    return true;
  });
});

test("401 maps to unauthorized, never leaking the key", async () => {
  mockFetch(() => jsonResponse(401, { error: "bad key" }));
  await assert.rejects(getOnchainToken("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"), (err: unknown) => {
    assert.ok(err instanceof CoinGeckoError);
    assert.equal(err.kind, "unauthorized");
    assert.ok(!(err as Error).message.includes("test-key-123"));
    return true;
  });
});

test("network failure maps to unavailable", async () => {
  globalThis.fetch = (() => Promise.reject(new Error("boom"))) as typeof fetch;
  await assert.rejects(getOnchainToken("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"), (err: unknown) => {
    assert.ok(err instanceof CoinGeckoError);
    assert.equal(err.kind, "unavailable");
    assert.equal(err.status, 502);
    return true;
  });
});

test("a hung upstream aborts after the timeout instead of hanging the route", async () => {
  globalThis.fetch = ((...args: unknown[]) => {
    const init = args[1] as { signal?: AbortSignal } | undefined;
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(init.signal?.reason ?? new Error("aborted"));
      });
    });
  }) as typeof fetch;
  const start = Date.now();
  await assert.rejects(getOnchainToken("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"), (err: unknown) => {
    assert.ok(err instanceof CoinGeckoError);
    // Stable provider-failure code for a timeout (roadmap §3.4).
    assert.equal(err.kind, "timeout");
    assert.equal(err.status, 504);
    return true;
  });
  // Must fail in ~15s (the timeout), not hang indefinitely.
  assert.ok(Date.now() - start < 30_000, `took ${Date.now() - start}ms`);
});

test("second identical call within TTL is a cache hit", async () => {
  let calls = 0;
  mockFetch(() => {
    calls++;
    return jsonResponse(200, ONCHAIN_USDC);
  });
  await getOnchainToken("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
  await getOnchainToken("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
  assert.equal(calls, 1);
});

test("getCoinMarket parses market_data, nulls stay null", async () => {
  mockFetch((url) => {
    assert.ok(url.includes("/coins/usd-coin?"));
    return jsonResponse(200, {
      id: "usd-coin",
      market_data: {
        current_price: { usd: 1.0 },
        market_cap: { usd: 8600000000 },
        total_volume: { usd: 5000000000 },
        price_change_percentage_24h: 0.01,
        price_change_percentage_7d: -0.02,
        price_change_percentage_30d: null,
        last_updated: "2026-12-08T05:00:00.000Z",
      },
    });
  });
  const m = await getCoinMarket("usd-coin");
  assert.equal(m.priceUsd, 1.0);
  assert.equal(m.marketCapUsd, 8600000000);
  assert.equal(m.totalVolumeUsd24h, 5000000000);
  assert.equal(m.priceChange24hPct, 0.01);
  assert.equal(m.priceChange30dPct, null);
  assert.equal(m.source.url, "https://www.coingecko.com/en/coins/usd-coin");
});

test("getMarketChart maps prices and drops malformed points", async () => {
  mockFetch(() =>
    jsonResponse(200, {
      prices: [
        [1700000000000, 1.0],
        [1700086400000, 1.001],
        ["bad", 2],
        [1700172800000, null],
      ],
    }),
  );
  const points = await getMarketChart("usd-coin", 7);
  assert.deepEqual(points, [
    { timestamp: 1700000000000, priceUsd: 1.0 },
    { timestamp: 1700086400000, priceUsd: 1.001 },
  ]);
});

test("searchCoins filters to usable entries", async () => {
  mockFetch(() =>
    jsonResponse(200, {
      coins: [
        { id: "solana", name: "Solana", symbol: "SOL", market_cap_rank: 5 },
        { id: "", name: "Nope", symbol: "NOPE" },
        { id: "bonk", name: "Bonk", symbol: "BONK", market_cap_rank: 42 },
      ],
    }),
  );
  const coins = await searchCoins("SOL");
  assert.equal(coins.length, 2);
  assert.equal(coins[0]?.id, "solana");
  assert.equal(coins[0]?.marketCapRank, 5);
});
