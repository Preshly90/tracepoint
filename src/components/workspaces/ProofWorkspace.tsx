"use client";

import type { InvestigationData } from "@/lib/data-source";
import type { Memo } from "@/lib/memo";
import type { RunAllSignalsResult } from "@/lib/signals/index";
import { ProofPanel } from "@/components/ProofPanel";
import { SectionCard } from "@/components/ui";
import { DataStateLabel } from "@/components/DataStateLabel";

/**
 * Workspace 06 — Proof & Verification (spec §10): SHA-256
 * fingerprint, Solana anchoring and public verification. Reuses the
 * existing ProofPanel (Milestone 4) — the fingerprint, network,
 * transaction signature and integrity status all live there.
 */
export interface WorkspaceProps {
  data: InvestigationData;
  analysis: { signals: RunAllSignalsResult; memo: Memo };
}

export function ProofWorkspace({ data, analysis }: WorkspaceProps) {
  return (
    <div className="flex flex-col gap-5">
      <SectionCard
        title="Proof & verification"
        description="The memo's SHA-256 fingerprint, its Solana anchoring, and the checks that let anyone verify the report independently."
        action={
          <DataStateLabel
            state={data.mode === "fixture" ? "demo" : "live"}
            retrievedAt={data.fetchedAt}
          />
        }
      >
        <p className="text-sm leading-relaxed text-mist-300">
          The on-chain record proves that a fingerprint was anchored at a
          time — it does not prove that the report&apos;s analysis is true.
          Verification recomputes the fingerprint from the report and
          checks the transaction signature, memo contents, network and
          fingerprint together.
        </p>
      </SectionCard>
      {/*
        Milestone 4 — proof layer. The live memo is passed so the panel
        can fingerprint and anchor it. Fixture investigations pass their
        (labelled demo) memo too — the panel shows the fixture state
        honestly.
      */}
      <ProofPanel memo={analysis.memo} />
    </div>
  );
}
