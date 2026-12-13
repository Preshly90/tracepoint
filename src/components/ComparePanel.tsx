/**
 * ComparePanel — side-by-side comparison of two tokens.
 *
 * Props (for the presentation workstream — wire this into the
 * Investigation Reports workspace with two resolved tokens):
 *
 *   {
 *     a: ComparableToken,   // first token (see src/lib/compare.ts)
 *     b: ComparableToken,   // second token
 *   }
 *
 * Each ComparableToken carries the market figures plus the `window`
 * they were observed over. When the two windows do NOT align, the
 * panel shows the misalignment and NO comparison table — it refuses
 * to compare figures from different windows as if they were equal.
 *
 * Build a ComparableToken from an investigation with the helper in
 * the workspace: token + onchain figures (liquidity, market cap,
 * 24h volume, price change, top-5 holder share, pools from
 * getTokenPools) plus the window `{ start, end, label }` — for a 24h
 * snapshot, start = fetchedAt minus 24h, end = fetchedAt.
 *
 * Missing figures are `null` and render as "unavailable" — never as
 * zero and never invented.
 */
"use client";

import { compareTokens, type ComparableToken } from "@/lib/compare";
import { Chip, EmptyState, SectionCard } from "@/components/ui";

function fmtValue(value: number | null, unit: string): string {
  if (value === null) return "unavailable";
  if (unit === "USD") {
    return `$${value.toLocaleString("en-GB", { maximumFractionDigits: 0 })}`;
  }
  if (unit === "%") {
    return `${value.toLocaleString("en-GB", { maximumFractionDigits: 2 })}%`;
  }
  if (unit === "x") {
    return `${value.toLocaleString("en-GB", { maximumFractionDigits: 2 })}x`;
  }
  return value.toLocaleString("en-GB");
}

function leaderLabel(
  leader: "a" | "b" | "tie" | "unknown",
  aSymbol: string,
  bSymbol: string,
): string {
  if (leader === "a") return aSymbol;
  if (leader === "b") return bSymbol;
  if (leader === "tie") return "Tie";
  return "—";
}

export function ComparePanel({
  a,
  b,
}: {
  a: ComparableToken;
  b: ComparableToken;
}) {
  const result = compareTokens(a, b);

  if (!result.aligned) {
    return (
      <SectionCard
        title="Token comparison"
        description={`${a.symbol} vs ${b.symbol} — the windows do not align, so no comparison was made.`}
      >
        <EmptyState
          title="Windows do not align"
          body={result.misalignment.detail}
        />
        <dl className="mt-5 flex flex-col gap-2 text-sm">
          <div className="flex flex-wrap gap-2">
            <dt className="font-semibold text-mist-100">{a.symbol} window:</dt>
            <dd className="text-mist-300">{a.window.label}</dd>
          </div>
          <div className="flex flex-wrap gap-2">
            <dt className="font-semibold text-mist-100">{b.symbol} window:</dt>
            <dd className="text-mist-300">{b.window.label}</dd>
          </div>
        </dl>
      </SectionCard>
    );
  }

  return (
    <SectionCard
      title={`Token comparison — ${a.symbol} vs ${b.symbol}`}
      description={`Aligned window: ${result.window.label}. Higher is not always better — read each row's note. Missing figures are shown as unavailable, never guessed.`}
    >
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] border-collapse text-sm">
          <thead>
            <tr className="border-b border-ink-700 text-left">
              <th className="py-2 pr-3 font-semibold text-mist-100">Metric</th>
              <th className="py-2 pr-3 font-semibold text-mist-100">
                {a.symbol}
                <span className="block text-xs font-normal text-mist-500">
                  {a.name}
                </span>
              </th>
              <th className="py-2 pr-3 font-semibold text-mist-100">
                {b.symbol}
                <span className="block text-xs font-normal text-mist-500">
                  {b.name}
                </span>
              </th>
              <th className="py-2 font-semibold text-mist-100">Higher</th>
            </tr>
          </thead>
          <tbody>
            {result.rows.map((row) => (
              <tr key={row.id} className="border-b border-ink-800 last:border-b-0">
                <td className="py-3 pr-3 align-top">
                  <span className="font-semibold text-mist-100">{row.label}</span>
                  <span className="mt-1 block text-xs leading-relaxed text-mist-500">
                    {row.note}
                  </span>
                </td>
                <td className="py-3 pr-3 align-top text-mist-100">
                  {fmtValue(row.a, row.unit)}
                </td>
                <td className="py-3 pr-3 align-top text-mist-100">
                  {fmtValue(row.b, row.unit)}
                </td>
                <td className="py-3 align-top">
                  <Chip
                    tone={
                      row.leader === "unknown"
                        ? "neutral"
                        : row.leader === "tie"
                          ? "info"
                          : "accent"
                    }
                  >
                    {leaderLabel(row.leader, a.symbol, b.symbol)}
                  </Chip>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-4 text-xs leading-relaxed text-mist-500">
        Pool distribution comes from the top pools reporting reserves for
        each token. Concentration is the combined share of the top 5 entries in the sampled top 10 token accounts, aggregated by owner where resolved — not a complete holder ranking. A
        comparison proves nothing about which token is safer — it only
        lays the observed figures side by side.
      </p>
    </SectionCard>
  );
}
