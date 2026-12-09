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

import type { AuthorityState } from "../types";

export type { AuthorityState } from "../types";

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
}

/** Optional extra series the chart route may supply. Absent = unavailable. */
export interface ExtraSeries {
  volume?: SeriesPoint[];
  liquidity?: SeriesPoint[];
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

/** One check's coverage outcome. */
export interface CoverageCheck {
  checkId: string;
  ran: boolean;
  /** Why the check did not run (only when `ran` is false). */
  skippedReason?: string;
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
}

export interface SignalInput {
  token: TokenData;
  chart: ChartPoint[];
  onchain: OnChainInfo;
  series?: ExtraSeries;
}
