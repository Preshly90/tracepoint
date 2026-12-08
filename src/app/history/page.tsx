import type { Metadata } from "next";
import Link from "next/link";
import { DocIcon, EmptyState, SectionCard } from "@/components/ui";

export const metadata: Metadata = {
  title: "History — TRACEPOINT",
  description:
    "Past due-diligence memos. Memos are saved here once the data layer and memo storage land in the next milestones.",
};

export default function HistoryPage() {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
      <header>
        <p className="text-xs font-semibold tracking-[0.18em] text-accent-400 uppercase">
          History
        </p>
        <h1 className="mt-2 text-2xl font-extrabold tracking-tight text-mist-50 sm:text-3xl">
          Past memos
        </h1>
        <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-mist-500">
          Every investigation you run is saved here with its token, its
          verdict and its proof record — so you can compare a token against
          what you found last time.
        </p>
      </header>

      <div className="mt-8">
        <SectionCard
          title="Investigation history"
          description="Memos are stored locally in your browser for now; shared or anchored history arrives with the proof layer."
        >
          <EmptyState
            icon={DocIcon}
            title="No memos yet"
            body="You have not run an investigation yet. Once the data layer is live, completed memos will list here — newest first, with the token, the date and the headline findings."
          />
          <div className="mt-6 flex justify-center">
            <Link
              href="/investigate"
              className="inline-flex min-h-12 items-center justify-center rounded-xl bg-accent-500 px-6 text-[15px] font-semibold text-ink-950 transition-colors hover:bg-accent-400"
            >
              Run your first investigation
            </Link>
          </div>
        </SectionCard>
      </div>
    </div>
  );
}
