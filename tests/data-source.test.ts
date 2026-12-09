import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildFixtureInvestigation,
  decimalStringToRawSupply,
  fetchInvestigation,
  fetchInvestigationResult,
  InvestigationError,
  mapLiveChartResponse,
  mapLiveEvidenceResponse,
  mapLivePoolHistory,
  mapLiveTokenResponse,
  scaleDecimalString,
} from "../src/lib/data-source";
import { assessCoverage, runAllSignals } from "../src/lib/signals/index";
import { dailySeries, makeInput, poolSnapshot } from "./fixtures";

describe("data-source fixture", () => {
  it("is explicitly marked fixture and fictional", () => {
    const fixture = buildFixtureInvestigation("FIXT", "2026-12-08T05:00:00.000Z");
    assert.equal(fixture.mode, "fixture");
    assert.equal(fixture.token.symbol, "FIXT");
    assert.ok(fixture.token.name.includes("demo data"));
  });

  it("provides all the series the engine needs", () => {
    const fixture = buildFixtureInvestigation("FIXT", "2026-12-08T05:00:00.000Z");
    assert.ok(fixture.chart.length >= 2);
    assert.ok((fixture.volumeSeries ?? []).length >= 8);
    assert.ok((fixture.liquiditySeries ?? []).length >= 2);
    assert.ok(fixture.onchain.topHolders.length >= 5);
    assert.ok(fixture.evidence.length >= 3);
    for (const entry of fixture.evidence) {
      assert.ok(entry.sourceUrl, "every evidence entry must carry a source URL");
    }
  });
});

describe("data-source live-shape mappers", () => {
  it("maps the live token shape ({ token, market, onChain }) to the contract", () => {
    const mapped = mapLiveTokenResponse({
      token: {
        address: "Live111111111111111111111111111111111111",
        name: "Live Token",
        symbol: "LIVE",
        decimals: 6,
        totalSupply: 1_000_000,
        totalSupplyRaw: "1000000000000.0",
        priceUsd: 2.5,
        marketCapUsd: 2_500_000,
        fdvUsd: 2_500_000,
        totalReserveUsd: 400_000,
        source: { label: "CoinGecko Onchain API", url: "https://www.geckoterminal.com/solana/tokens/Live111" },
      },
      market: {
        totalVolumeUsd24h: 300_000,
        priceChange24hPct: 4.2,
        priceChange7dPct: -1.5,
        priceChange30dPct: 10,
        source: { label: "CoinGecko", url: "https://www.coingecko.com/en/coins/live-token" },
      },
      onChain: {
        mintAuthority: null,
        freezeAuthority: null,
        supply: "1000000000000",
        topHolders: [],
        source: { label: "Solana RPC (via Solscan)", url: "https://solscan.io/token/Live111" },
      },
      unavailable: [],
      fetchedAt: "2026-12-08T05:00:00.000Z",
    });
    assert.ok(mapped, "expected the live shape to map");
    assert.equal(mapped.token.liquidityUsd, 400_000);
    assert.equal(mapped.token.volume24hUsd, 300_000);
    assert.equal(mapped.token.priceChange24h, 4.2);
    assert.equal(mapped.token.totalSupply, "1000000000000");
    assert.equal(mapped.token.sourceUrls["coingecko"], "https://www.coingecko.com/en/coins/live-token");
    assert.equal(mapped.token.sourceUrls["solscan"], "https://solscan.io/token/Live111");
    assert.equal(mapped.onchain.mintAuthority, null);
    assert.ok(mapped.unavailable.some((u) => u.includes("No holder data")));
  });

  it("accepts the bare contract shape unchanged", () => {
    const mapped = mapLiveTokenResponse({
      address: "Bare1111111111111111111111111111111111111",
      name: "Bare",
      symbol: "BARE",
      decimals: 6,
      priceUsd: 1,
      marketCapUsd: 1000,
      fdvUsd: 1000,
      volume24hUsd: 10,
      liquidityUsd: 500,
      priceChange24h: 0,
      priceChange7d: null,
      priceChange30d: null,
      totalSupply: "1000000",
      sourceUrls: {},
    });
    assert.ok(mapped);
    assert.equal(mapped.token.symbol, "BARE");
    assert.equal(mapped.token.totalSupply, "1000000");
  });

  it("returns null for an unrecognised token shape", () => {
    assert.equal(mapLiveTokenResponse({ nope: true }), null);
    assert.equal(mapLiveTokenResponse(null), null);
  });

  it("maps live chart points ({ timestamp, priceUsd }) sorted by time", () => {
    const points = mapLiveChartResponse({
      address: "Live111",
      days: 7,
      points: [
        { timestamp: 2000, priceUsd: 2 },
        { timestamp: 1000, priceUsd: 1 },
      ],
    });
    assert.deepEqual(points, [
      { t: 1000, price: 1 },
      { t: 2000, price: 2 },
    ]);
  });

  it("maps live evidence items to entries with source URLs", () => {
    const entries = mapLiveEvidenceResponse(
      {
        address: "Live111",
        items: [
          {
            label: "Price (USD)",
            value: "2.5",
            displayValue: "$2.50",
            source: { label: "CoinGecko", url: "https://www.coingecko.com/en/coins/live-token" },
          },
        ],
      },
      "2026-12-08T05:00:00.000Z",
    );
    assert.equal(entries.length, 1);
    assert.equal(entries[0].label, "Price (USD)");
    assert.equal(entries[0].value, "$2.50");
    assert.equal(entries[0].sourceUrl, "https://www.coingecko.com/en/coins/live-token");
    assert.equal(entries[0].capturedAt, "2026-12-08T05:00:00.000Z");
  });
});

