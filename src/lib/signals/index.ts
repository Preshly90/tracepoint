/**
 * Signal runner — runs every detector deterministically and aggregates
 * the results. Pure: same inputs always produce the same findings, in
 * the same order.
 */
import type { Finding, SignalInput, SignalResult } from "./types";
import { detectLiquidityDeterioration } from "./liquidity-deterioration";
import { detectVolumeAnomalies } from "./volume-anomalies";
import { detectPriceLiquidityDivergence } from "./price-liquidity-divergence";
import { detectExitImpact } from "./exit-impact";
import { detectHolderAuthority } from "./holder-authority";

export { detectLiquidityDeterioration } from "./liquidity-deterioration";
export { detectVolumeAnomalies } from "./volume-anomalies";
export { detectPriceLiquidityDivergence } from "./price-liquidity-divergence";
export { detectExitImpact, estimateExitImpact } from "./exit-impact";
export { detectHolderAuthority } from "./holder-authority";
export type { ExitImpactRow } from "./exit-impact";
export type { Finding, Severity, SignalInput, SignalResult } from "./types";

export interface RunAllSignalsResult {
  findings: Finding[];
  /** Reasons individual checks could not run (data unavailable). */
  unavailable: string[];
  /** Findings grouped by severity, for the UI. */
  bySeverity: { high: Finding[]; watch: Finding[]; info: Finding[] };
}

export function runAllSignals(input: SignalInput): RunAllSignalsResult {
  const results: SignalResult[] = [
    detectLiquidityDeterioration(input),
    detectVolumeAnomalies(input),
    detectPriceLiquidityDivergence(input),
    detectExitImpact(input),
    detectHolderAuthority(input),
  ];
  const findings = results.flatMap((r) => r.findings);
  const unavailable = results.flatMap((r) => r.unavailable);
  return {
    findings,
    unavailable,
    bySeverity: {
      high: findings.filter((f) => f.severity === "high"),
      watch: findings.filter((f) => f.severity === "watch"),
      info: findings.filter((f) => f.severity === "info"),
    },
  };
}
