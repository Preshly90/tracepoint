/**
 * Memo builder — turns verified token data + signal findings into a
 * structured, sourced due-diligence memo.
 *
 * Deterministic: given the same inputs (including `generatedAt`), the
 * output is byte-identical. Every figure carries its source URL.
 * No figures are invented: a missing value is written as "unavailable"
 * and the section says so.
 *
 * The verdict is plain, qualified language. It is NOT financial advice.
 */
import type {
  ChartPoint,
  Finding,
  OnChainInfo,
  TokenData,
} from "./signals/types";
import { fmtNum, fmtPct, fmtUsd, supplyToTokens } from "./signals/util";

export interface MemoFigure {
  label: string;
  value: string;
  sourceUrl?: string;
}

export interface MemoSection {
  id: string;
  title: string;
  paragraphs: string[];
  figures: MemoFigure[];
}

export type VerdictLevel = "low" | "moderate" | "elevated" | "high";

export interface Memo {
  id: string;
  tokenAddress: string;
  name: string;
  symbol: string;
  generatedAt: string; // ISO timestamp, supplied by the caller
  verdict: { level: VerdictLevel; headline: string; text: string };
  sections: MemoSection[];
  findings: Finding[];
  /** Reasons individual checks could not run (data unavailable). */
  unavailable: string[];
  disclaimer: string;
}

export const MEMO_DISCLAIMER =
  "This memo is not financial advice. It summarises what the available data shows and flags patterns worth investigating; patterns do not prove fraud or wallet intent. Do your own research before making any decision. Data by CoinGecko API.";

export interface BuildMemoInput {
  token: TokenData;
  chart: ChartPoint[];
  onchain: OnChainInfo;
  findings: Finding[];
  unavailable: string[];
  /** Caller-supplied ISO timestamp — keeps the builder deterministic. */
  generatedAt: string;
}

function verdictFor(findings: Finding[]): Memo["verdict"] {
  const high = findings.filter((f) => f.severity === "high").length;
  const watch = findings.filter((f) => f.severity === "watch").length;
  if (high >= 2) {
    return {
      level: "high",
      headline: "Multiple high-severity flags — treat with caution",
      text: `${high} high-severity and ${watch} watch-level findings were raised by the checks that could run. The data points to real risks that need answers before any decision: concentrated ownership, thin liquidity, or authority risks that are listed in the red-flags section. This is not a claim that the token is a scam — it is a claim that the evidence, as it stands, does not support confidence.`,
    };
  }
  if (high === 1) {
    return {
      level: "elevated",
      headline: "One high-severity flag — investigate it before deciding",
      text: `One high-severity finding and ${watch} watch-level finding(s) were raised. The flag is specific and checkable (see the red-flags section); the question is whether it has a benign explanation. Until that is answered, confidence should stay limited.`,
    };
  }
  if (watch > 0) {
    return {
      level: "moderate",
      headline: "No high-severity flags, but things to watch",
      text: `${watch} watch-level finding(s) were raised and no high-severity ones. Nothing in the data checked so far looks immediately dangerous, but the watch items are real limitations — thin depth, quiet trading, or concentration — that would matter if you needed to exit quickly.`,
    };
  }
  return {
    level: "low",
    headline: "No material red flags in the data checked",
    text: "The checks that could run raised no high-severity or watch-level findings. That is a clean result on the data available — not a guarantee. Data was unavailable for some checks (listed below), and on-chain behaviour can change at any time.",
  };
}

