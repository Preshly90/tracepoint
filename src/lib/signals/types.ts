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
}

export interface OnChainInfo {
  mintAuthority: string | null;
  freezeAuthority: string | null;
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
}

export interface SignalInput {
  token: TokenData;
  chart: ChartPoint[];
  onchain: OnChainInfo;
  series?: ExtraSeries;
}
