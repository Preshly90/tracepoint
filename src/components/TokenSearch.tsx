"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { TokenCandidate } from "@/lib/resolve-token";
import { detectInputType } from "@/lib/input-type";
import { CandidatePicker } from "./ClassificationBanner";

const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/**
 * Token search — the single entry point into an investigation.
 * Accepts a Solana mint address (base58, 32–44 chars) or a ticker symbol.
 *
 * - An address routes straight to /investigate?q=… (the investigate
 *   page classifies it first, via /api/classify).
 * - A ticker is pre-resolved through /api/token: an unambiguous ticker
 *   routes as before, but an ambiguous one shows the candidate list
 *   here and requires the user to choose — TRACEPOINT never silently
 *   picks one token when several match.
 */
export function TokenSearch({
  defaultValue = "",
  autoFocus = false,
  id = "token-search",
}: {
  defaultValue?: string;
  autoFocus?: boolean;
  id?: string;
}) {
  const router = useRouter();
  const [value, setValue] = useState(defaultValue);
  const [error, setError] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<TokenCandidate[] | null>(
    null,
  );
  const [candidateQuery, setCandidateQuery] = useState("");
  const [resolving, setResolving] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const query = value.trim();
    if (query.length < 2) {
      setError("Enter a token address or ticker — at least 2 characters.");
      return;
    }
    if (query.includes(" ")) {
      setError("A token address or ticker has no spaces. Check the input and try again.");
      return;
    }
    // A long base58-looking string that is not a plausible address or
    // signature gets a hint, but we still route — resolution happens
    // in the investigation workspace.
    if (
      query.length >= 32 &&
      !BASE58_RE.test(query) &&
      detectInputType(query).type !== "transaction-signature"
    ) {
      setError(
        "That does not look like a Solana address (base58, 32–44 characters). A ticker is fine — or double-check the address.",
      );
      return;
    }
    setError(null);
    setCandidates(null);
    // A transaction signature opens the reconstruction view; an
    // address needs no pre-resolution (the investigate page
    // classifies it first).
    const detected = detectInputType(query);
    if (detected.type === "transaction-signature" || BASE58_RE.test(query)) {
      router.push(`/investigate?q=${encodeURIComponent(query)}`);
      return;
    }
    // Ticker: resolve first so an ambiguous ticker asks the user to
    // choose instead of silently picking a token.
    setResolving(true);
    try {
      const res = await fetch(`/api/token?query=${encodeURIComponent(query)}`);
      const body = (await res.json()) as {
        error?: { message?: string; candidates?: TokenCandidate[] };
      };
      if (res.ok) {
        router.push(`/investigate?q=${encodeURIComponent(query)}`);
        return;
      }
      if (
        Array.isArray(body.error?.candidates) &&
        body.error.candidates.length > 0
      ) {
        setCandidates(body.error.candidates);
        setCandidateQuery(query);
        return;
      }
      setError(
        typeof body.error?.message === "string" && body.error.message
          ? body.error.message
          : "That token could not be resolved. Check the ticker and try again.",
      );
    } catch {
      // Resolution itself failed — route anyway and let the workspace
      // surface the failure.
      router.push(`/investigate?q=${encodeURIComponent(query)}`);
    } finally {
      setResolving(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className="w-full">
      <label
        htmlFor={id}
        className="mb-2 block text-xs font-semibold tracking-[0.14em] text-mist-500 uppercase"
      >
        Token, address or transaction
      </label>
      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-mist-500"
          >
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
              <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.6" />
              <path d="M12.5 12.5L16 16" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </span>
          <input
            id={id}
            type="text"
            inputMode="text"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            autoFocus={autoFocus}
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              if (error) setError(null);
              if (candidates) setCandidates(null);
            }}
            placeholder="e.g. So11111111111111111111111111111111111111112 or SOL"
            aria-describedby={error ? `${id}-error` : `${id}-hint`}
            aria-invalid={error ? true : undefined}
            className="h-14 w-full rounded-xl border border-ink-600 bg-ink-900 pr-4 pl-11 font-mono text-[15px] text-mist-50 placeholder:text-mist-600 focus:border-accent-500 focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={resolving}
          className="inline-flex h-14 min-h-14 shrink-0 items-center justify-center gap-2 rounded-xl bg-accent-500 px-6 text-[15px] font-semibold text-ink-950 transition-colors hover:bg-accent-400 active:bg-accent-600 disabled:opacity-60"
        >
          {resolving ? "Resolving…" : "Investigate"}
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M2 8h11M9 3.5L13.5 8 9 12.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-2 text-sm text-signal-bad">
          {error}
        </p>
      ) : value.trim().length >= 2 ? (
        <p id={`${id}-hint`} className="mt-2 text-sm text-mist-500" role="status">
          {detectInputType(value).label}
        </p>
      ) : (
        <p id={`${id}-hint`} className="mt-2 text-sm text-mist-500">
          Paste a mint, wallet, program or token account address, a
          transaction signature, or a ticker. A ticker is resolved
          before you investigate — if several tokens match, you choose
          which one.
        </p>
      )}
      {candidates ? (
        <div className="mt-4">
          <CandidatePicker query={candidateQuery} candidates={candidates} />
        </div>
      ) : null}
    </form>
  );
}
