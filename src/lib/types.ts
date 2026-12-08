/**
 * Shared types for the TRACEPOINT data layer (Milestone 2).
 *
 * Contract for the intelligence-engine agent (Milestone 3): every figure
 * that reaches the UI carries its source, and missing data is `null` plus
 * a reason — never a zero or a guess.
 */

/** A browsable source for one figure. */
export interface SourceRef {
  /** Human-readable label, e.g. "CoinGecko Onchain API". */
  label: string;
  /** Browsable URL (explorer / CoinGecko coin page / GeckoTerminal). */
  url: string;
}

export type ApiErrorKind =
  | "not-found"
  | "unavailable"
  | "bad-request"
  | "rate-limited"
  | "unauthorized"
  | "invalid-address";

/** Error body returned by every API route. */
export interface ApiErrorBody {
  kind: ApiErrorKind;
  message: string;
  /** HTTP status the client should see. */
  status: number;
  /** Which upstream produced the error, e.g. "coingecko" | "solana-rpc". */
  source?: string;
  /** Seconds to wait before retrying (rate-limit responses). */
  retryAfterSeconds?: number;
}

/**
 * Normalise any thrown error into an ApiErrorBody. Duck-types the
 * `kind`/`status` fields carried by CoinGeckoError and SolanaError so
 * this module needs no imports.
 */
export function toApiErrorBody(err: unknown): ApiErrorBody {
  if (err && typeof err === "object") {
    const e = err as {
      kind?: unknown;
      status?: unknown;
      message?: unknown;
      retryAfterSeconds?: unknown;
      source?: unknown;
    };
    const kinds: ApiErrorKind[] = [
      "not-found",
      "unavailable",
      "bad-request",
      "rate-limited",
      "unauthorized",
      "invalid-address",
    ];
    if (typeof e.kind === "string" && kinds.includes(e.kind as ApiErrorKind)) {
      return {
        kind: e.kind as ApiErrorKind,
        message:
          typeof e.message === "string" && e.message
            ? e.message
            : "Upstream request failed.",
        status: typeof e.status === "number" ? e.status : 502,
        ...(typeof e.source === "string" ? { source: e.source } : {}),
        ...(typeof e.retryAfterSeconds === "number"
          ? { retryAfterSeconds: e.retryAfterSeconds }
          : {}),
      };
    }
  }
  return {
    kind: "unavailable",
    message: err instanceof Error ? err.message : "Unexpected server error.",
    status: 502,
  };
}

/** Identity of a token, as resolved from an address or ticker. */
export interface ResolvedToken {
  /** Solana mint address (base58). */
  address: string;
  name: string;
  symbol: string;
  /** CoinGecko coin id, when the token is listed on CoinGecko. */
  coingeckoCoinId: string | null;
}

/**
 * Token identity + on-chain market figures from CoinGecko's onchain
 * endpoint. All figures nullable: a missing field is reported, not
 * invented.
 */
export interface TokenData {
  address: string;
  name: string;
  symbol: string;
  decimals: number | null;
  /** Human-readable total supply (normalised by decimals). */
  totalSupply: number | null;
  /** Raw total-supply string exactly as CoinGecko returned it. */
  totalSupplyRaw: string | null;
  priceUsd: number | null;
  marketCapUsd: number | null;
  fdvUsd: number | null;
  /** Total liquidity reserves across pools, USD. */
  totalReserveUsd: number | null;
  coingeckoCoinId: string | null;
  imageUrl: string | null;
  source: SourceRef;
}

/** Market figures from CoinGecko `/coins/{id}` (market_data). */
export interface MarketData {
  coinId: string;
  priceUsd: number | null;
  marketCapUsd: number | null;
  totalVolumeUsd24h: number | null;
  priceChange24hPct: number | null;
  priceChange7dPct: number | null;
  priceChange30dPct: number | null;
  /** ISO timestamp of the market-data snapshot. */
  lastUpdated: string | null;
  source: SourceRef;
}

/** One point of a price history series. */
export interface ChartPoint {
  /** Unix epoch milliseconds. */
  timestamp: number;
  priceUsd: number;
}

/** One top holder, from Solana `getTokenLargestAccounts`. */
export interface HolderInfo {
  /** Owner wallet address (base58). */
  address: string;
  /** Raw token amount (base units, as a string). */
  amount: string;
  /** Human-readable amount (divided by decimals). */
  uiAmount: number | null;
  /** Share of total supply, percent (0–100). Null when supply unknown. */
  sharePercent: number | null;
}

/**
 * On-chain facts read directly from Solana mainnet via JSON-RPC:
 * supply, mint/freeze authority, top holders.
 */
export interface OnChainInfo {
  address: string;
  /** Raw total supply (base units, as a string). */
  supply: string | null;
  supplyUiAmount: number | null;
  decimals: number | null;
  /** Mint authority address, or null when the mint authority is revoked. */
  mintAuthority: string | null;
  /** Freeze authority address, or null when the freeze authority is revoked. */
  freezeAuthority: string | null;
  isInitialized: boolean | null;
  topHolders: HolderInfo[];
  /** Combined share of the top holders, percent. Null when uncomputable. */
  topHoldersSharePercent: number | null;
  /**
   * Why the top-holder list is empty, when it could not be fetched
   * (e.g. the public RPC rate-limited `getTokenLargestAccounts`).
   * Null when holders were fetched successfully.
   */
  topHoldersUnavailableReason: string | null;
  source: SourceRef;
}

/** One field that could not be filled, with the honest reason. */
export interface UnavailableField {
  field: string;
  reason: string;
}

/**
 * Combined response of `GET /api/token?query=`.
 * `market` / `onChain` are null when their source failed; see
 * `unavailable` for why. `token` is always present on a 200.
 */
export interface TokenOverview {
  token: TokenData;
  market: MarketData | null;
  onChain: OnChainInfo | null;
  unavailable: UnavailableField[];
  fetchedAt: string;
  attribution: string;
}

/** Response of `GET /api/chart?address=&days=`. */
export interface ChartResponse {
  address: string;
  coinId: string;
  days: number;
  points: ChartPoint[];
  source: SourceRef;
  fetchedAt: string;
  attribution: string;
}

/** One sourced figure for the evidence panel. */
export interface EvidenceItem {
  label: string;
  /** Machine-readable value (number as string, address, or null). */
  value: string | null;
  /** Display string, e.g. "$1.00" or "Revoked". */
  displayValue: string;
  source: SourceRef;
  /** Extra context, e.g. what the figure means. */
  note?: string;
}

/** Response of `GET /api/evidence?address=`. */
export interface EvidenceResponse {
  address: string;
  token: { name: string; symbol: string };
  items: EvidenceItem[];
  unavailable: UnavailableField[];
  fetchedAt: string;
  attribution: string;
}
