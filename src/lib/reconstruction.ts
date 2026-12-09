/**
 * Market Incident Reconstruction (spec §5.2) — a chronological
 * timeline of significant events, rebuilt from the real series and
 * on-chain facts.
 *
 * Measured events and interpretations are NEVER mixed: `events`
 * contains only observations (a price move, a volume spike, a
 * liquidity drop, an authority state as of a time), each linked to
 * the data it came from; `interpretations` contains hypotheses, each
 * naming the measured event ids it rests on (`basedOn`) and stating
 * what it does NOT establish.
 *
 * Coverage: `coverageStart` is the earliest timestamp any series
 * covers; gaps between observations are listed explicitly, and
 * nothing is claimed about periods before coverage begins.
 * Authority and holder states come from a single snapshot, so they
 * can only be recorded as "state as of <fetchedAt>" — never as a
 * dated change. Holder changes need historical snapshots and are
 * reported unavailable when none exist.
 */
import type {
  AuthorityState,
  ChartPoint,
  HolderInfo,
  OnChainInfo,
  PoolSnapshot,
  SeriesPoint,
} from "./signals/types";
import { median, pctChange } from "./signals/util";

export type ReconstructionEventKind =
  | "price"
  | "liquidity"
  | "volume"
  | "authority"
  | "holder";

/** One measured observation. */
export interface ReconstructionEvent {
  id: string;
  t: number;
  kind: ReconstructionEventKind;
  title: string;
  summary: string;
  evidence: Array<{ label: string; value: string; sourceUrl?: string }>;
  /** Browsable source refs where available (pool pages, explorers). */
  sourceRefs: string[];
}

/** One hypothesis resting on measured events. Never mixed with `events`. */
export interface ReconstructionInterpretation {
  id: string;
  /** Measured event ids this interpretation rests on. */
  basedOn: string[];
  title: string;
  summary: string;
  /** What this interpretation does NOT establish. */
  doesNotEstablish: string;
}

export interface ReconstructionGap {
  from: number;
  to: number;
  series: string;
  reason: string;
}

export interface ReconstructionInput {
  chart: ChartPoint[];
  /** Daily volume series (aggregated), oldest first. */
  volumeSeries?: SeriesPoint[] | null;
  /** Daily liquidity series, oldest first. Null = no liquidity history exists. */
  liquiditySeries?: SeriesPoint[] | null;
  /** Per-pool snapshots, for source refs and current-reserve context. */
  pools?: PoolSnapshot[] | null;
  onchain: OnChainInfo;
  /** ISO time the snapshot data was fetched. */
  fetchedAt: string;
  sourceUrls?: Record<string, string>;
}

export interface ReconstructionTimeline {
  /** Measured events only, chronological. */
  events: ReconstructionEvent[];
  /** Hypotheses only, each linked to measured events. */
  interpretations: ReconstructionInterpretation[];
  /** Earliest timestamp any series covers; null when nothing was observed. */
  coverageStart: number | null;
  /** Latest timestamp any series covers. */
  coverageEnd: number | null;
  /** Gaps inside the covered window, per series. */
  gaps: ReconstructionGap[];
  /** Reasons parts of the timeline could not be reconstructed. */
  unavailable: string[];
}

/** A one-day price move this large counts as a significant event. */
export const PRICE_EVENT_PCT = 20;
/** A one-day liquidity move this large counts as a significant event. */
export const LIQUIDITY_EVENT_PCT = 30;
/** A day's volume this many times the window median counts as a spike. */
export const VOLUME_SPIKE_MULTIPLE = 3;
/** A day's volume this far below the window median counts as a drought. */
export const VOLUME_DROUGHT_FRACTION = 0.25;
/** Expected spacing for daily series; gaps above twice this are reported. */
const DAY_MS = 86_400_000;

function fmtDate(t: number): string {
  return new Date(t).toISOString().slice(0, 10);
}

