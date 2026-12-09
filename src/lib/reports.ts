/**
 * Shareable investigation reports (Phase 4, spec §6).
 *
 * A report is a stable, public, read-only document built from a
 * due-diligence memo (src/lib/memo.ts): findings, evidence, methodology,
 * limitations, coverage and the memo's SHA-256 fingerprint. The report ID
 * is deterministic from the memo content — the same memo always yields
 * the same ID, and any change to the memo yields a different ID — so a
 * report link always names exactly one version of the analysis.
 *
 * ── Storage ──────────────────────────────────────────────────────────
 * Reports are kept in a BOUNDED in-memory store (see below): at most
 * `MAX_STORED_REPORTS` entries, each expiring after `REPORT_TTL_MS`.
 * There is no database in this codebase and none is added here. That
 * means stored reports do NOT survive a redeploy or a server restart,
 * and a multi-instance deployment would not share them. For the
 * hackathon demo that is acceptable; a production deployment would
 * swap this store for durable storage (database / object store) behind
 * the same `storeReport` / `getReport` interface.
 *
 * ── Access ───────────────────────────────────────────────────────────
 * Reports are public and read-only: anyone with a report ID can read
 * it. There is no auth layer in this codebase, so no access control is
 * applied — a report must therefore never contain secrets, private keys
 * or personal data. Memos contain only public token data, so this is
 * safe for the demo; do not put anything private in a memo.
 *
 * ── What the fingerprint proves ──────────────────────────────────────
 * The fingerprint is the SHA-256 of the memo's canonical form (see
 * src/lib/proof.ts). It proves that a particular memo was recorded at a
 * particular time; it does NOT prove that the analysis is true. The
 * report page and the verification page both say so.
 */
import { fingerprintMemo } from "./proof";
import type { Memo, MemoEvidence } from "./memo";
import type { Finding } from "./signals/types";

/** Current report format version. Bump when the report shape changes. */
export const REPORT_FORMAT_VERSION = 1;

/** Report IDs look like `rpt-<16 lowercase hex>`. */
export const REPORT_ID_PREFIX = "rpt-";

/** Methodology name recorded on every report. */
export const METHODOLOGY_NAME = "TRACEPOINT signal engine";

/** Maximum reports held in the in-memory store. Oldest evicted first. */
export const MAX_STORED_REPORTS = 100;

/** How long a stored report lives: 24 hours. */
export const REPORT_TTL_MS = 24 * 60 * 60 * 1000;

/** Evidence coverage summary, derived from the memo — never invented. */
export interface ReportCoverage {
  /** Number of findings in the memo. */
  findingsCount: number;
  /** Number of evidence references bound into the fingerprint. */
  evidenceCount: number;
  /** Number of checks that could not run (data unavailable). */
  unavailableCount: number;
  /** The reasons those checks could not run, verbatim from the memo. */
  unavailable: string[];
  /** Stable ids of the findings, in memo order. */
  findingIds: string[];
}

/** One shareable investigation report. */
export interface InvestigationReport {
  /** Stable deterministic id: `rpt-<first 16 hex of the fingerprint>`. */
  id: string;
  /** Report format version (see REPORT_FORMAT_VERSION). */
  formatVersion: number;
  /** Report version of the memo payload (memo.version). */
  version: number;
  /** Signal-engine methodology version that produced the findings. */
  methodologyVersion: string;
  /** Methodology name, for display. */
  methodology: string;
  token: {
    address: string;
    name: string;
    symbol: string;
  };
  /** ISO timestamp the memo was generated. */
  generatedAt: string;
  verdict: Memo["verdict"];
  findings: Finding[];
  /** Memo sections (overview, price action, liquidity, holders, verdict). */
  sections: Memo["sections"];
  /** Evidence references bound into the fingerprint. */
  evidence: MemoEvidence[];
  /** What the report cannot claim — the memo's unavailable reasons plus
   *  the standing disclaimer. */
  limitations: string[];
  /** Evidence coverage summary (see ReportCoverage). */
  coverage: ReportCoverage;
  /** SHA-256 fingerprint of the memo's canonical form. */
  fingerprint: string;
  /** Devnet anchor transaction signature, when the memo was anchored. */
  anchorTx: string | null;
  /** The memo this report was built from — kept so verification can
   *  recompute the fingerprint from the stored report instead of
   *  trusting client-supplied data. */
  memo: Memo;
}

