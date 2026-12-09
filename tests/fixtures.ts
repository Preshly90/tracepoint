/** Shared fixtures for the engine unit tests. All values are invented test data. */
import type { OnChainInfo, PoolSnapshot, SignalInput, TokenData } from "../src/lib/signals/types";
import type { ExitPool } from "../src/lib/signals/exit-impact";
import type { SeriesPoint } from "../src/lib/signals/types";

const DAY_MS = 86_400_000;

/**
 * Daily series from explicit values, oldest first. The last point is
 * `ageMs` old (0 = now). Timestamps are exactly one day apart unless
 * the values imply otherwise.
 */
export function dailySeries(values: number[], ageMs = 0): SeriesPoint[] {
  const now = Date.now();
  return values.map((value, i) => ({
    t: now - (values.length - 1 - i) * DAY_MS - ageMs,
    value,
  }));
}

/** One constant-product pool fixture (Raydium AMM) for exit tests. */
export function exitPool(overrides: Partial<ExitPool> = {}): ExitPool {
  return {
    poolAddress: "PoolA111111111111111111111111111111111111",
    dexId: "raydium",
    name: "TEST / USDC",
    reserveUsd: 2_000_000,
    feePct: 0.25,
    ...overrides,
  };
}

/** One pool snapshot fixture (Raydium AMM) with a daily volume history. */
export function poolSnapshot(overrides: Partial<PoolSnapshot> = {}): PoolSnapshot {
  return {
    poolAddress: "PoolA111111111111111111111111111111111111",
    dexId: "raydium",
    name: "TEST / USDC",
    reserveUsd: 2_000_000,
    feePct: 0.25,
    volume24hUsd: 500_000,
    volumeSeries: dailySeries([100_000, 110_000, 105_000, 120_000, 115_000, 130_000, 125_000, 140_000]),
    sourceUrl: "https://www.geckoterminal.com/solana/pools/PoolA111111111111111111111111111111111111",
    ...overrides,
  };
}

export function baseToken(overrides: Partial<TokenData> = {}): TokenData {
  return {
    address: "TestToken1111111111111111111111111111111111",
    name: "Test Token",
    symbol: "TEST",
    decimals: 6,
    priceUsd: 1.0,
    marketCapUsd: 10_000_000,
    fdvUsd: 10_000_000,
    volume24hUsd: 500_000,
    liquidityUsd: 20_000_000,
    priceChange24h: 2,
    priceChange7d: 5,
    priceChange30d: -3,
    totalSupply: "10000000000000", // 10,000,000 tokens at 6 decimals
    sourceUrls: {
      coingecko: "https://www.coingecko.com/en/coins/test-token",
      solscan: "https://solscan.io/token/TestToken1111111111111111111111111111111111",
    },
    ...overrides,
  };
}

export function baseOnchain(overrides: Partial<OnChainInfo> = {}): OnChainInfo {
  const mintAuthority = overrides.mintAuthority ?? null;
  const freezeAuthority = overrides.freezeAuthority ?? null;
  return {
    mintAuthority,
    freezeAuthority,
    // Authority states derived from the (legacy) address fields: a
    // present address is verified active, a null is verified revoked.
    // Explicit state overrides win when supplied.
    mintAuthorityState:
      overrides.mintAuthorityState ??
      (mintAuthority
        ? { status: "active", address: mintAuthority }
        : { status: "revoked" }),
    freezeAuthorityState:
      overrides.freezeAuthorityState ??
      (freezeAuthority
        ? { status: "active", address: freezeAuthority }
        : { status: "revoked" }),
    supply: "10000000000000",
    topHolders: [
      { address: "HolderA1111111111111111111111111111111111", amount: "500000000000", pct: 5 },
      { address: "HolderB1111111111111111111111111111111111", amount: "400000000000", pct: 4 },
      { address: "HolderC1111111111111111111111111111111111", amount: "300000000000", pct: 3 },
      { address: "HolderD1111111111111111111111111111111111", amount: "200000000000", pct: 2 },
      { address: "HolderE1111111111111111111111111111111111", amount: "100000000000", pct: 1 },
    ],
    ...overrides,
  };
}

export function makeInput(
  tokenOverrides: Partial<TokenData> = {},
  onchainOverrides: Partial<OnChainInfo> = {},
  series: SignalInput["series"] = {},
): SignalInput {
  return {
    token: baseToken(tokenOverrides),
    chart: [],
    onchain: baseOnchain(onchainOverrides),
    series,
  };
}

/** 8 daily volume points, last = today. Prior-week median = 100k. */
export function flatVolumeSeries(todayVolume = 100_000) {
  const now = Date.now();
  const day = 86_400_000;
  return Array.from({ length: 8 }, (_, i) => ({
    t: now - (7 - i) * day,
    value: i === 7 ? todayVolume : 100_000,
  }));
}

/** Liquidity series falling from `start` to `end` over 8 days. */
export function liquiditySeries(start: number, end: number) {
  const now = Date.now();
  const day = 86_400_000;
  return Array.from({ length: 8 }, (_, i) => ({
    t: now - (7 - i) * day,
    value: start + ((end - start) * i) / 7,
  }));
}
