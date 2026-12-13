/**
 * Input resolution: a pasted Solana mint address or a ticker symbol
 * becomes a resolved { address, name, symbol } — or a typed not-found.
 *
 * - Strictly valid public key (base58 decoding to exactly 32 bytes):
 *   verified against CoinGecko's onchain endpoint, so a well-formed
 *   address for a token CoinGecko has never seen is still a clean
 *   not-found, not a silent pass-through.
 * - Address-shaped input that fails strict validation (base58
 *   alphabet but wrong decoded length, or 32+ characters with
 *   non-base58 characters) is a distinct `invalid-address` error —
 *   never sent upstream and never confused with a ticker miss.
 * - Ticker: CoinGecko /search, exact symbol match (case-insensitive),
 *   best market-cap rank first; every match that lists a Solana
 *   platform address becomes a candidate. Exactly one candidate
 *   resolves exactly as before. Several candidates is AMBIGUOUS: no
 *   token is silently picked — the candidate list (token identity,
 *   chain, mint address, liquidity context) is returned and the user
 *   must choose one. At most 4 platform lookups per resolve.
 */

import {
  CoinGeckoError,
  getCoinPlatforms,
  getOnchainToken,
  searchCoins,
} from "./coingecko";
import { isBase58Address, isValidPublicKey } from "./solana";
import type { ApiErrorBody, ResolvedToken } from "./types";

export type ResolveResult =
  | { ok: true; token: ResolvedToken }
  | { ok: false; error: ApiErrorBody }
  | {
      ok: false;
      /** Several tokens matched — the caller must ask the user to choose. */
      ambiguous: true;
      candidates: TokenCandidate[];
      /**
       * The error body carries the candidates too, so API routes that
       * pass `error` through (e.g. /api/token) surface them without
       * any change to those routes.
       */
      error: ApiErrorBody & { candidates: TokenCandidate[] };
    };

/**
 * One token that matched a ticker. Enough identity and market context
 * for the user to tell candidates apart and choose.
 */
export interface TokenCandidate {
  /** Solana mint address (base58). */
  address: string;
  name: string;
  symbol: string;
  chain: "solana";
  /** CoinGecko coin id, when the token is listed on CoinGecko. */
  coingeckoCoinId: string | null;
  /** Total liquidity reserves across pools, USD. Null when unknown. */
  totalReserveUsd: number | null;
  /** Market capitalisation, USD. Null when unknown. */
  marketCapUsd: number | null;
}

const TICKER_RE = /^[A-Za-z0-9][A-Za-z0-9$._-]{0,19}$/;
const MAX_PLATFORM_LOOKUPS = 4;
/**
 * Native SOL has no CoinGecko platform entry (its platforms map is
 * empty), so ticker "SOL" can never resolve via platforms. The Solana
 * representation of SOL is the wrapped-SOL mint.
 */
export const NATIVE_SOL_MINT =
  "So11111111111111111111111111111111111111112";

function failure(
  kind: ApiErrorBody["kind"],
  status: number,
  message: string,
  source?: string,
): ResolveResult {
  return {
    ok: false,
    error: { kind, message, status, ...(source ? { source } : {}) },
  };
}

async function resolveAddress(address: string): Promise<ResolveResult> {
  try {
    const token = await getOnchainToken(address);
    return {
      ok: true,
      token: {
        address: token.address,
        name: token.name,
        symbol: token.symbol,
        coingeckoCoinId: token.coingeckoCoinId,
      },
    };
  } catch (err) {
    if (err instanceof CoinGeckoError && err.kind === "not-found") {
      return failure(
        "not-found",
        404,
        "No token found on Solana for this address.",
      );
    }
    if (err instanceof CoinGeckoError) {
      return failure(err.kind, err.status, err.message, err.source);
    }
    throw err;
  }
}

