/**
 * TRACEPOINT proof layer — memo fingerprinting, anchoring and verification.
 *
 * ── Canonical memo form (v1) ──────────────────────────────────────────
 * This is the CONTRACT the memo builder (src/lib/memo.ts) must match.
 * A memo is a plain JSON object. The canonical form used for fingerprinting
 * is defined as follows:
 *
 *   1. The memo is a JSON value (normally an object) with the fields below.
 *      The recommended shape for a due-diligence memo is:
 *        {
 *          "version": 1,
 *          "token": "<Solana mint address, base58>",
 *          "ticker": "<ticker string, or null when unknown>",
 *          "generatedAt": "<ISO 8601 UTC timestamp, e.g. 2026-12-08T05:30:00.000Z>",
 *          "verdict": "<one-line verdict string>",
 *          "confidence": <number 0..1>,
 *          "summary": "<plain-text summary of the findings>",
 *          "signals": [
 *            { "id": "<stable signal id>", "label": "<short label>",
 *              "confidence": <number 0..1>, "sources": ["<source id>", ...] }
 *          ],
 *          "evidence": [
 *            { "source": "<source name>", "url": "<url or null>",
 *              "capturedAt": "<ISO 8601 UTC timestamp>" }
 *          ]
 *        }
 *      Extra fields are allowed and are included in the fingerprint; the
 *      fingerprint is computed over whatever object is passed in, so the
 *      memo builder MUST NOT add, drop or mutate any field between
 *      fingerprinting and display — the exact object that was fingerprinted
 *      is the object that must be shown and re-fingerprinted on verify.
 *   2. Canonicalisation: recursively sort object keys lexicographically
 *      (by UTF-16 code unit, i.e. default string sort). Array order is
 *      preserved. `undefined`, functions and symbols are dropped from
 *      objects (and become `null` inside arrays), exactly like
 *      JSON.stringify. Non-finite numbers become `null`, like JSON.stringify.
 *   3. Serialise the canonicalised value with JSON.stringify — no
 *      whitespace, no trailing newline — and encode the result as UTF-8.
 *   4. Fingerprint = SHA-256 of those UTF-8 bytes, rendered as lowercase hex
 *      (64 characters). Two memos with the same content in a different key
 *      order MUST produce the same fingerprint.
 *
 * ── What anchoring proves (guide §6) ───────────────────────────────────
 * Anchoring a report fingerprint proves that a particular fingerprint was
 * recorded on-chain at a particular time. It does NOT prove that every
 * analytical conclusion in the memo is true. The memo's claims stand or
 * fall on their cited sources, not on the anchor.
 *
 * ── Network ────────────────────────────────────────────────────────────
 * Devnet ONLY. Never mainnet, never real funds. Anchoring uses the Solana
 * Memo program (MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr): a transaction
 * carrying one Memo instruction whose UTF-8 payload is the 64-char
 * fingerprint. The connected wallet signs; the user pays only devnet gas.
 */

import bs58 from "bs58";
import {
  Connection,
  PublicKey,
  Transaction,
  TransactionInstruction,
  clusterApiUrl,
} from "@solana/web3.js";
import type {
  TransactionResponse,
  VersionedTransactionResponse,
} from "@solana/web3.js";

/** Solana Memo program — the on-chain anchor carrier. */
export const MEMO_PROGRAM_ID = new PublicKey(
  "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
);

/** Devnet RPC endpoint used by every proof-layer call. Never mainnet. */
export const DEVNET_RPC_URL = clusterApiUrl("devnet");

/** Solscan base for devnet transaction links. */
export const SOLSCAN_DEVNET_TX_BASE =
  "https://solscan.io/tx/";

/** Build a Solscan link for a devnet transaction signature. */
export function solscanDevnetTxUrl(signature: string): string {
  return `${SOLSCAN_DEVNET_TX_BASE}${signature}?cluster=devnet`;
}

/** A fingerprint is 64 lowercase hex characters (SHA-256). */
const FINGERPRINT_RE = /^[0-9a-f]{64}$/;

export function isFingerprint(value: string): boolean {
  return FINGERPRINT_RE.test(value);
}

// ── Canonicalisation ────────────────────────────────────────────────────

/**
 * Recursively canonicalise a JSON value: object keys sorted lexicographically,
 * arrays in order, `undefined`/function/symbol dropped from objects (null in
 * arrays), non-finite numbers as null — mirroring JSON.stringify semantics.
 */
