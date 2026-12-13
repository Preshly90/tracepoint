/**
 * Shared input/output types for the TRACEPOINT analysis engine.
 *
 * These shapes mirror the data-layer contract (see the Milestone 3 task):
 * the data layer owns `src/lib/types.ts`; this file is the engine's own
 * copy so the engine can be built and tested standalone. The integration
 * pass may re-point these imports at `src/lib/types.ts` — the field names
 * and nullability are identical by design.
 *
 * Rule: missing data is `null` and means "unavailable", never zero.
 */

import type { AuthorityState, UnavailableField } from "../types";

export type { AuthorityState, UnavailableField } from "../types";

export interface TokenData {
  address: string;
  name: string;
  symbol: string;
  decimals: number | null;
  priceUsd: number | null;
  marketCapUsd: number | null;
  fdvUsd: number | null;
  volume24hUsd: number | null;
  liquidityUsd: number | null;
  priceChange24h: number | null;
  priceChange7d: number | null;
  priceChange30d: number | null;
  totalSupply: string | null;
  sourceUrls: Record<string, string>;
}

export interface ChartPoint {
  t: number; // unix ms
  price: number;
}

/** A generic time series (volume, liquidity) — optional extra input. */
export interface SeriesPoint {
  t: number; // unix ms
  value: number;
}

export interface HolderInfo {
  address: string;
  amount: string;
  pct: number | null;
  /**
   * Resolved owner wallet of this token account, when the entry is a
   * raw token account (topTokenAccounts) and its owner could be
   * resolved. Null when the owner could not be resolved. Absent on
   * owner-aggregated entries, where `address` IS the owner.
   */
  owner?: string | null;
  /**
   * Token account addresses aggregated into this entry (owner
   * aggregation). Absent on legacy payloads.
   */
  tokenAccounts?: string[];
  /**
   * "owner" when `address` is the resolved beneficial-owner wallet;
   * "unattributed" when the owner could not be resolved and `address`
   * is a raw token account. Absent on legacy payloads — treat as
   * unattributed, never as a verified owner.
   */
  attribution?: "owner" | "unattributed";
}

export interface OnChainInfo {
  /**
   * DERIVED legacy field: the authority address when verified active,
   * otherwise null. Null does NOT mean revoked — it also covers
   * `unknown`. Read `mintAuthorityState` / `freezeAuthorityState`.
   */
  mintAuthority: string | null;
  /** Same derived-field warning as `mintAuthority`. */
  freezeAuthority: string | null;
  /** Authoritative mint-authority state: active, revoked, or unknown. */
  mintAuthorityState: AuthorityState;
  /** Authoritative freeze-authority state: active, revoked, or unknown. */
  freezeAuthorityState: AuthorityState;
  supply: string | null;
  topHolders: HolderInfo[];
  /**
   * Raw largest token accounts, unaggregated (before owner
   * aggregation). Absent on legacy payloads — the owner view
   * (`topHolders`) is then the only concentration view available,
   * and the account view must be reported unavailable, never
   * reconstructed from the owner view.
   */
  topTokenAccounts?: HolderInfo[];
}

/** One pool as the engine consumes it: current reserve snapshot + real per-pool volume history. */
export interface PoolSnapshot {
  poolAddress: string;
  dexId: string | null;
  name?: string;
  /** Current total reserves, USD. Null = not reported. */
  reserveUsd: number | null;
  /** Reported pool fee, percent (0.25 = 0.25%). Null = not reported. */
  feePct: number | null;
  /** 24h volume, USD. Null = not reported. */
  volume24hUsd?: number | null;
  /**
   * Per-pool daily volume history (real OHLCV-derived candles),
   * oldest first. Absent = no volume history for this pool.
   * NOTE: there is no historical liquidity series — CoinGecko's
   * documented Onchain API exposes only the current reserve
   * snapshot, so `reserveUsd` is a single point in time, never a
   * trend. Any analysis that needs liquidity history must say so.
   */
  volumeSeries?: SeriesPoint[];
  /** GeckoTerminal pool page for this pool. */
  sourceUrl?: string;
}

/** Optional extra series the chart route may supply. Absent = unavailable. */
export interface ExtraSeries {
  volume?: SeriesPoint[];
  liquidity?: SeriesPoint[];
  /**
   * Per-pool snapshots (current reserves + per-pool volume history).
   * Absent = no pool-level data was available; the pool-aware
   * detectors then cannot run and the aggregate views stay as
   * fallback, never as a substitute.
   */
  pools?: PoolSnapshot[];
  /** ISO time the pool snapshots were fetched (quote timestamp). */
  poolsFetchedAt?: string;
}

export type Severity = "info" | "watch" | "high";

export interface EvidenceItem {
  label: string;
  value: string;
  sourceUrl?: string;
}

/**
 * One deterministic finding. Every finding cites the evidence it was
 * derived from and states what it does NOT prove.
 */
