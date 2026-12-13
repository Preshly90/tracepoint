/**
 * Liquidity snapshot collector (roadmap §4.1).
 *
 * GET  /api/snapshots?address=<mint>
 *   Stored snapshot summary for the mint: capture count, observation
 *   window, confidence, per-pool reserve series. Migration figures
 *   are present only when enough real observations exist.
 * POST /api/snapshots  { address }
 *   Collect one snapshot now: fetch the token's current pools from
 *   CoinGecko Onchain and record them. Repeat collections inside a
 *   minute are deduplicated per pool.
 *
 * Storage is a bounded in-memory store (no database is configured in
 * this deployment) — records do not survive a redeploy, and the
 * summary note says so. History is never fabricated.
 */

import { NextResponse, type NextRequest } from "next/server";
import { getTokenPools } from "@/lib/coingecko";
import { isValidPublicKey } from "@/lib/solana";
import {
  apiRateLimiter,
  clientKey,
  tooManyRequestsBody,
} from "@/lib/rate-limit";
import {
  getPoolSnapshots,
  recordPoolSnapshots,
  summariseSnapshots,
} from "@/lib/snapshots";
import { toApiErrorBody } from "@/lib/types";

function invalidAddress() {
  return NextResponse.json(
    {
      error: {
        kind: "invalid-address",
        message:
          "Not a valid Solana address (base58 public key, exactly 32 bytes when decoded).",
        status: 400,
      },
    },
    { status: 400 },
  );
}

function rateLimited(req: NextRequest) {
  const limit = apiRateLimiter.check(`snapshots:${clientKey(req)}`);
  return limit.allowed
    ? null
    : NextResponse.json(
        { error: tooManyRequestsBody(limit.retryAfterSeconds ?? 60) },
        { status: 429 },
      );
}

export async function GET(req: NextRequest) {
  const address = req.nextUrl.searchParams.get("address")?.trim() ?? "";
  if (!isValidPublicKey(address)) return invalidAddress();
  const limited = rateLimited(req);
  if (limited) return limited;
  return NextResponse.json({
    summary: summariseSnapshots(address),
    records: getPoolSnapshots(address).slice(-500),
  });
}

export async function POST(req: NextRequest) {
  const limited = rateLimited(req);
  if (limited) return limited;

  let body: unknown;
  try {
    const raw = await req.text();
    if (raw.length > 4096) {
      return NextResponse.json(
        {
          error: {
            kind: "bad-request",
            message: "Request body too large.",
            status: 413,
          },
        },
        { status: 413 },
      );
    }
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json(
      {
        error: {
          kind: "bad-request",
          message: "Request body must be valid JSON.",
          status: 400,
        },
      },
      { status: 400 },
    );
  }
  const address =
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as { address?: unknown }).address
      : undefined;
  if (typeof address !== "string" || !isValidPublicKey(address.trim())) {
    return invalidAddress();
  }
  const mint = address.trim();

  try {
    const pools = await getTokenPools(mint);
    const capturedAt = new Date().toISOString();
    const recorded = recordPoolSnapshots(mint, pools, capturedAt);
    return NextResponse.json({
      recorded,
      capturedAt,
      poolsSeen: pools.length,
      summary: summariseSnapshots(mint),
    });
  } catch (err) {
    const apiErr = toApiErrorBody(err);
    return NextResponse.json({ error: apiErr }, { status: apiErr.status });
  }
}