export function canonicalise(value: unknown): unknown {
  if (value === null) return null;
  if (Array.isArray(value)) {
    return value.map((item) =>
      item === undefined || typeof item === "function" || typeof item === "symbol"
        ? null
        : canonicalise(item),
    );
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v === undefined || typeof v === "function" || typeof v === "symbol") {
        continue;
      }
      out[key] = canonicalise(v);
    }
    return out;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  return value;
}

/** Serialise a value to its canonical JSON string (no whitespace). */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalise(value));
}

// ── SHA-256 ─────────────────────────────────────────────────────────────

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * SHA-256 of UTF-8 bytes, lowercase hex. Uses WebCrypto (crypto.subtle)
 * where available — browsers and Node ≥ 17 — and falls back to Node's
 * crypto module (dynamic import, webpack-ignored so it never enters the
 * client bundle) for non-secure contexts / test runners without subtle.
 */
export async function sha256Hex(data: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const digest = await subtle.digest("SHA-256", data as BufferSource);
    return bytesToHex(new Uint8Array(digest));
  }
  // Node fallback (tests / non-secure contexts). Never runs in the browser
  // because crypto.subtle is available in every secure browser context.
  const nodeCrypto = await import(
    /* webpackIgnore: true */ "node:crypto"
  );
  return nodeCrypto.createHash("sha256").update(data).digest("hex");
}

/**
 * Fingerprint a memo (or any JSON value): SHA-256 of its canonical form.
 * Key order in the input object does not affect the result.
 */
export async function fingerprintMemo(memo: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson(memo));
  return sha256Hex(bytes);
}

/** Fingerprint a raw canonical JSON string (already canonicalised). */
export async function fingerprintCanonicalJson(canonical: string): Promise<string> {
  return sha256Hex(new TextEncoder().encode(canonical));
}

// ── Anchoring ───────────────────────────────────────────────────────────

/** Build the Memo instruction that carries a fingerprint on-chain. */
export function buildMemoInstruction(fingerprint: string): TransactionInstruction {
  if (!isFingerprint(fingerprint)) {
    throw new Error(
      "buildMemoInstruction: fingerprint must be 64 lowercase hex characters",
    );
  }
  return new TransactionInstruction({
    keys: [],
    programId: MEMO_PROGRAM_ID,
    data: Buffer.from(fingerprint, "utf8"),
  });
}

/**
 * Build an unsigned devnet transaction anchoring a fingerprint.
 * The caller (wallet adapter `sendTransaction`) signs and sends it.
 */
export async function buildAnchorTransaction(
  connection: Connection,
  fromPubkey: PublicKey,
  fingerprint: string,
): Promise<Transaction> {
  const { blockhash, lastValidBlockHeight } =
    await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({
    feePayer: fromPubkey,
    blockhash,
    lastValidBlockHeight,
  });
  tx.add(buildMemoInstruction(fingerprint));
  return tx;
}

/** Devnet connection helper — single place that pins the cluster. */
export function devnetConnection(): Connection {
  return new Connection(DEVNET_RPC_URL, "confirmed");
}

// ── Memo extraction from a fetched transaction ──────────────────────────

type FetchedTransaction = TransactionResponse | VersionedTransactionResponse;

/**
 * Minimal structural view of a fetched transaction message. web3.js 1.99's
 * legacy `Message` also exposes `compiledInstructions`/`staticAccountKeys`
 * getters, so those cannot discriminate — but only legacy messages carry
 * an `instructions` array (base58 data), which is the reliable check.
 */
interface FetchedMessageShape {
  accountKeys?: PublicKey[];
  instructions?: Array<{
    programIdIndex: number;
    data: string | Uint8Array;
  }>;
  staticAccountKeys?: PublicKey[];
  compiledInstructions?: Array<{
    programIdIndex: number;
    data: Uint8Array;
  }>;
}

/**
 * Extract every Memo-program payload from a fetched transaction, in
 * instruction order. Returns [] when the transaction carries no memo.
 * Handles both legacy and versioned transaction messages, and falls back
 * to parsing the Memo program's log lines when instruction data is not
 * directly readable.
 */
