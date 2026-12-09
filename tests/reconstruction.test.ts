import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { reconstructTimeline } from "../src/lib/reconstruction";
import { baseOnchain, dailySeries, flatVolumeSeries, makeInput } from "./fixtures";

const DAY = 86_400_000;

function chartFromPrices(prices: number[], base = Date.now()) {
  return prices.map((price, i) => ({
    t: base - (prices.length - 1 - i) * DAY,
    price,
  }));
}

/** Daily volume series aligned to the same base time as the chart (shared `base` keeps events on the same day). */
function volumeAt(base: number, values: number[]) {
  return values.map((value, i) => ({
    t: base - (values.length - 1 - i) * DAY,
    value,
  }));
}

describe("reconstruction: measured events", () => {
  it("records a large one-day price move as a measured event, in order", () => {
    const input = makeInput();
    const timeline = reconstructTimeline({
      chart: chartFromPrices([1.0, 1.02, 1.01, 1.35, 1.33]),
      volumeSeries: flatVolumeSeries(),
      liquiditySeries: null,
      pools: null,
      onchain: input.onchain,
      fetchedAt: "2026-12-08T05:00:00.000Z",
      sourceUrls: input.token.sourceUrls,
    });
    const priceEvents = timeline.events.filter((e) => e.kind === "price");
    assert.equal(priceEvents.length, 1);
    assert.equal(priceEvents[0].title, "Price rose +33.7% in a day");
    assert.ok(priceEvents[0].evidence.some((e) => e.label === "Price before"));
    // Chronological order.
    const times = timeline.events.map((e) => e.t);
    assert.deepEqual(times, [...times].sort((a, b) => a - b));
    // No liquidity history: the reason is recorded, not a fabricated event.
    assert.equal(timeline.events.filter((e) => e.kind === "liquidity").length, 0);
    assert.ok(timeline.unavailable.some((u) => u.includes("No liquidity history is available")));
  });

  it("records a volume spike against the window median", () => {
    const input = makeInput();
    const timeline = reconstructTimeline({
      chart: chartFromPrices([1.0, 1.0, 1.0, 1.0, 1.0]),
      volumeSeries: flatVolumeSeries(400_000),
      liquiditySeries: null,
      pools: null,
      onchain: input.onchain,
      fetchedAt: "2026-12-08T05:00:00.000Z",
      sourceUrls: input.token.sourceUrls,
    });
    const spikes = timeline.events.filter((e) => e.kind === "volume" && e.id.startsWith("volume-spike-"));
    assert.equal(spikes.length, 1);
    assert.ok(spikes[0].summary.includes("4.0x the"));
  });

  it("records a one-day liquidity drop as a measured event", () => {
    const input = makeInput();
    const timeline = reconstructTimeline({
      chart: chartFromPrices([1.0, 1.0, 1.0, 1.0, 1.0]),
      volumeSeries: flatVolumeSeries(),
      liquiditySeries: dailySeries([10_000_000, 9_800_000, 9_500_000, 6_000_000, 5_800_000]),
      pools: null,
      onchain: input.onchain,
      fetchedAt: "2026-12-08T05:00:00.000Z",
      sourceUrls: input.token.sourceUrls,
    });
    const liqEvents = timeline.events.filter((e) => e.kind === "liquidity");
    assert.equal(liqEvents.length, 1);
    assert.ok(liqEvents[0].title.includes("fell"));
    assert.ok(liqEvents[0].summary.includes("does not prove an exit"));
  });

  it("records the authority state as a snapshot event, never a dated change", () => {
    const input = makeInput();
    const timeline = reconstructTimeline({
      chart: chartFromPrices([1.0, 1.0, 1.0]),
      volumeSeries: flatVolumeSeries(),
      liquiditySeries: null,
      pools: null,
      onchain: baseOnchain({
        mintAuthority: "MintAuth11111111111111111111111111111111",
        mintAuthorityState: { status: "active", address: "MintAuth11111111111111111111111111111111" },
        freezeAuthorityState: { status: "revoked" },
      }),
      fetchedAt: "2026-12-08T05:00:00.000Z",
      sourceUrls: input.token.sourceUrls,
    });
    const authEvents = timeline.events.filter((e) => e.kind === "authority");
    assert.equal(authEvents.length, 1);
    assert.ok(authEvents[0].summary.includes("state at snapshot time only"));
    assert.ok(authEvents[0].summary.includes("does not say when either authority last changed"));
    assert.equal(authEvents[0].t, Date.parse("2026-12-08T05:00:00.000Z"));
  });

  it("records no authority event when neither state could be verified", () => {
    const input = makeInput();
    const timeline = reconstructTimeline({
      chart: chartFromPrices([1.0, 1.0, 1.0]),
      volumeSeries: flatVolumeSeries(),
      liquiditySeries: null,
      pools: null,
      onchain: baseOnchain({
        mintAuthority: null,
        freezeAuthority: null,
        mintAuthorityState: { status: "unknown", reason: "RPC failed." },
        freezeAuthorityState: { status: "unknown", reason: "RPC failed." },
      }),
      fetchedAt: "2026-12-08T05:00:00.000Z",
      sourceUrls: input.token.sourceUrls,
    });
    assert.equal(timeline.events.filter((e) => e.kind === "authority").length, 0);
    assert.ok(timeline.unavailable.some((u) => u.includes("Neither authority state could be verified")));
  });
});