export interface Finding {
  id: string;
  severity: Severity;
  title: string;
  summary: string;
  evidence: EvidenceItem[];
  uncertainty: string;
}

/** Result of one signal family: findings plus why a check could not run. */
export interface SignalResult {
  findings: Finding[];
  /** Human-readable reasons a check was skipped (data unavailable). */
  unavailable: string[];
  /**
   * Whether this family actually ran its check(s). True when at least
   * one sub-check evaluated its inputs; false when every sub-check
   * was skipped for missing data. Detectors that know set it
   * explicitly; the runner infers it from the inputs otherwise.
   */
  ran?: boolean;
  /** Stable id of this signal family, e.g. "holder-authority". */
  checkId?: string;
}

/**
 * Coverage outcome for a whole verdict (spec §5.5): a verdict must
 * not sound reassuring when the checks behind it did not run.
 * - `adequate`: every check ran.
 * - `partial`: at least one check ran and at least one key check ran.
 * - `insufficient`: no check ran, or no key check ran — the verdict
 *   is not evidence-backed and must be presented as such.
 */
export type VerdictCoverage = "adequate" | "partial" | "insufficient";

/**
 * Per-check outcome (roadmap §4.5): "not detected" (the check ran
 * and found nothing) is a different statement from "not enough
 * data" (the check could not run) and the two must never be
 * presented as the same reassurance.
 */
export type CheckOutcome = "detected" | "not-detected" | "not-enough-data";

/** One check's coverage outcome. */
export interface CoverageCheck {
  checkId: string;
  ran: boolean;
  /** Why the check did not run (only when `ran` is false). */
  skippedReason?: string;
  /**
   * detected / not-detected / not-enough-data. Set by the runner;
   * absent on legacy payloads, where `ran` is the fallback signal.
   */
  outcome?: CheckOutcome;
}

/**
 * Confidence of one finding, from data completeness + method
 * reliability — never an arbitrary visual score (spec §5.5).
 * - `high`: the finding rests on complete inputs read directly from
 *   the source (e.g. a verified authority state, a full history
 *   window, a pool-aware estimate covering ~all reserves).
 * - `medium`: the finding ran, but a supporting input was missing or
 *   partial (e.g. some holders unattributed, a short history window,
 *   an aggregate estimate used where per-pool data was unavailable).
 * - `low`: the finding ran on minimal inputs (e.g. a 2-point trend,
 *   a partial-coverage estimate) — treat it as a lead, not a result.
 * A finding whose check did not run does not exist; the overall
 * `coverage: "insufficient"` verdict is the first-class result for
 * that case, not a low-confidence finding.
 */
export type ConfidenceLevel = "high" | "medium" | "low";

export interface FindingConfidence {
  findingId: string;
  checkId: string;
  level: ConfidenceLevel;
  /** Data-completeness / method facts that justify the level. */
  basis: string[];
  /** Missing data that would materially improve this finding's confidence. */
  wouldImprove: string[];
}

/** One failed source, with freshness/retrieval time (spec §5.5). */
export interface FailedSource {
  /** Which upstream was asked, e.g. "solana-rpc" | "coingecko" | "chart-route". */
  source: string;
  /** The field that could not be filled, e.g. "topHolders" | "poolHistory". */
  field: string;
  reason: string;
  /** ISO timestamp of the retrieval attempt; null when not recorded. */
  retrievedAt: string | null;
  /** Whether retrying later could plausibly succeed. */
  retryable: boolean;
}

/** Evidence-coverage report for a full signal run. */
export interface CoverageReport {
  coverage: VerdictCoverage;
  /** Every check attempted, in run order. */
  checks: CoverageCheck[];
  /** Ids of checks that were attempted. */
  checksAttempted: string[];
  /** Ids of checks that actually ran. */
  checksCompleted: string[];
  /** Checks that did not run, with the reason each was skipped. */
  checksSkipped: { check: string; reason: string }[];
  /** Missing data that would materially improve confidence. */
  wouldImprove: string[];
  /**
   * Per-finding confidence (spec §5.5), in the same order as the
   * run's findings. A finding's confidence names what would improve
   * it, so the presentation layer can render it beside the finding.
   */
  confidence: FindingConfidence[];
  /**
   * Failed sources / unavailable fields, with source, freshness and
   * retrieval time. Empty when the runner was given no structured
   * unavailable fields — the checksSkipped reasons still apply.
   */
  failedSources: FailedSource[];
}

export interface SignalInput {
  token: TokenData;
  chart: ChartPoint[];
  onchain: OnChainInfo;
  series?: ExtraSeries;
  /**
   * Structured unavailable fields from the data layer, when the
   * caller has them. The runner surfaces them as `failedSources`
   * (source/freshness/retrieval time) in the coverage report.
   * Absent = the runner knows only the per-check skip reasons.
   */
  unavailableFields?: UnavailableField[];
}
