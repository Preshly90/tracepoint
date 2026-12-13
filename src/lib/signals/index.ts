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
 *
 * Pool-aware exit (Phase 2/3): the exit-impact check runs the
 * pool-aware detector whenever per-pool snapshots are supplied
 * (`series.pools`); its findings supersede the aggregate view, which
 * stays as the fallback when no per-pool data exists. The check id
 * stays "exit-impact", so coverage still counts five checks.
 *
 * Confidence (spec §5.5): every finding carries a confidence level
 * derived from data completeness + method reliability (never an
 * arbitrary score), with the missing data that would improve it.
 * Failed sources / unavailable fields the caller supplies are listed
 * with source, freshness and retrieval time.
 */
import type {
  ConfidenceLevel,
  CoverageCheck,
  CoverageReport,
  FailedSource,
  Finding,
  FindingConfidence,
  PoolSnapshot,
  SignalInput,
  SignalResult,
  VerdictCoverage,
} from "./types";
import { detectLiquidityDeterioration } from "./liquidity-deterioration";
import { detectVolumeAnomalies } from "./volume-anomalies";
import { detectPriceLiquidityDivergence } from "./price-liquidity-divergence";
import {
  detectExitImpact,
  detectPoolAwareExitImpact,
  poolModelForDex,
  type ExitPool,
} from "./exit-impact";
import { detectHolderAuthority } from "./holder-authority";
import { supplyToTokens } from "./util";

