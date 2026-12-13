"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { TokenSearch } from "@/components/TokenSearch";
import { TxPanel } from "@/components/TxPanel";
import { detectInputType } from "@/lib/input-type";
import {
  Chip,
  EmptyState,
  SearchIcon,
  SectionCard,
} from "@/components/ui";
import { OverviewWorkspace, OverviewSkeleton } from "@/components/workspaces/OverviewWorkspace";
import { LiquidityWorkspace } from "@/components/workspaces/LiquidityWorkspace";
import { MarketWorkspace } from "@/components/workspaces/MarketWorkspace";
import { WalletWorkspace } from "@/components/workspaces/WalletWorkspace";
import { ReportsWorkspace } from "@/components/workspaces/ReportsWorkspace";
import { ProofWorkspace } from "@/components/workspaces/ProofWorkspace";
import {
  fetchInvestigationResult,
  type InvestigationData,
  type InvestigationErrorState,
  type InvestigationResult,
} from "@/lib/data-source";
import type { ClassificationResult } from "@/lib/classify";
import { saveMemo } from "@/lib/history";
import { buildMemo, type Memo } from "@/lib/memo";
import { runAllSignals, type RunAllSignalsResult } from "@/lib/signals/index";

const WORKSPACES = ["Overview", "Liquidity", "Market", "Wallet", "Reports", "Proof"] as const;
type WorkspaceId = (typeof WORKSPACES)[number];

const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** Address classes for which a token investigation does not apply. */
const NON_MINT_CLASSES: ReadonlySet<ClassificationResult["class"]> = new Set([
  "wallet",
  "program",
  "token-account",
  "pda",
]);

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