export function extractMemos(tx: FetchedTransaction | null | undefined): string[] {
  if (!tx) return [];
  const message = tx.transaction.message as unknown as FetchedMessageShape;
  const memos: string[] = [];

  if (message.instructions) {
    // Legacy message: instruction data is a base58 string.
    const keys = message.accountKeys ?? [];
    for (const ix of message.instructions) {
      const programId = keys[ix.programIdIndex];
      if (programId && programId.equals(MEMO_PROGRAM_ID)) {
        const raw =
          typeof ix.data === "string"
            ? bs58.decode(ix.data)
            : Buffer.from(ix.data);
        memos.push(new TextDecoder().decode(raw));
      }
    }
  } else if (message.compiledInstructions) {
    // Versioned message: instruction data is raw bytes.
    const keys = message.staticAccountKeys ?? [];
    for (const ix of message.compiledInstructions) {
      const programId = keys[ix.programIdIndex];
      if (programId && programId.equals(MEMO_PROGRAM_ID)) {
        memos.push(new TextDecoder().decode(ix.data));
      }
    }
  }

  if (memos.length === 0) {
    // Fallback: the Memo program logs `Program log: Memo (len N): "<text>"`.
    for (const line of tx.meta?.logMessages ?? []) {
      const m = /^Program log: Memo \(len \d+\): "(.*)"$/.exec(line);
      if (m) {
        try {
          memos.push(JSON.parse(`"${m[1]}"`));
        } catch {
          memos.push(m[1]);
        }
      }
    }
  }
  return memos;
}

/** First memo payload in a transaction, or null when there is none. */
export function extractMemo(tx: FetchedTransaction | null | undefined): string | null {
  const memos = extractMemos(tx);
  return memos.length > 0 ? memos[0] : null;
}

// ── Verification ────────────────────────────────────────────────────────

export interface VerifyResult {
  /** The fingerprint that was checked (from `hash`, or recomputed from `memo`). */
  fingerprint: string | null;
  /** The devnet transaction was found. */
  txFound: boolean;
  /** The transaction carried a Memo instruction. */
  memoFound: boolean;
  /** The on-chain memo equals the expected fingerprint. */
  match: boolean;
  /** The memo text actually found on-chain (null when none). */
  onChainMemo: string | null;
  /** Human-readable explanation of the outcome. */
  detail: string;
}

/**
 * Verify a fingerprint against a devnet transaction: fetch the transaction,
 * extract its memo, compare. Optionally recompute the fingerprint from a
 * supplied memo object and compare that too. Pure logic — the API route
 * supplies the fetched transaction.
 */
export function verifyAgainstTransaction(
  tx: FetchedTransaction | null | undefined,
  expectedFingerprint: string,
  recomputedFingerprint?: string | null,
): VerifyResult {
  if (!isFingerprint(expectedFingerprint)) {
    return {
      fingerprint: expectedFingerprint || null,
      txFound: tx != null,
      memoFound: false,
      match: false,
      onChainMemo: null,
      detail:
        "The expected value is not a valid fingerprint (64 lowercase hex characters).",
    };
  }
  if (!tx) {
    return {
      fingerprint: expectedFingerprint,
      txFound: false,
      memoFound: false,
      match: false,
      onChainMemo: null,
      detail:
        "Transaction not found on Solana devnet. Check the signature — it may be mistyped, from another cluster, or not yet confirmed.",
    };
  }
  const onChainMemo = extractMemo(tx);
  if (onChainMemo === null) {
    return {
      fingerprint: expectedFingerprint,
      txFound: true,
      memoFound: false,
      match: false,
      onChainMemo: null,
      detail:
        "Transaction found on devnet, but it carries no Memo instruction — it cannot be a TRACEPOINT anchor.",
    };
  }
  const match = onChainMemo === expectedFingerprint;
  const recomputedMatches =
    recomputedFingerprint == null
      ? null
      : recomputedFingerprint === expectedFingerprint;
  let detail: string;
  if (match && recomputedMatches === false) {
    detail =
      "The on-chain memo matches the supplied fingerprint, but the memo object provided recomputes to a different fingerprint — the memo shown is not the memo that was anchored.";
  } else if (match) {
    detail =
      "Match: the fingerprint recorded in this devnet transaction is identical to the expected fingerprint. This proves that fingerprint was recorded on-chain — it does not prove that every analytical conclusion in the memo is true.";
  } else {
    detail =
      "Mismatch: the memo in this transaction is not the expected fingerprint. The transaction is a real devnet transaction, but it does not anchor this memo.";
  }
  return {
    fingerprint: expectedFingerprint,
    txFound: true,
    memoFound: true,
    match,
    onChainMemo,
    detail,
  };
}
