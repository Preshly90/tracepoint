"use client";

import type { InvestigationData } from "@/lib/data-source";
import type { Memo } from "@/lib/memo";
import type { RunAllSignalsResult } from "@/lib/signals/index";
import type { AuthorityState } from "@/lib/types";
import { fmtPct } from "@/lib/signals/util";
import { topHoldersShare } from "@/lib/infographics";
import { buildRelationships } from "@/lib/relationships";
import { HolderDonut } from "@/components/infographics";
import { Chip, EmptyState, SectionCard } from "@/components/ui";
import { DataStateLabel } from "@/components/DataStateLabel";

/**
 * Workspace 04 — Wallet Intelligence (spec §10): wallet/account
 * classification, holder attribution, concentration and authority
 * analysis.
 *
 * Authority states are rendered exactly as verified: active, revoked,
 * or unknown. An unknown authority is NEVER rendered as revoked — a
 * null in the legacy field only means the state could not be verified.
 * Holder attribution distinguishes a resolved owner wallet from a
 * raw token account whose owner could not be resolved.
 */
export interface WorkspaceProps {
  data: InvestigationData;
  analysis: { signals: RunAllSignalsResult; memo: Memo };
}

function shortAddress(address: string): string {
  return address.length > 16
    ? `${address.slice(0, 6)}…${address.slice(-4)}`
    : address;
}

function AuthorityRow({
  label,
  state,
  retrievedAt,
}: {
  label: string;
  state: AuthorityState;
  retrievedAt: string;
}) {
  return (
    <div className="rounded-xl border border-ink-700 bg-ink-850 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-mist-100">{label}</p>
        {state.status === "active" ? (
          <Chip tone="bad">Active</Chip>
        ) : state.status === "revoked" ? (
          <Chip tone="ok">Revoked</Chip>
        ) : (
          <Chip tone="warn">Unknown</Chip>
        )}
      </div>
      {state.status === "active" ? (
        <p className="mt-2 font-mono text-xs break-all text-mist-300">
          {state.address}
        </p>
      ) : state.status === "revoked" ? (
        <p className="mt-2 text-sm leading-relaxed text-mist-400">
          Verified revoked — the mint account stores no authority, so no
          account can use this power.
        </p>
      ) : (
        <p className="mt-2 text-sm leading-relaxed text-mist-400">
          {state.reason} Revocation could not be verified, so this is shown
          as unknown — not as revoked.
        </p>
      )}
      <p className="mt-2 text-xs text-mist-600">
        Checked {new Date(retrievedAt).toLocaleString("en-GB")} · Solana RPC
      </p>
    </div>
  );
}

