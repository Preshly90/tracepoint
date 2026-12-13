import test from "node:test";
import assert from "node:assert/strict";
import { PublicKey } from "@solana/web3.js";
import { clearCoinGeckoCache } from "./coingecko";
import { resolveToken, type ResolveResult } from "./resolve-token";

/** Narrow a ResolveResult to the ambiguous variant. */
function isAmbiguous(
  r: ResolveResult,
): r is Extract<ResolveResult, { ambiguous: true }> {
  return !r.ok && "ambiguous" in r;
}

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

test("ticker matching two Solana tokens is ambiguous and returns both candidates", async () => {
  // "SOL" matches the native coin and the Wormhole-wrapped coin. The
  // old behaviour silently picked the wrapped-SOL mint; the spec
  // (P1) requires user selection instead.
  const wormholeSol = new PublicKey(
    new Uint8Array(32).fill(0xab),
  ).toBase58();
  globalThis.fetch = (async (url: string) => {
    if (url.includes("/search?")) {
      return jsonResponse(200, {
        coins: [
          { id: "solana", name: "Solana", symbol: "SOL", market_cap_rank: 5 },
          { id: "sol-wormhole", name: "Solana (Wormhole)", symbol: "SOL", market_cap_rank: 900 },
        ],
      });
    }
    if (url.includes("/coins/sol-wormhole?")) {
      return jsonResponse(200, {
        id: "sol-wormhole",
        platforms: { solana: wormholeSol },
      });
    }
    if (url.includes(`/onchain/networks/solana/tokens/${WSOL}`)) {
      return jsonResponse(200, ONCHAIN(WSOL, "SOL", "solana"));
    }
    if (url.includes(`/onchain/networks/solana/tokens/${wormholeSol}`)) {
      const body = ONCHAIN(wormholeSol, "SOL", "sol-wormhole");
      body.data.attributes.total_reserve_in_usd = "25";
      return jsonResponse(200, body);
    }
    throw new Error(`unexpected url ${url}`);
  }) as typeof fetch;
  const r = await resolveToken("sol");
  assert.equal(r.ok, false);
  assert.ok(isAmbiguous(r), "expected an ambiguous result");
  if (isAmbiguous(r)) {
    assert.equal(r.candidates.length, 2);
    // Best market-cap rank first.
    assert.equal(r.candidates[0]?.address, WSOL);
    assert.equal(r.candidates[0]?.name, "Solana");
    assert.equal(r.candidates[0]?.chain, "solana");
    assert.equal(r.candidates[0]?.totalReserveUsd, 50);
    assert.equal(r.candidates[1]?.address, wormholeSol);
    assert.equal(r.candidates[1]?.name, "Solana (Wormhole)");
    assert.equal(r.candidates[1]?.totalReserveUsd, 25);
    // The error body carries the candidates too (for /api/token passthrough).
    assert.equal(r.error.status, 300);
    assert.equal(r.error.candidates.length, 2);
    assert.match(r.error.message, /matches 2 tokens/);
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

test("unambiguous ticker with a single Solana match resolves exactly as before", async () => {
  globalThis.fetch = (async (url: string) => {
    if (url.includes("/search?")) {
      return jsonResponse(200, {
        coins: [
          { id: "usd-coin", name: "USD Coin", symbol: "USDC", market_cap_rank: 7 },
        ],
      });
    }
    if (url.includes("/coins/usd-coin?")) {
      return jsonResponse(200, {
        id: "usd-coin",
        platforms: { solana: USDC, ethereum: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48" },
      });
    }
    throw new Error(`unexpected url ${url}`);
  }) as typeof fetch;
  const r = await resolveToken("USDC");
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.token.address, USDC);
    assert.equal(r.token.symbol, "USDC");
    assert.equal(r.token.coingeckoCoinId, "usd-coin");
  }
});

test("ambiguous candidates keep null liquidity when the onchain lookup fails", async () => {
  const secondMint = new PublicKey(new Uint8Array(32).fill(0xcd)).toBase58();
  globalThis.fetch = (async (url: string) => {
    if (url.includes("/search?")) {
      return jsonResponse(200, {
        coins: [
          { id: "foo-one", name: "Foo One", symbol: "FOO", market_cap_rank: 100 },
          { id: "foo-two", name: "Foo Two", symbol: "FOO", market_cap_rank: 200 },
        ],
      });
    }
    if (url.includes("/coins/foo-one?")) {
      return jsonResponse(200, { id: "foo-one", platforms: { solana: USDC } });
    }
    if (url.includes("/coins/foo-two?")) {
      return jsonResponse(200, { id: "foo-two", platforms: { solana: secondMint } });
    }
    if (url.includes(`/onchain/networks/solana/tokens/${USDC}`)) {
      return jsonResponse(200, ONCHAIN(USDC, "FOO", "foo-one"));
    }
    if (url.includes(`/onchain/networks/solana/tokens/${secondMint}`)) {
      return jsonResponse(404, { error: "not found" });
    }
    throw new Error(`unexpected url ${url}`);
  }) as typeof fetch;
  const r = await resolveToken("FOO");
  assert.equal(r.ok, false);
  assert.ok(isAmbiguous(r), "expected an ambiguous result");
  if (isAmbiguous(r)) {
    assert.equal(r.candidates.length, 2);
    assert.equal(r.candidates[0]?.totalReserveUsd, 50);
    // Failed liquidity lookup: candidate stays, context is null.
    assert.equal(r.candidates[1]?.address, secondMint);
    assert.equal(r.candidates[1]?.totalReserveUsd, null);
    assert.equal(r.candidates[1]?.marketCapUsd, null);
  }
});

test("ambiguous ticker does not resolve to any token", async () => {
  globalThis.fetch = (async (url: string) => {
    if (url.includes("/search?")) {
      return jsonResponse(200, {
        coins: [
          { id: "bar-one", name: "Bar One", symbol: "BAR", market_cap_rank: 10 },
          { id: "bar-two", name: "Bar Two", symbol: "BAR", market_cap_rank: 20 },
        ],
      });
    }
    if (url.includes("/coins/bar-one?")) {
      return jsonResponse(200, { id: "bar-one", platforms: { solana: USDC } });
    }
    if (url.includes("/coins/bar-two?")) {
      return jsonResponse(200, {
        id: "bar-two",
        platforms: { solana: WSOL },
      });
    }
    if (url.includes("/onchain/networks/solana/tokens/")) {
      return jsonResponse(200, ONCHAIN(USDC, "BAR", "bar-one"));
    }
    throw new Error(`unexpected url ${url}`);
  }) as typeof fetch;
  const r = await resolveToken("BAR");
  assert.equal(r.ok, false);
  // No `token` on an ambiguous result: selection is required.
  assert.ok(isAmbiguous(r), "expected an ambiguous result");
  assert.ok(!("token" in r));
});

test("base58-shaped input with wrong decoded length is invalid-address, never sent upstream", async () => {
  let called = false;
  globalThis.fetch = (async () => {
    called = true;
    return jsonResponse(200, {});
  }) as typeof fetch;
  // 33 '1' chars: valid base58 alphabet, decodes to 33 bytes.
  const r = await resolveToken("1".repeat(33));
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.equal(r.error.kind, "invalid-address");
    assert.equal(r.error.status, 400);
  }
  assert.equal(called, false);
});

test("44-char input with a non-base58 character is invalid-address", async () => {
  let called = false;
  globalThis.fetch = (async () => {
    called = true;
    return jsonResponse(200, {});
  }) as typeof fetch;
  const r = await resolveToken("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt10");
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.error.kind, "invalid-address");
  assert.equal(called, false);
});
