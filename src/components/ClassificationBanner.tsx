"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import type { ClassificationResult } from "@/lib/classify";
import type { TokenCandidate } from "@/lib/resolve-token";
import { Chip } from "./ui";

const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** Class labels (client copy — keeps the server-only classify module out of the bundle). */
const CLASS_LABELS: Record<ClassificationResult["class"], string> = {
  wallet: "Wallet / system account",
  program: "Program / smart contract",
  "spl-mint": "Token mint (SPL Token)",
  "token-2022-mint": "Token mint (Token-2022)",
  "token-account": "Token account",
  pda: "Program-derived account (PDA)",
  unknown: "Unknown / unclassified",
};

function classTone(
  cls: ClassificationResult["class"],
): "neutral" | "accent" | "ok" | "warn" | "bad" | "info" {
  switch (cls) {
    case "spl-mint":
    case "token-2022-mint":
      return "accent";
    case "wallet":
      return "ok";
    case "program":
    case "pda":
      return "info";
    case "token-account":
      return "neutral";
    case "unknown":
      return "warn";
  }
}

function formatUsd(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "Unknown";
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "USD",
    notation: "compact",
    maximumFractionDigits: 2,
  }).format(value);
}

function shortAddress(address: string): string {
  return address.length > 16
    ? `${address.slice(0, 8)}…${address.slice(-8)}`
    : address;
}

/**
 * Candidate picker for an ambiguous ticker. Shared by TokenSearch
 * (before routing) and this banner (when the user arrives by direct
 * URL). Selecting a candidate investigates that exact mint address.
 */
