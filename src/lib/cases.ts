/**
 * Multi-token cases (roadmap §4.6).
 *
 * A case groups related subjects — tokens, wallets, programs,
 * token accounts and transactions — so an investigation spanning
 * several addresses can be kept together and exported as one
 * bundle (case + report + evidence + fingerprint).
 *
 * Storage is a bounded in-memory store (no database is configured
 * in this deployment), matching the reports store: cases do not
 * survive a redeploy, and the export bundle is the durable artefact.
 */

import { isValidPublicKey, isValidSignature } from "./solana";

export type CaseItemKind =
  | "token"
  | "wallet"
  | "program"
  | "token-account"
  | "transaction";

export interface CaseItem {
  kind: CaseItemKind;
  /** Mint/wallet/program/token-account address, or tx signature. */
  value: string;
  label?: string;
  addedAt: string;
}

export interface InvestigationCase {
  id: string;
  name: string;
  items: CaseItem[];
  createdAt: string;
  updatedAt: string;
}

export const CASE_STORE_NOTE =
  "Cases are stored in memory on this server instance and do not survive a redeploy. Export the bundle to keep a durable copy.";

const MAX_CASES = 200;
const MAX_ITEMS_PER_CASE = 100;
const CASE_TTL_MS = 24 * 60 * 60 * 1000;

const store = new Map<string, InvestigationCase>();

/** Test hook: drop every stored case. */
export function clearCaseStore(): void {
  store.clear();
}

function newCaseId(): string {
  const bytes = new Uint8Array(9);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function pruneExpired(now: number): void {
  for (const [id, c] of store) {
    if (now - Date.parse(c.updatedAt) > CASE_TTL_MS) store.delete(id);
  }
}

export type CaseValidation =
  | { ok: true; item: CaseItem }
  | { ok: false; message: string };

/** Validate one case item value against its declared kind. */
export function validateCaseItem(
  kind: unknown,
  value: unknown,
  label?: unknown,
): CaseValidation {
  const kinds: CaseItemKind[] = [
    "token",
    "wallet",
    "program",
    "token-account",
    "transaction",
  ];
  if (typeof kind !== "string" || !kinds.includes(kind as CaseItemKind)) {
    return {
      ok: false,
      message: `Item kind must be one of: ${kinds.join(", ")}.`,
    };
  }
  if (typeof value !== "string" || value.trim() === "") {
    return { ok: false, message: "Item value must be a non-empty string." };
  }
  const trimmed = value.trim();
  const itemKind = kind as CaseItemKind;
  if (itemKind === "transaction") {
    if (!isValidSignature(trimmed)) {
      return {
        ok: false,
        message:
          "Transaction value is not a valid Solana signature (base58, exactly 64 bytes when decoded).",
      };
    }
  } else if (!isValidPublicKey(trimmed)) {
    return {
      ok: false,
      message:
        "Item value is not a valid Solana address (base58 public key, exactly 32 bytes when decoded).",
    };
  }
  return {
    ok: true,
    item: {
      kind: itemKind,
      value: trimmed,
      ...(typeof label === "string" && label.trim() !== ""
        ? { label: label.trim().slice(0, 120) }
        : {}),
      addedAt: new Date().toISOString(),
    },
  };
}

export function createCase(name: string): InvestigationCase {
  const now = Date.now();
  pruneExpired(now);
  if (store.size >= MAX_CASES) {
    const oldest = [...store.values()].sort(
      (a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt),
    )[0];
    if (oldest) store.delete(oldest.id);
  }
  const iso = new Date(now).toISOString();
  const created: InvestigationCase = {
    id: newCaseId(),
    name: name.trim().slice(0, 120) || "Untitled case",
    items: [],
    createdAt: iso,
    updatedAt: iso,
  };
  store.set(created.id, created);
  return created;
}

export function getCase(id: string): InvestigationCase | null {
  pruneExpired(Date.now());
  return store.get(id) ?? null;
}

export function listCases(): InvestigationCase[] {
  pruneExpired(Date.now());
  return [...store.values()].sort(
    (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
  );
}

export type AddItemResult =
  | { ok: true; case: InvestigationCase; duplicate: boolean }
  | { ok: false; message: string; status: number };

export function addCaseItem(id: string, item: CaseItem): AddItemResult {
  const existing = getCase(id);
  if (!existing) {
    return { ok: false, message: "Case not found (it may have expired).", status: 404 };
  }
  const duplicate = existing.items.some(
    (i) => i.kind === item.kind && i.value === item.value,
  );
  if (duplicate) return { ok: true, case: existing, duplicate: true };
  if (existing.items.length >= MAX_ITEMS_PER_CASE) {
    return {
      ok: false,
      message: `A case holds at most ${MAX_ITEMS_PER_CASE} items.`,
      status: 400,
    };
  }
  existing.items.push(item);
  existing.updatedAt = new Date().toISOString();
  store.set(id, existing);
  return { ok: true, case: existing, duplicate: false };
}

export interface CaseExportBundle {
  bundleVersion: 1;
  exportedAt: string;
  case: InvestigationCase;
  /** Shareable report payload for the primary token, when supplied. */
  report: unknown | null;
  /** Evidence items for the primary token, when supplied. */
  evidence: unknown | null;
  /** Report fingerprint, shown separately from any verdict. */
  fingerprint: string | null;
  note: string;
}

/**
 * Build the export bundle: the case plus the report, evidence and
 * fingerprint the caller already holds. Nothing is fetched or
 * invented here.
 */
export function buildCaseExport(
  investigationCase: InvestigationCase,
  parts: { report?: unknown; evidence?: unknown; fingerprint?: string | null },
): CaseExportBundle {
  return {
    bundleVersion: 1,
    exportedAt: new Date().toISOString(),
    case: investigationCase,
    report: parts.report ?? null,
    evidence: parts.evidence ?? null,
    fingerprint: parts.fingerprint ?? null,
    note: `Export bundle for case "${investigationCase.name}". The fingerprint identifies the report contents; it does not prove the report is true. ${CASE_STORE_NOTE}`,
  };
}
