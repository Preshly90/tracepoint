/**
 * Memo history — past memos stored in the browser's localStorage.
 * Client-side only; no server storage. Safe to import from server
 * components: every function no-ops (or returns empty) when localStorage
 * is unavailable, and falls back to an in-memory store so the logic
 * stays testable in Node.
 *
 * This file also holds the pure time-series helpers for pool-level
 * historical observations (Phase 2): validating, aligning and
 * aggregating per-pool series. They are pure — no I/O, no dates beyond
 * the timestamps carried in the points — so they are safe to import
 * from server modules (e.g. the CoinGecko client) and from tests.
 */
import type { Memo } from "./memo";
import type { SeriesPoint } from "./signals/types";

export const HISTORY_KEY = "tracepoint:memos:v1";
export const MAX_MEMOS = 50;

export type StoredMemo = Memo;

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function memoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

let fallback = memoryStorage();

function getStorage(): StorageLike {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Storage blocked (private mode, etc.) — fall through to memory.
  }
  return fallback;
}

/** Test hook: swap the backing store (used by unit tests). */
export function __setHistoryStorage(storage: StorageLike | null): void {
  fallback = storage ?? memoryStorage();
  emitMemosChanged();
}

/**
 * External-store bindings for React's useSyncExternalStore: the history
 * page subscribes instead of loading in an effect. The snapshot is
 * cached and invalidated on every mutation, so getSnapshot returns a
 * stable reference while nothing changed.
 */
let snapshotCache: StoredMemo[] | null = null;
const memoListeners = new Set<() => void>();

export function subscribeMemos(listener: () => void): () => void {
  memoListeners.add(listener);
  return () => {
    memoListeners.delete(listener);
  };
}

export function getMemosSnapshot(): StoredMemo[] {
  if (snapshotCache === null) snapshotCache = listMemos();
  return snapshotCache;
}

function emitMemosChanged(): void {
  snapshotCache = null;
  for (const listener of memoListeners) listener();
}

export function listMemos(): StoredMemo[] {
  try {
    const raw = getStorage().getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const memos = parsed.filter(
      (m): m is StoredMemo =>
        typeof m === "object" && m !== null && typeof (m as StoredMemo).id === "string",
    );
    return memos.sort((a, b) => (a.generatedAt < b.generatedAt ? 1 : -1));
  } catch {
    return [];
  }
}

export function saveMemo(memo: StoredMemo): StoredMemo[] {
  const memos = listMemos().filter((m) => m.id !== memo.id);
  memos.unshift(memo);
  const trimmed = memos.slice(0, MAX_MEMOS);
  try {
    getStorage().setItem(HISTORY_KEY, JSON.stringify(trimmed));
  } catch {
    // Quota or blocked storage — the memo is still returned; it just
    // will not persist. The UI says so rather than failing silently.
  }
  emitMemosChanged();
  return trimmed;
}

export function loadMemo(id: string): StoredMemo | null {
  return listMemos().find((m) => m.id === id) ?? null;
}

export function deleteMemo(id: string): StoredMemo[] {
  const memos = listMemos().filter((m) => m.id !== id);
  try {
    getStorage().setItem(HISTORY_KEY, JSON.stringify(memos));
  } catch {
    // ignore — see saveMemo
  }
  emitMemosChanged();
  return memos;
}

export function clearMemos(): void {
  try {
    getStorage().removeItem(HISTORY_KEY);
  } catch {
    // ignore
  }
  emitMemosChanged();
}

// ---------------------------------------------------------------------------
// Pool-level historical series: validation, alignment, aggregation.
// ---------------------------------------------------------------------------

/**
 * Why a historical check could not run on a series.
 * - `missing`: no series was supplied at all (or it was empty).
 * - `invalid`: points exist but none are usable after cleaning
 *   (negative, non-finite or all-zero values, bad timestamps).
 * - `sparse`: too few usable points, or more than half of the expected
 *   intervals are missing (gaps).
 * - `stale`: the latest point is older than `maxAgeMs`.
 * - `ok`: usable. `droppedCount` / `gapCount` may still be non-zero —
 *   the caller decides whether to surface that in the UI.
 */
export type SeriesStatus = "ok" | "missing" | "sparse" | "stale" | "invalid";

