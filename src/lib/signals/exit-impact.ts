/**
 * Exit impact — a QUALIFIED ESTIMATE of what selling X% of total supply
 * into current liquidity would do, using a constant-product approximation.
 *
 * THIS IS AN ESTIMATE FROM CURRENT RESERVES, NOT A PREDICTION and NOT a
 * guaranteed execution price.
 *
 * Two views:
 * - `detectExitImpact` (aggregate): the original single-pool view. It
 *   treats all reported liquidity as one constant-product pool, 50/50
 *   by value. Kept for tokens with no per-pool data.
 * - `detectPoolAwareExitImpact` (per pool): the pool-aware view. Each
 *   pool is estimated from its own reserves and its own reported fee,
 *   the sell is split across usable pools in proportion to their
 *   reserves, and pools that cannot be modelled (concentrated
 *   liquidity, unknown model, missing reserves) are excluded with a
 *   reason — never folded into a fake number. Route coverage is
 *   reported honestly.
 *
 * Constant-product maths per pool: for a sell of S USD of tokens into
 * a pool whose quote-side reserve is R USD, the pool pays out
 * R*S/(R+S) USD, so the average price impact is S/(R+S). For a
 * constant-product pool the two sides are equal in value at the pool
 * price, so R = total reserve / 2. A reported pool fee is charged on
 * the input first: only S*(1-fee) enters the pool.
 *
 * Assumptions (stated in every finding):
 * - Reserves are the snapshot at the quote timestamp; they do not
 *   change while the sale executes.
 * - The sale is a single market sell, split across usable pools in
 *   proportion to their reserves.
 * - No route quotes are compared: this codebase has no supported quote
 *   source (no Jupiter/aggregator client), so the estimate uses
 *   per-pool reserves only.
 * - Pools whose model is not constant-product cannot be estimated
 *   from reserves alone and are excluded.
 * Real exits are worse when liquidity is split across pools or the
 * sale is one market order, and better when the sale is worked slowly
 * or routed across venues.
 *
 * Severity (on the 1% and 5% cases, aggregate impact):
 * - selling 1% of supply moves price > 20%  → high
 * - selling 5% of supply moves price > 20%  → watch
 * - selling 10% of supply moves price > 50% → watch
 * - otherwise                                → info (exit impact modest)
 *
 * Needs: priceUsd, totalSupply + decimals, and (pool-aware view) at
 * least one usable pool. Any missing input → the check is omitted with
 * a reason, never guessed.
 */
import type { SignalInput, SignalResult } from "./types";
import { fmtPct, fmtUsd, supplyToTokens } from "./util";

const SOURCE_URL = (token: SignalInput["token"]) =>
  token.sourceUrls["coingecko"] ?? token.sourceUrls["dexscreener"] ?? "";

const SELL_FRACTIONS = [0.01, 0.05, 0.1] as const;

/** Pool model as classified from the DEX id. */
export type PoolModel = "constant-product" | "concentrated-liquidity" | "unknown";

/**
 * Classify a pool's model from its CoinGecko DEX id. Only
 * constant-product AMMs can be estimated from reserves alone:
 * concentrated-liquidity pools (CLMM / DLMM) need tick-level data
 * that the data source does not provide, and anything else is
 * unknown rather than assumed.
 */
export function poolModelForDex(dexId: string | null | undefined): PoolModel {
  if (!dexId) return "unknown";
  const id = dexId.toLowerCase();
  if (id === "raydium" || id === "pumpswap") return "constant-product";
  if (
    id === "raydium-clmm" ||
    id === "orca" ||
    id === "orca-whirlpool" ||
    id === "meteora" ||
    id === "meteora-dlmm" ||
    id === "meteora-damm" ||
    id === "meteora-damm-v2"
  ) {
    return "concentrated-liquidity";
  }
  return "unknown";
}

/** One pool as the exit simulator consumes it. */
export interface ExitPool {
  poolAddress: string;
  dexId: string | null;
  name?: string;
  /** Current total reserves, USD. Null = not reported. */
  reserveUsd: number | null;
  /** Reported pool fee, percent (0.25 = 0.25%). Null = not reported. */
  feePct: number | null;
  /** Pool model; defaults to the DEX-id classification when omitted. */
  model?: PoolModel;
}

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

