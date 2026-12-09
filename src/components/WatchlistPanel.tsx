/**
 * WatchlistPanel — saved tokens and their snapshots.
 *
 * Props (for the presentation workstream — wire this into a workspace
 * or a watchlist page):
 *
 *   {
 *     // Optional live figures, keyed by mint address. When supplied
 *     // for an address, the panel shows the live figures BESIDE the
 *     // saved snapshot with both capture times labelled — the snapshot
 *     // is never presented as current data. When absent, only the
 *     // snapshot is shown, labelled as a snapshot.
 *     liveQuotes?: Record<string, WatchlistLiveQuote>;
 *   }
 *
 * Storage is localStorage only (src/lib/watchlist.ts). Nothing is sent
 * to a server. Add/remove/refresh-snapshot actions are in the panel;
 * fetching live quotes is the caller's job — this panel never fetches.
 */
"use client";

import { useSyncExternalStore } from "react";
import Link from "next/link";
import {
  addToWatchlist,
  getWatchlistSnapshot,
  markVisited,
  removeFromWatchlist,
  subscribeWatchlist,
  type WatchlistSnapshot,
} from "@/lib/watchlist";
import { Chip, EmptyState, SectionCard } from "@/components/ui";

/** Live figures for one watched token, supplied by the caller. */
export interface WatchlistLiveQuote {
  /** ISO timestamp the live figures were captured. */
  capturedAt: string;
  priceUsd: number | null;
  marketCapUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  top5HoldersSharePct: number | null;
}

function fmtUsd(value: number | null): string {
  if (value === null) return "unavailable";
  return `$${value.toLocaleString("en-GB", { maximumFractionDigits: 2 })}`;
}

function fmtPct(value: number | null): string {
  if (value === null) return "unavailable";
  return `${value.toLocaleString("en-GB", { maximumFractionDigits: 2 })}%`;
}

function fmtTime(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", { timeZone: "UTC" });
}

function Figures({
  label,
  snapshot,
}: {
  label: string;
  snapshot: WatchlistSnapshot | WatchlistLiveQuote;
}) {
  return (
    <div>
      <p className="text-xs font-semibold tracking-wide text-mist-500 uppercase">
        {label} — captured {fmtTime(snapshot.capturedAt)} UTC
      </p>
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-mist-500">Price</dt>
          <dd className="text-mist-100">{fmtUsd(snapshot.priceUsd)}</dd>
        </div>
        <div>
          <dt className="text-mist-500">Market cap</dt>
          <dd className="text-mist-100">{fmtUsd(snapshot.marketCapUsd)}</dd>
        </div>
        <div>
          <dt className="text-mist-500">Liquidity</dt>
          <dd className="text-mist-100">{fmtUsd(snapshot.liquidityUsd)}</dd>
        </div>
        <div>
          <dt className="text-mist-500">24h volume</dt>
          <dd className="text-mist-100">{fmtUsd(snapshot.volume24hUsd)}</dd>
        </div>
        <div>
          <dt className="text-mist-500">Top 5 holders</dt>
          <dd className="text-mist-100">{fmtPct(snapshot.top5HoldersSharePct)}</dd>
        </div>
      </dl>
    </div>
  );
}

export function WatchlistPanel({
  liveQuotes = {},
}: {
  liveQuotes?: Record<string, WatchlistLiveQuote>;
}) {
  // localStorage is an external store: subscribe to it rather than
  // loading in an effect. Server snapshot is [] (no storage on the
  // server); the client snapshot reads the real list on mount.
  const entries = useSyncExternalStore(
    subscribeWatchlist,
    getWatchlistSnapshot,
    () => [],
  );

  return (
    <SectionCard
      title="Watchlist"
      description="Tokens you saved, with the snapshot captured when you saved them. A snapshot is history, not live data — live figures appear beside it only when freshly fetched."
    >
      {entries.length === 0 ? (
        <EmptyState
          title="Nothing watched yet"
          body="Save a token from an investigation and it will list here with the figures as they were when you saved it, so you can revisit it later and compare against fresh data."
        />
      ) : (
        <ul className="flex flex-col gap-5">
          {entries.map((entry) => {
            const live = liveQuotes[entry.address];
            return (
              <li
                key={entry.address}
                className="border-b border-ink-700 pb-5 last:border-b-0 last:pb-0"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-mist-50">
                    {entry.name} ({entry.symbol})
                  </span>
                  <Chip tone="neutral">Saved {fmtTime(entry.addedAt)} UTC</Chip>
                  {entry.lastVisitedAt ? (
                    <Chip tone="info">
                      Last revisited {fmtTime(entry.lastVisitedAt)} UTC
                    </Chip>
                  ) : null}
                </div>
                <p className="mt-1 font-mono text-xs break-all text-mist-500">
                  {entry.address}
                </p>
                <div className="mt-3 flex flex-col gap-4">
                  {entry.snapshot ? (
                    <Figures label="Saved snapshot" snapshot={entry.snapshot} />
                  ) : (
                    <p className="text-sm text-mist-500">
                      Saved without a snapshot — no figures were captured
                      when this token was added.
                    </p>
                  )}
                  {live ? (
                    <Figures label="Live now" snapshot={live} />
                  ) : (
                    <p className="text-xs text-mist-500">
                      Live figures not loaded for this token — the snapshot
                      above is not current data.
                    </p>
                  )}
                </div>
                <div className="mt-3 flex flex-wrap gap-2 print:hidden">
                  <Link
                    href={`/investigate?query=${encodeURIComponent(entry.address)}`}
                    onClick={() => markVisited(entry.address)}
                    className="rounded-lg border border-accent-500/40 bg-accent-950 px-3 py-1.5 text-xs font-semibold text-accent-300 hover:bg-accent-900"
                  >
                    Revisit investigation
                  </Link>
                  <button
                    type="button"
                    onClick={() => removeFromWatchlist(entry.address)}
                    className="rounded-lg border border-ink-600 bg-ink-800 px-3 py-1.5 text-xs font-semibold text-mist-100 hover:bg-ink-700"
                  >
                    Remove
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </SectionCard>
  );
}

/**
 * Add the currently investigated token to the watchlist. Exported so the
 * workspace can wire a "Watch this token" button without reaching into
 * the store directly. Pass the token's current figures as the snapshot
 * (or null to save without one).
 */
export function watchCurrentToken(
  token: { address: string; name: string; symbol: string },
  snapshot: WatchlistSnapshot | null = null,
): void {
  addToWatchlist(token, snapshot);
}
