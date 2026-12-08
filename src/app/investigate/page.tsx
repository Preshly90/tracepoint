import { Suspense } from "react";
import type { Metadata } from "next";
import { InvestigateWorkspace } from "@/components/InvestigateWorkspace";
import { SkeletonBlock } from "@/components/ui";

export const metadata: Metadata = {
  title: "Investigate — TRACEPOINT",
  description:
    "Investigation workspace: token identity, market overview, charts, evidence, intelligence and proof — one sourced due-diligence memo.",
};

export default function InvestigatePage() {
  return (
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
  );
}
