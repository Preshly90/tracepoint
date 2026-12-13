/**
 * GET /api/tx?signature=<base58 signature>
 *
 * Transaction-backed reconstruction (roadmap §4.2): decoded
 * instructions, token transfers, balance changes, slot/time and
 * source link for one mainnet transaction, with observed facts
 * separated from interpretation. Signature format is validated
 * before any RPC call; per-client rate limiting applies.
 */

import { NextResponse, type NextRequest } from "next/server";
import {
  apiRateLimiter,
  clientKey,
  tooManyRequestsBody,
} from "@/lib/rate-limit";
import { fetchTxReconstruction } from "@/lib/tx-reconstruction";
import { toApiErrorBody } from "@/lib/types";

export async function GET(req: NextRequest) {
  const signature = req.nextUrl.searchParams.get("signature")?.trim() ?? "";
  if (!signature) {
    return NextResponse.json(
      {
        error: {
          kind: "bad-request",
          message: "Missing required query parameter: ?signature=<tx signature>.",
          status: 400,
        },
      },
      { status: 400 },
    );
  }
  const limit = apiRateLimiter.check(`tx:${clientKey(req)}`);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: tooManyRequestsBody(limit.retryAfterSeconds ?? 60) },
      { status: 429 },
    );
  }
  try {
    const reconstruction = await fetchTxReconstruction(signature);
    return NextResponse.json(reconstruction);
  } catch (err) {
    const body = toApiErrorBody(err);
    return NextResponse.json({ error: body }, { status: body.status });
  }
}
