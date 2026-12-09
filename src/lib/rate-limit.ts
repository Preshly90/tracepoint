/**
 * Server-side reliability primitives for the API routes:
 * per-key rate limiting, request coalescing (dedupe concurrent
 * identical upstream calls), and a BOUNDED cache with freshness
 * metadata.
 *
 * All state is in-memory and per server instance. Entries are
 * bounded (max keys / max entries) so a burst of distinct callers
 * cannot grow memory without limit.
 */

import type { ApiErrorBody } from "./types";

/** One rate-limit decision. */
export interface RateLimitDecision {
  allowed: boolean;
  /** Requests remaining in the current window (0 when blocked). */
  remaining: number;
  /** Seconds to wait before retrying (only when blocked). */
  retryAfterSeconds?: number;
  /** Unix ms when the current window resets. */
  resetAt: number;
}

/**
 * Fixed-window per-key rate limiter. `check` is synchronous and
 * cheap; stale windows are pruned lazily and the key map is bounded
 * (`maxKeys`, oldest evicted first).
 */
export class RateLimiter {
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly maxKeys: number;
  private readonly windows = new Map<string, { count: number; resetAt: number }>();

  constructor(opts: { limit: number; windowMs: number; maxKeys?: number }) {
    this.limit = opts.limit;
    this.windowMs = opts.windowMs;
    this.maxKeys = opts.maxKeys ?? 1000;
  }

  check(key: string, now: number = Date.now()): RateLimitDecision {
    this.prune(now);
    let window = this.windows.get(key);
    if (!window || now >= window.resetAt) {
      window = { count: 0, resetAt: now + this.windowMs };
      this.windows.set(key, window);
      if (this.windows.size > this.maxKeys) {
        const oldest = this.windows.keys().next().value;
        if (oldest !== undefined) this.windows.delete(oldest);
      }
    }
    if (window.count >= this.limit) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((window.resetAt - now) / 1000),
        ),
        resetAt: window.resetAt,
      };
    }
    window.count += 1;
    return {
      allowed: true,
      remaining: this.limit - window.count,
      resetAt: window.resetAt,
    };
  }

  /** Number of keys currently tracked (for tests / diagnostics). */
  get size(): number {
    return this.windows.size;
  }

  clear(): void {
    this.windows.clear();
  }

  private prune(now: number): void {
    for (const [key, window] of this.windows) {
      if (now >= window.resetAt) this.windows.delete(key);
    }
  }
}

/** Shared limiter for the token/chart/evidence routes: 30 requests per minute per client. */
export const apiRateLimiter = new RateLimiter({
  limit: 30,
  windowMs: 60_000,
  maxKeys: 1000,
});

/** In-flight identical upstream calls, keyed by a caller-chosen string. */
const inflight = new Map<string, Promise<unknown>>();

/**
 * Run `fn` once for concurrent callers with the same key: the first
 * caller executes it, the rest share the promise. The entry is removed
 * when the promise settles, so a later call re-runs `fn` (and an error
 * is never cached or shared beyond the in-flight window).
 */
export function coalesce<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inflight.get(key);
  if (existing) return existing as Promise<T>;
  const promise = fn();
  inflight.set(key, promise);
  const cleanup = () => {
    if (inflight.get(key) === promise) inflight.delete(key);
  };
  promise.then(cleanup, cleanup);
  return promise;
}

/** A cached entry with freshness metadata. */
export interface CacheEntry<T> {
  value: T;
  /** Unix ms when the value was retrieved from the upstream. */
  cachedAt: number;
  /** Unix ms when the entry stops being fresh. */
  expiresAt: number;
}

/** A cache read: the value plus how fresh it is. */
export interface CacheHit<T> {
  value: T;
  /** Unix ms when the value was retrieved from the upstream. */
  cachedAt: number;
  /** Age of the entry in ms at read time. */
  ageMs: number;
  /** False once `expiresAt` has passed (expired reads are misses). */
  fresh: boolean;
}

/**
 * Bounded LRU cache with freshness metadata. Expired entries are
 * misses (and evicted on read); when `maxEntries` is exceeded the
 * least-recently-used entry is evicted. `get` marks the entry
 * recently used.
 */
export class BoundedCache<T> {
  private readonly maxEntries: number;
  private readonly defaultTtlMs: number;
  private readonly entries = new Map<string, CacheEntry<T>>();

  constructor(opts: { maxEntries: number; defaultTtlMs: number }) {
    this.maxEntries = opts.maxEntries;
    this.defaultTtlMs = opts.defaultTtlMs;
  }

  get(key: string, now: number = Date.now()): CacheHit<T> | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (now >= entry.expiresAt) {
      this.entries.delete(key);
      return null;
    }
    // Mark recently used.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return {
      value: entry.value,
      cachedAt: entry.cachedAt,
      ageMs: now - entry.cachedAt,
      fresh: true,
    };
  }

  set(key: string, value: T, ttlMs: number = this.defaultTtlMs, now: number = Date.now()): void {
    if (this.entries.has(key)) this.entries.delete(key);
    this.entries.set(key, { value, cachedAt: now, expiresAt: now + ttlMs });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
  }
}

/** Minimal request shape `clientKey` needs (NextRequest satisfies it). */
export interface ClientKeyRequest {
  headers: { get(name: string): string | null };
}

/**
 * Client key for rate limiting: first `x-forwarded-for` hop, else
 * `x-real-ip`, else "unknown". Never logs or stores anything beyond
 * the key itself.
 */
export function clientKey(req: ClientKeyRequest): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = req.headers.get("x-real-ip");
  if (realIp?.trim()) return realIp.trim();
  return "unknown";
}

/** 429 error body for a rate-limited request. */
export function tooManyRequestsBody(retryAfterSeconds: number): ApiErrorBody {
  return {
    kind: "rate-limited",
    message: `Rate limit exceeded. Retry after ${retryAfterSeconds} second(s).`,
    status: 429,
    retryAfterSeconds,
  };
}
