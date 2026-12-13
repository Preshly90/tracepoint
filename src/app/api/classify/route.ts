/**
 * GET /api/classify?address=<solana-address>
 *
 * Classify one Solana address: wallet / system account, executable
 * program, SPL Token or Token-2022 mint, token account, PDA, or
 * unknown. Always returns 200 with the classification when one was
 * produced — `unknown` is a valid classification with a reason, not
 * an error (invalid key, missing account, RPC failure and
 * unsupported layouts all come back as `unknown`). Only a missing
 * `address` parameter is a 400.
 *
 * Per-client rate limiting applies (roadmap §3.2): classification
 * makes an RPC call, so it shares the API limiter and returns a
 * predictable 429 with retry guidance when exceeded.
 */

import { NextResponse, type NextRequest } from "next/server";
import { classifyAddress } from "@/lib/classify";
import {
  apiRateLimiter,
  clientKey,
  tooManyRequestsBody,
} from "@/lib/rate-limit";
import type { ApiErrorBody } from "@/lib/types";

export async function GET(req: NextRequest) {
  const address = req.nextUrl.searchParams.get("address")?.trim() ?? "";
  if (!address) {
    const error: ApiErrorBody = {
      kind: "bad-request",
      message: "Missing required query parameter: ?address=<solana-address>.",
      status: 400,
    };
    return NextResponse.json({ error }, { status: 400 });
  }
  const limit = apiRateLimiter.check(`classify:${clientKey(req)}`);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: tooManyRequestsBody(limit.retryAfterSeconds ?? 60) },
      { status: 429 },
    );
  }

  try {
    // classifyAddress returns unknown states instead of throwing.
    const result = await classifyAddress(address);
    return NextResponse.json(result);
  } catch (err) {
    const body: ApiErrorBody = {
      kind: "unavailable",
      message:
        err instanceof Error
          ? `Address classification failed: ${err.message}`
          : "Address classification failed.",
      status: 502,
      source: "solana-rpc",
    };
    return NextResponse.json({ error: body }, { status: body.status });
  }
}
