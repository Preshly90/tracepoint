/**
 * Wallet Concentration Intelligence (spec §5.3) — owner-level vs
 * account-level concentration, with evidence-backed labels only.
 *
 * Two views, never conflated:
 * - Owner view (`topHolders`): token accounts aggregated by resolved
 *   beneficial owner. A wallet holding several token accounts counts
 *   once, at its combined share.
 * - Account view (`topTokenAccounts`): raw largest token accounts,
 *   unaggregated. One owner with several accounts appears several
 *   times, so this view is equal to or higher than the owner view.
 *
 * Labels are evidence-backed only:
 * - Burn: the well-known Solana incinerator address (constant).
 * - Pool vault: the token account is owned by a known AMM program
 *   (the program ids below are the well-known mainnet program
 *   addresses), or its owner / address is a pool account in the
 *   supplied pool data.
 * - Everything else is unlabelled. Exchange accounts, team wallets
 *   and vesting contracts are NEVER guessed: an unlabelled holder
 *   stays unlabelled, and no shared control is ever inferred between
 *   wallets without evidence.
 *
 * Changes are tracked only when a previous holder snapshot is
 * supplied; without one, the result says so instead of inventing a
 * trend.
 */
import type { HolderInfo, OnChainInfo, PoolSnapshot } from "./signals/types";

/**
 * The well-known Solana incinerator (burn) address. Tokens sent
 * here are unrecoverable. This is the ONLY address labelled by
 * constant — no other address is assumed to be a burn address.
 */
export const BURN_ADDRESS = "1nc1nerator11111111111111111111111111111111";

/**
 * Well-known Solana AMM program addresses. A token account owned by
 * one of these programs is a pool vault: AMM vault token accounts
 * are owned by their program. These ids are public, long-lived
 * mainnet program addresses (Raydium AMM v4 / CPMM / CLMM, Orca
 * Whirlpool, Meteora DLMM / DAMM v2, PumpSwap AMM).
 */
export const KNOWN_AMM_PROGRAMS: ReadonlyArray<{
  programId: string;
  dex: string;
}> = [
  { programId: "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8", dex: "Raydium AMM v4" },
  { programId: "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C", dex: "Raydium CPMM" },
  { programId: "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK", dex: "Raydium CLMM" },
  { programId: "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc", dex: "Orca Whirlpool" },
  { programId: "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo", dex: "Meteora DLMM" },
  { programId: "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG", dex: "Meteora DAMM v2" },
  { programId: "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA", dex: "PumpSwap AMM" },
];

export type HolderLabelKind = "burn" | "pool-vault" | "unlabelled";

export interface HolderLabel {
  kind: HolderLabelKind;
  /** Display label, e.g. "Burn address (Solana incinerator)". */
  label: string;
  /** The evidence the label rests on. */
  evidence: string;
}

export interface LabelHolderOptions {
  /**
   * Resolved owner of this token account, when known (raw token
   * accounts only). Null/undefined = owner unknown.
   */
  accountOwner?: string | null;
  /** Pool snapshots, for matching pool accounts. */
  pools?: PoolSnapshot[] | null;
}

/**
 * Label one holder/token-account address, with evidence. Only the
 * burn address, pool accounts from the supplied pool data, and
 * token accounts owned by a known AMM program are labelled —
 * everything else is explicitly unlabelled, never guessed.
 */
export function labelHolderAddress(
  address: string,
  opts: LabelHolderOptions = {},
): HolderLabel {
  if (address === BURN_ADDRESS) {
    return {
      kind: "burn",
      label: "Burn address (Solana incinerator)",
      evidence:
        "The address is the well-known Solana incinerator (1nc1nerator11111111111111111111111111111111); tokens sent there are unrecoverable, so this share is out of circulation.",
    };
  }

  const pools = opts.pools ?? [];
  const pool = pools.find((p) => p.poolAddress === address);
  if (pool) {
    return {
      kind: "pool-vault",
      label: `Liquidity pool account (${pool.dexId ?? "unknown DEX"})`,
      evidence: `The address is the pool account ${pool.poolAddress} (${pool.dexId ?? "unknown DEX"}) in the pool data for this token, with ${pool.reserveUsd !== null && pool.reserveUsd !== undefined ? `$${pool.reserveUsd.toLocaleString("en-US")} in reserves` : "unreported reserves"}.`,
    };
  }

  const owner = opts.accountOwner;
  if (typeof owner === "string" && owner.length > 0) {
    const ownerPool = pools.find((p) => p.poolAddress === owner);
    if (ownerPool) {
      return {
        kind: "pool-vault",
        label: `Pool vault (${ownerPool.dexId ?? "unknown DEX"})`,
        evidence: `The token account is owned by the pool account ${ownerPool.poolAddress} (${ownerPool.dexId ?? "unknown DEX"}) in the pool data for this token.`,
      };
    }
    const program = KNOWN_AMM_PROGRAMS.find((p) => p.programId === owner);
    if (program) {
      return {
        kind: "pool-vault",
        label: `Pool vault (${program.dex})`,
        evidence: `The token account is owned by the ${program.dex} program (${program.programId}). AMM vault token accounts are owned by their program, so this account holds pool liquidity, not a wallet's position.`,
      };
    }
  }

  return {
    kind: "unlabelled",
    label: "Unlabelled",
    evidence:
      "No evidence-backed label applies: the address is not the burn address, not a pool account in the pool data, and (where the owner is known) not owned by a known AMM program. It is not labelled as an exchange, team or vesting wallet — that would be a guess.",
  };
}

