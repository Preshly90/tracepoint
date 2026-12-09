/**
 * Signal runner — runs every detector deterministically and aggregates
 * the results. Pure: same inputs always produce the same findings, in
 * the same order.
 *
 * Coverage (spec §5.5): every family reports whether it actually ran.
 * Detectors that know set `ran` themselves (holder-authority does);
 * for the others the runner infers it from the inputs, mirroring each
 * detector's own guard conditions. A verdict whose key checks did not
 * run is `insufficient` — never reassuring — and the report names the
 * missing data that would materially improve confidence.
 */
import type {
  CoverageCheck,
  CoverageReport,
  Finding,
  SignalInput,
  SignalResult,
  VerdictCoverage,
} from "./types";
import { detectLiquidityDeterioration } from "./liquidity-deterioration";
import { detectVolumeAnomalies } from "./volume-anomalies";
import { detectPriceLiquidityDivergence } from "./price-liquidity-divergence";
import { detectExitImpact } from "./exit-impact";
import { detectHolderAuthority } from "./holder-authority";
import { supplyToTokens } from "./util";

export { detectLiquidityDeterioration } from "./liquidity-deterioration";
export { detectVolumeAnomalies } from "./volume-anomalies";
export { detectPriceLiquidityDivergence } from "./price-liquidity-divergence";
export { detectExitImpact, estimateExitImpact } from "./exit-impact";
export { detectHolderAuthority } from "./holder-authority";
export type { ExitImpactRow } from "./exit-impact";
export type {
  CoverageCheck,
  CoverageReport,
  Finding,
  Severity,
  SignalInput,
  SignalResult,
  VerdictCoverage,
} from "./types";

export interface RunAllSignalsResult {
  findings: Finding[];
  /** Reasons individual checks could not run (data unavailable). */
  unavailable: string[];
  /** Findings grouped by severity, for the UI. */
  bySeverity: { high: Finding[]; watch: Finding[]; info: Finding[] };
  /** Evidence-coverage verdict: adequate, partial, or insufficient. */
  coverage: CoverageReport;
}

/**
 * The checks that bear on whether a verdict is evidence-backed.
 * Volume and divergence patterns are useful, but on their own they
 * cannot support a forensics verdict — holder/liquidity/exit checks
 * must have run for the verdict to be more than `insufficient`.
 */
const KEY_CHECKS = new Set([
  "holder-authority",
  "liquidity-deterioration",
  "exit-impact",
]);

/** What missing data would materially improve confidence, per check. */
const WOULD_IMPROVE: Record<string, string> = {
  "holder-authority":
    "On-chain holder and authority data from Solana RPC (mint/freeze authority state, top holders by owner).",
  "liquidity-deterioration":
    "Liquidity and market-cap figures from CoinGecko, plus a liquidity history series.",
  "volume-anomalies":
    "24h volume and market cap from CoinGecko, plus a daily volume history series.",
  "price-liquidity-divergence":
    "A liquidity history series and a 24h or 7d price change from CoinGecko.",
  "exit-impact":
    "Liquidity, price and total supply from CoinGecko so an exit can be estimated.",
};

/**
 * Whether a family ran, inferred from the inputs using the same guard
 * conditions as the detector itself. Used when the detector does not
 * report `ran` explicitly.
 */
function inferRan(checkId: string, input: SignalInput): boolean {
  const { token, series } = input;
  switch (checkId) {
    case "liquidity-deterioration":
      // Snapshot check runs whenever liquidity is reported.
      return token.liquidityUsd != null;
    case "volume-anomalies":
      // Either sub-check (vs-median or vs-market-cap) can run.
      return (
        token.volume24hUsd != null &&
        ((series?.volume ?? []).length >= 8 || token.marketCapUsd != null)
      );
    case "price-liquidity-divergence":
      return (
        (series?.liquidity ?? []).length >= 2 &&
        (token.priceChange24h != null || token.priceChange7d != null)
      );
    case "exit-impact":
      return (
        token.liquidityUsd != null &&
        token.priceUsd != null &&
        supplyToTokens(token.totalSupply, token.decimals) != null
      );
    default:
      return false;
  }
}

/** Coverage verdict from per-check outcomes. Exported for tests. */
export function assessCoverage(checks: CoverageCheck[]): CoverageReport {
  const completed = checks.filter((c) => c.ran).map((c) => c.checkId);
  const skipped = checks
    .filter((c) => !c.ran)
    .map((c) => ({
      check: c.checkId,
      reason: c.skippedReason ?? "Required inputs were unavailable.",
    }));
  const keyRan = completed.some((id) => KEY_CHECKS.has(id));
  let coverage: VerdictCoverage;
  if (completed.length === checks.length) {
    coverage = "adequate";
  } else if (completed.length === 0 || !keyRan) {
    coverage = "insufficient";
  } else {
    coverage = "partial";
  }
  return {
    coverage,
    checks,
    checksAttempted: checks.map((c) => c.checkId),
    checksCompleted: completed,
    checksSkipped: skipped,
    wouldImprove: skipped.map(
      (s) => WOULD_IMPROVE[s.check] ?? `${s.check} inputs.`,
    ),
  };
}

export function runAllSignals(input: SignalInput): RunAllSignalsResult {
  const detectors: { checkId: string; run: () => SignalResult }[] = [
    { checkId: "liquidity-deterioration", run: () => detectLiquidityDeterioration(input) },
    { checkId: "volume-anomalies", run: () => detectVolumeAnomalies(input) },
    { checkId: "price-liquidity-divergence", run: () => detectPriceLiquidityDivergence(input) },
    { checkId: "exit-impact", run: () => detectExitImpact(input) },
    { checkId: "holder-authority", run: () => detectHolderAuthority(input) },
  ];
  const results = detectors.map(({ checkId, run }) => {
    const result = run();
    return { checkId, result };
  });
  const findings = results.flatMap(({ result }) => result.findings);
  const unavailable = results.flatMap(({ result }) => result.unavailable);
  const checks: CoverageCheck[] = results.map(({ checkId, result }) => {
    const ran = result.ran ?? inferRan(checkId, input);
    return {
      checkId,
      ran,
      ...(ran
        ? {}
        : {
            skippedReason:
              result.unavailable[0] ?? "Required inputs were unavailable.",
          }),
    };
  });
  // `checks` is already in run order (detectors run in that order).
  return {
    findings,
    unavailable,
    bySeverity: {
      high: findings.filter((f) => f.severity === "high"),
      watch: findings.filter((f) => f.severity === "watch"),
      info: findings.filter((f) => f.severity === "info"),
    },
    coverage: assessCoverage(checks),
  };
}