export function WalletWorkspace({ data }: WorkspaceProps) {
  const onchain = data.onchain;
  const holders = onchain.topHolders;
  const topShare = topHoldersShare(holders);
  const top5 = [...holders]
    .filter((h) => h.pct != null)
    .sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0))
    .slice(0, 5)
    .reduce((sum, h) => sum + (h.pct ?? 0), 0);
  const owners = holders.filter((h) => h.attribution === "owner").length;
  const unattributed = holders.filter((h) => h.attribution !== "owner").length;
  // Sample metadata: the metric covers the sampled top 10 token
  // accounts only. Sample size and owner-attribution success rate are
  // shown so the concentration figure is never read as a complete
  // holder ranking.
  const sampledAccounts = holders.reduce(
    (sum, h) => sum + (h.tokenAccounts?.length ?? 1),
    0,
  );
  const attributedAccounts = holders
    .filter((h) => h.attribution === "owner")
    .reduce((sum, h) => sum + (h.tokenAccounts?.length ?? 1), 0);
  const attributionRate =
    sampledAccounts > 0
      ? Math.round((attributedAccounts / sampledAccounts) * 100)
      : null;

  return (
    <div className="flex flex-col gap-5">
      <SectionCard
        title="Authority details"
        description="Who can still mint new tokens or freeze holder balances — and whether that was actually verified."
        action={
          <DataStateLabel
            state={data.mode === "fixture" ? "demo" : "live"}
            retrievedAt={data.fetchedAt}
            source="Solana RPC"
          />
        }
      >
        <div className="flex flex-col gap-3">
          <AuthorityRow
            label="Mint authority"
            state={onchain.mintAuthorityState}
            retrievedAt={data.fetchedAt}
          />
          <AuthorityRow
            label="Freeze authority"
            state={onchain.freezeAuthorityState}
            retrievedAt={data.fetchedAt}
          />
        </div>
        <p className="mt-4 text-xs leading-relaxed text-mist-500">
          An active mint authority can create new tokens and dilute
          holders; an active freeze authority can freeze any holder&apos;s
          tokens. A revoked authority cannot be reinstated.
        </p>
      </SectionCard>

      <SectionCard
        title="Holder concentration"
        description="Owner concentration among the sampled top 10 token accounts, aggregated by beneficial owner where the owner could be resolved. A wallet may hold further accounts outside the sample, so this is not a complete holder ranking."
        action={
          topShare != null ? (
            <Chip tone="accent">Sampled top 10: {topShare.toFixed(1)}%</Chip>
          ) : (
            <DataStateLabel state="unavailable" retrievedAt={data.fetchedAt} />
          )
        }
      >
        {holders.length === 0 ? (
          <EmptyState
            title="No holder data available"
            body="No holder data was returned, so concentration could not be measured. The reason is listed under Reports, in the unavailable fields."
          />
        ) : (
          <>
            <HolderDonut holders={holders} />
            <dl className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-ink-700 bg-ink-850 px-4 py-3">
                <dt className="text-xs text-mist-500">Top 5 of sample combined</dt>
                <dd className="mt-1 font-mono text-sm font-semibold text-mist-50">
                  {fmtPct(top5)}
                </dd>
              </div>
              <div className="rounded-xl border border-ink-700 bg-ink-850 px-4 py-3">
                <dt className="text-xs text-mist-500">Resolved owners</dt>
                <dd className="mt-1 font-mono text-sm font-semibold text-mist-50">
                  {owners} of {holders.length}
                </dd>
              </div>
              <div className="rounded-xl border border-ink-700 bg-ink-850 px-4 py-3">
                <dt className="text-xs text-mist-500">Unattributed accounts</dt>
                <dd className="mt-1 font-mono text-sm font-semibold text-mist-50">
                  {unattributed}
                </dd>
              </div>
              <div className="rounded-xl border border-ink-700 bg-ink-850 px-4 py-3">
                <dt className="text-xs text-mist-500">Token accounts sampled</dt>
                <dd className="mt-1 font-mono text-sm font-semibold text-mist-50">
                  {sampledAccounts}
                </dd>
              </div>
              <div className="rounded-xl border border-ink-700 bg-ink-850 px-4 py-3">
                <dt className="text-xs text-mist-500">Owner attribution</dt>
                <dd className="mt-1 font-mono text-sm font-semibold text-mist-50">
                  {attributionRate === null
                    ? "unavailable"
                    : `${attributedAccounts} of ${sampledAccounts} (${attributionRate}%)`}
                </dd>
              </div>
              <div className="rounded-xl border border-ink-700 bg-ink-850 px-4 py-3">
                <dt className="text-xs text-mist-500">Share of supply in sample</dt>
                <dd className="mt-1 font-mono text-sm font-semibold text-mist-50">
                  {topShare != null ? fmtPct(topShare) : "unavailable"}
                </dd>
              </div>
            </dl>
          </>
        )}
      </SectionCard>

      <SectionCard
        title="Holder attribution"
        description="Each entry from the sampled top 10 token accounts, labelled as a resolved owner wallet or as a raw token account whose owner could not be resolved. Never assume a row is a wallet without checking its attribution."
      >
        {holders.length === 0 ? (
          <EmptyState
            title="No holders listed"
            body="The holder list is empty because no holder data was returned for this token."
          />
        ) : (
          <ol className="flex flex-col gap-3">
            {holders.map((h, i) => {
              const isOwner = h.attribution === "owner";
              const accountCount = h.tokenAccounts?.length ?? 1;
              return (
                <li
                  key={`${h.address}-${i}`}
                  className="rounded-xl border border-ink-700 bg-ink-850 px-4 py-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-mono text-sm font-semibold text-mist-100">
                      #{i + 1} {shortAddress(h.address)}
                    </p>
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-bold text-mist-50">
                        {h.pct != null ? fmtPct(h.pct) : "share unavailable"}
                      </span>
                      {isOwner ? (
                        <Chip tone="ok">Owner wallet</Chip>
                      ) : (
                        <Chip tone="warn">Unattributed account</Chip>
                      )}
                    </p>
                  </div>
                  <p className="mt-1.5 font-mono text-xs break-all text-mist-500">
                    {h.address}
                  </p>
                  <p className="mt-1 text-xs text-mist-500">
                    {isOwner
                      ? `Resolved owner — ${accountCount} token account${accountCount === 1 ? "" : "s"} aggregated into this row.`
                      : "Owner could not be resolved — this address is the token account itself, not a verified wallet."}
                    {h.amount ? ` · Raw amount ${h.amount}.` : ""}
                  </p>
                </li>
              );
            })}
          </ol>
        )}
      </SectionCard>

      <SectionCard
        title="Relationships"
        description="Evidence-labelled connections between this token, its authorities, sampled owners and pools. Each edge names the evidence behind it — nothing is inferred from address patterns."
      >
        {(() => {
          const edges = buildRelationships({
            mint: data.token.address,
            onchain,
            pools: data.pools,
            fetchedAt: data.fetchedAt,
            solscanUrl: data.token.sourceUrls["solscan"],
          });
          if (edges.length === 0) {
            return (
              <EmptyState
                title="No relationships recorded"
                body="No authority, owner or pool evidence was available to build relationship edges from."
              />
            );
          }
          return (
            <ul className="flex flex-col gap-2">
              {edges.map((edge, i) => (
                <li
                  key={i}
                  className="rounded-xl border border-ink-700 bg-ink-850 px-4 py-3"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Chip tone="info">{edge.kind}</Chip>
                    <p className="text-sm leading-relaxed text-mist-200">
                      {edge.label}
                    </p>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-mist-500">
                    Evidence: {edge.evidence} Observed{" "}
                    {new Date(edge.observedAt).toLocaleString("en-GB")}.
                    {edge.sourceUrl ? (
                      <>
                        {" "}
                        <a
                          href={edge.sourceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="underline decoration-ink-500 underline-offset-2 hover:text-accent-300"
                        >
                          Source
                        </a>
                        .
                      </>
                    ) : null}
                  </p>
                  <p className="mt-1 font-mono text-[11px] break-all text-mist-600">
                    {edge.from} → {edge.to}
                  </p>
                </li>
              ))}
            </ul>
          );
        })()}
      </SectionCard>
    </div>
  );
}
