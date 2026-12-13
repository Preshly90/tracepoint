/**
 * Solana mainnet reads via raw JSON-RPC fetch — no @solana/web3.js,
 * no new dependency.
 *
 * - RPC endpoints, in try order: `SOLANA_RPC_URL` when set (a dedicated
 *   endpoint, e.g. Helius — server-side only, set in Vercel, never
 *   committed), then the free public endpoints
 *   https://api.mainnet-beta.solana.com and
 *   https://solana-rpc.publicnode.com as fallback. The public
 *   endpoints 403 some calls from Vercel, so a 403 from one endpoint
 *   falls through to the next, same as transport failure or 5xx/429.
 *   JSON-RPC application errors are NOT retried on the fallback
 *   (the answer would be the same).
 * - Mint-account layout is parsed by hand (82-byte SPL Token mint):
 *   mint-authority option (u32) + pubkey (32), supply (u64),
 *   decimals (u8), is-initialized (u8), freeze-authority option (u32)
 *   + pubkey (32).
 * - Missing accounts / data are typed errors, never zeros.
 */

import bs58 from "bs58";
import type {
  AuthorityState,
  HolderInfo,
  OnChainInfo,
  SourceRef,
  TokenAccountInfo,
} from "./types";
import {
  activeAuthority,
  revokedAuthority,
} from "./types";

export type SolanaErrorKind =
  | "not-found"
  | "unavailable"
  | "invalid-address"
  | "unsupported-account"
  | "timeout"
  | "malformed-response";

export class SolanaError extends Error {
  kind: SolanaErrorKind;
  status: number;
  source = "solana-rpc";

  constructor(kind: SolanaErrorKind, status: number, message: string) {
    super(message);
    this.name = "SolanaError";
    this.kind = kind;
    this.status = status;
  }
}

const PUBLIC_RPC_ENDPOINTS = [
  "https://api.mainnet-beta.solana.com",
  "https://solana-rpc.publicnode.com",
];

/**
 * RPC endpoints in try order. A dedicated endpoint configured via
 * `SOLANA_RPC_URL` (server-side only — never `NEXT_PUBLIC_`, never
 * committed) is tried first; the free public endpoints remain as
 * fallback. Read per call so tests (and a redeploy) can change it
 * without a module reload. Empty values are dropped.
 */
function getRpcEndpoints(): string[] {
  const configured = process.env.SOLANA_RPC_URL?.trim();
  const endpoints = configured
    ? [configured, ...PUBLIC_RPC_ENDPOINTS]
    : [...PUBLIC_RPC_ENDPOINTS];
  return endpoints.filter((e) => e.length > 0);
}

/** Base58, 32–44 chars — same shape the search UI already accepts. */
export const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isBase58Address(value: string): boolean {
  return BASE58_RE.test(value);
}

/**
 * Strict Solana public-key validation: decode base58 and confirm the
 * decoded key is exactly 32 bytes. A 32–44 char base58 string that
 * does not decode to 32 bytes is NOT a valid public key — the RPC
 * would reject it, so it is rejected here first.
 */
export function isValidPublicKey(value: string): boolean {
  if (!BASE58_RE.test(value)) return false;
  try {
    return bs58.decode(value).length === 32;
  } catch {
    return false;
  }
}

/**
 * Strict transaction-signature validation: base58 that decodes to
 * exactly 64 bytes. Checked before any RPC call so a mistyped or
 * truncated signature is a clean 400, not an upstream lookup.
 */
export function isValidSignature(value: string): boolean {
  if (value.length === 0 || value.length > 128) return false;
  if (!/^[1-9A-HJ-NP-Za-km-z]+$/.test(value)) return false;
  try {
    return bs58.decode(value).length === 64;
  } catch {
    return false;
  }
}

/** Canonical SPL Token program. */
export const SPL_TOKEN_PROGRAM_ID =
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
/** Canonical Token-2022 program. */
export const TOKEN_2022_PROGRAM_ID =
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

/** True only for the two token programs whose mint layout we parse. */
export function isSupportedMintProgram(owner: string): boolean {
  return owner === SPL_TOKEN_PROGRAM_ID || owner === TOKEN_2022_PROGRAM_ID;
}

