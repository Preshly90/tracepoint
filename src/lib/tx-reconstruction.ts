/**
 * Transaction-backed incident reconstruction (roadmap §4.2).
 *
 * Fetches one mainnet transaction with `getTransaction`
 * (jsonParsed) and decodes what the chain actually recorded:
 * instructions (legacy and versioned transactions, including
 * address-lookup-table loaded addresses), token transfers from
 * parsed token-program instructions, SOL and token balance
 * changes, fee, slot and block time.
 *
 * Observed facts and interpretation are kept in separate lists. A
 * transfer is a fact; why it happened is not — interpretation
 * entries are labelled as such and never presented as findings.
 */

import {
  SolanaError,
  isValidSignature,
  solanaRpcCall,
} from "./solana";

export interface TxInstruction {
  index: number;
  /** "outer" or the outer instruction index it was invoked from. */
  invokedFrom: "outer" | number;
  programId: string;
  programLabel: string;
  /** Parsed instruction type when the RPC could decode it, else null. */
  type: string | null;
  summary: string;
  accounts: string[];
}

export interface TxTokenTransfer {
  mint: string | null;
  from: string | null;
  to: string | null;
  authority: string | null;
  amountUi: number | null;
  decimals: number | null;
}

export interface TxBalanceChange {
  account: string;
  preLamports: number;
  postLamports: number;
  deltaSol: number;
}

export interface TxTokenBalanceChange {
  account: string;
  mint: string;
  owner: string | null;
  preUi: number | null;
  postUi: number | null;
  deltaUi: number | null;
}

export interface TxReconstruction {
  signature: string;
  slot: number | null;
  blockTime: string | null;
  status: "success" | "failed";
  error: string | null;
  feeLamports: number | null;
  version: "legacy" | number;
  signers: string[];
  accountKeys: string[];
  instructions: TxInstruction[];
  tokenTransfers: TxTokenTransfer[];
  balanceChanges: TxBalanceChange[];
  tokenBalanceChanges: TxTokenBalanceChange[];
  /** Observed facts, each directly supported by the transaction data. */
  facts: string[];
  /** Interpretation, clearly separated from facts. */
  interpretation: string[];
  sourceUrl: string;
  fetchedAt: string;
}

const PROGRAM_LABELS: Record<string, string> = {
  "11111111111111111111111111111111": "System program",
  TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA: "SPL Token program",
  TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb: "Token-2022 program",
  ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL: "Associated Token program",
  ComputeBudget111111111111111111111111111111: "Compute Budget program",
  MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr: "Memo program",
  metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s: "Metaplex metadata program",
};

