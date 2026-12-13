/**
 * Jupiter route quote comparison (roadmap §4.4) — SERVER ONLY.
 *
 * The pool-aware exit estimate is a constant-product model, not a
 * router quote. This module fetches an indicative Jupiter quote
 * (public lite API, no key) for selling a stated raw amount of the
 * investigated token into wrapped SOL, so the model estimate can be
 * compared against a real routing engine. The quote is labelled
 * indicative and time-sensitive everywhere it is shown: it carries
 * its quote timestamp, route pools, price impact and estimated
 * output. It is never presented as a guaranteed execution price.
 */

import { isValidPublicKey } from "./solana";

export const WRAPPED_SOL_MINT =
  "So11111111111111111111111111111111111111112";
const JUPITER_QUOTE_BASE = "https://lite-api.jup.ag/swap/v1/quote";

export type JupiterErrorKind =
  | "not-found"
  | "unavailable"
  | "rate-limited"
  | "timeout"
  | "malformed-response"
  | "invalid-address"
  | "bad-request";

export class JupiterError extends Error {
  kind: JupiterErrorKind;
  status: number;
  source = "jupiter";

  constructor(kind: JupiterErrorKind, status: number, message: string) {
    super(message);
    this.name = "JupiterError";
    this.kind = kind;
    this.status = status;
  }
}

export interface JupiterRoutePool {
  /** AMM/DEX label as reported by Jupiter, e.g. "Raydium CLMM". */
  label: string;
  /** Percent of the input routed through this pool. */
  percent: number | null;
}

export interface JupiterQuote {
  inputMint: string;
  outputMint: string;
  /** Raw input amount in base units (string, exact). */
  inAmountRaw: string;
  /** Raw estimated output amount in base units (string, exact). */
  outAmountRaw: string;
  /** Estimated output in whole SOL (outAmountRaw / 1e9). */
  outAmountSol: number;
  /** Jupiter-reported price impact, percent. Null when unreported. */
  priceImpactPct: number | null;
  slippageBps: number;
  routePools: JupiterRoutePool[];
  contextSlot: number | null;
  /** ISO time the quote was retrieved. Quotes go stale in seconds. */
  quotedAt: string;
  sourceUrl: string;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
function asString(v: unknown): string | null {
  return typeof v === "string" && v !== "" ? v : null;
}
function asNumber(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/**
 * Parse a Jupiter quote response body. Pure, for fixture tests.
 * Returns null when the body carries no usable quote.
 */
export function parseJupiterQuote(
  body: unknown,
  quotedAt: string,
  slippageBps: number,
): JupiterQuote | null {
  if (!isRecord(body)) return null;
  const inputMint = asString(body.inputMint);
  const outputMint = asString(body.outputMint);
  const inAmountRaw = asString(body.inAmount);
  const outAmountRaw = asString(body.outAmount);
  if (!inputMint || !outputMint || !inAmountRaw || !outAmountRaw) return null;
  let outAmountSol: number;
  try {
    outAmountSol = Number(BigInt(outAmountRaw)) / 1e9;
  } catch {
    return null;
  }
  const routePools: JupiterRoutePool[] = [];
  const routePlan = Array.isArray(body.routePlan) ? body.routePlan : [];
  for (const leg of routePlan) {
    if (!isRecord(leg)) continue;
    const swapInfo = isRecord(leg.swapInfo) ? leg.swapInfo : null;
    const label = swapInfo ? asString(swapInfo.label) : null;
    if (!label) continue;
    routePools.push({ label, percent: asNumber(leg.percent) });
  }
  return {
    inputMint,
    outputMint,
    inAmountRaw,
    outAmountRaw,
    outAmountSol,
    priceImpactPct: asNumber(body.priceImpactPct),
    slippageBps,
    routePools,
    contextSlot: asNumber(body.contextSlot),
    quotedAt,
    sourceUrl: "https://jup.ag",
  };
}

/**
 * Indicative quote for selling `amountRaw` base units of `inputMint`
 * into wrapped SOL. Throws typed JupiterError; a token with no route
 * is `not-found`, never a zero quote.
 */
export async function getJupiterQuote(
  inputMint: string,
  amountRaw: string,
  slippageBps = 100,
): Promise<JupiterQuote> {
  if (!isValidPublicKey(inputMint)) {
    throw new JupiterError(
      "invalid-address",
      400,
      "Not a valid Solana mint address (base58 public key, exactly 32 bytes when decoded).",
    );
  }
  let amount: bigint;
  try {
    amount = BigInt(amountRaw);
  } catch {
    throw new JupiterError(
      "bad-request",
      400,
      "amountRaw must be a positive integer string of base units.",
    );
  }
  if (amount <= BigInt(0)) {
    throw new JupiterError(
      "bad-request",
      400,
      "amountRaw must be a positive integer string of base units.",
    );
  }
  const safeSlippage = Math.min(5000, Math.max(0, Math.floor(slippageBps)));
  const url =
    `${JUPITER_QUOTE_BASE}?inputMint=${encodeURIComponent(inputMint)}` +
    `&outputMint=${WRAPPED_SOL_MINT}&amount=${amount.toString()}` +
    `&slippageBps=${safeSlippage}`;

  let res: Response;
  try {
    res = await fetch(url, {
      headers: { accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    const timedOut =
      err instanceof Error &&
      (err.name === "TimeoutError" || err.name === "AbortError");
    throw new JupiterError(
      timedOut ? "timeout" : "unavailable",
      timedOut ? 504 : 502,
      timedOut
        ? "Jupiter quote request timed out after 15 seconds."
        : `Jupiter quote request failed: ${err instanceof Error ? err.message : "network error"}`,
    );
  }
  if (res.status === 429) {
    throw new JupiterError(
      "rate-limited",
      429,
      "Jupiter rate limit reached. Try again shortly.",
    );
  }
  if (res.status === 400 || res.status === 404) {
    throw new JupiterError(
      "not-found",
      404,
      "Jupiter found no route for this token into SOL at the requested size.",
    );
  }
  if (!res.ok) {
    throw new JupiterError(
      "unavailable",
      502,
      `Jupiter returned HTTP ${res.status}.`,
    );
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new JupiterError(
      "malformed-response",
      502,
      "Jupiter returned a malformed (non-JSON) response.",
    );
  }
  const quote = parseJupiterQuote(body, new Date().toISOString(), safeSlippage);
  if (!quote) {
    throw new JupiterError(
      "not-found",
      404,
      "Jupiter found no route for this token into SOL at the requested size.",
    );
  }
  return quote;
}