describe("data-source structured unavailable fields", () => {
  it("preserves structured unavailable entries end to end", () => {
    const mapped = mapLiveTokenResponse({
      token: {
        address: "Live111111111111111111111111111111111111",
        name: "Live Token",
        symbol: "LIVE",
        decimals: 6,
        totalSupply: 1_000_000,
        totalSupplyRaw: "1000000000000",
        priceUsd: 2.5,
        marketCapUsd: 2_500_000,
        fdvUsd: 2_500_000,
        totalReserveUsd: 400_000,
        source: { label: "CoinGecko Onchain API", url: "https://example.invalid/token" },
      },
      market: null,
      onChain: {
        mintAuthority: null,
        freezeAuthority: null,
        supply: "1000000000000",
        topHolders: [],
        source: { label: "Solana RPC (via Solscan)", url: "https://example.invalid/solscan" },
      },
      unavailable: [
        {
          field: "market",
          source: "coingecko",
          reason: "Market data unavailable: HTTP 429.",
          retrievedAt: "2026-12-08T05:00:00.000Z",
          retryable: true,
        },
      ],
      fetchedAt: "2026-12-08T05:00:00.000Z",
    });
    assert.ok(mapped);
    const marketField = mapped.unavailableFields.find((f) => f.field === "market");
    assert.ok(marketField, "structured market field must survive the mapping");
    assert.equal(marketField.source, "coingecko");
    assert.equal(marketField.reason, "Market data unavailable: HTTP 429.");
    assert.equal(marketField.retrievedAt, "2026-12-08T05:00:00.000Z");
    assert.equal(marketField.retryable, true);
    // The legacy string list is still derived for older readers.
    assert.ok(mapped.unavailable.includes("Market data unavailable: HTTP 429."));
  });

  it("converts legacy bare-string unavailable entries without dropping the reason", () => {
    const mapped = mapLiveTokenResponse({
      token: {
        address: "Live111111111111111111111111111111111111",
        name: "Live Token",
        symbol: "LIVE",
        decimals: 6,
        totalSupply: 1_000_000,
        totalSupplyRaw: "1000000000000",
        priceUsd: 2.5,
        marketCapUsd: 2_500_000,
        fdvUsd: 2_500_000,
        totalReserveUsd: 400_000,
        source: { label: "CoinGecko Onchain API", url: "https://example.invalid/token" },
      },
      market: null,
      onChain: {
        mintAuthority: null,
        freezeAuthority: null,
        supply: "1000000000000",
        topHolders: [],
        source: { label: "Solana RPC (via Solscan)", url: "https://example.invalid/solscan" },
      },
      unavailable: ["Something old and stringy went wrong."],
      fetchedAt: "2026-12-08T05:00:00.000Z",
    });
    assert.ok(mapped);
    const kept = mapped.unavailableFields.find(
      (f) => f.reason === "Something old and stringy went wrong.",
    );
    assert.ok(kept, "legacy string reason must be preserved as a structured field");
    assert.equal(kept.source, "token-route");
    assert.equal(kept.retryable, true);
    assert.ok(kept.retrievedAt.length > 0);
  });
});

