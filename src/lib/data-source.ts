/**
 * DATA-SOURCE SEAM — the single place the workspace gets its data.
 *
 * `fetchInvestigation(query)` tries the live Milestone 2 routes first:
 *   GET /api/token?query=…   → TokenData
 *   GET /api/chart?address=… → { prices: ChartPoint[], volumes?, liquidity? }
 *   GET /api/evidence?address=… → { entries: EvidenceEntry[] }
 *
 * If the live routes are not ready yet (404 / network error / bad shape),
 * it falls back to clearly-labelled FIXTURE data and returns
 * `mode: "fixture"`. Fixture data is DEMO ONLY — the token is fictional,
 * the UI shows a prominent "Demo fixture data" banner, and fixture memos
 * are never saved to history. The integration pass only has to make the
 * live routes answer; nothing else in the UI needs to change.
 *
 * The data-layer agent owns src/lib/types.ts; the shapes used here match
 * the Milestone 3 contract exactly (see src/lib/signals/types.ts).
 */
import type {
  ChartPoint,
  HolderInfo,
  OnChainInfo,
  SeriesPoint,
  TokenData,
} from "./signals/types";

export type DataSourceMode = "live" | "fixture";

export interface EvidenceEntry {
  label: string;
  value: string;
  sourceUrl?: string;
  capturedAt: string;
}

export interface InvestigationData {
  mode: DataSourceMode;
  query: string;
  token: TokenData;
  chart: ChartPoint[];
  onchain: OnChainInfo;
  volumeSeries: SeriesPoint[] | null;
  liquiditySeries: SeriesPoint[] | null;
  evidence: EvidenceEntry[];
  /** Reasons the data layer itself reported (e.g. a source that failed). */
  routeUnavailable: string[];
  fetchedAt: string;
}

const DAY = 86_400_000;

/**
 * Fixture investigation. Deliberately fictional (symbol FIXT) and
 * deliberately unhealthy, so every panel and every signal family has
 * something real to render: thin liquidity, a volume spike, price up
 * while liquidity falls, an active mint authority and a 34% top holder.
 * Nothing here is a real token's data.
 */
export function buildFixtureInvestigation(query: string, fetchedAt: string): InvestigationData {
  const now = Date.now();
  const token: TokenData = {
    address: "FixtureDemo1111111111111111111111111111111111",
    name: "Fixture Token (demo data)",
    symbol: "FIXT",
    decimals: 6,
    priceUsd: 0.0042,
    marketCapUsd: 420_000,
    fdvUsd: 4_200_000,
    volume24hUsd: 890_000,
    liquidityUsd: 6_300,
    priceChange24h: 38.2,
    priceChange7d: 112.5,
    priceChange30d: -41.0,
    totalSupply: "1000000000000000", // 1,000,000,000 tokens at 6 decimals
    sourceUrls: {
      coingecko: "https://www.coingecko.com/en/coins/fixture-token-demo",
      dexscreener: "https://dexscreener.com/solana/fixture-demo",
      solscan: "https://solscan.io/token/FixtureDemo1111111111111111111111111111111111",
    },
  };

  // 30 days of price points, rising sharply in the last day.
  const chart: ChartPoint[] = Array.from({ length: 30 }, (_, i) => {
    const day = i; // 0 = 29 days ago
    const base = 0.002 + day * 0.00002;
    const spike = day >= 29 ? 0.0018 : day >= 28 ? 0.0006 : 0;
    return { t: now - (29 - day) * DAY, price: base + spike };
  });

  // Daily volume: quiet week (~$40k/day), then a $890k spike today.
  const volumeSeries: SeriesPoint[] = Array.from({ length: 8 }, (_, i) => ({
    t: now - (7 - i) * DAY,
    value: i === 7 ? 890_000 : 36_000 + i * 2_000,
  }));

  // Liquidity draining ~40% over the window while the price rises.
  const liquiditySeries: SeriesPoint[] = Array.from({ length: 8 }, (_, i) => ({
    t: now - (7 - i) * DAY,
    value: 10_500 - i * 600,
  }));

  const onchain: OnChainInfo = {
    mintAuthority: "MintAuthDemo11111111111111111111111111111111",
    freezeAuthority: "FreezeAuthDemo111111111111111111111111111111",
    supply: "1000000000000000",
    topHolders: [
      { address: "HolderOneDemo111111111111111111111111111111", amount: "340000000000000", pct: 34 },
      { address: "HolderTwoDemo111111111111111111111111111111", amount: "180000000000000", pct: 18 },
      { address: "HolderThreeDemo11111111111111111111111111111", amount: "90000000000000", pct: 9 },
      { address: "HolderFourDemo111111111111111111111111111111", amount: "50000000000000", pct: 5 },
      { address: "HolderFiveDemo11111111111111111111111111111", amount: "30000000000000", pct: 3 },
    ],
  };

  const evidence: EvidenceEntry[] = [
    { label: "CoinGecko token page", value: "FIXT — price, market cap, volume, liquidity", sourceUrl: token.sourceUrls["coingecko"], capturedAt: fetchedAt },
    { label: "DEXScreener pair page", value: "FIXT pool — liquidity and volume", sourceUrl: token.sourceUrls["dexscreener"], capturedAt: fetchedAt },
    { label: "Solscan token account", value: "FIXT mint, supply, authorities, top holders", sourceUrl: token.sourceUrls["solscan"], capturedAt: fetchedAt },
  ];

  return { mode: "fixture", query, token, chart, onchain, volumeSeries, liquiditySeries, evidence, routeUnavailable: [], fetchedAt };
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
  return (await res.json()) as T;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isTokenData(value: unknown): value is TokenData {
  return (
    isRecord(value) &&
    typeof value.address === "string" &&
    typeof value.symbol === "string"
  );
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/**
 * Clean a raw-supply string into an integer string the engine can parse
 * with BigInt. The live route returns floats formatted as strings
 * ("13817947949049332.0"); a whole-token float is also accepted.
 */
function cleanRawSupply(value: unknown, wholeTokens: number | null, decimals: number | null): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^\d+$/.test(trimmed)) return trimmed;
    const asFloat = Number(trimmed);
    if (Number.isFinite(asFloat)) return String(Math.round(asFloat));
    return null;
  }
  if (wholeTokens != null && decimals != null) {
    const raw = wholeTokens * 10 ** decimals;
    if (Number.isFinite(raw)) return String(Math.round(raw));
  }
  return null;
}

