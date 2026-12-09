/**
 * Solana address classification engine (spec §3).
 *
 * Given a base58 address, classify it as a wallet / system account, an
 * executable program, an SPL Token or Token-2022 mint, a token account /
 * associated token account, a program-derived account (PDA), or unknown.
 *
 * Rules, per the spec:
 * - Base58 is decoded and confirmed to be exactly 32 bytes BEFORE any
 *   RPC call. An invalid key returns `unknown` with a reason and makes
 *   no RPC call.
 * - Classification is based on account metadata and program ownership
 *   (executable flag, owner program, lamports, raw data) — never on
 *   visual patterns in the address.
 * - A program account (executable) is different from an account OWNED
 *   by a program: token accounts are token-program-owned but are not
 *   contracts.
 * - SPL Token and Token-2022 mint/account layouts are parsed with the
 *   maintained `@solana/spl-token` library (`unpackMint` /
 *   `unpackAccount`), not manual offsets.
 * - PDA status is NEVER inferred merely from being off-curve. It is
 *   only claimed when derivation evidence supports it: an associated
 *   token account (address re-derived from owner + mint under the
 *   associated-token program) or a Metaplex metadata account (address
 *   re-derived from the mint under the metadata program).
 * - RPC errors, missing accounts and unsupported layouts are explicit
 *   `unknown` states with reasons — never a guess.
 *
 * The RPC client here mirrors `src/lib/solana.ts` (dedicated endpoint
 * via `SOLANA_RPC_URL` first, then the public endpoints, with 403 /
 * 429 / 5xx / transport fall-through). `solana.ts` is read-only for
 * this workstream and does not export its RPC helper, so the minimal
 * `getAccountInfo` client lives here; a follow-up should export one
 * shared helper from `solana.ts` and use it from both modules.
 */

import { PublicKey } from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  unpackAccount,
  unpackMint,
} from "@solana/spl-token";
import { SolanaError, base58Encode } from "./solana";

export const SYSTEM_PROGRAM_ID =
  "11111111111111111111111111111111";
export const METAPLEX_METADATA_PROGRAM_ID =
  "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";

/** RPC cluster every classification is read from. */
export const CLASSIFICATION_CLUSTER = "mainnet-beta" as const;

export type AddressClass =
  | "wallet"
  | "program"
  | "spl-mint"
  | "token-2022-mint"
  | "token-account"
  | "pda"
  | "unknown";

/** Human-readable label for each class (en-GB). */
export const CLASS_LABELS: Record<AddressClass, string> = {
  wallet: "Wallet / system account",
  program: "Program / smart contract",
  "spl-mint": "Token mint (SPL Token)",
  "token-2022-mint": "Token mint (Token-2022)",
  "token-account": "Token account",
  pda: "Program-derived account (PDA)",
  unknown: "Unknown / unclassified",
};

/** Evidence behind a classification. Null fields were not observed. */
export interface ClassificationEvidence {
  executable: boolean | null;
  /** Owner program address, or null when no account was observed. */
  owner: string | null;
  lamports: number | null;
  /** Raw account data length in bytes. */
  dataLength: number | null;
  /** Which token program owns the account, when relevant. */
  tokenProgram: "spl-token" | "token-2022" | null;
  /** Mint decimals, for mint accounts. */
  decimals?: number | null;
  /** Raw mint supply in base units, for mint accounts. */
  supply?: string | null;
  /** Mint address resolved from a token account (or a PDA's mint). */
  mint?: string | null;
  /** Owner wallet resolved from a token account. */
  tokenAccountOwner?: string | null;
  /** True when the address re-derives as the associated token account. */
  isAssociatedTokenAccount?: boolean;
  /** Controlling program for a PDA, when derivation evidence supports it. */
  controllingProgram?: string | null;
}

