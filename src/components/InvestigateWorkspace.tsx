"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { TokenSearch } from "@/components/TokenSearch";
import { ProofPanel } from "@/components/ProofPanel";
import { BarChart, LineChart, Sparkline } from "@/components/charts";
import { ExitImpactBars, HolderDonut, SignalSummary } from "@/components/infographics";
import {
  Chip,
  DocIcon,
  EmptyState,
  SearchIcon,
  SectionCard,
  ShieldIcon,
  SkeletonPanel,
} from "@/components/ui";
import { fetchInvestigation, type InvestigationData } from "@/lib/data-source";
import { topHoldersShare } from "@/lib/infographics";
import { saveMemo } from "@/lib/history";
import { buildMemo, type Memo } from "@/lib/memo";
import { runAllSignals, type Finding, type Severity } from "@/lib/signals/index";
import { fmtPct, fmtUsd } from "@/lib/signals/util";

const TABS = ["Overview", "Charts", "Evidence", "Intelligence", "Proof"] as const;
type Tab = (typeof TABS)[number];

const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function shortAddress(address: string) {
  if (address.length <= 16) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function severityTone(severity: Severity): "bad" | "warn" | "info" {
  return severity === "high" ? "bad" : severity === "watch" ? "warn" : "info";
}

function statValue(value: number | null | undefined, format: (v: number) => string): string {
  return value == null ? "unavailable" : format(value);
}

function FindingCard({ finding }: { finding: Finding }) {
  return (
    <article className="rounded-xl border border-ink-700 bg-ink-850 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Chip tone={severityTone(finding.severity)}>{finding.severity.toUpperCase()}</Chip>
        <h3 className="text-sm font-bold text-mist-50">{finding.title}</h3>
      </div>
      <p className="mt-2 text-sm leading-relaxed text-mist-300">{finding.summary}</p>
      {finding.evidence.length > 0 ? (
        <dl className="mt-3 flex flex-col gap-1.5 border-t border-ink-700 pt-3">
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
      ) : null}
      <p className="mt-3 text-xs leading-relaxed text-mist-500">
        <span className="font-semibold text-mist-300">Uncertainty: </span>
        {finding.uncertainty}
      </p>
    </article>
  );
}

function MemoSectionView({ memo }: { memo: Memo }) {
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

/**
 * Investigation workspace (Milestone 3).
 * Fetches through the data-source seam (src/lib/data-source.ts): live
 * /api/* routes when they answer, clearly-labelled fixture data until
 * then. Runs the deterministic signal engine, builds the memo, and
 * saves live memos to local history. Nothing is shown without a source.
 */
export function InvestigateWorkspace() {
  const searchParams = useSearchParams();
  const query = (searchParams.get("q") ?? "").trim();
  const [tab, setTab] = useState<Tab>("Overview");
  const [rawData, setRawData] = useState<InvestigationData | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const isAddress = BASE58_RE.test(query);
  const hasQuery = query.length > 0;

  // Only data that belongs to the current query is ever shown — a result
  // from a previous query never renders while the next one loads.
  const data = rawData && rawData.query === query ? rawData : null;
  const isLoading = hasQuery && data === null && fetchError === null;

  useEffect(() => {
    if (!hasQuery) return; // nothing to fetch; panels derive their empty state from hasQuery
    let cancelled = false;
    fetchInvestigation(query)
      .then((result) => {
        if (cancelled) return;
        setRawData(result);
        setFetchError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setFetchError(err instanceof Error ? err.message : "Investigation failed.");
      });
    return () => {
      cancelled = true;
    };
  }, [query, hasQuery]);

  const analysis = useMemo(() => {
    if (!data) return null;
    const signals = runAllSignals({
      token: data.token,
      chart: data.chart,
      onchain: data.onchain,
      series: { volume: data.volumeSeries ?? undefined, liquidity: data.liquiditySeries ?? undefined },
    });
    const memo = buildMemo({
      token: data.token,
      chart: data.chart,
      onchain: data.onchain,
      findings: signals.findings,
      unavailable: [...data.routeUnavailable, ...signals.unavailable],
      generatedAt: data.fetchedAt,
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
  const topShare = data ? topHoldersShare(data.onchain.topHolders) : null;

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
            ) : hasQuery ? (
              <>
                <h1 className="mt-2 font-mono text-xl font-bold break-all text-mist-50 sm:text-2xl">
                  {isAddress ? shortAddress(query) : query}
                </h1>
                <p className="mt-2 flex flex-wrap items-center gap-2">
                  <Chip tone="accent">{isAddress ? "Mint address" : "Ticker search"}</Chip>
                  <Chip tone="warn">{isLoading ? "Loading…" : "Resolving…"}</Chip>
                </p>
              </>
            ) : (
              <>
                <h1 className="mt-2 text-xl font-extrabold tracking-tight text-mist-50 sm:text-2xl">
                  No token selected yet
                </h1>
                <p className="mt-2 max-w-xl text-sm leading-relaxed text-mist-500">
                  Paste a Solana mint address or a ticker to open an
                  investigation. The workspace below is ready — it fills in
                  once the data layer connects.
                </p>
              </>
            )}
          </div>
          <div className="flex flex-col items-start gap-2 sm:items-end">
            <Chip tone="neutral">Engine · Milestone 3</Chip>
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

      {fetchError && hasQuery ? (
        <div className="mt-5 rounded-xl border border-signal-bad/40 bg-signal-bad/10 px-4 py-3 text-sm leading-relaxed text-signal-bad">
          Investigation failed: {fetchError}
        </div>
      ) : null}

      {/* ── Tab bar ──────────────────────────────────────── */}
      <div
        role="tablist"
        aria-label="Investigation sections"
        className="mt-6 flex gap-1 overflow-x-auto rounded-xl border border-ink-700 bg-ink-900 p-1"
      >
        {TABS.map((t) => {
          const active = tab === t;
          return (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`panel-${t.toLowerCase()}`}
              id={`tab-${t.toLowerCase()}`}
              onClick={() => setTab(t)}
              className={`min-h-11 shrink-0 rounded-lg px-4 text-sm font-semibold whitespace-nowrap transition-colors ${
                active
                  ? "bg-accent-500 text-ink-950"
                  : "text-mist-300 hover:bg-ink-800 hover:text-mist-50"
              }`}
            >
              {t}
              {t === "Intelligence" && analysis && analysis.signals.bySeverity.high.length > 0 ? (
                <span className="ml-2 inline-flex size-5 items-center justify-center rounded-full bg-signal-bad text-[11px] font-bold text-ink-950">
                  {analysis.signals.bySeverity.high.length}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* ── Tab panels ───────────────────────────────────── */}
      <div className="mt-6 flex flex-col gap-5">
        {tab === "Overview" && (
          <div role="tabpanel" id="panel-overview" aria-labelledby="tab-overview" className="flex flex-col gap-5">
            {!data || !token || !analysis ? (
              <SectionCard
                title="Token overview"
                description="Identity, market snapshot and key signals at a glance — sourced from the CoinGecko API and on-chain data."
              >
                {hasQuery ? (
                  <SkeletonPanel rows={3} />
                ) : (
                  <EmptyState
                    icon={SearchIcon}
                    title="No market data yet"
                    body="Price, market cap, volume and liquidity will appear here once you search for a token. Nothing is shown until it comes from a real source."
                  />
                )}
              </SectionCard>
            ) : (
              <>
                <SectionCard
                  title="Token overview"
                  description={`Market snapshot captured ${new Date(data.fetchedAt).toLocaleString("en-GB")}. Data by CoinGecko API.`}
                  action={
                    <Chip tone={isFixture ? "warn" : "ok"}>
                      {isFixture ? "Fixture" : "Live"}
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
                  title="Holder concentration"
                  description="Who holds the supply: the top 10 wallets against the rest, from on-chain data."
                  action={
                    topShare != null ? (
                      <Chip tone="accent">Top 10: {topShare.toFixed(1)}%</Chip>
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

                <SectionCard
                  title="At-a-glance signals"
                  description="Holder concentration, liquidity depth and trading-pattern flags — each linked to the evidence behind it."
                  action={
                    analysis.signals.bySeverity.high.length > 0 ? (
                      <Chip tone="bad">{analysis.signals.bySeverity.high.length} high</Chip>
                    ) : analysis.signals.bySeverity.watch.length > 0 ? (
                      <Chip tone="warn">{analysis.signals.bySeverity.watch.length} watch</Chip>
                    ) : (
                      <Chip tone="ok">No high / watch flags</Chip>
                    )
                  }
                >
                  {analysis.signals.findings.length === 0 ? (
                    <EmptyState
                      icon={ShieldIcon}
                      title="No signals raised"
                      body="The analysis engine ran and raised no findings on the data available. Checks that could not run are listed under Intelligence."
                    />
                  ) : (
                    <div className="flex flex-col gap-3">
                      {analysis.signals.findings.map((f) => (
                        <FindingCard key={f.id} finding={f} />
                      ))}
                    </div>
                  )}
                  {analysis.signals.unavailable.length > 0 ? (
                    <p className="mt-4 text-xs leading-relaxed text-mist-500">
                      <span className="font-semibold text-mist-300">Checks that could not run: </span>
                      {analysis.signals.unavailable.join(" ")}
                    </p>
                  ) : null}
                </SectionCard>
              </>
            )}
          </div>
        )}

        {tab === "Charts" && (
          <div role="tabpanel" id="panel-charts" aria-labelledby="tab-charts" className="flex flex-col gap-5">
            {!data ? (
              <SectionCard
                title="Price & volume charts"
                description="Price history, volume and liquidity over time — rendered from CoinGecko market-chart data."
              >
                {hasQuery ? (
                  <SkeletonPanel rows={4} />
                ) : (
                  <EmptyState
                    icon={SearchIcon}
                    title="Charts are not loaded"
                    body="No chart is drawn until market data arrives. Placeholder lines would be misleading — this panel stays empty on purpose."
                  />
                )}
              </SectionCard>
            ) : (
              <>
                <SectionCard
                  title="Price history"
                  description="Closing price over the available window. Data by CoinGecko API."
                >
                  <LineChart points={data.chart.map((p) => ({ t: p.t, value: p.price }))} label="Price" />
                </SectionCard>
                <SectionCard
                  title="Volume"
                  description="Daily trading volume. A spike or a drought shows up here before it shows up in the price."
                >
                  {data.volumeSeries ? (
                    <BarChart points={data.volumeSeries} label="Volume" />
                  ) : (
                    <EmptyState
                      icon={SearchIcon}
                      title="No volume history available"
                      body="The data source did not return a daily volume series for this token, so no volume chart could be drawn."
                    />
                  )}
                </SectionCard>
                <SectionCard
                  title="Liquidity over time"
                  description="Pool liquidity across the window. Falling liquidity while the price rises is the divergence the engine watches for."
                >
                  {data.liquiditySeries ? (
                    <LineChart points={data.liquiditySeries} label="Liquidity" color="#7dd3fc" />
                  ) : (
                    <EmptyState
                      icon={SearchIcon}
                      title="No liquidity history available"
                      body="The data source did not return a liquidity series for this token, so no liquidity chart could be drawn."
                    />
                  )}
                </SectionCard>
              </>
            )}
          </div>
        )}

        {tab === "Evidence" && (
          <div role="tabpanel" id="panel-evidence" aria-labelledby="tab-evidence">
            {!data ? (
              <SectionCard
                title="Evidence locker"
                description="Every source the memo relies on: API responses, on-chain records and market data, kept with timestamps."
              >
                {hasQuery ? (
                  <SkeletonPanel rows={3} />
                ) : (
                  <EmptyState
                    icon={DocIcon}
                    title="No evidence collected yet"
                    body="Sources are captured at investigation time and stored with the memo, so any finding can be re-checked later. The locker is empty until the first investigation runs."
                  />
                )}
              </SectionCard>
            ) : (
              <SectionCard
                title="Evidence locker"
                description={`Sources captured ${new Date(data.fetchedAt).toLocaleString("en-GB")}. Every figure in the memo links back to one of these.`}
              >
                <div className="flex flex-col gap-3">
                  {data.evidence.map((e, i) => (
                    <div key={i} className="flex flex-wrap items-baseline justify-between gap-2 rounded-xl border border-ink-700 bg-ink-850 px-4 py-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-mist-100">{e.label}</p>
                        <p className="mt-0.5 text-xs break-words text-mist-500">{e.value}</p>
                        <p className="mt-1 text-xs text-mist-600">
                          Captured {new Date(e.capturedAt).toLocaleString("en-GB")}
                        </p>
                      </div>
                      {e.sourceUrl ? (
                        <a
                          href={e.sourceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="shrink-0 rounded-lg border border-ink-600 bg-ink-800 px-3 py-2 text-xs font-semibold text-accent-300 hover:bg-ink-700"
                        >
                          Open source ↗
                        </a>
                      ) : (
                        <span className="text-xs text-mist-600">No link</span>
                      )}
                    </div>
                  ))}
                </div>
                <div className="mt-5 border-t border-ink-700 pt-4">
                  <h3 className="text-sm font-bold text-mist-50">Key figures and their sources</h3>
                  <dl className="mt-3 flex flex-col gap-2">
                    {[
                      { label: "Price (USD)", value: token ? statValue(token.priceUsd, (v) => `$${v}`) : "—", url: token?.sourceUrls["coingecko"] },
                      { label: "Market cap", value: token ? statValue(token.marketCapUsd, fmtUsd) : "—", url: token?.sourceUrls["coingecko"] },
                      { label: "24h volume", value: token ? statValue(token.volume24hUsd, fmtUsd) : "—", url: token?.sourceUrls["coingecko"] },
                      { label: "Liquidity", value: token ? statValue(token.liquidityUsd, fmtUsd) : "—", url: token?.sourceUrls["coingecko"] },
                      { label: "Mint authority", value: data.onchain.mintAuthority ?? "revoked (null)", url: token?.sourceUrls["solscan"] },
                      { label: "Freeze authority", value: data.onchain.freezeAuthority ?? "not set (null)", url: token?.sourceUrls["solscan"] },
                      { label: "Top holders", value: data.onchain.topHolders.length === 0 ? "unavailable" : `${data.onchain.topHolders.length} wallets listed`, url: token?.sourceUrls["solscan"] },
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
            )}
          </div>
        )}

        {tab === "Intelligence" && (
          <div role="tabpanel" id="panel-intelligence" aria-labelledby="tab-intelligence" className="flex flex-col gap-5">
            {!data || !analysis ? (
              <SectionCard
                title="Due-diligence memo"
                description="The agent's written findings: what the data shows, what it does not show, and what to check next."
              >
                {hasQuery ? (
                  <SkeletonPanel rows={4} />
                ) : (
                  <EmptyState
                    icon={DocIcon}
                    title="Memo not generated yet"
                    body="The intelligence engine drafts the memo from verified data only, and marks every claim with its confidence and source. Until then, there is nothing to read here — and nothing invented to fill the space."
                  />
                )}
              </SectionCard>
            ) : (
              <>
                <SectionCard
                  title="Signal summary"
                  description="Severity-weighted view of the signals that fired, with the memo verdict."
                >
                  <SignalSummary findings={analysis.signals.findings} verdict={analysis.memo.verdict} />
                </SectionCard>

                <SectionCard
                  title="Verdict"
                  description="Plain-language summary of the findings. This is not financial advice."
                  action={
                    <Chip tone={analysis.memo.verdict.level === "high" ? "bad" : analysis.memo.verdict.level === "elevated" ? "warn" : analysis.memo.verdict.level === "moderate" ? "warn" : "ok"}>
                      {analysis.memo.verdict.level.toUpperCase()}
                    </Chip>
                  }
                >
                  <p className="text-base font-bold text-mist-50">{analysis.memo.verdict.headline}</p>
                  <p className="mt-2 text-sm leading-relaxed text-mist-300">{analysis.memo.verdict.text}</p>
                  <p className="mt-3 text-xs leading-relaxed text-mist-500">{analysis.memo.disclaimer}</p>
                </SectionCard>

                <MemoSectionView memo={analysis.memo} />

                <SectionCard
                  title="Findings"
                  description="Every signal the engine raised, with severity, evidence and what it does not prove."
                >
                  {analysis.signals.findings.length === 0 ? (
                    <EmptyState
                      icon={ShieldIcon}
                      title="No findings"
                      body="No signal fired on the data available."
                    />
                  ) : (
                    <div className="flex flex-col gap-3">
                      {analysis.signals.findings.map((f) => (
                        <FindingCard key={f.id} finding={f} />
                      ))}
                    </div>
                  )}
                  {analysis.signals.unavailable.length > 0 ? (
                    <div className="mt-4 rounded-xl border border-dashed border-ink-600 bg-ink-850 px-4 py-3">
                      <p className="text-xs font-semibold text-mist-300">Checks that could not run</p>
                      <ul className="mt-1.5 flex flex-col gap-1">
                        {analysis.signals.unavailable.map((u, i) => (
                          <li key={i} className="text-xs leading-relaxed text-mist-500">• {u}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </SectionCard>
              </>
            )}
          </div>
        )}

        {tab === "Proof" && (
          <div role="tabpanel" id="panel-proof" aria-labelledby="tab-proof">
            {/*
              Milestone 4 — proof layer. The memo comes from the intelligence
              layer (src/lib/memo.ts, Milestone 3); the live memo is passed
              here so the panel can fingerprint and anchor it. Fixture
              investigations pass their (labelled demo) memo too — the panel
              shows the fixture state honestly.
            */}
            <ProofPanel memo={analysis?.memo ?? null} />
          </div>
        )}
      </div>

      <p className="mt-8 text-center text-xs leading-relaxed text-mist-600">
        Patterns flag issues for investigation — they do not prove fraud or
        wallet intent. Data by CoinGecko API.
      </p>
    </div>
  );
}
