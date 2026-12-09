/**
 * DATA-SOURCE SEAM — the single place the workspace gets its data.
 *
 * `fetchInvestigation(query)` fetches the live Milestone 2 routes:
 *   GET /api/token?query=…   → TokenData
 *   GET /api/chart?address=… → { prices: ChartPoint[], volumes?, liquidity? }
 *   GET /api/evidence?address=… → { entries: EvidenceEntry[] }
 *
 * Demo data is EXPLICIT ONLY: fixture data is returned only when the
 * caller passes `{ demo: true }`. A failed real lookup never yields
 * fixture data — it returns/throws a typed error state
 * (`InvestigationErrorState`, mode "error") with kind, message, source
 * and retryability, so the workspace can render a failure panel with
 * retry. Silent demo-data substitution is forbidden.
 *
 * The data-layer agent owns src/lib/types.ts; the shapes used here match
 * the Milestone 3 contract exactly (see src/lib/signals/types.ts).
 */
import type {
  AuthorityState,
  ChartPoint,
  HolderInfo,
  OnChainInfo,
  PoolSnapshot,
  SeriesPoint,
  TokenData,
} from "./signals/types";
import {
  activeAuthority,
  makeUnavailableField,
  revokedAuthority,
  unknownAuthority,
  type UnavailableField,
} from "./types";

export type DataSourceMode = "live" | "fixture";

export interface EvidenceEntry {
  label: string;
  value: string;
  sourceUrl?: string;
  capturedAt: string;
}

/** Kinds of failed real lookup (mirrors the API error kinds). */
export type InvestigationErrorKind =
  | "not-found"
  | "unavailable"
  | "bad-request"
  | "rate-limited"
  | "invalid-address";

/**
 * Typed error state for a failed real lookup. `mode: "error"` is the
 * discriminant against `InvestigationData` (`mode: "live" | "fixture"`).
 * The workspace renders this as a failure panel with retry when
 * `retryable` is true. Fixture data is NEVER substituted for this.
 */
export interface InvestigationErrorState {
  mode: "error";
  query: string;
  kind: InvestigationErrorKind;
  message: string;
  /** Which upstream failed, e.g. "token-route" | "coingecko" | "solana-rpc". */
  source: string;
  /** HTTP status the client should see. */
  status: number;
  /** Whether retrying later could plausibly succeed. */
  retryable: boolean;
  fetchedAt: string;
}

/** Result of `fetchInvestigationResult`: live data, fixture data (explicit demo only), or a typed error. */
export type InvestigationResult = InvestigationData | InvestigationErrorState;

/**
 * Thrown by `fetchInvestigation` when a real lookup fails. Carries the
 * same fields as `InvestigationErrorState` (via `toErrorState()`), so
 * callers that catch can render the failure panel from the error.
 */
export class InvestigationError extends Error {
  kind: InvestigationErrorKind;
  status: number;
  source: string;
  retryable: boolean;
  fetchedAt: string;
  query: string;

  constructor(state: Omit<InvestigationErrorState, "mode">) {
    super(state.message);
    this.name = "InvestigationError";
    this.kind = state.kind;
    this.status = state.status;
    this.source = state.source;
    this.retryable = state.retryable;
    this.fetchedAt = state.fetchedAt;
    this.query = state.query;
  }

  toErrorState(): InvestigationErrorState {
    return {
      mode: "error",
      query: this.query,
      kind: this.kind,
      message: this.message,
      source: this.source,
      status: this.status,
      retryable: this.retryable,
      fetchedAt: this.fetchedAt,
    };
  }
}

/** Options for `fetchInvestigation` / `fetchInvestigationResult`. */
export interface FetchInvestigationOptions {
  /**
   * Explicit demo mode ONLY. When true, fixture data is returned.
   * Default false: a failed real lookup returns/throws an error
   * state, never fixture data.
   */
  demo?: boolean;
}

