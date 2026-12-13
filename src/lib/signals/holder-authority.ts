/**
 * Holder concentration & authority risks — flags who can change the
 * token and how concentrated ownership is.
 *
 * Inputs: onchain.mintAuthorityState, onchain.freezeAuthorityState,
 * onchain.topHolders (owner-aggregated where resolvable).
 *
 * Authority states are explicit — active, revoked, or unknown. An
 * unknown authority (RPC failed, not fetched, malformed) is NEVER
 * reported as revoked: no finding is raised and the reason is recorded
 * in `unavailable`, so the coverage engine marks the check as not run.
 *
 * Thresholds (documented, deterministic):
 * - mint authority still set (verified active)  → high (supply can increase)
 * - mint authority revoked (verified null)      → info (supply is capped)
 * - mint authority unknown                      → no finding; check did not run
 * - freeze authority still set (verified active) → watch (accounts can be frozen)
 * - top holder > 30% of supply                 → high
 * - top holder 15–30%                          → watch
 * - top 5 holders combined > 70%               → high
 * - top 5 holders combined 50–70%              → watch
 *
 * Concentration flags ownership structure for investigation; it does not
 * prove the holders intend to sell or that the token is a scam.
 * Holders are owner-aggregated upstream where the owner could be
 * resolved; entries with `attribution: "unattributed"` are raw token
 * accounts, not verified wallets, and are worded as such.
 */
import type { AuthorityState, SignalInput, SignalResult } from "./types";
import { fmtPct } from "./util";

const SOURCE_URL = (input: SignalInput) =>
  input.token.sourceUrls["solscan"] ??
  input.token.sourceUrls["solana-explorer"] ??
  input.token.sourceUrls["coingecko"] ??
  "";

const UNKNOWN_AUTHORITY_REASON =
  "Authority state was not reported by the data source, so revocation could not be verified.";

/**
 * Resolve an authority state, preferring the explicit state field.
 * Legacy payloads without a state field fall back to the derived
 * nullable address: a string is verified active, but a null is
 * UNKNOWN — never revoked — because the legacy shape cannot tell a
 * verified null from a failed fetch.
 */
export function resolveAuthorityState(
  state: AuthorityState | undefined,
  legacyAddress: string | null,
): AuthorityState {
  if (state !== undefined) return state;
  if (typeof legacyAddress === "string") {
    return { status: "active", address: legacyAddress };
  }
  return { status: "unknown", reason: UNKNOWN_AUTHORITY_REASON };
}

