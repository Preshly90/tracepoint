"use client";

import { useState } from "react";
import type { InvestigationCase, CaseItemKind } from "@/lib/cases";
import { Chip, EmptyState, SectionCard } from "@/components/ui";

/**
 * Multi-token case panel (roadmap §4.6): group tokens, wallets,
 * programs, token accounts and transactions into one case and
 * export a bundle (case + report + evidence + fingerprint).
 * Cases live in a bounded in-memory store; the export is the
 * durable artefact and the panel says so.
 */
export function CasePanel({
  tokenAddress,
  tokenSymbol,
  report,
  evidence,
  fingerprint,
}: {
  tokenAddress: string;
  tokenSymbol: string;
  report: unknown;
  evidence: unknown;
  fingerprint: string | null;
}) {
  const [caseName, setCaseName] = useState("");
  const [activeCase, setActiveCase] = useState<InvestigationCase | null>(null);
  const [itemKind, setItemKind] = useState<CaseItemKind>("wallet");
  const [itemValue, setItemValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function post(body: unknown): Promise<Record<string, unknown>> {
    const res = await fetch("/api/cases", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const parsed: unknown = await res.json();
    if (!res.ok) {
      const message =
        parsed &&
        typeof parsed === "object" &&
        "error" in parsed &&
        typeof (parsed as { error?: { message?: unknown } }).error
          ?.message === "string"
          ? (parsed as { error: { message: string } }).error.message
          : `Case request failed (HTTP ${res.status}).`;
      throw new Error(message);
    }
    return parsed as Record<string, unknown>;
  }

  async function createAndSeed() {
    setBusy(true);
    setError(null);
    try {
      const created = await post({
        name: caseName.trim() || `${tokenSymbol} investigation`,
      });
      const createdCase = created.case as InvestigationCase;
      const seeded = await post({
        caseId: createdCase.id,
        item: { kind: "token", value: tokenAddress, label: tokenSymbol },
      });
      setActiveCase(seeded.case as InvestigationCase);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Case creation failed.");
    } finally {
      setBusy(false);
    }
  }

  async function addItem() {
    if (!activeCase || itemValue.trim() === "") return;
    setBusy(true);
    setError(null);
    try {
      const result = await post({
        caseId: activeCase.id,
        item: { kind: itemKind, value: itemValue.trim() },
      });
      setActiveCase(result.case as InvestigationCase);
      setItemValue("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Adding the item failed.");
    } finally {
      setBusy(false);
    }
  }

  async function exportBundle() {
    if (!activeCase) return;
    setBusy(true);
    setError(null);
    try {
      const bundle = await post({
        caseId: activeCase.id,
        export: { report, evidence, fingerprint },
      });
      const blob = new Blob([JSON.stringify(bundle, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `tracepoint-case-${activeCase.id}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <SectionCard
      title="Case"
      description="Group this token with related wallets, programs, token accounts and transactions, then export one bundle with the report, evidence and fingerprint. Cases are stored in memory for 24 hours — the exported bundle is the durable copy."
    >
      {!activeCase ? (
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1">
            <label htmlFor="case-name" className="text-sm font-semibold text-mist-100">
              Case name
            </label>
            <input
              id="case-name"
              type="text"
              value={caseName}
              onChange={(e) => setCaseName(e.target.value)}
              placeholder={`${tokenSymbol} investigation`}
              autoComplete="off"
              className="mt-2 w-full rounded-lg border border-ink-600 bg-ink-800 px-3 py-2.5 text-sm text-mist-50 outline-none placeholder:text-mist-600 focus:border-accent-500"
            />
          </div>
          <button
            type="button"
            onClick={() => void createAndSeed()}
            disabled={busy}
            className="rounded-lg border border-accent-500/40 bg-accent-950 px-4 py-2.5 text-sm font-semibold text-accent-300 hover:bg-accent-500/20 disabled:opacity-50"
          >
            {busy ? "Creating case…" : `Start case with ${tokenSymbol}`}
          </button>
        </div>
      ) : (
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Chip tone="accent">{activeCase.name}</Chip>
            <Chip tone="neutral">{activeCase.items.length} item(s)</Chip>
            <Chip tone="neutral">Case {activeCase.id}</Chip>
          </div>
          {activeCase.items.length === 0 ? (
            <div className="mt-4">
              <EmptyState
                title="No items yet"
                body="Add related addresses or transaction signatures below."
              />
            </div>
          ) : (
            <ul className="mt-4 flex flex-col gap-2">
              {activeCase.items.map((item, i) => (
                <li
                  key={`${item.kind}-${item.value}-${i}`}
                  className="flex flex-wrap items-center gap-2 text-sm"
                >
                  <Chip tone="info">{item.kind}</Chip>
                  <span className="font-mono text-xs break-all text-mist-200">
                    {item.value}
                  </span>
                  {item.label ? (
                    <span className="text-xs text-mist-500">{item.label}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          <div className="mt-5 flex flex-wrap items-end gap-3 border-t border-ink-700 pt-5">
            <div>
              <label htmlFor="case-item-kind" className="text-sm font-semibold text-mist-100">
                Kind
              </label>
              <select
                id="case-item-kind"
                value={itemKind}
                onChange={(e) => setItemKind(e.target.value as CaseItemKind)}
                className="mt-2 block rounded-lg border border-ink-600 bg-ink-800 px-3 py-2.5 text-sm text-mist-50 outline-none focus:border-accent-500"
              >
                <option value="token">Token</option>
                <option value="wallet">Wallet</option>
                <option value="program">Program</option>
                <option value="token-account">Token account</option>
                <option value="transaction">Transaction</option>
              </select>
            </div>
            <div className="min-w-0 flex-1">
              <label htmlFor="case-item-value" className="text-sm font-semibold text-mist-100">
                Address or signature
              </label>
              <input
                id="case-item-value"
                type="text"
                value={itemValue}
                onChange={(e) => setItemValue(e.target.value)}
                placeholder="Base58 address or transaction signature"
                autoComplete="off"
                spellCheck={false}
                className="mt-2 w-full rounded-lg border border-ink-600 bg-ink-800 px-3 py-2.5 font-mono text-sm text-mist-50 outline-none placeholder:text-mist-600 focus:border-accent-500"
              />
            </div>
            <button
              type="button"
              onClick={() => void addItem()}
              disabled={busy || itemValue.trim() === ""}
              className="rounded-lg border border-ink-600 bg-ink-800 px-4 py-2.5 text-sm font-semibold text-mist-300 hover:bg-ink-700 disabled:opacity-50"
            >
              Add to case
            </button>
            <button
              type="button"
              onClick={() => void exportBundle()}
              disabled={busy}
              className="rounded-lg border border-accent-500/40 bg-accent-950 px-4 py-2.5 text-sm font-semibold text-accent-300 hover:bg-accent-500/20 disabled:opacity-50"
            >
              Export case bundle (JSON)
            </button>
          </div>
        </div>
      )}
      {error ? (
        <p role="alert" className="mt-4 text-sm leading-relaxed text-signal-bad">
          {error}
        </p>
      ) : null}
    </SectionCard>
  );
}