interface MappedToken {
  token: TokenData;
  onchain: OnChainInfo;
  unavailable: string[];
}

/**
 * Map the live /api/token response into the engine's contract shape.
 * Accepts BOTH the contract shape (a bare TokenData object) and the
 * observed live shape ({ token, market, onChain, unavailable }).
 * The live shape's `totalReserveUsd` is the closest available figure
 * for liquidity; `totalVolumeUsd24h` is the 24h volume.
 */
export function mapLiveTokenResponse(body: unknown): MappedToken | null {
  if (isTokenData(body)) {
    return {
      token: body,
      onchain: { mintAuthority: null, freezeAuthority: null, supply: body.totalSupply, topHolders: [] },
      unavailable: ["On-chain authority and holder data were not returned by the token route, so those checks could not run."],
    };
  }
  if (!isRecord(body) || !isRecord(body.token)) return null;
  const t = body.token as Record<string, unknown>;
  const market = isRecord(body.market) ? (body.market as Record<string, unknown>) : {};
  const onChain = isRecord(body.onChain) ? (body.onChain as Record<string, unknown>) : {};

  const address = asString(t.address);
  const symbol = asString(t.symbol);
  if (!address || !symbol) return null;

  const decimals = asNumber(t.decimals);
  const totalSupply = cleanRawSupply(
    t.totalSupplyRaw ?? onChain.supply,
    asNumber(t.totalSupply),
    decimals,
  );

  const coingeckoUrl =
    (isRecord(market.source) ? asString((market.source as Record<string, unknown>).url) : null) ??
    (isRecord(t.source) ? asString((t.source as Record<string, unknown>).url) : null) ??
    "";
  const terminalUrl = isRecord(t.source) ? asString((t.source as Record<string, unknown>).url) ?? "" : "";
  const solscanUrl = isRecord(onChain.source) ? asString((onChain.source as Record<string, unknown>).url) ?? "" : "";

  const sourceUrls: Record<string, string> = {};
  if (coingeckoUrl) sourceUrls["coingecko"] = coingeckoUrl;
  if (terminalUrl) sourceUrls["geckoterminal"] = terminalUrl;
  if (solscanUrl) sourceUrls["solscan"] = solscanUrl;

  const token: TokenData = {
    address,
    name: asString(t.name) ?? symbol,
    symbol,
    decimals,
    priceUsd: asNumber(t.priceUsd) ?? asNumber(market.priceUsd),
    marketCapUsd: asNumber(t.marketCapUsd) ?? asNumber(market.marketCapUsd),
    fdvUsd: asNumber(t.fdvUsd),
    volume24hUsd: asNumber(market.totalVolumeUsd24h),
    liquidityUsd: asNumber(t.totalReserveUsd),
    priceChange24h: asNumber(market.priceChange24hPct),
    priceChange7d: asNumber(market.priceChange7dPct),
    priceChange30d: asNumber(market.priceChange30dPct),
    totalSupply,
    sourceUrls,
  };

  const topHoldersRaw = Array.isArray(onChain.topHolders) ? onChain.topHolders : [];
  const topHolders: HolderInfo[] = topHoldersRaw
    .filter(isRecord)
    .map((h) => {
      const rec = h as Record<string, unknown>;
      return {
        address: asString(rec.address) ?? "",
        amount: asString(rec.amount) ?? "",
        pct: asNumber(rec.pct ?? rec.sharePercent ?? rec.percent),
      };
    })
    .filter((h) => h.address.length > 0);

  const onchain: OnChainInfo = {
    mintAuthority: asString(onChain.mintAuthority),
    freezeAuthority: asString(onChain.freezeAuthority),
    supply: cleanRawSupply(onChain.supply, null, null) ?? totalSupply,
    topHolders,
  };

  const unavailable: string[] = [];
  if (Array.isArray(body.unavailable)) {
    for (const entry of body.unavailable) {
      if (typeof entry === "string" && entry.length > 0) unavailable.push(entry);
    }
  }
  if (topHolders.length === 0) {
    unavailable.push("No holder data was returned, so the holder-concentration check could not run.");
  }
  if (token.liquidityUsd == null) {
    unavailable.push("Liquidity was not reported, so the liquidity-depth and exit-impact checks could not run.");
  }

  return { token, onchain, unavailable };
}

