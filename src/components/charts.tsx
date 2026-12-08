/**
 * Custom SVG charts — no charting dependency.
 * LineChart (price), BarChart (volume), Sparkline (compact trend).
 * All render an honest empty state when given fewer than 2 points.
 */
import { useId } from "react";

export interface PlotPoint {
  t: number;
  value: number;
}

function niceNum(value: number): string {
  if (value === 0) return "0";
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `$${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `$${(value / 1_000).toFixed(1)}k`;
  if (abs >= 1) return `$${value.toFixed(2)}`;
  return `$${value.toFixed(4)}`;
}

function formatDate(t: number): string {
  return new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

export function LineChart({
  points,
  height = 220,
  label = "Price",
  color = "#2dd4bf",
}: {
  points: PlotPoint[];
  height?: number;
  label?: string;
  color?: string;
}) {
  const gradientId = useId();
  if (points.length < 2) {
    return (
      <p className="py-8 text-center text-sm text-mist-500">
        Not enough {label.toLowerCase()} history to draw a chart — the data source returned fewer than 2 points.
      </p>
    );
  }
  const W = 640;
  const H = height;
  const PAD = { l: 56, r: 12, t: 12, b: 26 };
  const values = points.map((p) => p.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const t0 = points[0].t;
  const t1 = points[points.length - 1].t;
  const tSpan = t1 - t0 || 1;
  const x = (t: number) => PAD.l + ((t - t0) / tSpan) * (W - PAD.l - PAD.r);
  const y = (v: number) => PAD.t + (1 - (v - min) / span) * (H - PAD.t - PAD.b);
  const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.t).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");
  const area = `${line} L${x(t1).toFixed(1)},${H - PAD.b} L${x(t0).toFixed(1)},${H - PAD.b} Z`;
  const last = points[points.length - 1];
  const first = points[0];
  const change = first.value !== 0 ? ((last.value - first.value) / Math.abs(first.value)) * 100 : 0;
  const changeText = `${change >= 0 ? "+" : ""}${change.toFixed(1)}% over the window`;

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-semibold text-mist-100">
          {label}: {niceNum(last.value)}{" "}
          <span className={change >= 0 ? "text-signal-ok" : "text-signal-bad"}>({changeText})</span>
        </p>
        <p className="text-xs text-mist-500">
          {formatDate(t0)} → {formatDate(t1)}
        </p>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${label} chart, ${changeText}`}>
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.25" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, 0.5, 1].map((f) => {
          const v = min + span * f;
          return (
            <g key={f}>
              <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke="#1b2334" strokeWidth="1" />
              <text x={PAD.l - 8} y={y(v) + 4} textAnchor="end" fontSize="11" fill="#6b7688">
                {niceNum(v)}
              </text>
            </g>
          );
        })}
        <path d={area} fill={`url(#${gradientId})`} />
        <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={x(last.t)} cy={y(last.value)} r="4" fill={color} stroke="#07090d" strokeWidth="1.5" />
        <text x={PAD.l} y={H - 8} fontSize="11" fill="#6b7688">{formatDate(t0)}</text>
        <text x={W - PAD.r} y={H - 8} fontSize="11" fill="#6b7688" textAnchor="end">{formatDate(t1)}</text>
      </svg>
    </div>
  );
}

export function BarChart({
  points,
  height = 160,
  label = "Volume",
}: {
  points: PlotPoint[];
  height?: number;
  label?: string;
}) {
  if (points.length < 1) {
    return (
      <p className="py-8 text-center text-sm text-mist-500">
        No {label.toLowerCase()} data to chart.
      </p>
    );
  }
  const W = 640;
  const H = height;
  const PAD = { l: 56, r: 12, t: 12, b: 26 };
  const max = Math.max(...points.map((p) => p.value), 1);
  const bw = (W - PAD.l - PAD.r) / points.length;
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-semibold text-mist-100">{label} by day</p>
        <p className="text-xs text-mist-500">
          {formatDate(points[0].t)} → {formatDate(points[points.length - 1].t)}
        </p>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${label} bar chart`}>
        <line x1={PAD.l} x2={W - PAD.r} y1={H - PAD.b} y2={H - PAD.b} stroke="#1b2334" strokeWidth="1" />
        <text x={PAD.l - 8} y={PAD.t + 4} textAnchor="end" fontSize="11" fill="#6b7688">
          {niceNum(max)}
        </text>
        {points.map((p, i) => {
          const h = (p.value / max) * (H - PAD.t - PAD.b);
          const isLast = i === points.length - 1;
          return (
            <g key={p.t}>
              <rect
                x={PAD.l + i * bw + bw * 0.15}
                y={H - PAD.b - h}
                width={Math.max(bw * 0.7, 2)}
                height={Math.max(h, 1)}
                rx="2"
                fill={isLast ? "#2dd4bf" : "#1b2334"}
                stroke={isLast ? "#2dd4bf" : "#26314a"}
              />
              <title>{`${formatDate(p.t)}: ${niceNum(p.value)}`}</title>
            </g>
          );
        })}
        <text x={PAD.l} y={H - 8} fontSize="11" fill="#6b7688">{formatDate(points[0].t)}</text>
        <text x={W - PAD.r} y={H - 8} fontSize="11" fill="#6b7688" textAnchor="end">
          {formatDate(points[points.length - 1].t)}
        </text>
      </svg>
    </div>
  );
}

export function Sparkline({ points, color = "#2dd4bf" }: { points: PlotPoint[]; color?: string }) {
  if (points.length < 2) return null;
  const W = 120;
  const H = 36;
  const values = points.map((p) => p.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const d = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${((i / (points.length - 1)) * (W - 4) + 2).toFixed(1)},${(H - 4 - ((p.value - min) / span) * (H - 8)).toFixed(1)}`)
    .join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} aria-hidden="true">
      <path d={d} fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
