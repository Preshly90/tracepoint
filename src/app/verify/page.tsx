/**
 * Public proof verification page: /verify.
 *
 * Anyone can paste a report ID or a transaction signature and see the
 * recomputed fingerprint, the signature check, the memo contents, the
 * network and the integrity status.
 *
 * How it verifies — nothing here trusts client input:
 *   1. Report ID → the report is fetched from the server store
 *      (GET /api/reports/[id]); its fingerprint is RECOMPUTED from the
 *      stored memo (fingerprintMemo) and compared with the fingerprint
 *      recorded on the report. A tampered report fails this check.
 *   2. Transaction signature → GET /api/verify checks the transaction
 *      on Solana devnet, extracts its Memo payload and compares it with
 *      the expected fingerprint. Wrong network (mainnet), missing memo
 *      and mismatch are all reported honestly with reasons.
 *   3. Fingerprint only → no on-chain check runs; the page says so.
 *
 * Prefill via query params: /verify?id=<report-id>,
 * /verify?tx=<signature>, /verify?tx=<signature>&hash=<fingerprint>.
 * Report pages link here with ?id=.
 */
"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import {
  checkReportIntegrity,
  type InvestigationReport,
} from "@/lib/reports";
import { isFingerprint } from "@/lib/proof";
import { Chip, EmptyState, SectionCard, ShieldIcon } from "@/components/ui";

type CheckState = "pass" | "fail" | "not-run";

interface VerifyApiResult {
  fingerprint: string | null;
  txFound: boolean;
  memoFound: boolean;
  match: boolean;
  onChainMemo: string | null;
  network: "devnet" | "mainnet" | "unknown";
  wrongNetwork: boolean;
  recomputedMatch: boolean | null;
  detail: string;
  solscanUrl: string | null;
  error?: string;
}

interface Check {
  label: string;
  state: CheckState;
  note: string;
}

function CheckRow({ label, state, note }: Check) {
  return (
    <li className="flex flex-wrap items-center gap-2 text-sm">
      <Chip tone={state === "pass" ? "ok" : state === "fail" ? "bad" : "neutral"}>
        {state === "pass" ? "Passed" : state === "fail" ? "Failed" : "Not run"}
      </Chip>
      <span className="font-semibold text-mist-100">{label}</span>
      <span className="text-mist-500">{note}</span>
    </li>
  );
}

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url);
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      body !== null &&
      typeof body === "object" &&
      typeof (body as { error?: unknown }).error === "string"
        ? (body as { error: string }).error
        : `Request failed (${res.status}).`;
    throw new Error(message);
  }
  return body;
}

