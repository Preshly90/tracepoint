/**
 * Liquidity Migration Intelligence (spec §5.1) — pure analysis over
 * real per-pool observations.
 *
 * Inputs: per-pool snapshots (current reserves) + real per-pool daily
 * volume history (OHLCV-derived). There is NO historical liquidity
 * series: CoinGecko's documented Onchain API exposes only the current
 * reserve snapshot per pool, so this module tracks ACTIVITY shifts
 * (volume shares) between pools, never observed reserve movements.
 * A claim that "liquidity migrated" is never made from these inputs;
 * the strongest honest claim is "trading activity shifted between
 * pools", and even that requires a fall in one pool's share matched
 * by a rise in another's over the same aligned window, with total
 * volume largely retained (activity moved, not vanished).
 *
 * Honesty rules, enforced by construction:
 * - Shares are computed only on timestamps every pool-with-history
 *   reported (aligned window). Timestamps a pool missed are listed
 *   as gaps, never zero-filled.
 * - A single pool's fall never implies migration on its own.
 * - Current reserves are a snapshot at fetch time, never a trend.
 * - "Flows" between pools are inferred from share changes, labelled
 *   as such — they are not observed transfers.
 */
import type { PoolSnapshot, SeriesPoint } from "./signals/types";
import { pctChange } from "./signals/util";

/** Why no liquidity history exists for any token (API limitation). */
export const LIQUIDITY_HISTORY_UNAVAILABLE_REASON =
  "CoinGecko's documented Onchain API reports current per-pool reserves but no historical liquidity series, so liquidity history is unavailable. Migration analysis therefore runs on per-pool volume history (real) plus current reserve snapshots only; it tracks activity shifts between pools, not observed liquidity movements.";

/** Dominant share at the latest point that counts as single-pool dependence. */
export const DEPENDENCE_SHARE_PCT = 70;
/** Rise in the dominant pool's share (percentage points) that counts as increasing dependence. */
export const DEPENDENCE_RISE_POINTS = 10;
/** Fall in a previously dominant pool's share (percentage points) that counts as deterioration. */
export const DETERIORATION_SHARE_DROP_POINTS = 15;
/** Fall in a dominant pool's volume that counts as deterioration (when the market did not fall with it). */
export const DETERIORATION_VOLUME_DROP_PCT = 50;
/** Minimum aligned days needed to claim an activity shift. */
export const MIGRATION_MIN_POINTS = 5;
/** Minimum share move (percentage points) each side of a shift must show. */
export const MIGRATION_SHARE_MOVE_POINTS = 15;
/** Minimum share of window-start total volume retained at window end for a shift (activity moved, not vanished). */
export const MIGRATION_MIN_RETAINED_VOLUME_PCT = 50;
/** Share move (percentage points) that counts as a trend for one pool. */
const TREND_SHARE_POINTS = 5;

export interface PoolFlowSummary {
  poolAddress: string;
  dexId: string | null;
  name?: string;
  /** Current total reserves, USD (snapshot). Null = not reported. */
  reserveUsd: number | null;
  /** 24h volume, USD. Null = not reported. */
  volume24hUsd: number | null;
  /** Volume at the first aligned day. Null when no aligned window exists. */
  firstVolumeUsd: number | null;
  /** Volume at the last aligned day. Null when no aligned window exists. */
  lastVolumeUsd: number | null;
  /** Volume change first → last aligned day, percent. Null when uncomputable. */
  volumeChangePct: number | null;
  /** Share of total volume at the first aligned day, percent. */
  firstSharePct: number | null;
  /** Share of total volume at the last aligned day, percent. */
  latestSharePct: number | null;
  /** Latest share minus first share, percentage points. */
  shareChangePoints: number | null;
  /** Mean share across the aligned window, percent. */
  avgSharePct: number | null;
  /** Highest share across the aligned window, percent. */
  maxSharePct: number | null;
  /** Number of daily volume points this pool reported. */
  historyPoints: number;
  /** Activity trend by share change; insufficient-data when no aligned window exists. */
  trend: "rising" | "falling" | "flat" | "insufficient-data";
}

