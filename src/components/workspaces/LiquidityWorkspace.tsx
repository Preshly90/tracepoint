"use client";

import { useState } from "react";
import type { InvestigationData } from "@/lib/data-source";
import type { Memo } from "@/lib/memo";
import type { RunAllSignalsResult } from "@/lib/signals/index";
import {
  detectPoolAwareExitImpact,
  estimateExitImpact,
} from "@/lib/signals/exit-impact";
import { fmtUsd } from "@/lib/signals/util";
import { ExitImpactBars } from "@/components/infographics";
import { Chip, EmptyState, SectionCard } from "@/components/ui";
import { DataStateLabel } from "@/components/DataStateLabel";

/**
 * Workspace 02 — Liquidity Intelligence (spec §10): pool
 * distribution, liquidity migration and pool-aware exit simulation.
 *
 * Honest limitation, stated in the panels: the data layer does not
 * yet serve pool-level data to the workspace. `getTokenPools` exists
 * server-side (src/lib/coingecko.ts) but no API route exposes it, and
 * /api/chart has no `include=pools` parameter, so no pool list,
 * migration map or pool-aware estimate can be rendered today. The
 * panels below say so with the reason — they never invent pools —
 * and the integration point is documented where the data will plug
 * in: `InvestigationData` gains a `pools: ExitPool[]` field (mapped
 * from `PoolInfo`), the pool-aware detector then runs on it, and the
 * migration map reads per-pool volume history from
 * `getTokenPoolHistory`. Until then the aggregate liquidity figure
 * and the aggregate exit simulator are the live views.
 */
export interface WorkspaceProps {
  data: InvestigationData;
  analysis: { signals: RunAllSignalsResult; memo: Memo };
}

function PoolDataGap({ title, body }: { title: string; body: string }) {
  return (
    <EmptyState
      title={title}
      body={body}
    />
  );
}

