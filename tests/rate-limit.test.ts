import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  apiRateLimiter,
  BoundedCache,
  clientKey,
  coalesce,
  RateLimiter,
  tooManyRequestsBody,
} from "../src/lib/rate-limit";

describe("RateLimiter", () => {
  it("allows requests up to the limit, then blocks with retry-after", () => {
    const limiter = new RateLimiter({ limit: 3, windowMs: 60_000 });
    assert.equal(limiter.check("ip-1", 1000).allowed, true);
    assert.equal(limiter.check("ip-1", 1000).allowed, true);
    const third = limiter.check("ip-1", 1000);
    assert.equal(third.allowed, true);
    assert.equal(third.remaining, 0);
    const blocked = limiter.check("ip-1", 1000);
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.remaining, 0);
    assert.ok((blocked.retryAfterSeconds ?? 0) > 0);
    assert.equal(blocked.resetAt, 61_000);
  });

  it("resets when the window passes", () => {
    const limiter = new RateLimiter({ limit: 1, windowMs: 1000 });
    assert.equal(limiter.check("ip-1", 0).allowed, true);
    assert.equal(limiter.check("ip-1", 500).allowed, false);
    assert.equal(limiter.check("ip-1", 1000).allowed, true);
  });

  it("limits per key independently", () => {
    const limiter = new RateLimiter({ limit: 1, windowMs: 60_000 });
    assert.equal(limiter.check("ip-1", 0).allowed, true);
    assert.equal(limiter.check("ip-2", 0).allowed, true);
    assert.equal(limiter.check("ip-1", 0).allowed, false);
    assert.equal(limiter.check("ip-2", 0).allowed, false);
  });

  it("bounds the number of tracked keys", () => {
    const limiter = new RateLimiter({ limit: 5, windowMs: 60_000, maxKeys: 3 });
    limiter.check("a", 0);
    limiter.check("b", 0);
    limiter.check("c", 0);
    limiter.check("d", 0);
    assert.ok(limiter.size <= 3);
  });

  it("shared apiRateLimiter allows a burst of 30 per minute", () => {
    const key = `test-burst-${Date.now()}`;
    for (let i = 0; i < 30; i++) {
      assert.equal(apiRateLimiter.check(key).allowed, true);
    }
    assert.equal(apiRateLimiter.check(key).allowed, false);
  });

  it("tooManyRequestsBody is a 429 rate-limited ApiErrorBody", () => {
    const body = tooManyRequestsBody(42);
    assert.equal(body.kind, "rate-limited");
    assert.equal(body.status, 429);
    assert.equal(body.retryAfterSeconds, 42);
    assert.ok(body.message.includes("42"));
  });
});

describe("clientKey", () => {
  const headers = (values: Record<string, string>) => ({
    get(name: string): string | null {
      return values[name.toLowerCase()] ?? null;
    },
  });

  it("takes the first x-forwarded-for hop", () => {
    assert.equal(
      clientKey({ headers: headers({ "x-forwarded-for": "1.2.3.4, 5.6.7.8" }) }),
      "1.2.3.4",
    );
  });

  it("falls back to x-real-ip, then unknown", () => {
    assert.equal(
      clientKey({ headers: headers({ "x-real-ip": "9.9.9.9" }) }),
      "9.9.9.9",
    );
    assert.equal(clientKey({ headers: headers({}) }), "unknown");
  });
});

describe("coalesce", () => {
  it("dedupes concurrent identical calls into one execution", async () => {
    let executions = 0;
    const fn = async () => {
      executions += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return executions;
    };
    const [a, b, c] = await Promise.all([
      coalesce("key-1", fn),
      coalesce("key-1", fn),
      coalesce("key-1", fn),
    ]);
    assert.equal(executions, 1);
    assert.equal(a, 1);
    assert.equal(b, 1);
    assert.equal(c, 1);
  });

  it("runs again after the first call settles", async () => {
    let executions = 0;
    const fn = async () => {
      executions += 1;
      return executions;
    };
    assert.equal(await coalesce("key-2", fn), 1);
    assert.equal(await coalesce("key-2", fn), 2);
  });

  it("does not share errors beyond the in-flight window", async () => {
    let executions = 0;
    const failing = async () => {
      executions += 1;
      throw new Error("upstream down");
    };
    await assert.rejects(
      Promise.all([coalesce("key-3", failing), coalesce("key-3", failing)]),
    );
    assert.equal(executions, 1);
    // A later call re-runs (no poisoned cache).
    await assert.rejects(coalesce("key-3", failing));
    assert.equal(executions, 2);
  });

  it("keeps different keys independent", async () => {
    let executions = 0;
    const fn = async () => {
      executions += 1;
      return executions;
    };
    await Promise.all([coalesce("key-a", fn), coalesce("key-b", fn)]);
    assert.equal(executions, 2);
  });
});

describe("BoundedCache", () => {
  it("returns values with freshness metadata", () => {
    const cache = new BoundedCache<string>({ maxEntries: 10, defaultTtlMs: 1000 });
    cache.set("k", "v", 1000, 5000);
    const hit = cache.get("k", 5500);
    assert.ok(hit);
    assert.equal(hit.value, "v");
    assert.equal(hit.cachedAt, 5000);
    assert.equal(hit.ageMs, 500);
    assert.equal(hit.fresh, true);
  });

  it("treats expired entries as misses and evicts them", () => {
    const cache = new BoundedCache<string>({ maxEntries: 10, defaultTtlMs: 1000 });
    cache.set("k", "v", 1000, 0);
    assert.equal(cache.get("k", 999)?.value, "v");
    assert.equal(cache.get("k", 1000), null);
    assert.equal(cache.size, 0);
  });

  it("evicts least-recently-used entries when full", () => {
    const cache = new BoundedCache<string>({ maxEntries: 2, defaultTtlMs: 60_000 });
    cache.set("a", "1", 60_000, 0);
    cache.set("b", "2", 60_000, 0);
    // Touch "a" so "b" is least recently used.
    assert.equal(cache.get("a", 10)?.value, "1");
    cache.set("c", "3", 60_000, 20);
    assert.equal(cache.size, 2);
    assert.equal(cache.get("a", 30)?.value, "1");
    assert.equal(cache.get("b", 30), null);
    assert.equal(cache.get("c", 30)?.value, "3");
  });

  it("misses on unknown keys", () => {
    const cache = new BoundedCache<string>({ maxEntries: 10, defaultTtlMs: 1000 });
    assert.equal(cache.get("nope"), null);
  });

  it("clear empties the cache", () => {
    const cache = new BoundedCache<string>({ maxEntries: 10, defaultTtlMs: 1000 });
    cache.set("k", "v");
    cache.clear();
    assert.equal(cache.size, 0);
    assert.equal(cache.get("k"), null);
  });
});
