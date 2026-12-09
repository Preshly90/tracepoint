/**
 * Liquidity deterioration — flags thinning liquidity.
 *
 * Inputs: token.liquidityUsd, token.marketCapUsd, and (where available)
 * a liquidity time series via `series.liquidity`.
 *
 * Thresholds (documented, deterministic):
 * - liquidity / market-cap ratio < 2%            → high
 * - ratio 2–10%                                  → watch
 * - ratio >= 10%                                 → info (depth adequate)
 * - absolute liquidity < $10,000                 → high (regardless of ratio)
 * - liquidity series first→last fall > 30%       → high
 * - liquidity series fall 15–30%                 → watch
 */
import type { SignalInput, SignalResult } from "./types";
import { fmtPct, fmtUsd, pctChange } from "./util";
import { validateSeries } from "../history";

const COINGECKO_URL = (token: SignalInput["token"]) =>
  token.sourceUrls["coingecko"] ?? token.sourceUrls["dexscreener"] ?? "";

const DAY_MS = 86_400_000;

export function detectLiquidityDeterioration(input: SignalInput): SignalResult {
  const { token, series } = input;
  const findings: SignalResult["findings"] = [];
  const unavailable: string[] = [];
  const sourceUrl = COINGECKO_URL(token);

  const liquidity = token.liquidityUsd;
  const mcap = token.marketCapUsd;

  if (liquidity == null) {
    unavailable.push("Liquidity (USD) was not reported by the data source, so the liquidity-depth check could not run.");
  } else if (mcap == null || mcap <= 0) {
    unavailable.push("Market cap was not reported, so the liquidity-to-market-cap ratio could not be computed.");
    if (liquidity < 10_000) {
      findings.push({
        id: "liq-absolute-thin",
        severity: "high",
        title: "Very thin absolute liquidity",
        summary: `Reported liquidity is ${fmtUsd(liquidity)} — under $10,000. Even small trades can move the price sharply, and exiting a position may be difficult.`,
        evidence: [{ label: "Liquidity (USD)", value: fmtUsd(liquidity), sourceUrl }],
        uncertainty:
          "Liquidity is reported for the pools the data source tracks. Other pools or venues may hold additional liquidity that is not counted here, so this is a lower-bound view.",
      });
    }
  } else {
    const ratio = liquidity / mcap;
    const ratioPct = ratio * 100;
    if (liquidity < 10_000 || ratio < 0.02) {
      findings.push({
        id: "liq-thin-vs-mcap",
        severity: "high",
        title: "Liquidity is thin relative to market cap",
        summary: `Liquidity of ${fmtUsd(liquidity)} is only ${ratioPct.toFixed(2)}% of a ${fmtUsd(mcap)} market cap. The market is shallow: modest sell pressure can move the price a long way.`,
        evidence: [
          { label: "Liquidity (USD)", value: fmtUsd(liquidity), sourceUrl },
          { label: "Market cap (USD)", value: fmtUsd(mcap), sourceUrl },
          { label: "Liquidity / market cap", value: `${ratioPct.toFixed(2)}%`, sourceUrl },
        ],
        uncertainty:
          "A low ratio flags thin markets for investigation; it does not by itself prove manipulation or an imminent price move. Liquidity on untracked venues is not counted.",
      });
    } else if (ratio < 0.1) {
      findings.push({
        id: "liq-watch-vs-mcap",
        severity: "watch",
        title: "Liquidity is modest relative to market cap",
        summary: `Liquidity of ${fmtUsd(liquidity)} is ${ratioPct.toFixed(2)}% of a ${fmtUsd(mcap)} market cap — workable for small trades, but large orders would likely move the price.`,
        evidence: [
          { label: "Liquidity (USD)", value: fmtUsd(liquidity), sourceUrl },
          { label: "Market cap (USD)", value: fmtUsd(mcap), sourceUrl },
          { label: "Liquidity / market cap", value: `${ratioPct.toFixed(2)}%`, sourceUrl },
        ],
        uncertainty:
          "A modest ratio is common for small tokens. It flags limited depth, not wrongdoing.",
      });
    } else {
      findings.push({
        id: "liq-depth-adequate",
        severity: "info",
        title: "Liquidity depth looks adequate",
        summary: `Liquidity of ${fmtUsd(liquidity)} is ${ratioPct.toFixed(1)}% of market cap — comparatively deep for a token of this size.`,
        evidence: [
          { label: "Liquidity (USD)", value: fmtUsd(liquidity), sourceUrl },
          { label: "Market cap (USD)", value: fmtUsd(mcap), sourceUrl },
          { label: "Liquidity / market cap", value: `${ratioPct.toFixed(2)}%`, sourceUrl },
        ],
        uncertainty: "Depth is a snapshot at investigation time; liquidity can be added or removed at any time.",
      });
    }
  }

  // Liquidity trend from the reserve/liquidity series, where available.
  // The series is validated first: a missing, sparse, stale or invalid
  // series means the trend check reports that it could not run — never
  // a finding from nothing. Only cleaned, aligned points are used.
  const validation = validateSeries(series?.liquidity, {
    minPoints: 2,
    expectedIntervalMs: DAY_MS,
    maxAgeMs: 2 * DAY_MS,
    seriesLabel: "liquidity",
    checkLabel: "liquidity-trend",
  });
  if (validation.status !== "ok") {
    unavailable.push(validation.reason as string);
  } else {
    const liqSeries = validation.points;
    const first = liqSeries[0].value;
    const last = liqSeries[liqSeries.length - 1].value;
    const change = pctChange(first, last);
    if (change == null) {
      unavailable.push("The liquidity series starts at zero, so its percentage change could not be computed.");
    } else {
      if (change <= -30) {
        findings.push({
          id: "liq-trend-falling-fast",
          severity: "high",
          title: "Liquidity has fallen sharply",
          summary: `Liquidity fell ${fmtPct(change)} over the observed window (${fmtUsd(first)} → ${fmtUsd(last)}). Liquidity leaving the pool is a classic early warning worth checking before trading.`,
          evidence: [
            { label: "Liquidity at window start", value: fmtUsd(first), sourceUrl },
            { label: "Liquidity at window end", value: fmtUsd(last), sourceUrl },
            { label: "Change", value: fmtPct(change), sourceUrl },
          ],
          uncertainty:
            "Liquidity can fall for benign reasons (a provider rebalancing, a pool migration). A fall flags thinning depth; it does not prove an exit is under way.",
        });
      } else if (change <= -15) {
        findings.push({
          id: "liq-trend-falling",
          severity: "watch",
          title: "Liquidity is drifting down",
          summary: `Liquidity fell ${fmtPct(change)} over the observed window (${fmtUsd(first)} → ${fmtUsd(last)}).`,
          evidence: [
            { label: "Liquidity at window start", value: fmtUsd(first), sourceUrl },
            { label: "Liquidity at window end", value: fmtUsd(last), sourceUrl },
            { label: "Change", value: fmtPct(change), sourceUrl },
          ],
          uncertainty: "A moderate drift can be normal pool activity. Watch whether the trend continues.",
        });
      }
    }
  }

  return { findings, unavailable };
}