/** One concentration view (owner or account). */
export interface ConcentrationView {
  available: boolean;
  /** Largest single share, percent. Null when uncomputable. */
  top1Pct: number | null;
  /** Combined share of the five largest, percent. Null when uncomputable. */
  top5Pct: number | null;
  /** Number of entries with a percentage figure. */
  entries: number;
  /** Why the view is unavailable (only when `available` is false). */
  reason?: string;
}

export interface ConcentrationComparison {
  owner: ConcentrationView;
  account: ConcentrationView;
  /**
   * Account-view top-5 minus owner-view top-5, percentage points.
   * Positive when one owner holds several accounts (expected, not
   * suspicious). Null when either view is unavailable.
   */
  ownerLowerByPoints: number | null;
  /** Reading notes: what the two views do and do not mean. */
  notes: string[];
  /** Reasons a view could not be computed. */
  unavailable: string[];
}

function summariseView(
  entries: HolderInfo[] | undefined,
  label: string,
): ConcentrationView {
  const withPct = (entries ?? []).filter((h) => h.pct !== null && h.pct !== undefined);
  if (withPct.length === 0) {
    return {
      available: false,
      top1Pct: null,
      top5Pct: null,
      entries: 0,
      reason:
        entries === undefined || entries.length === 0
          ? `No ${label} data was available, so the ${label} concentration view could not be computed.`
          : `The ${label} data carries no percentage-of-supply figures, so the ${label} concentration view could not be computed.`,
    };
  }
  const sorted = [...withPct].sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0));
  return {
    available: true,
    top1Pct: sorted[0].pct,
    top5Pct: sorted.slice(0, 5).reduce((sum, h) => sum + (h.pct ?? 0), 0),
    entries: withPct.length,
  };
}

/**
 * Compare owner-level and account-level concentration. The two views
 * are reported separately and never merged; no shared control is
 * inferred between wallets.
 */
export function compareConcentration(onchain: OnChainInfo): ConcentrationComparison {
  const owner = summariseView(onchain.topHolders, "owner");
  const account = summariseView(onchain.topTokenAccounts, "account");
  const unavailable: string[] = [];
  if (!owner.available && owner.reason) unavailable.push(owner.reason);
  if (!account.available && account.reason) unavailable.push(account.reason);

  const ownerLowerByPoints =
    owner.available && account.available && owner.top5Pct !== null && account.top5Pct !== null
      ? account.top5Pct - owner.top5Pct
      : null;

  const notes: string[] = [
    "The owner view aggregates token accounts by resolved beneficial owner; the account view counts every token account separately.",
    "When one owner holds several token accounts, the owner view is lower than the account view — that is expected aggregation, not evidence of anything.",
    "Neither view says who controls a wallet: two wallets are reported separately, and no shared control is inferred without evidence.",
  ];
  if (owner.available && !account.available) {
    notes.push(
      "Only the owner view could be computed; the raw account view was unavailable, so the two could not be compared.",
    );
  }
  if (!owner.available && account.available) {
    notes.push(
      "Only the raw account view could be computed; owners could not be resolved, so the owner view was unavailable.",
    );
  }

  return { owner, account, ownerLowerByPoints, notes, unavailable };
}

/** One holder snapshot, for change tracking. */
export interface HolderSnapshot {
  capturedAt: string;
  topHolders: HolderInfo[];
  topTokenAccounts?: HolderInfo[];
}

export interface ConcentrationDelta {
  address: string;
  previousPct: number | null;
  currentPct: number | null;
  /** Current minus previous, percentage points. */
  changePoints: number | null;
}

export interface ConcentrationChange {
  changed: boolean;
  /** Per-owner deltas, largest absolute move first. */
  deltas: ConcentrationDelta[];
  /** Why the change could (or could not) be assessed. */
  basis: string;
}

/**
 * Track concentration changes between two holder snapshots (owner
 * view). Without a previous snapshot, no change is claimed — the
 * result says the history does not exist.
 */
export function trackConcentrationChange(
  current: HolderSnapshot,
  previous: HolderSnapshot | null | undefined,
): ConcentrationChange {
  if (!previous) {
    return {
      changed: false,
      deltas: [],
      basis:
        "No historical holder snapshot was available, so concentration changes could not be tracked — only the current concentration is known.",
    };
  }
  const prevByAddress = new Map<string, number | null>();
  for (const h of previous.topHolders ?? []) {
    prevByAddress.set(h.address, h.pct ?? null);
  }
  const deltas: ConcentrationDelta[] = [];
  const seen = new Set<string>();
  for (const h of current.topHolders ?? []) {
    seen.add(h.address);
    const prevPct = prevByAddress.has(h.address) ? prevByAddress.get(h.address) ?? null : null;
    const currentPct = h.pct ?? null;
    deltas.push({
      address: h.address,
      previousPct: prevPct,
      currentPct,
      changePoints:
        prevPct !== null && currentPct !== null ? currentPct - prevPct : null,
    });
  }
  for (const [address, prevPct] of prevByAddress) {
    if (!seen.has(address)) {
      deltas.push({ address, previousPct: prevPct, currentPct: null, changePoints: null });
    }
  }
  deltas.sort(
    (a, b) => Math.abs(b.changePoints ?? 0) - Math.abs(a.changePoints ?? 0),
  );
  const changed = deltas.some(
    (d) => d.changePoints !== null && Math.abs(d.changePoints) >= 0.01,
  );
  return {
    changed,
    deltas,
    basis: changed
      ? `Compared owner-level concentration between ${previous.capturedAt} and ${current.capturedAt}; ${deltas.filter((d) => d.changePoints !== null && Math.abs(d.changePoints) >= 0.01).length} owner(s) moved by 0.01 points or more.`
      : `Compared owner-level concentration between ${previous.capturedAt} and ${current.capturedAt}; no owner moved by 0.01 points or more.`,
  };
}