/** Map the live /api/chart response ({ points: [{ timestamp, priceUsd }] }) — or the contract shape. */
export function mapLiveChartResponse(body: unknown): ChartPoint[] {
  if (!isRecord(body)) return [];
  if (Array.isArray(body.prices)) {
    return (body.prices as ChartPoint[]).filter(
      (p) => isRecord(p) && typeof (p as ChartPoint).t === "number" && typeof (p as ChartPoint).price === "number",
    );
  }
  if (Array.isArray(body.points)) {
    return body.points
      .filter(isRecord)
      .map((p) => {
        const rec = p as Record<string, unknown>;
        const t = asNumber(rec.timestamp ?? rec.t);
        const price = asNumber(rec.priceUsd ?? rec.price);
        return t != null && price != null ? { t, price } : null;
      })
      .filter((p): p is ChartPoint => p !== null)
      .sort((a, b) => a.t - b.t);
  }
  return [];
}

/** Map the live /api/evidence response ({ items: [{ label, displayValue, source: { url } }] }) — or the contract shape. */
export function mapLiveEvidenceResponse(body: unknown, fallbackCapturedAt: string): EvidenceEntry[] {
  if (!isRecord(body)) return [];
  if (Array.isArray(body.entries)) {
    return (body.entries as EvidenceEntry[]).filter(
      (e) => isRecord(e) && typeof (e as EvidenceEntry).label === "string",
    );
  }
  if (Array.isArray(body.items)) {
    const mapped: (EvidenceEntry | null)[] = body.items
      .filter(isRecord)
      .map((item): EvidenceEntry | null => {
        const rec = item as Record<string, unknown>;
        const label = asString(rec.label);
        const value = asString(rec.displayValue ?? rec.value);
        const sourceUrl = isRecord(rec.source) ? asString((rec.source as Record<string, unknown>).url) : null;
        if (!label || !value) return null;
        return { label, value, sourceUrl: sourceUrl ?? undefined, capturedAt: fallbackCapturedAt };
      });
    return mapped.filter((e): e is EvidenceEntry => e !== null);
  }
  return [];
}

/**
 * Fetch a full investigation. Live routes win; fixture fallback is
 * explicit and labelled — never silent.
 */
export async function fetchInvestigation(query: string): Promise<InvestigationData> {
  const fetchedAt = new Date().toISOString();
  try {
    const tokenBody = await fetchJson<unknown>(`/api/token?query=${encodeURIComponent(query)}`);
    const mapped = mapLiveTokenResponse(tokenBody);
    if (!mapped) throw new Error("Token route returned an unexpected shape");
    const { token, onchain, unavailable } = mapped;

    const [chartRes, evidenceRes] = await Promise.allSettled([
      fetchJson<unknown>(`/api/chart?address=${encodeURIComponent(token.address)}`),
      fetchJson<unknown>(`/api/evidence?address=${encodeURIComponent(token.address)}`),
    ]);

    const chart = chartRes.status === "fulfilled" ? mapLiveChartResponse(chartRes.value) : [];
    const evidence =
      evidenceRes.status === "fulfilled"
        ? mapLiveEvidenceResponse(evidenceRes.value, fetchedAt)
        : [];
    const finalEvidence =
      evidence.length > 0
        ? evidence
        : Object.entries(token.sourceUrls).map(([label, url]) => ({
            label: `${label} source`,
            value: `${token.symbol} — ${label}`,
            sourceUrl: url,
            capturedAt: fetchedAt,
          }));

    return {
      mode: "live",
      query,
      token,
      chart,
      onchain,
      volumeSeries: null,
      liquiditySeries: null,
      evidence: finalEvidence,
      routeUnavailable: unavailable,
      fetchedAt,
    };
  } catch {
    // Live routes not ready (or the query failed upstream) — demo fixture.
    // The UI must show the fixture banner; fixture memos are not saved.
    return buildFixtureInvestigation(query, fetchedAt);
  }
}
