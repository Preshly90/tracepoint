import { Suspense } from "react";
import type { Metadata } from "next";
import { ClassificationBanner } from "@/components/ClassificationBanner";
import { InvestigateWorkspace } from "@/components/InvestigateWorkspace";
import { SkeletonBlock } from "@/components/ui";

export const metadata: Metadata = {
  title: "Investigate — TRACEPOINT",
  description:
    "Investigation workspace in six parts — Overview, Liquidity Intelligence, Market Reconstruction, Wallet Intelligence, Investigation Reports and Proof & Verification — one sourced due-diligence memo.",
};

export default function InvestigatePage() {
  return (
    <>
      {/* Address classification first: an entered address is classified
          (wallet / program / mint / token account / PDA / unknown) and
          the class, reason and evidence are shown before the workspace.
          A ticker that resolves ambiguously shows the candidate picker
          here instead. The workspace keeps its own container below. */}
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
        <Suspense fallback={null}>
          <ClassificationBanner />
        </Suspense>
      </div>
      <Suspense
        fallback={
          <div className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6">
            <SkeletonBlock className="h-8 w-64" />
            <SkeletonBlock className="mt-4 h-4 w-full max-w-md" />
            <SkeletonBlock className="mt-8 h-48 w-full" />
          </div>
        }
      >
        <InvestigateWorkspace />
      </Suspense>
    </>
  );
}