describe("reconstruction: measured vs interpretation", () => {
  it("keeps interpretations in a separate list, linked to measured events", () => {
    const input = makeInput();
    const base = Date.now();
    const timeline = reconstructTimeline({
      // Price +34% on the last day, volume 4x median the same day.
      chart: chartFromPrices([1.0, 1.02, 1.01, 1.0, 1.34], base),
      volumeSeries: volumeAt(base, [100_000, 100_000, 100_000, 100_000, 100_000, 100_000, 100_000, 400_000]),
      liquiditySeries: null,
      pools: null,
      onchain: input.onchain,
      fetchedAt: "2026-12-08T05:00:00.000Z",
      sourceUrls: input.token.sourceUrls,
    });
    assert.equal(timeline.interpretations.length, 1);
    const interp = timeline.interpretations[0];
    assert.ok(interp.id.startsWith("interp-coincident-spike-"));
    assert.equal(interp.basedOn.length, 2);
    // Every basedOn id names a real measured event.
    for (const id of interp.basedOn) {
      assert.ok(timeline.events.some((e) => e.id === id), `basedOn ${id} must name a measured event`);
    }
    assert.ok(interp.doesNotEstablish.includes("What caused the move"));
    // Measured events carry no interpretation fields.
    for (const event of timeline.events) {
      assert.ok(!("basedOn" in event));
      assert.ok(!("doesNotEstablish" in event));
    }
  });

  it("adds a thin-rally interpretation when price rises as liquidity falls", () => {
    const input = makeInput();
    const base = Date.now();
    const timeline = reconstructTimeline({
      chart: chartFromPrices([1.0, 1.0, 1.0, 1.0, 1.35], base),
      volumeSeries: flatVolumeSeries(),
      liquiditySeries: volumeAt(base, [10_000_000, 9_800_000, 9_500_000, 9_200_000, 6_000_000]),
      pools: null,
      onchain: input.onchain,
      fetchedAt: "2026-12-08T05:00:00.000Z",
      sourceUrls: input.token.sourceUrls,
    });
    const thin = timeline.interpretations.filter((i) => i.id.startsWith("interp-thin-rally-"));
    assert.equal(thin.length, 1);
    assert.ok(thin[0].doesNotEstablish.includes("not a verdict on intent"));
  });

  it("produces no interpretations when nothing coincides", () => {
    const input = makeInput();
    const timeline = reconstructTimeline({
      chart: chartFromPrices([1.0, 1.0, 1.0, 1.0, 1.0]),
      volumeSeries: flatVolumeSeries(),
      liquiditySeries: dailySeries([10_000_000, 10_000_000, 10_000_000, 10_000_000, 10_000_000]),
      pools: null,
      onchain: input.onchain,
      fetchedAt: "2026-12-08T05:00:00.000Z",
      sourceUrls: input.token.sourceUrls,
    });
    assert.deepEqual(timeline.interpretations, []);
  });
});

