/**
 * Volume anomalies — flags unusual spikes or droughts.
 *
 * Inputs: token.volume24hUsd, token.marketCapUsd, and (where available)
 * a daily volume series via `series.volume` (one point per day, oldest
 * first, latest point = the current 24h volume).
 *
 * Thresholds (documented, deterministic):
 * - 24h volume vs 7-day median volume: > 3x   → high (spike)
 * - 24h volume vs 7-day median: 2–3x          → watch (spike)
 * - 24h volume vs 7-day median: < 0.25x       → watch (drought)
 * - 24h volume / market cap: > 1.0            → high (turnover exceeds the whole market cap in a day)
 * - 24h volume / market cap: 0.25–1.0         → watch (very high turnover)
 * - 24h volume / market cap: < 0.001          → watch (near-dormant)
 */
import type { SignalInput, SignalResult } from "./types";
import { fmtPct, fmtUsd, median } from "./util";
import { validateSeries } from "../history";

const SOURCE_URL = (token: SignalInput["token"]) =>
  token.sourceUrls["coingecko"] ?? token.sourceUrls["dexscreener"] ?? "";

const DAY_MS = 86_400_000;

export function detectVolumeAnomalies(input: SignalInput): SignalResult {
  const { token, series } = input;
  const findings: SignalResult["findings"] = [];
  const unavailable: string[] = [];
  const sourceUrl = SOURCE_URL(token);

  const volume = token.volume24hUsd;
  const mcap = token.marketCapUsd;

  if (volume == null) {
    unavailable.push("24h volume was not reported, so no volume check could run.");
    return { findings, unavailable };
  }

  // Volume vs 7-day median (needs a daily volume series; last point is today).
  // The series is validated first: a missing, sparse, stale or invalid
  // series means the check reports that it could not run — never a
  // finding from nothing. Only cleaned, aligned points are used.
  const validation = validateSeries(series?.volume, {
    minPoints: 8,
    expectedIntervalMs: DAY_MS,
    maxAgeMs: 2 * DAY_MS,
    seriesLabel: "volume",
    checkLabel: "volume-vs-7-day-median",
  });
  if (validation.status !== "ok") {
    unavailable.push(validation.reason as string);
  } else {
    const volSeries = validation.points;
    // Median of the 7 days before today.
    const priorWeek = volSeries.slice(-8, -1).map((p) => p.value);
    const med = median(priorWeek);
    if (med != null && med > 0) {
      const ratio = volume / med;
      if (ratio > 3) {
        findings.push({
          id: "vol-spike-vs-median",
          severity: "high",
          title: "Volume spike vs the 7-day median",
          summary: `24h volume of ${fmtUsd(volume)} is ${ratio.toFixed(1)}x the 7-day median of ${fmtUsd(med)}. A spike this large often follows news, a listing — or coordinated attention.`,
          evidence: [
            { label: "24h volume (USD)", value: fmtUsd(volume), sourceUrl },
            { label: "7-day median daily volume (USD)", value: fmtUsd(med), sourceUrl },
            { label: "Volume / 7-day median", value: `${ratio.toFixed(2)}x`, sourceUrl },
          ],
          uncertainty:
            "A spike flags unusual activity for investigation; it does not prove wash trading or manipulation. Check what event, if any, lines up with the spike.",
        });
      } else if (ratio > 2) {
        findings.push({
          id: "vol-elevated-vs-median",
          severity: "watch",
          title: "Volume elevated vs the 7-day median",
          summary: `24h volume of ${fmtUsd(volume)} is ${ratio.toFixed(1)}x the 7-day median of ${fmtUsd(med)}.`,
          evidence: [
            { label: "24h volume (USD)", value: fmtUsd(volume), sourceUrl },
            { label: "7-day median daily volume (USD)", value: fmtUsd(med), sourceUrl },
            { label: "Volume / 7-day median", value: `${ratio.toFixed(2)}x`, sourceUrl },
          ],
          uncertainty: "Elevated volume can be organic interest. Note it and see whether it persists.",
        });
      } else if (ratio < 0.25) {
        findings.push({
          id: "vol-drought-vs-median",
          severity: "watch",
          title: "Volume drought vs the 7-day median",
          summary: `24h volume of ${fmtUsd(volume)} is only ${fmtPct((ratio - 1) * 100)} of the 7-day median (${fmtUsd(med)}). Trading has gone quiet compared with the recent norm.`,
          evidence: [
            { label: "24h volume (USD)", value: fmtUsd(volume), sourceUrl },
            { label: "7-day median daily volume (USD)", value: fmtUsd(med), sourceUrl },
            { label: "Volume / 7-day median", value: `${ratio.toFixed(2)}x`, sourceUrl },
          ],
          uncertainty:
            "A drought can simply be waning interest. It matters most combined with thin liquidity: a quiet, shallow market is easy to move.",
        });
      }
    }
  }

  // Volume / market-cap ratio (snapshot check, always available when both exist).
  if (mcap == null || mcap <= 0) {
    unavailable.push("Market cap was not reported, so the volume-to-market-cap ratio could not be computed.");
  } else {
    const ratio = volume / mcap;
    if (ratio > 1) {
      findings.push({
        id: "vol-turnover-extreme",
        severity: "high",
        title: "24h volume exceeds the entire market cap",
        summary: `24h volume of ${fmtUsd(volume)} is ${ratio.toFixed(2)}x the ${fmtUsd(mcap)} market cap — the whole market cap turned over more than once in a day. Turnover this high is unusual and deserves a closer look at who is trading.`,
        evidence: [
          { label: "24h volume (USD)", value: fmtUsd(volume), sourceUrl },
          { label: "Market cap (USD)", value: fmtUsd(mcap), sourceUrl },
          { label: "Volume / market cap", value: `${ratio.toFixed(2)}x`, sourceUrl },
        ],
        uncertainty:
          "Extreme turnover can come from real demand, listings, or wash trading — the ratio alone cannot tell which. It flags the token for deeper trade-level investigation.",
      });
    } else if (ratio >= 0.25) {
      findings.push({
        id: "vol-turnover-high",
        severity: "watch",
        title: "24h volume is very high vs market cap",
        summary: `24h volume of ${fmtUsd(volume)} is ${ratio.toFixed(2)}x the ${fmtUsd(mcap)} market cap — heavy turnover for a token this size.`,
        evidence: [
          { label: "24h volume (USD)", value: fmtUsd(volume), sourceUrl },
          { label: "Market cap (USD)", value: fmtUsd(mcap), sourceUrl },
          { label: "Volume / market cap", value: `${ratio.toFixed(2)}x`, sourceUrl },
        ],
        uncertainty: "High turnover alone is not evidence of wrongdoing; it can be genuine interest or news-driven trading.",
      });
    } else if (ratio < 0.001) {
      findings.push({
        id: "vol-dormant",
        severity: "watch",
        title: "Token looks near-dormant",
        summary: `24h volume of ${fmtUsd(volume)} is under 0.1% of the ${fmtUsd(mcap)} market cap. Almost nobody is trading it right now, so any order of size would likely move the price.`,
        evidence: [
          { label: "24h volume (USD)", value: fmtUsd(volume), sourceUrl },
          { label: "Market cap (USD)", value: fmtUsd(mcap), sourceUrl },
          { label: "Volume / market cap", value: `${(ratio * 100).toFixed(3)}%`, sourceUrl },
        ],
        uncertainty:
          "Low volume may just mean the token is quiet or new. It flags exit difficulty, not fraud.",
      });
    }
  }

  return { findings, unavailable };
}
