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
} from "@/lib/coingecko";
import { isBase58Address } from "@/lib/solana";
import {
  apiRateLimiter,
  BoundedCache,
  clientKey,
  coalesce,
  tooManyRequestsBody,
} from "@/lib/rate-limit";
import { toApiErrorBody, type ChartResponse } from "@/lib/types";

const ALLOWED_DAYS = [1, 7, 14, 30, 90, 180, 365];

/** Successful chart responses only; keyed by address + days. */
const chartCache = new BoundedCache<ChartResponse>({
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
  if (!isBase58Address(address)) {
    return NextResponse.json(
      {
        error: {
          kind: "invalid-address",
          message: "Not a valid Solana address (base58, 32–44 characters).",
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

  const cacheKey = `chart:${address}:${days}`;
  const cached = chartCache.get(cacheKey);
  if (cached) {
    // Original `fetchedAt` is preserved: it is the retrieval time.
    return NextResponse.json(cached.value);
  }

  try {
    const body = await coalesce(cacheKey, () => buildChart(address, days));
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
