/**
 * Exit impact — a QUALIFIED ESTIMATE of what selling X% of total supply
 * into current liquidity would do, using a constant-product approximation.
 *
 * THIS IS AN ESTIMATE FROM CURRENT RESERVES, NOT A PREDICTION.
 * Assumptions (stated in every finding):
 * - All reported liquidity sits in a single constant-product (x*y=k) pool.
 * - The pool is 50/50 by value, so the USD-side reserve is liquidity/2.
 * - No trading fees, no other pools or venues, reserves do not change
 *   while the sale executes, and the sale is a single market sell.
 * Real exits are worse when liquidity is split across pools, and better
 * when the sale is worked slowly or routed elsewhere.
 *
 * Method: for a sell of S USD of tokens into a pool with USD-side reserve
 * R, the pool pays out R*S/(R+S) USD, so the average price impact is
 * S/(R+S). Computed for 1%, 5% and 10% of total supply.
 *
 * Severity (on the 1% and 5% cases):
 * - selling 1% of supply moves price > 20%  → high
 * - selling 5% of supply moves price > 20%  → watch
 * - selling 10% of supply moves price > 50% → watch
 * - otherwise                                → info (exit impact modest)
 *
 * Needs: liquidityUsd, priceUsd, totalSupply + decimals. Any missing
 * input → the check is omitted with a reason, never guessed.
 */
import type { SignalInput, SignalResult } from "./types";
import { fmtPct, fmtUsd, supplyToTokens } from "./util";

const SOURCE_URL = (token: SignalInput["token"]) =>
  token.sourceUrls["coingecko"] ?? token.sourceUrls["dexscreener"] ?? "";

const SELL_FRACTIONS = [0.01, 0.05, 0.1] as const;

export interface ExitImpactRow {
  fraction: number;
  tokensSold: number;
  sellValueUsd: number;
  estimatedReceivedUsd: number;
  estimatedImpactPct: number;
}

/** Pure constant-product estimate. Exported for tests and the memo. */
export function estimateExitImpact(
  liquidityUsd: number,
  sellValueUsd: number,
): { receivedUsd: number; impactPct: number } {
  const reserveUsd = liquidityUsd / 2;
  if (reserveUsd <= 0 || sellValueUsd <= 0) return { receivedUsd: 0, impactPct: 0 };
  const receivedUsd = (reserveUsd * sellValueUsd) / (reserveUsd + sellValueUsd);
  const impactPct = (sellValueUsd / (reserveUsd + sellValueUsd)) * 100;
  return { receivedUsd, impactPct };
}

const ASSUMPTIONS =
  "Estimate only, from current reserves — not a prediction. Assumes all reported liquidity sits in one constant-product pool, split 50/50 by value (USD-side reserve = liquidity / 2), with no fees, no other pools or venues, and reserves fixed while the sale executes. Real exits differ: split liquidity and market orders make it worse; working the sale slowly or routing across venues makes it better.";

export function detectExitImpact(input: SignalInput): SignalResult {
  const { token } = input;
  const findings: SignalResult["findings"] = [];
  const unavailable: string[] = [];
  const sourceUrl = SOURCE_URL(token);

  if (token.liquidityUsd == null) {
    unavailable.push("Liquidity was not reported, so the exit-impact estimate could not be computed.");
    return { findings, unavailable };
  }
  if (token.priceUsd == null) {
    unavailable.push("Price was not reported, so the exit-impact estimate could not be computed.");
    return { findings, unavailable };
  }
  const totalSupply = supplyToTokens(token.totalSupply, token.decimals);
  if (totalSupply == null) {
    unavailable.push(
      token.totalSupply == null
        ? "Total supply was not reported, so the exit-impact estimate could not be computed."
        : "Token decimals were not reported, so the raw total supply could not be converted to whole tokens and the exit-impact estimate could not be computed.",
    );
    return { findings, unavailable };
  }

  const rows: ExitImpactRow[] = SELL_FRACTIONS.map((fraction) => {
    const tokensSold = totalSupply * fraction;
    const sellValueUsd = tokensSold * token.priceUsd!;
    const { receivedUsd, impactPct } = estimateExitImpact(token.liquidityUsd!, sellValueUsd);
    return { fraction, tokensSold, sellValueUsd, estimatedReceivedUsd: receivedUsd, estimatedImpactPct: impactPct };
  });

  const evidence = rows.map((r) => ({
    label: `Selling ${(r.fraction * 100).toFixed(0)}% of supply (${fmtUsd(r.sellValueUsd)} of tokens)`,
    value: `receives ≈ ${fmtUsd(r.estimatedReceivedUsd)} — average price impact ≈ ${fmtPct(r.estimatedImpactPct)}`,
    sourceUrl,
  }));
  evidence.unshift(
    { label: "Liquidity (USD)", value: fmtUsd(token.liquidityUsd), sourceUrl },
    { label: "Price (USD)", value: `$${token.priceUsd}`, sourceUrl },
    { label: "Total supply", value: totalSupply.toLocaleString("en-US", { maximumFractionDigits: 0 }), sourceUrl },
  );

  const impact1 = rows[0].estimatedImpactPct;
  const impact5 = rows[1].estimatedImpactPct;
  const impact10 = rows[2].estimatedImpactPct;

  if (impact1 > 20) {
    findings.push({
      id: "exit-impact-severe",
      severity: "high",
      title: "Selling even 1% of supply would crash the price",
      summary: `Selling 1% of total supply (≈ ${fmtUsd(rows[0].sellValueUsd)}) into current liquidity is estimated to move the average execution price by ${fmtPct(impact1)}. Holders of any size cannot exit at anything near the quoted price.`,
      evidence,
      uncertainty: ASSUMPTIONS,
    });
  } else if (impact5 > 20) {
    findings.push({
      id: "exit-impact-high",
      severity: "watch",
      title: "A 5% sell would move the price sharply",
      summary: `Selling 5% of total supply (≈ ${fmtUsd(rows[1].sellValueUsd)}) is estimated to move the average execution price by ${fmtPct(impact5)}. Small holders can exit; larger holders cannot do so quickly at the quoted price.`,
      evidence,
      uncertainty: ASSUMPTIONS,
    });
  } else if (impact10 > 50) {
    findings.push({
      id: "exit-impact-large",
      severity: "watch",
      title: "A 10% sell would halve the execution price",
      summary: `Selling 10% of total supply (≈ ${fmtUsd(rows[2].sellValueUsd)}) is estimated to move the average execution price by ${fmtPct(impact10)}. Exits of whale size would be very costly.`,
      evidence,
      uncertainty: ASSUMPTIONS,
    });
  } else {
    findings.push({
      id: "exit-impact-modest",
      severity: "info",
      title: "Exit impact looks modest at current liquidity",
      summary: `Selling 1% of supply is estimated to move the average execution price by only ${fmtPct(impact1)}, and 10% by ${fmtPct(impact10)} — the pool is deep enough for orderly exits at these sizes.`,
      evidence,
      uncertainty: ASSUMPTIONS,
    });
  }

  return { findings, unavailable };
}
