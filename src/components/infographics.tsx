/**
 * Infographics — custom SVG visuals driven by real investigation data only.
 * No charting dependency; same approach as charts.tsx. Every visual has
 * an honest empty state when its data is missing, exactly like the charts.
 */
import { useId } from "react";
import {
  arcLength,
  buildExitImpactRows,
  countFindingsBySeverity,
  dialNeedleTip,
  donutSegments,
  exitRowSeverity,
  topHoldersShare,
  verdictDialPosition,
} from "@/lib/infographics";
import type { Finding, HolderInfo, TokenData } from "@/lib/signals/types";
import type { Memo } from "@/lib/memo";
import { fmtUsd } from "@/lib/signals/util";
import { Chip, EmptyState } from "@/components/ui";

function shortAddress(address: string) {
  if (address.length <= 16) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

const DONUT_RADIUS = 80;
const DONUT_CIRCUMFERENCE = 2 * Math.PI * DONUT_RADIUS;

/**
 * Holder concentration donut: owner concentration among the sampled
 * top 10 token accounts against the rest of supply, with the sampled
 * rows beside it. The sample is the 10 largest token accounts
 * aggregated by resolved owner — not a complete holder ranking.
 * Nothing is estimated here.
 */
export function HolderDonut({ holders }: { holders: HolderInfo[] }) {
  const gradientId = useId();
  if (holders.length === 0) {
    return (
      <EmptyState
        title="No holder data available"
        body="No holder data was returned, so the holder-concentration check could not run and no donut could be drawn."
      />
    );
  }
  const share = topHoldersShare(holders);
  if (share == null) {
    return (
      <EmptyState
        title="Holder percentages unavailable"
        body="Holder balances were available but without percentage-of-supply figures, so concentration could not be measured and no donut could be drawn."
      />
    );
  }
  const { sharePct, restPct } = donutSegments(share);
  const shareLen = arcLength(sharePct / 100, DONUT_RADIUS);
  const sorted = [...holders]
    .filter((h) => h.pct != null)
    .sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0));
  const listed = sorted.length > 0 ? sorted : holders;

  return (
    <div className="flex flex-col items-center gap-6 sm:flex-row sm:items-start">
      <div className="w-48 shrink-0">
        <svg
          viewBox="0 0 200 200"
          className="w-full"
          role="img"
          aria-label={`Owners of the sampled top 10 token accounts control ${sharePct.toFixed(1)} percent of supply`}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#2dd4bf" />
              <stop offset="100%" stopColor="#14b8a6" />
            </linearGradient>
          </defs>
          <circle cx="100" cy="100" r={DONUT_RADIUS} fill="none" stroke="#1b2334" strokeWidth="22" />
          {sharePct > 0 ? (
            <circle
              cx="100"
              cy="100"
              r={DONUT_RADIUS}
              fill="none"
              stroke={`url(#${gradientId})`}
              strokeWidth="22"
              strokeLinecap="round"
              strokeDasharray={`${shareLen} ${DONUT_CIRCUMFERENCE - shareLen}`}
              transform="rotate(-90 100 100)"
            />
          ) : null}
          <text x="100" y="96" textAnchor="middle" fontSize="30" fontWeight="800" fill="#f2f5f9">
            {sharePct.toFixed(1)}%
          </text>
          <text x="100" y="118" textAnchor="middle" fontSize="11" fill="#6b7688">
            sampled top 10
          </text>
        </svg>
        <div className="mt-3 flex flex-col gap-1.5 text-xs">
          <p className="flex items-center gap-2 text-mist-300">
            <span aria-hidden="true" className="inline-block size-2.5 rounded-sm bg-accent-400" />
            Sampled top 10 token accounts, by owner — {sharePct.toFixed(1)}%
          </p>
          <p className="flex items-center gap-2 text-mist-300">
            <span aria-hidden="true" className="inline-block size-2.5 rounded-sm bg-ink-700" />
            Rest of supply — {restPct.toFixed(1)}%
          </p>
        </div>
      </div>
      <ol className="flex w-full min-w-0 flex-1 flex-col gap-2.5">
        {listed.map((h, i) => {
          const pct = h.pct ?? 0;
          return (
            <li key={h.address || i} className="flex items-center gap-3">
              <span className="w-5 shrink-0 text-right font-mono text-xs text-mist-500">
                {i + 1}
              </span>
              <span className="w-24 shrink-0 truncate font-mono text-xs text-mist-300 sm:w-28">
                {shortAddress(h.address)}
              </span>
              <span
                className="h-2 min-w-0 flex-1 rounded-full bg-ink-700"
                role="img"
                aria-label={`Holder ${i + 1} controls ${pct.toFixed(1)} percent of supply`}
              >
                <span
                  aria-hidden="true"
                  className="block h-2 rounded-full bg-accent-500"
                  style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                />
              </span>
              <span className="w-14 shrink-0 text-right font-mono text-xs font-semibold text-mist-100">
                {pct.toFixed(1)}%
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

const EXIT_BAR_COLORS = {
  bad: "#f87171",
  warn: "#fbbf24",
  ok: "#2dd4bf",
} as const;
const EXIT_BAR_TEXT = {
  bad: "text-signal-bad",
  warn: "text-signal-warn",
  ok: "text-accent-400",
} as const;

/**
 * Exit-impact bars: what selling 1% / 5% / 10% of supply into current
 * liquidity is estimated to do to the average execution price. Rows are
 * computed with the engine's own estimator; the bar length is the
 * estimated price impact (capped at 100% for display).
 */
export function ExitImpactBars({ token }: { token: TokenData }) {
  const result = buildExitImpactRows(token.liquidityUsd, token.priceUsd, token.totalSupply, token.decimals);
  if ("unavailable" in result) {
    return (
      <EmptyState
        title="Exit impact could not be estimated"
        body={result.unavailable}
      />
    );
  }
  return (
    <div>
      <ol className="flex flex-col gap-5">
        {result.rows.map((row) => {
          const severity = exitRowSeverity(row.fraction, row.estimatedImpactPct);
          const barWidth = Math.min(100, Math.max(0, row.estimatedImpactPct));
          return (
            <li key={row.fraction}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-sm font-semibold text-mist-100">
                  Sell {(row.fraction * 100).toFixed(0)}% of supply
                </p>
                <p className={`font-mono text-sm font-bold ${EXIT_BAR_TEXT[severity]}`}>
                  ≈ +{row.estimatedImpactPct.toFixed(1)}% price impact
                </p>
              </div>
              <div
                className="mt-2 h-2.5 w-full rounded-full bg-ink-700"
                role="img"
                aria-label={`Selling ${(row.fraction * 100).toFixed(0)} percent of supply moves the average execution price by about ${row.estimatedImpactPct.toFixed(1)} percent`}
              >
                <div
                  aria-hidden="true"
                  className="h-2.5 rounded-full"
                  style={{ width: `${barWidth}%`, backgroundColor: EXIT_BAR_COLORS[severity] }}
                />
              </div>
              <p className="mt-1.5 font-mono text-xs text-mist-500">
                ≈ {fmtUsd(row.sellValueUsd)} sold → receives ≈ {fmtUsd(row.estimatedReceivedUsd)}
              </p>
            </li>
          );
        })}
      </ol>
      <p className="mt-5 border-t border-ink-700 pt-4 text-xs leading-relaxed text-mist-500">
        Estimate only, from current reserves — not a prediction. Assumes a
        single constant-product pool, split 50/50 by value, with no fees.
      </p>
    </div>
  );
}

const DIAL_ZONES = [
  { from: 180, to: 135, color: "#34d399", label: "Low" },
  { from: 135, to: 90, color: "#7dd3fc", label: "Moderate" },
  { from: 90, to: 45, color: "#fbbf24", label: "Elevated" },
  { from: 45, to: 0, color: "#f87171", label: "High" },
] as const;

function dialPoint(angleDeg: number): { x: number; y: number } {
  const a = (angleDeg * Math.PI) / 180;
  return { x: 100 + 80 * Math.cos(a), y: 100 - 80 * Math.sin(a) };
}

/**
 * Signal summary gauge: a semicircular risk dial driven by the memo
 * verdict level, with the real counts of high / watch / info findings
 * beside it. The needle sits at the midpoint of the verdict's quarter —
 * a visual translation of the verdict, not a computed score.
 */
export function SignalSummary({
  findings,
  verdict,
}: {
  findings: Finding[];
  verdict: Memo["verdict"];
}) {
  const counts = countFindingsBySeverity(findings);
  const position = verdictDialPosition(verdict.level);
  const tip = dialNeedleTip(position);
  return (
    <div className="flex flex-col items-center gap-6 sm:flex-row sm:items-center">
      <div className="w-52 shrink-0">
        <svg
          viewBox="0 0 200 112"
          className="w-full"
          role="img"
          aria-label={`Risk gauge: verdict ${verdict.level}, ${counts.high} high, ${counts.watch} watch, ${counts.info} info findings`}
        >
          {DIAL_ZONES.map((zone) => {
            const start = dialPoint(zone.from);
            const end = dialPoint(zone.to);
            return (
              <path
                key={zone.label}
                d={`M ${start.x.toFixed(1)} ${start.y.toFixed(1)} A 80 80 0 0 1 ${end.x.toFixed(1)} ${end.y.toFixed(1)}`}
                fill="none"
                stroke={zone.color}
                strokeWidth="14"
                strokeLinecap="butt"
              />
            );
          })}
          <line x1="100" y1="100" x2={tip.x.toFixed(1)} y2={tip.y.toFixed(1)} stroke="#f2f5f9" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="100" cy="100" r="5" fill="#f2f5f9" />
          <text x="20" y="112" textAnchor="middle" fontSize="10" fill="#6b7688">Low</text>
          <text x="180" y="112" textAnchor="middle" fontSize="10" fill="#6b7688">High</text>
        </svg>
      </div>
      <div className="min-w-0 flex-1 text-center sm:text-left">
        <p className="text-base font-bold text-mist-50">{verdict.headline}</p>
        <p className="mt-3 flex flex-wrap justify-center gap-2 sm:justify-start">
          <Chip tone="bad">{counts.high} high</Chip>
          <Chip tone="warn">{counts.watch} watch</Chip>
          <Chip tone="info">{counts.info} info</Chip>
        </p>
        <p className="mt-3 text-xs leading-relaxed text-mist-500">
          Flags are patterns worth investigating — they do not prove fraud or
          wallet intent.
        </p>
      </div>
    </div>
  );
}
