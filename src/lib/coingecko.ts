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
import type { SeriesPoint } from "./signals/types";
import { aggregatePoolVolumeSeries } from "./history";
import { BoundedCache } from "./rate-limit";

export const COINGECKO_ATTRIBUTION = "Data by CoinGecko API";
export const COINGECKO_PRO_BASE = "https://pro-api.coingecko.com/api/v3";
const CACHE_TTL_MS = 60_000;
/** Hard bound on cached responses; least-recently-used entries evict. */
const CACHE_MAX_ENTRIES = 500;

export type CoinGeckoErrorKind =
  | "not-found"
  | "unavailable"
  | "rate-limited"
  | "unauthorized"
  | "bad-request"
  | "timeout"
  | "malformed-response";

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

/**
 * Bounded LRU/TTL cache. Keys are the full request URL (endpoint +
 * token/pool identity + query parameters, normalised by construction
 * at each call site); the API key travels in a header only and never
 * appears in a key, log, or error.
 */
const cache = new BoundedCache<unknown>({
  maxEntries: CACHE_MAX_ENTRIES,
  defaultTtlMs: CACHE_TTL_MS,
});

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
  if (hit) return hit.value as T;

  let res: Response;
  try {
    res = await fetch(url, {
      headers: {
        "x-cg-pro-api-key": key,
        accept: "application/json",
      },
      // Never let Next cache upstream data; our bounded cache is the cache.
      cache: "no-store",
      // A hung upstream must never hang the route: 15s then unavailable.
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    const timedOut =
      err instanceof Error &&
      (err.name === "TimeoutError" || err.name === "AbortError");
    throw new CoinGeckoError(
      timedOut ? "timeout" : "unavailable",
      timedOut ? 504 : 502,
      timedOut
        ? "CoinGecko request timed out after 15 seconds."
        : `CoinGecko request failed: ${err instanceof Error ? err.message : "network error"}`,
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

  let data: T;
  try {
    data = (await res.json()) as T;
  } catch {
    throw new CoinGeckoError(
      "malformed-response",
      502,
      "CoinGecko returned a malformed (non-JSON) response.",
    );
  }
  cache.set(url, data);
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

// ---------------------------------------------------------------------------
// Pool-level history (Phase 2, P0).
//
// Genuine pool-level observations from the CoinGecko Onchain API:
// - `GET /onchain/networks/solana/tokens/{address}/pools` — current
//   per-pool reserves (`reserve_in_usd`), 24h volume and the reported
//   pool fee (`pool_fee_percentage`), plus the DEX for each pool.
// - `GET /onchain/networks/solana/pools/{pool}/ohlcv/{timeframe}` —
//   per-pool OHLCV candles; the `volume_usd` element of each candle is
//   real observed per-pool volume history (timestamps are Unix seconds).
//
// What the documented Onchain API does NOT expose: a historical
// liquidity (reserve) series per pool. Only the current reserve
// snapshot is available, so `getTokenPoolHistory` reports liquidity
// history as unavailable with that reason instead of inventing one.
// Historical detectors must therefore run on the per-pool volume
// series (real) and treat the liquidity series as absent.
// ---------------------------------------------------------------------------

/** One pool from GET /onchain/networks/solana/tokens/{address}/pools. */
export interface PoolInfo {
  address: string;
  name: string;
  /** CoinGecko DEX id, e.g. "raydium", "raydium-clmm", "orca". Null when unreported. */
  dexId: string | null;
  /** Current total reserves, USD (`reserve_in_usd`). Null when unreported. */
  reserveUsd: number | null;
  /** 24h volume, USD. Null when unreported. */
  volume24hUsd: number | null;
  /** Reported pool fee, percent (e.g. 0.25 means 0.25%). Null when unreported. */
  feePct: number | null;
  baseTokenPriceUsd: number | null;
  poolCreatedAt: string | null;
  /** GeckoTerminal pool page for this pool. */
  sourceUrl: string;
}

interface TokenPoolsResponse {
  data?: Array<{
    attributes?: {
      address?: unknown;
      name?: unknown;
      reserve_in_usd?: unknown;
      volume_usd?: { h24?: unknown };
      pool_fee_percentage?: unknown;
      base_token_price_usd?: unknown;
      pool_created_at?: unknown;
    };
    relationships?: {
      dex?: { data?: { id?: unknown } };
    };
  }>;
}

/** Top pools for a token, highest reserve first. Page 1 only (10 pools). */
export async function getTokenPools(address: string): Promise<PoolInfo[]> {
  const body = await cgFetch<TokenPoolsResponse>(
    `/onchain/networks/solana/tokens/${encodeURIComponent(address)}/pools?page=1`,
  );
  const rows = Array.isArray(body?.data) ? body.data : [];
  const pools: PoolInfo[] = [];
  for (const row of rows) {
    const a = row?.attributes;
    const addr = toStr(a?.address);
    if (!addr) continue;
    pools.push({
      address: addr,
      name: toStr(a?.name) ?? addr,
      dexId: toStr(row?.relationships?.dex?.data?.id),
      reserveUsd: toNum(a?.reserve_in_usd),
      volume24hUsd: toNum(a?.volume_usd?.h24),
      feePct: toNum(a?.pool_fee_percentage),
      baseTokenPriceUsd: toNum(a?.base_token_price_usd),
      poolCreatedAt: toStr(a?.pool_created_at),
      sourceUrl: `https://www.geckoterminal.com/solana/pools/${addr}`,
    });
  }
  // Highest reserve first; unreported reserves sort last.
  pools.sort((x, y) => (y.reserveUsd ?? -1) - (x.reserveUsd ?? -1));
  return pools;
}

/** One OHLCV candle. `t` is Unix epoch milliseconds; `volumeUsd` is the candle's traded volume. */
export interface PoolCandle {
  t: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volumeUsd: number;
}

interface PoolOhlcvResponse {
  data?: {
    attributes?: {
      ohlcv_list?: Array<[number, number, number, number, number, number]>;
    };
  };
}

export type OhlcvTimeframe = "day" | "hour" | "minute";

/**
 * Per-pool OHLCV candles, oldest first. The API returns newest first
 * with Unix-second timestamps and at most 1000 candles; `limit` is
 * clamped to 1–1000. Malformed candles (non-finite values, negative
 * volume, bad timestamp) are dropped, never repaired.
 */
export async function getPoolOhlcv(
  poolAddress: string,
  timeframe: OhlcvTimeframe,
  opts: { aggregate?: number; limit?: number; beforeTimestamp?: number } = {},
): Promise<PoolCandle[]> {
  const aggregate = Math.max(1, Math.floor(opts.aggregate ?? 1));
  const limit = Math.min(1000, Math.max(1, Math.floor(opts.limit ?? 30)));
  const params = new URLSearchParams({
    aggregate: String(aggregate),
    limit: String(limit),
    currency: "usd",
  });
  if (opts.beforeTimestamp !== undefined) {
    params.set("before_timestamp", String(Math.floor(opts.beforeTimestamp)));
  }
  const body = await cgFetch<PoolOhlcvResponse>(
    `/onchain/networks/solana/pools/${encodeURIComponent(poolAddress)}/ohlcv/${timeframe}?${params.toString()}`,
  );
  const list = Array.isArray(body?.data?.attributes?.ohlcv_list)
    ? body.data.attributes.ohlcv_list
    : [];
  const candles: PoolCandle[] = [];
  for (const row of list) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const [ts, open, high, low, close, volumeUsd] = row;
    if (
      ![ts, open, high, low, close, volumeUsd].every(
        (v) => typeof v === "number" && Number.isFinite(v),
      )
    ) {
      continue;
    }
    if (ts <= 0 || volumeUsd < 0) continue;
    candles.push({
      t: ts * 1000, // API timestamps are Unix seconds.
      open,
      high,
      low,
      close,
      volumeUsd,
    });
  }
  // API returns newest first; detectors expect oldest first.
  candles.sort((a, b) => a.t - b.t);
  return candles;
}

/** Per-pool volume series with the pool's current snapshot figures. */
export interface PoolVolumeSeries {
  poolAddress: string;
  dexId: string | null;
  reserveUsd: number | null;
  feePct: number | null;
  points: SeriesPoint[];
  firstT: number | null;
  lastT: number | null;
  fetchedAt: string;
}

/** Liquidity history is not exposed by the documented Onchain API. */
export const POOL_LIQUIDITY_HISTORY_UNAVAILABLE =
  "CoinGecko's documented Onchain API reports current per-pool reserves but no historical liquidity series, so no liquidity history is available for this token. Only the current reserve snapshot per pool is shown; the liquidity-trend and price–liquidity-divergence checks could not run.";

export interface TokenPoolHistory {
  tokenAddress: string;
  /** Top pools by reserve (at most `maxPools`), with current snapshots. */
  pools: PoolInfo[];
  poolsFetchedAt: string;
  volume: {
    /** Token-level daily volume: per-pool volumes summed on common timestamps. */
    aggregated: SeriesPoint[];
    perPool: PoolVolumeSeries[];
    poolsIncluded: number;
    poolsTotal: number;
    /** Timestamps dropped because not every pool reported that day. */
    droppedTimestamps: number;
    fetchedAt: string;
  };
  liquidity: {
    available: false;
    reason: string;
    /** Current reserve snapshot per pool (the only liquidity history the API offers). */
    currentReserves: Array<{
      poolAddress: string;
      reserveUsd: number | null;
      fetchedAt: string;
    }>;
    fetchedAt: string;
  };
  fetchedAt: string;
}

/**
 * Pool-level history for a token: top pools (current reserves, fees,
 * DEX) plus real per-pool daily volume history from OHLCV candles.
 * At most `maxPools` pools are queried for candles (default 5) to bound
 * upstream calls; the rest still appear in `pools` with their current
 * snapshot. OHLCV for a pool that fails is skipped, never zero-filled,
 * and the pool is excluded from the aggregate (see `poolsIncluded`).
 */
export async function getTokenPoolHistory(
  address: string,
  days: number,
  opts: { maxPools?: number } = {},
): Promise<TokenPoolHistory> {
  const fetchedAt = new Date().toISOString();
  const safeDays = Math.min(365, Math.max(1, Math.floor(days)));
  const maxPools = Math.min(10, Math.max(1, Math.floor(opts.maxPools ?? 5)));

  const pools = await getTokenPools(address);
  const candlePools = pools.slice(0, maxPools);

  const perPool: PoolVolumeSeries[] = [];
  await Promise.all(
    candlePools.map(async (pool) => {
      try {
        const candles = await getPoolOhlcv(pool.address, "day", {
          limit: safeDays,
        });
        const points: SeriesPoint[] = candles.map((c) => ({
          t: c.t,
          value: c.volumeUsd,
        }));
        perPool.push({
          poolAddress: pool.address,
          dexId: pool.dexId,
          reserveUsd: pool.reserveUsd,
          feePct: pool.feePct,
          points,
          firstT: points.length > 0 ? points[0].t : null,
          lastT: points.length > 0 ? points[points.length - 1].t : null,
          fetchedAt,
        });
      } catch {
        // One pool's candles failing must not fail the whole history:
        // the pool is excluded from the aggregate, never zero-filled.
      }
    }),
  );
  // Keep per-pool series in reserve order for a stable response.
  perPool.sort(
    (a, b) =>
      pools.findIndex((p) => p.address === a.poolAddress) -
      pools.findIndex((p) => p.address === b.poolAddress),
  );

  const aggregated = aggregatePoolVolumeSeries(perPool);

  return {
    tokenAddress: address,
    pools,
    poolsFetchedAt: fetchedAt,
    volume: {
      aggregated: aggregated.points,
      perPool,
      poolsIncluded: aggregated.poolsIncluded,
      poolsTotal: aggregated.poolsTotal,
      droppedTimestamps: aggregated.droppedTimestamps,
      fetchedAt,
    },
    liquidity: {
      available: false,
      reason: POOL_LIQUIDITY_HISTORY_UNAVAILABLE,
      currentReserves: pools.map((p) => ({
        poolAddress: p.address,
        reserveUsd: p.reserveUsd,
        fetchedAt,
      })),
      fetchedAt,
    },
    fetchedAt,
  };
}

