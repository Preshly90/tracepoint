"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import {
  FINGERPRINT_COVERS,
  FINGERPRINT_DOES_NOT_PROVE,
  buildAnchorTransaction,
  fingerprintMemo,
  isFingerprint,
  solscanDevnetTxUrl,
} from "@/lib/proof";
import { Chip, EmptyState, SectionCard, ShieldIcon } from "@/components/ui";
import { WalletButton } from "@/components/WalletButton";

/**
 * Proof tab — fingerprint, anchoring and verification.
 *
 * The memo prop is the due-diligence memo object built by the intelligence
 * layer (src/lib/memo.ts) and passed live by the workspace; when no
 * investigation has run yet it is `null` and this panel shows an honest
 * empty state. The verification view below still works standalone with a
 * pasted transaction signature or fingerprint.
 *
 * Anchoring is devnet only: one Memo instruction carrying the fingerprint,
 * signed by the connected wallet. Anchoring proves that a particular
 * fingerprint was recorded on-chain — it does NOT prove that every
 * analytical conclusion in the memo is true.
 */

type AnchorStatus =
  | "idle"
  | "awaiting-signature"
  | "broadcast"
  | "confirmed"
  | "failed";

const ANCHOR_STATUS_LABEL: Record<AnchorStatus, string> = {
  idle: "Not anchored yet",
  "awaiting-signature": "Awaiting signature in your wallet…",
  broadcast: "Broadcast to devnet — waiting for confirmation…",
  confirmed: "Confirmed on devnet",
  failed: "Anchoring failed",
};

interface VerifyApiResult {
  fingerprint: string | null;
  txFound: boolean;
  memoFound: boolean;
  match: boolean;
  onChainMemo: string | null;
  network: "devnet" | "mainnet" | "unknown";
  wrongNetwork: boolean;
  recomputedMatch: boolean | null;
  detail: string;
  solscanUrl: string | null;
  error?: string;
}

/** One verification check, shown honestly: a check that did not run is
 *  labelled "Not run", never shown as passed. */
type CheckState = "pass" | "fail" | "not-run";

function CheckRow({
  label,
  state,
  note,
}: {
  label: string;
  state: CheckState;
  note: string;
}) {
  return (
    <li className="flex flex-wrap items-center gap-2 text-sm">
      <Chip tone={state === "pass" ? "ok" : state === "fail" ? "bad" : "neutral"}>
        {state === "pass" ? "Passed" : state === "fail" ? "Failed" : "Not run"}
      </Chip>
      <span className="font-semibold text-mist-100">{label}</span>
      <span className="text-mist-500">{note}</span>
    </li>
  );
}

