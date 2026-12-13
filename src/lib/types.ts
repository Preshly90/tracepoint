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
  | "invalid-address"
  | "unsupported-account"
  | "timeout"
  | "malformed-response";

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
      "unsupported-account",
      "timeout",
      "malformed-response",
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
  /**
   * Owner wallet address when the token-account owner could be
   * resolved, otherwise the token account address itself (see
   * `attribution`). Never assume this is a wallet without checking
   * `attribution`.
   */
  address: string;
  /** Raw token amount (base units, as a string). */
  amount: string;
  /** Human-readable amount (divided by decimals). */
  uiAmount: number | null;
  /** Share of total supply, percent (0–100). Null when supply unknown. */
  sharePercent: number | null;
  /**
   * Token account addresses aggregated into this entry. Present when
   * the entry is an owner aggregation (one owner, several accounts).
   */
  tokenAccounts?: string[];
  /**
   * "owner" when `address` is the resolved beneficial-owner wallet;
   * "unattributed" when the owner could not be resolved and `address`
   * is a raw token account. Absent on legacy payloads — treat those
   * as unattributed, never as verified owners.
   */
  attribution?: "owner" | "unattributed";
}

/** One raw largest token account, before owner aggregation. */
export interface TokenAccountInfo {
  /** Token account address. */
  address: string;
  /** Owner wallet address when resolved, null when it could not be. */
  owner: string | null;
  /** Raw token amount (base units, as a string). */
  amount: string;
  /** Human-readable amount (divided by decimals). */
  uiAmount: number | null;
  /** Share of total supply, percent (0–100). Null when supply unknown. */
  sharePercent: number | null;
}

/**
 * Explicit mint/freeze authority state. A failed or missing RPC read
 * is `unknown` — never `revoked`. Only a verified null authority
 * (the mint account's option field is 0) is `revoked`.
 */
export type AuthorityState =
  | { status: "active"; address: string }
  | { status: "revoked" }
  | { status: "unknown"; reason: string };

/** Verified-active authority. */
export function activeAuthority(address: string): AuthorityState {
  return { status: "active", address };
}

/** Verified-revoked authority (the mint account stores a null authority). */
export function revokedAuthority(): AuthorityState {
  return { status: "revoked" };
}

/** Authority state could not be verified (RPC failed / not fetched / malformed). */
export function unknownAuthority(reason: string): AuthorityState {
  return { status: "unknown", reason };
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
  /**
   * DERIVED legacy field: the authority address when the authority is
   * verified active, otherwise null. Null here does NOT mean revoked —
   * it also covers `unknown`. Always read `mintAuthorityState` /
   * `freezeAuthorityState` for the real state; this field exists only
   * so older readers keep compiling.
   */
  mintAuthority: string | null;
  /** Same derived-field warning as `mintAuthority`. */
  freezeAuthority: string | null;
  /** Authoritative mint-authority state: active, revoked, or unknown. */
  mintAuthorityState: AuthorityState;
  /** Authoritative freeze-authority state: active, revoked, or unknown. */
  freezeAuthorityState: AuthorityState;
  isInitialized: boolean | null;
  /**
   * Top holders aggregated by beneficial owner where the owner could
   * be resolved. Entries whose owner could not be resolved stay as
   * individual token accounts with `attribution: "unattributed"`.
   */
  topHolders: HolderInfo[];
  /** Raw largest token accounts, unaggregated. */
  topTokenAccounts: TokenAccountInfo[];
  /** Combined share of the top holders (owner-aggregated), percent. Null when uncomputable. */
  topHoldersSharePercent: number | null;
  /** Combined share of the raw top token accounts, percent. Null when uncomputable. */
  topTokenAccountsSharePercent: number | null;
  /**
   * Why the top-holder list is empty, when it could not be fetched
   * (e.g. the public RPC rate-limited `getTokenLargestAccounts`).
   * Null when holders were fetched successfully.
   */
  topHoldersUnavailableReason: string | null;
  /**
   * Why token-account owners could not be resolved, when holder
   * attribution fell back to raw token accounts. Null when owners
   * were resolved (or there were no holders to resolve).
   */
  holderAttributionUnavailableReason: string | null;
  source: SourceRef;
}

/**
 * One field that could not be filled, with the honest reason — kept
 * end to end, never flattened to a bare string. `retrievedAt` is the
 * time TRACEPOINT attempted the retrieval; `retryable` says whether
 * retrying later could plausibly succeed (false for "no linked
 * CoinGecko coin" / "account does not exist").
 */
export interface UnavailableField {
  field: string;
  /** Which upstream was asked, e.g. "solana-rpc" | "coingecko" | "token-route". */
  source: string;
  reason: string;
  /** ISO timestamp of the retrieval attempt. */
  retrievedAt: string;
  retryable: boolean;
}

/** Build an UnavailableField, stamping the retrieval time. */
export function makeUnavailableField(
  field: string,
  source: string,
  reason: string,
  retryable: boolean,
  retrievedAt: string = new Date().toISOString(),
): UnavailableField {
  return { field, source, reason, retrievedAt, retryable };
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
  /**
   * Provider that produced this figure (roadmap §3.4), e.g.
   * "coingecko-onchain" | "solana-rpc". Absent on legacy payloads.
   */
  provider?: string;
  /** ISO retrieval time for this item. Absent on legacy payloads. */
  retrievedAt?: string;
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
