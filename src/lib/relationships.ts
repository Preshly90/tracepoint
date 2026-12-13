/**
 * Address relationship edges (roadmap §4.3).
 *
 * A clear, evidence-labelled list — not a graph explorer. Every
 * edge names the evidence type behind it (authority, owner, pool
 * membership, transfer, instruction interaction) and the retrieval
 * timestamp of the data it came from. Edges are built only from
 * records already fetched for the investigation; nothing is
 * inferred from address patterns.
 */

import type { ClassificationResult } from "./classify";
import type { OnChainInfo, PoolSnapshot } from "./signals/types";
import type { TxReconstruction } from "./tx-reconstruction";

export type RelationshipKind =
  | "authority"
  | "owner"
  | "pool-membership"
  | "transfer"
  | "instruction-interaction";

export interface RelationshipEdge {
  kind: RelationshipKind;
  from: string;
  to: string;
  /** Plain-language statement of the relationship. */
  label: string;
  /** What evidence supports this edge. */
  evidence: string;
  /** ISO retrieval time of the underlying data. */
  observedAt: string;
  sourceUrl?: string;
}

export interface RelationshipInput {
  /** Mint under investigation. */
  mint: string;
  onchain: OnChainInfo;
  pools?: PoolSnapshot[] | null;
  classification?: ClassificationResult | null;
  tx?: TxReconstruction | null;
  /** ISO retrieval time for the investigation data. */
  fetchedAt: string;
  solscanUrl?: string;
}

function short(addr: string): string {
  return `${addr.slice(0, 8)}…`;
}

/** Build evidence-labelled relationship edges from fetched records. */
export function buildRelationships(input: RelationshipInput): RelationshipEdge[] {
  const edges: RelationshipEdge[] = [];
  const { mint, onchain, fetchedAt } = input;

  if (onchain.mintAuthorityState.status === "active") {
    edges.push({
      kind: "authority",
      from: onchain.mintAuthorityState.address,
      to: mint,
      label: `${short(onchain.mintAuthorityState.address)} is the mint authority for ${short(mint)}`,
      evidence: "Mint authority field read from the verified mint account.",
      observedAt: fetchedAt,
      sourceUrl: input.solscanUrl,
    });
  }
  if (onchain.freezeAuthorityState.status === "active") {
    edges.push({
      kind: "authority",
      from: onchain.freezeAuthorityState.address,
      to: mint,
      label: `${short(onchain.freezeAuthorityState.address)} is the freeze authority for ${short(mint)}`,
      evidence: "Freeze authority field read from the verified mint account.",
      observedAt: fetchedAt,
      sourceUrl: input.solscanUrl,
    });
  }

  // Owner edges: sampled token accounts aggregated by resolved owner.
  for (const holder of onchain.topHolders) {
    if (holder.attribution !== "owner") continue;
    for (const account of holder.tokenAccounts ?? []) {
      edges.push({
        kind: "owner",
        from: holder.address,
        to: account,
        label: `${short(holder.address)} owns token account ${short(account)}`,
        evidence:
          "Owner resolved from the token account in the sampled top 10 token accounts.",
        observedAt: fetchedAt,
        sourceUrl: input.solscanUrl,
      });
    }
  }
  // Raw sampled accounts whose owner was resolved individually.
  for (const account of onchain.topTokenAccounts ?? []) {
    if (!account.owner) continue;
    if (
      edges.some(
        (e) => e.kind === "owner" && e.from === account.owner && e.to === account.address,
      )
    ) {
      continue;
    }
    edges.push({
      kind: "owner",
      from: account.owner,
      to: account.address,
      label: `${short(account.owner)} owns token account ${short(account.address)}`,
      evidence: "Owner field read from the sampled token account.",
      observedAt: fetchedAt,
      sourceUrl: input.solscanUrl,
    });
  }

  for (const pool of input.pools ?? []) {
    edges.push({
      kind: "pool-membership",
      from: pool.poolAddress,
      to: mint,
      label: `Pool ${short(pool.poolAddress)}${pool.dexId ? ` (${pool.dexId})` : ""} holds reserves for ${short(mint)}`,
      evidence:
        pool.reserveUsd !== null
          ? `Current reserves $${pool.reserveUsd.toLocaleString("en-US", { maximumFractionDigits: 0 })} reported by CoinGecko Onchain.`
          : "Pool listed by CoinGecko Onchain for this token; reserves not reported.",
      observedAt: fetchedAt,
      sourceUrl: pool.sourceUrl,
    });
  }

  const cls = input.classification;
  if (cls && cls.evidence.mint && cls.evidence.tokenAccountOwner) {
    edges.push({
      kind: "owner",
      from: cls.evidence.tokenAccountOwner,
      to: cls.address,
      label: `${short(cls.evidence.tokenAccountOwner)} owns token account ${short(cls.address)} (mint ${short(cls.evidence.mint)})`,
      evidence: cls.reason,
      observedAt: cls.fetchedAt,
    });
  }

  if (input.tx) {
    const tx = input.tx;
    for (const t of tx.tokenTransfers) {
      if (!t.from || !t.to) continue;
      edges.push({
        kind: "transfer",
        from: t.from,
        to: t.to,
        label: `Token transfer${t.amountUi !== null ? ` of ${t.amountUi}` : ""} from ${short(t.from)} to ${short(t.to)} in transaction ${short(tx.signature)}`,
        evidence: "Parsed token-program transfer instruction in the transaction.",
        observedAt: tx.blockTime ?? tx.fetchedAt,
        sourceUrl: tx.sourceUrl,
      });
    }
    const programs = new Map<string, string>();
    for (const ix of tx.instructions) {
      programs.set(ix.programId, ix.programLabel);
    }
    for (const signer of tx.signers) {
      for (const [programId, label] of programs) {
        edges.push({
          kind: "instruction-interaction",
          from: signer,
          to: programId,
          label: `${short(signer)} signed a transaction invoking ${label}`,
          evidence: `Instruction list of transaction ${short(tx.signature)}.`,
          observedAt: tx.blockTime ?? tx.fetchedAt,
          sourceUrl: tx.sourceUrl,
        });
      }
    }
  }

  return edges;
}
