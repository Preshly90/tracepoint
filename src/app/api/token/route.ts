/**
 * GET /api/token?query=<address|ticker>
 *
 * Resolve the input, then return the full token + market + on-chain
 * picture in one response. `token` is always present on a 200;
 * `market` / `onChain` are null when their source failed — see
 * `unavailable` for why (structured: field, source, reason,
 * retrievedAt, retryable). Nothing is ever fabricated.
 *
 * Reliability: per-client rate limiting (30/min), request coalescing
 * for concurrent identical lookups, and a bounded cache (200 entries,
 * 60s TTL). A cache hit returns the original `fetchedAt` — the
 * retrieval time — so source timestamps are never rewritten.
 */

import { NextResponse, type NextRequest } from "next/server";
import {
  COINGECKO_ATTRIBUTION,
  CoinGeckoError,
  getCoinMarket,
  getOnchainToken,
} from "@/lib/coingecko";
import { resolveToken } from "@/lib/resolve-token";
import { getOnChainInfo, SolanaError } from "@/lib/solana";
import {
  apiRateLimiter,
  BoundedCache,
  clientKey,
  coalesce,
  tooManyRequestsBody,
} from "@/lib/rate-limit";
import {
  makeUnavailableField,
  toApiErrorBody,
  type TokenOverview,
  type UnavailableField,
} from "@/lib/types";

/** Successful overviews only; keyed by resolved mint address. */
const tokenCache = new BoundedCache<TokenOverview>({
  maxEntries: 200,
  defaultTtlMs: 60_000,
});

export async function GET(req: NextRequest) {
  const query = req.nextUrl.searchParams.get("query")?.trim() ?? "";
  if (!query) {
    return NextResponse.json(
      {
        error: {
          kind: "bad-request",
          message: "Missing required query parameter: ?query=<address|ticker>.",
          status: 400,
        },
      },
      { status: 400 },
    );
  }

  const limit = apiRateLimiter.check(`token:${clientKey(req)}`);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: tooManyRequestsBody(limit.retryAfterSeconds ?? 60) },
      { status: 429 },
    );
  }

  // Resolve first (cheap, uncached): the cache key is the mint address.
  const resolved = await resolveToken(query);
  if (!resolved.ok) {
    return NextResponse.json(
      { error: resolved.error },
      { status: resolved.error.status },
    );
  }
  const { address } = resolved.token;

  const cacheKey = `token:${address}`;
  const cached = tokenCache.get(cacheKey);
  if (cached) {
    // Original `fetchedAt` is preserved: it is the retrieval time.
    return NextResponse.json(cached.value);
  }

  try {
    const overview = await coalesce(cacheKey, () => buildOverview(address));
    tokenCache.set(cacheKey, overview);
    return NextResponse.json(overview);
  } catch (err) {
    const body = toApiErrorBody(err);
    return NextResponse.json({ error: body }, { status: body.status });
  }
}

/** Upstream fetch for one mint address. Throws on token-route failure. */
async function buildOverview(address: string): Promise<TokenOverview> {
  let token;
  try {
    token = await getOnchainToken(address);
  } catch (err) {
    if (err instanceof CoinGeckoError && err.kind === "not-found") {
      throw new CoinGeckoError(
        "not-found",
        404,
        "No token found on Solana for this address.",
      );
    }
    throw err;
  }

  const retrievedAt = new Date().toISOString();
  const unavailable: UnavailableField[] = [];
  const [marketRes, onChainRes] = await Promise.allSettled([
    token.coingeckoCoinId
      ? getCoinMarket(token.coingeckoCoinId)
      : Promise.reject(
          new Error("Token has no linked CoinGecko coin id."),
        ),
    getOnChainInfo(address),
  ]);

  let market: TokenOverview["market"] = null;
  if (marketRes.status === "fulfilled") {
    market = marketRes.value;
  } else {
    unavailable.push(
      makeUnavailableField(
        "market",
        "coingecko",
        token.coingeckoCoinId
          ? `Market data unavailable: ${reasonOf(marketRes.reason)}`
          : "This token has no linked CoinGecko coin, so market data (24h volume, price changes) is unavailable.",
        token.coingeckoCoinId !== null,
        retrievedAt,
      ),
    );
  }

  let onChain: TokenOverview["onChain"] = null;
  if (onChainRes.status === "fulfilled") {
    onChain = onChainRes.value;
    if (onChain.topHoldersUnavailableReason) {
      unavailable.push(
        makeUnavailableField(
          "topHolders",
          "solana-rpc",
          `Top-holder data unavailable: ${onChain.topHoldersUnavailableReason}`,
          true,
          retrievedAt,
        ),
      );
    }
    if (onChain.holderAttributionUnavailableReason) {
      unavailable.push(
        makeUnavailableField(
          "topHolders",
          "solana-rpc",
          `Holder attribution unavailable: ${onChain.holderAttributionUnavailableReason} Holders are reported as raw token accounts.`,
          true,
          retrievedAt,
        ),
      );
    }
  } else {
    const retryable = !(
      onChainRes.reason instanceof SolanaError &&
      (onChainRes.reason.kind === "not-found" ||
        onChainRes.reason.kind === "unsupported-account" ||
        onChainRes.reason.kind === "invalid-address")
    );
    unavailable.push(
      makeUnavailableField(
        "onChain",
        "solana-rpc",
        `On-chain data unavailable: ${reasonOf(onChainRes.reason)}`,
        retryable,
        retrievedAt,
      ),
    );
  }

  const overview: TokenOverview = {
    token,
    market,
    onChain,
    unavailable,
    fetchedAt: retrievedAt,
    attribution: COINGECKO_ATTRIBUTION,
  };
  return overview;
}

function reasonOf(err: unknown): string {
  return err instanceof Error ? err.message : "unknown error";
}
