/**
 * Historical liquidity snapshot collector (roadmap §4.1).
 *
 * CoinGecko's documented Onchain API exposes only the CURRENT
 * per-pool reserve snapshot — there is no historical liquidity
 * series to fetch. The only honest way to build one is to record
 * observations over time: each collection stores, per pool, the
 * pool address, pair name, DEX, USD reserves, 24h volume, fee,
 * capture timestamp, source and status.
 *
 * Storage: a bounded in-memory store (this deployment has no
 * configured database). Records do not survive a redeploy or a
 * server-instance restart, and the summary says so — history is
 * never fabricated to fill the gap. Until enough real snapshots
 * accumulate, the product description stays "current pool
 * distribution plus historical volume"; migration calculations run
 * only once the minimum observation count and window exist, and
 * sparse history is labelled low-confidence.
 */

import type { PoolInfo } from "./coingecko";

/** Honest storage disclosure shown wherever snapshot history appears. */
export const SNAPSHOT_STORE_NOTE =
  "Snapshots are recorded observations of current pool reserves, stored in memory on this server instance. They do not survive a redeploy, and no history is invented for periods before collection started.";

export interface PoolSnapshotRecord {
  mint: string;
  poolAddress: string;
  /** Pair name as reported by the provider, e.g. "PYTH / SOL". */
  pair: string;
  dexId: string | null;
  /** USD liquidity (total reserves) at capture. Null = not reported. */
  reserveUsd: number | null;
  volume24hUsd: number | null;
  feePct: number | null;
  /** ISO capture timestamp. */
  capturedAt: string;
  source: "coingecko-onchain";
  status: "ok";
}

export type SnapshotConfidence = "none" | "low" | "medium" | "high";

export interface PoolSnapshotSeries {
  poolAddress: string;
  pair: string;
  dexId: string | null;
  points: { t: number; reserveUsd: number }[];
  firstReserveUsd: number | null;
  lastReserveUsd: number | null;
  /** Reserve change first→last, percent. Null when not computable or history too sparse. */
  changePct: number | null;
  /** Share of total sampled reserves at first / last capture, percent. */
  shareFirstPct: number | null;
  shareLastPct: number | null;
}

export interface SnapshotSummary {
  mint: string;
  /** Distinct capture times recorded. */
  snapshotCount: number;
  /** Total pool records stored. */
  recordCount: number;
  poolCount: number;
  firstCapturedAt: string | null;
  lastCapturedAt: string | null;
  /** Observation window length, ms. Null with fewer than 2 captures. */
  observationWindowMs: number | null;
  confidence: SnapshotConfidence;
  /**
   * True only when enough observations exist for migration
   * calculations (minimum captures over a minimum window). Before
   * that, change/share-shift figures stay null.
   */
  migrationReady: boolean;
  perPool: PoolSnapshotSeries[];
  /** Total sampled reserves per capture time, oldest first. */
  totalReserveSeries: { t: number; value: number }[];
  note: string;
}

/** Minimum distinct captures before migration figures are computed. */
export const SNAPSHOT_MIN_CAPTURES = 5;
/** Minimum observation window (ms) before migration figures are computed. */
export const SNAPSHOT_MIN_WINDOW_MS = 60 * 60 * 1000;

const MAX_MINTS = 200;
const MAX_RECORDS_PER_MINT = 2000;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Repeat collections inside this window are deduplicated per pool. */
const DEDUPE_WINDOW_MS = 60 * 1000;

const store = new Map<string, PoolSnapshotRecord[]>();

/** Test hook: drop every stored snapshot. */
export function clearSnapshotStore(): void {
  store.clear();
}

function prune(records: PoolSnapshotRecord[], now: number): PoolSnapshotRecord[] {
  return records.filter((r) => now - Date.parse(r.capturedAt) <= MAX_AGE_MS);
}

/**
 * Record one collection for a mint from the provider's current pool
 * list. Returns how many pool records were stored (0 when every pool
 * was deduplicated against a capture inside the dedupe window).
 */
export function recordPoolSnapshots(
  mint: string,
  pools: PoolInfo[],
  capturedAt: string = new Date().toISOString(),
): number {
  const now = Date.parse(capturedAt);
  const existing = prune(store.get(mint) ?? [], now);
  const lastByPool = new Map<string, number>();
  for (const r of existing) {
    const t = Date.parse(r.capturedAt);
    if (t > (lastByPool.get(r.poolAddress) ?? 0)) {
      lastByPool.set(r.poolAddress, t);
    }
  }
  let added = 0;
  for (const pool of pools) {
    const last = lastByPool.get(pool.address);
    if (last !== undefined && now - last < DEDUPE_WINDOW_MS) continue;
    existing.push({
      mint,
      poolAddress: pool.address,
      pair: pool.name,
      dexId: pool.dexId,
      reserveUsd: pool.reserveUsd,
      volume24hUsd: pool.volume24hUsd,
      feePct: pool.feePct,
      capturedAt,
      source: "coingecko-onchain",
      status: "ok",
    });
    added++;
  }
  existing.sort((a, b) => Date.parse(a.capturedAt) - Date.parse(b.capturedAt));
  const bounded =
    existing.length > MAX_RECORDS_PER_MINT
      ? existing.slice(existing.length - MAX_RECORDS_PER_MINT)
      : existing;
  if (!store.has(mint) && store.size >= MAX_MINTS) {
    const oldest = store.keys().next().value;
    if (oldest !== undefined) store.delete(oldest);
  }
  store.set(mint, bounded);
  return added;
}

