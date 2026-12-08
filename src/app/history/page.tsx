"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import {
  deleteMemo,
  getMemosSnapshot,
  subscribeMemos,
  type StoredMemo,
} from "@/lib/history";
import { Chip, DocIcon, EmptyState, SectionCard } from "@/components/ui";

function verdictTone(level: StoredMemo["verdict"]["level"]): "bad" | "warn" | "ok" {
  return level === "high" ? "bad" : level === "elevated" || level === "moderate" ? "warn" : "ok";
}

export default function HistoryPage() {
  // localStorage is an external store: subscribe to it rather than
  // loading in an effect. Server snapshot is [] (no storage on the
  // server); the client snapshot reads the real list on mount.
  const memos = useSyncExternalStore(subscribeMemos, getMemosSnapshot, () => []);
  const [openId, setOpenId] = useState<string | null>(null);

  function onDelete(id: string) {
    deleteMemo(id); // the store subscription re-renders with the new list
    if (openId === id) setOpenId(null);
  }

  const openMemo = openId ? memos.find((m) => m.id === openId) ?? null : null;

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
          verdict and its findings — so you can compare a token against
          what you found last time. Memos are stored locally in your
          browser; nothing is sent to a server.
        </p>
      </header>

      <div className="mt-8">
        <SectionCard
          title="Investigation history"
          description="Newest first. Open a memo to read its full sections, or delete it to remove it from this browser."
        >
          {memos.length === 0 ? (
            <>
              <EmptyState
                icon={DocIcon}
                title="No memos yet"
                body="You have not run an investigation yet. Completed memos will list here — newest first, with the token, the date and the headline findings."
              />
              <div className="mt-6 flex justify-center">
                <Link
                  href="/investigate"
                  className="inline-flex min-h-12 items-center justify-center rounded-xl bg-accent-500 px-6 text-[15px] font-semibold text-ink-950 transition-colors hover:bg-accent-400"
                >
                  Run your first investigation
                </Link>
              </div>
            </>
          ) : (
            <div className="flex flex-col gap-3">
              {memos.map((memo) => {
                const high = memo.findings.filter((f) => f.severity === "high").length;
                const watch = memo.findings.filter((f) => f.severity === "watch").length;
                const isOpen = openId === memo.id;
                return (
                  <article key={memo.id} className="rounded-xl border border-ink-700 bg-ink-850 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-mono text-sm font-bold break-all text-mist-50">
                          {memo.name} ({memo.symbol})
                        </p>
                        <p className="mt-1 font-mono text-xs break-all text-mist-500">
                          {memo.tokenAddress}
                        </p>
                        <p className="mt-1 text-xs text-mist-500">
                          {new Date(memo.generatedAt).toLocaleString("en-GB")}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Chip tone={verdictTone(memo.verdict.level)}>{memo.verdict.level.toUpperCase()}</Chip>
                        {high > 0 ? <Chip tone="bad">{high} high</Chip> : null}
                        {watch > 0 ? <Chip tone="warn">{watch} watch</Chip> : null}
                      </div>
                    </div>
                    <p className="mt-3 text-sm leading-relaxed text-mist-300">{memo.verdict.headline}</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setOpenId(isOpen ? null : memo.id)}
                        className="inline-flex min-h-10 items-center rounded-lg border border-ink-600 bg-ink-800 px-4 text-sm font-semibold text-mist-100 hover:bg-ink-700"
                        aria-expanded={isOpen}
                      >
                        {isOpen ? "Close memo" : "Open memo"}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDelete(memo.id)}
                        className="inline-flex min-h-10 items-center rounded-lg border border-signal-bad/40 bg-signal-bad/10 px-4 text-sm font-semibold text-signal-bad hover:bg-signal-bad/20"
                      >
                        Delete
                      </button>
                    </div>
                    {isOpen && openMemo ? (
                      <div className="mt-4 flex flex-col gap-4 border-t border-ink-700 pt-4">
                        {openMemo.sections.map((section) => (
                          <div key={section.id}>
                            <h3 className="text-sm font-bold text-mist-50">{section.title}</h3>
                            {section.paragraphs.map((p, i) => (
                              <p key={i} className="mt-1.5 text-sm leading-relaxed text-mist-300">{p}</p>
                            ))}
                            {section.figures.length > 0 ? (
                              <dl className="mt-2 flex flex-col gap-1.5">
                                {section.figures.map((f, i) => (
                                  <div key={i} className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                                    <dt className="text-mist-500">{f.label}</dt>
                                    <dd className="font-mono text-mist-100">
                                      {f.sourceUrl ? (
                                        <a href={f.sourceUrl} target="_blank" rel="noreferrer" className="underline decoration-ink-500 underline-offset-2 hover:text-accent-300">
                                          {f.value}
                                        </a>
                                      ) : (
                                        f.value
                                      )}
                                    </dd>
                                  </div>
                                ))}
                              </dl>
                            ) : null}
                          </div>
                        ))}
                        <p className="text-xs leading-relaxed text-mist-500">{openMemo.disclaimer}</p>
                      </div>
                    ) : null}
                  </article>
                );
              })}
            </div>
          )}
        </SectionCard>
      </div>
    </div>
  );
}