export interface SeriesValidation {
  status: SeriesStatus;
  /** Cleaned points: valid, de-duplicated, ascending by timestamp. */
  points: SeriesPoint[];
  rawCount: number;
  /** Points dropped as unusable (negative / non-finite value, bad time). */
  droppedCount: number;
  /** Points collapsed because another point shares the timestamp. */
  duplicateCount: number;
  /** Kept points whose value is exactly zero. */
  zeroCount: number;
  /** Expected intervals with no point (0 when no interval was given). */
  gapCount: number;
  /** Expected point count across the covered window (null without interval). */
  expectedCount: number | null;
  firstT: number | null;
  lastT: number | null;
  /** Milliseconds from the latest point to `now` (null when empty). */
  ageMs: number | null;
  /** Human-readable reason when status is not `ok`; null otherwise. */
  reason: string | null;
}

export interface ValidateSeriesOptions {
  /** Minimum usable points for the check to run. */
  minPoints: number;
  /** Expected spacing between points (e.g. one day). Gaps are counted only when set. */
  expectedIntervalMs?: number;
  /** Latest point older than this is stale. */
  maxAgeMs?: number;
  /** Reference time; defaults to Date.now(). */
  now?: number;
  /** Series name used in reasons, e.g. "liquidity" or "volume". */
  seriesLabel: string;
  /** Check name used in reasons, e.g. "liquidity-trend". */
  checkLabel: string;
}

const DAY_MS = 86_400_000;

/** Human-readable age, e.g. "5 days", "26 hours", "40 minutes". */
export function fmtAge(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "an unknown time";
  if (ms < 60_000) return "under a minute";
  if (ms < 3_600_000) {
    const m = Math.round(ms / 60_000);
    return `${m} minute${m === 1 ? "" : "s"}`;
  }
  if (ms < DAY_MS) {
    const h = Math.round(ms / 3_600_000);
    return `${h} hour${h === 1 ? "" : "s"}`;
  }
  const d = Math.round(ms / DAY_MS);
  return `${d} day${d === 1 ? "" : "s"}`;
}

/**
 * Validate one series before any detector runs on it. Never invents
 * points: invalid points are dropped and counted, gaps are reported,
 * never silently interpolated. Negative values are impossible for
 * liquidity and volume, so they are dropped, not clamped. Zero values
 * are kept (a day can genuinely have no volume, a pool can be empty)
 * but counted; a series that is all zeros has no usable observations.
 */
export function validateSeries(
  raw: readonly SeriesPoint[] | null | undefined,
  opts: ValidateSeriesOptions,
): SeriesValidation {
  const now = opts.now ?? Date.now();
  const base: Omit<SeriesValidation, "status" | "reason"> = {
    points: [],
    rawCount: raw?.length ?? 0,
    droppedCount: 0,
    duplicateCount: 0,
    zeroCount: 0,
    gapCount: 0,
    expectedCount: null,
    firstT: null,
    lastT: null,
    ageMs: null,
  };

  if (!raw || raw.length === 0) {
    return {
      ...base,
      status: "missing",
      reason: `No ${opts.seriesLabel} history was available, so the ${opts.checkLabel} check could not run.`,
    };
  }

  // Clean: drop bad timestamps and negative / non-finite values.
  const byTime = new Map<number, number>();
  let dropped = 0;
  for (const p of raw) {
    const t = typeof p?.t === "number" ? p.t : NaN;
    const v = typeof p?.value === "number" ? p.value : NaN;
    if (!Number.isFinite(t) || t <= 0 || !Number.isFinite(v) || v < 0) {
      dropped++;
      continue;
    }
    byTime.set(t, v); // later point wins on a duplicate timestamp
  }
  const duplicateCount = raw.length - dropped - byTime.size;
  const points: SeriesPoint[] = [...byTime.entries()]
    .map(([t, value]) => ({ t, value }))
    .sort((a, b) => a.t - b.t);
  const zeroCount = points.filter((p) => p.value === 0).length;

  const result: SeriesValidation = {
    ...base,
    points,
    droppedCount: dropped,
    duplicateCount,
    zeroCount,
    firstT: points.length > 0 ? points[0].t : null,
    lastT: points.length > 0 ? points[points.length - 1].t : null,
    ageMs: points.length > 0 ? now - points[points.length - 1].t : null,
    status: "ok",
    reason: null,
  };

  if (points.length === 0) {
    result.status = "invalid";
    result.reason =
      `The ${opts.seriesLabel} series had no usable points` +
      (dropped > 0 ? ` (${dropped} point${dropped === 1 ? "" : "s"} dropped as negative, malformed or mis-timestamped)` : "") +
      `, so the ${opts.checkLabel} check could not run.`;
    return result;
  }

  if (points.every((p) => p.value === 0)) {
    result.status = "invalid";
    result.reason = `The ${opts.seriesLabel} series is all zeros, so the ${opts.checkLabel} check could not run — there are no usable observations.`;
    return result;
  }

  // Gap accounting against the expected interval.
  if (opts.expectedIntervalMs && points.length >= 2) {
    const span = result.lastT! - result.firstT!;
    const expected = Math.round(span / opts.expectedIntervalMs) + 1;
    result.expectedCount = expected;
    result.gapCount = Math.max(0, expected - points.length);
  }

  if (points.length < opts.minPoints) {
    result.status = "sparse";
    result.reason =
      `The ${opts.seriesLabel} series had only ${points.length} usable point${points.length === 1 ? "" : "s"} ` +
      `(at least ${opts.minPoints} are needed)` +
      (dropped > 0 ? `; ${dropped} point${dropped === 1 ? "" : "s"} were dropped as negative, malformed or mis-timestamped` : "") +
      `, so the ${opts.checkLabel} check could not run.`;
    return result;
  }

  if (
    result.expectedCount !== null &&
    result.gapCount > 0 &&
    result.gapCount / result.expectedCount > 0.5
  ) {
    result.status = "sparse";
    result.reason =
      `The ${opts.seriesLabel} series covers only ${points.length} of ${result.expectedCount} expected points ` +
      `(${result.gapCount} gaps in the timeline), so the ${opts.checkLabel} check could not run — the coverage is too thin to support a finding.`;
    return result;
  }

  if (opts.maxAgeMs !== undefined && result.ageMs !== null && result.ageMs > opts.maxAgeMs) {
    result.status = "stale";
    result.reason =
      `The ${opts.seriesLabel} series is stale (latest point is ${fmtAge(result.ageMs)} old), ` +
      `so the ${opts.checkLabel} check could not run on out-of-date data.`;
    return result;
  }

  return result;
}

