/**
 * ReportPanel — renders one investigation report with export buttons.
 *
 * Props (for the presentation workstream — wire this into the
 * Investigation Reports workspace with a report built by
 * `buildReport` / fetched from GET /api/reports/[id]):
 *
 *   { report: InvestigationReport }
 *
 * Exports:
 *   - Download JSON — builds the machine-readable export client-side
 *     (`buildReportExport`) and downloads it as a file. No server call.
 *   - Save as PDF — opens the browser print dialog. The report view is
 *     print-friendly (see the `print:` classes below): navigation and
 *     buttons are hidden on paper, so "Save as PDF" in the print dialog
 *     produces a clean human-readable PDF. There is NO server-side PDF
 *     generator in this stack — print-to-PDF is the PDF path, honestly
 *     labelled as such on the button and in the panel copy.
 *   - Copy link — copies the public report URL.
 *   - Verify — links to /verify with the report id prefilled.
 *
 * The fingerprint proves only that this memo was recorded — it does not
 * prove the analysis is true. The panel says so.
 */
"use client";

import { useState } from "react";
import Link from "next/link";
import {
  buildReportExport,
  reportExportFilename,
  reportUrl,
  type InvestigationReport,
} from "@/lib/reports";
import { solscanDevnetTxUrl } from "@/lib/proof";
import { Chip, SectionCard } from "@/components/ui";

function verdictTone(
  level: InvestigationReport["verdict"]["level"],
): "bad" | "warn" | "ok" {
  return level === "high"
    ? "bad"
    : level === "elevated" || level === "moderate"
      ? "warn"
      : "ok";
}

function severityTone(
  severity: string,
): "bad" | "warn" | "info" | "neutral" {
  if (severity === "high") return "bad";
  if (severity === "watch") return "warn";
  if (severity === "info") return "info";
  return "neutral";
}

