"use client";

import { useState } from "react";
import type { EvidenceEntry } from "@/lib/data-source";
import type { UnavailableField } from "@/lib/types";
import { DataStateLabel } from "./DataStateLabel";

/**
 * Expandable evidence card (spec §7): one captured source, collapsed
 * to its label and value, expandable to the full value, source link
 * and capture time. Keyboard-accessible: a real button with
 * aria-expanded controls the region.
 */
export function EvidenceCard({ entry }: { entry: EvidenceEntry }) {
  const [open, setOpen] = useState(false);
  const panelId = `evidence-${entry.label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")}`;
  return (
    <article className="rounded-xl border border-ink-700 bg-ink-850">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full flex-wrap items-baseline justify-between gap-2 rounded-xl px-4 py-3 text-left hover:bg-ink-800"
      >
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-mist-100">
            {entry.label}
          </span>
          <span className="mt-0.5 block text-xs break-words text-mist-500">
            {entry.value}
          </span>
        </span>
        <span className="shrink-0 text-xs font-semibold text-accent-300">
          {open ? "Hide details ▲" : "Show details ▼"}
        </span>
      </button>
      {open ? (
        <div
          id={panelId}
          className="border-t border-ink-700 px-4 py-3 text-xs leading-relaxed"
        >
          <dl className="flex flex-col gap-1.5">
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-mist-500">Value:</dt>
              <dd className="font-mono break-all text-mist-100">
                {entry.value}
              </dd>
            </div>
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-mist-500">Captured:</dt>
              <dd className="text-mist-300">
                {new Date(entry.capturedAt).toLocaleString("en-GB")}
              </dd>
            </div>
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-mist-500">Source:</dt>
              <dd>
                {entry.sourceUrl ? (
                  <a
                    href={entry.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono break-all text-accent-300 underline decoration-ink-500 underline-offset-2 hover:text-accent-400"
                  >
                    {entry.sourceUrl}
                  </a>
                ) : (
                  <span className="text-mist-600">No link recorded</span>
                )}
              </dd>
            </div>
          </dl>
        </div>
      ) : null}
    </article>
  );
}

/**
 * One structured unavailable field (field / source / reason /
 * retrieval time / retryable), rendered in the evidence area — not
 * flattened to a bare string. A field that could not be filled is a
 * first-class result, not a gap in the layout.
 */
export function UnavailableFieldCard({
  field,
}: {
  field: UnavailableField;
}) {
  return (
    <article className="rounded-xl border border-dashed border-ink-600 bg-ink-850 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-mist-100">
          {field.field} — not available
        </p>
        <DataStateLabel state="unavailable" retrievedAt={field.retrievedAt} />
      </div>
      <p className="mt-2 text-sm leading-relaxed text-mist-400">
        {field.reason}
      </p>
      <p className="mt-2 text-xs text-mist-500">
        Source: {field.source} · Attempted{" "}
        {new Date(field.retrievedAt).toLocaleString("en-GB")} ·{" "}
        {field.retryable
          ? "Retrying later may succeed."
          : "Retrying will not change this — the data does not exist for this token."}
      </p>
    </article>
  );
}