describe("data-source authority states", () => {
  function liveBody(overrides: Record<string, unknown> = {}) {
    return {
      token: {
        address: "Live111111111111111111111111111111111111",
        name: "Live Token",
        symbol: "LIVE",
        decimals: 6,
        totalSupply: 1_000_000,
        totalSupplyRaw: "1000000000000",
        priceUsd: 2.5,
        marketCapUsd: 2_500_000,
        fdvUsd: 2_500_000,
        totalReserveUsd: 400_000,
        source: { label: "CoinGecko Onchain API", url: "https://example.invalid/token" },
      },
      market: null,
      onChain: {
        mintAuthority: null,
        freezeAuthority: null,
        supply: "1000000000000",
        topHolders: [],
        source: { label: "Solana RPC (via Solscan)", url: "https://example.invalid/solscan" },
        ...overrides,
      },
      unavailable: [],
      fetchedAt: "2026-12-08T05:00:00.000Z",
    };
  }

  it("maps explicit active/revoked states from the route", () => {
    const mapped = mapLiveTokenResponse(
      liveBody({
        mintAuthority: "MintAuth11111111111111111111111111111111",
        mintAuthorityState: { status: "active", address: "MintAuth11111111111111111111111111111111" },
        freezeAuthorityState: { status: "revoked" },
      }),
    );
    assert.ok(mapped);
    assert.equal(mapped.onchain.mintAuthorityState.status, "active");
    if (mapped.onchain.mintAuthorityState.status === "active") {
      assert.equal(mapped.onchain.mintAuthorityState.address, "MintAuth11111111111111111111111111111111");
    }
    assert.equal(mapped.onchain.freezeAuthorityState.status, "revoked");
  });

  it("maps a legacy null authority to unknown, never revoked", () => {
    const mapped = mapLiveTokenResponse(liveBody());
    assert.ok(mapped);
    assert.equal(mapped.onchain.mintAuthorityState.status, "unknown");
    assert.equal(mapped.onchain.freezeAuthorityState.status, "unknown");
    if (mapped.onchain.mintAuthorityState.status === "unknown") {
      assert.ok(mapped.onchain.mintAuthorityState.reason.length > 0);
    }
  });

  it("maps a legacy string authority to active", () => {
    const mapped = mapLiveTokenResponse(
      liveBody({ mintAuthority: "MintAuth11111111111111111111111111111111" }),
    );
    assert.ok(mapped);
    assert.equal(mapped.onchain.mintAuthorityState.status, "active");
  });

  it("preserves holder attribution from the route", () => {
    const mapped = mapLiveTokenResponse(
      liveBody({
        topHolders: [
          {
            address: "Owner11111111111111111111111111111111111",
            amount: "600000000000",
            sharePercent: 60,
            tokenAccounts: ["AcctA111111111111111111111111111111111", "AcctB111111111111111111111111111111111"],
            attribution: "owner",
          },
          {
            address: "AcctC11111111111111111111111111111111111",
            amount: "100000000000",
            sharePercent: 10,
            tokenAccounts: ["AcctC11111111111111111111111111111111111"],
            attribution: "unattributed",
          },
        ],
      }),
    );
    assert.ok(mapped);
    assert.equal(mapped.onchain.topHolders.length, 2);
    assert.equal(mapped.onchain.topHolders[0]?.attribution, "owner");
    assert.deepEqual(mapped.onchain.topHolders[0]?.tokenAccounts, [
      "AcctA111111111111111111111111111111111",
      "AcctB111111111111111111111111111111111",
    ]);
    assert.equal(mapped.onchain.topHolders[1]?.attribution, "unattributed");
  });
});

describe("data-source supply precision", () => {
  it("keeps every digit above 2^53 (float strings)", () => {
    // 2^53 + 1 — Number() would round this to 9007199254740992.
    assert.equal(decimalStringToRawSupply("9007199254740993.0"), "9007199254740993");
    assert.equal(decimalStringToRawSupply("13817947949049332.0"), "13817947949049332");
    assert.equal(decimalStringToRawSupply("1000000000000"), "1000000000000");
  });

  it("rounds decimal fractions half-up", () => {
    assert.equal(decimalStringToRawSupply("123.5"), "124");
    assert.equal(decimalStringToRawSupply("123.4"), "123");
    assert.equal(decimalStringToRawSupply("0.5"), "1");
  });

  it("handles scientific notation exactly", () => {
    assert.equal(decimalStringToRawSupply("1.5e6"), "1500000");
    assert.equal(decimalStringToRawSupply("1.234567890123456789e18"), "1234567890123456789");
  });

  it("returns null for unparseable supply strings", () => {
    assert.equal(decimalStringToRawSupply("not-a-number"), null);
    assert.equal(decimalStringToRawSupply(""), null);
    assert.equal(decimalStringToRawSupply("12.34.56"), null);
  });

  it("scales whole-token counts by decimals exactly", () => {
    // 1,000,000.5 whole tokens at 6 decimals = 1000000500000 base units.
    assert.equal(scaleDecimalString("1000000.5", 6), "1000000500000");
    // Whole-token float that only String() renders in exponent form.
    assert.equal(scaleDecimalString("1e21", 0), "1000000000000000000000");
  });

  it("mapLiveTokenResponse keeps a >2^53 raw supply exact", () => {
    const mapped = mapLiveTokenResponse({
      token: {
        address: "Live111111111111111111111111111111111111",
        name: "Live Token",
        symbol: "LIVE",
        decimals: 6,
        totalSupply: 9007199254740993,
        totalSupplyRaw: "9007199254740993.0",
        priceUsd: 2.5,
        marketCapUsd: 2_500_000,
        fdvUsd: 2_500_000,
        totalReserveUsd: 400_000,
        source: { label: "CoinGecko Onchain API", url: "https://example.invalid/token" },
      },
      market: null,
      onChain: {
        mintAuthority: null,
        freezeAuthority: null,
        supply: "9007199254740993",
        topHolders: [],
        source: { label: "Solana RPC (via Solscan)", url: "https://example.invalid/solscan" },
      },
      unavailable: [],
      fetchedAt: "2026-12-08T05:00:00.000Z",
    });
    assert.ok(mapped);
    assert.equal(mapped.token.totalSupply, "9007199254740993");
  });
});