async function resolveTicker(raw: string): Promise<ResolveResult> {
  const ticker = raw.replace(/^\$/, "").trim();
  if (!TICKER_RE.test(ticker)) {
    return failure(
      "bad-request",
      400,
      "Enter a Solana mint address or a ticker symbol (letters, digits, up to 20 characters).",
    );
  }
  let matches;
  try {
    const coins = await searchCoins(ticker);
    matches = coins
      .filter((c) => c.symbol.toLowerCase() === ticker.toLowerCase())
      .sort((a, b) => (a.marketCapRank ?? Infinity) - (b.marketCapRank ?? Infinity))
      .slice(0, MAX_PLATFORM_LOOKUPS);
  } catch (err) {
    if (err instanceof CoinGeckoError) {
      return failure(err.kind, err.status, err.message, err.source);
    }
    throw err;
  }
  if (matches.length === 0) {
    return failure(
      "not-found",
      404,
      `No token found for ticker "${ticker}".`,
    );
  }
  // Collect EVERY match with a Solana mint — do not silently pick
  // the first one. The native SOL coin maps to the wrapped-SOL mint
  // (its platforms map is empty).
  const candidates: TokenCandidate[] = [];
  for (const coin of matches) {
    let mint: string | null = null;
    if (coin.id === "solana") {
      mint = NATIVE_SOL_MINT;
    } else {
      try {
        const platforms = await getCoinPlatforms(coin.id);
        const solMint = platforms.solana;
        if (solMint && isValidPublicKey(solMint)) {
          mint = solMint;
        }
      } catch (err) {
        if (err instanceof CoinGeckoError && err.kind === "not-found") {
          continue;
        }
        if (err instanceof CoinGeckoError) {
          return failure(err.kind, err.status, err.message, err.source);
        }
        throw err;
      }
    }
    // Two CoinGecko coins can point at the same mint; list it once.
    if (mint && !candidates.some((c) => c.address === mint)) {
      candidates.push({
        address: mint,
        name: coin.name,
        symbol: coin.symbol,
        chain: "solana",
        coingeckoCoinId: coin.id,
        totalReserveUsd: null,
        marketCapUsd: null,
      });
    }
  }
  if (candidates.length === 0) {
    return failure(
      "not-found",
      404,
      `Ticker "${ticker}" matched CoinGecko coins, but none of them has a Solana mint address.`,
    );
  }
  if (candidates.length === 1) {
    // Unambiguous: exactly the old behaviour — resolve to the one match.
    const only = candidates[0] as TokenCandidate;
    return {
      ok: true,
      token: {
        address: only.address,
        name: only.name,
        symbol: only.symbol,
        coingeckoCoinId: only.coingeckoCoinId,
      },
    };
  }
  // Ambiguous: attach liquidity context (best effort — a failed lookup
  // leaves nulls, it never drops the candidate), then require the
  // user to choose. Nothing is resolved here.
  const enriched = await Promise.all(
    candidates.map(async (candidate) => {
      try {
        const token = await getOnchainToken(candidate.address);
        return {
          ...candidate,
          totalReserveUsd: token.totalReserveUsd,
          marketCapUsd: token.marketCapUsd,
        };
      } catch {
        return candidate;
      }
    }),
  );
  return {
    ok: false,
    ambiguous: true,
    candidates: enriched,
    error: {
      kind: "not-found",
      // 300 Multiple Choices: the request did not resolve to a single
      // token, but the candidates are attached for the user to pick.
      status: 300,
      message: `Ticker "${ticker}" matches ${enriched.length} tokens on Solana. Choose one to investigate.`,
      candidates: enriched,
    },
  };
}

/** Resolve user input to a Solana mint address. */
export async function resolveToken(input: string): Promise<ResolveResult> {
  const trimmed = input.trim();
  if (trimmed === "") {
    return failure("bad-request", 400, "Enter a token address or ticker.");
  }
  if (isValidPublicKey(trimmed)) {
    return resolveAddress(trimmed);
  }
  // Address-shaped but not a valid 32-byte public key: a malformed
  // address, distinct from a valid-but-unresolved address (404) and
  // from a ticker miss. Never sent upstream.
  if (isBase58Address(trimmed) || (trimmed.length >= 32 && !/\s/.test(trimmed))) {
    return failure(
      "invalid-address",
      400,
      "That looks like a Solana address but is not a valid public key (base58 decoding to exactly 32 bytes). Check for missing or extra characters.",
    );
  }
  return resolveTicker(trimmed);
}