export interface PoolExitEstimate {
  poolAddress: string;
  dexId: string | null;
  name?: string;
  model: PoolModel;
  status: "ok" | "unavailable";
  /** Why this pool could not be estimated (when unavailable). */
  reason?: string;
  reserveUsd: number | null;
  feePct: number | null;
  /** Share of the sell routed to this pool, USD (ok only). */
  sellValueUsd?: number;
  /** Fee charged on the routed share, USD (0 when the fee is unreported). */
  feeUsd?: number;
  receivedUsd?: number;
  impactPct?: number;
  warnings?: string[];
}

export interface MultiPoolExitEstimate {
  pools: PoolExitEstimate[];
  totalSellValueUsd: number;
  totalReceivedUsd: number;
  /** Aggregate average price impact across usable pools, percent. */
  aggregateImpactPct: number;
  /** Usable reserves as a share of all reported reserves (null when none reported). */
  coveragePct: number | null;
  coveredReserveUsd: number;
  totalReserveUsd: number;
  /** Total fees charged across usable pools, USD (0 when no fee was reported). */
  feesTotalUsd: number;
  /** True when at least one usable pool reported a fee. */
  feesKnown: boolean;
  /** Quote timestamp (ISO) of the reserve snapshot used. */
  quoteTimestamp: string;
  warnings: string[];
  assumptions: string;
}

/**
 * Estimate one pool's payout for a sell of `sellValueUsd` into it.
 * Returns `unavailable` with a reason for concentrated-liquidity or
 * unknown models and for missing/zero reserves — never a fake number.
 */
export function estimatePoolExitImpact(
  pool: ExitPool,
  sellValueUsd: number,
): PoolExitEstimate {
  const model = pool.model ?? poolModelForDex(pool.dexId);
  const base: PoolExitEstimate = {
    poolAddress: pool.poolAddress,
    dexId: pool.dexId,
    model,
    status: "unavailable",
    reserveUsd: pool.reserveUsd,
    feePct: pool.feePct,
  };
  if (pool.name !== undefined) base.name = pool.name;

  if (model === "concentrated-liquidity") {
    return {
      ...base,
      reason: `Pool ${pool.poolAddress} is a concentrated-liquidity pool (${pool.dexId ?? "unknown DEX"}), so a constant-product estimate does not apply — tick-level liquidity data is not available, and no estimate is given for this pool.`,
    };
  }
  if (model === "unknown") {
    return {
      ...base,
      reason: `Pool ${pool.poolAddress} runs on an unrecognised pool model (${pool.dexId ?? "unknown DEX"}), so no exit estimate can be computed for it — the model was not assumed.`,
    };
  }
  if (pool.reserveUsd == null || !Number.isFinite(pool.reserveUsd)) {
    return {
      ...base,
      reason: `Pool ${pool.poolAddress} did not report reserves, so no exit estimate can be computed for it.`,
    };
  }
  if (pool.reserveUsd <= 0) {
    return {
      ...base,
      reason: `Pool ${pool.poolAddress} reports zero reserves, so it cannot absorb a sell.`,
    };
  }
  if (sellValueUsd <= 0 || !Number.isFinite(sellValueUsd)) {
    return { ...base, reason: "The sell size must be a positive number." };
  }

  const quoteReserveUsd = pool.reserveUsd / 2;
  const feeFraction =
    pool.feePct != null && Number.isFinite(pool.feePct) && pool.feePct >= 0
      ? Math.min(pool.feePct, 100) / 100
      : 0;
  const feeUsd = sellValueUsd * feeFraction;
  const effectiveSell = sellValueUsd - feeUsd;
  const receivedUsd =
    (quoteReserveUsd * effectiveSell) / (quoteReserveUsd + effectiveSell);
  const impactPct = (effectiveSell / (quoteReserveUsd + effectiveSell)) * 100;

  const warnings: string[] = [];
  if (pool.feePct == null) {
    warnings.push("Fee not reported for this pool — the estimate excludes fees.");
  }
  if (sellValueUsd > quoteReserveUsd) {
    warnings.push(
      "Trade size exceeds this pool's quote-side reserve — the estimate is at the extreme of the constant-product model and a real execution would likely fail, be heavily sandwiched, or need to be worked in smaller pieces.",
    );
  } else if (impactPct > 90) {
    warnings.push(
      "Estimated impact is above 90% — the sale would almost entirely consume this pool's depth.",
    );
  }

  return {
    ...base,
    status: "ok",
    sellValueUsd,
    feeUsd,
    receivedUsd,
    impactPct,
    warnings,
  };
}