export interface InvestigationData {
  mode: DataSourceMode;
  query: string;
  token: TokenData;
  chart: ChartPoint[];
  onchain: OnChainInfo;
  volumeSeries: SeriesPoint[] | null;
  liquiditySeries: SeriesPoint[] | null;
  /**
   * Per-pool snapshots (current reserves + per-pool volume history),
   * from the chart route's `poolHistory` block. Null when the route
   * did not return pool history — the pool-aware checks then cannot
   * run and the aggregate views stay as fallback. A structured
   * unavailable field records why.
   */
  pools: PoolSnapshot[] | null;
  /** ISO time the pool snapshots were fetched (quote timestamp). */
  poolsFetchedAt: string | null;
  evidence: EvidenceEntry[];
  /** Reasons the data layer itself reported (e.g. a source that failed). */
  routeUnavailable: string[];
  /** Structured unavailable fields (field, source, reason, retrievedAt, retryable). */
  unavailableFields: UnavailableField[];
  fetchedAt: string;
}

const DAY = 86_400_000;

/**
 * No liquidity history exists for any token: CoinGecko's documented
 * Onchain API reports current per-pool reserves but no historical
 * liquidity series. Used when the chart route gives no reason of its
 * own (the route's own reason wins when present).
 */
const LIQUIDITY_HISTORY_REASON =
  "CoinGecko's documented Onchain API reports current per-pool reserves but no historical liquidity series, so no liquidity history is available for this token.";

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
    mintAuthorityState: activeAuthority("MintAuthDemo11111111111111111111111111111111"),
    freezeAuthorityState: activeAuthority("FreezeAuthDemo111111111111111111111111111111"),
    supply: "1000000000000000",
    topHolders: [
      { address: "HolderOneDemo111111111111111111111111111111", amount: "340000000000000", pct: 34, tokenAccounts: ["HolderOneDemo111111111111111111111111111111"], attribution: "owner" },
      { address: "HolderTwoDemo111111111111111111111111111111", amount: "180000000000000", pct: 18, tokenAccounts: ["HolderTwoDemo111111111111111111111111111111"], attribution: "owner" },
      { address: "HolderThreeDemo11111111111111111111111111111", amount: "90000000000000", pct: 9, tokenAccounts: ["HolderThreeDemo11111111111111111111111111111"], attribution: "owner" },
      { address: "HolderFourDemo111111111111111111111111111111", amount: "50000000000000", pct: 5, tokenAccounts: ["HolderFourDemo111111111111111111111111111111"], attribution: "owner" },
      { address: "HolderFiveDemo11111111111111111111111111111", amount: "30000000000000", pct: 3, tokenAccounts: ["HolderFiveDemo11111111111111111111111111111"], attribution: "owner" },
    ],
  };

  const evidence: EvidenceEntry[] = [
    { label: "CoinGecko token page", value: "FIXT — price, market cap, volume, liquidity", sourceUrl: token.sourceUrls["coingecko"], capturedAt: fetchedAt },
    { label: "DEXScreener pair page", value: "FIXT pool — liquidity and volume", sourceUrl: token.sourceUrls["dexscreener"], capturedAt: fetchedAt },
    { label: "Solscan token account", value: "FIXT mint, supply, authorities, top holders", sourceUrl: token.sourceUrls["solscan"], capturedAt: fetchedAt },
  ];

  return { mode: "fixture", query, token, chart, onchain, volumeSeries, liquiditySeries, pools: null, poolsFetchedAt: null, evidence, routeUnavailable: [], unavailableFields: [], fetchedAt };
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
 * Parse a decimal string exactly into digits × 10^scale (BigInt).
 * Handles plain integers, decimal floats and scientific notation.
 * Returns null for anything unparseable.
 */
function parseDecimalExact(value: string): { digits: bigint; scale: number } | null {
  const trimmed = value.trim();
  const match = /^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(trimmed);
  if (!match) return null;
  const intPart = match[1];
  const fracPart = match[2] ?? "";
  const exponent = match[3] === undefined ? 0 : Number(match[3]);
  if (!Number.isSafeInteger(exponent) || exponent < -100 || exponent > 100) {
    return null;
  }
  try {
    return {
      digits: BigInt(intPart + fracPart),
      scale: exponent - fracPart.length,
    };
  } catch {
    return null;
  }
}

