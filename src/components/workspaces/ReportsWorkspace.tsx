"use client";

import { useState } from "react";
import Link from "next/link";
import type { InvestigationData } from "@/lib/data-source";
import { fetchInvestigationResult } from "@/lib/data-source";
import type { Memo } from "@/lib/memo";
import { METHODOLOGY_VERSION, REPORT_VERSION } from "@/lib/memo";
import type { Finding, RunAllSignalsResult } from "@/lib/signals/index";
import type { ComparableToken } from "@/lib/compare";
import type { InvestigationReport } from "@/lib/reports";
import { ComparePanel } from "@/components/ComparePanel";
import { CasePanel } from "@/components/CasePanel";
import { ReportPanel } from "@/components/ReportPanel";
import { Chip, DocIcon, EmptyState, SectionCard, SeverityChip, ShieldIcon } from "@/components/ui";
import { DETECTOR_SPECS } from "@/lib/signals/specs";
import { checkIdForFinding } from "@/lib/signals/index";
import { DataStateLabel } from "@/components/DataStateLabel";
import { EvidenceCard, UnavailableFieldCard } from "@/components/EvidenceCard";
import { SignalSummary } from "@/components/infographics";

/**
 * Workspace 05 — Investigation Reports (spec §10): findings,
 * evidence, methodology, exports and comparisons.
 *
 * Product-workstream components are wired in here:
 * - Shareable report: `ReportPanel` (props `{ report:
 *   InvestigationReport }`). A report is created explicitly by the
 *   user via POST /api/reports (fingerprint and stable ID computed
 *   server-side); the panel then offers JSON download, print-to-PDF,
 *   copy link and a verify link. Demo (fixture) investigations cannot
 *   create shareable reports.
 * - Comparison: `ComparePanel` (props `{ a: ComparableToken, b:
 *   ComparableToken }`, see src/lib/compare.ts). Both tokens are
 *   re-fetched at compare time so their 24h windows align (the panel
 *   refuses to compare misaligned windows); pools are [] because
 *   pool-level data is not served to the workspace yet.
 */
export interface WorkspaceProps {
  data: InvestigationData;
  analysis: { signals: RunAllSignalsResult; memo: Memo };
}

/**
 * Reduce an investigation to the figures a comparison needs, over
 * the 24h window ending at its retrieval time. Pools come from the
 * investigation's pool snapshots when present — never fabricated.
 */
function toComparableToken(data: InvestigationData): ComparableToken {
  const endMs = Date.parse(data.fetchedAt);
  const startMs = endMs - 24 * 60 * 60 * 1000;
  const top5 = [...data.onchain.topHolders]
    .filter((h) => h.pct != null)
    .sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0))
    .slice(0, 5)
    .reduce((sum, h) => sum + (h.pct ?? 0), 0);
  return {
    address: data.token.address,
    name: data.token.name,
    symbol: data.token.symbol,
    liquidityUsd: data.token.liquidityUsd,
    marketCapUsd: data.token.marketCapUsd,
    volume24hUsd: data.token.volume24hUsd,
    priceChangePct: data.token.priceChange24h,
    top5HoldersSharePct: data.onchain.topHolders.length === 0 ? null : top5,
    pools: (data.pools ?? []).map((p) => ({
      address: p.poolAddress,
      name: p.name ?? "Pool",
      dexId: p.dexId,
      reserveUsd: p.reserveUsd,
      volume24hUsd: p.volume24hUsd ?? null,
      feePct: p.feePct,
      baseTokenPriceUsd: null,
      poolCreatedAt: null,
      sourceUrl: p.sourceUrl ?? "",
    })),
    window: {
      start: new Date(startMs).toISOString(),
      end: new Date(endMs).toISOString(),
      label: `24h ending ${new Date(endMs).toISOString()}`,
    },
  };
}

type CompareState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "done"; a: ComparableToken; b: ComparableToken };

/**
 * Fact vs estimate vs interpretation (roadmap §5.2): exit-impact
 * findings are model estimates; other findings report observed
 * values. The verdict itself is interpretation and is labelled in
 * the Verdict section.
 */
function findingKindLabel(finding: Finding): string {
  return checkIdForFinding(finding.id) === "exit-impact"
    ? "Estimate"
    : "Observed fact";
}

