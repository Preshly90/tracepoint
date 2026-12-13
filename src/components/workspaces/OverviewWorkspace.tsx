"use client";

import type { InvestigationData } from "@/lib/data-source";
import type { Memo } from "@/lib/memo";
import type { RunAllSignalsResult } from "@/lib/signals/index";
import { fmtPct, fmtUsd } from "@/lib/signals/util";
import { topHoldersShare } from "@/lib/infographics";
import { Chip, SectionCard, SkeletonPanel } from "@/components/ui";
import { DataStateLabel } from "@/components/DataStateLabel";
import { ExitImpactBars, HolderDonut, SignalSummary } from "@/components/infographics";
import { Sparkline } from "@/components/charts";

/**
 * Workspace 01 — Overview (spec §10): token identity, headline
 * market metrics, investigation status and evidence coverage.
 */
export interface WorkspaceProps {
  data: InvestigationData;
  analysis: { signals: RunAllSignalsResult; memo: Memo };
}

function statValue(value: number | null | undefined, format: (v: number) => string): string {
  return value == null ? "unavailable" : format(value);
}

function coverageTone(coverage: RunAllSignalsResult["coverage"]["coverage"]): "ok" | "warn" | "bad" {
  return coverage === "adequate" ? "ok" : coverage === "partial" ? "warn" : "bad";
}

