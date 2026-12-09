/**
 * Price–liquidity divergence — flags price moving one way while liquidity
 * moves the other.
 *
 * Inputs: token.priceChange24h / priceChange7d and a liquidity series via
 * `series.liquidity`. The 24h window is used when both the 24h price change
 * and a liquidity series covering ~24h are present; otherwise the 7d
 * price change is compared against the full liquidity-series change.
 *
 * Thresholds (documented, deterministic):
 * - price up >= 20% while liquidity down >= 15%   → high
 * - price up >= 10% while liquidity down >= 5%    → watch
 * - price down >= 20% while liquidity up >= 15%   → watch
 *   (liquidity added into a falling price is also unusual)
 * - price up >= 5% while liquidity down at all    → info (mild divergence)
 *
 * Both series are always cited in the evidence.
 */
import type { SignalInput, SignalResult } from "./types";
import { fmtPct, fmtUsd, pctChange } from "./util";
import { validateSeries } from "../history";

const SOURCE_URL = (token: SignalInput["token"]) =>
  token.sourceUrls["coingecko"] ?? token.sourceUrls["dexscreener"] ?? "";

const DAY_MS = 86_400_000;

export function detectPriceLiquidityDivergence(input: SignalInput): SignalResult {
  const { token, series } = input;
  const findings: SignalResult["findings"] = [];
  const unavailable: string[] = [];
  const sourceUrl = SOURCE_URL(token);

  // The liquidity series is validated first: a missing, sparse, stale
  // or invalid series means the check reports that it could not run —
  // never a finding from nothing. Only cleaned, aligned points are used.
  const validation = validateSeries(series?.liquidity, {
    minPoints: 2,
    expectedIntervalMs: DAY_MS,
    maxAgeMs: 2 * DAY_MS,
    seriesLabel: "liquidity",
    checkLabel: "price–liquidity divergence",
  });
  if (validation.status !== "ok") {
    unavailable.push(validation.reason as string);
    return { findings, unavailable };
  }

  const liqSeries = validation.points;

  const liqFirst = liqSeries[0].value;
  const liqLast = liqSeries[liqSeries.length - 1].value;
  const liqChange = pctChange(liqFirst, liqLast);
  if (liqChange == null) {
    unavailable.push("The liquidity series starts at zero, so its percentage change could not be computed.");
    return { findings, unavailable };
  }

  // Prefer the 24h price change; fall back to 7d and compare against the
  // full-series liquidity change in either case.
  let priceChange: number | null = token.priceChange24h;
  let windowLabel = "24h";
  if (priceChange == null) {
    priceChange = token.priceChange7d;
    windowLabel = "7d";
  }
  if (priceChange == null) {
    unavailable.push("Neither a 24h nor a 7d price change was reported, so the price–liquidity divergence check could not run.");
    return { findings, unavailable };
  }

  const evidence = [
    { label: `Price change (${windowLabel})`, value: fmtPct(priceChange), sourceUrl },
    { label: "Liquidity at window start", value: fmtUsd(liqFirst), sourceUrl },
    { label: "Liquidity at window end", value: fmtUsd(liqLast), sourceUrl },
    { label: "Liquidity change", value: fmtPct(liqChange), sourceUrl },
  ];

  if (priceChange >= 20 && liqChange <= -15) {
    findings.push({
      id: "div-price-up-liq-down",
      severity: "high",
      title: "Price rising while liquidity falls",
      summary: `Price is up ${fmtPct(priceChange)} over ${windowLabel} while liquidity fell ${fmtPct(liqChange)} over the same window. A rally on draining liquidity is fragile: the price is being set in an increasingly shallow market.`,
      evidence,
      uncertainty:
        "Divergence flags a fragile rally for investigation; it does not prove the price is manipulated or that liquidity providers are exiting deliberately. Liquidity may have moved to another pool.",
    });
  } else if (priceChange >= 10 && liqChange <= -5) {
    findings.push({
      id: "div-price-up-liq-down-mild",
      severity: "watch",
      title: "Price rising as liquidity thins",
      summary: `Price is up ${fmtPct(priceChange)} over ${windowLabel} while liquidity fell ${fmtPct(liqChange)}. The move is happening in a thinning market.`,
      evidence,
      uncertainty:
        "A mild divergence is often benign (providers rebalancing). It is worth watching whether liquidity keeps falling as the price rises.",
    });
  } else if (priceChange <= -20 && liqChange >= 15) {
    findings.push({
      id: "div-price-down-liq-up",
      severity: "watch",
      title: "Price falling while liquidity grows",
      summary: `Price is down ${fmtPct(priceChange)} over ${windowLabel} while liquidity grew ${fmtPct(liqChange)}. Liquidity is being added into a falling price — unusual, and worth understanding before assuming the dip is being bought.`,
      evidence,
      uncertainty:
        "Liquidity added during a fall can be genuine support or a new pool being seeded. The pattern alone proves neither.",
    });
  } else if (priceChange >= 5 && liqChange < 0) {
    findings.push({
      id: "div-price-up-liq-flat-down",
      severity: "info",
      title: "Mild divergence: price up, liquidity slightly down",
      summary: `Price is up ${fmtPct(priceChange)} over ${windowLabel} while liquidity eased ${fmtPct(liqChange)} — a small divergence, not yet a warning sign.`,
      evidence,
      uncertainty: "Small divergences are normal market noise.",
    });
  }

  return { findings, unavailable };
}
