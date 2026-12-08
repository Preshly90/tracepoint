/**
 * CoinGecko Pro API client — SERVER ONLY.
 *
 * - Key is read only from `process.env.COINGECKO_API_KEY` and sent as the
 *   `x-cg-pro-api-key` header. The key value is never logged, returned,
 *   or included in any error message.
 * - Never import this module from a client component.
 * - Short in-memory TTL cache (60s) so repeated lookups within a request
 *   burst cost one upstream call. Cache lives per server instance.
 * - Failures are typed (not-found vs unavailable vs rate-limited) and
 *   never disguised as empty data.
 */

import type {
  ChartPoint,
  MarketData,
  SourceRef,
  TokenData,
} from "./types";

export const COINGECKO_ATTRIBUTION = "Data by CoinGecko API";
export const COINGECKO_PRO_BASE = "https://pro-api.coingecko.com/api/v3";
const CACHE_TTL_MS = 60_000;

export type CoinGeckoErrorKind =
  | "not-found"
  | "unavailable"
  | "rate-limited"
  | "unauthorized"
  | "bad-request";

export class CoinGeckoError extends Error {
  kind: CoinGeckoErrorKind;
  status: number;
  source = "coingecko";
  retryAfterSeconds?: number;

  constructor(
    kind: CoinGeckoErrorKind,
    status: number,
    message: string,
    retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "CoinGeckoError";
    this.kind = kind;
    this.status = status;
    if (retryAfterSeconds !== undefined) {
      this.retryAfterSeconds = retryAfterSeconds;
    }
  }
}

/** Browsable source links for figures that came from CoinGecko. */
export function geckoTerminalTokenSource(address: string): SourceRef {
  return {
    label: "CoinGecko Onchain API",
    url: `https://www.geckoterminal.com/solana/tokens/${address}`,
  };
}

export function coinGeckoCoinSource(coinId: string): SourceRef {
  return {
    label: "CoinGecko",
    url: `https://www.coingecko.com/en/coins/${coinId}`,
  };
}

/** Test hook: drop every cached entry. */
export function clearCoinGeckoCache(): void {
  cache.clear();
}