export function buildMemo(input: BuildMemoInput): Memo {
  const { token, onchain, findings, unavailable, generatedAt } = input;
  const cg = token.sourceUrls["coingecko"] ?? "";
  const solscan = token.sourceUrls["solscan"] ?? token.sourceUrls["solana-explorer"] ?? "";

  const totalSupply = supplyToTokens(token.totalSupply, token.decimals);
  const topHolders = onchain.topHolders ?? [];
  const top5Pct = topHolders
    .filter((h) => h.pct != null)
    .sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0))
    .slice(0, 5)
    .reduce((sum, h) => sum + (h.pct ?? 0), 0);

  const overviewFigures: MemoFigure[] = [
    { label: "Price (USD)", value: token.priceUsd == null ? "unavailable" : `$${token.priceUsd}`, sourceUrl: cg },
    { label: "Market cap", value: fmtUsd(token.marketCapUsd), sourceUrl: cg },
    { label: "Fully diluted valuation", value: fmtUsd(token.fdvUsd), sourceUrl: cg },
    { label: "24h volume", value: fmtUsd(token.volume24hUsd), sourceUrl: cg },
    { label: "Liquidity", value: fmtUsd(token.liquidityUsd), sourceUrl: cg },
    {
      label: "Total supply",
      value: totalSupply == null ? "unavailable" : fmtNum(totalSupply, 0),
      sourceUrl: solscan,
    },
  ];

  const priceParagraphs: string[] = [];
  if (token.priceChange24h == null && token.priceChange7d == null && token.priceChange30d == null) {
    priceParagraphs.push("No price-change data was reported for this token, so no price-action assessment could be made.");
  } else {
    const parts: string[] = [];
    if (token.priceChange24h != null) parts.push(`24h: ${fmtPct(token.priceChange24h)}`);
    if (token.priceChange7d != null) parts.push(`7d: ${fmtPct(token.priceChange7d)}`);
    if (token.priceChange30d != null) parts.push(`30d: ${fmtPct(token.priceChange30d)}`);
    priceParagraphs.push(`Price movement — ${parts.join(" · ")}.`);
    if (token.priceChange24h != null && Math.abs(token.priceChange24h) >= 20) {
      priceParagraphs.push(
        "A move of 20% or more in a day is large. Check it against the volume and liquidity figures before reading anything into the direction: a big move on thin liquidity says more about the market's depth than about the token.",
      );
    }
  }

  const liqRatio =
    token.liquidityUsd != null && token.marketCapUsd != null && token.marketCapUsd > 0
      ? token.liquidityUsd / token.marketCapUsd
      : null;
  const volRatio =
    token.volume24hUsd != null && token.marketCapUsd != null && token.marketCapUsd > 0
      ? token.volume24hUsd / token.marketCapUsd
      : null;

  const liquidityParagraphs: string[] = [];
  if (token.liquidityUsd == null) {
    liquidityParagraphs.push("Liquidity was not reported, so market depth could not be assessed.");
  } else {
    liquidityParagraphs.push(
      `Reported liquidity is ${fmtUsd(token.liquidityUsd)}` +
        (liqRatio != null ? `, ${fmtPct(liqRatio * 100)} of market cap.` : ".") +
        " Liquidity is the pool depth a trade actually executes against — it is what decides whether the quoted price is a price you can trade at.",
    );
  }
  if (token.volume24hUsd == null) {
    liquidityParagraphs.push("24h volume was not reported.");
  } else if (volRatio != null) {
    liquidityParagraphs.push(
      `24h volume of ${fmtUsd(token.volume24hUsd)} is ${fmtPct(volRatio * 100)} of market cap — ` +
        (volRatio > 1
          ? "more than the whole market cap turned over in a day, which is unusual."
          : volRatio < 0.001
            ? "very quiet trading for a token this size."
            : "ordinary turnover for a token this size."),
    );
  }

  const holderParagraphs: string[] = [];
  if (onchain.mintAuthority == null) {
    holderParagraphs.push("Mint authority is revoked: no account can create new tokens.");
  } else {
    holderParagraphs.push("Mint authority is still active: the controlling account can create new tokens and dilute holders.");
  }
  if (onchain.freezeAuthority != null) {
    holderParagraphs.push("Freeze authority is still active: the controlling account can freeze any holder's tokens.");
  } else {
    holderParagraphs.push("Freeze authority is not set: no account can freeze holder balances.");
  }
  if (topHolders.length === 0) {
    holderParagraphs.push("No holder data was available, so ownership concentration could not be measured.");
  } else {
    const top1 = [...topHolders]
      .filter((h) => h.pct != null)
      .sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0))[0];
    holderParagraphs.push(
      top1
        ? `The largest holder controls ${fmtPct(top1.pct)} of supply; the top 5 together control ${fmtPct(top5Pct)}. Concentration is a structural fact about the token — who those wallets are matters more than the percentages.`
        : "Holder balances were available without percentage-of-supply figures, so concentration could not be measured.",
    );
  }

  const redFlags = findings.filter((f) => f.severity === "high" || f.severity === "watch");
  const redFlagParagraphs: string[] =
    redFlags.length === 0
      ? ["No watch-level or high-severity findings were raised by the checks that could run."]
      : [
          `${redFlags.length} finding(s) at watch level or above. Each one is a pattern to investigate, not proof of wrongdoing. Details, evidence and uncertainty notes are listed under Intelligence.`,
          ...redFlags.map((f) => `• [${f.severity.toUpperCase()}] ${f.title} — ${f.summary}`),
        ];

  const verdict = verdictFor(findings);

  const sections: MemoSection[] = [
    {
      id: "overview",
      title: "Overview",
      paragraphs: [
        `${token.name} (${token.symbol}) — mint ${token.address}. Market snapshot below is from the CoinGecko API at investigation time; on-chain facts are from the Solana chain.`,
      ],
      figures: overviewFigures,
    },
    {
      id: "price-action",
      title: "Price action",
      paragraphs: priceParagraphs,
      figures: [
        { label: "Price change (24h)", value: fmtPct(token.priceChange24h), sourceUrl: cg },
        { label: "Price change (7d)", value: fmtPct(token.priceChange7d), sourceUrl: cg },
        { label: "Price change (30d)", value: fmtPct(token.priceChange30d), sourceUrl: cg },
        { label: "24h volume", value: fmtUsd(token.volume24hUsd), sourceUrl: cg },
      ],
    },
    {
      id: "liquidity-health",
      title: "Liquidity & market health",
      paragraphs: liquidityParagraphs,
      figures: [
        { label: "Liquidity (USD)", value: fmtUsd(token.liquidityUsd), sourceUrl: cg },
        {
          label: "Liquidity / market cap",
          value: liqRatio == null ? "unavailable" : fmtPct(liqRatio * 100),
          sourceUrl: cg,
        },
        {
          label: "Volume / market cap",
          value: volRatio == null ? "unavailable" : `${volRatio.toFixed(2)}x`,
          sourceUrl: cg,
        },
      ],
    },
    {
      id: "holders-authority",
      title: "Holder concentration & authority risks",
      paragraphs: holderParagraphs,
      figures: [
        { label: "Mint authority", value: onchain.mintAuthority ?? "revoked (null)", sourceUrl: solscan },
        { label: "Freeze authority", value: onchain.freezeAuthority ?? "not set (null)", sourceUrl: solscan },
        {
          label: "Top 5 holders combined",
          value: topHolders.length === 0 ? "unavailable" : fmtPct(top5Pct),
          sourceUrl: solscan,
        },
      ],
    },
    {
      id: "red-flags",
      title: "Red flags",
      paragraphs: redFlagParagraphs,
      figures: [],
    },
    {
      id: "verdict",
      title: "Verdict",
      paragraphs: [verdict.text, MEMO_DISCLAIMER],
      figures: [],
    },
  ];

  return {
    id: `memo-${token.address.slice(0, 8)}-${generatedAt.replace(/[^0-9]/g, "").slice(0, 14)}`,
    tokenAddress: token.address,
    name: token.name,
    symbol: token.symbol,
    generatedAt,
    verdict,
    sections,
    findings,
    unavailable,
    disclaimer: MEMO_DISCLAIMER,
  };
}