export function CandidatePicker({
  query,
  candidates,
}: {
  query: string;
  candidates: TokenCandidate[];
}) {
  const router = useRouter();
  return (
    <div className="mt-8 rounded-2xl border border-signal-warn/40 bg-ink-900 p-5 sm:mt-10 sm:p-6">
      <h2 className="text-base font-bold text-mist-50">
        More than one token matches &ldquo;{query}&rdquo;
      </h2>
      <p className="mt-1 text-sm leading-relaxed text-mist-500">
        Choose the token to investigate — TRACEPOINT does not guess when a
        ticker is ambiguous.
      </p>
      <ul className="mt-4 flex flex-col gap-3">
        {candidates.map((c) => (
          <li key={c.address}>
            <button
              type="button"
              onClick={() =>
                router.push(`/investigate?q=${encodeURIComponent(c.address)}`)
              }
              className="w-full rounded-xl border border-ink-600 bg-ink-800 p-4 text-left transition-colors hover:border-accent-500"
            >
              <span className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-bold text-mist-50">{c.name}</span>
                <span className="font-mono text-sm text-accent-400">
                  ({c.symbol})
                </span>
                <span className="text-xs font-semibold tracking-wide text-mist-500 uppercase">
                  Solana
                </span>
              </span>
              <span className="mt-2 block font-mono text-xs break-all text-mist-500">
                {c.address}
              </span>
              <span className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-mist-400">
                <span>Liquidity: {formatUsd(c.totalReserveUsd)}</span>
                <span>Market cap: {formatUsd(c.marketCapUsd)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function EvidenceRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap gap-x-2 gap-y-0.5">
      <dt className="text-mist-500">{label}</dt>
      <dd className="font-mono break-all text-mist-300">{value}</dd>
    </div>
  );
}

/** Workflow guidance for the classified address (placeholder text where no live view exists yet). */
function WorkflowNote({
  classification,
}: {
  classification: ClassificationResult;
}) {
  const router = useRouter();
  switch (classification.class) {
    case "spl-mint":
    case "token-2022-mint":
      return (
        <p className="text-sm leading-relaxed text-mist-400">
          Token investigation — the workspace below investigates this mint:
          supply, authorities, holders, market data and the sourced memo.
        </p>
      );
    case "wallet":
      return (
        <p className="text-sm leading-relaxed text-mist-400">
          Wallet view — SOL balance, token holdings, transaction activity,
          exposures and known relationships. This is not a token
          investigation, so the token workspace below does not apply to
          this address.
        </p>
      );
    case "program":
      return (
        <p className="text-sm leading-relaxed text-mist-400">
          Program view — loader and owner, executable status, upgrade
          authority where available, interactions and related protocol
          pools. This is not a token investigation, so the token workspace
          below does not apply to this address.
        </p>
      );
    case "token-account": {
      const mint = classification.evidence.mint;
      const owner = classification.evidence.tokenAccountOwner;
      return (
        <div>
          <p className="text-sm leading-relaxed text-mist-400">
            Token account — balance, mint, token-account owner and pool or
            exchange context. Investigate the related addresses:
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {mint ? (
              <button
                type="button"
                onClick={() =>
                  router.push(`/investigate?q=${encodeURIComponent(mint)}`)
                }
                className="rounded-lg border border-accent-500/40 bg-accent-950 px-3 py-2 text-sm font-semibold text-accent-300"
              >
                Investigate mint {shortAddress(mint)}
              </button>
            ) : null}
            {owner ? (
              <button
                type="button"
                onClick={() =>
                  router.push(`/investigate?q=${encodeURIComponent(owner)}`)
                }
                className="rounded-lg border border-ink-600 bg-ink-800 px-3 py-2 text-sm font-semibold text-mist-300"
              >
                Investigate owner {shortAddress(owner)}
              </button>
            ) : null}
          </div>
        </div>
      );
    }
    case "pda":
      return (
        <p className="text-sm leading-relaxed text-mist-400">
          Program-derived account — inspect the controlling program
          {classification.evidence.controllingProgram
            ? ` (${shortAddress(classification.evidence.controllingProgram)})`
            : ""}{" "}
          and the account&apos;s role and relationships. This is not a token
          investigation, so the token workspace below does not apply.
        </p>
      );
    case "unknown":
    default:
      return (
        <p className="text-sm leading-relaxed text-mist-400">
          No compatible workflow — the reason above explains why this
          address could not be classified. Check the address and try again.
        </p>
      );
  }
}

/**
 * Classification banner for the investigation entry point. An entered
 * address is classified FIRST (via /api/classify) and the class,
 * reason and evidence are shown before the workspace; a ticker that
 * resolves ambiguously shows the candidate picker instead. Renders
 * nothing when there is no query, while loading a resolved ticker,
 * or when the classification request itself fails (the workspace
 * below then surfaces the failure).
 *
 * Integration note: InvestigateWorkspace still attempts a token fetch
 * for non-mint addresses. Skipping that fetch for wallet / program /
 * PDA classes belongs in the workspace (another workstream owns it).
 */
export function ClassificationBanner() {
  const searchParams = useSearchParams();
  const query = (searchParams.get("q") ?? "").trim();
  const [classification, setClassification] =
    useState<ClassificationResult | null>(null);
  const [candidates, setCandidates] = useState<TokenCandidate[] | null>(
    null,
  );
  const [loading, setLoading] = useState(query !== "");
  // Reset the previous query's result when the query changes. This is
  // the render-phase state adjustment React endorses for this — the
  // effect below only fetches, it never resets state synchronously.
  const [prevQuery, setPrevQuery] = useState(query);
  if (prevQuery !== query) {
    setPrevQuery(query);
    setClassification(null);
    setCandidates(null);
    setLoading(query !== "");
  }

  useEffect(() => {
    if (!query) return;
    const isAddress = BASE58_RE.test(query);
    let cancelled = false;
    const url = isAddress
      ? `/api/classify?address=${encodeURIComponent(query)}`
      : `/api/token?query=${encodeURIComponent(query)}`;
    fetch(url)
      .then((res) => res.json())
      .then((body: unknown) => {
        if (cancelled) return;
        if (isAddress) {
          const b = body as Partial<ClassificationResult>;
          if (typeof b.class === "string" && typeof b.reason === "string") {
            setClassification(b as ClassificationResult);
          }
        } else {
          const b = body as {
            error?: { candidates?: TokenCandidate[] };
          };
          if (
            Array.isArray(b.error?.candidates) &&
            b.error.candidates.length > 0
          ) {
            setCandidates(b.error.candidates);
          }
        }
      })
      .catch(() => {
        // Classification unavailable — leave the banner hidden; the
        // workspace below surfaces the failure.
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [query]);

  if (!query) return null;
  if (candidates) {
    return <CandidatePicker query={query} candidates={candidates} />;
  }
  if (loading && !classification) {
    return (
      <p className="mt-8 text-sm text-mist-500 sm:mt-10" role="status">
        Classifying address…
      </p>
    );
  }
  if (!classification) return null;

  const ev = classification.evidence;
  return (
    <section
      aria-label="Address classification"
      className="mt-8 rounded-2xl border border-ink-700 bg-ink-900 p-5 sm:mt-10 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold tracking-[0.18em] text-accent-400 uppercase">
            Address classification
          </p>
          <h2 className="mt-2 text-lg font-bold text-mist-50">
            {CLASS_LABELS[classification.class]}
          </h2>
          <p className="mt-2 flex flex-wrap items-center gap-2">
            <Chip tone={classTone(classification.class)}>
              {CLASS_LABELS[classification.class]}
            </Chip>
            <Chip tone="neutral">Solana mainnet</Chip>
          </p>
        </div>
      </div>
      <p className="mt-3 text-sm leading-relaxed text-mist-300">
        {classification.reason}
      </p>
      <dl className="mt-4 flex flex-col gap-1.5 text-xs">
        <EvidenceRow
          label="Executable:"
          value={ev.executable === null ? "Unknown" : ev.executable ? "Yes" : "No"}
        />
        <EvidenceRow label="Owner program:" value={ev.owner ?? "Unknown"} />
        <EvidenceRow
          label="Lamports:"
          value={ev.lamports === null ? "Unknown" : ev.lamports.toLocaleString("en-GB")}
        />
        <EvidenceRow
          label="Data length:"
          value={ev.dataLength === null ? "Unknown" : `${ev.dataLength} bytes`}
        />
        {ev.tokenProgram ? (
          <EvidenceRow
            label="Token program:"
            value={ev.tokenProgram === "token-2022" ? "Token-2022" : "SPL Token"}
          />
        ) : null}
        {ev.mint ? <EvidenceRow label="Mint:" value={ev.mint} /> : null}
        {ev.tokenAccountOwner ? (
          <EvidenceRow label="Token-account owner:" value={ev.tokenAccountOwner} />
        ) : null}
        {ev.isAssociatedTokenAccount ? (
          <EvidenceRow
            label="Associated token account:"
            value="Yes — address re-derived from owner and mint"
          />
        ) : null}
        {ev.controllingProgram ? (
          <EvidenceRow label="Controlling program:" value={ev.controllingProgram} />
        ) : null}
        <EvidenceRow label="RPC cluster:" value={classification.cluster} />
        <EvidenceRow
          label="Retrieved:"
          value={new Date(classification.fetchedAt).toLocaleString("en-GB")}
        />
      </dl>
      <div className="mt-4 border-t border-ink-700 pt-4">
        <WorkflowNote classification={classification} />
      </div>
    </section>
  );
}