describe("data-source pool history mapping", () => {
  function poolHistoryBody() {
    return {
      address: "Live111111111111111111111111111111111111",
      days: 7,
      points: [{ timestamp: 1000, priceUsd: 2 }],
      poolHistory: {
        tokenAddress: "Live111111111111111111111111111111111111",
        pools: [
          {
            address: "PoolA111111111111111111111111111111111111",
            name: "LIVE / USDC",
            dexId: "raydium",
            reserveUsd: 400_000,
            volume24hUsd: 300_000,
            feePct: 0.25,
            sourceUrl: "https://www.geckoterminal.com/solana/pools/PoolA111111111111111111111111111111111111",
          },
          {
            address: "PoolB111111111111111111111111111111111111",
            name: "LIVE / SOL",
            dexId: "orca",
            reserveUsd: 100_000,
            volume24hUsd: 50_000,
            feePct: 0.3,
            sourceUrl: "https://www.geckoterminal.com/solana/pools/PoolB111111111111111111111111111111111111",
          },
        ],
        poolsFetchedAt: "2026-12-08T05:00:00.000Z",
        volume: {
          aggregated: [
            { t: 1000, value: 300_000 },
            { t: 2000, value: 350_000 },
          ],
          perPool: [
            {
              poolAddress: "PoolA111111111111111111111111111111111111",
              dexId: "raydium",
              reserveUsd: 400_000,
              feePct: 0.25,
              points: [
                { t: 1000, value: 250_000 },
                { t: 2000, value: 300_000 },
              ],
              firstT: 1000,
              lastT: 2000,
              fetchedAt: "2026-12-08T05:00:00.000Z",
            },
            {
              poolAddress: "PoolB111111111111111111111111111111111111",
              dexId: "orca",
              reserveUsd: 100_000,
              feePct: 0.3,
              points: [
                { t: 1000, value: 50_000 },
                { t: 2000, value: 50_000 },
              ],
              firstT: 1000,
              lastT: 2000,
              fetchedAt: "2026-12-08T05:00:00.000Z",
            },
          ],
          poolsIncluded: 2,
          poolsTotal: 2,
          droppedTimestamps: 0,
          fetchedAt: "2026-12-08T05:00:00.000Z",
        },
        liquidity: {
          available: false,
          reason: "CoinGecko's documented Onchain API reports current per-pool reserves but no historical liquidity series, so no liquidity history is available for this token.",
          currentReserves: [
            { poolAddress: "PoolA111111111111111111111111111111111111", reserveUsd: 400_000, fetchedAt: "2026-12-08T05:00:00.000Z" },
          ],
          fetchedAt: "2026-12-08T05:00:00.000Z",
        },
        fetchedAt: "2026-12-08T05:00:00.000Z",
      },
    };
  }

  it("maps pool snapshots, per-pool volume and the aggregated series", () => {
    const mapped = mapLivePoolHistory(poolHistoryBody());
    assert.ok(mapped);
    assert.equal(mapped.pools.length, 2);
    assert.equal(mapped.pools[0].poolAddress, "PoolA111111111111111111111111111111111111");
    assert.equal(mapped.pools[0].dexId, "raydium");
    assert.equal(mapped.pools[0].reserveUsd, 400_000);
    assert.equal(mapped.pools[0].feePct, 0.25);
    assert.deepEqual(mapped.pools[0].volumeSeries, [
      { t: 1000, value: 250_000 },
      { t: 2000, value: 300_000 },
    ]);
    assert.equal(mapped.pools[1].volumeSeries?.length, 2);
    assert.deepEqual(mapped.volumeSeries, [
      { t: 1000, value: 300_000 },
      { t: 2000, value: 350_000 },
    ]);
    assert.equal(mapped.poolsFetchedAt, "2026-12-08T05:00:00.000Z");
    assert.ok(mapped.liquidityReason?.includes("no historical liquidity series"));
  });

  it("returns null when the chart response carries no poolHistory block", () => {
    assert.equal(mapLivePoolHistory({ points: [] }), null);
    assert.equal(mapLivePoolHistory({ poolHistory: null }), null);
    assert.equal(mapLivePoolHistory(null), null);
  });

  it("drops malformed volume points instead of repairing them", () => {
    const body = poolHistoryBody();
    const volume = body.poolHistory.volume as unknown as Record<string, unknown>;
    volume.aggregated = [
      { t: 1000, value: 300_000 },
      { t: "bad", value: 1 },
      { t: 2000, value: -5 },
      { t: 3000, value: 350_000 },
    ];
    const mapped = mapLivePoolHistory(body);
    assert.ok(mapped);
    assert.deepEqual(mapped.volumeSeries, [
      { t: 1000, value: 300_000 },
      { t: 3000, value: 350_000 },
    ]);
  });

  it("maps raw token accounts with their resolved owners", () => {
    const mapped = mapLiveTokenResponse({
      token: {
        address: "Live111111111111111111111111111111111111",
        name: "Live Token",
        symbol: "LIVE",
        decimals: 6,
        totalSupply: 1_000_000,
        totalSupplyRaw: "1000000000000",
        priceUsd: 2.5,
        marketCapUsd: 2_500_000,
        fdvUsd: 2_500_000,
        totalReserveUsd: 400_000,
        source: { label: "CoinGecko Onchain API", url: "https://example.invalid/token" },
      },
      market: null,
      onChain: {
        mintAuthority: null,
        freezeAuthority: null,
        supply: "1000000000000",
        topHolders: [],
        topTokenAccounts: [
          { address: "AcctA111111111111111111111111111111111", owner: "OwnerA111111111111111111111111111111111", amount: "600000000000", uiAmount: 600_000, sharePercent: 60 },
          { address: "AcctB111111111111111111111111111111111", owner: null, amount: "100000000000", uiAmount: 100_000, sharePercent: 10 },
        ],
        source: { label: "Solana RPC (via Solscan)", url: "https://example.invalid/solscan" },
      },
      unavailable: [],
      fetchedAt: "2026-12-08T05:00:00.000Z",
    });
    assert.ok(mapped);
    assert.equal(mapped.onchain.topTokenAccounts?.length, 2);
    assert.equal(mapped.onchain.topTokenAccounts?.[0].pct, 60);
    assert.equal(mapped.onchain.topTokenAccounts?.[0].owner, "OwnerA111111111111111111111111111111111");
    assert.equal(mapped.onchain.topTokenAccounts?.[1].owner, null);
  });
});