export function solscanTokenSource(address: string): SourceRef {
  return {
    label: "Solana RPC (via Solscan)",
    url: `https://solscan.io/token/${address}`,
  };
}

const BASE58_ALPHABET =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Encode raw bytes as base58 (for mint/freeze authority pubkeys). */
export function base58Encode(bytes: Uint8Array): string {
  let leadingZeros = 0;
  while (leadingZeros < bytes.length && bytes[leadingZeros] === 0) {
    leadingZeros++;
  }
  let n = BigInt(0);
  for (const b of bytes) n = (n << BigInt(8)) | BigInt(b);
  let out = "";
  while (n > BigInt(0)) {
    const mod = n % BigInt(58);
    n /= BigInt(58);
    out = BASE58_ALPHABET[Number(mod)] + out;
  }
  return "1".repeat(leadingZeros) + out;
}

/** Parsed SPL Token mint account. */
export interface MintInfo {
  mintAuthority: string | null;
  freezeAuthority: string | null;
  /** Raw supply in base units. */
  supply: string;
  decimals: number;
  isInitialized: boolean;
  /**
   * Owning token program, verified by `getMintInfo` against the
   * canonical SPL Token / Token-2022 program IDs. Null when the info
   * came from a bare layout parse with no owner evidence.
   */
  programId: string | null;
}

/**
 * Parse the 82-byte SPL Token mint account layout.
 * Returns null when the data is not a mint account. The authority
 * option fields must be exactly 0 (revoked) or 1 (active) and the
 * initialized flag exactly 0 or 1; any other value is malformed data,
 * not a revoked authority — it also returns null, so a corrupt read
 * is never rendered as "revoked".
 */
export function parseMintAccount(data: Uint8Array): MintInfo | null {
  if (data.length < 82) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const mintAuthorityOption = view.getUint32(0, true);
  const freezeAuthorityOption = view.getUint32(46, true);
  const initializedFlag = view.getUint8(45);
  if (
    (mintAuthorityOption !== 0 && mintAuthorityOption !== 1) ||
    (freezeAuthorityOption !== 0 && freezeAuthorityOption !== 1) ||
    (initializedFlag !== 0 && initializedFlag !== 1)
  ) {
    return null;
  }
  const supply = view.getBigUint64(36, true);
  return {
    mintAuthority:
      mintAuthorityOption === 1
        ? base58Encode(data.slice(4, 36))
        : null,
    freezeAuthority:
      freezeAuthorityOption === 1
        ? base58Encode(data.slice(50, 82))
        : null,
    supply: supply.toString(),
    decimals: view.getUint8(44),
    isInitialized: initializedFlag === 1,
    programId: null,
  };
}

interface RpcResponse<T> {
  jsonrpc?: string;
  result?: T;
  error?: { code?: number; message?: string };
}

async function rpcCall<T>(
  method: string,
  params: unknown[],
): Promise<T> {
  let lastError: Error | null = null;
  let lastFailure: "timeout" | "malformed-response" | null = null;
  for (const endpoint of getRpcEndpoints()) {
    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        cache: "no-store",
        // A hung endpoint must fail fast so the fallback is tried.
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      const timedOut =
        err instanceof Error &&
        (err.name === "TimeoutError" || err.name === "AbortError");
      lastFailure = timedOut ? "timeout" : null;
      lastError = err instanceof Error ? err : new Error("network error");
      continue; // transport failure: try the fallback endpoint
    }
    if (res.status === 403 || res.status === 429 || res.status >= 500) {
      lastFailure = null;
      lastError = new Error(`Solana RPC HTTP ${res.status}`);
      continue; // try the next endpoint (public endpoints 403 from Vercel)
    }
    if (!res.ok) {
      throw new SolanaError(
        "unavailable",
        502,
        `Solana RPC returned HTTP ${res.status}.`,
      );
    }
    let body: RpcResponse<T>;
    try {
      body = (await res.json()) as RpcResponse<T>;
    } catch {
      // A 200 with a non-JSON body is a malformed provider response;
      // try the next endpoint before giving up.
      lastFailure = "malformed-response";
      lastError = new Error("Solana RPC returned a malformed (non-JSON) response.");
      continue;
    }
    if (body.error) {
      // Per-method rate limiting on the public endpoints arrives as a
      // JSON-RPC error with HTTP 200 — retry it on the next endpoint.
      if (body.error.code === 429) {
        lastFailure = null;
        lastError = new Error(
          `Solana RPC rate-limited: ${body.error.message ?? "too many requests"}`,
        );
        continue;
      }
      throw new SolanaError(
        "unavailable",
        502,
        `Solana RPC error: ${body.error.message ?? "unknown error"}`,
      );
    }
    if (body.result === undefined) {
      throw new SolanaError(
        "malformed-response",
        502,
        "Solana RPC returned no result.",
      );
    }
    return body.result;
  }
  if (lastFailure === "timeout") {
    throw new SolanaError(
      "timeout",
      504,
      `Solana RPC timed out on every endpoint: ${lastError?.message ?? "unknown error"}`,
    );
  }
  if (lastFailure === "malformed-response") {
    throw new SolanaError(
      "malformed-response",
      502,
      lastError?.message ?? "Solana RPC returned a malformed response.",
    );
  }
  throw new SolanaError(
    "unavailable",
    502,
    `Solana RPC unreachable: ${lastError?.message ?? "unknown error"}`,
  );
}