/** Stored records for a mint, oldest first (expired records pruned). */
export function getPoolSnapshots(mint: string): PoolSnapshotRecord[] {
  const records = prune(store.get(mint) ?? [], Date.now());
  if (records.length === 0) store.delete(mint);
  else store.set(mint, records);
  return [...records];
}

function confidenceFor(
  snapshotCount: number,
  windowMs: number | null,
): SnapshotConfidence {
  if (snapshotCount === 0) return "none";
  if (snapshotCount < SNAPSHOT_MIN_CAPTURES || windowMs === null || windowMs < SNAPSHOT_MIN_WINDOW_MS) {
    return "low";
  }
  if (snapshotCount < 20 || windowMs < 24 * 60 * 60 * 1000) return "medium";
  return "high";
}

/**
 * Summarise stored snapshots for a mint. Change and share-shift
 * figures are computed only when `migrationReady`; sparse history
 * returns the raw series with a low-confidence label and null
 * migration figures.
 */
export function summariseSnapshots(mint: string): SnapshotSummary {
  const records = getPoolSnapshots(mint);
  const captureTimes = [...new Set(records.map((r) => r.capturedAt))].sort();
  const snapshotCount = captureTimes.length;
  const firstCapturedAt = captureTimes[0] ?? null;
  const lastCapturedAt = captureTimes[captureTimes.length - 1] ?? null;
  const observationWindowMs =
    firstCapturedAt && lastCapturedAt && snapshotCount > 1
      ? Date.parse(lastCapturedAt) - Date.parse(firstCapturedAt)
      : null;
  const confidence = confidenceFor(snapshotCount, observationWindowMs);
  const migrationReady =
    snapshotCount >= SNAPSHOT_MIN_CAPTURES &&
    observationWindowMs !== null &&
    observationWindowMs >= SNAPSHOT_MIN_WINDOW_MS;

  // Total sampled reserves per capture time.
  const totalsByTime = new Map<string, number>();
  for (const r of records) {
    if (r.reserveUsd === null) continue;
    totalsByTime.set(
      r.capturedAt,
      (totalsByTime.get(r.capturedAt) ?? 0) + r.reserveUsd,
    );
  }
  const totalReserveSeries = [...totalsByTime.entries()]
    .map(([iso, value]) => ({ t: Date.parse(iso), value }))
    .sort((a, b) => a.t - b.t);

  const byPool = new Map<string, PoolSnapshotRecord[]>();
  for (const r of records) {
    const list = byPool.get(r.poolAddress) ?? [];
    list.push(r);
    byPool.set(r.poolAddress, list);
  }
  const perPool: PoolSnapshotSeries[] = [...byPool.entries()].map(
    ([poolAddress, list]) => {
      const points = list
        .filter((r) => r.reserveUsd !== null)
        .map((r) => ({ t: Date.parse(r.capturedAt), reserveUsd: r.reserveUsd as number }))
        .sort((a, b) => a.t - b.t);
      const first = points[0] ?? null;
      const last = points[points.length - 1] ?? null;
      const totalAt = (iso: string | undefined) =>
        iso ? (totalsByTime.get(iso) ?? null) : null;
      const firstTotal = totalAt(list[0]?.capturedAt);
      const lastTotal = totalAt(list[list.length - 1]?.capturedAt);
      const share = (value: number | null, total: number | null) =>
        migrationReady && value !== null && total !== null && total > 0
          ? (value / total) * 100
          : null;
      return {
        poolAddress,
        pair: list[list.length - 1]?.pair ?? poolAddress,
        dexId: list[list.length - 1]?.dexId ?? null,
        points,
        firstReserveUsd: first?.reserveUsd ?? null,
        lastReserveUsd: last?.reserveUsd ?? null,
        changePct:
          migrationReady && first && last && first.reserveUsd > 0
            ? ((last.reserveUsd - first.reserveUsd) / first.reserveUsd) * 100
            : null,
        shareFirstPct: share(first?.reserveUsd ?? null, firstTotal),
        shareLastPct: share(last?.reserveUsd ?? null, lastTotal),
      };
    },
  );
  perPool.sort(
    (a, b) => (b.lastReserveUsd ?? -1) - (a.lastReserveUsd ?? -1),
  );

  const note =
    snapshotCount === 0
      ? `No liquidity snapshots have been recorded for this token yet. Until real observations accumulate, this is current pool distribution plus historical volume — not historical liquidity. ${SNAPSHOT_STORE_NOTE}`
      : !migrationReady
        ? `Sparse history: ${snapshotCount} capture(s) recorded. Migration figures need at least ${SNAPSHOT_MIN_CAPTURES} captures spanning an hour, so change and share-shift figures are withheld and confidence is low. ${SNAPSHOT_STORE_NOTE}`
        : `${snapshotCount} captures over the observation window. Confidence: ${confidence}. ${SNAPSHOT_STORE_NOTE}`;

  return {
    mint,
    snapshotCount,
    recordCount: records.length,
    poolCount: byPool.size,
    firstCapturedAt,
    lastCapturedAt,
    observationWindowMs,
    confidence,
    migrationReady,
    perPool,
    totalReserveSeries,
    note,
  };
}