function VerifyForm() {
  const searchParams = useSearchParams();
  const [reportId, setReportId] = useState(() => searchParams.get("id") ?? "");
  const [tx, setTx] = useState(() => searchParams.get("tx") ?? "");
  const [hash, setHash] = useState(() => searchParams.get("hash") ?? "");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<InvestigationReport | null>(null);
  const [integrity, setIntegrity] = useState<{
    matches: boolean;
    recomputedFingerprint: string;
    detail: string;
  } | null>(null);
  const [chain, setChain] = useState<VerifyApiResult | null>(null);
  const autoRan = useRef(false);

  const run = useCallback(async (id: string, signature: string, fingerprint: string) => {
    setRunning(true);
    setError(null);
    setReport(null);
    setIntegrity(null);
    setChain(null);
    try {
      let stored: InvestigationReport | null = null;
      let expected: string | null = fingerprint || null;

      if (id) {
        const body = (await fetchJson(
          `/api/reports/${encodeURIComponent(id)}`,
        )) as { report?: InvestigationReport };
        if (!body.report) throw new Error("Report not found.");
        stored = body.report;
        setReport(stored);
        const checked = await checkReportIntegrity(stored);
        setIntegrity(checked);
        expected = stored.fingerprint;
        if (!signature && stored.anchorTx) signature = stored.anchorTx;
      }

      if (signature) {
        const params = new URLSearchParams({ tx: signature });
        if (expected) params.set("hash", expected);
        const result = (await fetchJson(
          `/api/verify?${params.toString()}`,
        )) as VerifyApiResult;
        setChain(result);
      } else if (expected && !isFingerprint(expected)) {
        throw new Error("The fingerprint must be 64 lowercase hex characters.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed.");
    } finally {
      setRunning(false);
    }
  }, []);

  // Prefill from ?id= / ?tx= / ?hash= and run once.
  useEffect(() => {
    if (autoRan.current) return;
    const id = searchParams.get("id") ?? "";
    const signature = searchParams.get("tx") ?? "";
    const fingerprint = searchParams.get("hash") ?? "";
    if (!id && !signature && !fingerprint) return;
    autoRan.current = true;
    // Run after mount (async callback), so the state updates inside
    // `run` are not synchronous effect-body setState calls.
    queueMicrotask(() => {
      void run(id, signature, fingerprint);
    });
  }, [searchParams, run]);

  function onSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void run(reportId.trim(), tx.trim(), hash.trim().toLowerCase());
  }

  const checks: Check[] = [];
  if (report) {
    checks.push({
      label: "Report found",
      state: "pass",
      note: `Stored report ${report.id} for ${report.token.name} (${report.token.symbol}), generated ${report.generatedAt}.`,
    });
  } else if (reportId) {
    checks.push({
      label: "Report found",
      state: error ? "fail" : "not-run",
      note: error ?? "No report id was checked yet.",
    });
  }
  if (integrity) {
    checks.push({
      label: "Stored report integrity",
      state: integrity.matches ? "pass" : "fail",
      note: integrity.detail,
    });
  }
  if (chain) {
    checks.push({
      label: "Transaction found on devnet",
      state: chain.txFound ? "pass" : chain.wrongNetwork ? "fail" : "fail",
      note: chain.wrongNetwork
        ? "The signature exists on mainnet, not devnet — wrong network."
        : chain.txFound
          ? "Transaction found on Solana devnet."
          : "Transaction not found on devnet (or mainnet).",
    });
    checks.push({
      label: "Memo present",
      state: chain.memoFound ? "pass" : "fail",
      note: chain.memoFound
        ? "The transaction carries a Memo instruction."
        : "The transaction carries no Memo instruction — it cannot be a TRACEPOINT anchor.",
    });
    checks.push({
      label: "On-chain memo matches fingerprint",
      state: chain.match ? "pass" : chain.memoFound ? "fail" : "not-run",
      note: chain.match
        ? "The memo in the transaction is identical to the expected fingerprint."
        : chain.memoFound
          ? "The memo in the transaction is not the expected fingerprint — this transaction does not anchor this report."
          : "No memo was found, so no match could be checked.",
    });
    checks.push({
      label: "Network",
      state: chain.network === "devnet" ? "pass" : chain.network === "mainnet" ? "fail" : "not-run",
      note:
        chain.network === "devnet"
          ? "Devnet — TRACEPOINT anchors are devnet only."
          : chain.network === "mainnet"
            ? "Mainnet — TRACEPOINT never anchors on mainnet."
            : "Unknown — the transaction was not found on either cluster.",
    });
  }

  const verified =
    report !== null &&
    integrity !== null &&
    integrity.matches &&
    chain !== null &&
    chain.match;

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
      <header>
        <p className="text-xs font-semibold tracking-[0.18em] text-accent-400 uppercase">
          Proof &amp; verification
        </p>
        <h1 className="mt-2 text-2xl font-extrabold tracking-tight text-mist-50 sm:text-3xl">
          Verify a report
        </h1>
        <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-mist-500">
          Paste a report ID or a transaction signature. The fingerprint is
          recomputed from the stored report — never taken on trust — and
          the transaction is checked on Solana devnet. A match proves that
          fingerprint was recorded on-chain; it does not prove the
          analysis is true.
        </p>
      </header>

      <form
        onSubmit={onSubmit}
        className="mt-8 rounded-2xl border border-ink-700 bg-ink-900 p-5 sm:p-6"
      >
        <div className="flex flex-col gap-4">
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="font-semibold text-mist-100">Report ID</span>
            <input
              value={reportId}
              onChange={(e) => setReportId(e.target.value)}
              placeholder="rpt-0123456789abcdef"
              className="rounded-lg border border-ink-600 bg-ink-800 px-3 py-2 font-mono text-sm text-mist-100 placeholder:text-mist-600"
            />
          </label>
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="font-semibold text-mist-100">
              Transaction signature (optional)
            </span>
            <input
              value={tx}
              onChange={(e) => setTx(e.target.value)}
              placeholder="Devnet transaction signature anchoring the fingerprint"
              className="rounded-lg border border-ink-600 bg-ink-800 px-3 py-2 font-mono text-sm text-mist-100 placeholder:text-mist-600"
            />
          </label>
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="font-semibold text-mist-100">
              Fingerprint (optional, 64 hex characters)
            </span>
            <input
              value={hash}
              onChange={(e) => setHash(e.target.value)}
              placeholder="Used when no report ID is given"
              className="rounded-lg border border-ink-600 bg-ink-800 px-3 py-2 font-mono text-sm text-mist-100 placeholder:text-mist-600"
            />
          </label>
        </div>
        <button
          type="submit"
          disabled={running || (!reportId.trim() && !tx.trim() && !hash.trim())}
          className="mt-5 rounded-lg border border-accent-500/40 bg-accent-950 px-4 py-2 text-sm font-semibold text-accent-300 hover:bg-accent-900 disabled:opacity-50"
        >
          {running ? "Verifying…" : "Verify"}
        </button>
        <p className="mt-3 text-xs leading-relaxed text-mist-500">
          A report ID alone checks the stored report&rsquo;s integrity. Add (or
          let the report supply) a transaction signature to check the
          on-chain anchor too.
        </p>
      </form>

      {error ? (
        <div className="mt-6 rounded-2xl border border-signal-bad/40 bg-signal-bad/10 p-5">
          <p className="text-sm font-semibold text-signal-bad">Verification failed</p>
          <p className="mt-1 text-sm text-mist-300">{error}</p>
        </div>
      ) : null}

      {checks.length > 0 ? (
        <div className="mt-6">
          <SectionCard
            title={verified ? "Verified" : "Verification result"}
            description={
              verified
                ? "The stored report is intact and its fingerprint matches the memo anchored in the devnet transaction."
                : chain?.detail ??
                  integrity?.detail ??
                  "Checks below — a check that did not run is labelled “Not run”, never shown as passed."
            }
          >
            <ul className="flex flex-col gap-3">
              {checks.map((check) => (
                <CheckRow key={check.label} {...check} />
              ))}
            </ul>
            {integrity ? (
              <dl className="mt-5 flex flex-col gap-2 text-sm">
                <div>
                  <dt className="font-semibold text-mist-100">Recorded fingerprint</dt>
                  <dd className="font-mono text-xs break-all text-mist-300">
                    {report?.fingerprint}
                  </dd>
                </div>
                <div>
                  <dt className="font-semibold text-mist-100">
                    Recomputed from the stored memo
                  </dt>
                  <dd className="font-mono text-xs break-all text-mist-300">
                    {integrity.recomputedFingerprint}
                  </dd>
                </div>
                {chain?.onChainMemo ? (
                  <div>
                    <dt className="font-semibold text-mist-100">Memo on-chain</dt>
                    <dd className="font-mono text-xs break-all text-mist-300">
                      {chain.onChainMemo}
                    </dd>
                  </div>
                ) : null}
                {chain?.solscanUrl ? (
                  <div>
                    <dt className="font-semibold text-mist-100">Transaction</dt>
                    <dd>
                      <a
                        href={chain.solscanUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono text-xs break-all text-accent-300 underline"
                      >
                        {chain.solscanUrl}
                      </a>
                    </dd>
                  </div>
                ) : null}
              </dl>
            ) : null}
            {report ? (
              <p className="mt-5 text-sm">
                <a
                  href={`/reports/${report.id}`}
                  className="font-semibold text-accent-300 underline"
                >
                  Open the full report
                </a>
              </p>
            ) : null}
          </SectionCard>
        </div>
      ) : (
        <div className="mt-6">
          <EmptyState
            icon={ShieldIcon}
            title="Nothing verified yet"
            body="Paste a report ID or a transaction signature above. Wrong-network transactions, missing memos and tampered reports fail honestly here, with the reason shown."
          />
        </div>
      )}

      <p className="mt-6 text-xs leading-relaxed text-mist-500">
        Anchoring is devnet only. A mainnet transaction can never verify a
        TRACEPOINT memo — the page reports it as the wrong network rather
        than as a pass. The fingerprint is the SHA-256 of the memo&rsquo;s
        canonical form; see the proof layer in src/lib/proof.ts.
      </p>
    </div>
  );
}

export default function VerifyPage() {
  return (
    <Suspense>
      <VerifyForm />
    </Suspense>
  );
}