export function FindingCard({ finding }: { finding: Finding }) {
  return (
    <article className="rounded-xl border border-ink-700 bg-ink-850 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <SeverityChip severity={finding.severity} />
        <Chip tone="neutral">{findingKindLabel(finding)}</Chip>
        <h3 className="text-sm font-bold text-mist-50">{finding.title}</h3>
      </div>
      <p className="mt-2 text-sm leading-relaxed text-mist-300">{finding.summary}</p>
      {finding.evidence.length > 0 ? (
        <details className="mt-3 border-t border-ink-700 pt-3" open>
          <summary className="cursor-pointer text-xs font-semibold text-mist-300">
            Evidence ({finding.evidence.length})
          </summary>
          <dl className="mt-2 flex flex-col gap-1.5">
            {finding.evidence.map((e, i) => (
              <div key={i} className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                <dt className="text-mist-500">{e.label}</dt>
                <dd className="font-mono text-mist-100">
                  {e.sourceUrl ? (
                    <a href={e.sourceUrl} target="_blank" rel="noreferrer" className="underline decoration-ink-500 underline-offset-2 hover:text-accent-300">
                      {e.value}
                    </a>
                  ) : (
                    e.value
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </details>
      ) : null}
      <p className="mt-3 text-xs leading-relaxed text-mist-500">
        <span className="font-semibold text-mist-300">Uncertainty: </span>
        {finding.uncertainty}
      </p>
    </article>
  );
}

export function MemoSectionView({ memo }: { memo: Memo }) {
  return (
    <div className="flex flex-col gap-5">
      {memo.sections.map((section) => (
        <SectionCard key={section.id} title={section.title}>
          {section.paragraphs.map((p, i) => (
            <p key={i} className="mt-2 text-sm leading-relaxed text-mist-300 first:mt-0">
              {p}
            </p>
          ))}
          {section.figures.length > 0 ? (
            <dl className="mt-4 flex flex-col gap-2 border-t border-ink-700 pt-4">
              {section.figures.map((f, i) => (
                <div key={i} className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                  <dt className="text-mist-500">{f.label}</dt>
                  <dd className="font-mono text-mist-100">
                    {f.sourceUrl ? (
                      <a href={f.sourceUrl} target="_blank" rel="noreferrer" className="underline decoration-ink-500 underline-offset-2 hover:text-accent-300">
                        {f.value}
                      </a>
                    ) : (
                      f.value
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}
        </SectionCard>
      ))}
    </div>
  );
}

export function ReportsWorkspace({ data, analysis }: WorkspaceProps) {
  const memo = analysis.memo;
  const signals = analysis.signals;
  const isLive = data.mode === "live";

  const [report, setReport] = useState<InvestigationReport | null>(null);
  const [reportState, setReportState] = useState<"idle" | "creating" | "error">("idle");
  const [reportError, setReportError] = useState<string | null>(null);

  const [compareQuery, setCompareQuery] = useState("");
  const [compare, setCompare] = useState<CompareState>({ status: "idle" });

  /** Create the shareable report (explicit user action): the server
   *  computes the fingerprint and stable ID and stores the report,
   *  so the panel's copy-link and verify link point at a real page. */
  async function createShareableReport() {
    setReportState("creating");
    setReportError(null);
    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ memo }),
      });
      const body: unknown = await res.json();
      if (!res.ok) {
        const message =
          body && typeof body === "object" && "error" in body && typeof (body as { error?: unknown }).error === "string"
            ? (body as { error: string }).error
            : `Report creation failed (HTTP ${res.status}).`;
        throw new Error(message);
      }
      const created =
        body && typeof body === "object" && "report" in body
          ? (body as { report: InvestigationReport }).report
          : null;
      if (!created || typeof created.id !== "string") {
        throw new Error("The report endpoint returned an unexpected shape.");
      }
      setReport(created);
      setReportState("idle");
    } catch (err) {
      setReportState("error");
      setReportError(err instanceof Error ? err.message : "Report creation failed.");
    }
  }

  /** Compare against a second token. Both investigations are
   *  re-fetched now so their 24h windows align; the panel refuses to
   *  compare misaligned windows. */
  async function runComparison() {
    const other = compareQuery.trim();
    if (!other) return;
    if (other.toLowerCase() === data.token.address.toLowerCase() || other.toLowerCase() === data.token.symbol.toLowerCase()) {
      setCompare({ status: "error", message: "That is the token already under investigation — enter a different token to compare against." });
      return;
    }
    setCompare({ status: "loading" });
    const [current, otherResult] = await Promise.all([
      fetchInvestigationResult(data.query),
      fetchInvestigationResult(other),
    ]);
    if (current.mode === "error") {
      setCompare({ status: "error", message: `Could not re-fetch this token: ${current.message}` });
      return;
    }
    if (otherResult.mode === "error") {
      setCompare({ status: "error", message: otherResult.message });
      return;
    }
    setCompare({
      status: "done",
      a: toComparableToken(current),
      b: toComparableToken(otherResult),
    });
  }

  return (
    <div className="flex flex-col gap-5">
      <SectionCard
        title="Verdict"
        description="Plain-language summary of the findings. This is not financial advice."
        action={
          <Chip tone={memo.verdict.level === "high" ? "bad" : memo.verdict.level === "elevated" || memo.verdict.level === "moderate" ? "warn" : "ok"}>
            {memo.verdict.level.toUpperCase()}
          </Chip>
        }
      >
        <SignalSummary findings={signals.findings} verdict={memo.verdict} />
        <p className="mt-3">
          <Chip tone="neutral">Interpretation — based on the findings below</Chip>
        </p>
        <p className="mt-5 text-base font-bold text-mist-50">{memo.verdict.headline}</p>
        <p className="mt-2 text-sm leading-relaxed text-mist-300">{memo.verdict.text}</p>
        <p className="mt-3 text-xs leading-relaxed text-mist-500">{memo.disclaimer}</p>
      </SectionCard>

      <SectionCard
        title="Findings"
        description="Every signal the engine raised, with severity, evidence and what it does not prove."
      >
        {signals.findings.length === 0 ? (
          <EmptyState
            icon={ShieldIcon}
            title="No findings"
            body="No signal fired on the data available."
          />
        ) : (
          <div className="flex flex-col gap-3">
            {signals.findings.map((f) => (
              <FindingCard key={f.id} finding={f} />
            ))}
          </div>
        )}
        {signals.unavailable.length > 0 ? (
          <div className="mt-4 rounded-xl border border-dashed border-ink-600 bg-ink-850 px-4 py-3">
            <p className="text-xs font-semibold text-mist-300">Checks that could not run</p>
            <ul className="mt-1.5 flex flex-col gap-1">
              {signals.unavailable.map((u, i) => (
                <li key={i} className="text-xs leading-relaxed text-mist-500">• {u}</li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="mt-4 border-t border-ink-700 pt-4">
          <h3 className="text-sm font-bold text-mist-50">Check outcomes</h3>
          <p className="mt-1 text-xs leading-relaxed text-mist-500">
            &ldquo;Not detected&rdquo; means the check ran and found
            nothing. &ldquo;Not enough data&rdquo; means it could not
            run — that is not a clean result.
          </p>
          <ul className="mt-3 flex flex-col gap-2">
            {signals.coverage.checks.map((check) => {
              const outcome =
                check.outcome ??
                (check.ran ? "not-detected" : "not-enough-data");
              const spec = DETECTOR_SPECS.find(
                (s) => s.checkId === check.checkId,
              );
              return (
                <li
                  key={check.checkId}
                  className="flex flex-wrap items-center justify-between gap-2 text-sm"
                >
                  <span className="text-mist-300">
                    {spec?.title ?? check.checkId}
                  </span>
                  <Chip
                    tone={
                      outcome === "detected"
                        ? "warn"
                        : outcome === "not-detected"
                          ? "ok"
                          : "bad"
                    }
                  >
                    {outcome === "detected"
                      ? "Detected"
                      : outcome === "not-detected"
                        ? "Not detected"
                        : "Not enough data"}
                  </Chip>
                </li>
              );
            })}
          </ul>
        </div>
      </SectionCard>

      <MemoSectionView memo={memo} />

      <SectionCard
        title="Evidence locker"
        description={`Sources captured ${new Date(data.fetchedAt).toLocaleString("en-GB")}. Every figure in the memo links back to one of these — expand a card for the full value, source link and capture time.`}
        action={
          <DataStateLabel
            state={data.mode === "fixture" ? "demo" : "live"}
            retrievedAt={data.fetchedAt}
          />
        }
      >
        {data.evidence.length === 0 ? (
          <EmptyState
            icon={DocIcon}
            title="No evidence collected"
            body="Sources are captured at investigation time and stored with the memo, so any finding can be re-checked later."
          />
        ) : (
          <div className="flex flex-col gap-3">
            {data.evidence.map((e, i) => (
              <EvidenceCard key={`${e.label}-${i}`} entry={e} />
            ))}
          </div>
        )}
        {data.unavailableFields.length > 0 ? (
          <div className="mt-6 border-t border-ink-700 pt-5">
            <h3 className="text-sm font-bold text-mist-50">
              Fields that could not be filled ({data.unavailableFields.length})
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-mist-500">
              Each field names the source that was asked, why it could not
              be filled, and when the attempt was made. Nothing here is
              silently treated as zero or as a clean bill of health.
            </p>
            <div className="mt-3 flex flex-col gap-3">
              {data.unavailableFields.map((f, i) => (
                <UnavailableFieldCard key={`${f.field}-${i}`} field={f} />
              ))}
            </div>
          </div>
        ) : null}
        <div className="mt-5 border-t border-ink-700 pt-4">
          <h3 className="text-sm font-bold text-mist-50">Key figures and their sources</h3>
          <dl className="mt-3 flex flex-col gap-2">
            {[
              { label: "Price (USD)", value: data.token.priceUsd == null ? "unavailable" : `$${data.token.priceUsd}`, url: data.token.sourceUrls["coingecko"] },
              { label: "Market cap", value: data.token.marketCapUsd == null ? "unavailable" : `$${data.token.marketCapUsd}`, url: data.token.sourceUrls["coingecko"] },
              { label: "24h volume", value: data.token.volume24hUsd == null ? "unavailable" : `$${data.token.volume24hUsd}`, url: data.token.sourceUrls["coingecko"] },
              { label: "Liquidity", value: data.token.liquidityUsd == null ? "unavailable" : `$${data.token.liquidityUsd}`, url: data.token.sourceUrls["coingecko"] },
              { label: "Mint authority", value: data.onchain.mintAuthorityState.status === "active" ? data.onchain.mintAuthorityState.address : data.onchain.mintAuthorityState.status, url: data.token.sourceUrls["solscan"] },
              { label: "Freeze authority", value: data.onchain.freezeAuthorityState.status === "active" ? data.onchain.freezeAuthorityState.address : data.onchain.freezeAuthorityState.status, url: data.token.sourceUrls["solscan"] },
              { label: "Sampled holders", value: data.onchain.topHolders.length === 0 ? "unavailable" : `${data.onchain.topHolders.length} entries from the sampled top 10 token accounts`, url: data.token.sourceUrls["solscan"] },
            ].map((row) => (
              <div key={row.label} className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                <dt className="text-mist-500">{row.label}</dt>
                <dd className="font-mono text-mist-100">
                  {row.url ? (
                    <a href={row.url} target="_blank" rel="noreferrer" className="underline decoration-ink-500 underline-offset-2 hover:text-accent-300">
                      {row.value}
                    </a>
                  ) : (
                    row.value
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </SectionCard>

      <SectionCard
        title="Methodology"
        description="How this report was produced, so it can be checked and reproduced."
      >
        <dl className="flex flex-col gap-2 text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <dt className="text-mist-500">Report version</dt>
            <dd className="font-mono text-mist-100">{REPORT_VERSION}</dd>
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <dt className="text-mist-500">Methodology version</dt>
            <dd className="font-mono text-mist-100">{METHODOLOGY_VERSION}</dd>
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <dt className="text-mist-500">Report ID</dt>
            <dd className="font-mono text-xs break-all text-mist-100">{memo.id}</dd>
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <dt className="text-mist-500">Generated at</dt>
            <dd className="font-mono text-mist-100">{new Date(memo.generatedAt).toLocaleString("en-GB")}</dd>
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <dt className="text-mist-500">Evidence references bound into the fingerprint</dt>
            <dd className="font-mono text-mist-100">{memo.evidence.length}</dd>
          </div>
        </dl>
        <p className="mt-4 text-xs leading-relaxed text-mist-500">
          Findings are assigned confidence from data completeness and
          method reliability, not from visual scores. Insufficient
          evidence is a first-class result: see the coverage panel in
          the Overview workspace.
        </p>
        <div className="mt-5 flex flex-col gap-3">
          {DETECTOR_SPECS.map((spec) => (
            <details
              key={spec.checkId}
              className="rounded-xl border border-ink-700 bg-ink-850 px-4 py-3"
            >
              <summary className="cursor-pointer text-sm font-semibold text-mist-100">
                {spec.title}
              </summary>
              <dl className="mt-3 flex flex-col gap-2 text-xs leading-relaxed">
                <div>
                  <dt className="font-semibold text-mist-300">Required inputs</dt>
                  <dd className="text-mist-500">{spec.requiredInputs.join("; ")}</dd>
                </div>
                <div>
                  <dt className="font-semibold text-mist-300">Optional inputs</dt>
                  <dd className="text-mist-500">{spec.optionalInputs.join("; ")}</dd>
                </div>
                <div>
                  <dt className="font-semibold text-mist-300">Minimum evidence</dt>
                  <dd className="text-mist-500">{spec.minimumEvidence}</dd>
                </div>
                <div>
                  <dt className="font-semibold text-mist-300">
                    When it reports &ldquo;not enough data&rdquo;
                  </dt>
                  <dd className="text-mist-500">{spec.unavailableWhen}</dd>
                </div>
                <div>
                  <dt className="font-semibold text-mist-300">Assumptions</dt>
                  <dd className="text-mist-500">{spec.assumptions.join(" ")}</dd>
                </div>
              </dl>
            </details>
          ))}
        </div>
      </SectionCard>

      <SectionCard
        title="Shareable report"
        description="A stable public report page for this investigation, with a fingerprint that anyone can verify. Reports are stored in memory for 24 hours and do not survive a redeploy."
      >
        {!isLive ? (
          <EmptyState
            title="Demo investigations cannot be shared"
            body="This investigation runs on clearly-labelled fictional fixture data, so no shareable report is created for it. Run a live investigation to share a report."
          />
        ) : report ? (
          <ReportPanel report={report} />
        ) : (
          <>
            <p className="text-sm leading-relaxed text-mist-300">
              Creating the report publishes this memo to a public read-only
              page at a stable ID derived from its fingerprint. The
              fingerprint and ID are computed server-side — the same memo
              content always yields the same report.
            </p>
            <div className="mt-4 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => void createShareableReport()}
                disabled={reportState === "creating"}
                className="rounded-lg border border-accent-500/40 bg-accent-950 px-4 py-2.5 text-sm font-semibold text-accent-300 hover:bg-accent-500/20 disabled:opacity-50"
              >
                {reportState === "creating" ? "Creating report…" : "Create shareable report"}
              </button>
              <Link
                href="/history"
                className="rounded-lg border border-ink-600 bg-ink-800 px-4 py-2.5 text-sm font-semibold text-mist-300 hover:bg-ink-700"
              >
                View saved reports in History →
              </Link>
            </div>
            {reportState === "error" && reportError ? (
              <p role="alert" className="mt-4 text-sm leading-relaxed text-signal-bad">
                Report creation failed: {reportError}
              </p>
            ) : null}
          </>
        )}
      </SectionCard>

      <CasePanel
        tokenAddress={data.token.address}
        tokenSymbol={data.token.symbol}
        report={report ?? memo}
        evidence={data.evidence}
        fingerprint={report?.fingerprint ?? memo.id}
      />

      <SectionCard
        title="Comparison"
        description="Side-by-side comparison of liquidity, pool distribution, concentration and market activity using aligned time windows."
      >
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1">
            <label htmlFor="compare-token" className="text-sm font-semibold text-mist-100">
              Compare {data.token.symbol} against
            </label>
            <input
              id="compare-token"
              type="text"
              value={compareQuery}
              onChange={(e) => setCompareQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void runComparison();
                }
              }}
              placeholder="Mint address or ticker, e.g. USDC"
              autoComplete="off"
              spellCheck={false}
              className="mt-2 w-full rounded-lg border border-ink-600 bg-ink-800 px-3 py-2.5 font-mono text-sm text-mist-50 outline-none placeholder:text-mist-600 focus:border-accent-500"
            />
          </div>
          <button
            type="button"
            onClick={() => void runComparison()}
            disabled={compare.status === "loading" || compareQuery.trim().length === 0}
            className="rounded-lg border border-accent-500/40 bg-accent-950 px-4 py-2.5 text-sm font-semibold text-accent-300 hover:bg-accent-500/20 disabled:opacity-50"
          >
            {compare.status === "loading" ? "Comparing…" : "Compare"}
          </button>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-mist-500">
          Both tokens are re-fetched at compare time so their 24h windows
          align. Pool figures use each token&apos;s current pool
          snapshots; a token with no pools returned shows them as
          unavailable.
        </p>
        <div className="mt-5">
          {compare.status === "idle" ? (
            <EmptyState
              title="No comparison yet"
              body="Enter a second token above. The comparison aligns the two tokens' 24h windows first — if the windows cannot be aligned, no comparison table is shown."
            />
          ) : compare.status === "loading" ? (
            <p className="text-center text-sm text-mist-500" role="status">
              Fetching both tokens over the same window…
            </p>
          ) : compare.status === "error" ? (
            <p role="alert" className="rounded-xl border border-signal-bad/40 bg-signal-bad/10 px-4 py-3 text-sm leading-relaxed text-signal-bad">
              Comparison failed: {compare.message}
            </p>
          ) : (
            <ComparePanel a={compare.a} b={compare.b} />
          )}
        </div>
      </SectionCard>
    </div>
  );
}