/**
 * Shared Solana JSON-RPC call with endpoint fall-through. Exported
 * for sibling modules (classification, transaction reconstruction)
 * so endpoint order and failure handling stay in one place.
 */
export async function solanaRpcCall<T>(
  method: string,
  params: unknown[],
): Promise<T> {
  return rpcCall<T>(method, params);
}

function assertAddress(address: string): void {
  if (!isValidPublicKey(address)) {
    throw new SolanaError(
      "invalid-address",
      400,
      "Not a valid Solana address (base58 public key, exactly 32 bytes when decoded).",
    );
  }
}

export interface TokenSupply {
  amount: string;
  decimals: number;
  uiAmount: number | null;
  uiAmountString: string | null;
}

interface GetTokenSupplyResult {
  value?: {
    amount?: unknown;
    decimals?: unknown;
    uiAmount?: unknown;
    uiAmountString?: unknown;
  };
}

/** Total supply of a token mint, from the chain. */
export async function getTokenSupply(
  address: string,
): Promise<TokenSupply> {
  assertAddress(address);
  const result = await rpcCall<GetTokenSupplyResult>("getTokenSupply", [
    address,
  ]);
  const v = result.value;
  if (!v || typeof v.amount !== "string") {
    throw new SolanaError(
      "not-found",
      404,
      "No token supply found for this address on Solana.",
    );
  }
  return {
    amount: v.amount,
    decimals: typeof v.decimals === "number" ? v.decimals : 0,
    uiAmount: typeof v.uiAmount === "number" ? v.uiAmount : null,
    uiAmountString:
      typeof v.uiAmountString === "string" ? v.uiAmountString : null,
  };
}

interface GetAccountInfoResult {
  value?: {
    data?: [string, string] | null;
    owner?: unknown;
    executable?: unknown;
    lamports?: unknown;
  } | null;
}

/**
 * Mint / freeze authority for a token mint. The account's owning
 * program is captured from `getAccountInfo` and validated BEFORE the
 * layout is parsed: only the canonical SPL Token and Token-2022
 * programs are accepted, so a mint-shaped byte layout owned by some
 * other program is never accepted as a genuine mint. Throws
 * `not-found` when the address has no account on Solana, and
 * `unsupported-account` when the account exists but is not a
 * supported token mint.
 */
export async function getMintInfo(address: string): Promise<MintInfo> {
  assertAddress(address);
  const result = await rpcCall<GetAccountInfoResult>("getAccountInfo", [
    address,
    { encoding: "base64" },
  ]);
  const account = result.value;
  if (!account) {
    throw new SolanaError(
      "not-found",
      404,
      "No account found for this address on Solana.",
    );
  }
  const owner = typeof account.owner === "string" ? account.owner : null;
  if (owner === null || !isSupportedMintProgram(owner)) {
    throw new SolanaError(
      "unsupported-account",
      422,
      owner === null
        ? "This account's owning program could not be verified, so it cannot be accepted as a token mint."
        : `This account is owned by program ${owner}, not the SPL Token or Token-2022 program, so it is not a supported token mint.`,
    );
  }
  const encoded = account.data?.[0];
  if (!encoded) {
    throw new SolanaError(
      "unsupported-account",
      422,
      "This token-program account carries no mint data.",
    );
  }
  const bytes = Buffer.from(encoded, "base64");
  const mint = parseMintAccount(bytes);
  if (!mint) {
    throw new SolanaError(
      "unsupported-account",
      422,
      "This token-program account does not parse as a mint (truncated data or malformed option/initialized flags).",
    );
  }
  return { ...mint, programId: owner };
}