function shortHash(hash: string) {
  return `${hash.slice(0, 10)}…${hash.slice(-8)}`;
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable (non-secure context) — leave the text visible
      // for manual copying instead of failing silently.
      setCopied(false);
    }
  }
  return (
    <button
      type="button"
      onClick={copy}
      aria-label={`Copy ${label}`}
      className="inline-flex min-h-9 shrink-0 items-center rounded-lg border border-ink-600 px-3 text-xs font-semibold text-mist-100 hover:bg-ink-800"
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

export function ProofPanel({ memo }: { memo: unknown | null }) {
  const { connection } = useConnection();
  const { publicKey, connected, sendTransaction } = useWallet();

  const [fingerprint, setFingerprint] = useState<string | null>(null);
  const [fingerprintError, setFingerprintError] = useState<string | null>(null);
  const [anchorStatus, setAnchorStatus] = useState<AnchorStatus>("idle");
  const [anchorError, setAnchorError] = useState<string | null>(null);
  const [signature, setSignature] = useState<string | null>(null);

  // Verification view state.
  const [verifyTx, setVerifyTx] = useState("");
  const [verifyHash, setVerifyHash] = useState("");
  const [verifyMemoJson, setVerifyMemoJson] = useState("");
  const [verifyLoading, setVerifyLoading] = useState(false);
  const [verifyResult, setVerifyResult] = useState<VerifyApiResult | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  // Reset fingerprint state when the memo object changes (render-time
  // adjustment, per the React docs — not inside the effect below).
  const [prevMemo, setPrevMemo] = useState<unknown>(memo);
  if (prevMemo !== memo) {
    setPrevMemo(memo);
    setFingerprint(null);
    setFingerprintError(null);
  }

  // Fingerprint the memo whenever it changes. Runs in the browser with
  // WebCrypto; the canonical form is defined in src/lib/proof.ts.
  useEffect(() => {
    let cancelled = false;
    if (memo === null || memo === undefined) return;
    fingerprintMemo(memo)
      .then((fp) => {
        if (!cancelled) setFingerprint(fp);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setFingerprintError(
            err instanceof Error ? err.message : "Could not fingerprint this memo.",
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [memo]);

  const canAnchor = memo !== null && fingerprint !== null && connected && !!publicKey;

  async function anchor() {
    if (!canAnchor || !publicKey || !fingerprint) return;
    setAnchorStatus("awaiting-signature");
    setAnchorError(null);
    setSignature(null);
    try {
      const tx = await buildAnchorTransaction(connection, publicKey, fingerprint);
      const sig = await sendTransaction(tx, connection);
      setSignature(sig);
      setAnchorStatus("broadcast");
      await connection.confirmTransaction(
        {
          signature: sig,
          blockhash: tx.recentBlockhash as string,
          lastValidBlockHeight: tx.lastValidBlockHeight as number,
        },
        "confirmed",
      );
      setAnchorStatus("confirmed");
    } catch (err: unknown) {
      setAnchorStatus("failed");
      const message = err instanceof Error ? err.message : "Unknown error";
      setAnchorError(
        /rejected|denied|declined|cancelled/i.test(message)
          ? "The transaction was rejected in your wallet. Nothing was anchored."
          : `Anchoring failed: ${message}`,
      );
    }
  }

  async function runVerification(event: FormEvent) {
    event.preventDefault();
    setVerifyLoading(true);
    setVerifyResult(null);
    setVerifyError(null);
    try {
      const tx = verifyTx.trim();
      const hash = (verifyHash.trim() || fingerprint || "").toLowerCase();
      const memoText = verifyMemoJson.trim();

      if (!tx && !hash && !memoText) {
        setVerifyError(
          "Paste a transaction signature, a fingerprint, or a memo JSON to verify.",
        );
        return;
      }
      if (hash && !isFingerprint(hash)) {
        setVerifyError("The fingerprint must be 64 lowercase hex characters.");
        return;
      }

      let result: VerifyApiResult;
      if (memoText) {
        let memoObj: unknown;
        try {
          memoObj = JSON.parse(memoText);
        } catch {
          setVerifyError("The memo JSON could not be parsed. Check the syntax and try again.");
          return;
        }
        const res = await fetch("/api/verify", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ memo: memoObj, tx: tx || undefined, hash: hash || undefined }),
        });
        result = (await res.json()) as VerifyApiResult;
        if (!res.ok) throw new Error(result.error ?? `Verification failed (${res.status}).`);
      } else {
        const params = new URLSearchParams();
        if (tx) params.set("tx", tx);
        if (hash) params.set("hash", hash);
        const res = await fetch(`/api/verify?${params.toString()}`);
        result = (await res.json()) as VerifyApiResult;
        if (!res.ok) throw new Error(result.error ?? `Verification failed (${res.status}).`);
      }
      setVerifyResult(result);
    } catch (err: unknown) {
      setVerifyError(
        err instanceof Error ? err.message : "Verification failed. Try again.",
      );
    } finally {
      setVerifyLoading(false);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {/* ── Fingerprint ── */}
      <SectionCard
        title="Memo fingerprint"
        description="SHA-256 of the memo's canonical form (keys sorted, no whitespace, UTF-8). The same memo always produces the same fingerprint — key order in the source object does not matter."
        action={
          fingerprint ? <Chip tone="ok">Fingerprinted</Chip> : <Chip tone="warn">No memo yet</Chip>
        }
      >
        {memo === null ? (
          <EmptyState
            icon={ShieldIcon}
            title="No memo to fingerprint yet"
            body="The due-diligence memo is built by the intelligence layer (Milestone 3). Once a memo exists for this investigation, its fingerprint appears here and can be anchored on Solana devnet."
          />
        ) : fingerprintError ? (
          <p role="alert" className="text-sm text-signal-bad">
            {fingerprintError}
          </p>
        ) : fingerprint ? (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-ink-600 bg-ink-850 p-4">
            <code className="min-w-0 flex-1 font-mono text-[13px] break-all text-accent-300">
              {fingerprint}
            </code>
            <CopyButton text={fingerprint} label="fingerprint" />
          </div>
        ) : (
          <p className="text-sm text-mist-500">Computing fingerprint…</p>
        )}
        <div className="mt-4 text-[13px] leading-relaxed text-mist-500">
          <p className="font-semibold text-mist-300">
            What the fingerprint covers
          </p>
          <ul className="mt-1.5 list-disc pl-5">
            {FINGERPRINT_COVERS.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <p className="mt-3 font-semibold text-mist-300">
            What it does not prove
          </p>
          <ul className="mt-1.5 list-disc pl-5">
            {FINGERPRINT_DOES_NOT_PROVE.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <p className="mt-3">
            Anchoring a fingerprint proves that a particular fingerprint was
            recorded on-chain. It does <strong className="text-mist-300">not</strong> prove
            that every analytical conclusion in the memo is true — the memo&rsquo;s
            claims stand or fall on their cited sources.
          </p>
        </div>
      </SectionCard>

      {/* ── Anchoring ── */}
      <SectionCard
        title="Anchor on Solana devnet"
        description="Records the fingerprint in a devnet transaction via the Memo program. Your wallet signs; you pay only devnet gas (test SOL, no real funds)."
        action={
          anchorStatus === "confirmed" ? (
            <Chip tone="ok">Anchored</Chip>
          ) : anchorStatus === "failed" ? (
            <Chip tone="bad">Failed</Chip>
          ) : (
            <Chip tone="neutral">Devnet only</Chip>
          )
        }
      >
        {!connected ? (
          <div className="flex flex-col items-start gap-3">
            <p className="text-sm leading-relaxed text-mist-300">
              Connect a wallet to anchor this memo&rsquo;s fingerprint. Phantom
              or Solflare on devnet — no mainnet, no real funds.
            </p>
            <WalletButton />
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-mist-300">
              Connected as{" "}
              <code className="font-mono text-[13px] text-mist-100">
                {publicKey?.toBase58().slice(0, 6)}…
                {publicKey?.toBase58().slice(-4)}
              </code>{" "}
              <span className="text-mist-500">(devnet)</span>
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={anchor}
                disabled={!canAnchor || anchorStatus === "awaiting-signature" || anchorStatus === "broadcast"}
                className="inline-flex min-h-12 items-center justify-center rounded-xl bg-accent-500 px-6 text-[15px] font-semibold text-ink-950 transition-colors hover:bg-accent-400 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {anchorStatus === "awaiting-signature" || anchorStatus === "broadcast"
                  ? "Anchoring…"
                  : "Anchor fingerprint"}
              </button>
              <span className="text-sm text-mist-500" aria-live="polite">
                {ANCHOR_STATUS_LABEL[anchorStatus]}
              </span>
            </div>
            {!canAnchor && memo === null ? (
              <p className="text-[13px] text-mist-500">
                Anchoring unlocks once a memo exists for this investigation.
              </p>
            ) : null}
            {anchorError ? (
              <p role="alert" className="text-sm text-signal-bad">
                {anchorError}
              </p>
            ) : null}
            {signature ? (
              <div className="rounded-xl border border-ink-600 bg-ink-850 p-4">
                <p className="text-xs font-semibold tracking-[0.14em] text-mist-500 uppercase">
                  Transaction signature
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <code className="min-w-0 flex-1 font-mono text-[13px] break-all text-mist-100">
                    {signature}
                  </code>
                  <CopyButton text={signature} label="transaction signature" />
                </div>
                <a
                  href={solscanDevnetTxUrl(signature)}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-3 inline-flex min-h-9 items-center rounded-lg border border-accent-500/40 bg-accent-950 px-3 text-xs font-semibold text-accent-300 hover:bg-accent-500/20"
                >
                  View on Solscan (devnet) ↗
                </a>
              </div>
            ) : null}
          </div>
        )}
      </SectionCard>

      {/* ── Verification ── */}
      <SectionCard
        title="Verify an anchor"
        description="Paste a devnet transaction signature and/or a fingerprint — or a memo JSON to recompute its fingerprint — and check what is actually recorded on-chain."
      >
        <form onSubmit={runVerification} className="flex flex-col gap-4">
          <div>
            <label htmlFor="verify-tx" className="mb-1.5 block text-sm font-semibold text-mist-100">
              Transaction signature
            </label>
            <input
              id="verify-tx"
              type="text"
              value={verifyTx}
              onChange={(e) => setVerifyTx(e.target.value)}
              placeholder="e.g. 5K7…9xQ"
              autoComplete="off"
              spellCheck={false}
              className="w-full rounded-xl border border-ink-600 bg-ink-850 px-3.5 py-3 font-mono text-sm text-mist-100 placeholder:text-mist-600"
            />
          </div>
          <div>
            <label htmlFor="verify-hash" className="mb-1.5 block text-sm font-semibold text-mist-100">
              Expected fingerprint
            </label>
            <input
              id="verify-hash"
              type="text"
              value={verifyHash}
              onChange={(e) => setVerifyHash(e.target.value)}
              placeholder={fingerprint ? shortHash(fingerprint) : "64 lowercase hex characters"}
              autoComplete="off"
              spellCheck={false}
              className="w-full rounded-xl border border-ink-600 bg-ink-850 px-3.5 py-3 font-mono text-sm text-mist-100 placeholder:text-mist-600"
            />
            {fingerprint ? (
              <p className="mt-1.5 text-xs text-mist-500">
                Leave blank to use this memo&rsquo;s fingerprint (
                <code className="font-mono">{shortHash(fingerprint)}</code>).
              </p>
            ) : null}
          </div>
          <div>
            <label htmlFor="verify-memo" className="mb-1.5 block text-sm font-semibold text-mist-100">
              Memo JSON <span className="font-normal text-mist-500">(optional — recomputes the fingerprint)</span>
            </label>
            <textarea
              id="verify-memo"
              value={verifyMemoJson}
              onChange={(e) => setVerifyMemoJson(e.target.value)}
              placeholder='{"version": 1, "token": "…", …}'
              rows={4}
              spellCheck={false}
              className="w-full rounded-xl border border-ink-600 bg-ink-850 px-3.5 py-3 font-mono text-sm text-mist-100 placeholder:text-mist-600"
            />
          </div>
          <div>
            <button
              type="submit"
              disabled={verifyLoading}
              className="inline-flex min-h-12 items-center justify-center rounded-xl bg-accent-500 px-6 text-[15px] font-semibold text-ink-950 transition-colors hover:bg-accent-400 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {verifyLoading ? "Checking devnet…" : "Verify"}
            </button>
          </div>
        </form>

        {verifyError ? (
          <p role="alert" className="mt-4 text-sm text-signal-bad">
            {verifyError}
          </p>
        ) : null}

        {verifyResult ? (
          <div
            className={`mt-4 rounded-xl border p-4 ${
              verifyResult.match
                ? "border-signal-ok/40 bg-signal-ok/10"
                : verifyResult.wrongNetwork
                  ? "border-signal-bad/40 bg-signal-bad/10"
                  : "border-signal-warn/40 bg-signal-warn/10"
            }`}
          >
            <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-mist-50">
              {verifyResult.match ? (
                <Chip tone="ok">Match</Chip>
              ) : verifyResult.wrongNetwork ? (
                <Chip tone="bad">Wrong network</Chip>
              ) : verifyTx.trim() ? (
                <Chip tone="warn">No match</Chip>
              ) : (
                <Chip tone="neutral">Not checked on-chain</Chip>
              )}
              <span>
                Network:{" "}
                {verifyResult.network === "devnet"
                  ? "Solana devnet"
                  : verifyResult.network === "mainnet"
                    ? "Solana mainnet"
                    : "unknown"}
              </span>
            </p>
            <ul className="mt-3 flex flex-col gap-2">
              <CheckRow
                label="Network"
                state={
                  verifyResult.network === "devnet"
                    ? "pass"
                    : verifyResult.network === "mainnet"
                      ? "fail"
                      : "not-run"
                }
                note={
                  verifyResult.network === "devnet"
                    ? "Solana devnet — the only cluster TRACEPOINT anchors on."
                    : verifyResult.network === "mainnet"
                      ? "Solana mainnet — TRACEPOINT anchors are devnet only."
                      : "No transaction found on devnet or mainnet."
                }
              />
              <CheckRow
                label="Transaction"
                state={
                  !verifyTx.trim()
                    ? "not-run"
                    : verifyResult.txFound
                      ? "pass"
                      : "fail"
                }
                note={
                  !verifyTx.trim()
                    ? "No signature supplied, so nothing was looked up."
                    : verifyResult.txFound
                      ? "Found on devnet."
                      : "Not found on devnet."
                }
              />
              <CheckRow
                label="Memo"
                state={
                  !verifyResult.txFound
                    ? "not-run"
                    : verifyResult.memoFound
                      ? "pass"
                      : "fail"
                }
                note={
                  !verifyResult.txFound
                    ? "No transaction to inspect."
                    : verifyResult.memoFound
                      ? "Memo instruction present in the transaction."
                      : "No Memo instruction in this transaction."
                }
              />
              <CheckRow
                label="Fingerprint match"
                state={
                  !verifyResult.txFound || !verifyResult.memoFound
                    ? "not-run"
                    : verifyResult.match
                      ? "pass"
                      : "fail"
                }
                note={
                  !verifyResult.txFound || !verifyResult.memoFound
                    ? "Nothing on-chain to compare against."
                    : verifyResult.match
                      ? "On-chain memo equals the expected fingerprint."
                      : "On-chain memo differs from the expected fingerprint."
                }
              />
              <CheckRow
                label="Memo recompute"
                state={
                  verifyResult.recomputedMatch === null
                    ? "not-run"
                    : verifyResult.recomputedMatch
                      ? "pass"
                      : "fail"
                }
                note={
                  verifyResult.recomputedMatch === null
                    ? "No memo JSON supplied, so this check did not run."
                    : verifyResult.recomputedMatch
                      ? "Supplied memo recomputes to the expected fingerprint."
                      : "Supplied memo recomputes to a different fingerprint — the report was changed after anchoring."
                }
              />
            </ul>
            <p className="mt-3 text-sm leading-relaxed text-mist-300">
              {verifyResult.detail}
            </p>
            {verifyTx.trim() ? (
              <p className="mt-3">
                <span className="text-xs font-semibold tracking-[0.14em] text-mist-500 uppercase">
                  Transaction signature checked
                </span>
                <code className="mt-1 block font-mono text-[13px] break-all text-mist-100">
                  {verifyTx.trim()}
                </code>
              </p>
            ) : null}
            {verifyResult.onChainMemo ? (
              <p className="mt-3">
                <span className="text-xs font-semibold tracking-[0.14em] text-mist-500 uppercase">
                  On-chain memo
                </span>
                <code className="mt-1 block font-mono text-[13px] break-all text-mist-100">
                  {verifyResult.onChainMemo}
                </code>
              </p>
            ) : null}
            {verifyResult.fingerprint ? (
              <p className="mt-3">
                <span className="text-xs font-semibold tracking-[0.14em] text-mist-500 uppercase">
                  Fingerprint checked
                </span>
                <code className="mt-1 block font-mono text-[13px] break-all text-mist-100">
                  {verifyResult.fingerprint}
                </code>
              </p>
            ) : null}
            {verifyResult.solscanUrl ? (
              <a
                href={verifyResult.solscanUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-3 inline-flex min-h-9 items-center rounded-lg border border-accent-500/40 bg-accent-950 px-3 text-xs font-semibold text-accent-300 hover:bg-accent-500/20"
              >
                View transaction on Solscan (devnet) ↗
              </a>
            ) : null}
          </div>
        ) : null}
      </SectionCard>
    </div>
  );
}
