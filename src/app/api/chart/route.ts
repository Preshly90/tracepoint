/**
 * GET /api/chart?address=<mint>&days=<1|7|14|30|90|180|365>
 *
 * Price history for a token, via the CoinGecko coin linked from its
 * onchain record. Tokens with no linked CoinGecko coin have no chart —
 * that is reported as a 404 with the reason, never an empty series
 * passed off as data.
 */

import { NextResponse, type NextRequest } from "next/server";
import {
  COINGECKO_ATTRIBUTION,
  CoinGeckoError,
  getMarketChart,
  getOnchainToken,
} from "@/lib/coingecko";
import { isBase58Address } from "@/lib/solana";
import { toApiErrorBody, type ChartResponse } from "@/lib/types";

const ALLOWED_DAYS = [1, 7, 14, 30, 90, 180, 365];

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

  try {
    const token = await getOnchainToken(address);
    if (!token.coingeckoCoinId) {
      return NextResponse.json(
        {
          error: {
            kind: "not-found",
            message:
              "No CoinGecko market chart is available for this token (no linked CoinGecko coin).",
            status: 404,
          },
        },
        { status: 404 },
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
    return NextResponse.json(body);
  } catch (err) {
    if (err instanceof CoinGeckoError && err.kind === "not-found") {
      return NextResponse.json(
        {
          error: {
            kind: "not-found",
            message: "No token found on Solana for this address.",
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