describe("data-source live path with pool history", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  function liveTokenBody() {
    return {
      token: {
        address: "Live111111111111111111111111111111111111",
        name: "Live Token",
        symbol: "LIVE",
        decimals: 6,
        totalSupply: 1_000_000,
        totalSupplyRaw: "1000000000000",
        priceUsd: 2.5,
        marketCapUsd: 2_500_000,
        fdvUsd: 2_500_000,
        totalReserveUsd: 400_000,
        source: { label: "CoinGecko Onchain API", url: "https://example.invalid/token" },
      },
      market: null,
      onChain: {
        mintAuthority: null,
        freezeAuthority: null,
        mintAuthorityState: { status: "revoked" },
        freezeAuthorityState: { status: "revoked" },
        supply: "1000000000000",
        topHolders: [],
        topTokenAccounts: [],
        source: { label: "Solana RPC (via Solscan)", url: "https://example.invalid/solscan" },
      },
      unavailable: [],
      fetchedAt: "2026-12-08T05:00:00.000Z",
    };
  }

  function chartWithPools() {
    return {
      address: "Live111111111111111111111111111111111111",
      days: 7,
      points: [{ timestamp: 1000, priceUsd: 2 }],
      poolHistory: {
        tokenAddress: "Live111111111111111111111111111111111111",
        pools: [
          { address: "PoolA111111111111111111111111111111111111", name: "LIVE / USDC", dexId: "raydium", reserveUsd: 400_000, volume24hUsd: 300_000, feePct: 0.25, sourceUrl: "https://example.invalid/poolA" },
        ],
        poolsFetchedAt: "2026-12-08T05:00:00.000Z",
        volume: {
          aggregated: [{ t: 1000, value: 300_000 }],
          perPool: [
            { poolAddress: "PoolA111111111111111111111111111111111111", dexId: "raydium", reserveUsd: 400_000, feePct: 0.25, points: [{ t: 1000, value: 300_000 }], firstT: 1000, lastT: 1000, fetchedAt: "2026-12-08T05:00:00.000Z" },
          ],
          poolsIncluded: 1,
          poolsTotal: 1,
          droppedTimestamps: 0,
          fetchedAt: "2026-12-08T05:00:00.000Z",
        },
        liquidity: {
          available: false,
          reason: "CoinGecko's documented Onchain API reports current per-pool reserves but no historical liquidity series, so no liquidity history is available for this token.",
          currentReserves: [],
          fetchedAt: "2026-12-08T05:00:00.000Z",
        },
        fetchedAt: "2026-12-08T05:00:00.000Z",
      },
    };
  }

  it("maps poolHistory into pools + volumeSeries, and records why liquidity history is null", async () => {
    globalThis.fetch = (async (url: string) => {
      if (url.startsWith("/api/token")) {
        return new Response(JSON.stringify(liveTokenBody()), { status: 200 });
      }
      if (url.startsWith("/api/chart")) {
        assert.ok(url.includes("include=pools"), "chart fetch must request pool history");
        return new Response(JSON.stringify(chartWithPools()), { status: 200 });
      }
      return new Response(JSON.stringify({ items: [] }), { status: 200 });
    }) as typeof fetch;
    const result = await fetchInvestigationResult("LIVE");
    assert.equal(result.mode, "live");
    if (result.mode !== "live") return;
    assert.equal(result.pools?.length, 1);
    assert.equal(result.pools?.[0].poolAddress, "PoolA111111111111111111111111111111111111");
    assert.equal(result.pools?.[0].volumeSeries?.length, 1);
    assert.equal(result.poolsFetchedAt, "2026-12-08T05:00:00.000Z");
    assert.deepEqual(result.volumeSeries, [{ t: 1000, value: 300_000 }]);
    assert.equal(result.liquiditySeries, null);
    const liqField = result.unavailableFields.find((f) => f.field === "liquiditySeries");
    assert.ok(liqField, "liquidity history must have a structured reason, not a silent null");
    assert.ok(liqField.reason.includes("no historical liquidity series"));
    assert.equal(liqField.retryable, false);
    assert.equal(liqField.source, "coingecko");
  });

  it("records poolHistory as unavailable when the chart route returns none", async () => {
    globalThis.fetch = (async (url: string) => {
      if (url.startsWith("/api/token")) {
        return new Response(JSON.stringify(liveTokenBody()), { status: 200 });
      }
      if (url.startsWith("/api/chart")) {
        return new Response(JSON.stringify({ points: [{ timestamp: 1000, priceUsd: 2 }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ items: [] }), { status: 200 });
    }) as typeof fetch;
    const result = await fetchInvestigationResult("LIVE");
    assert.equal(result.mode, "live");
    if (result.mode !== "live") return;
    assert.equal(result.pools, null);
    assert.equal(result.volumeSeries, null);
    assert.equal(result.liquiditySeries, null);
    const poolField = result.unavailableFields.find((f) => f.field === "poolHistory");
    assert.ok(poolField, "missing pool history must be recorded as an unavailable field");
    assert.ok(poolField.reason.includes("did not return per-pool history"));
    assert.equal(poolField.retryable, true);
    const volField = result.unavailableFields.find((f) => f.field === "volumeSeries");
    assert.ok(volField, "missing volume series must be recorded, not silently null");
  });
});

describe("signal wiring: pool-aware exit in the live path", () => {
  const fetchedAt = "2026-12-08T05:00:00.000Z";

  it("runs the pool-aware exit when pools exist, superseding the aggregate view", () => {
    const input = makeInput(
      {},
      {},
      {
        pools: [
          poolSnapshot({ poolAddress: "PoolA111111111111111111111111111111111111", reserveUsd: 1_000, feePct: 0.25 }),
          poolSnapshot({ poolAddress: "PoolB111111111111111111111111111111111111", dexId: "raydium", reserveUsd: 1_000, feePct: 0.25 }),
        ],
        poolsFetchedAt: fetchedAt,
      },
    );
    const { findings, coverage } = runAllSignals(input);
    const ids = findings.map((f) => f.id);
    assert.ok(ids.includes("exit-pool-severe"), `expected a pool-aware finding, got ${ids.join(", ")}`);
    assert.ok(!ids.some((id) => id.startsWith("exit-impact-")), "aggregate finding must not duplicate the pool-aware one");
    // Still five checks — the pool-aware view folds into exit-impact.
    assert.deepEqual(coverage.checksAttempted, [
      "liquidity-deterioration",
      "volume-anomalies",
      "price-liquidity-divergence",
      "exit-impact",
      "holder-authority",
    ]);
    assert.ok(coverage.checksCompleted.includes("exit-impact"));
  });

  it("falls back to the aggregate exit when no pool data exists", () => {
    const input = makeInput({}, {}, { volume: dailySeries([100_000, 100_000, 100_000, 100_000, 100_000, 100_000, 100_000, 100_000]) });
    const { findings } = runAllSignals(input);
    const ids = findings.map((f) => f.id);
    assert.ok(ids.some((id) => id.startsWith("exit-impact-")), "aggregate exit finding must run without pools");
    assert.ok(!ids.some((id) => id.startsWith("exit-pool-")), "no pool-aware finding without pool data");
  });

  it("keeps the aggregate exit and says why when pools exist but none can be modelled", () => {
    const input = makeInput(
      {},
      {},
      {
        pools: [
          poolSnapshot({ poolAddress: "PoolA111111111111111111111111111111111111", dexId: "orca", reserveUsd: 2_000_000 }),
          poolSnapshot({ poolAddress: "PoolB111111111111111111111111111111111111", dexId: "orca", reserveUsd: 2_000_000 }),
        ],
        poolsFetchedAt: fetchedAt,
      },
    );
    const { findings, unavailable } = runAllSignals(input);
    const ids = findings.map((f) => f.id);
    assert.ok(ids.some((id) => id.startsWith("exit-impact-")), "aggregate fallback must run when no pool can be modelled");
    assert.ok(!ids.some((id) => id.startsWith("exit-pool-")));
    assert.ok(
      unavailable.some((u) => u.includes("concentrated-liquidity")),
      "the reason the pool-aware view could not run must be recorded",
    );
  });

  it("runs the pool-aware exit even when the aggregate liquidity figure is missing", () => {
    const input = makeInput(
      { liquidityUsd: null },
      {},
      {
        pools: [
          poolSnapshot({ poolAddress: "PoolA111111111111111111111111111111111111", reserveUsd: 1_000, feePct: 0.25 }),
        ],
        poolsFetchedAt: fetchedAt,
      },
    );
    const { findings, coverage } = runAllSignals(input);
    assert.ok(findings.some((f) => f.id.startsWith("exit-pool-")), "pool reserves alone must support the exit check");
    assert.ok(coverage.checksCompleted.includes("exit-impact"));
  });
});

describe("coverage and confidence (spec 5.5)", () => {
  it("assigns high confidence to a pool-aware finding covering all reserves with fees known", () => {
    const input = makeInput(
      {},
      {},
      {
        pools: [
          poolSnapshot({ poolAddress: "PoolA111111111111111111111111111111111111", reserveUsd: 1_000, feePct: 0.25 }),
          poolSnapshot({ poolAddress: "PoolB111111111111111111111111111111111111", dexId: "raydium", reserveUsd: 1_000, feePct: 0.25 }),
        ],
        poolsFetchedAt: "2026-12-08T05:00:00.000Z",
      },
    );
    const { findings, coverage } = runAllSignals(input);
    const exitFinding = findings.find((f) => f.id.startsWith("exit-pool-"));
    assert.ok(exitFinding);
    const conf = coverage.confidence.find((c) => c.findingId === exitFinding.id);
    assert.ok(conf, "every finding must carry a confidence entry");
    assert.equal(conf.level, "high");
    assert.equal(conf.checkId, "exit-impact");
    assert.ok(conf.basis.some((b) => b.includes("100.0% of reported reserves")));
    assert.deepEqual(conf.wouldImprove, []);
  });

  it("assigns medium confidence to the aggregate exit, naming per-pool data as the improvement", () => {
    const input = makeInput();
    const { findings, coverage } = runAllSignals(input);
    const exitFinding = findings.find((f) => f.id.startsWith("exit-impact-"));
    assert.ok(exitFinding);
    const conf = coverage.confidence.find((c) => c.findingId === exitFinding.id);
    assert.ok(conf);
    assert.equal(conf.level, "medium");
    assert.ok(conf.basis.some((b) => b.includes("Aggregate estimate")));
    assert.ok(conf.wouldImprove.some((w) => w.includes("Per-pool reserve data")));
  });

  it("assigns high confidence to a verified authority finding and medium when holders are unattributed", () => {
    const verified = makeInput(
      {},
      {
        mintAuthority: "MintAuth11111111111111111111111111111111",
        mintAuthorityState: { status: "active", address: "MintAuth11111111111111111111111111111111" },
        topHolders: [
          { address: "OwnerA1111111111111111111111111111111111", amount: "400000000000", pct: 40, tokenAccounts: ["AcctA1111111111111111111111111111111111"], attribution: "owner" },
        ],
      },
    );
    const { coverage } = runAllSignals(verified);
    const authConf = coverage.confidence.find((c) => c.findingId === "auth-mint-active");
    assert.ok(authConf);
    assert.equal(authConf.level, "high");
    const holderConf = coverage.confidence.find((c) => c.findingId === "holders-top1-extreme");
    assert.ok(holderConf);
    assert.equal(holderConf.level, "high");

    const unattributed = makeInput(
      {},
      {
        mintAuthority: "MintAuth11111111111111111111111111111111",
        mintAuthorityState: { status: "active", address: "MintAuth11111111111111111111111111111111" },
        topHolders: [
          { address: "AcctA1111111111111111111111111111111111", amount: "400000000000", pct: 40, tokenAccounts: ["AcctA1111111111111111111111111111111111"], attribution: "unattributed" },
        ],
      },
    );
    const second = runAllSignals(unattributed);
    const holderConf2 = second.coverage.confidence.find((c) => c.findingId === "holders-top1-extreme");
    assert.ok(holderConf2);
    assert.equal(holderConf2.level, "medium");
    assert.ok(holderConf2.wouldImprove.some((w) => w.includes("Owner resolution")));
  });

  it("lists failed sources with source, field and retrieval time", () => {
    const input = {
      ...makeInput(),
      unavailableFields: [
        { field: "topHolders", source: "solana-rpc", reason: "RPC rate-limited.", retrievedAt: "2026-12-08T05:00:00.000Z", retryable: true },
        { field: "poolHistory", source: "chart-route", reason: "No pool history returned.", retrievedAt: "2026-12-08T05:00:00.000Z", retryable: true },
      ],
    };
    const { coverage } = runAllSignals(input);
    assert.equal(coverage.failedSources.length, 2);
    assert.equal(coverage.failedSources[0].source, "solana-rpc");
    assert.equal(coverage.failedSources[0].field, "topHolders");
    assert.equal(coverage.failedSources[0].retrievedAt, "2026-12-08T05:00:00.000Z");
    assert.equal(coverage.failedSources[0].retryable, true);
  });

  it("keeps insufficient evidence a first-class result: no findings, no confidence entries, coverage insufficient", () => {
    const input = makeInput(
      {
        priceUsd: null,
        marketCapUsd: null,
        fdvUsd: null,
        volume24hUsd: null,
        liquidityUsd: null,
        priceChange24h: null,
        priceChange7d: null,
        priceChange30d: null,
        totalSupply: null,
      },
      {
        mintAuthorityState: { status: "unknown", reason: "RPC failed." },
        freezeAuthorityState: { status: "unknown", reason: "RPC failed." },
        topHolders: [],
      },
      {},
    );
    const { findings, coverage } = runAllSignals(input);
    assert.equal(coverage.coverage, "insufficient");
    assert.deepEqual(findings, []);
    assert.deepEqual(coverage.confidence, []);
    assert.equal(coverage.wouldImprove.length, 5);
  });

  it("assessCoverage stays callable with checks only (backward compatible)", () => {
    const report = assessCoverage([
      { checkId: "holder-authority", ran: true },
      { checkId: "exit-impact", ran: false, skippedReason: "No liquidity." },
    ]);
    assert.equal(report.coverage, "partial");
    assert.deepEqual(report.confidence, []);
    assert.deepEqual(report.failedSources, []);
  });
});

describe("data-source demo mode is explicit only", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  function liveTokenBody() {
    return {
      token: {
        address: "Live111111111111111111111111111111111111",
        name: "Live Token",
        symbol: "LIVE",
        decimals: 6,
        totalSupply: 1_000_000,
        totalSupplyRaw: "1000000000000",
        priceUsd: 2.5,
        marketCapUsd: 2_500_000,
        fdvUsd: 2_500_000,
        totalReserveUsd: 400_000,
        source: { label: "CoinGecko Onchain API", url: "https://example.invalid/token" },
      },
      market: null,
      onChain: {
        mintAuthority: null,
        freezeAuthority: null,
        mintAuthorityState: { status: "revoked" },
        freezeAuthorityState: { status: "revoked" },
        supply: "1000000000000",
        topHolders: [],
        source: { label: "Solana RPC (via Solscan)", url: "https://example.invalid/solscan" },
      },
      unavailable: [],
      fetchedAt: "2026-12-08T05:00:00.000Z",
    };
  }

  it("returns fixture data only when demo mode is explicitly requested", async () => {
    // Even with a working live route, demo:true returns the fixture.
    globalThis.fetch = (async (url: string) => {
      if (url.startsWith("/api/token")) {
        return new Response(JSON.stringify(liveTokenBody()), { status: 200 });
      }
      return new Response(JSON.stringify({ points: [] }), { status: 200 });
    }) as typeof fetch;
    const demo = await fetchInvestigationResult("LIVE", { demo: true });
    assert.equal(demo.mode, "fixture");
    if (demo.mode === "fixture") {
      assert.equal(demo.token.symbol, "FIXT");
    }
    const live = await fetchInvestigationResult("LIVE");
    assert.equal(live.mode, "live");
    if (live.mode === "live") {
      assert.equal(live.token.symbol, "LIVE");
    }
  });

  it("a failed real lookup returns a typed error state, never fixture data", async () => {
    globalThis.fetch = (async (url: string) => {
      if (url.startsWith("/api/token")) {
        return new Response(JSON.stringify({ error: { kind: "not-found" } }), { status: 404 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as typeof fetch;
    const result = await fetchInvestigationResult("NOPE");
    assert.equal(result.mode, "error");
    if (result.mode === "error") {
      assert.equal(result.kind, "not-found");
      assert.equal(result.status, 404);
      assert.equal(result.source, "token-route");
      assert.equal(result.retryable, false);
      assert.equal(result.query, "NOPE");
      assert.ok(result.message.length > 0);
      assert.ok(result.fetchedAt.length > 0);
    }
  });

  it("a failed real lookup throws a typed InvestigationError from fetchInvestigation", async () => {
    globalThis.fetch = (async () => {
      throw new Error("network down");
    }) as typeof fetch;
    await assert.rejects(fetchInvestigation("LIVE"), (err: unknown) => {
      assert.ok(err instanceof InvestigationError);
      assert.equal(err.kind, "unavailable");
      assert.equal(err.retryable, true);
      assert.equal(err.source, "token-route");
      const state = err.toErrorState();
      assert.equal(state.mode, "error");
      return true;
    });
  });

  it("a token-route 429 maps to a retryable rate-limited error state", async () => {
    globalThis.fetch = (async (url: string) => {
      if (url.startsWith("/api/token")) {
        return new Response("Too Many Requests", { status: 429 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as typeof fetch;
    const result = await fetchInvestigationResult("LIVE");
    assert.equal(result.mode, "error");
    if (result.mode === "error") {
      assert.equal(result.kind, "rate-limited");
      assert.equal(result.retryable, true);
    }
  });

  it("chart/evidence failures are recorded, not silently dropped", async () => {
    globalThis.fetch = (async (url: string) => {
      if (url.startsWith("/api/token")) {
        return new Response(JSON.stringify(liveTokenBody()), { status: 200 });
      }
      return new Response("boom", { status: 500 });
    }) as typeof fetch;
    const result = await fetchInvestigationResult("LIVE");
    assert.equal(result.mode, "live");
    if (result.mode === "live") {
      assert.deepEqual(result.chart, []);
      const chartField = result.unavailableFields.find((f) => f.field === "chart");
      assert.ok(chartField, "chart failure must be recorded as an unavailable field");
      assert.equal(chartField.source, "chart-route");
      const evidenceField = result.unavailableFields.find((f) => f.field === "evidence");
      assert.ok(evidenceField, "evidence failure must be recorded as an unavailable field");
      assert.equal(evidenceField.source, "evidence-route");
    }
  });
});
