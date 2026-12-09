/**
 * Token comparison (Phase 4, spec §6).
 *
 * Side-by-side comparison of two tokens — liquidity, pool distribution,
 * concentration and market activity — using ALIGNED time windows only.
 *
 * ── Alignment rule ───────────────────────────────────────────────────
 * Every market figure is a snapshot over a window (e.g. the 24h window
 * ending at `windowEnd`). Comparing figures from different windows is
 * comparing different things, so `compareTokens` REFUSES when the two
 * windows do not align: it returns `aligned: false`, the two windows,
 * and no rows — never a table that quietly compares mismatched windows.
 * Windows align when their start and end agree within
 * `WINDOW_TOLERANCE_MS` (60 s, to absorb fetch skew between two
 * lookups made moments apart). Anything further apart is a real
 * misalignment and is shown as such.
 *
 * ── Missing data ─────────────────────────────────────────────────────
 * A missing figure is `null` and means "unavailable", never zero. A row
 * whose side is missing reports leader `"unknown"` and says so; the
 * comparison never invents a value to fill the gap.
 */
import type { PoolInfo } from "./coingecko";

export type { PoolInfo } from "./coingecko";

/** One aligned observation window, as ISO timestamps. */
export interface ComparisonWindow {
  /** Window start, ISO 8601 UTC. */
  start: string;
  /** Window end, ISO 8601 UTC. */
  end: string;
  /** Human label, e.g. "24h ending 2026-12-09T07:00:00Z". */
  label: string;
}

/** Two tokens may be fetched up to this far apart and still align. */
export const WINDOW_TOLERANCE_MS = 60_000;

/** One token, reduced to the figures a comparison needs. */
export interface ComparableToken {
  address: string;
  name: string;
  symbol: string;
  /** Total liquidity across pools, USD. Null when unreported. */
  liquidityUsd: number | null;
  /** Market cap, USD. Null when unreported. */
  marketCapUsd: number | null;
  /** 24h volume, USD. Null when unreported. */
  volume24hUsd: number | null;
  /** Price change over the window, percent. Null when unreported. */
  priceChangePct: number | null;
  /** Combined share of the top 5 holders, percent (0–100). Null when
   *  the holder list was unavailable. */
  top5HoldersSharePct: number | null;
  /** Top pools, highest reserve first (see coingecko PoolInfo). Empty
   *  when pool data was unavailable — never a fabricated list. */
  pools: PoolInfo[];
  /** The window the market figures above were observed over. */
  window: ComparisonWindow;
}

/** Which side leads a row, or "unknown" when it cannot be judged. */
export type ComparisonLeader = "a" | "b" | "tie" | "unknown";

/** One compared metric. */
export interface ComparisonRow {
  /** Stable metric id, e.g. "liquidity". */
  id: string;
  /** Display label. */
  label: string;
  /** Value for token A (null = unavailable). */
  a: number | null;
  /** Value for token B (null = unavailable). */
  b: number | null;
  /** Unit for display, e.g. "USD" | "%" | "x" | "pools". */
  unit: string;
  /** Which side is higher (for "lower is better" metrics the caller
   *  reads `note` — the leader is always the larger value). */
  leader: ComparisonLeader;
  /** Honest note: what the numbers mean, or why a side is missing. */
  note: string;
}

/** Why two windows do not align, for display. */
export interface WindowMisalignment {
  a: ComparisonWindow;
  b: ComparisonWindow;
  /** Start difference in ms (b.start − a.start). */
  startDiffMs: number;
  /** End difference in ms (b.end − a.end). */
  endDiffMs: number;
  detail: string;
}

export type ComparisonResult =
  | {
      aligned: true;
      a: ComparableToken;
      b: ComparableToken;
      window: ComparisonWindow;
      rows: ComparisonRow[];
    }
  | {
      aligned: false;
      a: ComparableToken;
      b: ComparableToken;
      misalignment: WindowMisalignment;
      /** Always empty when misaligned — no rows are compared. */
      rows: [];
    };

