/**
 * Tests for the watchlist (Phase 4, spec §6): localStorage-backed
 * saving, and the snapshot-vs-live distinction — a saved snapshot is
 * always labelled with its capture time and never presented as current
 * data. All fixtures are invented test data.
 */
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  __setWatchlistStorage,
  addToWatchlist,
  isWatched,
  listWatchlist,
  markVisited,
  removeFromWatchlist,
  saveSnapshot,
  type WatchlistSnapshot,
} from "../src/lib/watchlist";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

const SNAPSHOT: WatchlistSnapshot = {
  capturedAt: "2026-12-09T07:00:00.000Z",
  priceUsd: 0.42,
  marketCapUsd: 420_000,
  liquidityUsd: 6_300,
  volume24hUsd: 890_000,
  top5HoldersSharePct: 34,
};

const TOKEN = {
  address: "TokA111111111111111111111111111111111111111",
  name: "Token A",
  symbol: "TOKA",
};

describe("watchlist", () => {
  beforeEach(() => {
    __setWatchlistStorage(memoryStorage());
  });

  it("starts empty and adds a token with its snapshot", () => {
    assert.deepEqual(listWatchlist(), []);
    const entries = addToWatchlist(TOKEN, SNAPSHOT, "2026-12-09T07:00:00.000Z");
    assert.equal(entries.length, 1);
    assert.equal(entries[0].address, TOKEN.address);
    assert.equal(entries[0].addedAt, "2026-12-09T07:00:00.000Z");
    assert.deepEqual(entries[0].snapshot, SNAPSHOT);
    assert.equal(entries[0].lastVisitedAt, null);
    assert.equal(isWatched(TOKEN.address), true);
  });

  it("can save a token without a snapshot", () => {
    const entries = addToWatchlist(TOKEN, null, "2026-12-09T07:00:00.000Z");
    assert.equal(entries[0].snapshot, null);
  });

  it("re-adding refreshes the snapshot but keeps the original addedAt", () => {
    addToWatchlist(TOKEN, SNAPSHOT, "2026-12-09T07:00:00.000Z");
    const fresh: WatchlistSnapshot = {
      ...SNAPSHOT,
      capturedAt: "2026-12-09T08:00:00.000Z",
      priceUsd: 0.5,
    };
    const entries = addToWatchlist(TOKEN, fresh, "2026-12-09T08:00:00.000Z");
    assert.equal(entries.length, 1);
    assert.equal(entries[0].addedAt, "2026-12-09T07:00:00.000Z");
    assert.deepEqual(entries[0].snapshot, fresh);
  });

  it("removes a token", () => {
    addToWatchlist(TOKEN, SNAPSHOT);
    assert.equal(removeFromWatchlist(TOKEN.address).length, 0);
    assert.equal(isWatched(TOKEN.address), false);
  });

  it("lists newest first", () => {
    const b = { ...TOKEN, address: "TokB222222222222222222222222222222222222222", symbol: "TOKB", name: "Token B" };
    addToWatchlist(TOKEN, null, "2026-12-09T07:00:00.000Z");
    addToWatchlist(b, null, "2026-12-09T08:00:00.000Z");
    const listed = listWatchlist();
    assert.equal(listed[0].address, b.address);
    assert.equal(listed[1].address, TOKEN.address);
  });

  it("markVisited stamps the revisit without touching the snapshot", () => {
    addToWatchlist(TOKEN, SNAPSHOT, "2026-12-09T07:00:00.000Z");
    const entries = markVisited(TOKEN.address, "2026-12-09T09:00:00.000Z");
    assert.equal(entries[0].lastVisitedAt, "2026-12-09T09:00:00.000Z");
    // The snapshot is untouched: a revisit is not new data.
    assert.deepEqual(entries[0].snapshot, SNAPSHOT);
  });

  it("saveSnapshot replaces the snapshot and keeps its own capturedAt", () => {
    addToWatchlist(TOKEN, SNAPSHOT, "2026-12-09T07:00:00.000Z");
    const fresh: WatchlistSnapshot = {
      capturedAt: "2026-12-09T10:00:00.000Z",
      priceUsd: 0.38,
      marketCapUsd: 380_000,
      liquidityUsd: 5_900,
      volume24hUsd: 120_000,
      top5HoldersSharePct: 31,
    };
    const entries = saveSnapshot(TOKEN.address, fresh);
    assert.deepEqual(entries[0].snapshot, fresh);
    assert.equal(entries[0].snapshot?.capturedAt, "2026-12-09T10:00:00.000Z");
    // The old snapshot's figures are gone — the panel can never show a
    // stale capture labelled as the fresh one.
    assert.notEqual(entries[0].snapshot?.priceUsd, SNAPSHOT.priceUsd);
  });

  it("snapshot vs live: the stored snapshot is distinct from live data by construction", () => {
    // The store holds ONLY the snapshot (with capturedAt). Live figures
    // are never written into it — the panel receives them separately
    // via the liveQuotes prop, so the two can never be confused.
    addToWatchlist(TOKEN, SNAPSHOT, "2026-12-09T07:00:00.000Z");
    const stored = listWatchlist()[0];
    assert.equal(stored.snapshot?.capturedAt, "2026-12-09T07:00:00.000Z");
    assert.equal(stored.snapshot?.priceUsd, 0.42);
    const livePrice = 0.51; // a later live quote — not in the store
    assert.notEqual(stored.snapshot?.priceUsd, livePrice);
  });

  it("ignores corrupt stored data instead of throwing", () => {
    const storage = memoryStorage();
    __setWatchlistStorage(storage);
    storage.setItem("tracepoint:watchlist:v1", "{not json");
    assert.deepEqual(listWatchlist(), []);
  });
});
