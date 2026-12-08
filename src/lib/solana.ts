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

import type { HolderInfo, OnChainInfo, SourceRef } from "./types";

export type SolanaErrorKind = "not-found" | "unavailable" | "invalid-address";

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
}

/**
 * Parse the 82-byte SPL Token mint account layout.
 * Returns null when the data is not a mint account.
 */
export function parseMintAccount(data: Uint8Array): MintInfo | null {
  if (data.length < 82) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const mintAuthorityOption = view.getUint32(0, true);
  const freezeAuthorityOption = view.getUint32(46, true);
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
    isInitialized: view.getUint8(45) === 1,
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
      lastError = err instanceof Error ? err : new Error("network error");
      continue; // transport failure: try the fallback endpoint
    }
    if (res.status === 403 || res.status === 429 || res.status >= 500) {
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
    const body = (await res.json()) as RpcResponse<T>;
    if (body.error) {
      // Per-method rate limiting on the public endpoints arrives as a
      // JSON-RPC error with HTTP 200 — retry it on the next endpoint.
      if (body.error.code === 429) {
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
        "unavailable",
        502,
        "Solana RPC returned no result.",
      );
    }
    return body.result;
  }
  throw new SolanaError(
    "unavailable",
    502,
    `Solana RPC unreachable: ${lastError?.message ?? "unknown error"}`,
  );
}

function assertAddress(address: string): void {
  if (!isBase58Address(address)) {
    throw new SolanaError(
      "invalid-address",
      400,
      "Not a valid Solana address (base58, 32–44 characters).",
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
  } | null;
}

/**
 * Mint / freeze authority for a token mint. Throws `not-found` when
 * the address has no account on Solana.
 */
export async function getMintInfo(address: string): Promise<MintInfo> {
  assertAddress(address);
  const result = await rpcCall<GetAccountInfoResult>("getAccountInfo", [
    address,
    { encoding: "base64" },
  ]);
  const encoded = result.value?.data?.[0];
  if (!encoded) {
    throw new SolanaError(
      "not-found",
      404,
      "No account found for this address on Solana.",
    );
  }
  const bytes = Buffer.from(encoded, "base64");
  const mint = parseMintAccount(bytes);
  if (!mint) {
    throw new SolanaError(
      "not-found",
      404,
      "This account is not a token mint.",
    );
  }
  return mint;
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

/**
 * Full on-chain picture for a mint: supply, authorities, top holders.
 * Supply and holders are fetched after the mint account is confirmed;
 * if the holder fetch fails, the rest is still returned and the
 * failure is recorded in `topHoldersUnavailableReason` (the route
 * layer turns it into an `unavailable` entry).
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
  const topHoldersUnavailableReason =
    holdersRes.status === "rejected"
      ? holdersRes.reason instanceof Error
        ? holdersRes.reason.message
        : "Top-holder data unavailable from Solana RPC."
      : null;

  const totalSupplyUi =
    supply?.uiAmount ??
    (supply
      ? Number(supply.amount) / 10 ** supply.decimals
      : Number(mint.supply) / 10 ** mint.decimals);
  const holders: HolderInfo[] = rawHolders.map((h) => ({
    address: h.address,
    amount: h.amount,
    uiAmount: h.uiAmount,
    sharePercent: sharePercent(h.uiAmount, totalSupplyUi),
  }));
  const topShare = holders.reduce<number | null>((acc, h) => {
    if (h.sharePercent === null) return acc;
    return (acc ?? 0) + h.sharePercent;
  }, null);

  return {
    address,
    supply: supply?.amount ?? mint.supply,
    supplyUiAmount: totalSupplyUi,
    decimals: supply?.decimals ?? mint.decimals,
    mintAuthority: mint.mintAuthority,
    freezeAuthority: mint.freezeAuthority,
    isInitialized: mint.isInitialized,
    topHolders: holders,
    topHoldersSharePercent: topShare,
    topHoldersUnavailableReason,
    source: solscanTokenSource(address),
  };
}