describe("reconstruction: coverage and gaps", () => {
  it("reports when historical coverage begins and marks gaps explicitly", () => {
    const input = makeInput();
    const now = Date.now();
    const chart = [
      { t: now - 6 * DAY, price: 1.0 },
      { t: now - 5 * DAY, price: 1.0 },
      // 4-day gap: no observation between day -5 and day -1.
      { t: now - 1 * DAY, price: 1.0 },
      { t: now, price: 1.0 },
    ];
    const timeline = reconstructTimeline({
      chart,
      volumeSeries: flatVolumeSeries(),
      liquiditySeries: null,
      pools: null,
      onchain: input.onchain,
      fetchedAt: "2026-12-08T05:00:00.000Z",
      sourceUrls: input.token.sourceUrls,
    });
    assert.equal(timeline.coverageStart, now - 7 * DAY); // volume series starts a day before the chart
    assert.equal(timeline.coverageEnd, now);
    const priceGaps = timeline.gaps.filter((g) => g.series === "price");
    assert.equal(priceGaps.length, 1);
    assert.equal(priceGaps[0].from, now - 5 * DAY);
    assert.equal(priceGaps[0].to, now - 1 * DAY);
    assert.ok(priceGaps[0].reason.includes("timeline is silent there, not flat"));
  });

  it("says holder changes need snapshots that do not exist", () => {
    const input = makeInput();
    const timeline = reconstructTimeline({
      chart: chartFromPrices([1.0, 1.0, 1.0]),
      volumeSeries: flatVolumeSeries(),
      liquiditySeries: null,
      pools: null,
      onchain: input.onchain,
      fetchedAt: "2026-12-08T05:00:00.000Z",
      sourceUrls: input.token.sourceUrls,
    });
    assert.equal(timeline.events.filter((e) => e.kind === "holder").length, 0);
    assert.ok(
      timeline.unavailable.some((u) =>
        u.includes("No historical holder snapshots were available"),
      ),
    );
  });

  it("handles empty input honestly", () => {
    const timeline = reconstructTimeline({
      chart: [],
      volumeSeries: null,
      liquiditySeries: null,
      pools: null,
      onchain: baseOnchain({
        topHolders: [],
        mintAuthorityState: { status: "unknown", reason: "RPC failed." },
        freezeAuthorityState: { status: "unknown", reason: "RPC failed." },
      }),
      fetchedAt: "2026-12-08T05:00:00.000Z",
      sourceUrls: {},
    });
    assert.deepEqual(timeline.events, []);
    assert.deepEqual(timeline.interpretations, []);
    assert.equal(timeline.coverageStart, null);
    assert.equal(timeline.coverageEnd, null);
    assert.ok(timeline.unavailable.length >= 3);
  });

  it("is deterministic", () => {
    const input = makeInput();
    const args = {
      chart: chartFromPrices([1.0, 1.02, 1.01, 1.35, 1.33]),
      volumeSeries: flatVolumeSeries(400_000),
      liquiditySeries: dailySeries([10_000_000, 9_800_000, 9_500_000, 6_000_000, 5_800_000]),
      pools: null as null,
      onchain: input.onchain,
      fetchedAt: "2026-12-08T05:00:00.000Z",
      sourceUrls: input.token.sourceUrls,
    };
    assert.deepEqual(reconstructTimeline(args), reconstructTimeline(args));
  });
});
