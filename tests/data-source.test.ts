import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildFixtureInvestigation,
  mapLiveChartResponse,
  mapLiveEvidenceResponse,
  mapLiveTokenResponse,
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