export interface LargestAccount {
  address: string;
  amount: string;
  uiAmount: number | null;
  decimals: number;
}

interface GetLargestAccountsResult {
  value?: Array<{
    address?: unknown;
    amount?: unknown;
    uiAmount?: unknown;
    decimals?: unknown;
  }>;
}

/** Largest token accounts (holders), biggest first. */
export async function getTokenLargestAccounts(
  address: string,
  limit = 10,
): Promise<LargestAccount[]> {
  assertAddress(address);
  const result = await rpcCall<GetLargestAccountsResult>(
    "getTokenLargestAccounts",
    [address],
  );
  const list = Array.isArray(result.value) ? result.value : [];
  return list
    .filter((a) => typeof a.address === "string")
    .slice(0, limit)
    .map((a) => ({
      address: a.address as string,
      amount: typeof a.amount === "string" ? a.amount : "0",
      uiAmount: typeof a.uiAmount === "number" ? a.uiAmount : null,
      decimals: typeof a.decimals === "number" ? a.decimals : 0,
    }));
}

interface GetMultipleAccountsResult {
  value?: Array<
    | {
        data?:
          | {
              parsed?: { info?: { owner?: unknown }; type?: unknown };
              program?: unknown;
              space?: unknown;
            }
          | [string, string]
          | string
          | null;
        executable?: unknown;
        lamports?: unknown;
        owner?: unknown;
        rentEpoch?: unknown;
        space?: unknown;
      }
    | null
  >;
}

/**
 * Resolve the OWNER wallet of each token account. `getMultipleAccounts`
 * with `jsonParsed` encoding returns the owner in
 * `data.parsed.info.owner`; accounts where that is missing (or the
 * account is closed) fall back to a raw base64 read, where the owner
 * sits at bytes 32..64 of the SPL Token account layout. Returns a map
 * of token-account address → owner address, or null when the owner
 * could not be resolved for that account. Never throws for a single
 * bad account — unresolvable owners are null, not errors.
 */
export async function getTokenAccountOwners(
  addresses: string[],
): Promise<Map<string, string | null>> {
  const owners = new Map<string, string | null>();
  if (addresses.length === 0) return owners;

  const chunks: string[][] = [];
  for (let i = 0; i < addresses.length; i += 100) {
    chunks.push(addresses.slice(i, i + 100));
  }

  for (const chunk of chunks) {
    // Preferred path: parsed account info carries the owner directly.
    const parsed = await rpcCall<GetMultipleAccountsResult>(
      "getMultipleAccounts",
      [chunk, { encoding: "jsonParsed" }],
    );
    const needRaw: string[] = [];
    const values = Array.isArray(parsed.value) ? parsed.value : [];
    chunk.forEach((address, i) => {
      const entry = values[i];
      const data = entry?.data;
      let owner: string | null = null;
      if (data && typeof data === "object" && !Array.isArray(data)) {
        const info = data.parsed?.info;
        if (
          data.parsed?.type === "account" &&
          info &&
          typeof info.owner === "string"
        ) {
          owner = info.owner;
        }
      }
      owners.set(address, owner);
      if (owner === null) needRaw.push(address);
    });

    // Fallback path: raw layout — owner pubkey at bytes 32..64.
    if (needRaw.length > 0) {
      const raw = await rpcCall<GetMultipleAccountsResult>(
        "getMultipleAccounts",
        [needRaw, { encoding: "base64" }],
      );
      const rawValues = Array.isArray(raw.value) ? raw.value : [];
      needRaw.forEach((address, i) => {
        const entry = rawValues[i];
        const data = entry?.data;
        if (Array.isArray(data) && typeof data[0] === "string") {
          try {
            const bytes = Buffer.from(data[0], "base64");
            if (bytes.length >= 64) {
              owners.set(address, base58Encode(bytes.slice(32, 64)));
            }
          } catch {
            // Leave the owner unresolved (null).
          }
        }
      });
    }
  }
  return owners;
}