/** Round digits × 10^scale to an integer string (half-up). Exact, BigInt-only. */
function roundDecimalToInteger(parsed: { digits: bigint; scale: number }): string {
  if (parsed.scale >= 0) {
    return (parsed.digits * BigInt(10) ** BigInt(parsed.scale)).toString();
  }
  const divisor = BigInt(10) ** BigInt(-parsed.scale);
  const quotient = parsed.digits / divisor;
  const remainder = parsed.digits % divisor;
  const roundUp = remainder * BigInt(2) >= divisor;
  return (roundUp ? quotient + BigInt(1) : quotient).toString();
}

/**
 * Convert a decimal string to an integer raw-supply string EXACTLY,
 * using BigInt — no float round-trip, so values above 2^53 keep every
 * digit. Handles plain integers ("1000000000000"), decimal floats
 * ("13817947949049332.0", "123.5" — rounded half-up), and scientific
 * notation ("1.5e6"). Returns null for anything unparseable.
 */
export function decimalStringToRawSupply(value: string): string | null {
  const parsed = parseDecimalExact(value);
  if (parsed === null) return null;
  try {
    return roundDecimalToInteger(parsed);
  } catch {
    return null;
  }
}

/**
 * Multiply a decimal string by 10^power exactly (half-up rounding
 * when the result is not an integer). Used for whole-token counts:
 * raw supply = whole tokens × 10^decimals, with no float loss.
 */
export function scaleDecimalString(value: string, power: number): string | null {
  const parsed = parseDecimalExact(value);
  if (parsed === null) return null;
  try {
    return roundDecimalToInteger({
      digits: parsed.digits,
      scale: parsed.scale + power,
    });
  } catch {
    return null;
  }
}

/**
 * Clean a raw-supply string into an integer string the engine can parse
 * with BigInt. The live route returns floats formatted as strings
 * ("13817947949049332.0"); conversion is exact (BigInt), never via
 * `Number`, so large supplies lose no precision. A whole-token float
 * is also accepted and converted exactly via its decimal string.
 */
function cleanRawSupply(value: unknown, wholeTokens: number | null, decimals: number | null): string | null {
  if (typeof value === "string") {
    return decimalStringToRawSupply(value);
  }
  if (wholeTokens != null && decimals != null && Number.isFinite(wholeTokens)) {
    // Exact: whole-token decimal string × 10^decimals, in BigInt.
    return scaleDecimalString(String(wholeTokens), decimals);
  }
  return null;
}

interface MappedToken {
  token: TokenData;
  onchain: OnChainInfo;
  /** Human-readable reasons (derived from `unavailableFields`). */
  unavailable: string[];
  /** Structured unavailable fields, preserved end to end. */
  unavailableFields: UnavailableField[];
}

/**
 * Parse an authority state from a live-route `onChain` payload.
 * The route returns explicit states; legacy payloads (string address
 * or null) fall back safely: a string is verified active, but a null
 * is UNKNOWN — never revoked — because the legacy shape cannot tell a
 * verified null from a failed fetch.
 */
function mapAuthorityState(
  raw: unknown,
  legacyAddress: string | null,
  label: string,
): AuthorityState {
  if (isRecord(raw) && typeof raw.status === "string") {
    if (raw.status === "active" && typeof raw.address === "string") {
      return activeAuthority(raw.address);
    }
    if (raw.status === "revoked") return revokedAuthority();
    if (raw.status === "unknown") {
      return unknownAuthority(
        typeof raw.reason === "string" && raw.reason.length > 0
          ? raw.reason
          : `${label} authority state was not reported by the token route.`,
      );
    }
  }
  if (typeof legacyAddress === "string") {
    return activeAuthority(legacyAddress);
  }
  return unknownAuthority(
    `${label} authority state was not reported by the token route, so revocation could not be verified.`,
  );
}

function isUnavailableField(value: unknown): value is UnavailableField {
  return (
    isRecord(value) &&
    typeof value.field === "string" &&
    typeof value.reason === "string"
  );
}

/**
 * Normalise a route `unavailable` entry into a structured
 * UnavailableField, preserving field/source/reason/retrievedAt/
 * retryable. Legacy bare-string entries are kept as reasons with
 * the route as source. Nothing is discarded.
 */
