/**
 * GET /api/quote?address=<mint>&amountRaw=<base units>&slippageBps=<n>
 *
 * Indicative Jupiter route quote for selling the token into wrapped
 * SOL (roadmap §4.4), for comparison against the pool-aware model
 * estimate. Time-sensitive: the response carries its quote
 * timestamp. Per-client rate limiting applies; mint address and
 * amount are validated before any upstream call.
 */

import { NextResponse, type NextRequest } from "next/server";
import { getJupiterQuote } from "@/lib/jupiter";
import {
  apiRateLimiter,
  clientKey,
  tooManyRequestsBody,
} from "@/lib/rate-limit";
import { isValidPublicKey } from "@/lib/solana";
import { toApiErrorBody } from "@/lib/types";

export async function GET(req: NextRequest) {
  const address = req.nextUrl.searchParams.get("address")?.trim() ?? "";
  const amountRaw = req.nextUrl.searchParams.get("amountRaw")?.trim() ?? "";
  const slippageRaw = req.nextUrl.searchParams.get("slippageBps");
  const slippageBps =
    slippageRaw !== null && Number.isFinite(Number(slippageRaw))
      ? Number(slippageRaw)
      : 100;

  if (!isValidPublicKey(address)) {
    return NextResponse.json(
      {
        error: {
          kind: "invalid-address",
          message:
            "Not a valid Solana mint address (base58 public key, exactly 32 bytes when decoded).",
          status: 400,
        },
      },
      { status: 400 },
    );
  }
  if (!/^\d+$/.test(amountRaw) || amountRaw === "0") {
    return NextResponse.json(
      {
        error: {
          kind: "bad-request",
          message:
            "amountRaw must be a positive integer string of base units.",
          status: 400,
        },
      },
      { status: 400 },
    );
  }
  const limit = apiRateLimiter.check(`quote:${clientKey(req)}`);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: tooManyRequestsBody(limit.retryAfterSeconds ?? 60) },
      { status: 429 },
    );
  }
  try {
    const quote = await getJupiterQuote(address, amountRaw, slippageBps);
    return NextResponse.json(quote);
  } catch (err) {
    const body = toApiErrorBody(err);
    return NextResponse.json({ error: body }, { status: body.status });
  }
}