/**
 * True when an RPC failure message means the provider cannot enumerate
 * largest accounts for this mint at all — the known mega-token case
 * (USDC, wSOL: Helius answers "too many accounts requested"). Such a
 * failure is an explicit unavailable reason, never an empty list.
 */
export function isLargestAccountsLimitError(message: string): boolean {
  return /too many accounts/i.test(message) || /largest accounts/i.test(message);
}

/** Share of supply in percent, computed with BigInt — no float loss. */
export function sharePercentRaw(
  amount: string,
  totalSupplyRaw: string,
): number | null {
  let amountBig: bigint;
  let supplyBig: bigint;
  try {
    amountBig = BigInt(amount);
    supplyBig = BigInt(totalSupplyRaw);
  } catch {
    return null;
  }
  if (supplyBig <= BigInt(0) || amountBig < BigInt(0)) return null;
  // Basis points at 4 decimal places, then scale to percent.
  const scaled = (amountBig * BigInt(1_000_000)) / supplyBig;
  return Number(scaled) / 10_000;
}

/** Add two raw base-unit amount strings exactly; falls back to the larger on malformed input. */
function addRawAmounts(a: string, b: string): string {
  try {
    return (BigInt(a) + BigInt(b)).toString();
  } catch {
    return compareRawAmounts(a, b) >= 0 ? a : b;
  }
}

/** Compare two raw base-unit amount strings: -1, 0, or 1. Malformed input compares by float. */
function compareRawAmounts(a: string, b: string): number {
  try {
    const diff = BigInt(a) - BigInt(b);
    return diff > BigInt(0) ? 1 : diff < BigInt(0) ? -1 : 0;
  } catch {
    const na = Number(a);
    const nb = Number(b);
    return na > nb ? 1 : na < nb ? -1 : 0;
  }
}

/** `getHealth` liveness check for /api/health. */
export async function getSolanaHealth(): Promise<boolean> {
  try {
    const result = await rpcCall<string>("getHealth", []);
    return result === "ok";
  } catch {
    return false;
  }
}

function sharePercent(
  uiAmount: number | null,
  totalSupplyUi: number | null,
): number | null {
  if (uiAmount === null || totalSupplyUi === null || totalSupplyUi <= 0) {
    return null;
  }
  return (uiAmount / totalSupplyUi) * 100;
}

/** Authority state from a verified mint parse (never unknown here — the parse is verified data). */
function authorityStateFromMint(address: string | null): AuthorityState {
  return address === null ? revokedAuthority() : activeAuthority(address);
}

/**
 * Full on-chain picture for a mint: supply, authorities, top holders.
 * Supply and holders are fetched after the mint account is confirmed;
 * if the holder fetch fails, the rest is still returned and the
 * failure is recorded in `topHoldersUnavailableReason` (the route
 * layer turns it into an `unavailable` entry).
 *
 * Holders are reported two ways: `topTokenAccounts` is the raw
 * largest-token-account list, and `topHolders` aggregates those
 * accounts by resolved owner wallet. Balances whose owner cannot be
 * resolved stay as individual token-account entries labelled
 * `attribution: "unattributed"` — raw concentration and
 * beneficial-owner concentration are different numbers and are never
 * conflated. Owner resolution failing never fails the whole call: the
 * holders fall back to unattributed and the reason is recorded in
 * `holderAttributionUnavailableReason`.
 */