export function OverviewWorkspace({
  data,
  analysis,
  onOpenReports,
}: WorkspaceProps & { onOpenReports: () => void }) {
  const token = data.token;
  const isFixture = data.mode === "fixture";
  const topShare = topHoldersShare(data.onchain.topHolders);
  const coverage = analysis.signals.coverage;
  const highCount = analysis.signals.bySeverity.high.length;
  const watchCount = analysis.signals.bySeverity.watch.length;

  return (
    <div className="flex flex-col gap-5">
      <SectionCard
        title="Token identity"
        description="What this investigation is about — resolved from the mint address."
        action={
          <DataStateLabel
            state={isFixture ? "demo" : "live"}
            retrievedAt={data.fetchedAt}
            source="CoinGecko API · Solana RPC"
          />
        }
      >
        <dl className="flex flex-col gap-2 text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <dt className="text-mist-500">Name</dt>
            <dd className="font-semibold text-mist-50">
              {token.name}{" "}
              <span className="font-mono text-accent-400">({token.symbol})</span>
            </dd>
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <dt className="text-mist-500">Mint address</dt>
            <dd className="font-mono text-xs break-all text-mist-100">
              {token.address}
            </dd>
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <dt className="text-mist-500">Decimals</dt>
            <dd className="font-mono text-mist-100">
              {token.decimals == null ? "unavailable" : String(token.decimals)}
            </dd>
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <dt className="text-mist-500">Total supply</dt>
            <dd className="font-mono text-mist-100">
              {data.onchain.supply ?? token.totalSupply ?? "unavailable"}
            </dd>
          </div>
        </dl>
      </SectionCard>

      <SectionCard
        title="Headline metrics"
        description={`Market snapshot captured ${new Date(data.fetchedAt).toLocaleString("en-GB")}. A missing figure is labelled unavailable, never zero.`}
        action={
          <Chip tone={isFixture ? "warn" : "ok"}>
            {isFixture ? "Demo" : "Live"}
          </Chip>
        }
      >
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {[
            { label: "Price (USD)", value: statValue(token.priceUsd, (v) => `$${v}`) },
            { label: "Market cap", value: statValue(token.marketCapUsd, fmtUsd) },
            { label: "Fully diluted valuation", value: statValue(token.fdvUsd, fmtUsd) },
            { label: "24h volume", value: statValue(token.volume24hUsd, fmtUsd) },
            { label: "Liquidity", value: statValue(token.liquidityUsd, fmtUsd) },
            { label: "24h change", value: statValue(token.priceChange24h, fmtPct) },
            { label: "7d change", value: statValue(token.priceChange7d, fmtPct) },
            { label: "30d change", value: statValue(token.priceChange30d, fmtPct) },
            { label: "Decimals", value: token.decimals == null ? "unavailable" : String(token.decimals) },
          ].map((s) => (
            <div key={s.label} className="rounded-xl border border-ink-700 bg-ink-850 px-4 py-3">
              <dt className="text-xs text-mist-500">{s.label}</dt>
              <dd className="mt-1 font-mono text-sm font-semibold break-all text-mist-50 sm:text-base">
                {s.value}
              </dd>
            </div>
          ))}
        </dl>
        {data.chart.length >= 2 ? (
          <div className="mt-5 flex items-center gap-3 border-t border-ink-700 pt-4">
            <Sparkline points={data.chart.map((p) => ({ t: p.t, value: p.price }))} />
            <p className="text-xs text-mist-500">
              30-day price trend · {data.chart.length} points ·{" "}
              {token.sourceUrls["coingecko"] ? (
                <a href={token.sourceUrls["coingecko"]} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-accent-300">
                  CoinGecko
                </a>
              ) : (
                "CoinGecko"
              )}
            </p>
          </div>
        ) : null}
      </SectionCard>

      <SectionCard
        title="Investigation status"
        description="Whether the verdict below is evidence-backed. A verdict whose key checks did not run is never presented as reassuring."
        action={<Chip tone={coverageTone(coverage.coverage)}>{coverage.coverage.toUpperCase()}</Chip>}
      >
        <p className="text-sm leading-relaxed text-mist-300">
          {coverage.checksCompleted.length} of {coverage.checksAttempted.length} checks
          ran
          {coverage.checksSkipped.length > 0
            ? ` — ${coverage.checksSkipped.length} could not run and are listed below.`
            : " — every check ran."}
        </p>
        <dl className="mt-4 flex flex-col gap-2">
          {coverage.checks.map((c) => {
            const outcome =
              c.outcome ?? (c.ran ? "not-detected" : "not-enough-data");
            return (
              <div key={c.checkId} className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                <dt className="font-mono text-mist-300">{c.checkId}</dt>
                <dd>
                  {outcome === "detected" ? (
                    <Chip tone="warn">Detected</Chip>
                  ) : outcome === "not-detected" ? (
                    <Chip tone="ok">Not detected</Chip>
                  ) : (
                    <Chip tone="bad">Not enough data</Chip>
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
        {coverage.checksSkipped.length > 0 ? (
          <div className="mt-4 rounded-xl border border-dashed border-ink-600 bg-ink-850 px-4 py-3">
            <p className="text-xs font-semibold text-mist-300">Checks that could not run</p>
            <ul className="mt-1.5 flex flex-col gap-1">
              {coverage.checksSkipped.map((s) => (
                <li key={s.check} className="text-xs leading-relaxed text-mist-500">
                  • <span className="font-mono text-mist-300">{s.check}</span> — {s.reason}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {coverage.wouldImprove.length > 0 ? (
          <div className="mt-4">
            <p className="text-xs font-semibold text-mist-300">
              What would materially improve confidence
            </p>
            <ul className="mt-1.5 flex flex-col gap-1">
              {coverage.wouldImprove.map((w, i) => (
                <li key={i} className="text-xs leading-relaxed text-mist-500">• {w}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </SectionCard>

      <SectionCard
        title="At-a-glance signals"
        description="Holder concentration, liquidity depth and trading-pattern flags — each linked to the evidence behind it."
        action={
          highCount > 0 ? (
            <Chip tone="bad">{highCount} high</Chip>
          ) : watchCount > 0 ? (
            <Chip tone="warn">{watchCount} watch</Chip>
          ) : (
            <Chip tone="ok">No high / watch flags</Chip>
          )
        }
      >
        <SignalSummary findings={analysis.signals.findings} verdict={analysis.memo.verdict} />
        <div className="mt-5 border-t border-ink-700 pt-4">
          <button
            type="button"
            onClick={onOpenReports}
            className="rounded-lg border border-accent-500/40 bg-accent-950 px-4 py-2.5 text-sm font-semibold text-accent-300 hover:bg-accent-500/20"
          >
            Read the full findings in Reports →
          </button>
        </div>
      </SectionCard>

      <SectionCard
        title="Holder concentration"
        description="Owner concentration among the sampled top 10 token accounts, aggregated by resolved owner wallet. A wallet may hold further accounts outside the sample, so this is not a complete holder ranking."
        action={
          topShare != null ? (
            <Chip tone="accent">Sampled top 10: {topShare.toFixed(1)}%</Chip>
          ) : undefined
        }
      >
        <HolderDonut holders={data.onchain.topHolders} />
      </SectionCard>

      <SectionCard
        title="Exit impact"
        description="What selling into current liquidity would do to the price — an estimate from current reserves, not a prediction."
      >
        <ExitImpactBars token={data.token} />
      </SectionCard>
    </div>
  );
}

/** Loading skeleton for the Overview workspace while data is fetched. */
export function OverviewSkeleton() {
  return (
    <SectionCard title="Token overview" description="Loading the investigation…">
      <SkeletonPanel rows={4} />
    </SectionCard>
  );
}