/** Input for building a report: a memo, plus its anchor when known. */
export interface BuildReportInput {
  memo: Memo;
  /** Devnet transaction signature anchoring the memo's fingerprint. */
  anchorTx?: string | null;
}

/**
 * Stable report ID for a fingerprint: the first 16 hex characters.
 * Deterministic — the same fingerprint always yields the same ID, and
 * a different fingerprint (any content change) yields a different ID.
 */
export function reportIdForFingerprint(fingerprint: string): string {
  return `${REPORT_ID_PREFIX}${fingerprint.slice(0, 16)}`;
}

/**
 * Build a report from a memo. The fingerprint is computed here,
 * server-side, from the memo object — callers never supply it.
 */
export async function buildReport(
  input: BuildReportInput,
): Promise<InvestigationReport> {
  const { memo } = input;
  const fingerprint = await fingerprintMemo(memo);
  const limitations = [...memo.unavailable];
  if (!limitations.includes(memo.disclaimer)) {
    limitations.push(memo.disclaimer);
  }
  return {
    id: reportIdForFingerprint(fingerprint),
    formatVersion: REPORT_FORMAT_VERSION,
    version: memo.version,
    methodologyVersion: memo.methodologyVersion,
    methodology: METHODOLOGY_NAME,
    token: {
      address: memo.tokenAddress,
      name: memo.name,
      symbol: memo.symbol,
    },
    generatedAt: memo.generatedAt,
    verdict: memo.verdict,
    findings: memo.findings,
    sections: memo.sections,
    evidence: memo.evidence,
    limitations,
    coverage: {
      findingsCount: memo.findings.length,
      evidenceCount: memo.evidence.length,
      unavailableCount: memo.unavailable.length,
      unavailable: [...memo.unavailable],
      findingIds: memo.findings.map((f) => f.id),
    },
    fingerprint,
    anchorTx: input.anchorTx ?? null,
    memo,
  };
}

// ── Bounded in-memory store ────────────────────────────────────────────

interface StoredEntry {
  report: InvestigationReport;
  /** Epoch ms when the entry expires. */
  expiresAt: number;
}

/** Insertion-ordered map: the oldest entry is the eviction candidate. */
const store = new Map<string, StoredEntry>();

/** Test hook: clear the store (unit tests only). */
export function __clearReportStore(): void {
  store.clear();
}

/** Test hook: how many reports are currently stored. */
export function __reportStoreSize(): number {
  return store.size;
}

function evictExpired(now: number): void {
  for (const [id, entry] of store) {
    if (entry.expiresAt <= now) store.delete(id);
  }
}

/**
 * Store a report, evicting expired entries first and then the oldest
 * entries while the store is over capacity. Returns the stored report.
 */
export function storeReport(report: InvestigationReport): InvestigationReport {
  const now = Date.now();
  evictExpired(now);
  // Refresh the entry when the same report is stored again.
  store.delete(report.id);
  store.set(report.id, { report, expiresAt: now + REPORT_TTL_MS });
  while (store.size > MAX_STORED_REPORTS) {
    const oldest = store.keys().next();
    if (oldest.done) break;
    store.delete(oldest.value);
  }
  return report;
}

/** Fetch a stored report by id, or null when unknown or expired. */
export function getReport(id: string): InvestigationReport | null {
  const entry = store.get(id);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    store.delete(id);
    return null;
  }
  return entry.report;
}

/** Public summary of every stored report, newest first. */
export function listReports(): Array<{
  id: string;
  token: InvestigationReport["token"];
  generatedAt: string;
  fingerprint: string;
  anchorTx: string | null;
}> {
  evictExpired(Date.now());
  return [...store.values()]
    .map((e) => e.report)
    .sort((a, b) => (a.generatedAt < b.generatedAt ? 1 : -1))
    .map((r) => ({
      id: r.id,
      token: r.token,
      generatedAt: r.generatedAt,
      fingerprint: r.fingerprint,
      anchorTx: r.anchorTx,
    }));
}

// ── Validation (POST body) ─────────────────────────────────────────────

/**
 * Validate a POST /api/reports body. Accepts `{ memo, anchorTx? }` and
 * returns the memo when it has the fields a report needs; otherwise a
 * human-readable error. The fingerprint is never accepted from the
 * client — it is always recomputed server-side by `buildReport`.
 */
