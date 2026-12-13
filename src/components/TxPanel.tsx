"use client";

import { useEffect, useState } from "react";
import type { TxReconstruction } from "@/lib/tx-reconstruction";
import { Chip, EmptyState, SectionCard } from "@/components/ui";

/**
 * Transaction reconstruction panel (roadmap §4.2): decoded
 * instructions, token transfers and balance changes for one
 * signature, with observed facts kept separate from
 * interpretation. Actionable error state with retry.
 */
export function TxPanel({ signature }: { signature: string }) {
  const [tx, setTx] = useState<TxReconstruction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function run() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/tx?signature=${encodeURIComponent(signature)}`,
        );
        const body: unknown = await res.json();
        if (cancelled) return;
        if (!res.ok) {
          const message =
            body &&
            typeof body === "object" &&
            "error" in body &&
            typeof (body as { error?: { message?: unknown } }).error
              ?.message === "string"
              ? (body as { error: { message: string } }).error.message
              : `Transaction lookup failed (HTTP ${res.status}).`;
          throw new Error(message);
        }
        setTx(body as TxReconstruction);
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Transaction lookup failed.",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void run();
    return () => {
      cancelled = true;
    };
  }, [signature, nonce]);

  if (loading && !tx) {
    return (
      <SectionCard title="Transaction reconstruction">
        <p className="text-sm text-mist-500" role="status">
          Fetching the parsed transaction from Solana mainnet…
        </p>
      </SectionCard>
    );
  }
  if (error && !tx) {
    return (
      <SectionCard title="Transaction reconstruction">
        <div
          role="alert"
          className="rounded-xl border border-signal-bad/40 bg-signal-bad/10 px-4 py-4"
        >
          <p className="text-sm leading-relaxed text-mist-300">{error}</p>
          <button
            type="button"
            onClick={() => setNonce((n) => n + 1)}
            className="mt-3 rounded-lg border border-signal-bad/40 bg-signal-bad/20 px-4 py-2.5 text-sm font-semibold text-mist-50 hover:bg-signal-bad/30"
          >
            Retry transaction lookup
          </button>
        </div>
      </SectionCard>
    );
  }
  if (!tx) {
    return (
      <SectionCard title="Transaction reconstruction">
        <EmptyState
          title="No transaction data"
          body="Nothing was returned for this signature."
        />
      </SectionCard>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <SectionCard
        title="Transaction reconstruction"
        description="What the chain recorded for this signature. Observed facts are listed separately from interpretation."
        action={
          <Chip tone={tx.status === "success" ? "ok" : "bad"}>
            {tx.status === "success" ? "Succeeded" : "Failed"}
          </Chip>
        }
      >
        <dl className="flex flex-col gap-2 text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <dt className="text-mist-500">Signature</dt>
            <dd className="font-mono text-xs break-all text-mist-100">
              <a
                href={tx.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="underline decoration-ink-500 underline-offset-2 hover:text-accent-300"
              >
                {tx.signature}
              </a>
            </dd>
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <dt className="text-mist-500">Slot / block time</dt>
            <dd className="font-mono text-mist-100">
              {tx.slot ?? "unavailable"}
              {tx.blockTime
                ? ` · ${new Date(tx.blockTime).toLocaleString("en-GB")}`
                : ""}
            </dd>
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <dt className="text-mist-500">Version</dt>
            <dd className="font-mono text-mist-100">
              {tx.version === "legacy" ? "Legacy" : `Versioned v${tx.version}`}
            </dd>
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <dt className="text-mist-500">Fee</dt>
            <dd className="font-mono text-mist-100">
              {tx.feeLamports !== null
                ? `${tx.feeLamports / 1e9} SOL`
                : "unavailable"}
            </dd>
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <dt className="text-mist-500">Signers</dt>
            <dd className="font-mono text-xs break-all text-mist-100">
              {tx.signers.length > 0 ? tx.signers.join(", ") : "none reported"}
            </dd>
          </div>
        </dl>
        {tx.error ? (
          <p className="mt-3 text-xs leading-relaxed text-signal-bad">
            On-chain error: <span className="font-mono">{tx.error}</span>
          </p>
        ) : null}
      </SectionCard>

      <SectionCard title="Observed facts">
        <ul className="flex flex-col gap-1.5">
          {tx.facts.map((f, i) => (
            <li key={i} className="text-sm leading-relaxed text-mist-300">
              • {f}
            </li>
          ))}
        </ul>
        <div className="mt-4 border-t border-ink-700 pt-4">
          <h3 className="text-sm font-bold text-mist-50">Interpretation</h3>
          <ul className="mt-2 flex flex-col gap-1.5">
            {tx.interpretation.map((f, i) => (
              <li key={i} className="text-sm leading-relaxed text-mist-500">
                • {f}
              </li>
            ))}
          </ul>
        </div>
      </SectionCard>

      <SectionCard
        title="Instructions"
        description="Decoded instructions in execution order. Inner instructions were invoked by the outer instruction named beside them."
      >
        {tx.instructions.length === 0 ? (
          <EmptyState
            title="No instructions decoded"
            body="The transaction carried no instructions the RPC parser could return."
          />
        ) : (
          <ol className="flex flex-col gap-2">
            {tx.instructions.map((ix, i) => (
              <li
                key={i}
                className="rounded-xl border border-ink-700 bg-ink-850 px-4 py-3"
              >
                <p className="text-sm leading-relaxed text-mist-300">
                  <span className="font-semibold text-mist-50">
                    {ix.programLabel}
                  </span>
                  {ix.type ? (
                    <span className="font-mono text-xs text-accent-300">
                      {" "}
                      {ix.type}
                    </span>
                  ) : null}
                  <span className="text-xs text-mist-500">
                    {" "}
                    ·{" "}
                    {ix.invokedFrom === "outer"
                      ? `outer #${ix.index}`
                      : `inner of outer #${ix.invokedFrom}`}
                  </span>
                </p>
                <p className="mt-1 text-sm leading-relaxed text-mist-400">
                  {ix.summary}
                </p>
                <p className="mt-1 font-mono text-[11px] break-all text-mist-600">
                  {ix.programId}
                </p>
              </li>
            ))}
          </ol>
        )}
      </SectionCard>

      <SectionCard
        title="Balance changes"
        description="SOL and token balance deltas recorded by the transaction."
      >
        {tx.balanceChanges.length === 0 &&
        tx.tokenBalanceChanges.length === 0 ? (
          <EmptyState
            title="No balance changes"
            body="No SOL or token balance changed in this transaction."
          />
        ) : (
          <dl className="flex flex-col gap-2 text-sm">
            {tx.balanceChanges.map((c) => (
              <div
                key={c.account}
                className="flex flex-wrap items-baseline justify-between gap-2"
              >
                <dt className="font-mono text-xs break-all text-mist-500">
                  {c.account}
                </dt>
                <dd className="font-mono text-mist-100">
                  {c.deltaSol > 0 ? "+" : ""}
                  {c.deltaSol} SOL
                </dd>
              </div>
            ))}
            {tx.tokenBalanceChanges.map((c, i) => (
              <div
                key={`${c.account}-${c.mint}-${i}`}
                className="flex flex-wrap items-baseline justify-between gap-2"
              >
                <dt className="font-mono text-xs break-all text-mist-500">
                  {c.account} · mint {c.mint.slice(0, 8)}…
                </dt>
                <dd className="font-mono text-mist-100">
                  {c.deltaUi !== null
                    ? `${c.deltaUi > 0 ? "+" : ""}${c.deltaUi} tokens`
                    : `${c.preUi ?? "?"} → ${c.postUi ?? "?"}`}
                </dd>
              </div>
            ))}
          </dl>
        )}
        <p className="mt-4 text-xs leading-relaxed text-mist-500">
          Source: Solana mainnet RPC, retrieved{" "}
          {new Date(tx.fetchedAt).toLocaleString("en-GB")}.{" "}
          <a
            href={tx.sourceUrl}
            target="_blank"
            rel="noreferrer"
            className="underline decoration-ink-500 underline-offset-2 hover:text-accent-300"
          >
            View on Solscan
          </a>
          .
        </p>
      </SectionCard>
    </div>
  );
}
