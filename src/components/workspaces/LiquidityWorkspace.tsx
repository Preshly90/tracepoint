"use client";

import { useState } from "react";
import type { InvestigationData } from "@/lib/data-source";
import type { Memo } from "@/lib/memo";
import {
  toExitPools,
  type RunAllSignalsResult,
} from "@/lib/signals/index";
import {
  detectPoolAwareExitImpact,
  estimateExitImpact,
  poolModelForDex,
} from "@/lib/signals/exit-impact";
import { analyseMigration } from "@/lib/migration";
import { fmtUsd } from "@/lib/signals/util";
import { ExitImpactBars } from "@/components/infographics";
import { Chip, EmptyState, SectionCard } from "@/components/ui";
import { DataStateLabel } from "@/components/DataStateLabel";
import {
  JupiterQuotePanel,
  SnapshotPanel,
} from "@/components/LiquidityPanels";

/**
 * Workspace 02 — Liquidity Intelligence (spec §10): pool
 * distribution, liquidity migration and pool-aware exit simulation.
 *
 * Pool data arrives on the investigation (`data.pools`, from
 * GET /api/chart?include=pools): current per-pool reserve snapshots
 * plus real per-pool daily volume history. There is no historical
 * liquidity series from the provider, so migration analysis is
 * about trading-activity shares, and reserve history exists only
 * where snapshots have been recorded (roadmap §4.1). Panels state
 * which is which and never invent pools or history.
 */
export interface WorkspaceProps {
  data: InvestigationData;
  analysis: { signals: RunAllSignalsResult; memo: Memo };
}