function programLabel(programId: string): string {
  return PROGRAM_LABELS[programId] ?? `Program ${programId.slice(0, 8)}…`;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
function asString(v: unknown): string | null {
  return typeof v === "string" && v !== "" ? v : null;
}
function asNumber(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
function short(addr: string | null): string {
  return addr ? `${addr.slice(0, 8)}…` : "unknown";
}

interface RawInstruction {
  programId?: unknown;
  program?: unknown;
  accounts?: unknown;
  parsed?: unknown;
  data?: unknown;
}

function decodeInstruction(
  raw: RawInstruction,
  index: number,
  invokedFrom: "outer" | number,
  accountKeys: string[],
): { instruction: TxInstruction; transfer: TxTokenTransfer | null } {
  const programId = asString(raw.programId) ?? "unknown";
  const parsed = isRecord(raw.parsed) ? raw.parsed : null;
  const type = parsed ? asString(parsed.type) : null;
  const info = parsed && isRecord(parsed.info) ? parsed.info : null;
  const accountsRaw = Array.isArray(raw.accounts) ? raw.accounts : [];
  const accounts = accountsRaw
    .map((a) =>
      typeof a === "number" ? (accountKeys[a] ?? `account#${a}`) : asString(a),
    )
    .filter((a): a is string => a !== null);

  let summary: string;
  let transfer: TxTokenTransfer | null = null;
  const isTokenProgram =
    programId === "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" ||
    programId === "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

  if (isTokenProgram && info && (type === "transfer" || type === "transferChecked")) {
    const tokenAmount = isRecord(info.tokenAmount) ? info.tokenAmount : null;
    const amountUi = tokenAmount
      ? asNumber(tokenAmount.uiAmount)
      : null;
    const decimals = tokenAmount ? asNumber(tokenAmount.decimals) : null;
    transfer = {
      mint: asString(info.mint),
      from: asString(info.source),
      to: asString(info.destination),
      authority: asString(info.authority),
      amountUi,
      decimals,
    };
    summary = `Token transfer${amountUi !== null ? ` of ${amountUi}` : ""} from ${short(transfer.from)} to ${short(transfer.to)}${transfer.mint ? ` (mint ${short(transfer.mint)})` : ""}.`;
  } else if (programId === "11111111111111111111111111111111" && info && type === "transfer") {
    const lamports = asNumber(info.lamports);
    summary = `SOL transfer${lamports !== null ? ` of ${lamports / 1e9} SOL` : ""} from ${short(asString(info.source))} to ${short(asString(info.destination))}.`;
  } else if (type) {
    summary = `${programLabel(programId)} instruction: ${type}.`;
  } else {
    summary = `${programLabel(programId)} instruction (not decoded by the RPC parser).`;
  }

  return {
    instruction: {
      index,
      invokedFrom,
      programId,
      programLabel: programLabel(programId),
      type,
      summary,
      accounts,
    },
    transfer,
  };
}

/**
 * Decode one `getTransaction` (jsonParsed) result. Returns null when
 * the result is missing or has no transaction body. Pure: fixture
 * tests drive this directly.
 */
export function decodeParsedTransaction(
  signature: string,
  result: unknown,
  fetchedAt: string = new Date().toISOString(),
): TxReconstruction | null {
  if (!isRecord(result)) return null;
  const tx = isRecord(result.transaction) ? result.transaction : null;
  const message = tx && isRecord(tx.message) ? tx.message : null;
  if (!tx || !message) return null;
  const meta = isRecord(result.meta) ? result.meta : {};

  const rawKeys = Array.isArray(message.accountKeys) ? message.accountKeys : [];
  const accountKeys: string[] = [];
  const signers: string[] = [];
  for (const k of rawKeys) {
    if (typeof k === "string") {
      accountKeys.push(k);
    } else if (isRecord(k)) {
      const pubkey = asString(k.pubkey);
      if (pubkey) {
        accountKeys.push(pubkey);
        if (k.signer === true) signers.push(pubkey);
      }
    }
  }
  // Versioned transactions: lookup-table loaded addresses extend the
  // account list (writable first, then readonly).
  const loaded = isRecord(meta.loadedAddresses) ? meta.loadedAddresses : null;
  if (loaded) {
    for (const listName of ["writable", "readonly"] as const) {
      const list = Array.isArray(loaded[listName]) ? loaded[listName] : [];
      for (const addr of list) {
        const s = asString(addr);
        if (s) accountKeys.push(s);
      }
    }
  }

  const instructions: TxInstruction[] = [];
  const tokenTransfers: TxTokenTransfer[] = [];
  const outer = Array.isArray(message.instructions)
    ? (message.instructions as RawInstruction[])
    : [];
  outer.forEach((raw, i) => {
    const { instruction, transfer } = decodeInstruction(raw, i, "outer", accountKeys);
    instructions.push(instruction);
    if (transfer) tokenTransfers.push(transfer);
  });
  const inner = Array.isArray(meta.innerInstructions)
    ? meta.innerInstructions
    : [];
  for (const group of inner) {
    if (!isRecord(group)) continue;
    const parentIndex = asNumber(group.index) ?? 0;
    const list = Array.isArray(group.instructions)
      ? (group.instructions as RawInstruction[])
      : [];
    list.forEach((raw, i) => {
      const { instruction, transfer } = decodeInstruction(
        raw,
        i,
        parentIndex,
        accountKeys,
      );
      instructions.push(instruction);
      if (transfer) tokenTransfers.push(transfer);
    });
  }

  const preBalances = Array.isArray(meta.preBalances) ? meta.preBalances : [];
  const postBalances = Array.isArray(meta.postBalances) ? meta.postBalances : [];
  const balanceChanges: TxBalanceChange[] = [];
  accountKeys.forEach((account, i) => {
    const pre = asNumber(preBalances[i]);
    const post = asNumber(postBalances[i]);
    if (pre === null || post === null || pre === post) return;
    balanceChanges.push({
      account,
      preLamports: pre,
      postLamports: post,
      deltaSol: (post - pre) / 1e9,
    });
  });

  const tokenBalance = (entry: unknown) => {
    if (!isRecord(entry)) return null;
    const idx = asNumber(entry.accountIndex);
    const ui = isRecord(entry.uiTokenAmount) ? entry.uiTokenAmount : null;
    return {
      account: idx !== null ? (accountKeys[idx] ?? `account#${idx}`) : "unknown",
      mint: asString(entry.mint) ?? "unknown",
      owner: asString(entry.owner),
      uiAmount: ui ? asNumber(ui.uiAmount) : null,
    };
  };
  const preToken = new Map<string, ReturnType<typeof tokenBalance>>();
  for (const e of Array.isArray(meta.preTokenBalances) ? meta.preTokenBalances : []) {
    const b = tokenBalance(e);
    if (b) preToken.set(`${b.account}|${b.mint}`, b);
  }
  const tokenBalanceChanges: TxTokenBalanceChange[] = [];
  const seenPost = new Set<string>();
  for (const e of Array.isArray(meta.postTokenBalances) ? meta.postTokenBalances : []) {
    const post = tokenBalance(e);
    if (!post) continue;
    const key = `${post.account}|${post.mint}`;
    seenPost.add(key);
    const pre = preToken.get(key);
    const preUi = pre?.uiAmount ?? null;
    const postUi = post.uiAmount;
    if (preUi !== null && postUi !== null && preUi === postUi) continue;
    tokenBalanceChanges.push({
      account: post.account,
      mint: post.mint,
      owner: post.owner,
      preUi,
      postUi,
      deltaUi: preUi !== null && postUi !== null ? postUi - preUi : null,
    });
  }
  for (const [key, pre] of preToken) {
    if (seenPost.has(key) || !pre) continue;
    tokenBalanceChanges.push({
      account: pre.account,
      mint: pre.mint,
      owner: pre.owner,
      preUi: pre.uiAmount,
      postUi: null,
      deltaUi: null,
    });
  }

  const err = meta.err ?? null;
  const status = err === null ? "success" : "failed";
  const slot = asNumber(result.slot);
  const blockTimeSec = asNumber(result.blockTime);
  const blockTime =
    blockTimeSec !== null ? new Date(blockTimeSec * 1000).toISOString() : null;
  const versionRaw = result.version;
  const version: "legacy" | number =
    typeof versionRaw === "number" ? versionRaw : "legacy";
  const feeLamports = asNumber(meta.fee);

  const facts: string[] = [
    `Transaction ${status === "success" ? "succeeded" : "failed"}${slot !== null ? ` in slot ${slot}` : ""}${blockTime ? ` at ${blockTime}` : ""}.`,
    `${outer.length} outer instruction(s), ${instructions.length - outer.length} inner instruction(s), ${accountKeys.length} account(s) involved.`,
  ];
  if (feeLamports !== null) {
    facts.push(`Fee paid: ${feeLamports / 1e9} SOL (${feeLamports} lamports).`);
  }
  for (const t of tokenTransfers) {
    facts.push(
      `Token transfer${t.amountUi !== null ? ` of ${t.amountUi}` : ""} from ${short(t.from)} to ${short(t.to)}${t.mint ? `, mint ${t.mint}` : ""}.`,
    );
  }
  for (const c of tokenBalanceChanges) {
    if (c.deltaUi !== null && c.deltaUi !== 0) {
      facts.push(
        `Token balance of ${short(c.account)} (mint ${short(c.mint)}) changed by ${c.deltaUi > 0 ? "+" : ""}${c.deltaUi}.`,
      );
    }
  }

  const interpretation: string[] = [
    "Interpretation only: a transfer or balance change records movement, not intent. It does not by itself establish a sale, a rug pull, or wrongdoing.",
  ];
  const mintsMoved = new Set(
    tokenBalanceChanges.filter((c) => c.deltaUi).map((c) => c.mint),
  );
  if (mintsMoved.size >= 2) {
    interpretation.push(
      "Interpretation: balances of two or more mints changed in one transaction, a pattern consistent with a swap or liquidity operation. The programs invoked above are the evidence; the label is not.",
    );
  }
  if (status === "failed") {
    interpretation.push(
      "Interpretation: the transaction failed on-chain, so its intended transfers did not settle; only the fee was paid.",
    );
  }

  return {
    signature,
    slot,
    blockTime,
    status,
    error: err === null ? null : JSON.stringify(err),
    feeLamports,
    version,
    signers,
    accountKeys,
    instructions,
    tokenTransfers,
    balanceChanges,
    tokenBalanceChanges,
    facts,
    interpretation,
    sourceUrl: `https://solscan.io/tx/${signature}`,
    fetchedAt,
  };
}

/**
 * Fetch and decode one mainnet transaction. Throws typed
 * `SolanaError`: invalid-address for a malformed signature,
 * not-found when the chain has no such transaction.
 */
export async function fetchTxReconstruction(
  signature: string,
): Promise<TxReconstruction> {
  const trimmed = signature.trim();
  if (!isValidSignature(trimmed)) {
    throw new SolanaError(
      "invalid-address",
      400,
      "Not a valid Solana transaction signature (base58 decoding to exactly 64 bytes).",
    );
  }
  const result = await solanaRpcCall<unknown>("getTransaction", [
    trimmed,
    {
      encoding: "jsonParsed",
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    },
  ]);
  const decoded = decodeParsedTransaction(trimmed, result);
  if (!decoded) {
    throw new SolanaError(
      "not-found",
      404,
      "Transaction not found on Solana mainnet. Check the signature — it may be mistyped, from another cluster, or not yet confirmed.",
    );
  }
  return decoded;
}