export async function getOnChainInfo(address: string): Promise<OnChainInfo> {
  assertAddress(address);
  const mint = await getMintInfo(address);

  const [supplyRes, holdersRes] = await Promise.allSettled([
    getTokenSupply(address),
    getTokenLargestAccounts(address, 10),
  ]);

  const supply =
    supplyRes.status === "fulfilled" ? supplyRes.value : null;
  const rawHolders =
    holdersRes.status === "fulfilled" ? holdersRes.value : [];
  let topHoldersUnavailableReason: string | null = null;
  if (holdersRes.status === "rejected") {
    const rawReason =
      holdersRes.reason instanceof Error
        ? holdersRes.reason.message
        : "Top-holder data unavailable from Solana RPC.";
    topHoldersUnavailableReason = isLargestAccountsLimitError(rawReason)
      ? `Top-holder data is unavailable for this token: the RPC cannot enumerate largest accounts for very large mints such as USDC and wSOL (${rawReason}). Holder concentration could not be measured.`
      : rawReason;
  }

  const totalSupplyRaw = supply?.amount ?? mint.supply;
  const totalSupplyUi =
    supply?.uiAmount ??
    (supply
      ? Number(supply.amount) / 10 ** supply.decimals
      : Number(mint.supply) / 10 ** mint.decimals);

  // Raw largest token accounts, with BigInt-exact shares.
  const topTokenAccounts: TokenAccountInfo[] = rawHolders.map((h) => ({
    address: h.address,
    owner: null,
    amount: h.amount,
    uiAmount: h.uiAmount,
    sharePercent:
      sharePercentRaw(h.amount, totalSupplyRaw) ??
      sharePercent(h.uiAmount, totalSupplyUi),
  }));

  // Resolve owners (best effort — failure falls back to unattributed).
  let holderAttributionUnavailableReason: string | null = null;
  let owners = new Map<string, string | null>();
  if (topTokenAccounts.length > 0) {
    try {
      owners = await getTokenAccountOwners(
        topTokenAccounts.map((a) => a.address),
      );
    } catch (err) {
      holderAttributionUnavailableReason =
        err instanceof Error
          ? `Token-account owners could not be resolved: ${err.message}`
          : "Token-account owners could not be resolved.";
    }
  }
  for (const account of topTokenAccounts) {
    const owner = owners.get(account.address);
    if (owner) account.owner = owner;
  }

  // Aggregate by owner. Unattributed accounts stay separate entries.
  const byOwner = new Map<string, HolderInfo>();
  const unattributed: HolderInfo[] = [];
  for (const account of topTokenAccounts) {
    if (account.owner) {
      const existing = byOwner.get(account.owner);
      if (existing) {
        existing.amount = addRawAmounts(existing.amount, account.amount);
        existing.tokenAccounts = [
          ...(existing.tokenAccounts ?? []),
          account.address,
        ];
        existing.uiAmount =
          existing.uiAmount !== null && account.uiAmount !== null
            ? existing.uiAmount + account.uiAmount
            : null;
        existing.sharePercent =
          sharePercentRaw(existing.amount, totalSupplyRaw) ??
          sharePercent(existing.uiAmount, totalSupplyUi);
      } else {
        byOwner.set(account.owner, {
          address: account.owner,
          amount: account.amount,
          uiAmount: account.uiAmount,
          sharePercent: account.sharePercent,
          tokenAccounts: [account.address],
          attribution: "owner",
        });
      }
    } else {
      unattributed.push({
        address: account.address,
        amount: account.amount,
        uiAmount: account.uiAmount,
        sharePercent: account.sharePercent,
        tokenAccounts: [account.address],
        attribution: "unattributed",
      });
    }
  }
  // Biggest first (BigInt compare — amounts can exceed 2^53).
  const topHolders = [...byOwner.values(), ...unattributed].sort(
    (a, b) => compareRawAmounts(b.amount, a.amount),
  );

  const sumShares = (holders: { sharePercent: number | null }[]) =>
    holders.reduce<number | null>((acc, h) => {
      if (h.sharePercent === null) return acc;
      return (acc ?? 0) + h.sharePercent;
    }, null);

  const mintAuthorityState = authorityStateFromMint(mint.mintAuthority);
  const freezeAuthorityState = authorityStateFromMint(mint.freezeAuthority);

  return {
    address,
    supply: totalSupplyRaw,
    supplyUiAmount: totalSupplyUi,
    decimals: supply?.decimals ?? mint.decimals,
    mintAuthority: mint.mintAuthority,
    freezeAuthority: mint.freezeAuthority,
    mintAuthorityState,
    freezeAuthorityState,
    isInitialized: mint.isInitialized,
    topHolders,
    topTokenAccounts,
    topHoldersSharePercent: sumShares(topHolders),
    topTokenAccountsSharePercent: sumShares(topTokenAccounts),
    topHoldersUnavailableReason,
    holderAttributionUnavailableReason,
    source: solscanTokenSource(address),
  };
}