function fmtPctSigned(value: number): string {
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(1)}%`;
}

function fmtUsd(value: number): string {
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `$${Math.round(value).toLocaleString("en-US")}`;
  return `$${value.toFixed(2)}`;
}

function cleanPoints<T extends { t: number }>(points: T[] | null | undefined): T[] {
  if (!points) return [];
  return [...points]
    .filter((p) => typeof p.t === "number" && Number.isFinite(p.t))
    .sort((a, b) => a.t - b.t);
}

function findGaps(
  points: Array<{ t: number }>,
  series: string,
): ReconstructionGap[] {
  const gaps: ReconstructionGap[] = [];
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const cur = points[i];
    if (cur.t - prev.t > 2 * DAY_MS) {
      gaps.push({
        from: prev.t,
        to: cur.t,
        series,
        reason: `No ${series} observation between ${fmtDate(prev.t)} and ${fmtDate(cur.t)} — the timeline is silent there, not flat.`,
      });
    }
  }
  return gaps;
}

function authoritySummary(state: AuthorityState, label: string): string {
  if (state.status === "active") return `${label} authority is active (${state.address}).`;
  if (state.status === "revoked") return `${label} authority is revoked.`;
  return `${label} authority state could not be verified (${state.reason}).`;
}

/**
 * Rebuild the incident timeline from the real series + on-chain facts.
 * Pure: same inputs always produce the same timeline.
 */
export function reconstructTimeline(input: ReconstructionInput): ReconstructionTimeline {
  const { onchain, fetchedAt } = input;
  const sourceUrls = input.sourceUrls ?? {};
  const coingeckoUrl = sourceUrls["coingecko"] ?? "";
  const solscanUrl = sourceUrls["solscan"] ?? sourceUrls["solana-explorer"] ?? "";

  const events: ReconstructionEvent[] = [];
  const interpretations: ReconstructionInterpretation[] = [];
  const unavailable: string[] = [];
  const gaps: ReconstructionGap[] = [];

  const chart = cleanPoints(input.chart).filter(
    (p) => typeof p.price === "number" && Number.isFinite(p.price),
  );
  const volume = cleanPoints(input.volumeSeries).filter(
    (p) => typeof p.value === "number" && Number.isFinite(p.value) && p.value >= 0,
  );
  const liquidity = cleanPoints(input.liquiditySeries).filter(
    (p) => typeof p.value === "number" && Number.isFinite(p.value) && p.value >= 0,
  );

  const starts = [
    chart[0]?.t,
    volume[0]?.t,
    liquidity[0]?.t,
  ].filter((t): t is number => typeof t === "number");
  const ends = [
    chart[chart.length - 1]?.t,
    volume[volume.length - 1]?.t,
    liquidity[liquidity.length - 1]?.t,
  ].filter((t): t is number => typeof t === "number");
  const coverageStart = starts.length > 0 ? Math.min(...starts) : null;
  const coverageEnd = ends.length > 0 ? Math.max(...ends) : null;

  gaps.push(...findGaps(chart, "price"));
  gaps.push(...findGaps(volume, "volume"));
  gaps.push(...findGaps(liquidity, "liquidity"));
  gaps.sort((a, b) => a.from - b.from);

  // — Price events: single-day moves of >= 20%. ————————
  const priceEventIds: string[] = [];
  for (let i = 1; i < chart.length; i++) {
    const prev = chart[i - 1];
    const cur = chart[i];
    const change = pctChange(prev.price, cur.price);
    if (change === null || Math.abs(change) < PRICE_EVENT_PCT) continue;
    const id = `price-${cur.t}`;
    priceEventIds.push(id);
    const direction = change > 0 ? "rose" : "fell";
    events.push({
      id,
      t: cur.t,
      kind: "price",
      title: `Price ${direction} ${fmtPctSigned(change)} in a day`,
      summary: `Price moved from $${prev.price} to $${cur.price} between ${fmtDate(prev.t)} and ${fmtDate(cur.t)} (${fmtPctSigned(change)}). A move of this size on its own says nothing about why it happened.`,
      evidence: [
        { label: "Price before", value: `$${prev.price}`, sourceUrl: coingeckoUrl },
        { label: "Price after", value: `$${cur.price}`, sourceUrl: coingeckoUrl },
        { label: "Change", value: fmtPctSigned(change), sourceUrl: coingeckoUrl },
      ],
      sourceRefs: coingeckoUrl ? [coingeckoUrl] : [],
    });
  }

  // — Volume events: spikes (>= 3x median) and droughts (<= 25% of median). ————————
  const volumeEventIds: string[] = [];
  if (volume.length >= 4) {
    const values = volume.map((p) => p.value);
    const med = median(values);
    if (med !== null && med > 0) {
      for (const point of volume) {
        if (point.value >= med * VOLUME_SPIKE_MULTIPLE) {
          const id = `volume-spike-${point.t}`;
          volumeEventIds.push(id);
          events.push({
            id,
            t: point.t,
            kind: "volume",
            title: `Volume spiked to ${fmtUsd(point.value)}`,
            summary: `Volume of ${fmtUsd(point.value)} on ${fmtDate(point.t)} was ${(point.value / med).toFixed(1)}x the ${fmtUsd(med)} median for the window. A spike flags unusual activity; it does not identify who traded or why.`,
            evidence: [
              { label: "Volume that day", value: fmtUsd(point.value), sourceUrl: coingeckoUrl },
              { label: "Window median volume", value: fmtUsd(med), sourceUrl: coingeckoUrl },
            ],
            sourceRefs: coingeckoUrl ? [coingeckoUrl] : [],
          });
        } else if (point.value <= med * VOLUME_DROUGHT_FRACTION) {
          const id = `volume-drought-${point.t}`;
          volumeEventIds.push(id);
          events.push({
            id,
            t: point.t,
            kind: "volume",
            title: `Volume dried up to ${fmtUsd(point.value)}`,
            summary: `Volume of ${fmtUsd(point.value)} on ${fmtDate(point.t)} was ${(point.value / med).toFixed(2)}x the ${fmtUsd(med)} median for the window — near-dormant trading that day.`,
            evidence: [
              { label: "Volume that day", value: fmtUsd(point.value), sourceUrl: coingeckoUrl },
              { label: "Window median volume", value: fmtUsd(med), sourceUrl: coingeckoUrl },
            ],
            sourceRefs: coingeckoUrl ? [coingeckoUrl] : [],
          });
        }
      }
    }
  } else if (volume.length > 0) {
    unavailable.push(
      "Fewer than 4 volume observations were available, so volume spikes and droughts could not be assessed against a median.",
    );
  }

  // — Liquidity events: single-day moves of >= 30%. ————————
  const liquidityEventIds: string[] = [];
  if (liquidity.length === 0) {
    unavailable.push(
      "No liquidity history is available (CoinGecko's documented Onchain API exposes only current per-pool reserves), so liquidity events could not be reconstructed.",
    );
  } else {
    for (let i = 1; i < liquidity.length; i++) {
      const prev = liquidity[i - 1];
      const cur = liquidity[i];
      const change = pctChange(prev.value, cur.value);
      if (change === null || Math.abs(change) < LIQUIDITY_EVENT_PCT) continue;
      const id = `liquidity-${cur.t}`;
      liquidityEventIds.push(id);
      const direction = change > 0 ? "rose" : "fell";
      events.push({
        id,
        t: cur.t,
        kind: "liquidity",
        title: `Liquidity ${direction} ${fmtPctSigned(change)} in a day`,
        summary: `Liquidity moved from ${fmtUsd(prev.value)} to ${fmtUsd(cur.value)} between ${fmtDate(prev.t)} and ${fmtDate(cur.t)} (${fmtPctSigned(change)}). Liquidity can move for benign reasons (a provider rebalancing, a pool migration); the move alone does not prove an exit.`,
        evidence: [
          { label: "Liquidity before", value: fmtUsd(prev.value), sourceUrl: coingeckoUrl },
          { label: "Liquidity after", value: fmtUsd(cur.value), sourceUrl: coingeckoUrl },
          { label: "Change", value: fmtPctSigned(change), sourceUrl: coingeckoUrl },
        ],
        sourceRefs: coingeckoUrl ? [coingeckoUrl] : [],
      });
    }
  }

  // — Authority events: state as of the snapshot, never a dated change. ————————
  const fetchedMs = Date.parse(fetchedAt);
  const snapshotT = Number.isFinite(fetchedMs) ? fetchedMs : Date.now();
  const mintState = onchain.mintAuthorityState;
  const freezeState = onchain.freezeAuthorityState;
  const authorityKnown = mintState.status !== "unknown" || freezeState.status !== "unknown";
  if (authorityKnown) {
    const id = `authority-${snapshotT}`;
    events.push({
      id,
      t: snapshotT,
      kind: "authority",
      title: "Authority state verified (snapshot)",
      summary:
        `As of ${fetchedAt}: ${authoritySummary(mintState, "Mint")} ${authoritySummary(freezeState, "Freeze")} ` +
        `This is the state at snapshot time only — the data does not say when either authority last changed.`,
      evidence: [
        { label: "Mint authority", value: authoritySummary(mintState, "Mint"), sourceUrl: solscanUrl },
        { label: "Freeze authority", value: authoritySummary(freezeState, "Freeze"), sourceUrl: solscanUrl },
      ],
      sourceRefs: solscanUrl ? [solscanUrl] : [],
    });
  } else {
    unavailable.push(
      "Neither authority state could be verified, so no authority event could be recorded.",
    );
  }

  // — Holder events: only with historical snapshots, which do not exist here. ————————
  const holders: HolderInfo[] = onchain.topHolders ?? [];
  if (holders.length === 0) {
    unavailable.push(
      "No holder data was available, so holder concentration could not be reconstructed.",
    );
  } else {
    unavailable.push(
      "No historical holder snapshots were available, so holder changes could not be reconstructed — only the current concentration is known.",
    );
  }

  // Pool snapshots are current, not historical: note them, do not invent events from them.
  if ((input.pools ?? []).length > 0 && liquidity.length === 0) {
    unavailable.push(
      "Per-pool data covers current reserves only; without a liquidity history, pool-level liquidity events could not be dated.",
    );
  }

  events.sort((a, b) => a.t - b.t);

  // — Interpretations: hypotheses only, each resting on measured events. ————————
  // A price move and a volume spike on the same day.
  const priceDays = new Set(priceEventIds.map((id) => Number(id.slice("price-".length))));
  for (const id of volumeEventIds) {
    if (!id.startsWith("volume-spike-")) continue;
    const t = Number(id.slice("volume-spike-".length));
    const priceId = `price-${t}`;
    if (!priceDays.has(t)) continue;
    interpretations.push({
      id: `interp-coincident-spike-${t}`,
      basedOn: [priceId, id],
      title: "Price and volume moved together — a single catalyst is plausible",
      summary: `On ${fmtDate(t)} the price moved sharply and volume spiked in the same window. That pattern is consistent with one catalyst (news, a listing, a large trade) driving both — but the data does not identify what it was, and coincidence is not ruled out.`,
      doesNotEstablish:
        "What caused the move, who traded, or whether the move was organic. It is a hypothesis to check against external events, not a finding.",
    });
  }
  // Price up while liquidity fell on the same day.
  const liquidityDays = new Set(
    liquidityEventIds.map((id) => Number(id.slice("liquidity-".length))),
  );
  for (const id of priceEventIds) {
    const t = Number(id.slice("price-".length));
    if (!liquidityDays.has(t)) continue;
    const priceEvent = events.find((e) => e.id === id);
    const liqEvent = events.find((e) => e.id === `liquidity-${t}`);
    if (!priceEvent || !liqEvent) continue;
    const priceUp = priceEvent.title.includes("rose");
    const liqDown = liqEvent.title.includes("fell");
    if (!priceUp || !liqDown) continue;
    interpretations.push({
      id: `interp-thin-rally-${t}`,
      basedOn: [id, `liquidity-${t}`],
      title: "Price rose while liquidity fell — thin-market price action",
      summary: `On ${fmtDate(t)} the price rose sharply while liquidity fell. That combination is consistent with a thin market where a small amount of buying moves the price a long way — not necessarily with new demand. Check the pool data before reading strength into the rally.`,
      doesNotEstablish:
        "That the rally was manipulation, or that demand was absent. It is a hypothesis about market structure, not a verdict on intent.",
    });
  }

  return {
    events,
    interpretations,
    coverageStart,
    coverageEnd,
    gaps,
    unavailable,
  };
}