export interface MigrationTimelinePoint {
  t: number;
  totalVolumeUsd: number;
  pools: Array<{
    poolAddress: string;
    volumeUsd: number;
    sharePct: number;
    reserveUsd: number | null;
  }>;
  dominantPool: string | null;
  dominantSharePct: number | null;
  /** Pools with history that had no reading at this timestamp (always empty on aligned points; kept for forward-compat). */
  missingPools: string[];
}

/** Share that appears to have moved from one pool to another, inferred from share changes — not an observed transfer. */
export interface PoolFlow {
  fromPool: string;
  toPool: string;
  sharePointsMoved: number;
  basis: string;
}

/** One missing daily reading for one pool, inside the overall window. */
export interface MigrationGap {
  poolAddress: string;
  t: number;
  reason: string;
}

export interface SinglePoolDependence {
  dependent: boolean;
  increasing: boolean;
  poolAddress: string | null;
  sharePct: number | null;
  shareChangePoints: number | null;
  basis: string;
}

export interface DominantPoolDeterioration {
  deteriorated: boolean;
  poolAddress: string | null;
  startSharePct: number | null;
  latestSharePct: number | null;
  shareChangePoints: number | null;
  volumeChangePct: number | null;
  basis: string;
}

/**
 * The activity-shift claim. `claimed` is true only when one pool's
 * share fell materially while another's rose by a similar amount over
 * the same aligned window and total volume was largely retained.
 * Even then the claim is about trading ACTIVITY, never about reserves
 * moving — no liquidity history exists to observe that.
 */
export interface MigrationClaim {
  claimed: boolean;
  fromPool: string | null;
  toPool: string | null;
  sharePointsMoved: number | null;
  /** Why the claim was (or was not) made. */
  basis: string;
}

export interface MigrationCoverage {
  firstT: number | null;
  lastT: number | null;
  /** Aligned days (every pool-with-history reported). */
  alignedPoints: number;
  poolsWithHistory: number;
  poolsTotal: number;
  /** Always false: no liquidity history exists (see the reason). */
  liquidityHistoryAvailable: false;
  liquidityHistoryReason: string;
  gaps: MigrationGap[];
}

export interface MigrationAssessment {
  pools: PoolFlowSummary[];
  timeline: MigrationTimelinePoint[];
  flows: PoolFlow[];
  singlePoolDependence: SinglePoolDependence;
  dominantPoolDeterioration: DominantPoolDeterioration;
  migration: MigrationClaim;
  coverage: MigrationCoverage;
  /** Reasons the analysis could not run (fully or in part). */
  unavailable: string[];
}

function cleanSeries(points: SeriesPoint[] | undefined): SeriesPoint[] {
  if (!points) return [];
  const byT = new Map<number, number>();
  for (const p of points) {
    if (
      typeof p.t === "number" &&
      Number.isFinite(p.t) &&
      typeof p.value === "number" &&
      Number.isFinite(p.value) &&
      p.value >= 0
    ) {
      // Later duplicates win; the series are daily, so this is a no-op in practice.
      byT.set(p.t, p.value);
    }
  }
  return [...byT.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([t, value]) => ({ t, value }));
}

function fmtDate(t: number): string {
  return new Date(t).toISOString().slice(0, 10);
}

/**
 * Analyse per-pool volume history + current reserve snapshots.
 * Pure: same pools always produce the same assessment.
 */