export interface AlignedSeries {
  /** Timestamps present in every input series, ascending. */
  timestamps: number[];
  /** One cleaned series per input, restricted to the common timestamps. */
  series: SeriesPoint[][];
  /** Timestamps present in some but not all inputs (dropped, not interpolated). */
  droppedTimestamps: number[];
}

/**
 * Align several series on their common timestamps. Timestamps missing
 * from any series are dropped and reported — never interpolated — so an
 * aggregate built from the result only ever sums points that were
 * actually observed in every pool.
 */
export function alignSeries(
  inputs: readonly (readonly SeriesPoint[])[],
): AlignedSeries {
  const cleaned = inputs.map((raw) => {
    const byTime = new Map<number, number>();
    for (const p of raw ?? []) {
      if (
        typeof p?.t === "number" &&
        Number.isFinite(p.t) &&
        p.t > 0 &&
        typeof p?.value === "number" &&
        Number.isFinite(p.value) &&
        p.value >= 0
      ) {
        byTime.set(p.t, p.value);
      }
    }
    return byTime;
  });

  const allTimestamps = new Set<number>();
  for (const m of cleaned) for (const t of m.keys()) allTimestamps.add(t);

  const timestamps = [...allTimestamps]
    .filter((t) => cleaned.every((m) => m.has(t)))
    .sort((a, b) => a - b);
  const droppedTimestamps = [...allTimestamps]
    .filter((t) => !timestamps.includes(t))
    .sort((a, b) => a - b);

  return {
    timestamps,
    series: cleaned.map((m) =>
      timestamps.map((t) => ({ t, value: m.get(t) as number })),
    ),
    droppedTimestamps,
  };
}

export interface PoolVolumeInput {
  poolAddress: string;
  points: readonly SeriesPoint[];
}

export interface AggregatedVolume {
  /** Summed volume per common timestamp, ascending. */
  points: SeriesPoint[];
  poolsIncluded: number;
  poolsTotal: number;
  commonTimestamps: number;
  droppedTimestamps: number;
}

/**
 * Sum per-pool volume series into one token-level series, aligned on
 * timestamps observed in every contributing pool. Pools with no usable
 * points are excluded and counted, never treated as zero volume.
 */
export function aggregatePoolVolumeSeries(
  perPool: readonly PoolVolumeInput[],
): AggregatedVolume {
  const withPoints = perPool.filter((p) => (p.points?.length ?? 0) > 0);
  if (withPoints.length === 0) {
    return {
      points: [],
      poolsIncluded: 0,
      poolsTotal: perPool.length,
      commonTimestamps: 0,
      droppedTimestamps: 0,
    };
  }
  const aligned = alignSeries(withPoints.map((p) => p.points));
  return {
    points: aligned.timestamps.map((t, i) => ({
      t,
      value: aligned.series.reduce((sum, s) => sum + s[i].value, 0),
    })),
    poolsIncluded: withPoints.length,
    poolsTotal: perPool.length,
    commonTimestamps: aligned.timestamps.length,
    droppedTimestamps: aligned.droppedTimestamps.length,
  };
}