export function LiquidityWorkspace({ data }: WorkspaceProps) {
  const token = data.token;
  const isLive = data.mode === "live";
  const pools = data.pools ?? [];
  const [sellUsd, setSellUsd] = useState("1000");
  const sellValue = Number(sellUsd);
  const sellValid = Number.isFinite(sellValue) && sellValue > 0;

  const poolAware = detectPoolAwareExitImpact(
    {
      token: data.token,
      chart: data.chart,
      onchain: data.onchain,
      series: {
        volume: data.volumeSeries ?? undefined,
        liquidity: data.liquiditySeries ?? undefined,
        pools: data.pools ?? undefined,
        poolsFetchedAt: data.poolsFetchedAt ?? undefined,
      },
    },
    toExitPools(data.pools ?? undefined),
    data.poolsFetchedAt ?? data.fetchedAt,
  );

  const migration = pools.length > 0 ? analyseMigration(pools) : null;
  const totalReserves = pools.reduce(
    (sum, p) => sum + (p.reserveUsd ?? 0),
    0,
  );
  const knownDexIds = [
    ...new Set(
      pools.map((p) => p.dexId).filter((d): d is string => d !== null),
    ),
  ];

  const interactive =
    sellValid && token.liquidityUsd != null
      ? estimateExitImpact(token.liquidityUsd, sellValue)
      : null;

  return (
    <div className="flex flex-col gap-5">
      <SectionCard
        title="Pool distribution"
        description="Where the token's liquidity actually sits, pool by pool — and how much of the reported total each pool holds. Current reserves only; pools the data source does not track are not counted."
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
        {pools.length === 0 ? (
          <EmptyState
            title="Pool-level distribution is unavailable"
            body="No pools were returned for this token, so the distribution across pools cannot be drawn. The total reported liquidity above is a lower-bound view, because pools the data source does not track are not counted."
          />
        ) : (
          <div className="flex flex-col gap-2">
            {pools.map((pool) => {
              const share =
                pool.reserveUsd !== null && totalReserves > 0
                  ? (pool.reserveUsd / totalReserves) * 100
                  : null;
              const model = poolModelForDex(pool.dexId);
              return (
                <div
                  key={pool.poolAddress}
                  className="rounded-xl border border-ink-700 bg-ink-850 px-4 py-3"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="text-sm font-semibold text-mist-50">
                      {pool.name ?? "Pool"}
                      {pool.dexId ? (
                        <span className="font-normal text-mist-500">
                          {" "}
                          · {pool.dexId}
                        </span>
                      ) : null}
                    </p>
                    <p className="font-mono text-sm text-mist-100">
                      {pool.reserveUsd !== null
                        ? fmtUsd(pool.reserveUsd)
                        : "reserves not reported"}
                      {share !== null ? ` · ${share.toFixed(1)}%` : ""}
                    </p>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-mist-500">
                    Model: {model}
                    {model === "concentrated-liquidity"
                      ? " (no precise exit estimate — tick data unavailable)"
                      : ""}
                    {" · "}Fee:{" "}
                    {pool.feePct !== null && pool.feePct !== undefined
                      ? `${pool.feePct}%`
                      : "not reported"}
                    {" · "}24h volume:{" "}
                    {pool.volume24hUsd !== null &&
                    pool.volume24hUsd !== undefined
                      ? fmtUsd(pool.volume24hUsd)
                      : "not reported"}
                  </p>
                  <p className="mt-1 font-mono text-[11px] break-all text-mist-600">
                    {pool.sourceUrl ? (
                      <a
                        href={pool.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="underline decoration-ink-500 underline-offset-2 hover:text-accent-300"
                      >
                        {pool.poolAddress}
                      </a>
                    ) : (
                      pool.poolAddress
                    )}
                  </p>
                </div>
              );
            })}
            <p className="text-xs leading-relaxed text-mist-500">
              Reserves retrieved{" "}
              {new Date(data.poolsFetchedAt ?? data.fetchedAt).toLocaleString(
                "en-GB",
              )}{" "}
              from CoinGecko Onchain. Share is of sampled pool reserves,
              not of all liquidity everywhere.
            </p>
          </div>
        )}
      </SectionCard>

      <SectionCard
        title="Liquidity migration map"
        description="How trading activity shifts between pools over time, plus recorded reserve snapshots. Activity share is not reserve movement — the provider exposes no historical liquidity series."
        action={
          <DataStateLabel
            state={pools.length > 0 ? (isLive ? "live" : "demo") : "unavailable"}
            retrievedAt={data.poolsFetchedAt ?? data.fetchedAt}
          />
        }
      >
        {migration ? (
          <div className="flex flex-col gap-3">
            <p className="text-sm leading-relaxed text-mist-300">
              {migration.migration.basis}
            </p>
            <p className="text-sm leading-relaxed text-mist-300">
              {migration.singlePoolDependence.basis}
            </p>
            <p className="text-sm leading-relaxed text-mist-300">
              {migration.dominantPoolDeterioration.basis}
            </p>
            <p className="text-xs leading-relaxed text-mist-500">
              Coverage: {migration.coverage.poolsWithHistory} of{" "}
              {migration.coverage.poolsTotal} pool(s) with volume history,{" "}
              {migration.coverage.alignedPoints} aligned day(s)
              {migration.coverage.firstT && migration.coverage.lastT
                ? `, ${new Date(migration.coverage.firstT).toISOString().slice(0, 10)} to ${new Date(migration.coverage.lastT).toISOString().slice(0, 10)}`
                : ""}
              . {migration.coverage.liquidityHistoryReason}
            </p>
            {migration.unavailable.length > 0 ? (
              <ul className="flex flex-col gap-1">
                {migration.unavailable.map((u, i) => (
                  <li key={i} className="text-xs leading-relaxed text-mist-500">
                    • {u}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : (
          <EmptyState
            title="No migration history is available"
            body="No pools were returned for this token. Until real per-pool observations exist, this is current pool distribution plus historical volume — not historical liquidity."
          />
        )}
        <div className="mt-5 border-t border-ink-700 pt-5">
          <h3 className="text-sm font-bold text-mist-50">
            Recorded reserve snapshots
          </h3>
          <div className="mt-3">
            <SnapshotPanel mint={token.address} isLive={isLive} />
          </div>
        </div>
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
        description="The same sell, routed across the token's real pools in proportion to their reserves, with per-pool fees and coverage. Concentrated-liquidity pools get no precise estimate."
        action={
          <DataStateLabel
            state={pools.length > 0 ? (isLive ? "live" : "demo") : "unavailable"}
            retrievedAt={data.poolsFetchedAt ?? data.fetchedAt}
          />
        }
      >
        {poolAware.findings.length > 0 ? (
          <ul className="flex flex-col gap-2">
            {poolAware.findings.map((f) => (
              <li key={f.id} className="text-sm leading-relaxed text-mist-300">
                <span className="font-semibold text-mist-50">{f.title}</span> —{" "}
                {f.summary}
              </li>
            ))}
          </ul>
        ) : null}
        {poolAware.unavailable.length > 0 ? (
          <div className="mt-4 rounded-xl border border-dashed border-ink-600 bg-ink-850 px-4 py-3">
            <p className="text-xs font-semibold text-mist-300">
              Pool-aware estimate limitations
            </p>
            <ul className="mt-1.5 flex flex-col gap-1">
              {poolAware.unavailable.map((u, i) => (
                <li key={i} className="text-xs leading-relaxed text-mist-500">
                  • {u}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <p className="mt-3 text-xs leading-relaxed text-mist-500">
          Assumptions: constant-product model per pool, sell split in
          proportion to reserves, reported pool fees applied where
          known, reserves fixed during execution. Coverage is the share
          of sampled reserves in pools the model can estimate.
        </p>
        <div className="mt-5 border-t border-ink-700 pt-5">
          <h3 className="text-sm font-bold text-mist-50">
            Jupiter route quote comparison
          </h3>
          <div className="mt-3">
            <JupiterQuotePanel
              mint={token.address}
              totalSupplyRaw={token.totalSupply}
              knownDexIds={knownDexIds}
              isLive={isLive}
            />
          </div>
        </div>
      </SectionCard>
    </div>
  );
}