function downloadJson(report: InvestigationReport): void {
  const json = JSON.stringify(buildReportExport(report), null, 2);
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = reportExportFilename(report);
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function ReportPanel({ report }: { report: InvestigationReport }) {
  const [copied, setCopied] = useState(false);

  async function onCopyLink(): Promise<void> {
    const url = `${window.location.origin}${reportUrl(report.id)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Export actions — hidden on paper (print view is the PDF). */}
      <div className="flex flex-wrap gap-2 print:hidden">
        <button
          type="button"
          onClick={() => downloadJson(report)}
          className="rounded-lg border border-accent-500/40 bg-accent-950 px-3 py-2 text-sm font-semibold text-accent-300 hover:bg-accent-900"
        >
          Download JSON
        </button>
        <button
          type="button"
          onClick={() => window.print()}
          className="rounded-lg border border-ink-600 bg-ink-800 px-3 py-2 text-sm font-semibold text-mist-100 hover:bg-ink-700"
        >
          Save as PDF (print)
        </button>
        <button
          type="button"
          onClick={onCopyLink}
          className="rounded-lg border border-ink-600 bg-ink-800 px-3 py-2 text-sm font-semibold text-mist-100 hover:bg-ink-700"
        >
          {copied ? "Link copied" : "Copy link"}
        </button>
        <Link
          href={`/verify?id=${encodeURIComponent(report.id)}`}
          className="rounded-lg border border-ink-600 bg-ink-800 px-3 py-2 text-sm font-semibold text-mist-100 hover:bg-ink-700"
        >
          Verify this report
        </Link>
      </div>

      <SectionCard
        title={`${report.token.name} (${report.token.symbol})`}
        description={`Mint ${report.token.address} · Generated ${new Date(report.generatedAt).toLocaleString("en-GB", { timeZone: "UTC" })} UTC · Methodology ${report.methodology} v${report.methodologyVersion} · Report format v${report.formatVersion}`}
      >
        <div className="flex flex-wrap items-center gap-2">
          <Chip tone={verdictTone(report.verdict.level)}>
            Verdict: {report.verdict.level}
          </Chip>
          <span className="text-sm font-semibold text-mist-100">
            {report.verdict.headline}
          </span>
        </div>
        <p className="mt-3 text-sm leading-relaxed text-mist-300">
          {report.verdict.text}
        </p>
      </SectionCard>

      <SectionCard
        title="Findings"
        description={`${report.coverage.findingsCount} finding(s) from the checks that could run. Each finding is a pattern to investigate, not proof of wrongdoing.`}
      >
        {report.findings.length === 0 ? (
          <p className="text-sm text-mist-500">
            No findings were raised by the checks that could run.
          </p>
        ) : (
          <ul className="flex flex-col gap-4">
            {report.findings.map((finding) => (
              <li key={finding.id} className="border-b border-ink-700 pb-4 last:border-b-0 last:pb-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Chip tone={severityTone(finding.severity)}>
                    {finding.severity}
                  </Chip>
                  <span className="text-sm font-semibold text-mist-100">
                    {finding.title}
                  </span>
                </div>
                <p className="mt-1.5 text-sm leading-relaxed text-mist-300">
                  {finding.summary}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-mist-500">
                  Uncertainty: {finding.uncertainty}
                </p>
                {finding.evidence.length > 0 ? (
                  <ul className="mt-2 flex flex-col gap-1">
                    {finding.evidence.map((ev, i) => (
                      <li key={i} className="text-xs text-mist-500">
                        {ev.label}: {ev.value}
                        {ev.sourceUrl ? (
                          <>
                            {" — "}
                            <a
                              href={ev.sourceUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="text-accent-300 underline"
                            >
                              source
                            </a>
                          </>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      <SectionCard
        title="Evidence"
        description="Sources each figure links back to, with the time each source was captured. These references are bound into the fingerprint."
      >
        {report.evidence.length === 0 ? (
          <p className="text-sm text-mist-500">
            No evidence references were recorded for this report.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {report.evidence.map((ev, i) => (
              <li key={i} className="text-sm text-mist-300">
                <span className="font-semibold text-mist-100">{ev.source}</span>
                {" — captured "}
                {new Date(ev.capturedAt).toLocaleString("en-GB", { timeZone: "UTC" })} UTC
                {ev.url ? (
                  <>
                    {" — "}
                    <a
                      href={ev.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-accent-300 underline break-all"
                    >
                      {ev.url}
                    </a>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      <SectionCard
        title="Methodology & coverage"
        description={`${report.methodology} v${report.methodologyVersion}. ${report.coverage.findingsCount} finding(s), ${report.coverage.evidenceCount} evidence reference(s), ${report.coverage.unavailableCount} check(s) that could not run.`}
      >
        <p className="text-sm leading-relaxed text-mist-300">
          Coverage is reported honestly: a check that could not run is
          listed below rather than silently skipped, and a clean result
          means “no flags in the data checked” — not a guarantee.
        </p>
        {report.coverage.unavailable.length > 0 ? (
          <ul className="mt-3 flex flex-col gap-1">
            {report.coverage.unavailable.map((reason, i) => (
              <li key={i} className="text-sm text-mist-500">
                Could not run: {reason}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-mist-500">
            Every check ran — no data was unavailable.
          </p>
        )}
      </SectionCard>

      <SectionCard
        title="Limitations"
        description="What this report cannot claim."
      >
        <ul className="flex flex-col gap-1">
          {report.limitations.map((limitation, i) => (
            <li key={i} className="text-sm leading-relaxed text-mist-300">
              {limitation}
            </li>
          ))}
        </ul>
      </SectionCard>

      <SectionCard
        title="Fingerprint & anchor"
        description="SHA-256 of the memo's canonical form. The on-chain record proves this fingerprint was anchored — it does not prove the analysis is true."
      >
        <p className="font-mono text-xs break-all text-mist-100">
          {report.fingerprint}
        </p>
        <p className="mt-3 text-sm text-mist-500">
          Report ID: <span className="font-mono text-mist-100">{report.id}</span>
        </p>
        {report.anchorTx ? (
          <p className="mt-2 text-sm text-mist-500">
            Anchored on Solana devnet:{" "}
            <a
              href={solscanDevnetTxUrl(report.anchorTx)}
              target="_blank"
              rel="noreferrer"
              className="font-mono text-accent-300 underline break-all"
            >
              {report.anchorTx}
            </a>
          </p>
        ) : (
          <p className="mt-2 text-sm text-mist-500">
            Not anchored on-chain yet. The fingerprint above is still
            verifiable against the stored report on the verification page.
          </p>
        )}
      </SectionCard>

      <p className="text-xs leading-relaxed text-mist-500 print:block">
        PDF note: this report is saved as PDF through your browser&rsquo;s print
        dialog (“Save as PDF”). There is no server-side PDF generator —
        the print view is the PDF path.
      </p>
    </div>
  );
}