export interface ClassificationResult {
  address: string;
  class: AddressClass;
  reason: string;
  evidence: ClassificationEvidence;
  cluster: typeof CLASSIFICATION_CLUSTER;
  /** ISO timestamp of the classification (retrieval time). */
  fetchedAt: string;
}

export interface ClassifyOptions {
  /** Per-endpoint RPC timeout in ms (default 15_000, as in solana.ts). */
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 15_000;

const PUBLIC_RPC_ENDPOINTS = [
  "https://api.mainnet-beta.solana.com",
  "https://solana-rpc.publicnode.com",
];

function getRpcEndpoints(): string[] {
  const configured = process.env.SOLANA_RPC_URL?.trim();
  const endpoints = configured
    ? [configured, ...PUBLIC_RPC_ENDPOINTS]
    : [...PUBLIC_RPC_ENDPOINTS];
  return endpoints.filter((e) => e.length > 0);
}

/** Short human label for a well-known program, for readable reasons. */
function programLabel(programId: string): string {
  switch (programId) {
    case SYSTEM_PROGRAM_ID:
      return "the System program";
    case TOKEN_PROGRAM_ID.toBase58():
      return "the SPL Token program";
    case TOKEN_2022_PROGRAM_ID.toBase58():
      return "the Token-2022 program";
    case ASSOCIATED_TOKEN_PROGRAM_ID.toBase58():
      return "the Associated Token program";
    case METAPLEX_METADATA_PROGRAM_ID:
      return "the Metaplex metadata program";
    default:
      return `program ${programId}`;
  }
}

interface RpcResponse<T> {
  jsonrpc?: string;
  result?: T;
  error?: { code?: number; message?: string };
}

interface GetAccountInfoResult {
  value?: {
    lamports?: unknown;
    owner?: unknown;
    executable?: unknown;
    data?: [string, string] | null;
  } | null;
}

/**
 * Minimal `getAccountInfo` client with the same endpoint order and
 * fall-through behaviour as `src/lib/solana.ts`. Throws `SolanaError`
 * (`unavailable`) when every endpoint fails.
 */
async function fetchAccountInfo(
  address: string,
  timeoutMs: number,
): Promise<GetAccountInfoResult["value"]> {
  let lastError: Error | null = null;
  let timedOut = false;
  for (const endpoint of getRpcEndpoints()) {
    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "getAccountInfo",
          params: [address, { encoding: "base64" }],
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      if (
        err instanceof Error &&
        (err.name === "TimeoutError" || err.name === "AbortError")
      ) {
        timedOut = true;
      }
      lastError = err instanceof Error ? err : new Error("network error");
      continue;
    }
    if (res.status === 403 || res.status === 429 || res.status >= 500) {
      lastError = new Error(`Solana RPC HTTP ${res.status}`);
      continue;
    }
    if (!res.ok) {
      throw new SolanaError(
        "unavailable",
        502,
        `Solana RPC returned HTTP ${res.status}.`,
      );
    }
    const body = (await res.json()) as RpcResponse<GetAccountInfoResult>;
    if (body.error) {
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
    return body.result.value;
  }
  throw new SolanaError(
    "unavailable",
    502,
    timedOut
      ? `Solana RPC request timed out after ${timeoutMs}ms on every endpoint (${lastError?.message ?? "unknown error"}).`
      : `Solana RPC unreachable: ${lastError?.message ?? "unknown error"}`,
  );
}

function unknownResult(
  address: string,
  reason: string,
  evidence: Partial<ClassificationEvidence> = {},
): ClassificationResult {
  return {
    address,
    class: "unknown",
    reason,
    evidence: {
      executable: null,
      owner: null,
      lamports: null,
      dataLength: null,
      tokenProgram: null,
      ...evidence,
    },
    cluster: CLASSIFICATION_CLUSTER,
    fetchedAt: new Date().toISOString(),
  };
}

function baseEvidence(
  value: NonNullable<GetAccountInfoResult["value"]>,
  dataLength: number,
  tokenProgram: ClassificationEvidence["tokenProgram"] = null,
): ClassificationEvidence {
  return {
    executable: typeof value.executable === "boolean" ? value.executable : false,
    owner: typeof value.owner === "string" ? value.owner : null,
    lamports: typeof value.lamports === "number" ? value.lamports : null,
    dataLength,
    tokenProgram,
  };
}

/**
 * Classify one Solana address. Never throws for a bad address, a
 * missing account, an unsupported layout or an RPC failure — those
 * are all explicit `unknown` results with a reason.
 */
export async function classifyAddress(
  address: string,
  options: ClassifyOptions = {},
): Promise<ClassificationResult> {
  const trimmed = address.trim();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  // Validate base58 and confirm exactly 32 decoded bytes BEFORE any
  // RPC call. `PublicKey` throws unless the string decodes to 32 bytes.
  let pubkey: PublicKey;
  try {
    pubkey = new PublicKey(trimmed);
  } catch {
    return unknownResult(
      trimmed,
      "Not a valid Solana address: base58 decoding failed or the decoded key is not exactly 32 bytes. No RPC call was made.",
    );
  }
  const canonical = pubkey.toBase58();

  let account: GetAccountInfoResult["value"];
  try {
    account = await fetchAccountInfo(canonical, timeoutMs);
  } catch (err) {
    return unknownResult(
      canonical,
      err instanceof Error
        ? `Solana RPC unavailable, so this address could not be classified: ${err.message}`
        : "Solana RPC unavailable, so this address could not be classified.",
    );
  }

  if (!account) {
    return unknownResult(
      canonical,
      "No account exists at this address on Solana mainnet — getAccountInfo returned null.",
    );
  }

  const encoded = Array.isArray(account.data) ? account.data[0] : null;
  if (typeof encoded !== "string") {
    return unknownResult(
      canonical,
      "The RPC returned an account but no account data, so it could not be classified.",
      {
        executable:
          typeof account.executable === "boolean" ? account.executable : null,
        owner: typeof account.owner === "string" ? account.owner : null,
        lamports: typeof account.lamports === "number" ? account.lamports : null,
      },
    );
  }
  const data = Buffer.from(encoded, "base64");
  const owner =
    typeof account.owner === "string" ? account.owner : "";
  const executable = account.executable === true;
  const lamports =
    typeof account.lamports === "number" ? account.lamports : null;

  const result = (
    cls: AddressClass,
    reason: string,
    evidence: ClassificationEvidence,
  ): ClassificationResult => ({
    address: canonical,
    class: cls,
    reason,
    evidence,
    cluster: CLASSIFICATION_CLUSTER,
    fetchedAt: new Date().toISOString(),
  });

  // A program account is executable. An account merely OWNED by a
  // program (for example a token account) is not a contract.
  if (executable) {
    return result(
      "program",
      `Executable program account owned by ${programLabel(owner)}. Loader ownership and upgrade authority are not inferred beyond the owner program.`,
      baseEvidence(account, data.length),
    );
  }

  if (owner === SYSTEM_PROGRAM_ID) {
    return result(
      "wallet",
      data.length === 0
        ? "System-program-owned account with no data — a wallet or system account. A system-owned address is not necessarily a human-controlled wallet."
        : `System-program-owned account holding ${data.length} bytes of data (for example a nonce account) — not necessarily a human-controlled wallet.`,
      baseEvidence(account, data.length),
    );
  }

  if (
    owner === TOKEN_PROGRAM_ID.toBase58() ||
    owner === TOKEN_2022_PROGRAM_ID.toBase58()
  ) {
    const programId = new PublicKey(owner);
    const tokenProgram =
      owner === TOKEN_2022_PROGRAM_ID.toBase58() ? "token-2022" : "spl-token";
    const programName =
      tokenProgram === "token-2022" ? "Token-2022" : "SPL Token";
    const info = {
      data,
      executable: false,
      lamports: lamports ?? 0,
      owner: programId,
      rentEpoch: 0,
    };

    try {
      const mint = unpackMint(pubkey, info, programId);
      return result(
        tokenProgram === "token-2022" ? "token-2022-mint" : "spl-mint",
        `Token mint owned by the ${programName} program (decimals ${mint.decimals}, supply ${mint.supply.toString()} base units).`,
        {
          ...baseEvidence(account, data.length, tokenProgram),
          decimals: mint.decimals,
          supply: mint.supply.toString(),
        },
      );
    } catch {
      // Not a mint — try a token account before giving up.
    }

    try {
      const tokenAccount = unpackAccount(pubkey, info, programId);
      const mintAddress = tokenAccount.mint.toBase58();
      const ownerAddress = tokenAccount.owner.toBase58();
      let isAta = false;
      try {
        isAta =
          getAssociatedTokenAddressSync(
            tokenAccount.mint,
            tokenAccount.owner,
            false,
            programId,
          ).toBase58() === canonical;
      } catch {
        isAta = false; // owner off-curve: cannot be an associated token account
      }
      return result(
        "token-account",
        isAta
          ? `Associated token account for mint ${mintAddress}, owned by ${ownerAddress}. The address re-derives from the owner and mint under the associated-token program, so it is a program-derived account.`
          : `Token account for mint ${mintAddress}, owned by ${ownerAddress}.`,
        {
          ...baseEvidence(account, data.length, tokenProgram),
          mint: mintAddress,
          tokenAccountOwner: ownerAddress,
          isAssociatedTokenAccount: isAta,
        },
      );
    } catch {
      return unknownResult(
        canonical,
        `Account is owned by the ${programName} program but its data (${data.length} bytes) does not parse as a mint or a token account.`,
        baseEvidence(account, data.length, tokenProgram),
      );
    }
  }

  if (owner === METAPLEX_METADATA_PROGRAM_ID) {
    // Metaplex metadata layout: key (1 byte, 4 = MetadataV1),
    // update authority (32), mint (32). The address must re-derive
    // from the mint under the metadata program to claim PDA status.
    if (data.length >= 65 && data[0] === 4) {
      const mintAddress = base58Encode(data.subarray(33, 65));
      try {
        const [derived] = PublicKey.findProgramAddressSync(
          [
            Buffer.from("metadata"),
            new PublicKey(METAPLEX_METADATA_PROGRAM_ID).toBuffer(),
            new PublicKey(mintAddress).toBuffer(),
          ],
          new PublicKey(METAPLEX_METADATA_PROGRAM_ID),
        );
        if (derived.toBase58() === canonical) {
          return result(
            "pda",
            `Metaplex token-metadata account — a program-derived address (PDA) derived from mint ${mintAddress} under the Metaplex metadata program.`,
            {
              ...baseEvidence(account, data.length),
              mint: mintAddress,
              controllingProgram: METAPLEX_METADATA_PROGRAM_ID,
            },
          );
        }
      } catch {
        // Derivation failed: fall through to unknown below.
      }
      return unknownResult(
        canonical,
        `Account is owned by the Metaplex metadata program and its data starts as a metadata account for mint ${mintAddress}, but the address does not re-derive from that mint, so PDA status cannot be claimed.`,
        {
          ...baseEvidence(account, data.length),
          mint: mintAddress,
        },
      );
    }
    return unknownResult(
      canonical,
      `Account is owned by the Metaplex metadata program but its data (${data.length} bytes) does not match a metadata account layout.`,
      baseEvidence(account, data.length),
    );
  }

  return unknownResult(
    canonical,
    `Account is owned by ${programLabel(owner)} and its data (${data.length} bytes) does not match a supported token mint or token-account layout, and no derivation evidence links it to a known program-derived account.`,
    baseEvidence(account, data.length),
  );
}
