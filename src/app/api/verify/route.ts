import type { NextRequest } from "next/server";
import {
  devnetConnection,
  extractMemo,
  fingerprintMemo,
  isFingerprint,
  mainnetConnection,
  solscanDevnetTxUrl,
  verifyAgainstTransaction,
} from "@/lib/proof";
import type { VerifyResult } from "@/lib/proof";

/**
 * GET /api/verify?tx=<signature>&hash=<fingerprint>
 *   Fetches the transaction from Solana devnet, extracts its Memo payload
 *   and compares it with the supplied fingerprint.
 * POST /api/verify  { memo?, tx?, hash? }
 *   Recomputes the fingerprint from a supplied memo JSON body (canonical
 *   form, see src/lib/proof.ts) and, when `tx` is given, checks it against
 *   the memo recorded on-chain in that transaction.
 *
 * Devnet only. Responses are honest: a missing transaction, a transaction
 * with no memo, or a mismatch are all reported as such — never faked.
 * Note: no `dynamic` segment config — Next 16 Cache Components forbids it,
 * and this route is dynamic anyway because GET reads searchParams.
 */

interface VerifyResponse extends VerifyResult {
  /** Solscan devnet link for the checked transaction (when a tx was given). */
  solscanUrl: string | null;
}

function badRequest(message: string): Response {
  return Response.json({ error: message }, { status: 400 });
}

async function verify(
  txSignature: string | undefined,
  expectedFingerprint: string | undefined,
  recomputedFingerprint: string | null,
): Promise<VerifyResponse> {
  const solscanUrl = txSignature ? solscanDevnetTxUrl(txSignature) : null;

  if (!txSignature) {
    // No transaction to check — report the recomputed fingerprint only.
    // No on-chain check ran, so txFound/memoFound/match stay false; the
    // memo-recompute check did run when a memo was supplied, so report
    // it honestly instead of pretending it did not.
    return {
      fingerprint: expectedFingerprint ?? recomputedFingerprint,
      txFound: false,
      memoFound: false,
      match: false,
      onChainMemo: null,
      network: "unknown",
      wrongNetwork: false,
      recomputedMatch:
        recomputedFingerprint == null || expectedFingerprint == null
          ? null
          : recomputedFingerprint === expectedFingerprint,
      detail:
        "No transaction signature was supplied, so nothing on-chain was checked. The fingerprint below was recomputed from the memo you provided.",
      solscanUrl,
    };
  }

  const connection = devnetConnection();
  let tx = null;
  try {
    tx = await connection.getTransaction(txSignature, {
      commitment: "confirmed",
      // v0 and v1 versioned transactions both occur on devnet.
      maxSupportedTransactionVersion: 1,
    });
  } catch (err) {
    return {
      fingerprint: expectedFingerprint ?? recomputedFingerprint,
      txFound: false,
      memoFound: false,
      match: false,
      onChainMemo: null,
      network: "unknown",
      wrongNetwork: false,
      recomputedMatch:
        recomputedFingerprint == null || expectedFingerprint == null
          ? null
          : recomputedFingerprint === expectedFingerprint,
      detail: `Could not fetch the transaction from devnet: ${err instanceof Error ? err.message : "unknown RPC error"}`,
      solscanUrl,
    };
  }

  // Devnet came back empty: check mainnet (read-only) so a mainnet
  // signature is reported as wrong network instead of "not found".
  // Any failure here falls back to the plain not-found result — the
  // mainnet lookup is a courtesy distinction, never a blocker.
  let mainnetTx = null;
  if (tx === null) {
    try {
      mainnetTx = await mainnetConnection().getTransaction(txSignature, {
        commitment: "confirmed",
        maxSupportedTransactionVersion: 1,
      });
    } catch {
      mainnetTx = null;
    }
  }

  // Without an expected fingerprint, report what the chain actually holds.
  if (!expectedFingerprint) {
    if (tx === null && mainnetTx !== null) {
      const onChainMemo = extractMemo(mainnetTx);
      return {
        fingerprint: onChainMemo,
        txFound: false,
        memoFound: onChainMemo !== null,
        match: false,
        onChainMemo,
        network: "mainnet",
        wrongNetwork: true,
        recomputedMatch: null,
        detail:
          "Wrong network: this transaction exists on Solana mainnet, not devnet. TRACEPOINT anchors are devnet only, so a mainnet transaction can never verify a memo.",
        solscanUrl,
      };
    }
    const onChainMemo = extractMemo(tx);
    return {
      fingerprint: onChainMemo,
      txFound: tx !== null,
      memoFound: onChainMemo !== null,
      match: false,
      onChainMemo,
      network: tx !== null ? "devnet" : "unknown",
      wrongNetwork: false,
      recomputedMatch: null,
      detail:
        tx === null
          ? "Transaction not found on Solana devnet (and not on mainnet either). Check the signature — it may be mistyped, from another cluster, or not yet confirmed."
          : onChainMemo === null
            ? "Transaction found on devnet, but it carries no Memo instruction — it cannot be a TRACEPOINT anchor."
            : "Transaction found and its memo is shown below. No expected fingerprint was supplied, so no match was checked.",
      solscanUrl,
    };
  }

  const result = verifyAgainstTransaction(tx, expectedFingerprint, recomputedFingerprint, mainnetTx);
  return { ...result, solscanUrl };
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const tx = params.get("tx")?.trim() || undefined;
  const hash = params.get("hash")?.trim().toLowerCase() || undefined;

  if (!tx && !hash) {
    return badRequest(
      "Provide a transaction signature (?tx=) and/or a fingerprint (?hash=).",
    );
  }
  if (hash && !isFingerprint(hash)) {
    return badRequest("hash must be a 64-character lowercase hex fingerprint.");
  }

  const result = await verify(tx, hash, null);
  return Response.json(result);
}

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("Request body must be valid JSON.");
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return badRequest("Request body must be a JSON object.");
  }

  const { memo, tx, hash } = body as {
    memo?: unknown;
    tx?: unknown;
    hash?: unknown;
  };

  const txSignature =
    typeof tx === "string" && tx.trim().length > 0 ? tx.trim() : undefined;
  const suppliedHash =
    typeof hash === "string" && hash.trim().length > 0
      ? hash.trim().toLowerCase()
      : undefined;

  if (suppliedHash && !isFingerprint(suppliedHash)) {
    return badRequest("hash must be a 64-character lowercase hex fingerprint.");
  }
  if (memo === undefined && !txSignature && !suppliedHash) {
    return badRequest(
      "Provide a memo object to fingerprint, a transaction signature (tx), or a fingerprint (hash).",
    );
  }

  let recomputed: string | null = null;
  if (memo !== undefined) {
    try {
      recomputed = await fingerprintMemo(memo);
    } catch (err) {
      return badRequest(
        `Could not fingerprint the supplied memo: ${err instanceof Error ? err.message : "not a JSON value"}`,
      );
    }
  }

  const expected = suppliedHash ?? recomputed ?? undefined;
  const result = await verify(txSignature, expected, recomputed);
  return Response.json(result);
}