/**
 * Estimate a sell split across several pools. The sell is routed in
 * proportion to each usable pool's reserves (stated assumption);
 * unusable pools are excluded with reasons and the coverage share is
 * reported, so the aggregate never pretends to cover liquidity it
 * could not model.
 */
export function estimateMultiPoolExitImpact(
  pools: ExitPool[],
  sellValueUsd: number,
  quoteTimestamp: string = new Date().toISOString(),
): MultiPoolExitEstimate {
  const totalReserveUsd = pools.reduce(
    (sum, p) =>
      p.reserveUsd != null && Number.isFinite(p.reserveUsd) && p.reserveUsd > 0
        ? sum + p.reserveUsd
        : sum,
    0,
  );

  // First pass: which pools are usable at all (model + reserves).
  const usable = pools.filter((p) => {
    const model = p.model ?? poolModelForDex(p.dexId);
    return (
      model === "constant-product" &&
      p.reserveUsd != null &&
      Number.isFinite(p.reserveUsd) &&
      p.reserveUsd > 0
    );
  });
  const coveredReserveUsd = usable.reduce((sum, p) => sum + (p.reserveUsd as number), 0);
  const coveragePct =
    totalReserveUsd > 0 ? (coveredReserveUsd / totalReserveUsd) * 100 : null;

  const perPool: PoolExitEstimate[] = pools.map((pool) => {
    if (!usable.includes(pool)) {
      // Reuse the single-pool estimator so the reason is identical.
      return estimatePoolExitImpact(pool, sellValueUsd);
    }
    const share =
      coveredReserveUsd > 0
        ? sellValueUsd * ((pool.reserveUsd as number) / coveredReserveUsd)
        : 0;
    return estimatePoolExitImpact(pool, share);
  });

  const okPools = perPool.filter((p) => p.status === "ok");
  const totalReceivedUsd = okPools.reduce((sum, p) => sum + (p.receivedUsd ?? 0), 0);
  const feesTotalUsd = okPools.reduce((sum, p) => sum + (p.feeUsd ?? 0), 0);
  const feesKnown = okPools.some((p) => p.feePct != null);
  const aggregateImpactPct =
    sellValueUsd > 0
      ? Math.max(0, ((sellValueUsd - totalReceivedUsd) / sellValueUsd) * 100)
      : 0;

  const warnings: string[] = [];
  for (const p of okPools) warnings.push(...(p.warnings ?? []));
  if (okPools.length === 0) {
    warnings.push("No pool could be estimated — the aggregate covers no liquidity.");
  } else if (coveragePct != null && coveragePct < 100) {
    warnings.push(
      `Route covers only ${coveragePct.toFixed(1)}% of reported reserves — ${pools.length - okPools.length} pool(s) could not be modelled and are excluded from this estimate.`,
    );
  }
  if (!feesKnown && okPools.length > 0) {
    warnings.push("No usable pool reported a fee, so this estimate excludes trading fees entirely.");
  }

  const assumptions =
    "Estimate only, from current per-pool reserves — not a prediction and not a guaranteed execution price. " +
    "Each usable pool is modelled as a constant-product pool with its two sides equal in value at the pool price (quote-side reserve = total reserve / 2); " +
    "the sell is split across usable pools in proportion to their reserves; reserves are fixed at the quote timestamp while the sale executes; " +
    "no route quotes were compared because this codebase has no supported quote source, so the estimate uses per-pool reserves only. " +
    "Pools that could not be modelled are excluded, never estimated. Real exits differ: split liquidity and market orders make it worse; working the sale slowly or routing across venues makes it better.";

  return {
    pools: perPool,
    totalSellValueUsd: sellValueUsd,
    totalReceivedUsd,
    aggregateImpactPct,
    coveragePct,
    coveredReserveUsd,
    totalReserveUsd,
    feesTotalUsd,
    feesKnown,
    quoteTimestamp,
    warnings,
    assumptions,
  };
}

