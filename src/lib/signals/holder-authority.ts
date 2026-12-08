/**
 * Holder concentration & authority risks — flags who can change the
 * token and how concentrated ownership is.
 *
 * Inputs: onchain.mintAuthority, onchain.freezeAuthority, onchain.topHolders.
 *
 * Thresholds (documented, deterministic):
 * - mint authority still set (non-null)        → high (supply can increase)
 * - mint authority revoked (null)              → info (supply is capped)
 * - freeze authority still set (non-null)      → watch (accounts can be frozen)
 * - top holder > 30% of supply                 → high
 * - top holder 15–30%                          → watch
 * - top 5 holders combined > 70%               → high
 * - top 5 holders combined 50–70%              → watch
 *
 * Concentration flags ownership structure for investigation; it does not
 * prove the holders intend to sell or that the token is a scam.
 */
import type { SignalInput, SignalResult } from "./types";
import { fmtPct } from "./util";

const SOURCE_URL = (input: SignalInput) =>
  input.token.sourceUrls["solscan"] ??
  input.token.sourceUrls["solana-explorer"] ??
  input.token.sourceUrls["coingecko"] ??
  "";

export function detectHolderAuthority(input: SignalInput): SignalResult {
  const { onchain } = input;
  const findings: SignalResult["findings"] = [];
  const unavailable: string[] = [];
  const sourceUrl = SOURCE_URL(input);

  // Mint authority
  if (onchain.mintAuthority == null) {
    findings.push({
      id: "auth-mint-revoked",
      severity: "info",
      title: "Mint authority is revoked",
      summary: "No account can mint new tokens, so the supply cannot be inflated by the token creator.",
      evidence: [{ label: "Mint authority", value: "revoked (null)", sourceUrl }],
      uncertainty:
        "Revoked mint authority is a positive signal, but it says nothing about the current holders or the project's behaviour.",
    });
  } else {
    findings.push({
      id: "auth-mint-active",
      severity: "high",
      title: "Mint authority is still active",
      summary: `The account ${onchain.mintAuthority.slice(0, 8)}… can mint new tokens at any time, diluting every existing holder. Check who controls that account before trusting the supply figure.`,
      evidence: [{ label: "Mint authority", value: onchain.mintAuthority, sourceUrl }],
      uncertainty:
        "An active mint authority is a capability, not proof of misuse. Some legitimate projects keep it (for example, for scheduled emissions) — but it must be understood, not assumed safe.",
    });
  }

  // Freeze authority
  if (onchain.freezeAuthority != null) {
    findings.push({
      id: "auth-freeze-active",
      severity: "watch",
      title: "Freeze authority is still active",
      summary: `The account ${onchain.freezeAuthority.slice(0, 8)}… can freeze any holder's tokens, blocking transfers. That is a centralisation risk even when it is never used.`,
      evidence: [{ label: "Freeze authority", value: onchain.freezeAuthority, sourceUrl }],
      uncertainty:
        "Freeze authority is a capability, not proof of intent. Some issuers keep it for compliance; the risk is who holds it and whether it can be revoked.",
    });
  }

  // Holder concentration
  const holders = onchain.topHolders ?? [];
  if (holders.length === 0) {
    unavailable.push("No holder data was available, so the holder-concentration check could not run.");
    return { findings, unavailable };
  }

  const withPct = holders.filter((h) => h.pct != null);
  if (withPct.length === 0) {
    unavailable.push("Holder balances were available but without percentage-of-supply figures, so concentration could not be measured.");
    return { findings, unavailable };
  }

  const sorted = [...withPct].sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0));
  const top1 = sorted[0];
  const top5 = sorted.slice(0, 5).reduce((sum, h) => sum + (h.pct ?? 0), 0);
  const top1Pct = top1.pct ?? 0;

  const evidence = [
    { label: "Largest holder", value: `${top1.address.slice(0, 8)}… — ${fmtPct(top1Pct)} of supply`, sourceUrl },
    { label: "Top 5 holders combined", value: fmtPct(top5), sourceUrl },
    { label: "Holders analysed", value: `${withPct.length}`, sourceUrl },
  ];

  if (top1Pct > 30) {
    findings.push({
      id: "holders-top1-extreme",
      severity: "high",
      title: "One holder controls over 30% of supply",
      summary: `A single wallet holds ${fmtPct(top1Pct)} of the supply. If it sells, the price impact would be severe — and the exit-impact estimate above assumes the sale goes through the pool at all.`,
      evidence,
      uncertainty:
        "Concentration flags a risk for investigation; it does not prove the holder will sell. The wallet could be a locked team vault, a burn address, or a liquidity pool — check what it actually is.",
    });
  } else if (top1Pct > 15) {
    findings.push({
      id: "holders-top1-high",
      severity: "watch",
      title: "One holder controls a large share of supply",
      summary: `A single wallet holds ${fmtPct(top1Pct)} of the supply — large enough that a sale would move the market.`,
      evidence,
      uncertainty:
        "Check the wallet's identity and history before drawing conclusions: an exchange hot wallet or a vesting contract looks the same as a whale in the raw numbers.",
    });
  }

  if (top5 > 70) {
    findings.push({
      id: "holders-top5-extreme",
      severity: "high",
      title: "Top 5 holders control over 70% of supply",
      summary: `The five largest wallets together hold ${fmtPct(top5)} of supply. Ownership is highly concentrated — a small number of decisions can move this market.`,
      evidence,
      uncertainty:
        "Concentration alone does not prove intent. Identify the wallets (team, investors, exchanges, pools) before judging the risk.",
    });
  } else if (top5 > 50) {
    findings.push({
      id: "holders-top5-high",
      severity: "watch",
      title: "Top 5 holders control over half the supply",
      summary: `The five largest wallets together hold ${fmtPct(top5)} of supply.`,
      evidence,
      uncertainty:
        "Over-half concentration is common in young tokens. Identify the wallets before judging the risk.",
    });
  }

  return { findings, unavailable };
}