export function LiquidityWorkspace({ data }: WorkspaceProps) {
  const token = data.token;
  const [sellUsd, setSellUsd] = useState("1000");
  const sellValue = Number(sellUsd);
  const sellValid = Number.isFinite(sellValue) && sellValue > 0;

  // Pool-aware exit, run honestly on the pools available: none yet.
  // The detector returns the reason instead of falling back to the
  // aggregate view, so the gap stays visible.
  const poolAware = detectPoolAwareExitImpact(
    {
      token: data.token,
      chart: data.chart,
      onchain: data.onchain,
      series: {
        volume: data.volumeSeries ?? undefined,
        liquidity: data.liquiditySeries ?? undefined,
      },
    },
    null,
    data.fetchedAt,
  );

  const interactive =
    sellValid && token.liquidityUsd != null
      ? estimateExitImpact(token.liquidityUsd, sellValue)
      : null;

  return (
    <div className="flex flex-col gap-5">
      <SectionCard
        title="Pool distribution"
        description="Where the token's liquidity actually sits, pool by pool — and how much of the reported total each pool holds."
        action={
          token.liquidityUsd != null ? (
            <Chip tone="accent">
              Total reported liquidity: {fmtUsd(token.liquidityUsd)}
            </Chip>
          ) : (
            <DataStateLabel state="unavailable" retrievedAt={data.fetchedAt} />
          )
        }
      >
        <PoolDataGap
          title="Pool-level distribution is not available yet"
          body="Per-pool reserves are fetched server-side by getTokenPools (CoinGecko Onchain API), but no API route serves them to the workspace yet, so the distribution across pools cannot be drawn. The total reported liquidity above is the only pool figure available — it is a lower-bound view, because pools the data source does not track are not counted."
        />
        <p className="mt-4 text-xs leading-relaxed text-mist-500">
          Integration point: when the data layer exposes pools, this panel
          renders one row per pool (DEX, reserves, 24h volume, fee, share
          of total) from <span className="font-mono">ExitPool[]</span> on the
          investigation data.
        </p>
      </SectionCard>

      <SectionCard
        title="Liquidity migration map"
        description="How liquidity moves between pools over time — a new pool appearing, an old one draining, reserves shifting venue."
        action={<DataStateLabel state="unavailable" retrievedAt={data.fetchedAt} />}
      >
        <PoolDataGap
          title="No migration history is available yet"
          body="The CoinGecko Onchain API exposes only the current reserve snapshot per pool plus per-pool volume history — it has no historical per-pool liquidity (reserve) series. Without a reserve series, a migration map would be guesswork, so this panel stays empty until per-pool observations are recorded over time."
        />
        <p className="mt-4 text-xs leading-relaxed text-mist-500">
          Integration point: the differentiation workstream&apos;s pool-history
          shapes (per-pool volume series plus a current-reserve snapshot)
          plug in here as a time series of pool shares; until they land,
          the aggregate liquidity chart in Market Reconstruction is the
          only history view.
        </p>
      </SectionCard>

      <SectionCard
        title="Exit simulator — aggregate"
        description="What selling into current liquidity would do to the price. An estimate from current reserves, not a prediction."
        action={
          token.liquidityUsd != null ? (
            <DataStateLabel state={data.mode === "fixture" ? "demo" : "live"} retrievedAt={data.fetchedAt} />
          ) : (
            <DataStateLabel state="unavailable" retrievedAt={data.fetchedAt} />
          )
        }
      >
        <ExitImpactBars token={token} />
        <div className="mt-6 border-t border-ink-700 pt-5">
          <label htmlFor="exit-sell-usd" className="text-sm font-semibold text-mist-100">
            Try a sell size (USD)
          </label>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <input
              id="exit-sell-usd"
              type="number"
              inputMode="decimal"
              min="0"
              step="100"
              value={sellUsd}
              onChange={(e) => setSellUsd(e.target.value)}
              className="w-40 rounded-lg border border-ink-600 bg-ink-800 px-3 py-2 font-mono text-sm text-mist-50 outline-none focus:border-accent-500"
              aria-describedby="exit-sell-result"
            />
            <span className="text-xs text-mist-500">
              Single market sell into the reported liquidity.
            </span>
          </div>
          <p id="exit-sell-result" className="mt-3 text-sm leading-relaxed text-mist-300" role="status">
            {interactive ? (
              <>
                Selling {fmtUsd(sellValue)} is estimated to receive ≈{" "}
                <span className="font-mono font-semibold text-mist-50">
                  {fmtUsd(interactive.receivedUsd)}
                </span>{" "}
                — an average price impact of ≈{" "}
                <span className="font-mono font-semibold text-mist-50">
                  {interactive.impactPct.toFixed(1)}%
                </span>
                .
              </>
            ) : token.liquidityUsd == null ? (
              "Liquidity was not reported, so no exit can be estimated."
            ) : (
              "Enter a sell size above zero to see the estimate."
            )}
          </p>
          <p className="mt-2 text-xs leading-relaxed text-mist-500">
            Assumes a single constant-product pool, split 50/50 by value
            (USD-side reserve = liquidity / 2), with no fees, no other pools
            or venues, and reserves fixed while the sale executes. Real
            exits differ: split liquidity and market orders make it worse;
            working the sale slowly or routing across venues makes it
            better.
          </p>
        </div>
      </SectionCard>

      <SectionCard
        title="Exit simulator — pool-aware"
        description="The same sell, routed across the token's real pools in proportion to their reserves, with per-pool fees and coverage."
        action={<DataStateLabel state="unavailable" retrievedAt={data.fetchedAt} />}
      >
        {poolAware.unavailable.length > 0 ? (
          <div className="rounded-xl border border-dashed border-ink-600 bg-ink-850 px-4 py-3">
            <p className="text-xs font-semibold text-mist-300">
              Pool-aware estimate could not run
            </p>
            <ul className="mt-1.5 flex flex-col gap-1">
              {poolAware.unavailable.map((u, i) => (
                <li key={i} className="text-xs leading-relaxed text-mist-500">
                  • {u}
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs leading-relaxed text-mist-500">
              Integration point: the pool-aware detector (
              <span className="font-mono">detectPoolAwareExitImpact</span>)
              already accepts an <span className="font-mono">ExitPool[]</span>{" "}
              and returns per-pool estimates with route coverage, fees and
              a quote timestamp. It runs here as soon as the investigation
              data carries pools.
            </p>
          </div>
        ) : null}
        {poolAware.findings.length > 0 ? (
          <ul className="mt-4 flex flex-col gap-2">
            {poolAware.findings.map((f) => (
              <li key={f.id} className="text-sm leading-relaxed text-mist-300">
                <span className="font-semibold text-mist-50">{f.title}</span> —{" "}
                {f.summary}
              </li>
            ))}
          </ul>
        ) : null}
      </SectionCard>
    </div>
  );
}
