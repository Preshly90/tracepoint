/**
 * Watchlist (Phase 4, spec §6) — localStorage only, client-side.
 *
 * Save tokens and revisit investigations. Each entry keeps a SAVED
 * SNAPSHOT — the figures as they were when the token was saved, with
 * the time they were captured — and that snapshot is NEVER presented
 * as current data. The panel shows the snapshot labelled with its
 * `capturedAt`, and live figures only when the caller supplies them
 * separately (see WatchlistPanel's `liveQuotes` prop); a snapshot
 * without live data is shown as a snapshot, not as a live quote.
 *
 * Safe to import from server components: every function no-ops (or
 * returns empty) when localStorage is unavailable, and falls back to
 * an in-memory store so the logic stays testable in Node.
 */
export const WATCHLIST_KEY = "tracepoint:watchlist:v1";
export const MAX_WATCHLIST = 50;

/** A saved snapshot of a token's figures at one moment in time. */
export interface WatchlistSnapshot {
  /** ISO timestamp the snapshot was captured. */
  capturedAt: string;
  priceUsd: number | null;
  marketCapUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  /** Combined share of the top 5 holders, percent. Null when unknown. */
  top5HoldersSharePct: number | null;
}

/** One watched token. */
export interface WatchlistEntry {
  address: string;
  name: string;
  symbol: string;
  /** ISO timestamp the token was added to the watchlist. */
  addedAt: string;
  /** Saved snapshot, or null when the token was saved without figures. */
  snapshot: WatchlistSnapshot | null;
  /** ISO timestamp of the last revisit, when the user opened it again. */
  lastVisitedAt: string | null;
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function memoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

let fallback = memoryStorage();

function getStorage(): StorageLike {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Storage blocked (private mode, etc.) — fall through to memory.
  }
  return fallback;
}

/** Test hook: swap the backing store (used by unit tests). */
export function __setWatchlistStorage(storage: StorageLike | null): void {
  fallback = storage ?? memoryStorage();
  emitWatchlistChanged();
}

let snapshotCache: WatchlistEntry[] | null = null;
const listeners = new Set<() => void>();

export function subscribeWatchlist(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getWatchlistSnapshot(): WatchlistEntry[] {
  if (snapshotCache === null) snapshotCache = listWatchlist();
  return snapshotCache;
}

function emitWatchlistChanged(): void {
  snapshotCache = null;
  for (const listener of listeners) listener();
}

function parseStored(raw: string | null): WatchlistEntry[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (e): e is WatchlistEntry =>
        e !== null &&
        typeof e === "object" &&
        typeof (e as { address?: unknown }).address === "string",
    );
  } catch {
    return [];
  }
}

function persist(entries: WatchlistEntry[]): void {
  try {
    getStorage().setItem(WATCHLIST_KEY, JSON.stringify(entries));
  } catch {
    // Storage full or blocked — the in-memory fallback keeps working
    // for this session; the user just loses persistence.
  }
  emitWatchlistChanged();
}

/** All watched tokens, newest first. */
export function listWatchlist(): WatchlistEntry[] {
  return parseStored(getStorage().getItem(WATCHLIST_KEY)).sort((a, b) =>
    a.addedAt < b.addedAt ? 1 : -1,
  );
}

/** True when the address is already watched. */
export function isWatched(address: string): boolean {
  return listWatchlist().some((e) => e.address === address);
}

/**
 * Add a token to the watchlist, optionally with a snapshot of its
 * current figures. Re-adding an existing token refreshes its snapshot
 * (when one is supplied) and keeps its original `addedAt`.
 */
export function addToWatchlist(
  token: { address: string; name: string; symbol: string },
  snapshot: WatchlistSnapshot | null = null,
  now: string = new Date().toISOString(),
): WatchlistEntry[] {
  const entries = listWatchlist();
  const existing = entries.find((e) => e.address === token.address);
  if (existing) {
    existing.name = token.name;
    existing.symbol = token.symbol;
    if (snapshot !== null) existing.snapshot = snapshot;
    persist(entries);
    return listWatchlist();
  }
  const entry: WatchlistEntry = {
    address: token.address,
    name: token.name,
    symbol: token.symbol,
    addedAt: now,
    snapshot,
    lastVisitedAt: null,
  };
  persist([entry, ...entries].slice(0, MAX_WATCHLIST));
  return listWatchlist();
}

/** Remove a token from the watchlist. */
export function removeFromWatchlist(address: string): WatchlistEntry[] {
  persist(listWatchlist().filter((e) => e.address !== address));
  return listWatchlist();
}

/**
 * Record a revisit: stamps `lastVisitedAt` so the panel can show when
 * the token was last looked at. Does not touch the snapshot — a revisit
 * is not new data until a fresh snapshot is saved.
 */
export function markVisited(
  address: string,
  now: string = new Date().toISOString(),
): WatchlistEntry[] {
  const entries = listWatchlist();
  const entry = entries.find((e) => e.address === address);
  if (entry) {
    entry.lastVisitedAt = now;
    persist(entries);
  }
  return listWatchlist();
}

/**
 * Save a fresh snapshot for a watched token, replacing the old one.
 * The new snapshot carries its own `capturedAt` — the panel always
 * shows which capture it is displaying.
 */
export function saveSnapshot(
  address: string,
  snapshot: WatchlistSnapshot,
): WatchlistEntry[] {
  const entries = listWatchlist();
  const entry = entries.find((e) => e.address === address);
  if (entry) {
    entry.snapshot = snapshot;
    persist(entries);
  }
  return listWatchlist();
}
