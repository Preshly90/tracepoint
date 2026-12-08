/**
 * Memo history — past memos stored in the browser's localStorage.
 * Client-side only; no server storage. Safe to import from server
 * components: every function no-ops (or returns empty) when localStorage
 * is unavailable, and falls back to an in-memory store so the logic
 * stays testable in Node.
 */
import type { Memo } from "./memo";

export const HISTORY_KEY = "tracepoint:memos:v1";
export const MAX_MEMOS = 50;

export type StoredMemo = Memo;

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
export function __setHistoryStorage(storage: StorageLike | null): void {
  fallback = storage ?? memoryStorage();
  emitMemosChanged();
}

/**
 * External-store bindings for React's useSyncExternalStore: the history
 * page subscribes instead of loading in an effect. The snapshot is
 * cached and invalidated on every mutation, so getSnapshot returns a
 * stable reference while nothing changed.
 */
let snapshotCache: StoredMemo[] | null = null;
const memoListeners = new Set<() => void>();

export function subscribeMemos(listener: () => void): () => void {
  memoListeners.add(listener);
  return () => {
    memoListeners.delete(listener);
  };
}

export function getMemosSnapshot(): StoredMemo[] {
  if (snapshotCache === null) snapshotCache = listMemos();
  return snapshotCache;
}

function emitMemosChanged(): void {
  snapshotCache = null;
  for (const listener of memoListeners) listener();
}

export function listMemos(): StoredMemo[] {
  try {
    const raw = getStorage().getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const memos = parsed.filter(
      (m): m is StoredMemo =>
        typeof m === "object" && m !== null && typeof (m as StoredMemo).id === "string",
    );
    return memos.sort((a, b) => (a.generatedAt < b.generatedAt ? 1 : -1));
  } catch {
    return [];
  }
}

export function saveMemo(memo: StoredMemo): StoredMemo[] {
  const memos = listMemos().filter((m) => m.id !== memo.id);
  memos.unshift(memo);
  const trimmed = memos.slice(0, MAX_MEMOS);
  try {
    getStorage().setItem(HISTORY_KEY, JSON.stringify(trimmed));
  } catch {
    // Quota or blocked storage — the memo is still returned; it just
    // will not persist. The UI says so rather than failing silently.
  }
  emitMemosChanged();
  return trimmed;
}

export function loadMemo(id: string): StoredMemo | null {
  return listMemos().find((m) => m.id === id) ?? null;
}

export function deleteMemo(id: string): StoredMemo[] {
  const memos = listMemos().filter((m) => m.id !== id);
  try {
    getStorage().setItem(HISTORY_KEY, JSON.stringify(memos));
  } catch {
    // ignore — see saveMemo
  }
  emitMemosChanged();
  return memos;
}

export function clearMemos(): void {
  try {
    getStorage().removeItem(HISTORY_KEY);
  } catch {
    // ignore
  }
  emitMemosChanged();
}