export function validateReportRequest(
  body: unknown,
): { ok: true; memo: Memo; anchorTx: string | null } | { ok: false; error: string } {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Request body must be a JSON object with a memo." };
  }
  const { memo, anchorTx } = body as { memo?: unknown; anchorTx?: unknown };
  if (memo === null || typeof memo !== "object" || Array.isArray(memo)) {
    return { ok: false, error: "Request body must include a memo object." };
  }
  const m = memo as Record<string, unknown>;
  const required: Array<[string, string]> = [
    ["version", "number"],
    ["methodologyVersion", "string"],
    ["tokenAddress", "string"],
    ["name", "string"],
    ["symbol", "string"],
    ["generatedAt", "string"],
    ["verdict", "object"],
    ["findings", "object"],
    ["sections", "object"],
    ["evidence", "object"],
    ["unavailable", "object"],
    ["disclaimer", "string"],
  ];
  for (const [field, type] of required) {
    const v = m[field];
    if (type === "object") {
      if (v === null || typeof v !== "object") {
        return { ok: false, error: `memo.${field} is required and must be an object or array.` };
      }
    } else if (typeof v !== type) {
      return { ok: false, error: `memo.${field} is required and must be a ${type}.` };
    }
  }
  if (!Array.isArray(m.findings) || !Array.isArray(m.sections) || !Array.isArray(m.evidence) || !Array.isArray(m.unavailable)) {
    return {
      ok: false,
      error: "memo.findings, memo.sections, memo.evidence and memo.unavailable must be arrays.",
    };
  }
  if (anchorTx !== undefined && anchorTx !== null && typeof anchorTx !== "string") {
    return { ok: false, error: "anchorTx must be a string when provided." };
  }
  return {
    ok: true,
    memo: memo as Memo,
    anchorTx: typeof anchorTx === "string" ? anchorTx.trim() || null : null,
  };
}

// ── JSON export ────────────────────────────────────────────────────────

/** Machine-readable export envelope (spec §6: findings, sources,
 *  timestamps, methodology, limitations, fingerprint). */
export interface ReportExport {
  format: "tracepoint-report";
  formatVersion: number;
  exportedAt: string;
  report: InvestigationReport;
}

/** Build the JSON export object for a report. Deterministic apart from
 *  `exportedAt`, which stamps the export time. */
export function buildReportExport(
  report: InvestigationReport,
  exportedAt: string = new Date().toISOString(),
): ReportExport {
  return {
    format: "tracepoint-report",
    formatVersion: REPORT_FORMAT_VERSION,
    exportedAt,
    report,
  };
}

/** Download filename for a report's JSON export. */
export function reportExportFilename(report: InvestigationReport): string {
  return `tracepoint-report-${report.id}.json`;
}

/** Serialise a report export to a JSON string (2-space indent). */
export function reportExportJson(report: InvestigationReport): string {
  return JSON.stringify(buildReportExport(report), null, 2);
}

// ── Integrity check (verification page) ────────────────────────────────

export interface ReportIntegrity {
  /** The fingerprint stored with the report. */
  storedFingerprint: string;
  /** Fingerprint recomputed from the stored memo, server-side data. */
  recomputedFingerprint: string;
  /** True when the stored report has not been tampered with. */
  matches: boolean;
  /** Human-readable outcome. */
  detail: string;
}

/**
 * Recompute a stored report's fingerprint from its memo and compare it
 * with the fingerprint stored alongside it. The recomputation uses the
 * memo held in the store — never anything the client supplied — so a
 * tampered report fails here even if the client presents a matching
 * fingerprint.
 */
export async function checkReportIntegrity(
  report: InvestigationReport,
): Promise<ReportIntegrity> {
  const recomputedFingerprint = await fingerprintMemo(report.memo);
  const matches = recomputedFingerprint === report.fingerprint;
  return {
    storedFingerprint: report.fingerprint,
    recomputedFingerprint,
    matches,
    detail: matches
      ? "The stored report recomputes to its recorded fingerprint — the report has not been changed since it was built."
      : "Mismatch: the stored report does NOT recompute to its recorded fingerprint. The report was changed after it was built — do not trust it.",
  };
}

/** Public URL path for a report. */
export function reportUrl(id: string): string {
  return `/reports/${id}`;
}