export function analyseMigration(pools: PoolSnapshot[]): MigrationAssessment {
  const unavailable: string[] = [];
  const emptyCoverage: MigrationCoverage = {
    firstT: null,
    lastT: null,
    alignedPoints: 0,
    poolsWithHistory: 0,
    poolsTotal: pools.length,
    liquidityHistoryAvailable: false,
    liquidityHistoryReason: LIQUIDITY_HISTORY_UNAVAILABLE_REASON,
    gaps: [],
  };
  const noClaim = (basis: string): MigrationClaim => ({
    claimed: false,
    fromPool: null,
    toPool: null,
    sharePointsMoved: null,
    basis,
  });
  const emptyDependence = (basis: string): SinglePoolDependence => ({
    dependent: false,
    increasing: false,
    poolAddress: null,
    sharePct: null,
    shareChangePoints: null,
    basis,
  });
  const emptyDeterioration = (basis: string): DominantPoolDeterioration => ({
    deteriorated: false,
    poolAddress: null,
    startSharePct: null,
    latestSharePct: null,
    shareChangePoints: null,
    volumeChangePct: null,
    basis,
  });

  if (pools.length === 0) {
    unavailable.push("No pool data was available, so migration analysis could not run.");
    return {
      pools: [],
      timeline: [],
      flows: [],
      singlePoolDependence: emptyDependence("No pools were reported."),
      dominantPoolDeterioration: emptyDeterioration("No pools were reported."),
      migration: noClaim("No pools were reported, so no activity shift could be assessed."),
      coverage: emptyCoverage,
      unavailable,
    };
  }

  const cleaned = pools.map((p) => ({ pool: p, points: cleanSeries(p.volumeSeries) }));
  const withHistory = cleaned.filter((c) => c.points.length > 0);
  const coverage: MigrationCoverage = {
    ...emptyCoverage,
    poolsWithHistory: withHistory.length,
  };

  if (withHistory.length === 0) {
    unavailable.push(
      "No pool reported a volume history, so activity shifts could not be tracked; only current reserve snapshots are available.",
    );
    return {
      pools: pools.map((p) => ({
        poolAddress: p.poolAddress,
        dexId: p.dexId,
        ...(p.name !== undefined ? { name: p.name } : {}),
        reserveUsd: p.reserveUsd,
        volume24hUsd: p.volume24hUsd ?? null,
        firstVolumeUsd: null,
        lastVolumeUsd: null,
        volumeChangePct: null,
        firstSharePct: null,
        latestSharePct: null,
        shareChangePoints: null,
        avgSharePct: null,
        maxSharePct: null,
        historyPoints: 0,
        trend: "insufficient-data" as const,
      })),
      timeline: [],
      flows: [],
      singlePoolDependence: emptyDependence(
        "No pool reported a volume history, so pool dominance could not be measured over time.",
      ),
      dominantPoolDeterioration: emptyDeterioration(
        "No pool reported a volume history, so no previously dominant pool could be tracked.",
      ),
      migration: noClaim(
        "No pool reported a volume history, so no activity shift could be assessed.",
      ),
      coverage,
      unavailable,
    };
  }

  // Overall window + gaps: every timestamp in the union, per pool.
  const unionT = new Set<number>();
  for (const { points } of withHistory) {
    for (const p of points) unionT.add(p.t);
  }
  const unionSorted = [...unionT].sort((a, b) => a - b);
  const gaps: MigrationGap[] = [];
  for (const { pool, points } of withHistory) {
    const have = new Set(points.map((p) => p.t));
    for (const t of unionSorted) {
      if (!have.has(t)) {
        gaps.push({
          poolAddress: pool.poolAddress,
          t,
          reason: `No volume reading was reported for this pool on ${fmtDate(t)} — the day was excluded from the aligned window, not treated as zero volume.`,
        });
      }
    }
  }

  // Aligned timestamps: reported by every pool with history.
  const alignedT = unionSorted.filter((t) =>
    withHistory.every(({ points }) => points.some((p) => p.t === t)),
  );
  coverage.firstT = alignedT.length > 0 ? alignedT[0] : null;
  coverage.lastT = alignedT.length > 0 ? alignedT[alignedT.length - 1] : null;
  coverage.alignedPoints = alignedT.length;
  coverage.gaps = gaps;

  const valueAt = (points: SeriesPoint[], t: number): number | null => {
    const found = points.find((p) => p.t === t);
    return found ? found.value : null;
  };

  // Timeline: dominance per aligned day.
  const timeline: MigrationTimelinePoint[] = alignedT.map((t) => {
    const rows = withHistory.map(({ pool, points }) => ({
      poolAddress: pool.poolAddress,
      volumeUsd: valueAt(points, t) ?? 0,
      reserveUsd: pool.reserveUsd,
    }));
    const total = rows.reduce((sum, r) => sum + r.volumeUsd, 0);
    const withShares = rows.map((r) => ({
      ...r,
      sharePct: total > 0 ? (r.volumeUsd / total) * 100 : 0,
    }));
    const dominant = withShares.reduce((best, r) =>
      best === null || r.sharePct > best.sharePct ? r : best,
    );
    return {
      t,
      totalVolumeUsd: total,
      pools: withShares,
      dominantPool: total > 0 ? dominant.poolAddress : null,
      dominantSharePct: total > 0 ? dominant.sharePct : null,
      missingPools: [],
    };
  });

  // Per-pool summaries from the aligned window.
  const summaries: PoolFlowSummary[] = cleaned.map(({ pool, points }) => {
    const base = {
      poolAddress: pool.poolAddress,
      dexId: pool.dexId,
      ...(pool.name !== undefined ? { name: pool.name } : {}),
      reserveUsd: pool.reserveUsd,
      volume24hUsd: pool.volume24hUsd ?? null,
      historyPoints: points.length,
    };
    if (alignedT.length === 0) {
      return {
        ...base,
        firstVolumeUsd: null,
        lastVolumeUsd: null,
        volumeChangePct: null,
        firstSharePct: null,
        latestSharePct: null,
        shareChangePoints: null,
        avgSharePct: null,
        maxSharePct: null,
        trend: "insufficient-data" as const,
      };
    }
    const firstT = alignedT[0];
    const lastT = alignedT[alignedT.length - 1];
    const firstVolume = valueAt(points, firstT);
    const lastVolume = valueAt(points, lastT);
    const shares = timeline.map((tp) => {
      const row = tp.pools.find((r) => r.poolAddress === pool.poolAddress);
      return row ? row.sharePct : null;
    });
    const validShares = shares.filter((s): s is number => s !== null);
    const firstShare = shares[0] ?? null;
    const latestShare = shares[shares.length - 1] ?? null;
    const shareChange =
      firstShare !== null && latestShare !== null ? latestShare - firstShare : null;
    const trend: PoolFlowSummary["trend"] =
      shareChange === null
        ? "insufficient-data"
        : shareChange >= TREND_SHARE_POINTS
          ? "rising"
          : shareChange <= -TREND_SHARE_POINTS
            ? "falling"
            : "flat";
    return {
      ...base,
      firstVolumeUsd: firstVolume,
      lastVolumeUsd: lastVolume,
      volumeChangePct: pctChange(firstVolume, lastVolume),
      firstSharePct: firstShare,
      latestSharePct: latestShare,
      shareChangePoints: shareChange,
      avgSharePct:
        validShares.length > 0
          ? validShares.reduce((a, b) => a + b, 0) / validShares.length
          : null,
      maxSharePct: validShares.length > 0 ? Math.max(...validShares) : null,
      trend,
    };
  });

  if (alignedT.length === 0) {
    unavailable.push(
      "No day was reported by every pool, so pool shares could not be compared on a common window; per-pool histories exist but do not overlap.",
    );
    return {
      pools: summaries,
      timeline: [],
      flows: [],
      singlePoolDependence: emptyDependence(
        "No aligned window exists, so pool dominance could not be measured.",
      ),
      dominantPoolDeterioration: emptyDeterioration(
        "No aligned window exists, so no previously dominant pool could be tracked.",
      ),
      migration: noClaim(
        "No aligned window exists, so no activity shift could be assessed.",
      ),
      coverage,
      unavailable,
    };
  }

  // Single-pool dependence: latest dominant share.
  const lastPoint = timeline[timeline.length - 1];
  const firstPoint = timeline[0];
  const dominantSummary =
    lastPoint.dominantPool !== null
      ? summaries.find((s) => s.poolAddress === lastPoint.dominantPool)
      : undefined;
  const dependent =
    lastPoint.dominantSharePct !== null &&
    lastPoint.dominantSharePct >= DEPENDENCE_SHARE_PCT;
  const increasing =
    dominantSummary !== undefined &&
    dominantSummary.shareChangePoints !== null &&
    dominantSummary.shareChangePoints >= DEPENDENCE_RISE_POINTS;
  const singlePoolDependence: SinglePoolDependence = {
    dependent,
    increasing: dependent && increasing,
    poolAddress: lastPoint.dominantPool,
    sharePct: lastPoint.dominantSharePct,
    shareChangePoints: dominantSummary?.shareChangePoints ?? null,
    basis: dependent
      ? increasing
        ? `Pool ${lastPoint.dominantPool} handled ${lastPoint.dominantSharePct?.toFixed(1)}% of volume on the latest aligned day (${fmtDate(lastPoint.t)}), up ${dominantSummary?.shareChangePoints?.toFixed(1)} percentage points since ${fmtDate(firstPoint.t)} — dependence on a single pool is increasing.`
        : `Pool ${lastPoint.dominantPool} handled ${lastPoint.dominantSharePct?.toFixed(1)}% of volume on the latest aligned day (${fmtDate(lastPoint.t)}), above the ${DEPENDENCE_SHARE_PCT}% dependence threshold; its share did not rise materially over the window.`
      : `No single pool dominates: the largest pool handled ${lastPoint.dominantSharePct?.toFixed(1) ?? "0.0"}% of volume on the latest aligned day (${fmtDate(lastPoint.t)}), below the ${DEPENDENCE_SHARE_PCT}% dependence threshold.`,
  };

  // Deterioration of a previously dominant pool.
  const startDominant =
    firstPoint.dominantPool !== null && (firstPoint.dominantSharePct ?? 0) >= 50
      ? summaries.find((s) => s.poolAddress === firstPoint.dominantPool)
      : undefined;
  let dominantPoolDeterioration: DominantPoolDeterioration;
  if (!startDominant) {
    dominantPoolDeterioration = emptyDeterioration(
      `No pool held a dominant share (≥50%) at the start of the window (${fmtDate(firstPoint.t)}), so there is no previously dominant pool to track.`,
    );
  } else {
    const shareDrop = startDominant.shareChangePoints ?? 0;
    const volDrop = startDominant.volumeChangePct ?? 0;
    const totalVolChange = pctChange(firstPoint.totalVolumeUsd, lastPoint.totalVolumeUsd) ?? 0;
    const deteriorated =
      shareDrop <= -DETERIORATION_SHARE_DROP_POINTS ||
      (volDrop <= -DETERIORATION_VOLUME_DROP_PCT && totalVolChange > -DETERIORATION_VOLUME_DROP_PCT);
    dominantPoolDeterioration = {
      deteriorated,
      poolAddress: startDominant.poolAddress,
      startSharePct: startDominant.firstSharePct,
      latestSharePct: startDominant.latestSharePct,
      shareChangePoints: startDominant.shareChangePoints,
      volumeChangePct: startDominant.volumeChangePct,
      basis: deteriorated
        ? `Pool ${startDominant.poolAddress} was dominant at the start of the window (${startDominant.firstSharePct?.toFixed(1)}% of volume on ${fmtDate(firstPoint.t)}) and has fallen to ${startDominant.latestSharePct?.toFixed(1)}% by ${fmtDate(lastPoint.t)} (${shareDrop.toFixed(1)} percentage points; volume ${volDrop.toFixed(1)}% while total volume moved ${totalVolChange.toFixed(1)}%).`
        : `Pool ${startDominant.poolAddress} was dominant at the start of the window (${startDominant.firstSharePct?.toFixed(1)}% on ${fmtDate(firstPoint.t)}) and still holds ${startDominant.latestSharePct?.toFixed(1)}% on ${fmtDate(lastPoint.t)} — no material deterioration.`,
    };
  }

  // Inferred flows: losers → gainers, from share changes.
  const losers = summaries.filter(
    (s) => s.shareChangePoints !== null && s.shareChangePoints <= -TREND_SHARE_POINTS,
  );
  const gainers = summaries.filter(
    (s) => s.shareChangePoints !== null && s.shareChangePoints >= TREND_SHARE_POINTS,
  );
  const flows: PoolFlow[] = [];
  for (const loser of losers) {
    for (const gainer of gainers) {
      const moved = Math.min(Math.abs(loser.shareChangePoints ?? 0), gainer.shareChangePoints ?? 0);
      if (moved <= 0) continue;
      flows.push({
        fromPool: loser.poolAddress,
        toPool: gainer.poolAddress,
        sharePointsMoved: moved,
        basis: `Inferred from share changes between ${fmtDate(firstPoint.t)} and ${fmtDate(lastPoint.t)}: ${loser.poolAddress} lost ${Math.abs(loser.shareChangePoints ?? 0).toFixed(1)} points of volume share while ${gainer.poolAddress} gained ${(gainer.shareChangePoints ?? 0).toFixed(1)} points. This is not an observed transfer of liquidity — no liquidity history exists to observe one.`,
      });
    }
  }

  // Migration claim: a matched fall + rise, with volume retained.
  const biggestLoser = losers.reduce<PoolFlowSummary | null>(
    (best, s) =>
      best === null || (s.shareChangePoints ?? 0) < (best.shareChangePoints ?? 0) ? s : best,
    null,
  );
  const biggestGainer = gainers.reduce<PoolFlowSummary | null>(
    (best, s) =>
      best === null || (s.shareChangePoints ?? 0) > (best.shareChangePoints ?? 0) ? s : best,
    null,
  );
  const retainedPct =
    firstPoint.totalVolumeUsd > 0
      ? (lastPoint.totalVolumeUsd / firstPoint.totalVolumeUsd) * 100
      : 0;
  let migration: MigrationClaim;
  if (alignedT.length < MIGRATION_MIN_POINTS) {
    migration = noClaim(
      `Only ${alignedT.length} aligned day(s) are available (minimum ${MIGRATION_MIN_POINTS}), so an activity shift cannot be assessed.`,
    );
  } else if (
    !biggestLoser ||
    (biggestLoser.shareChangePoints ?? 0) > -MIGRATION_SHARE_MOVE_POINTS
  ) {
    migration = noClaim(
      `No pool lost ${MIGRATION_SHARE_MOVE_POINTS} or more points of volume share over the window, so no activity shift is claimed — a single pool's fall alone would never be enough.`,
    );
  } else if (
    !biggestGainer ||
    (biggestGainer.shareChangePoints ?? 0) < MIGRATION_SHARE_MOVE_POINTS
  ) {
    migration = noClaim(
      `Pool ${biggestLoser.poolAddress} lost ${Math.abs(biggestLoser.shareChangePoints ?? 0).toFixed(1)} points of volume share, but no other pool gained ${MIGRATION_SHARE_MOVE_POINTS} or more points over the same window, so the activity did not demonstrably move elsewhere — no migration is claimed.`,
    );
  } else if (retainedPct < MIGRATION_MIN_RETAINED_VOLUME_PCT) {
    migration = noClaim(
      `Volume shifted from ${biggestLoser.poolAddress} to ${biggestGainer.poolAddress}, but total volume fell to ${retainedPct.toFixed(0)}% of its window-start level — activity shrank rather than moved, so no migration is claimed.`,
    );
  } else {
    const moved = Math.min(
      Math.abs(biggestLoser.shareChangePoints ?? 0),
      biggestGainer.shareChangePoints ?? 0,
    );
    migration = {
      claimed: true,
      fromPool: biggestLoser.poolAddress,
      toPool: biggestGainer.poolAddress,
      sharePointsMoved: moved,
      basis:
        `Trading activity shifted from ${biggestLoser.poolAddress} to ${biggestGainer.poolAddress} between ${fmtDate(firstPoint.t)} and ${fmtDate(lastPoint.t)}: the first lost ${Math.abs(biggestLoser.shareChangePoints ?? 0).toFixed(1)} points of volume share while the second gained ${(biggestGainer.shareChangePoints ?? 0).toFixed(1)} points, and total volume retained ${retainedPct.toFixed(0)}% of its window-start level. ` +
        `This is a shift in trading ACTIVITY, not an observed liquidity migration — no historical liquidity series exists, so the movement of reserves themselves was not observed.`,
    };
  }

  return {
    pools: summaries,
    timeline,
    flows,
    singlePoolDependence,
    dominantPoolDeterioration,
    migration,
    coverage,
    unavailable,
  };
}
