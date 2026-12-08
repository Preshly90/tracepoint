import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  __setHistoryStorage,
  clearMemos,
  deleteMemo,
  listMemos,
  loadMemo,
  saveMemo,
} from "../src/lib/history";
import { buildMemo } from "../src/lib/memo";
import { baseOnchain, baseToken } from "./fixtures";

function freshStorage() {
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

describe("history (localStorage)", () => {
  beforeEach(() => {
    __setHistoryStorage(freshStorage());
  });

  function memoAt(time: string) {
    return buildMemo({
      token: baseToken(),
      chart: [],
      onchain: baseOnchain(),
      findings: [],
      unavailable: [],
      generatedAt: time,
    });
  }

  it("starts empty, saves, lists newest first, loads by id", () => {
    assert.deepEqual(listMemos(), []);
    saveMemo(memoAt("2026-12-08T05:00:00.000Z"));
    saveMemo(memoAt("2026-12-08T06:00:00.000Z"));
    const memos = listMemos();
    assert.equal(memos.length, 2);
    assert.equal(memos[0].generatedAt, "2026-12-08T06:00:00.000Z");
    assert.equal(loadMemo(memos[1].id)?.generatedAt, "2026-12-08T05:00:00.000Z");
  });

  it("upserts by id instead of duplicating", () => {
    const memo = memoAt("2026-12-08T05:00:00.000Z");
    saveMemo(memo);
    saveMemo(memo);
    assert.equal(listMemos().length, 1);
  });

  it("deletes by id and clears everything", () => {
    const a = memoAt("2026-12-08T05:00:00.000Z");
    saveMemo(a);
    saveMemo(memoAt("2026-12-08T06:00:00.000Z"));
    assert.equal(deleteMemo(a.id).length, 1);
    assert.equal(loadMemo(a.id), null);
    clearMemos();
    assert.deepEqual(listMemos(), []);
  });

  it("returns empty (never throws) on corrupt stored JSON", () => {
    const storage = freshStorage();
    storage.setItem("tracepoint:memos:v1", "{not json");
    __setHistoryStorage(storage);
    assert.deepEqual(listMemos(), []);
  });
});
