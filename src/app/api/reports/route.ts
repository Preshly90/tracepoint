/**
 * POST /api/reports — build and store a shareable investigation report.
 *
 * Body: `{ memo, anchorTx? }` where `memo` is a due-diligence memo
 * object (see src/lib/memo.ts). The fingerprint and the stable report
 * ID are computed server-side from the memo — the client never supplies
 * them. Returns 201 `{ report, url }`.
 *
 * GET /api/reports — public index of stored reports (id, token,
 * generatedAt, fingerprint). Bounded in-memory store: reports do not
 * survive a redeploy or restart (see src/lib/reports.ts).
 */
import type { NextRequest } from "next/server";
import {
  buildReport,
  listReports,
  reportUrl,
  storeReport,
  validateReportRequest,
} from "@/lib/reports";

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error: "Request body must be valid JSON." },
      { status: 400 },
    );
  }

  const validated = validateReportRequest(body);
  if (!validated.ok) {
    return Response.json({ error: validated.error }, { status: 400 });
  }

  const report = await buildReport({
    memo: validated.memo,
    anchorTx: validated.anchorTx,
  });
  storeReport(report);
  return Response.json(
    { report, url: reportUrl(report.id) },
    { status: 201 },
  );
}

export async function GET() {
  return Response.json({ reports: listReports() });
}
