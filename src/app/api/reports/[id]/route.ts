/**
 * GET /api/reports/[id] — fetch one stored investigation report.
 *
 * Returns the full report JSON (findings, evidence, methodology,
 * limitations, coverage, fingerprint, memo) or 404 when the id is
 * unknown or the report has expired. Reports live in a bounded
 * in-memory store and do not survive a redeploy (see src/lib/reports.ts).
 */
import type { NextRequest } from "next/server";
import { getReport } from "@/lib/reports";

export async function GET(
  _request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const report = getReport(id);
  if (!report) {
    return Response.json(
      {
        error:
          "Report not found. It may have expired (stored reports live 24 hours) or the deployment may have restarted since it was created.",
      },
      { status: 404 },
    );
  }
  return Response.json({ report });
}
