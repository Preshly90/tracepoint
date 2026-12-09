/**
 * Infographic math — pure helpers for the Overview / Intelligence visuals.
 *
 * Every value here is derived from real investigation data. Nothing is
 * invented: a missing input returns an honest "unavailable" reason, and
 * the components render that instead of a chart.
 */
import { estimateExitImpact, type ExitImpactRow } from "./signals/exit-impact";
import type { Finding, HolderInfo } from "./signals/types";
import { supplyToTokens } from "./signals/util";
import type { VerdictLevel } from "./memo";

/** Combined share of the top holders, percent. Null when no holder carries a percentage. */
export function topHoldersShare(holders: HolderInfo[]): number | null {
  const withPct = holders.filter((h) => h.pct != null);
  if (withPct.length === 0) return null;
  const sum = withPct.reduce((acc, h) => acc + (h.pct ?? 0), 0);
  return Math.min(100, Math.max(0, sum));
}

/**
 * Donut segments for a share-of-supply percentage: the share slice and
 * the rest of supply. Both clamped to 0–100 and summing to 100.
 */
export function donutSegments(sharePct: number): { sharePct: number; restPct: number } {
  const share = Math.min(100, Math.max(0, sharePct));
  return { sharePct: share, restPct: 100 - share };
}

/** Arc length of a donut slice: `fraction` (0–1) of a circle with `radius`. */
export function arcLength(fraction: number, radius: number): number {
  const f = Math.min(1, Math.max(0, fraction));
  return 2 * Math.PI * radius * f;
}

const SELL_FRACTIONS = [0.01, 0.05, 0.1] as const;

export type ExitImpactRows =
  | { rows: ExitImpactRow[] }
  | { unavailable: string };

/**
 * Exit-impact rows for the 1% / 5% / 10% sells, using the same
 * constant-product estimator as the signal engine. Returns the honest
 * reason when an input is missing — never a guessed row.
 */
export function buildExitImpactRows(
  liquidityUsd: number | null | undefined,
  priceUsd: number | null | undefined,
  totalSupply: string | null | undefined,
  decimals: number | null | undefined,
): ExitImpactRows {
  if (liquidityUsd == null) {
    return { unavailable: "Liquidity was not reported, so the exit-impact estimate could not be computed." };
  }
  if (priceUsd == null) {
    return { unavailable: "Price was not reported, so the exit-impact estimate could not be computed." };
  }
  const totalSupplyTokens = supplyToTokens(totalSupply ?? null, decimals ?? null);
  if (totalSupplyTokens == null) {
    return {
      unavailable:
        totalSupply == null
          ? "Total supply was not reported, so the exit-impact estimate could not be computed."
          : "Token decimals were not reported, so the raw total supply could not be converted to whole tokens and the exit-impact estimate could not be computed.",
    };
  }
  const rows: ExitImpactRow[] = SELL_FRACTIONS.map((fraction) => {
    const tokensSold = totalSupplyTokens * fraction;
    const sellValueUsd = tokensSold * priceUsd;
    const { receivedUsd, impactPct } = estimateExitImpact(liquidityUsd, sellValueUsd);
    return {
      fraction,
      tokensSold,
      sellValueUsd,
      estimatedReceivedUsd: receivedUsd,
      estimatedImpactPct: impactPct,
    };
  });
  return { rows };
}

/**
 * Severity of one exit-impact row, using the same thresholds as the
 * signal engine: a 1% sell moving the price > 20% is high, a 5% sell
 * > 20% or a 10% sell > 50% is watch, otherwise the exit looks orderly.
 */
export function exitRowSeverity(fraction: number, impactPct: number): "bad" | "warn" | "ok" {
  if (fraction <= 0.01 && impactPct > 20) return "bad";
  if (fraction <= 0.05 && impactPct > 20) return "warn";
  if (fraction <= 0.1 && impactPct > 50) return "warn";
  return "ok";
}

/** Findings grouped by severity, for the summary dial. */
export function countFindingsBySeverity(findings: Finding[]): {
  high: number;
  watch: number;
  info: number;
} {
  return {
    high: findings.filter((f) => f.severity === "high").length,
    watch: findings.filter((f) => f.severity === "watch").length,
    info: findings.filter((f) => f.severity === "info").length,
  };
}

/**
 * Needle position on the 0–100 risk gauge, from the memo verdict level.
 * Each level sits at the midpoint of its quarter — a direct visual
 * translation of the verdict, not a computed score.
 */
export function verdictDialPosition(level: VerdictLevel): number {
  switch (level) {
    case "low":
      return 12.5;
    case "moderate":
      return 37.5;
    case "elevated":
      return 62.5;
    case "high":
      return 87.5;
  }
}

/**
 * Needle tip for a semicircle gauge: centre (100, 100), radius 80.
 * Position 0 is hard left, 100 is hard right, 50 is straight up.
 */
export function dialNeedleTip(positionPct: number): { x: number; y: number } {
  const p = Math.min(100, Math.max(0, positionPct));
  const angle = Math.PI - (p / 100) * Math.PI;
  return { x: 100 + 80 * Math.cos(angle), y: 100 - 80 * Math.sin(angle) };
}