function shortAddress(address: string) {
  if (address.length <= 16) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

const ERROR_KIND_LABEL: Record<InvestigationErrorState["kind"], string> = {
  "not-found": "Not found",
  unavailable: "Source unavailable",
  "bad-request": "Invalid request",
  "rate-limited": "Rate-limited",
  "invalid-address": "Invalid address",
};

/**
 * Investigation workspace — six workspaces (spec §10).
 *
 * Data comes through the data-source seam (src/lib/data-source.ts):
 * `fetchInvestigationResult` returns live data, explicit-demo fixture
 * data, or a typed error state — a failed real lookup never yields
 * fixture data. Demo data is loaded ONLY via the clearly-labelled
 * "Load demo data" button, never silently.
 *
 * Address classification runs first: for wallet / program / PDA /
 * token-account addresses the token fetch is skipped entirely and the
 * classification's workflow guidance is shown instead. The memo is
 * built with the investigation's evidence-locker entries, so the
 * fingerprint binds the exact sources each figure was checked against.
 */
export function InvestigateWorkspace() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const query = (searchParams.get("q") ?? "").trim();
  const [workspace, setWorkspace] = useState<WorkspaceId>("Overview");
  const [result, setResult] = useState<InvestigationResult | null>(null);
  const [nonMint, setNonMint] = useState<ClassificationResult | null>(null);
  const [classifying, setClassifying] = useState(false);
  const [demo, setDemo] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const isAddress = BASE58_RE.test(query);
  const isSignature = detectInputType(query).type === "transaction-signature";
  const hasQuery = query.length > 0;

  // Only data that belongs to the current query is ever shown — a result
  // from a previous query never renders while the next one loads. The
  // demo flag is per-investigation: a new query starts live again.
  const [prevQuery, setPrevQuery] = useState(query);
  if (prevQuery !== query) {
    setPrevQuery(query);
    setResult(null);
    setNonMint(null);
    setClassifying(false);
    setDemo(false);
  }

  const data: InvestigationData | null =
    result && result.mode !== "error" ? result : null;
  const errorState: InvestigationErrorState | null =
    result && result.mode === "error" ? result : null;
  const isLoading = hasQuery && result === null && nonMint === null;

  useEffect(() => {
    if (!hasQuery || isSignature) return; // signatures render the tx panel instead
    let cancelled = false;
    async function run() {
      // Classify addresses first: a non-mint class skips the token
      // investigation entirely (fix (c)). Mint and unknown classes,
      // and a failed classification request, fall through to the
      // token fetch — the workspace surfaces any failure from there.
      if (isAddress) {
        setClassifying(true);
        try {
          const res = await fetch(
            `/api/classify?address=${encodeURIComponent(query)}`,
          );
          const body: unknown = await res.json();
          if (cancelled) return;
          const b = body as Partial<ClassificationResult>;
          if (
            typeof b.class === "string" &&
            typeof b.reason === "string" &&
            NON_MINT_CLASSES.has(b.class as ClassificationResult["class"])
          ) {
            setNonMint(b as ClassificationResult);
            setClassifying(false);
            return;
          }
        } catch {
          // Classification unavailable — fall through to the token fetch.
        }
        if (cancelled) return;
        setClassifying(false);
      }
      const next = await fetchInvestigationResult(query, { demo });
      if (!cancelled) setResult(next);
    }
    void run();
    return () => {
      cancelled = true;
    };
  }, [query, hasQuery, isAddress, isSignature, demo, retryNonce]);

  const analysis = useMemo((): {
    signals: RunAllSignalsResult;
    memo: Memo;
  } | null => {
    if (!data) return null;
    const signals = runAllSignals({
      token: data.token,
      chart: data.chart,
      onchain: data.onchain,
      series: {
        volume: data.volumeSeries ?? undefined,
        liquidity: data.liquiditySeries ?? undefined,
        pools: data.pools ?? undefined,
        poolsFetchedAt: data.poolsFetchedAt ?? undefined,
      },
      unavailableFields: data.unavailableFields,
    });
    // Fix (d): the memo carries the evidence-locker entries, mapped to
    // { source, url, capturedAt }, so the fingerprint binds the exact
    // sources each figure was checked against.
    const memo = buildMemo({
      token: data.token,
      chart: data.chart,
      onchain: data.onchain,
      findings: signals.findings,
      unavailable: [...data.routeUnavailable, ...signals.unavailable],
      generatedAt: data.fetchedAt,
      evidence: data.evidence.map((e) => ({
        source: e.label,
        url: e.sourceUrl ?? null,
        capturedAt: e.capturedAt,
      })),
    });
    return { signals, memo };
  }, [data]);

  // Save live memos to local history (fixture memos are never saved).
  useEffect(() => {
    if (data && data.mode === "live" && analysis) {
      saveMemo(analysis.memo);
    }
  }, [data, analysis]);

  const token = data?.token ?? null;
  const isFixture = data?.mode === "fixture";
  const highCount = analysis ? analysis.signals.bySeverity.high.length : 0;

  function selectWorkspace(index: number) {
    const next = WORKSPACES[(index + WORKSPACES.length) % WORKSPACES.length];
    setWorkspace(next);
    tabRefs.current[(index + WORKSPACES.length) % WORKSPACES.length]?.focus();
  }

  function onTabKeyDown(e: React.KeyboardEvent, index: number) {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      selectWorkspace(index + 1);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      selectWorkspace(index - 1);
    } else if (e.key === "Home") {
      e.preventDefault();
      selectWorkspace(0);
    } else if (e.key === "End") {
      e.preventDefault();
      selectWorkspace(WORKSPACES.length - 1);
    }
  }

  function retry() {
    setResult(null);
    setRetryNonce((n) => n + 1);
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
      {/* ── Token identity block ─────────────────────────── */}
      <header className="rounded-2xl border border-ink-700 bg-ink-900 p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs font-semibold tracking-[0.18em] text-accent-400 uppercase">
              Investigation
            </p>
            {hasQuery && token ? (
              <>
                <h1 className="mt-2 text-xl font-extrabold tracking-tight text-mist-50 sm:text-2xl">
                  {token.name}{" "}
                  <span className="font-mono text-accent-400">({token.symbol})</span>
                </h1>
                <p className="mt-2 flex flex-wrap items-center gap-2">
                  <Chip tone="accent">{isAddress ? "Mint address" : "Ticker search"}</Chip>
                  {isFixture ? (
                    <Chip tone="warn">Demo fixture data — not live</Chip>
                  ) : (
                    <Chip tone="ok">Live data · CoinGecko API</Chip>
                  )}
                </p>
                <p className="mt-3 font-mono text-xs break-all text-mist-500 sm:text-[13px]">
                  {token.address}
                </p>
              </>
            ) : hasQuery && nonMint ? (
              <>
                <h1 className="mt-2 text-xl font-extrabold tracking-tight text-mist-50 sm:text-2xl">
                  {CLASS_LABELS[nonMint.class]}
                </h1>
                <p className="mt-2 flex flex-wrap items-center gap-2">
                  <Chip tone="accent">Address</Chip>
                  <Chip tone="neutral">Not a token mint</Chip>
                </p>
                <p className="mt-3 font-mono text-xs break-all text-mist-500 sm:text-[13px]">
                  {query}
                </p>
              </>
            ) : hasQuery && isSignature ? (
              <>
                <h1 className="mt-2 text-xl font-extrabold tracking-tight text-mist-50 sm:text-2xl">
                  Transaction reconstruction
                </h1>
                <p className="mt-2 flex flex-wrap items-center gap-2">
                  <Chip tone="accent">Transaction signature</Chip>
                  <Chip tone="ok">Live data · Solana mainnet</Chip>
                </p>
                <p className="mt-3 font-mono text-xs break-all text-mist-500 sm:text-[13px]">
                  {query}
                </p>
              </>
            ) : hasQuery ? (
              <>
                <h1 className="mt-2 font-mono text-xl font-bold break-all text-mist-50 sm:text-2xl">
                  {isAddress ? shortAddress(query) : query}
                </h1>
                <p className="mt-2 flex flex-wrap items-center gap-2">
                  <Chip tone="accent">{isAddress ? "Mint address" : "Ticker search"}</Chip>
                  <Chip tone="warn">
                    {classifying ? "Classifying the address…" : isLoading ? "Fetching market and on-chain data…" : "Resolving…"}
                  </Chip>
                </p>
              </>
            ) : (
              <>
                <h1 className="mt-2 text-xl font-extrabold tracking-tight text-mist-50 sm:text-2xl">
                  No token selected yet
                </h1>
                <p className="mt-2 max-w-xl text-sm leading-relaxed text-mist-500">
                  Paste a Solana mint address or a ticker to open an
                  investigation. The workspaces below fill in once the data
                  arrives — nothing is shown until it comes from a real
                  source.
                </p>
              </>
            )}
          </div>
          <div className="flex flex-col items-start gap-2 sm:items-end">
            <Chip tone="neutral">Six workspaces · Phase 5</Chip>
            <span className="text-xs text-mist-600">Solana · CoinGecko API</span>
          </div>
        </div>

        <div className="mt-6 border-t border-ink-700 pt-5">
          <TokenSearch
            id="investigate-search"
            defaultValue={query}
            autoFocus={!hasQuery}
          />
        </div>
      </header>

      {isFixture ? (
        <div className="mt-5 rounded-xl border border-signal-warn/40 bg-signal-warn/10 px-4 py-3 text-sm leading-relaxed text-signal-warn">
          <span className="font-semibold">Demo fixture data.</span> The live
          data routes are not answering yet, so this investigation runs on a
          clearly-labelled fictional token (FIXT). No figures here are real
          market data, and this memo is not saved to history.
        </div>
      ) : null}

      {/* ── Failure panel (fix (a)) ──────────────────────── */}
      {errorState && hasQuery ? (
        <div
          role="alert"
          className="mt-5 rounded-xl border border-signal-bad/40 bg-signal-bad/10 px-4 py-4"
        >
          <p className="text-sm font-bold text-mist-50">
            Investigation failed — {ERROR_KIND_LABEL[errorState.kind]}
          </p>
          <p className="mt-1.5 text-sm leading-relaxed text-mist-300">
            {errorState.message}
          </p>
          <p className="mt-2 text-xs text-mist-500">
            Source: {errorState.source} · HTTP {errorState.status} · Attempted{" "}
            {new Date(errorState.fetchedAt).toLocaleString("en-GB")}
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            {errorState.retryable ? (
              <button
                type="button"
                onClick={retry}
                className="rounded-lg border border-signal-bad/40 bg-signal-bad/20 px-4 py-2.5 text-sm font-semibold text-mist-50 hover:bg-signal-bad/30"
              >
                Retry investigation
              </button>
            ) : (
              <span className="text-xs leading-relaxed text-mist-500">
                Retrying will not change this result — check the address or
                ticker and try again.
              </span>
            )}
            <button
              type="button"
              onClick={() => setDemo(true)}
              className="rounded-lg border border-ink-600 bg-ink-800 px-4 py-2.5 text-sm font-semibold text-mist-300 hover:bg-ink-700"
            >
              Load demo data instead
            </button>
          </div>
        </div>
      ) : null}

      {/* ── Non-mint guidance (fix (c)) ──────────────────── */}
      {nonMint && hasQuery ? (
        <section
          aria-label="Non-token address guidance"
          className="mt-5 rounded-2xl border border-ink-700 bg-ink-900 p-5 sm:p-6"
        >
          <h2 className="text-base font-bold text-mist-50">
            {CLASS_LABELS[nonMint.class]} — no token investigation applies
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-mist-300">
            {nonMint.reason}
          </p>
          {nonMint.class === "token-account" ? (
            <div className="mt-4">
              <p className="text-sm leading-relaxed text-mist-400">
                Investigate the related addresses instead:
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {nonMint.evidence.mint ? (
                  <button
                    type="button"
                    onClick={() =>
                      router.push(`/investigate?q=${encodeURIComponent(nonMint.evidence.mint!)}`)
                    }
                    className="rounded-lg border border-accent-500/40 bg-accent-950 px-3 py-2 text-sm font-semibold text-accent-300"
                  >
                    Investigate mint {shortAddress(nonMint.evidence.mint)}
                  </button>
                ) : null}
                {nonMint.evidence.tokenAccountOwner ? (
                  <button
                    type="button"
                    onClick={() =>
                      router.push(
                        `/investigate?q=${encodeURIComponent(nonMint.evidence.tokenAccountOwner!)}`,
                      )
                    }
                    className="rounded-lg border border-ink-600 bg-ink-800 px-3 py-2 text-sm font-semibold text-mist-300"
                  >
                    Investigate owner {shortAddress(nonMint.evidence.tokenAccountOwner)}
                  </button>
                ) : null}
              </div>
            </div>
          ) : (
            <p className="mt-3 text-sm leading-relaxed text-mist-400">
              {nonMint.class === "wallet"
                ? "A wallet view — balances, holdings and activity — is not part of this token workspace. Search a mint address to investigate a token."
                : nonMint.class === "program"
                  ? "A program view — loader, executable status and upgrade authority — is not part of this token workspace. Search a mint address to investigate a token."
                  : "Inspect the controlling program and the account's role instead. Search a mint address to investigate a token."}
            </p>
          )}
        </section>
      ) : null}

      {/* ── Workspace tab bar ────────────────────────────── */}
      {hasQuery && !isSignature && !nonMint && !errorState ? (
        <div
          role="tablist"
          aria-label="Investigation workspaces"
          className="mt-6 flex gap-1 overflow-x-auto rounded-xl border border-ink-700 bg-ink-900 p-1"
        >
          {WORKSPACES.map((w, i) => {
            const active = workspace === w;
            return (
              <button
                key={w}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={`panel-${w.toLowerCase()}`}
                id={`tab-${w.toLowerCase()}`}
                ref={(el) => {
                  tabRefs.current[i] = el;
                }}
                onClick={() => setWorkspace(w)}
                onKeyDown={(e) => onTabKeyDown(e, i)}
                tabIndex={active ? 0 : -1}
                className={`min-h-11 shrink-0 rounded-lg px-4 text-sm font-semibold whitespace-nowrap transition-colors ${
                  active
                    ? "bg-accent-500 text-ink-950"
                    : "text-mist-300 hover:bg-ink-800 hover:text-mist-50"
                }`}
              >
                {w === "Market" ? "Market Reconstruction" : w === "Reports" ? "Reports" : w === "Proof" ? "Proof & Verification" : w === "Liquidity" ? "Liquidity Intelligence" : w === "Wallet" ? "Wallet Intelligence" : w}
                {w === "Reports" && highCount > 0 ? (
                  <span className="ml-2 inline-flex size-5 items-center justify-center rounded-full bg-signal-bad text-[11px] font-bold text-ink-950">
                    {highCount}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}

      {/* ── Workspace panels ─────────────────────────────── */}
      <div className="mt-6">
        {!hasQuery ? (
          <SectionCard
            title="Six workspaces, one investigation"
            description="Overview, Liquidity Intelligence, Market Reconstruction, Wallet Intelligence, Investigation Reports and Proof & Verification — each sourced, each honest about what it could not fill."
          >
            <EmptyState
              icon={SearchIcon}
              title="No token selected yet"
              body="Paste a Solana mint address or a ticker above. The workspaces fill in once the data arrives — nothing is shown until it comes from a real source."
            />
          </SectionCard>
        ) : isSignature ? (
          <TxPanel signature={query} />
        ) : nonMint ? null : errorState ? null : isLoading || !data || !analysis ? (
          <div className="flex flex-col gap-5">
            <OverviewSkeleton />
            {/* Named loading stages (roadmap §5.3): say what is
                happening, not just that something is loading. */}
            <ol className="mx-auto flex flex-col gap-1.5 text-sm" role="status">
              {[
                {
                  label: "Classifying the address",
                  state: classifying ? "active" : isAddress ? "done" : "skipped",
                },
                {
                  label: "Fetching market, pool and on-chain data",
                  state: classifying ? "pending" : "active",
                },
                {
                  label: "Running evidence checks and building the memo",
                  state: "pending",
                },
              ].map((stage) => (
                <li
                  key={stage.label}
                  className={
                    stage.state === "active"
                      ? "font-semibold text-mist-100"
                      : stage.state === "done"
                        ? "text-mist-500"
                        : "text-mist-600"
                  }
                >
                  {stage.state === "done"
                    ? "✓ "
                    : stage.state === "active"
                      ? "… "
                      : "· "}
                  {stage.label}
                  {stage.state === "skipped" ? " (ticker search)" : ""}
                </li>
              ))}
            </ol>
            {/* Fix (e): demo data only via this explicit, labelled action — never silent. */}
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => setDemo(true)}
                className="rounded-lg border border-ink-600 bg-ink-800 px-4 py-2.5 text-sm font-semibold text-mist-300 hover:bg-ink-700"
              >
                Load demo data instead
              </button>
            </div>
          </div>
        ) : (
          <>
            {workspace === "Overview" && (
              <div role="tabpanel" id="panel-overview" aria-labelledby="tab-overview">
                <OverviewWorkspace
                  data={data}
                  analysis={analysis}
                  onOpenReports={() => setWorkspace("Reports")}
                />
              </div>
            )}
            {workspace === "Liquidity" && (
              <div role="tabpanel" id="panel-liquidity" aria-labelledby="tab-liquidity">
                <LiquidityWorkspace data={data} analysis={analysis} />
              </div>
            )}
            {workspace === "Market" && (
              <div role="tabpanel" id="panel-market" aria-labelledby="tab-market">
                <MarketWorkspace data={data} analysis={analysis} />
              </div>
            )}
            {workspace === "Wallet" && (
              <div role="tabpanel" id="panel-wallet" aria-labelledby="tab-wallet">
                <WalletWorkspace data={data} analysis={analysis} />
              </div>
            )}
            {workspace === "Reports" && (
              <div role="tabpanel" id="panel-reports" aria-labelledby="tab-reports">
                <ReportsWorkspace data={data} analysis={analysis} />
              </div>
            )}
            {workspace === "Proof" && (
              <div role="tabpanel" id="panel-proof" aria-labelledby="tab-proof">
                <ProofWorkspace data={data} analysis={analysis} />
              </div>
            )}
          </>
        )}
      </div>

      <p className="mt-8 text-center text-xs leading-relaxed text-mist-600">
        Patterns flag issues for investigation — they do not prove fraud or
        wallet intent. Data by CoinGecko API.{" "}
        {data ? (
          <span>
            Retrieved {new Date(data.fetchedAt).toLocaleString("en-GB")} ·{" "}
            {data.mode === "fixture" ? "Demo fixture data" : "Live data"} ·{" "}
            {data.unavailableFields.length > 0
              ? `${data.unavailableFields.length} field(s) unavailable — see Reports.`
              : "All fields filled."}
          </span>
        ) : null}
      </p>
    </div>
  );
}
