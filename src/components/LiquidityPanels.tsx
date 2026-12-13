"use client";

import { useEffect, useState } from "react";
import type { SnapshotSummary } from "@/lib/snapshots";
import type { JupiterQuote } from "@/lib/jupiter";
import { fmtUsd } from "@/lib/signals/util";
import { Chip } from "@/components/ui";

/**
 * Liquidity snapshot panel (roadmap §4.1): shows recorded
 * observation count, window and confidence, and lets the user
 * record a snapshot now. History is never fabricated — sparse
 * history is labelled low-confidence and migration figures are
 * withheld until enough real captures exist.
 */
export function SnapshotPanel({ mint, isLive }: { mint: string; isLive: boolean }) {
  const [summary, setSummary] = useState<SnapshotSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isLive) return;
    let cancelled = false;
    async function run() {
      try {
        const res = await fetch(
          `/api/snapshots?address=${encodeURIComponent(mint)}`,
        );
        const body: unknown = await res.json();
        if (cancelled) return;
        if (!res.ok) throw new Error(`Snapshot lookup failed (HTTP ${res.status}).`);
        setSummary((body as { summary: SnapshotSummary }).summary);
        setError(null);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Snapshot lookup failed.");
        }
      }
    }
    void run();
    return () => {
      cancelled = true;
    };
  }, [mint, isLive]);

  async function record() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/snapshots", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ address: mint }),
      });
      const body: unknown = await res.json();
      if (!res.ok) {
        const message =
          body &&
          typeof body === "object" &&
          "error" in body &&
          typeof (body as { error?: { message?: unknown } }).error
            ?.message === "string"
            ? (body as { error: { message: string } }).error.message
            : `Snapshot collection failed (HTTP ${res.status}).`;
        throw new Error(message);
      }
      setSummary((body as { summary: SnapshotSummary }).summary);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Snapshot collection failed.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (!isLive) {
    return (
      <p className="text-xs leading-relaxed text-mist-500">
        Snapshot collection runs on live investigations only — demo
        fixture data is never recorded as history.
      </p>
    );
  }

  return (
    <div>
      {summary ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Chip tone={summary.migrationReady ? "ok" : "warn"}>
              {summary.snapshotCount} snapshot(s) recorded
            </Chip>
            <Chip tone="neutral">
              Confidence: {summary.confidence}
            </Chip>
            {summary.firstCapturedAt && summary.lastCapturedAt ? (
              <Chip tone="neutral">
                {new Date(summary.firstCapturedAt).toLocaleString("en-GB")} →{" "}
                {new Date(summary.lastCapturedAt).toLocaleString("en-GB")}
              </Chip>
            ) : null}
          </div>
          <p className="mt-3 text-xs leading-relaxed text-mist-500">
            {summary.note}
          </p>
          {summary.migrationReady && summary.perPool.length > 0 ? (
            <dl className="mt-4 flex flex-col gap-2 text-sm">
              {summary.perPool.map((p) => (
                <div
                  key={p.poolAddress}
                  className="flex flex-wrap items-baseline justify-between gap-2"
                >
                  <dt className="text-mist-500">
                    {p.pair}
                    {p.dexId ? ` · ${p.dexId}` : ""}
                  </dt>
                  <dd className="font-mono text-mist-100">
                    {p.firstReserveUsd !== null ? fmtUsd(p.firstReserveUsd) : "?"} →{" "}
                    {p.lastReserveUsd !== null ? fmtUsd(p.lastReserveUsd) : "?"}
                    {p.changePct !== null
                      ? ` (${p.changePct > 0 ? "+" : ""}${p.changePct.toFixed(1)}%)`
                      : ""}
                    {p.shareFirstPct !== null && p.shareLastPct !== null
                      ? ` · share ${p.shareFirstPct.toFixed(1)}% → ${p.shareLastPct.toFixed(1)}%`
                      : ""}
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}
        </>
      ) : error ? null : (
        <p className="text-sm text-mist-500" role="status">
          Loading recorded snapshots…
        </p>
      )}
      {error ? (
        <p role="alert" className="mt-3 text-sm leading-relaxed text-signal-bad">
          {error}
        </p>
      ) : null}
      <button
        type="button"
        onClick={() => void record()}
        disabled={busy}
        className="mt-4 rounded-lg border border-accent-500/40 bg-accent-950 px-4 py-2.5 text-sm font-semibold text-accent-300 hover:bg-accent-500/20 disabled:opacity-50"
      >
        {busy ? "Recording snapshot…" : "Record liquidity snapshot now"}
      </button>
      <p className="mt-2 text-xs leading-relaxed text-mist-500">
        Recording stores the current per-pool reserves with a timestamp.
        Migration figures appear only after at least 5 captures spanning
        an hour.
      </p>
    </div>
  );
}

/**
 * Jupiter route quote comparison (roadmap §4.4): indicative,
 * time-sensitive quote for selling 1% of supply into SOL, shown
 * beside the model estimate. Never a guaranteed execution price.
 */
export function JupiterQuotePanel({
  mint,
  totalSupplyRaw,
  knownDexIds,
  isLive,
}: {
  mint: string;
  totalSupplyRaw: string | null;
  knownDexIds: string[];
  isLive: boolean;
}) {
  const [quote, setQuote] = useState<JupiterQuote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  let amountRaw: string | null = null;
  try {
    if (totalSupplyRaw) {
      const onePct = BigInt(totalSupplyRaw) / BigInt(100);
      if (onePct > BigInt(0)) amountRaw = onePct.toString();
    }
  } catch {
    amountRaw = null;
  }

  async function fetchQuote() {
    if (!amountRaw) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/quote?address=${encodeURIComponent(mint)}&amountRaw=${amountRaw}&slippageBps=100`,
      );
      const body: unknown = await res.json();
      if (!res.ok) {
        const message =
          body &&
          typeof body === "object" &&
          "error" in body &&
          typeof (body as { error?: { message?: unknown } }).error
            ?.message === "string"
            ? (body as { error: { message: string } }).error.message
            : `Jupiter quote failed (HTTP ${res.status}).`;
        throw new Error(message);
      }
      setQuote(body as JupiterQuote);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Jupiter quote failed.");
    } finally {
      setBusy(false);
    }
  }

  if (!isLive) {
    return (
      <p className="text-xs leading-relaxed text-mist-500">
        Jupiter quotes run on live investigations only.
      </p>
    );
  }
  if (!amountRaw) {
    return (
      <p className="text-xs leading-relaxed text-mist-500">
        Total supply was not reported, so a 1%-of-supply quote size
        cannot be computed.
      </p>
    );
  }

  const routeLabels = new Set(
    (quote?.routePools ?? []).map((p) => p.label.toLowerCase()),
  );
  const excludedDexes = knownDexIds.filter(
    (dex) =>
      ![...routeLabels].some((label) =>
        label.includes(dex.replace(/-/g, " ").split(" ")[0] ?? dex),
      ),
  );

  return (
    <div>
      <button
        type="button"
        onClick={() => void fetchQuote()}
        disabled={busy}
        className="rounded-lg border border-accent-500/40 bg-accent-950 px-4 py-2.5 text-sm font-semibold text-accent-300 hover:bg-accent-500/20 disabled:opacity-50"
      >
        {busy
          ? "Fetching Jupiter quote…"
          : quote
            ? "Refresh Jupiter quote (sell 1% of supply)"
            : "Get Jupiter quote (sell 1% of supply)"}
      </button>
      {error ? (
        <p role="alert" className="mt-3 text-sm leading-relaxed text-signal-bad">
          {error}
        </p>
      ) : null}
      {quote ? (
        <div className="mt-4">
          <div className="flex flex-wrap items-center gap-2">
            <Chip tone="warn">Indicative — time-sensitive</Chip>
            <Chip tone="neutral">
              Quoted {new Date(quote.quotedAt).toLocaleString("en-GB")}
            </Chip>
          </div>
          <dl className="mt-3 flex flex-col gap-2 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <dt className="text-mist-500">Estimated output</dt>
              <dd className="font-mono text-mist-100">
                ≈ {quote.outAmountSol.toFixed(4)} SOL
              </dd>
            </div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <dt className="text-mist-500">Price impact (Jupiter)</dt>
              <dd className="font-mono text-mist-100">
                {quote.priceImpactPct !== null
                  ? `${quote.priceImpactPct.toFixed(2)}%`
                  : "not reported"}
              </dd>
            </div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <dt className="text-mist-500">Route pools</dt>
              <dd className="font-mono text-mist-100">
                {quote.routePools.length > 0
                  ? quote.routePools
                      .map(
                        (p) =>
                          `${p.label}${p.percent !== null ? ` ${p.percent}%` : ""}`,
                      )
                      .join(", ")
                  : "not reported"}
              </dd>
            </div>
            {excludedDexes.length > 0 ? (
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <dt className="text-mist-500">
                  Known venues not in this route
                </dt>
                <dd className="font-mono text-mist-100">
                  {excludedDexes.join(", ")}
                </dd>
              </div>
            ) : null}
          </dl>
          <p className="mt-3 text-xs leading-relaxed text-mist-500">
            A router quote at one moment, with {quote.slippageBps / 100}%
            slippage tolerance. It goes stale in seconds and is not a
            guaranteed execution price. Compare it with the model
            estimate above — a large gap means the model assumptions do
            not match how liquidity is actually routed.
          </p>
        </div>
      ) : null}
    </div>
  );
}
