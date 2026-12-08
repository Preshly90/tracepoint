import { NextResponse } from "next/server";

/**
 * Health / status stub — honest "not implemented" state, never fake data.
 * Milestone 1: the shell only. The data layer (Milestone 2) will add
 * /api/token, /api/memo and related routes under src/app/api/.
 */
export async function GET() {
  return NextResponse.json({
    service: "tracepoint",
    milestone: 1,
    status: "shell-only",
    dataLayer: "not-implemented",
    analysisEngine: "not-implemented",
    proofLayer: "not-implemented",
  });
}