function parseWindow(window: ComparisonWindow): { start: number; end: number } | null {
  const start = Date.parse(window.start);
  const end = Date.parse(window.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  return { start, end };
}

/**
 * Check whether two windows align. Returns null when they do, otherwise
 * the misalignment with both windows and the exact differences.
 */
export function alignWindows(
  a: ComparisonWindow,
  b: ComparisonWindow,
): WindowMisalignment | null {
  const pa = parseWindow(a);
  const pb = parseWindow(b);
  if (pa === null || pb === null) {
    return {
      a,
      b,
      startDiffMs: Number.NaN,
      endDiffMs: Number.NaN,
      detail:
        "One of the windows has an invalid start or end timestamp, so the windows cannot be aligned. No comparison was made.",
    };
  }
  const startDiffMs = pb.start - pa.start;
  const endDiffMs = pb.end - pa.end;
  if (
    Math.abs(startDiffMs) <= WINDOW_TOLERANCE_MS &&
    Math.abs(endDiffMs) <= WINDOW_TOLERANCE_MS
  ) {
    return null;
  }
  const fmt = (ms: number): string => {
    const mins = Math.round(Math.abs(ms) / 60_000);
    return mins >= 60
      ? `${(mins / 60).toFixed(1)} hours`
      : `${mins} minute${mins === 1 ? "" : "s"}`;
  };
  return {
    a,
    b,
    startDiffMs,
    endDiffMs,
    detail:
      `The two tokens were observed over different windows — A: ${a.label}, B: ${b.label} ` +
      `(starts differ by ${fmt(startDiffMs)}, ends differ by ${fmt(endDiffMs)}). ` +
      "Comparing figures from different windows would be misleading, so no comparison was made. Re-run both investigations over the same window and compare again.",
  };
}

function leaderFor(a: number | null, b: number | null): ComparisonLeader {
  if (a === null || b === null) return "unknown";
  if (a === b) return "tie";
  return a > b ? "a" : "b";
}

function row(
  id: string,
  label: string,
  a: number | null,
  b: number | null,
  unit: string,
  note: string,
): ComparisonRow {
  return { id, label, a, b, unit, leader: leaderFor(a, b), note };
}

/** Total reserves across a token's pools, USD. Null when no pool
 *  reports a reserve. */
export function totalPoolReserves(pools: PoolInfo[]): number | null {
  const reserves = pools
    .map((p) => p.reserveUsd)
    .filter((r): r is number => r !== null);
  if (reserves.length === 0) return null;
  return reserves.reduce((sum, r) => sum + r, 0);
}

/** Share of total reserves held by the largest pool, percent (0–100).
 *  Null when the pool distribution is unknown. */
export function topPoolSharePct(pools: PoolInfo[]): number | null {
  const total = totalPoolReserves(pools);
  const top = pools
    .map((p) => p.reserveUsd)
    .filter((r): r is number => r !== null)
    .sort((x, y) => y - x)[0];
  if (total === null || top === undefined || total <= 0) return null;
  return (top / total) * 100;
}

/** Compare two tokens. When the windows misalign, returns `aligned:
 *  false` with the misalignment and NO rows. */
export function compareTokens(a: ComparableToken, b: ComparableToken): ComparisonResult {
  const misalignment = alignWindows(a.window, b.window);
  if (misalignment !== null) {
    return { aligned: false, a, b, misalignment, rows: [] };
  }

  const liqRatioA =
    a.liquidityUsd !== null && a.marketCapUsd !== null && a.marketCapUsd > 0
      ? (a.liquidityUsd / a.marketCapUsd) * 100
      : null;
  const liqRatioB =
    b.liquidityUsd !== null && b.marketCapUsd !== null && b.marketCapUsd > 0
      ? (b.liquidityUsd / b.marketCapUsd) * 100
      : null;
  const volRatioA =
    a.volume24hUsd !== null && a.marketCapUsd !== null && a.marketCapUsd > 0
      ? a.volume24hUsd / a.marketCapUsd
      : null;
  const volRatioB =
    b.volume24hUsd !== null && b.marketCapUsd !== null && b.marketCapUsd > 0
      ? b.volume24hUsd / b.marketCapUsd
      : null;

  const rows: ComparisonRow[] = [
    row(
      "liquidity",
      "Liquidity (USD)",
      a.liquidityUsd,
      b.liquidityUsd,
      "USD",
      "Total pool depth a trade executes against. Higher is deeper — but check the liquidity / market cap row too, since a large token can look deep in absolute terms.",
    ),
    row(
      "liquidity-mcap",
      "Liquidity / market cap",
      liqRatioA,
      liqRatioB,
      "%",
      "Liquidity as a share of market cap. Thin relative liquidity means the quoted price is harder to trade at in size.",
    ),
    row(
      "pool-count",
      "Pools tracked",
      a.pools.length > 0 ? a.pools.length : null,
      b.pools.length > 0 ? b.pools.length : null,
      "pools",
      a.pools.length === 0 || b.pools.length === 0
        ? "Pool data was unavailable for one side, so the pool count cannot be compared."
        : "Number of pools reporting reserves. More pools can mean more venues — or fragmented liquidity.",
    ),
    row(
      "top-pool-share",
      "Largest pool share",
      topPoolSharePct(a.pools),
      topPoolSharePct(b.pools),
      "%",
      "Share of total reserves in the single largest pool. A high share means most depth sits in one place — if that pool drains, the market thins fast. Lower is more spread out.",
    ),
    row(
      "concentration",
      "Top 5 holders share",
      a.top5HoldersSharePct,
      b.top5HoldersSharePct,
      "%",
      "Combined share of the top 5 holders. Higher means more concentrated ownership. Lower is more spread out — but who the holders are matters more than the percentage.",
    ),
    row(
      "volume-24h",
      "24h volume (USD)",
      a.volume24hUsd,
      b.volume24hUsd,
      "USD",
      "Traded volume over the aligned window. Higher is more active — check it against liquidity: high volume on thin liquidity moves prices fast.",
    ),
    row(
      "volume-mcap",
      "24h volume / market cap",
      volRatioA,
      volRatioB,
      "x",
      "Turnover over the window. Above 1x means more than the whole market cap turned over in a day, which is unusual.",
    ),
    row(
      "price-change",
      "Price change (window)",
      a.priceChangePct,
      b.priceChangePct,
      "%",
      "Price movement over the aligned window. Direction alone says little — read it with volume and liquidity.",
    ),
  ];

  return { aligned: true, a, b, window: a.window, rows };
}