const ASSUMPTIONS =
  "Estimate only, from current reserves — not a prediction. Assumes all reported liquidity sits in one constant-product pool, split 50/50 by value (USD-side reserve = liquidity / 2), with no fees, no other pools or venues, and reserves fixed while the sale executes. Real exits differ: split liquidity and market orders make it worse; working the sale slowly or routing across venues makes it better. This aggregate figure does not use per-pool reserves; where pool-level data is available, the pool-aware estimate is the more precise view.";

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

/**
 * Pool-aware exit-impact detector. Same sell fractions (1%, 5%, 10%
 * of supply) and severity thresholds as the aggregate view, but every
 * estimate is computed per pool from that pool's own reserves and fee,
 * with per-pool breakdowns, route coverage, quote timestamp and
 * limitations in the evidence. Pools that cannot be modelled are
 * reported as unavailable, never estimated.
 *
 * `pools` comes from the pool-history layer (CoinGecko onchain pools);
 * `quoteTimestamp` is the ISO time the reserves were fetched. When no
 * pool data is supplied the check is omitted with a reason — it does
 * not silently fall back to the aggregate view.
 */
export function detectPoolAwareExitImpact(
  input: SignalInput,
  pools: ExitPool[] | null | undefined,
  quoteTimestamp: string = new Date().toISOString(),
): SignalResult {
  const { token } = input;
  const findings: SignalResult["findings"] = [];
  const unavailable: string[] = [];
  const sourceUrl = SOURCE_URL(token);

  if (token.priceUsd == null) {
    unavailable.push("Price was not reported, so the pool-aware exit-impact estimate could not be computed.");
    return { findings, unavailable };
  }
  const totalSupply = supplyToTokens(token.totalSupply, token.decimals);
  if (totalSupply == null) {
    unavailable.push(
      token.totalSupply == null
        ? "Total supply was not reported, so the pool-aware exit-impact estimate could not be computed."
        : "Token decimals were not reported, so the raw total supply could not be converted to whole tokens and the pool-aware exit-impact estimate could not be computed.",
    );
    return { findings, unavailable };
  }
  if (!pools || pools.length === 0) {
    unavailable.push(
      "No pool-level reserve data was available, so the pool-aware exit-impact estimate could not run (only the aggregate liquidity figure was checked).",
    );
    return { findings, unavailable };
  }

  const rows = SELL_FRACTIONS.map((fraction) => {
    const tokensSold = totalSupply * fraction;
    const sellValueUsd = tokensSold * token.priceUsd!;
    const estimate = estimateMultiPoolExitImpact(pools, sellValueUsd, quoteTimestamp);
    return { fraction, tokensSold, sellValueUsd, estimate };
  });

  const usablePools = rows[0].estimate.pools.filter((p) => p.status === "ok");
  if (usablePools.length === 0) {
    for (const p of rows[0].estimate.pools) {
      unavailable.push(p.reason ?? `Pool ${p.poolAddress} could not be estimated.`);
    }
    unavailable.push("No pool could be modelled, so the pool-aware exit-impact estimate could not run.");
    return { findings, unavailable };
  }

  const first = rows[0].estimate;
  const evidence = [
    {
      label: "Quote timestamp (reserves as of)",
      value: first.quoteTimestamp,
      sourceUrl,
    },
    {
      label: "Route coverage",
      value:
        first.coveragePct != null
          ? `${first.coveragePct.toFixed(1)}% of reported reserves (${fmtUsd(first.coveredReserveUsd)} of ${fmtUsd(first.totalReserveUsd)}) across ${usablePools.length} of ${pools.length} pool(s)`
          : "No reserves were reported, so coverage could not be computed",
      sourceUrl,
    },
    {
      label: "Fees",
      value: first.feesKnown
        ? `Pool fees applied where reported — total ≈ ${fmtUsd(first.feesTotalUsd)} on the 1% sell`
        : "No usable pool reported a fee, so these estimates exclude trading fees entirely",
      sourceUrl,
    },
    ...first.pools.map((p) =>
      p.status === "ok"
        ? {
            label: `Pool ${p.poolAddress.slice(0, 8)}… (${p.dexId ?? "unknown DEX"})`,
            value: `reserve ${fmtUsd(p.reserveUsd)}${p.feePct != null ? `, fee ${p.feePct}%` : ", fee not reported"} — 1% sell share ${fmtUsd(p.sellValueUsd ?? 0)} → receives ≈ ${fmtUsd(p.receivedUsd ?? 0)} (impact ≈ ${fmtPct(p.impactPct)})`,
            sourceUrl,
          }
        : {
            label: `Pool ${p.poolAddress.slice(0, 8)}… (${p.dexId ?? "unknown DEX"})`,
            value: `excluded — ${p.reason ?? "could not be estimated"}`,
            sourceUrl,
          },
    ),
    ...rows.map((r) => ({
      label: `Selling ${(r.fraction * 100).toFixed(0)}% of supply (${fmtUsd(r.sellValueUsd)} of tokens)`,
      value: `receives ≈ ${fmtUsd(r.estimate.totalReceivedUsd)} across ${usablePools.length} pool(s) — aggregate average price impact ≈ ${fmtPct(r.estimate.aggregateImpactPct)}`,
      sourceUrl,
    })),
  ];

  const impact1 = rows[0].estimate.aggregateImpactPct;
  const impact5 = rows[1].estimate.aggregateImpactPct;
  const impact10 = rows[2].estimate.aggregateImpactPct;
  const limitations = [
    ...new Set(rows.flatMap((r) => r.estimate.warnings)),
  ].join(" ");
  const uncertainty = `${first.assumptions}${limitations ? ` Limitations: ${limitations}` : ""}`;

  if (impact1 > 20) {
    findings.push({
      id: "exit-pool-severe",
      severity: "high",
      title: "Selling even 1% of supply would crash the price",
      summary: `Selling 1% of total supply (≈ ${fmtUsd(rows[0].sellValueUsd)}) across the modelled pools is estimated to move the average execution price by ${fmtPct(impact1)}. Holders of any size cannot exit at anything near the quoted price.`,
      evidence,
      uncertainty,
    });
  } else if (impact5 > 20) {
    findings.push({
      id: "exit-pool-high",
      severity: "watch",
      title: "A 5% sell would move the price sharply",
      summary: `Selling 5% of total supply (≈ ${fmtUsd(rows[1].sellValueUsd)}) across the modelled pools is estimated to move the average execution price by ${fmtPct(impact5)}. Small holders can exit; larger holders cannot do so quickly at the quoted price.`,
      evidence,
      uncertainty,
    });
  } else if (impact10 > 50) {
    findings.push({
      id: "exit-pool-large",
      severity: "watch",
      title: "A 10% sell would halve the execution price",
      summary: `Selling 10% of total supply (≈ ${fmtUsd(rows[2].sellValueUsd)}) across the modelled pools is estimated to move the average execution price by ${fmtPct(impact10)}. Exits of whale size would be very costly.`,
      evidence,
      uncertainty,
    });
  } else {
    findings.push({
      id: "exit-pool-modest",
      severity: "info",
      title: "Exit impact looks modest at current liquidity",
      summary: `Selling 1% of supply is estimated to move the average execution price by only ${fmtPct(impact1)}, and 10% by ${fmtPct(impact10)} — the modelled pools are deep enough for orderly exits at these sizes.`,
      evidence,
      uncertainty,
    });
  }

  return { findings, unavailable };
}
