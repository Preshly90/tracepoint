/**
 * Input resolution: a pasted Solana mint address or a ticker symbol
 * becomes a resolved { address, name, symbol } — or a typed not-found.
 *
 * - Base58 address (32–44 chars): verified against CoinGecko's onchain
 *   endpoint, so a well-formed address for a token CoinGecko has never
 *   seen is still a clean not-found, not a silent pass-through.
 * - Ticker: CoinGecko /search, exact symbol match (case-insensitive),
 *   best market-cap rank first; the first match that lists a Solana
 *   platform address wins. At most 4 platform lookups per resolve.
 */

import {
  CoinGeckoError,
  getCoinPlatforms,
  getOnchainToken,
  searchCoins,
} from "./coingecko";
import { isBase58Address } from "./solana";
import type { ApiErrorBody, ResolvedToken } from "./types";

export type ResolveResult =
  | { ok: true; token: ResolvedToken }
  | { ok: false; error: ApiErrorBody };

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
  for (const coin of matches) {
    if (coin.id === "solana") {
      return {
        ok: true,
        token: {
          address: NATIVE_SOL_MINT,
          name: coin.name,
          symbol: coin.symbol,
          coingeckoCoinId: coin.id,
        },
      };
    }
    try {
      const platforms = await getCoinPlatforms(coin.id);
      const mint = platforms.solana;
      if (mint && isBase58Address(mint)) {
        return {
          ok: true,
          token: {
            address: mint,
            name: coin.name,
            symbol: coin.symbol,
            coingeckoCoinId: coin.id,
          },
        };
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
  return failure(
    "not-found",
    404,
    `Ticker "${ticker}" matched CoinGecko coins, but none of them has a Solana mint address.`,
  );
}

/** Resolve user input to a Solana mint address. */
export async function resolveToken(input: string): Promise<ResolveResult> {
  const trimmed = input.trim();
  if (trimmed === "") {
    return failure("bad-request", 400, "Enter a token address or ticker.");
  }
  if (isBase58Address(trimmed)) {
    return resolveAddress(trimmed);
  }
  return resolveTicker(trimmed);
}