export function detectHolderAuthority(input: SignalInput): SignalResult {
  const { onchain } = input;
  const findings: SignalResult["findings"] = [];
  const unavailable: string[] = [];
  const sourceUrl = SOURCE_URL(input);

  const mintState = resolveAuthorityState(
    onchain.mintAuthorityState,
    onchain.mintAuthority,
  );
  const freezeState = resolveAuthorityState(
    onchain.freezeAuthorityState,
    onchain.freezeAuthority,
  );

  // Mint authority
  if (mintState.status === "active") {
    findings.push({
      id: "auth-mint-active",
      severity: "high",
      title: "Mint authority is still active",
      summary: `The account ${mintState.address.slice(0, 8)}… can mint new tokens at any time, diluting every existing holder. Check who controls that account before trusting the supply figure.`,
      evidence: [{ label: "Mint authority", value: mintState.address, sourceUrl }],
      uncertainty:
        "An active mint authority is a capability, not proof of misuse. Some legitimate projects keep it (for example, for scheduled emissions) — but it must be understood, not assumed safe.",
    });
  } else if (mintState.status === "revoked") {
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
    // Unknown: never render as revoked. Record why the check could not run.
    unavailable.push(
      `Mint authority state could not be verified (${mintState.reason}), so the mint-authority check did not run.`,
    );
  }

  // Freeze authority
  if (freezeState.status === "active") {
    findings.push({
      id: "auth-freeze-active",
      severity: "watch",
      title: "Freeze authority is still active",
      summary: `The account ${freezeState.address.slice(0, 8)}… can freeze any holder's tokens, blocking transfers. That is a centralisation risk even when it is never used.`,
      evidence: [{ label: "Freeze authority", value: freezeState.address, sourceUrl }],
      uncertainty:
        "Freeze authority is a capability, not proof of intent. Some issuers keep it for compliance; the risk is who holds it and whether it can be revoked.",
    });
  } else if (freezeState.status === "unknown") {
    unavailable.push(
      `Freeze authority state could not be verified (${freezeState.reason}), so the freeze-authority check did not run.`,
    );
  }
  // Revoked freeze authority: nothing to flag (same as before).

  // Holder concentration
  const holders = onchain.topHolders ?? [];
  let concentrationRan = false;
  if (holders.length === 0) {
    unavailable.push("No holder data was available, so the holder-concentration check could not run.");
  } else {
    const withPct = holders.filter((h) => h.pct != null);
    if (withPct.length === 0) {
      unavailable.push("Holder balances were available but without percentage-of-supply figures, so concentration could not be measured.");
    } else {
      concentrationRan = true;
      const sorted = [...withPct].sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0));
      const top1 = sorted[0];
      const top5 = sorted.slice(0, 5).reduce((sum, h) => sum + (h.pct ?? 0), 0);
      const top1Pct = top1.pct ?? 0;
      // An unattributed entry is a raw token account, not a verified wallet.
      const top1Kind = top1.attribution === "unattributed" ? "token account" : "wallet";
      const top1OwnerNote =
        top1.attribution === "unattributed"
          ? " The owner of this token account could not be resolved, so it is reported as a raw account, not a verified wallet."
          : "";

      const evidence = [
        { label: "Largest sampled holder", value: `${top1.address.slice(0, 8)}… — ${fmtPct(top1Pct)} of supply`, sourceUrl },
        { label: "Top 5 sampled holders combined", value: fmtPct(top5), sourceUrl },
        { label: "Sampled entries analysed", value: `${withPct.length}`, sourceUrl },
      ];

      if (top1Pct > 30) {
        findings.push({
          id: "holders-top1-extreme",
          severity: "high",
          title: "One sampled holder controls over 30% of supply",
          summary: `A single ${top1Kind} holds ${fmtPct(top1Pct)} of the supply. If it sells, the price impact would be severe — and the exit-impact estimate above assumes the sale goes through the pool at all.${top1OwnerNote}`,
          evidence,
          uncertainty:
            "Concentration flags a risk for investigation; it does not prove the holder will sell. The wallet could be a locked team vault, a burn address, or a liquidity pool — check what it actually is.",
        });
      } else if (top1Pct > 15) {
        findings.push({
          id: "holders-top1-high",
          severity: "watch",
          title: "One sampled holder controls a large share of supply",
          summary: `A single ${top1Kind} holds ${fmtPct(top1Pct)} of the supply — large enough that a sale would move the market.${top1OwnerNote}`,
          evidence,
          uncertainty:
            "Check the wallet's identity and history before drawing conclusions: an exchange hot wallet or a vesting contract looks the same as a whale in the raw numbers.",
        });
      }

      if (top5 > 70) {
        findings.push({
          id: "holders-top5-extreme",
          severity: "high",
          title: "Top 5 sampled holders control over 70% of supply",
          summary: `Within the sampled top 10 token accounts, aggregated by resolved owner, the five largest holders together hold ${fmtPct(top5)} of supply. Ownership is highly concentrated — a small number of decisions can move this market. A wallet may hold further accounts outside the sample.`,
          evidence,
          uncertainty:
            "Concentration alone does not prove intent. Identify the wallets (team, investors, exchanges, pools) before judging the risk.",
        });
      } else if (top5 > 50) {
        findings.push({
          id: "holders-top5-high",
          severity: "watch",
          title: "Top 5 sampled holders control over half the supply",
          summary: `Within the sampled top 10 token accounts, aggregated by resolved owner, the five largest holders together hold ${fmtPct(top5)} of supply. A wallet may hold further accounts outside the sample.`,
          evidence,
          uncertainty:
            "Over-half concentration is common in young tokens. Identify the wallets before judging the risk.",
        });
      }
    }
  }

  const authorityRan =
    mintState.status !== "unknown" || freezeState.status !== "unknown";
  return {
    findings,
    unavailable,
    ran: authorityRan || concentrationRan,
    checkId: "holder-authority",
  };
}
