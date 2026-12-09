/**
 * Public read-only report page: /reports/[id].
 *
 * Server component — reads the stored report directly from the
 * in-memory store (no self-fetch). Unknown or expired ids render the
 * 404 page. Reports are public: anyone with the id can read it, and
 * there is no auth layer in this codebase (see src/lib/reports.ts).
 *
 * Print: the page carries a small print stylesheet (below) that hides
 * the site chrome and renders the report black-on-white, so the
 * browser's "Save as PDF" produces a clean human-readable PDF. That
 * print-to-PDF path IS the PDF export — there is no server-side PDF
 * generator in this stack.
 */
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getReport } from "@/lib/reports";
import { ReportPanel } from "@/components/ReportPanel";

// The root layout wraps every page in WalletProvider (client wallet
// state), which cannot prerender — this dynamic route renders
// per-request instead of blocking on instant-navigation validation.
export const instant = false;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const report = getReport(id);
  if (!report) return { title: "Report not found — TRACEPOINT" };
  return {
    title: `Report ${report.token.symbol} — TRACEPOINT`,
    description: `Investigation report for ${report.token.name} (${report.token.symbol}): ${report.verdict.headline}`,
  };
}

const PRINT_STYLES = `
@media print {
  header, footer { display: none !important; }
  body { background: #ffffff !important; }
  .report-print, .report-print * {
    background: transparent !important;
    color: #111111 !important;
    border-color: #cccccc !important;
    box-shadow: none !important;
  }
  .report-print a { color: #0645ad !important; }
}
`;

export default async function ReportPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const report = getReport(id);
  if (!report) notFound();

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
      <style dangerouslySetInnerHTML={{ __html: PRINT_STYLES }} />
      <header className="print:hidden">
        <p className="text-xs font-semibold tracking-[0.18em] text-accent-400 uppercase">
          Investigation report
        </p>
        <h1 className="mt-2 text-2xl font-extrabold tracking-tight text-mist-50 sm:text-3xl">
          {report.token.name} ({report.token.symbol})
        </h1>
        <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-mist-500">
          Public read-only report {report.id}. Share the link — anyone
          with it can read the findings, the evidence and the fingerprint,
          and verify the report on the verification page.
        </p>
      </header>
      <div className="report-print mt-8">
        <ReportPanel report={report} />
      </div>
    </div>
  );
}
