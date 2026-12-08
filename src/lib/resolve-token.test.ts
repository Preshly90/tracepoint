import test from "node:test";
import assert from "node:assert/strict";
import { clearCoinGeckoCache } from "./coingecko";
import { resolveToken } from "./resolve-token";

process.env.COINGECKO_API_KEY = "test-key-123";

const originalFetch = globalThis.fetch;

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test.beforeEach(() => {
  clearCoinGeckoCache();
});

test.afterEach(() => {
  globalThis.fetch = originalFetch;
});

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const WSOL = "So11111111111111111111111111111111111111112";

const ONCHAIN = (address: string, symbol: string, coinId: string | null) => ({
  data: {
    attributes: {
      address,
      name: symbol === "USDC" ? "USD Coin" : "Wrapped SOL",
      symbol,
      decimals: symbol === "USDC" ? 6 : 9,
      total_supply: "100",
      normalized_total_supply: "100",
      price_usd: "1",
      fdv_usd: "100",
      total_reserve_in_usd: "50",
      coingecko_coin_id: coinId,
      image_url: null,
    },
  },
});

test("empty input is a bad-request", async () => {
  const r = await resolveToken("   ");
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.error.kind, "bad-request");
});

test("ticker with illegal characters is a bad-request", async () => {
  const r = await resolveToken("SOL/USDT!!!");
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.error.kind, "bad-request");
});

test("base58 address resolves via the onchain endpoint", async () => {
  globalThis.fetch = (async (url: string) => {
    assert.ok(url.includes(`/onchain/networks/solana/tokens/${USDC}`));
    return jsonResponse(200, ONCHAIN(USDC, "USDC", "usd-coin"));
  }) as typeof fetch;
  const r = await resolveToken(USDC);
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.token.address, USDC);
    assert.equal(r.token.symbol, "USDC");
    assert.equal(r.token.coingeckoCoinId, "usd-coin");
  }
});

test("unknown address is a typed not-found", async () => {
  globalThis.fetch = (async () =>
    jsonResponse(404, { error: "not found" })) as typeof fetch;
  const r = await resolveToken("11111111111111111111111111111111");
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.equal(r.error.kind, "not-found");
    assert.equal(r.error.status, 404);
  }
});

test("ticker resolves to the Solana mint via search + platforms", async () => {
  globalThis.fetch = (async (url: string) => {
    if (url.includes("/search?")) {
      return jsonResponse(200, {
        coins: [
          { id: "solana", name: "Solana", symbol: "SOL", market_cap_rank: 5 },
          { id: "sol-wormhole", name: "Solana (Wormhole)", symbol: "SOL", market_cap_rank: 900 },
        ],
      });
    }
    if (url.includes("/coins/solana?")) {
      return jsonResponse(200, {
        id: "solana",
        platforms: { solana: WSOL },
      });
    }
    throw new Error(`unexpected url ${url}`);
  }) as typeof fetch;
  const r = await resolveToken("sol");
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.token.address, WSOL);
    assert.equal(r.token.symbol, "SOL");
    assert.equal(r.token.coingeckoCoinId, "solana");
  }
});

test("ticker SOL resolves to the wrapped-SOL mint (native SOL has no platform entry)", async () => {
  globalThis.fetch = (async (url: string) => {
    if (url.includes("/search?")) {
      return jsonResponse(200, {
        coins: [
          { id: "solana", name: "Solana", symbol: "SOL", market_cap_rank: 5 },
        ],
      });
    }
    throw new Error(`unexpected url ${url}`);
  }) as typeof fetch;
  const r = await resolveToken("SOL");
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.token.address, WSOL);
    assert.equal(r.token.coingeckoCoinId, "solana");
  }
});

test("ticker with no symbol match is a not-found", async () => {
  globalThis.fetch = (async () =>
    jsonResponse(200, {
      coins: [{ id: "bitcoin", name: "Bitcoin", symbol: "BTC" }],
    })) as typeof fetch;
  const r = await resolveToken("ZZZQQQ");
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.error.kind, "not-found");
});

test("ticker whose matches have no Solana platform is a not-found", async () => {
  globalThis.fetch = (async (url: string) => {
    if (url.includes("/search?")) {
      return jsonResponse(200, {
        coins: [{ id: "bitcoin", name: "Bitcoin", symbol: "BTC", market_cap_rank: 1 }],
      });
    }
    return jsonResponse(200, { id: "bitcoin", platforms: { ethereum: "0xabc" } });
  }) as typeof fetch;
  const r = await resolveToken("BTC");
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.equal(r.error.kind, "not-found");
    assert.ok(r.error.message.includes("Solana"));
  }
});
