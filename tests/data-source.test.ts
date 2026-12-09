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
  mapLiveTokenResponse,
  scaleDecimalString,
} from "../src/lib/data-source";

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
