"use client";

import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { TokenSearch } from "@/components/TokenSearch";
import {
  Chip,
  DocIcon,
  EmptyState,
  SearchIcon,
  SectionCard,
  ShieldIcon,
  SkeletonPanel,
} from "@/components/ui";

const TABS = ["Overview", "Charts", "Evidence", "Intelligence", "Proof"] as const;
type Tab = (typeof TABS)[number];

const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function shortAddress(address: string) {
  if (address.length <= 16) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/**
 * Investigation workspace shell (Milestone 1).
 * Shows the token identity block and the five section tabs. Every section
 * renders an honest empty state — no prices, holders or findings are shown
 * until the data layer (Milestone 2) and analysis engine (Milestone 3)
 * are wired in. Extension points are marked in src/lib/README.md.
 */
export function InvestigateWorkspace() {
  const searchParams = useSearchParams();
  const query = (searchParams.get("q") ?? "").trim();
  const [tab, setTab] = useState<Tab>("Overview");

  const isAddress = BASE58_RE.test(query);
  const hasQuery = query.length > 0;

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
      {/* ── Token identity block ─────────────────────────── */}
      <header className="rounded-2xl border border-ink-700 bg-ink-900 p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs font-semibold tracking-[0.18em] text-accent-400 uppercase">
              Investigation
            </p>
            {hasQuery ? (
              <>
                <h1 className="mt-2 font-mono text-xl font-bold break-all text-mist-50 sm:text-2xl">
                  {isAddress ? shortAddress(query) : query}
                </h1>
                <p className="mt-2 flex flex-wrap items-center gap-2">
                  <Chip tone="accent">{isAddress ? "Mint address" : "Ticker search"}</Chip>
                  <Chip tone="warn">Data pending — Milestone 2</Chip>
                </p>
                {isAddress ? (
                  <p className="mt-3 font-mono text-xs break-all text-mist-500 sm:text-[13px]">
                    {query}
                  </p>
                ) : (
                  <p className="mt-3 max-w-xl text-sm leading-relaxed text-mist-500">
                    “{query}” will be resolved to a mint address by the
                    token-resolution step in Milestone 2.
                  </p>
                )}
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
            <Chip tone="neutral">Shell · Milestone 1</Chip>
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
            </button>
          );
        })}
      </div>

      {/* ── Tab panels ───────────────────────────────────── */}
      <div className="mt-6 flex flex-col gap-5">
        {tab === "Overview" && (
          <div role="tabpanel" id="panel-overview" aria-labelledby="tab-overview" className="flex flex-col gap-5">
            <SectionCard
              title="Token overview"
              description="Identity, market snapshot and key signals at a glance — sourced from the CoinGecko API and on-chain data."
              action={<Chip tone="warn">Coming in Milestone 2</Chip>}
            >
              <SkeletonPanel rows={3} />
              <div className="mt-5">
                <EmptyState
                  icon={SearchIcon}
                  title="No market data yet"
                  body="Price, market cap, volume and liquidity will appear here once the CoinGecko data layer is connected. Nothing is shown until it comes from a real source."
                />
              </div>
            </SectionCard>
            <SectionCard
              title="At-a-glance signals"
              description="Holder concentration, liquidity depth and trading-pattern flags — each linked to the evidence behind it."
              action={<Chip tone="warn">Coming in Milestone 3</Chip>}
            >
              <EmptyState
                icon={ShieldIcon}
                title="No signals yet"
                body="The analysis engine has not run on this token. When it does, every signal here will cite the data it was derived from."
              />
            </SectionCard>
          </div>
        )}

        {tab === "Charts" && (
          <div role="tabpanel" id="panel-charts" aria-labelledby="tab-charts">
            <SectionCard
              title="Price & volume charts"
              description="Price history, volume and liquidity over time — rendered from CoinGecko market-chart data."
              action={<Chip tone="warn">Coming in Milestone 2</Chip>}
            >
              <SkeletonPanel rows={4} />
              <div className="mt-5">
                <EmptyState
                  icon={SearchIcon}
                  title="Charts are not loaded"
                  body="No chart is drawn until live market data arrives. Placeholder lines would be misleading — this panel stays empty on purpose."
                />
              </div>
            </SectionCard>
          </div>
        )}

        {tab === "Evidence" && (
          <div role="tabpanel" id="panel-evidence" aria-labelledby="tab-evidence">
            <SectionCard
              title="Evidence locker"
              description="Every source the memo relies on: API responses, on-chain records and market data, kept with timestamps."
              action={<Chip tone="warn">Coming in Milestone 2</Chip>}
            >
              <EmptyState
                icon={DocIcon}
                title="No evidence collected yet"
                body="Sources are captured at investigation time and stored with the memo, so any finding can be re-checked later. The locker is empty until the first investigation runs."
              />
            </SectionCard>
          </div>
        )}

        {tab === "Intelligence" && (
          <div role="tabpanel" id="panel-intelligence" aria-labelledby="tab-intelligence">
            <SectionCard
              title="Due-diligence memo"
              description="The agent's written findings: what the data shows, what it does not show, and what to check next."
              action={<Chip tone="warn">Coming in Milestone 3</Chip>}
            >
              <EmptyState
                icon={DocIcon}
                title="Memo not generated yet"
                body="The intelligence engine drafts the memo from verified data only, and marks every claim with its confidence and source. Until then, there is nothing to read here — and nothing invented to fill the space."
              />
            </SectionCard>
          </div>
        )}

        {tab === "Proof" && (
          <div role="tabpanel" id="panel-proof" aria-labelledby="tab-proof">
            <SectionCard
              title="Proof & verification"
              description="A tamper-evident record of the memo: what was checked, when, and from which sources — so anyone can reproduce the result."
              action={<Chip tone="warn">Coming in Milestone 4</Chip>}
            >
              <EmptyState
                icon={ShieldIcon}
                title="No proof record yet"
                body="The proof layer anchors the memo's fingerprint and source list. It is built after the data and intelligence layers, so this panel stays empty until then."
              />
            </SectionCard>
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
