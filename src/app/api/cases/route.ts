/**
 * Multi-token cases (roadmap §4.6).
 *
 * GET  /api/cases            list cases (bounded in-memory store)
 * GET  /api/cases?id=<id>    one case
 * POST /api/cases            { name } create a case
 *                            { caseId, item: { kind, value, label? } }
 *                            add an item to a case
 *                            { caseId, export: { report?, evidence?,
 *                              fingerprint? } } export bundle
 *
 * Strict schema validation, body-size cap and per-client rate
 * limiting on every path. Cases do not survive a redeploy; the
 * export bundle is the durable artefact.
 */

import { NextResponse, type NextRequest } from "next/server";
import {
  addCaseItem,
  buildCaseExport,
  createCase,
  getCase,
  listCases,
  validateCaseItem,
  CASE_STORE_NOTE,
} from "@/lib/cases";
import {
  apiRateLimiter,
  clientKey,
  tooManyRequestsBody,
} from "@/lib/rate-limit";

const MAX_BODY_BYTES = 256 * 1024;

function badRequest(message: string, status = 400) {
  return NextResponse.json(
    { error: { kind: "bad-request", message, status } },
    { status },
  );
}

export async function GET(req: NextRequest) {
  const limit = apiRateLimiter.check(`cases:${clientKey(req)}`);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: tooManyRequestsBody(limit.retryAfterSeconds ?? 60) },
      { status: 429 },
    );
  }
  const id = req.nextUrl.searchParams.get("id")?.trim();
  if (id) {
    const found = getCase(id);
    if (!found) {
      return NextResponse.json(
        {
          error: {
            kind: "not-found",
            message: "Case not found (it may have expired).",
            status: 404,
          },
        },
        { status: 404 },
      );
    }
    return NextResponse.json({ case: found, note: CASE_STORE_NOTE });
  }
  return NextResponse.json({ cases: listCases(), note: CASE_STORE_NOTE });
}

export async function POST(req: NextRequest) {
  const limit = apiRateLimiter.check(`cases:${clientKey(req)}`);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: tooManyRequestsBody(limit.retryAfterSeconds ?? 60) },
      { status: 429 },
    );
  }
  let body: unknown;
  try {
    const raw = await req.text();
    if (raw.length > MAX_BODY_BYTES) {
      return badRequest("Request body too large.", 413);
    }
    body = JSON.parse(raw);
  } catch {
    return badRequest("Request body must be valid JSON.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return badRequest("Request body must be a JSON object.");
  }
  const b = body as Record<string, unknown>;

  // Create.
  if (typeof b.name === "string" && b.caseId === undefined) {
    const created = createCase(b.name);
    return NextResponse.json(
      { case: created, note: CASE_STORE_NOTE },
      { status: 201 },
    );
  }

  if (typeof b.caseId !== "string" || b.caseId.trim() === "") {
    return badRequest(
      "Provide { name } to create a case, or { caseId, item } / { caseId, export }.",
    );
  }
  const caseId = b.caseId.trim();

  // Export bundle.
  if (b.export !== undefined) {
    const existing = getCase(caseId);
    if (!existing) return badRequest("Case not found (it may have expired).", 404);
    const parts =
      b.export && typeof b.export === "object" && !Array.isArray(b.export)
        ? (b.export as Record<string, unknown>)
        : {};
    const bundle = buildCaseExport(existing, {
      report: parts.report,
      evidence: parts.evidence,
      fingerprint:
        typeof parts.fingerprint === "string" ? parts.fingerprint : null,
    });
    return NextResponse.json(bundle);
  }

  // Add item.
  const itemRaw =
    b.item && typeof b.item === "object" && !Array.isArray(b.item)
      ? (b.item as Record<string, unknown>)
      : null;
  if (!itemRaw) return badRequest("Provide an item object { kind, value }.");
  const validation = validateCaseItem(itemRaw.kind, itemRaw.value, itemRaw.label);
  if (!validation.ok) return badRequest(validation.message);
  const result = addCaseItem(caseId, validation.item);
  if (!result.ok) return badRequest(result.message, result.status);
  return NextResponse.json({
    case: result.case,
    duplicate: result.duplicate,
    note: CASE_STORE_NOTE,
  });
}