interface CacheEntry {
  data: unknown;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry>();

function getApiKey(): string {
  if (typeof window !== "undefined") {
    throw new CoinGeckoError(
      "unauthorized",
      500,
      "CoinGecko client must only run server-side.",
    );
  }
  const key = process.env.COINGECKO_API_KEY;
  if (!key) {
    throw new CoinGeckoError(
      "unauthorized",
      503,
      "CoinGecko API key is not configured on the server.",
    );
  }
  return key;
}

function toNum(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function toStr(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/**
 * One cached, authenticated GET against the Pro API. `path` is the
 * path+query after `/api/v3`, e.g. `/ping`.
 */
async function cgFetch<T>(path: string): Promise<T> {
  const key = getApiKey();
  const url = `${COINGECKO_PRO_BASE}${path}`;

  const hit = cache.get(url);
  if (hit && hit.expiresAt > Date.now()) return hit.data as T;

  let res: Response;
  try {
    res = await fetch(url, {
      headers: {
        "x-cg-pro-api-key": key,
        accept: "application/json",
      },
      // Never let Next cache upstream data; our own 60s Map is the cache.
      cache: "no-store",
      // A hung upstream must never hang the route: 15s then unavailable.
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    throw new CoinGeckoError(
      "unavailable",
      502,
      `CoinGecko request failed: ${err instanceof Error ? err.message : "network error"}`,
    );
  }

  if (!res.ok) {
    const retryAfter = res.headers.get("retry-after");
    const retryAfterSeconds = retryAfter
      ? Number(retryAfter)
      : undefined;
    if (res.status === 404) {
      throw new CoinGeckoError(
        "not-found",
        404,
        "CoinGecko has no record for this token.",
      );
    }
    if (res.status === 401 || res.status === 403) {
      throw new CoinGeckoError(
        "unauthorized",
        502,
        "CoinGecko rejected the server API key.",
      );
    }
    if (res.status === 429) {
      throw new CoinGeckoError(
        "rate-limited",
        429,
        "CoinGecko rate limit reached. Try again shortly.",
        Number.isFinite(retryAfterSeconds) ? retryAfterSeconds : undefined,
      );
    }
    throw new CoinGeckoError(
      "unavailable",
      502,
      `CoinGecko returned HTTP ${res.status}.`,
    );
  }

  const data = (await res.json()) as T;
  cache.set(url, { data, expiresAt: Date.now() + CACHE_TTL_MS });
  return data;
}

/** Raw shape of GET /onchain/networks/solana/tokens/{address}. */
interface OnchainTokenResponse {
  data?: {
    attributes?: {
      address?: unknown;
      name?: unknown;
      symbol?: unknown;
      decimals?: unknown;
      total_supply?: unknown;
      normalized_total_supply?: unknown;
      price_usd?: unknown;
      market_cap_usd?: unknown;
      fdv_usd?: unknown;
      total_reserve_in_usd?: unknown;
      coingecko_coin_id?: unknown;
      image_url?: unknown;
    };
  };
}

/** Token identity + market figures for one Solana mint address. */
export async function getOnchainToken(address: string): Promise<TokenData> {
  const body = await cgFetch<OnchainTokenResponse>(
    `/onchain/networks/solana/tokens/${encodeURIComponent(address)}`,
  );
  const a = body?.data?.attributes;
  if (!a || !toStr(a.address)) {
    throw new CoinGeckoError(
      "not-found",
      404,
      "CoinGecko has no record for this token.",
    );
  }
  return {
    address: toStr(a.address) ?? address,
    name: toStr(a.name) ?? "Unknown token",
    symbol: toStr(a.symbol) ?? "",
    decimals: toNum(a.decimals),
    totalSupply: toNum(a.normalized_total_supply),
    totalSupplyRaw: toStr(a.total_supply),
    priceUsd: toNum(a.price_usd),
    marketCapUsd: toNum(a.market_cap_usd),
    fdvUsd: toNum(a.fdv_usd),
    totalReserveUsd: toNum(a.total_reserve_in_usd),
    coingeckoCoinId: toStr(a.coingecko_coin_id),
    imageUrl: toStr(a.image_url),
    source: geckoTerminalTokenSource(address),
  };
}

/** Raw shape of GET /coins/{id} (market_data subset). */
interface CoinResponse {
  id?: unknown;
  market_data?: {
    current_price?: Record<string, unknown>;
    market_cap?: Record<string, unknown>;
    total_volume?: Record<string, unknown>;
    price_change_percentage_24h?: unknown;
    price_change_percentage_7d?: unknown;
    price_change_percentage_30d?: unknown;
    last_updated?: unknown;
  };
  platforms?: Record<string, unknown>;
}

/** Market figures for a CoinGecko coin id. */
export async function getCoinMarket(coinId: string): Promise<MarketData> {
  const body = await cgFetch<CoinResponse>(
    `/coins/${encodeURIComponent(coinId)}?localization=false&tickers=false&market_data=true&community_data=false&developer_data=false&sparkline=false`,
  );
  const m = body?.market_data;
  if (!m) {
    throw new CoinGeckoError(
      "not-found",
      404,
      `CoinGecko has no market data for "${coinId}".`,
    );
  }
  return {
    coinId,
    priceUsd: toNum(m.current_price?.usd),
    marketCapUsd: toNum(m.market_cap?.usd),
    totalVolumeUsd24h: toNum(m.total_volume?.usd),
    priceChange24hPct: toNum(m.price_change_percentage_24h),
    priceChange7dPct: toNum(m.price_change_percentage_7d),
    priceChange30dPct: toNum(m.price_change_percentage_30d),
    lastUpdated: toStr(m.last_updated),
    source: coinGeckoCoinSource(coinId),
  };
}

/** Raw shape of GET /coins/{id}/market_chart. */
interface MarketChartResponse {
  prices?: Array<[number, number]>;
}

/** Price history for a CoinGecko coin id. `days` must be 1–365. */
export async function getMarketChart(
  coinId: string,
  days: number,
): Promise<ChartPoint[]> {
  const safeDays = Math.min(365, Math.max(1, Math.floor(days)));
  const body = await cgFetch<MarketChartResponse>(
    `/coins/${encodeURIComponent(coinId)}/market_chart?vs_currency=usd&days=${safeDays}`,
  );
  const prices = Array.isArray(body?.prices) ? body.prices : [];
  return prices
    .filter(
      (p): p is [number, number] =>
        Array.isArray(p) &&
        typeof p[0] === "number" &&
        typeof p[1] === "number" &&
        Number.isFinite(p[1]),
    )
    .map(([timestamp, priceUsd]) => ({ timestamp, priceUsd }));
}

/** One entry from GET /search. */
export interface SearchCoin {
  id: string;
  name: string;
  symbol: string;
  marketCapRank: number | null;
}

interface SearchResponse {
  coins?: Array<{
    id?: unknown;
    name?: unknown;
    symbol?: unknown;
    market_cap_rank?: unknown;
  }>;
}

/** Search CoinGecko coins by name/ticker. */
export async function searchCoins(query: string): Promise<SearchCoin[]> {
  const body = await cgFetch<SearchResponse>(
    `/search?query=${encodeURIComponent(query)}`,
  );
  const coins = Array.isArray(body?.coins) ? body.coins : [];
  return coins
    .filter((c) => toStr(c.id) && toStr(c.symbol))
    .map((c) => ({
      id: toStr(c.id) as string,
      name: toStr(c.name) ?? "",
      symbol: toStr(c.symbol) as string,
      marketCapRank: toNum(c.market_cap_rank),
    }));
}

/**
 * Platform addresses for a CoinGecko coin id, e.g. `{ solana: "<mint>" }`.
 * Used by ticker resolution to find the Solana mint.
 */
export async function getCoinPlatforms(
  coinId: string,
): Promise<Record<string, string>> {
  const body = await cgFetch<CoinResponse>(
    `/coins/${encodeURIComponent(coinId)}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false&sparkline=false`,
  );
  const platforms = body?.platforms ?? {};
  const out: Record<string, string> = {};
  for (const [chain, addr] of Object.entries(platforms)) {
    if (typeof addr === "string" && addr !== "") out[chain] = addr;
  }
  return out;
}

/** Cheap liveness check for /api/health (cached 60s like everything else). */
export async function pingCoinGecko(): Promise<boolean> {
  try {
    const body = await cgFetch<{ gecko_says?: unknown }>("/ping");
    return typeof body?.gecko_says === "string";
  } catch {
    return false;
  }
}