export { detectLiquidityDeterioration } from "./liquidity-deterioration";
export { detectVolumeAnomalies } from "./volume-anomalies";
export { detectPriceLiquidityDivergence } from "./price-liquidity-divergence";
export {
  detectExitImpact,
  detectPoolAwareExitImpact,
  estimateExitImpact,
  estimateMultiPoolExitImpact,
  poolModelForDex,
} from "./exit-impact";
export { detectHolderAuthority } from "./holder-authority";
export type { ExitImpactRow, ExitPool, MultiPoolExitEstimate, PoolExitEstimate } from "./exit-impact";
export type {
  ConfidenceLevel,
  CoverageCheck,
  CoverageReport,
  FailedSource,
  Finding,
  FindingConfidence,
  PoolSnapshot,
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

/** Which signal family a finding id belongs to (by id prefix). */
export function checkIdForFinding(findingId: string): string {
  if (findingId.startsWith("auth-") || findingId.startsWith("holders-")) {
    return "holder-authority";
  }
  if (findingId.startsWith("liq-")) return "liquidity-deterioration";
  if (findingId.startsWith("vol-")) return "volume-anomalies";
  if (findingId.startsWith("div-")) return "price-liquidity-divergence";
  if (findingId.startsWith("exit-pool-") || findingId.startsWith("exit-impact-")) {
    return "exit-impact";
  }
  return "unknown";
}

/** Pool-aware route coverage, for confidence assessment. */
export interface PoolAwareCoverage {
  /** Usable (constant-product, reserves reported) reserves as a share of all reported reserves. */
  coveragePct: number | null;
  /** True when at least one usable pool reported a fee. */
  feesKnown: boolean;
  /** Number of pools that could be modelled. */
  usablePools: number;
  /** Number of pools supplied. */
  totalPools: number;
}

/** Route coverage of a per-pool snapshot list. Exported for tests. */
export function poolAwareCoverage(pools: ExitPool[] | null | undefined): PoolAwareCoverage | null {
  if (!pools || pools.length === 0) return null;
  const totalReserve = pools.reduce(
    (sum, p) =>
      p.reserveUsd != null && Number.isFinite(p.reserveUsd) && p.reserveUsd > 0
        ? sum + p.reserveUsd
        : sum,
    0,
  );
  const usable = pools.filter((p) => {
    const model = p.model ?? poolModelForDex(p.dexId);
    return (
      model === "constant-product" &&
      p.reserveUsd != null &&
      Number.isFinite(p.reserveUsd) &&
      p.reserveUsd > 0
    );
  });
  const covered = usable.reduce((sum, p) => sum + (p.reserveUsd as number), 0);
  return {
    coveragePct: totalReserve > 0 ? (covered / totalReserve) * 100 : null,
    feesKnown: usable.some((p) => p.feePct != null),
    usablePools: usable.length,
    totalPools: pools.length,
  };
}

/** Map per-pool snapshots to the exit simulator's pool shape. */
export function toExitPools(pools: PoolSnapshot[] | undefined): ExitPool[] | null {
  if (!pools || pools.length === 0) return null;
  return pools.map((p) => ({
    poolAddress: p.poolAddress,
    dexId: p.dexId,
    ...(p.name !== undefined ? { name: p.name } : {}),
    reserveUsd: p.reserveUsd,
    feePct: p.feePct ?? null,
  }));
}

/**
 * The exit-impact check: pool-aware when per-pool snapshots exist,
 * aggregate otherwise. When the pool-aware view runs, its findings
 * supersede the aggregate view (the aggregate is the fallback, not
 * a second opinion); when it cannot run, the aggregate findings
 * stand and the pool-aware failure reasons are recorded.
 */
export function runExitImpactCheck(input: SignalInput): SignalResult {
  const aggregate = detectExitImpact(input);
  const pools = toExitPools(input.series?.pools);
  if (!pools) return aggregate;
  const poolAware = detectPoolAwareExitImpact(
    input,
    pools,
    input.series?.poolsFetchedAt,
  );
  if (poolAware.findings.length > 0) {
    return {
      findings: poolAware.findings,
      unavailable: poolAware.unavailable,
      ran: true,
      checkId: "exit-impact",
    };
  }
  return {
    findings: aggregate.findings,
    unavailable: [...aggregate.unavailable, ...poolAware.unavailable],
    ran: aggregate.findings.length > 0,
    checkId: "exit-impact",
  };
}

/**
 * Per-finding confidence (spec §5.5), from data completeness +
 * method reliability. Levels:
 * - high: the finding rests on complete inputs read directly from
 *   the source (verified authority state, a full history window, a
 *   pool-aware estimate covering ~all reserves).
 * - medium: the finding ran, but a supporting input was missing or
 *   partial (some holders unattributed, a short history window, an
 *   aggregate estimate where per-pool data was unavailable).
 * - low: the finding ran on minimal inputs (a 2-point trend, a
 *   partial-coverage estimate) — a lead, not a result.
 * Every entry names the missing data that would improve it.
 */
export function assessFindingConfidence(
  input: SignalInput,
  findings: Finding[],
  poolCoverage: PoolAwareCoverage | null = null,
): FindingConfidence[] {
  const { token, series, onchain } = input;
  const volumePoints = (series?.volume ?? []).length;
  const liquidityPoints = (series?.liquidity ?? []).length;
  const holders = onchain.topHolders ?? [];
  const withPct = holders.filter((h) => h.pct != null);
  const holdersComplete = holders.length > 0 && withPct.length === holders.length;
  const attributionComplete =
    withPct.length > 0 && withPct.every((h) => h.attribution !== "unattributed");

  return findings.map((finding) => {
    const checkId = checkIdForFinding(finding.id);
    const conf = (
      level: ConfidenceLevel,
      basis: string[],
      wouldImprove: string[],
    ): FindingConfidence => ({ findingId: finding.id, checkId, level, basis, wouldImprove });

    switch (checkId) {
      case "holder-authority": {
        if (finding.id.startsWith("auth-")) {
          return conf(
            "high",
            ["The authority state was read directly from the verified Solana mint account."],
            [],
          );
        }
        if (holdersComplete && attributionComplete) {
          return conf(
            "high",
            [
              `Concentration measured over ${withPct.length} holder(s), all with percentage-of-supply figures and resolved owners.`,
            ],
            [],
          );
        }
        if (holdersComplete) {
          return conf(
            "medium",
            [
              `Concentration measured over ${withPct.length} holder(s) with percentage figures, but ${withPct.filter((h) => h.attribution === "unattributed").length} holder(s) could not be resolved to an owner, so they are reported as raw token accounts.`,
            ],
            ["Owner resolution for the unattributed token accounts (Solana RPC)."],
          );
        }
        return conf(
          "low",
          [
            `Concentration measured over only ${withPct.length} of ${holders.length} holder(s) — the rest carry no percentage-of-supply figure.`,
          ],
          ["Percentage-of-supply figures for every top holder (Solana RPC + total supply)."],
        );
      }
      case "liquidity-deterioration": {
        if (finding.id.startsWith("liq-trend-")) {
          if (liquidityPoints >= 7) {
            return conf(
              "high",
              [`Liquidity trend measured over ${liquidityPoints} daily points.`],
              [],
            );
          }
          return conf(
            "medium",
            [`Liquidity trend measured over only ${liquidityPoints} daily point(s).`],
            ["A longer liquidity history (7+ daily points) from CoinGecko."],
          );
        }
        if (finding.id === "liq-absolute-thin" && token.marketCapUsd == null) {
          return conf(
            "medium",
            ["Absolute liquidity is a direct CoinGecko figure, but market cap was not reported, so the liquidity-to-market-cap ratio could not be computed."],
            ["Market cap from CoinGecko, so the ratio can be checked."],
          );
        }
        return conf(
          "high",
          ["Liquidity and market cap are direct CoinGecko figures for this token."],
          [],
        );
      }
      case "volume-anomalies": {
        if (finding.id.includes("-vs-median")) {
          return conf(
            "high",
            [`Volume compared against the 7-day median of ${volumePoints} daily points.`],
            [],
          );
        }
        return conf(
          "high",
          ["24h volume and market cap are direct CoinGecko figures for this token."],
          [],
        );
      }
      case "price-liquidity-divergence": {
        if (liquidityPoints >= 7) {
          return conf(
            "high",
            [
              `Divergence measured over ${liquidityPoints} daily liquidity points against the ${token.priceChange24h != null ? "24h" : "7d"} price change.`,
            ],
            [],
          );
        }
        return conf(
          "medium",
          [
            `Divergence measured over only ${liquidityPoints} daily liquidity point(s) — the window is short.`,
          ],
          ["A longer liquidity history (7+ daily points) from CoinGecko."],
        );
      }
      case "exit-impact": {
        if (finding.id.startsWith("exit-pool-")) {
          const coverage = poolCoverage?.coveragePct;
          const feesKnown = poolCoverage?.feesKnown ?? false;
          if (coverage !== null && coverage !== undefined && coverage >= 90 && feesKnown) {
            return conf(
              "high",
              [
                `Pool-aware estimate covers ${coverage.toFixed(1)}% of reported reserves across ${poolCoverage?.usablePools} of ${poolCoverage?.totalPools} pool(s), with pool fees applied where reported.`,
              ],
              [],
            );
          }
          const wouldImprove: string[] = [];
          if (coverage !== null && coverage !== undefined && coverage < 100) {
            wouldImprove.push(
              "Reserve data for the pools that could not be modelled, so the estimate can cover all reported reserves.",
            );
          }
          if (!feesKnown) {
            wouldImprove.push("Reported pool fees, so the estimate can include trading fees.");
          }
          return conf(
            "medium",
            [
              coverage !== null && coverage !== undefined
                ? `Pool-aware estimate covers ${coverage.toFixed(1)}% of reported reserves; ${feesKnown ? "pool fees were applied where reported" : "no usable pool reported a fee, so fees are excluded"}.`
                : "Pool-aware estimate ran, but no reserves were reported, so coverage could not be computed.",
            ],
            wouldImprove,
          );
        }
        return conf(
          "medium",
          [
            "Aggregate estimate: all reported liquidity is treated as one constant-product pool, so split liquidity across pools is not modelled.",
          ],
          ["Per-pool reserve data, so the pool-aware exit estimate can run."],
        );
      }
      default:
        return conf(
          "medium",
          ["No completeness assessment is defined for this finding."],
          [],
        );
    }
  });
}

/** Coverage verdict from per-check outcomes. Exported for tests. */
export function assessCoverage(
  checks: CoverageCheck[],
  findings: Finding[] = [],
  input?: SignalInput,
  poolCoverage: PoolAwareCoverage | null = null,
): CoverageReport {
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
  const failedSources: FailedSource[] = (input?.unavailableFields ?? []).map((f) => ({
    source: f.source,
    field: f.field,
    reason: f.reason,
    retrievedAt: f.retrievedAt ?? null,
    retryable: f.retryable,
  }));
  return {
    coverage,
    checks,
    checksAttempted: checks.map((c) => c.checkId),
    checksCompleted: completed,
    checksSkipped: skipped,
    wouldImprove: skipped.map(
      (s) => WOULD_IMPROVE[s.check] ?? `${s.check} inputs.`,
    ),
    confidence:
      input !== undefined
        ? assessFindingConfidence(input, findings, poolCoverage)
        : [],
    failedSources,
  };
}

export function runAllSignals(input: SignalInput): RunAllSignalsResult {
  const detectors: { checkId: string; run: () => SignalResult }[] = [
    { checkId: "liquidity-deterioration", run: () => detectLiquidityDeterioration(input) },
    { checkId: "volume-anomalies", run: () => detectVolumeAnomalies(input) },
    { checkId: "price-liquidity-divergence", run: () => detectPriceLiquidityDivergence(input) },
    { checkId: "exit-impact", run: () => runExitImpactCheck(input) },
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
      outcome: !ran
        ? ("not-enough-data" as const)
        : result.findings.length > 0
          ? ("detected" as const)
          : ("not-detected" as const),
      ...(ran
        ? {}
        : {
            skippedReason:
              result.unavailable[0] ?? "Required inputs were unavailable.",
          }),
    };
  });
  const poolCoverage = poolAwareCoverage(toExitPools(input.series?.pools));
  // `checks` is already in run order (detectors run in that order).
  return {
    findings,
    unavailable,
    bySeverity: {
      high: findings.filter((f) => f.severity === "high"),
      watch: findings.filter((f) => f.severity === "watch"),
      info: findings.filter((f) => f.severity === "info"),
    },
    coverage: assessCoverage(checks, findings, input, poolCoverage),
  };
}
