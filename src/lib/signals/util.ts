/** Small pure helpers shared by the signal detectors. No I/O, no dates. */

/** Median of a non-empty number array. Returns null for an empty array. */
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Percentage change from `from` to `to`. Null when `from` is 0/missing. */
export function pctChange(from: number | null | undefined, to: number | null | undefined): number | null {
  if (from == null || to == null || from === 0) return null;
  return ((to - from) / Math.abs(from)) * 100;
}

/** USD formatting: $1,234.56 / $1.23M / $4.20B. Null-safe. */
export function fmtUsd(value: number | null | undefined, digits = 2): string {
  if (value == null || !Number.isFinite(value)) return "unavailable";
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  if (abs >= 1_000_000_000) return `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${abs.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
  return `${sign}$${abs.toFixed(digits)}`;
}

/** Percentage formatting with sign, e.g. +38.2% / -12.0%. Null-safe. */
export function fmtPct(value: number | null | undefined, digits = 1): string {
  if (value == null || !Number.isFinite(value)) return "unavailable";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(digits)}%`;
}

/** Compact number formatting, e.g. 1.23M / 4,200. Null-safe. */
export function fmtNum(value: number | null | undefined, digits = 2): string {
  if (value == null || !Number.isFinite(value)) return "unavailable";
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(digits)}B`;
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(digits)}M`;
  if (abs >= 1_000) return value.toLocaleString("en-US", { maximumFractionDigits: 0 });
  return value.toFixed(digits);
}

/**
 * Parse a raw token-supply string (base units) into whole tokens.
 * Returns null when the string is missing, unparseable, or decimals are
 * unknown — never guesses.
 */
export function supplyToTokens(totalSupply: string | null, decimals: number | null): number | null {
  if (totalSupply == null || decimals == null) return null;
  let raw: bigint;
  try {
    raw = BigInt(totalSupply);
  } catch {
    return null;
  }
  if (raw < BigInt(0)) return null;
  return Number(raw) / 10 ** decimals;
}
