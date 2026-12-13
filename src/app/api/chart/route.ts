/**
 * GET /api/chart?address=<mint>&days=<1|7|14|30|90|180|365>
 *
 * Price history for a token, via the CoinGecko coin linked from its
 * onchain record. Tokens with no linked CoinGecko coin have no chart —
 * that is reported as a 404 with the reason, never an empty series
 * passed off as data.
 *
 * Reliability: per-client rate limiting (30/min), request coalescing
 * for concurrent identical lookups, and a bounded cache (200 entries,
 * 120s TTL). A cache hit returns the original `fetchedAt` — the
 * retrieval time — so source timestamps are never rewritten.
 */

import { NextResponse, type NextRequest } from "next/server";
import {
  COINGECKO_ATTRIBUTION,
  CoinGeckoError,
  getMarketChart,
  getOnchainToken,
  getTokenPoolHistory,
  type TokenPoolHistory,
} from "@/lib/coingecko";
import { isValidPublicKey } from "@/lib/solana";
import {
  apiRateLimiter,
  BoundedCache,
  clientKey,
  coalesce,
  tooManyRequestsBody,
} from "@/lib/rate-limit";
import { toApiErrorBody, type ChartResponse } from "@/lib/types";

const ALLOWED_DAYS = [1, 7, 14, 30, 90, 180, 365];

/**
 * Chart response with optional pool history (`?include=pools`).
 * `poolHistory` is real per-pool volume history + current reserve
 * snapshots from `getTokenPoolHistory`; there is no historical
 * liquidity series (the API exposes only current reserves), so
 * `poolHistory.liquidity.available` is always false with the reason.
 */
export type ChartResponseWithPools = ChartResponse & {
  poolHistory?: TokenPoolHistory;
  /** Why pool history is absent when `?include=pools` was requested. */
  poolHistoryUnavailable?: string;
  /** Why the price series is empty when pools were still served. */
  priceUnavailable?: string;
};

/** Successful chart responses only; keyed by address + days + pools flag. */
const chartCache = new BoundedCache<ChartResponseWithPools>({
  maxEntries: 200,
  defaultTtlMs: 120_000,
});

export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const address = params.get("address")?.trim() ?? "";
  const daysRaw = params.get("days")?.trim() ?? "7";

  if (!address) {
    return NextResponse.json(
      {
        error: {
          kind: "bad-request",
          message: "Missing required query parameter: ?address=<mint>.",
          status: 400,
        },
      },
      { status: 400 },
    );
  }
  if (!isValidPublicKey(address)) {
    return NextResponse.json(
      {
        error: {
          kind: "invalid-address",
          message: "Not a valid Solana address (base58 public key, exactly 32 bytes when decoded).",
          status: 400,
        },
      },
      { status: 400 },
    );
  }

  const days = Number(daysRaw);
  if (!ALLOWED_DAYS.includes(days)) {
    return NextResponse.json(
      {
        error: {
          kind: "bad-request",
          message: `Invalid days value. Allowed: ${ALLOWED_DAYS.join(", ")}.`,
          status: 400,
        },
      },
      { status: 400 },
    );
  }

  const limit = apiRateLimiter.check(`chart:${clientKey(req)}`);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: tooManyRequestsBody(limit.retryAfterSeconds ?? 60) },
      { status: 429 },
    );
  }

  const includePools = (params.get("include") ?? "")
    .split(",")
    .map((s) => s.trim())
    .includes("pools");

  const cacheKey = `chart:${address}:${days}:${includePools ? "pools" : "base"}`;
  const cached = chartCache.get(cacheKey);
  if (cached) {
    // Original `fetchedAt` is preserved: it is the retrieval time.
    return NextResponse.json(cached.value);
  }

  try {
    const body = await coalesce(cacheKey, () =>
      buildChartWithPools(address, days, includePools),
    );
    chartCache.set(cacheKey, body);
    return NextResponse.json(body);
  } catch (err) {
    if (err instanceof CoinGeckoError && err.kind === "not-found") {
      // Keeps the specific message: no token vs no linked CoinGecko coin.
      return NextResponse.json(
        {
          error: {
            kind: "not-found",
            message: err.message,
            status: 404,
          },
        },
        { status: 404 },
      );
    }
    const apiErr = toApiErrorBody(err);
    return NextResponse.json({ error: apiErr }, { status: apiErr.status });
  }
}

/** Upstream fetch for one address + days window. */
async function buildChart(address: string, days: number): Promise<ChartResponse> {
  const token = await getOnchainToken(address);
  if (!token.coingeckoCoinId) {
    throw new CoinGeckoError(
      "not-found",
      404,
      "No CoinGecko market chart is available for this token (no linked CoinGecko coin).",
    );
  }
  const points = await getMarketChart(token.coingeckoCoinId, days);
  const body: ChartResponse = {
    address,
    coinId: token.coingeckoCoinId,
    days,
    points,
    source: {
      label: "CoinGecko",
      url: `https://www.coingecko.com/en/coins/${token.coingeckoCoinId}`,
    },
    fetchedAt: new Date().toISOString(),
    attribution: COINGECKO_ATTRIBUTION,
  };
  return body;
}

/**
 * Price chart plus, when requested, best-effort pool history.
 * Pool history is fetched in parallel and never fails the chart:
 * a failed pool fetch is reported as `poolHistoryUnavailable`.
 * When the token has no linked CoinGecko coin (price 404) but pool
 * history succeeds, the pools are still served with empty points and
 * `priceUnavailable` — pools do not need a coin id. Any other price
 * failure (rate limit, upstream error) is rethrown unchanged.
 */
async function buildChartWithPools(
  address: string,
  days: number,
  includePools: boolean,
): Promise<ChartResponseWithPools> {
  if (!includePools) return buildChart(address, days);
  const [price, pools] = await Promise.allSettled([
    buildChart(address, days),
    getTokenPoolHistory(address, days),
  ]);
  const poolPart =
    pools.status === "fulfilled"
      ? { poolHistory: pools.value }
      : {
          poolHistoryUnavailable:
            pools.reason instanceof Error
              ? pools.reason.message
              : "Pool history could not be fetched.",
        };
  if (price.status === "fulfilled") return { ...price.value, ...poolPart };
  if (
    pools.status === "fulfilled" &&
    price.reason instanceof CoinGeckoError &&
    price.reason.kind === "not-found"
  ) {
    return {
      address,
      coinId: "",
      days,
      points: [],
      source: {
        label: "CoinGecko",
        url: "https://www.coingecko.com",
      },
      fetchedAt: new Date().toISOString(),
      attribution: COINGECKO_ATTRIBUTION,
      priceUnavailable: price.reason.message,
      ...poolPart,
    };
  }
  throw price.reason;
}
