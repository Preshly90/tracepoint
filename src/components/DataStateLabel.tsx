"use client";

import { useEffect, useState } from "react";
import { Chip } from "./ui";

/**
 * Consistent data-state labels (spec §7): every figure in the
 * workspace carries one of LIVE / STALE / UNAVAILABLE / DEMO, so a
 * reader can tell at a glance whether a number is current, ageing,
 * missing or fictional.
 *
 * STALE is derived from the retrieval timestamp: live data older than
 * 15 minutes is labelled STALE. These labels only render after the
 * client-side fetch, so the data is fresh at first paint; a timer
 * re-checks once a minute and flips the label when the data ages past
 * the threshold. The timer is bound to the retrieval timestamp it
 * checked, so a new investigation never inherits an old STALE.
 */
export type DataState = "live" | "stale" | "unavailable" | "demo";

/** Live data is treated as stale 15 minutes after retrieval. */
export const STALE_AFTER_MS = 15 * 60 * 1000;

const STATE_LABEL: Record<DataState, string> = {
  live: "LIVE",
  stale: "STALE",
  unavailable: "UNAVAILABLE",
  demo: "DEMO",
};

const STATE_TONE: Record<DataState, "ok" | "warn" | "bad"> = {
  live: "ok",
  stale: "warn",
  unavailable: "bad",
  demo: "warn",
};

export function DataStateLabel({
  state,
  retrievedAt,
  source,
}: {
  /** The state to show. Pass "live" for fresh data; staleness is derived from `retrievedAt`. */
  state: DataState;
  /** ISO timestamp the data was retrieved. Shown as a capture time; drives the LIVE → STALE switch. */
  retrievedAt?: string;
  /** Short source name, e.g. "CoinGecko API". */
  source?: string;
}) {
  const [staleFor, setStaleFor] = useState<string | null>(null);
  useEffect(() => {
    if (state !== "live" || !retrievedAt) return;
    const id = window.setInterval(() => {
      if (Date.now() - Date.parse(retrievedAt) > STALE_AFTER_MS) {
        setStaleFor(retrievedAt);
      }
    }, 60_000);
    return () => window.clearInterval(id);
  }, [state, retrievedAt]);

  const effective: DataState =
    state === "live" && staleFor === retrievedAt ? "stale" : state;

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Chip tone={STATE_TONE[effective]}>{STATE_LABEL[effective]}</Chip>
      {retrievedAt ? (
        <span className="text-xs text-mist-500">
          Captured{" "}
          {new Date(retrievedAt).toLocaleString("en-GB", {
            day: "numeric",
            month: "short",
            hour: "2-digit",
            minute: "2-digit",
          })}
          {source ? ` · ${source}` : ""}
        </span>
      ) : source ? (
        <span className="text-xs text-mist-500">{source}</span>
      ) : null}
    </span>
  );
}
