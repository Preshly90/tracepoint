"use client";

import type { InvestigationData } from "@/lib/data-source";
import type { Memo } from "@/lib/memo";
import type { Finding, RunAllSignalsResult } from "@/lib/signals/index";
import { BarChart, LineChart } from "@/components/charts";
import { Chip, EmptyState, SectionCard } from "@/components/ui";
import { DataStateLabel } from "@/components/DataStateLabel";

/**
 * Workspace 03 — Market Reconstruction (spec §10): interactive
 * price/volume/liquidity charts and an incident timeline.
 *
 * The charts render the series the data layer returns, with explicit
 * coverage gaps where a series is missing. The incident timeline is
 * built from the market signal findings (volume anomalies,
 * price/liquidity divergence, liquidity deterioration); findings carry
 * no event timestamp, so markers are ordered by severity and dated
 * only to the investigation itself — no event time is invented.
 *
 * Honest gap: the differentiation workstream's incident-reconstruction
 * event shape (timestamped reconstruction events) has not landed, so
 * there is no timestamped event stream yet. The markers below are the
 * signal findings that would feed it, labelled as such.
 */
export interface WorkspaceProps {
  data: InvestigationData;
  analysis: { signals: RunAllSignalsResult; memo: Memo };
}

/** Findings that describe market events (not holder/authority structure). */
const MARKET_FINDING_PREFIXES = ["vol-", "div-", "liq-"];

function isMarketFinding(finding: Finding): boolean {
  return MARKET_FINDING_PREFIXES.some((p) => finding.id.startsWith(p));
}

function severityTone(severity: Finding["severity"]): "bad" | "warn" | "info" {
  return severity === "high" ? "bad" : severity === "watch" ? "warn" : "info";
}

export function MarketWorkspace({ data, analysis }: WorkspaceProps) {
  const chart = data.chart;
  const volumeSeries = data.volumeSeries;
  const liquiditySeries = data.liquiditySeries;
  const marketFindings = analysis.signals.findings.filter(isMarketFinding);
  const chartState = data.mode === "fixture" ? "demo" : "live";

  return (
    <div className="flex flex-col gap-5">
      <SectionCard
        title="Price history"
        description={`Closing price over the available window — ${chart.length} point(s). Data by CoinGecko API.`}
        action={
          chart.length >= 2 ? (
            <DataStateLabel state={chartState} retrievedAt={data.fetchedAt} />
          ) : (
            <DataStateLabel state="unavailable" retrievedAt={data.fetchedAt} />
          )
        }
      >
        <LineChart
          points={chart.map((p) => ({ t: p.t, value: p.price }))}
          label="Price"
        />
      </SectionCard>

      <SectionCard
        title="Volume"
        description="Daily trading volume. A spike or a drought shows up here before it shows up in the price."
        action={
          volumeSeries ? (
            <DataStateLabel state={chartState} retrievedAt={data.fetchedAt} />
          ) : (
            <DataStateLabel state="unavailable" retrievedAt={data.fetchedAt} />
          )
        }
      >
        {volumeSeries ? (
          <BarChart points={volumeSeries} label="Volume" />
        ) : (
          <EmptyState
            title="No volume history available"
            body="The data source did not return a daily volume series for this token, so no volume chart could be drawn."
          />
        )}
      </SectionCard>

      <SectionCard
        title="Liquidity over time"
        description="Pool liquidity across the window. Falling liquidity while the price rises is the divergence the engine watches for."
        action={
          liquiditySeries ? (
            <DataStateLabel state={chartState} retrievedAt={data.fetchedAt} />
          ) : (
            <DataStateLabel state="unavailable" retrievedAt={data.fetchedAt} />
          )
        }
      >
        {liquiditySeries ? (
          <LineChart points={liquiditySeries} label="Liquidity" color="#7dd3fc" />
        ) : (
          <EmptyState
            title="No liquidity history available"
            body="The data source did not return a liquidity series for this token, so no liquidity chart could be drawn. The current liquidity figure is in the Overview workspace."
          />
        )}
      </SectionCard>

      <SectionCard
        title="Incident timeline"
        description={`Market events the engine flagged in this investigation, captured ${new Date(data.fetchedAt).toLocaleString("en-GB")}.`}
        action={
          marketFindings.length > 0 ? (
            <Chip tone="warn">{marketFindings.length} marker(s)</Chip>
          ) : (
            <Chip tone="ok">No markers</Chip>
          )
        }
      >
        <p className="mb-4 text-xs leading-relaxed text-mist-500">
          Coverage gap: a timestamped incident-reconstruction event stream
          is not available yet — the reconstruction shape has not landed
          from the differentiation workstream. The markers below are the
          market signal findings for this investigation, not a dated event
          log: no event time is shown because none was recorded.
        </p>
        {marketFindings.length === 0 ? (
          <EmptyState
            title="No market incidents flagged"
            body="The volume, divergence and liquidity checks raised no findings on the data available. Checks that could not run are listed in the Overview workspace under Investigation status."
          />
        ) : (
          <ol className="flex flex-col gap-3 border-l-2 border-ink-600 pl-4">
            {marketFindings.map((f) => (
              <li key={f.id} className="relative">
                <span
                  aria-hidden="true"
                  className={`absolute -left-[21px] top-1.5 size-3 rounded-full border-2 border-ink-950 ${
                    f.severity === "high"
                      ? "bg-signal-bad"
                      : f.severity === "watch"
                        ? "bg-signal-warn"
                        : "bg-signal-info"
                  }`}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <Chip tone={severityTone(f.severity)}>
                    {f.severity.toUpperCase()}
                  </Chip>
                  <h3 className="text-sm font-bold text-mist-50">{f.title}</h3>
                </div>
                <p className="mt-1.5 text-sm leading-relaxed text-mist-300">
                  {f.summary}
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-mist-500">
                  <span className="font-semibold text-mist-300">Uncertainty: </span>
                  {f.uncertainty}
                </p>
              </li>
            ))}
          </ol>
        )}
      </SectionCard>
    </div>
  );
}