function normaliseUnavailableField(
  entry: unknown,
  retrievedAt: string,
): UnavailableField | null {
  if (typeof entry === "string" && entry.length > 0) {
    return makeUnavailableField("unknown", "token-route", entry, true, retrievedAt);
  }
  if (isUnavailableField(entry)) {
    return {
      field: entry.field,
      source: typeof entry.source === "string" ? entry.source : "token-route",
      reason: entry.reason,
      retrievedAt:
        typeof entry.retrievedAt === "string" ? entry.retrievedAt : retrievedAt,
      retryable: typeof entry.retryable === "boolean" ? entry.retryable : true,
    };
  }
  return null;
}

/**
 * Map the live /api/token response into the engine's contract shape.
 * Accepts BOTH the contract shape (a bare TokenData object) and the
 * observed live shape ({ token, market, onChain, unavailable }).
 * The live shape's `totalReserveUsd` is the closest available figure
 * for liquidity; `totalVolumeUsd24h` is the 24h volume.
 */
export function mapLiveTokenResponse(body: unknown): MappedToken | null {
  const retrievedAt = new Date().toISOString();
  if (isTokenData(body)) {
    const unknownMint = unknownAuthority(
      "Authority state was not reported by the token route, so revocation could not be verified.",
    );
    const unknownFreeze = unknownAuthority(
      "Authority state was not reported by the token route, so revocation could not be verified.",
    );
    const unavailableFields = [
      makeUnavailableField(
        "onChain",
        "token-route",
        "On-chain authority and holder data were not returned by the token route, so those checks could not run.",
        true,
        retrievedAt,
      ),
    ];
    return {
      token: body,
      onchain: {
        mintAuthority: null,
        freezeAuthority: null,
        mintAuthorityState: unknownMint,
        freezeAuthorityState: unknownFreeze,
        supply: body.totalSupply,
        topHolders: [],
      },
      unavailable: unavailableFields.map((f) => f.reason),
      unavailableFields,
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
      const attributionRaw = rec.attribution;
      const attribution: HolderInfo["attribution"] =
        attributionRaw === "owner"
          ? "owner"
          : attributionRaw === "unattributed"
            ? "unattributed"
            : undefined;
      const tokenAccounts = Array.isArray(rec.tokenAccounts)
        ? rec.tokenAccounts.filter((a): a is string => typeof a === "string")
        : undefined;
      return {
        address: asString(rec.address) ?? "",
        amount: asString(rec.amount) ?? "",
        pct: asNumber(rec.pct ?? rec.sharePercent ?? rec.percent),
        ...(tokenAccounts !== undefined ? { tokenAccounts } : {}),
        ...(attribution !== undefined ? { attribution } : {}),
      };
    })
    .filter((h) => h.address.length > 0);

  // Raw largest token accounts, unaggregated (owner view vs account
  // view for concentration). The owner is preserved where the route
  // resolved it — it is what lets the concentration layer label a
  // pool vault (an account owned by a known AMM program).
  const topTokenAccountsRaw = Array.isArray(onChain.topTokenAccounts)
    ? onChain.topTokenAccounts
    : [];
  const topTokenAccounts: HolderInfo[] = topTokenAccountsRaw
    .filter(isRecord)
    .map((a) => {
      const rec = a as Record<string, unknown>;
      return {
        address: asString(rec.address) ?? "",
        amount: asString(rec.amount) ?? "",
        pct: asNumber(rec.sharePercent ?? rec.pct),
        // Null when the route could not resolve the owner.
        owner: asString(rec.owner),
      };
    })
    .filter((h) => h.address.length > 0);

  const mintLegacy = asString(onChain.mintAuthority);
  const freezeLegacy = asString(onChain.freezeAuthority);
  const onchain: OnChainInfo = {
    mintAuthority: mintLegacy,
    freezeAuthority: freezeLegacy,
    mintAuthorityState: mapAuthorityState(onChain.mintAuthorityState, mintLegacy, "Mint"),
    freezeAuthorityState: mapAuthorityState(onChain.freezeAuthorityState, freezeLegacy, "Freeze"),
    supply: cleanRawSupply(onChain.supply, null, null) ?? totalSupply,
    topHolders,
    ...(topTokenAccounts.length > 0 ? { topTokenAccounts } : {}),
  };

  // Structured unavailable fields, preserved from the route — never flattened.
  const unavailableFields: UnavailableField[] = [];
  if (Array.isArray(body.unavailable)) {
    for (const entry of body.unavailable) {
      const field = normaliseUnavailableField(entry, retrievedAt);
      if (field) unavailableFields.push(field);
    }
  }
  if (topHolders.length === 0) {
    unavailableFields.push(
      makeUnavailableField(
        "topHolders",
        "solana-rpc",
        "No holder data was returned, so the holder-concentration check could not run.",
        true,
        retrievedAt,
      ),
    );
  }
  if (token.liquidityUsd == null) {
    unavailableFields.push(
      makeUnavailableField(
        "liquidity",
        "coingecko",
        "Liquidity was not reported, so the liquidity-depth and exit-impact checks could not run.",
        true,
        retrievedAt,
      ),
    );
  }
  if (!Array.isArray(onChain.topTokenAccounts)) {
    unavailableFields.push(
      makeUnavailableField(
        "topTokenAccounts",
        "solana-rpc",
        "Raw token-account data was not returned, so the account-level concentration view could not be computed.",
        true,
        retrievedAt,
      ),
    );
  }

  return {
    token,
    onchain,
    unavailable: unavailableFields.map((f) => f.reason),
    unavailableFields,
  };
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

/** Parse a [{ t, value }] series, dropping malformed points, oldest first. */
function asSeriesPointArray(value: unknown): SeriesPoint[] {
  if (!Array.isArray(value)) return [];
  const points: SeriesPoint[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const t = asNumber(entry.t);
    const v = asNumber(entry.value);
    if (t == null || v == null || !Number.isFinite(t) || !Number.isFinite(v) || v < 0) continue;
    points.push({ t, value: v });
  }
  points.sort((a, b) => a.t - b.t);
  return points;
}

/**
 * Mapped `poolHistory` block from the chart route
 * (GET /api/chart?include=pools), built on `getTokenPoolHistory` in
 * the CoinGecko layer: top pools with current reserve snapshots plus
 * real per-pool daily volume history. Liquidity history is never
 * present — the API exposes only current reserves — so the reason is
 * carried through instead of a fabricated series.
 */
export interface MappedPoolHistory {
  pools: PoolSnapshot[];
  /** Token-level daily volume: per-pool volumes summed on common timestamps. */
  volumeSeries: SeriesPoint[];
  poolsFetchedAt: string;
  /** Why no liquidity history exists (null only if the route gave no reason). */
  liquidityReason: string | null;
}

export function mapLivePoolHistory(body: unknown): MappedPoolHistory | null {
  if (!isRecord(body) || !isRecord(body.poolHistory)) return null;
  const ph = body.poolHistory as Record<string, unknown>;
  const poolsRaw = Array.isArray(ph.pools) ? ph.pools : [];
  const volumeBlock = isRecord(ph.volume) ? (ph.volume as Record<string, unknown>) : {};
  const perPoolRaw = Array.isArray(volumeBlock.perPool) ? volumeBlock.perPool : [];
  const volumeByPool = new Map<string, SeriesPoint[]>();
  for (const entry of perPoolRaw) {
    if (!isRecord(entry)) continue;
    const addr = asString(entry.poolAddress);
    if (!addr) continue;
    volumeByPool.set(addr, asSeriesPointArray(entry.points));
  }
  const pools: PoolSnapshot[] = [];
  for (const row of poolsRaw) {
    if (!isRecord(row)) continue;
    const address = asString(row.address);
    if (!address) continue;
    const name = asString(row.name);
    const sourceUrl = asString(row.sourceUrl);
    const volumeSeries = volumeByPool.get(address);
    pools.push({
      poolAddress: address,
      dexId: asString(row.dexId),
      ...(name !== null ? { name } : {}),
      reserveUsd: asNumber(row.reserveUsd),
      feePct: asNumber(row.feePct),
      volume24hUsd: asNumber(row.volume24hUsd),
      ...(volumeSeries !== undefined ? { volumeSeries } : {}),
      ...(sourceUrl !== null ? { sourceUrl } : {}),
    });
  }
  const aggregated = asSeriesPointArray(volumeBlock.aggregated);
  const liquidityBlock = isRecord(ph.liquidity) ? (ph.liquidity as Record<string, unknown>) : {};
  const liquidityReason = asString(liquidityBlock.reason);
  const poolsFetchedAt =
    asString(ph.poolsFetchedAt) ?? asString(ph.fetchedAt) ?? new Date().toISOString();
  return { pools, volumeSeries: aggregated, poolsFetchedAt, liquidityReason };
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
 * Classify a failed token-route fetch into a typed error state.
 * The route answers with HTTP statuses; network failures have none.
 */
function tokenFetchErrorToState(
  query: string,
  err: unknown,
  fetchedAt: string,
): InvestigationErrorState {
  const message = err instanceof Error ? err.message : "Token lookup failed.";
  const statusMatch = /HTTP (\d+)/.exec(message);
  const status = statusMatch ? Number(statusMatch[1]) : 502;
  if (status === 404) {
    return {
      mode: "error",
      query,
      kind: "not-found",
      message: "No token found on Solana for this address or ticker.",
      source: "token-route",
      status: 404,
      retryable: false,
      fetchedAt,
    };
  }
  if (status === 400) {
    return {
      mode: "error",
      query,
      kind: "bad-request",
      message,
      source: "token-route",
      status: 400,
      retryable: false,
      fetchedAt,
    };
  }
  if (status === 429) {
    return {
      mode: "error",
      query,
      kind: "rate-limited",
      message: "The token lookup was rate-limited. Retry shortly.",
      source: "token-route",
      status: 429,
      retryable: true,
      fetchedAt,
    };
  }
  return {
    mode: "error",
    query,
    kind: "unavailable",
    message,
    source: "token-route",
    status: status >= 400 && status < 600 ? status : 502,
    retryable: true,
    fetchedAt,
  };
}

/**
 * Fetch a full investigation from the live routes. Returns a typed
 * error state (`mode: "error"`) when the real lookup fails — never
 * fixture data. Fixture data is returned only with `{ demo: true }`.
 */
export async function fetchInvestigationResult(
  query: string,
  options: FetchInvestigationOptions = {},
): Promise<InvestigationResult> {
  const fetchedAt = new Date().toISOString();
  if (options.demo === true) {
    return buildFixtureInvestigation(query, fetchedAt);
  }

  let tokenBody: unknown;
  try {
    tokenBody = await fetchJson<unknown>(
      `/api/token?query=${encodeURIComponent(query)}`,
    );
  } catch (err) {
    return tokenFetchErrorToState(query, err, fetchedAt);
  }
  const mapped = mapLiveTokenResponse(tokenBody);
  if (!mapped) {
    return {
      mode: "error",
      query,
      kind: "unavailable",
      message: "Token route returned an unexpected shape.",
      source: "token-route",
      status: 502,
      retryable: false,
      fetchedAt,
    };
  }
  const { token, onchain, unavailableFields } = mapped;

  const [chartRes, evidenceRes] = await Promise.allSettled([
    fetchJson<unknown>(`/api/chart?address=${encodeURIComponent(token.address)}&include=pools`),
    fetchJson<unknown>(`/api/evidence?address=${encodeURIComponent(token.address)}`),
  ]);

  const allUnavailableFields = [...unavailableFields];
  const chart = chartRes.status === "fulfilled" ? mapLiveChartResponse(chartRes.value) : [];
  if (chartRes.status === "rejected") {
    allUnavailableFields.push(
      makeUnavailableField(
        "chart",
        "chart-route",
        `Price history could not be loaded: ${chartRes.reason instanceof Error ? chartRes.reason.message : "chart route failed"}`,
        true,
        fetchedAt,
      ),
    );
  }
  // Pool history rides on the chart response (?include=pools): the
  // aggregated per-pool volume becomes the daily volume series, the
  // pool snapshots feed the pool-aware detectors, and the liquidity
  // series stays null — no liquidity history exists (see the
  // structured reason recorded below), so it is never fabricated.
  let volumeSeries: SeriesPoint[] | null = null;
  const liquiditySeries: SeriesPoint[] | null = null; // No liquidity history exists (see below); never fabricated.
  let pools: PoolSnapshot[] | null = null;
  let poolsFetchedAt: string | null = null;
  if (chartRes.status === "fulfilled") {
    const poolHistory = mapLivePoolHistory(chartRes.value);
    if (poolHistory !== null) {
      poolsFetchedAt = poolHistory.poolsFetchedAt;
      if (poolHistory.pools.length > 0) {
        pools = poolHistory.pools;
      } else {
        allUnavailableFields.push(
          makeUnavailableField(
            "poolHistory",
            "chart-route",
            "The chart route returned no pools for this token, so the pool-aware exit estimate and migration analysis could not run.",
            true,
            fetchedAt,
          ),
        );
      }
      if (poolHistory.volumeSeries.length > 0) {
        volumeSeries = poolHistory.volumeSeries;
      } else {
        allUnavailableFields.push(
          makeUnavailableField(
            "volumeSeries",
            "chart-route",
            "The chart route returned pool history but no aggregated volume series, so the volume checks could not run on a daily series.",
            true,
            fetchedAt,
          ),
        );
      }
      allUnavailableFields.push(
        makeUnavailableField(
          "liquiditySeries",
          "coingecko",
          poolHistory.liquidityReason ?? LIQUIDITY_HISTORY_REASON,
          false,
          fetchedAt,
        ),
      );
    } else {
      allUnavailableFields.push(
        makeUnavailableField(
          "poolHistory",
          "chart-route",
          "The chart route did not return per-pool history, so the pool-aware exit estimate and migration analysis could not run.",
          true,
          fetchedAt,
        ),
        makeUnavailableField(
          "volumeSeries",
          "chart-route",
          "No daily volume series was returned, so the volume checks could not run on a daily series.",
          true,
          fetchedAt,
        ),
        makeUnavailableField(
          "liquiditySeries",
          "coingecko",
          LIQUIDITY_HISTORY_REASON,
          false,
          fetchedAt,
        ),
      );
    }
  } else {
    allUnavailableFields.push(
      makeUnavailableField(
        "volumeSeries",
        "chart-route",
        "Price history could not be loaded, so no daily volume series was available.",
        true,
        fetchedAt,
      ),
      makeUnavailableField(
        "liquiditySeries",
        "chart-route",
        "Price history could not be loaded, so no liquidity history was available.",
        true,
        fetchedAt,
      ),
    );
  }
  const evidence =
    evidenceRes.status === "fulfilled"
      ? mapLiveEvidenceResponse(evidenceRes.value, fetchedAt)
      : [];
  if (evidenceRes.status === "rejected") {
    allUnavailableFields.push(
      makeUnavailableField(
        "evidence",
        "evidence-route",
        `Evidence items could not be loaded: ${evidenceRes.reason instanceof Error ? evidenceRes.reason.message : "evidence route failed"}`,
        true,
        fetchedAt,
      ),
    );
  }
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
    volumeSeries,
    liquiditySeries,
    pools,
    poolsFetchedAt,
    evidence: finalEvidence,
    routeUnavailable: allUnavailableFields.map((f) => f.reason),
    unavailableFields: allUnavailableFields,
    fetchedAt,
  };
}

/**
 * Fetch a full investigation. Live routes win; a failed real lookup
 * THROWS an `InvestigationError` (typed: kind, message, source,
 * status, retryable) — it never silently substitutes fixture data.
 * Pass `{ demo: true }` to explicitly request the fictional FIXT
 * fixture (demo mode only; the UI shows the fixture banner and
 * fixture memos are never saved).
 */
export async function fetchInvestigation(
  query: string,
  options: FetchInvestigationOptions = {},
): Promise<InvestigationData> {
  const result = await fetchInvestigationResult(query, options);
  if (result.mode === "error") {
    throw new InvestigationError(result);
  }
  return result;
}
