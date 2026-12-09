import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  analyseMigration,
  LIQUIDITY_HISTORY_UNAVAILABLE_REASON,
} from "../src/lib/migration";
import { poolSnapshot } from "./fixtures";

const DAY_MS = 86_400_000;
// One shared base time: the shared dailySeries() fixture stamps each
// call with its own Date.now(), so two pools built from separate calls
// would never share a timestamp and the aligned window would be empty.
const BASE = Date.now();
function alignedSeries(values: number[]) {
  return values.map((value, i) => ({
    t: BASE - (values.length - 1 - i) * DAY_MS,
    value,
  }));
}

const POOL_A = "PoolA111111111111111111111111111111111111";
const POOL_B = "PoolB111111111111111111111111111111111111";
const POOL_C = "PoolC111111111111111111111111111111111111";

describe("migration: single-pool dependence", () => {
  it("flags a pool handling 90% of volume as a dependence", () => {
    const result = analyseMigration([
      poolSnapshot({
        poolAddress: POOL_A,
        volumeSeries: alignedSeries([100_000, 100_000, 100_000, 100_000, 100_000, 100_000, 100_000, 100_000]),
      }),
      poolSnapshot({
        poolAddress: POOL_B,
        dexId: "orca",
        volumeSeries: alignedSeries([10_000, 10_000, 10_000, 10_000, 10_000, 10_000, 10_000, 10_000]),
      }),
    ]);
    assert.equal(result.singlePoolDependence.dependent, true);
    assert.equal(result.singlePoolDependence.poolAddress, POOL_A);
    assert.ok((result.singlePoolDependence.sharePct ?? 0) > 90);
    assert.equal(result.singlePoolDependence.increasing, false);
    assert.equal(result.migration.claimed, false);
  });

  it("flags increasing dependence when the dominant share rises", () => {
    const result = analyseMigration([
      poolSnapshot({
        poolAddress: POOL_A,
        volumeSeries: alignedSeries([50_000, 55_000, 60_000, 70_000, 80_000, 90_000, 95_000, 100_000]),
      }),
      poolSnapshot({
        poolAddress: POOL_B,
        dexId: "orca",
        volumeSeries: alignedSeries([50_000, 45_000, 40_000, 35_000, 30_000, 25_000, 20_000, 10_000]),
      }),
    ]);
    // A: 50% -> 90.9% of volume.
    assert.equal(result.singlePoolDependence.dependent, true);
    assert.equal(result.singlePoolDependence.increasing, true);
    assert.ok((result.singlePoolDependence.shareChangePoints ?? 0) > 10);
  });

  it("does not flag dependence when volume is spread", () => {
    const result = analyseMigration([
      poolSnapshot({
        poolAddress: POOL_A,
        volumeSeries: alignedSeries([50_000, 50_000, 50_000, 50_000, 50_000, 50_000, 50_000, 50_000]),
      }),
      poolSnapshot({
        poolAddress: POOL_B,
        dexId: "orca",
        volumeSeries: alignedSeries([50_000, 50_000, 50_000, 50_000, 50_000, 50_000, 50_000, 50_000]),
      }),
    ]);
    assert.equal(result.singlePoolDependence.dependent, false);
    assert.ok((result.singlePoolDependence.sharePct ?? 0) < 70);
  });
});

describe("migration: dominant-pool deterioration", () => {
  it("flags a previously dominant pool that loses most of its share", () => {
    const result = analyseMigration([
      poolSnapshot({
        poolAddress: POOL_A,
        volumeSeries: alignedSeries([100_000, 95_000, 90_000, 80_000, 70_000, 60_000, 50_000, 40_000]),
      }),
      poolSnapshot({
        poolAddress: POOL_B,
        dexId: "orca",
        volumeSeries: alignedSeries([10_000, 15_000, 20_000, 30_000, 40_000, 50_000, 60_000, 70_000]),
      }),
    ]);
    assert.equal(result.dominantPoolDeterioration.deteriorated, true);
    assert.equal(result.dominantPoolDeterioration.poolAddress, POOL_A);
    assert.ok((result.dominantPoolDeterioration.startSharePct ?? 0) > 90);
    assert.ok((result.dominantPoolDeterioration.latestSharePct ?? 0) < 40);
  });

  it("does not flag deterioration when the dominant pool holds its share", () => {
    const result = analyseMigration([
      poolSnapshot({
        poolAddress: POOL_A,
        volumeSeries: alignedSeries([100_000, 100_000, 100_000, 100_000, 100_000, 100_000, 100_000, 100_000]),
      }),
      poolSnapshot({
        poolAddress: POOL_B,
        dexId: "orca",
        volumeSeries: alignedSeries([10_000, 10_000, 10_000, 10_000, 10_000, 10_000, 10_000, 10_000]),
      }),
    ]);
    assert.equal(result.dominantPoolDeterioration.deteriorated, false);
    assert.equal(result.dominantPoolDeterioration.poolAddress, POOL_A);
  });
});

describe("migration: activity-shift claims", () => {
  function shiftPools() {
    return [
      poolSnapshot({
        poolAddress: POOL_A,
        volumeSeries: alignedSeries([100_000, 95_000, 90_000, 80_000, 70_000, 60_000, 50_000, 40_000]),
      }),
      poolSnapshot({
        poolAddress: POOL_B,
        dexId: "orca",
        volumeSeries: alignedSeries([10_000, 15_000, 20_000, 30_000, 40_000, 50_000, 60_000, 70_000]),
      }),
    ];
  }

  it("claims an activity shift when one pool's fall is matched by another's rise", () => {
    const result = analyseMigration(shiftPools());
    assert.equal(result.migration.claimed, true);
    assert.equal(result.migration.fromPool, POOL_A);
    assert.equal(result.migration.toPool, POOL_B);
    assert.ok((result.migration.sharePointsMoved ?? 0) > 50);
    // The claim is about activity, never about reserves moving.
    assert.ok(result.migration.basis.includes("ACTIVITY"));
    assert.ok(result.migration.basis.includes("not an observed liquidity migration"));
    // Inferred flows are labelled as inferred, not observed transfers.
    assert.equal(result.flows.length, 1);
    assert.equal(result.flows[0].fromPool, POOL_A);
    assert.equal(result.flows[0].toPool, POOL_B);
    assert.ok(result.flows[0].basis.includes("not an observed transfer"));
  });

  it("does not claim migration when activity collapses instead of moving", () => {
    const result = analyseMigration([
      poolSnapshot({
        poolAddress: POOL_A,
        volumeSeries: alignedSeries([100_000, 100_000, 100_000, 100_000, 100_000, 100_000, 100_000, 10_000]),
      }),
      poolSnapshot({
        poolAddress: POOL_B,
        dexId: "orca",
        volumeSeries: alignedSeries([10_000, 10_000, 10_000, 10_000, 10_000, 10_000, 10_000, 10_000]),
      }),
    ]);
    // Total volume fell to ~18% of its start level: activity shrank, not moved.
    assert.equal(result.migration.claimed, false);
    assert.ok(result.migration.basis.includes("shrank rather than moved"));
  });

  it("does not claim migration when one pool falls but no pool gains materially", () => {
    const result = analyseMigration([
      poolSnapshot({
        poolAddress: POOL_A,
        volumeSeries: alignedSeries([100_000, 90_000, 80_000, 70_000, 60_000, 50_000, 45_000, 40_000]),
      }),
      poolSnapshot({ poolAddress: POOL_B, dexId: "orca", volumeSeries: alignedSeries([10_000, 11_000, 12_000, 13_000, 14_000, 15_000, 15_500, 16_000]) }),
      poolSnapshot({ poolAddress: POOL_C, dexId: "meteora", volumeSeries: alignedSeries([10_000, 11_000, 12_000, 13_000, 14_000, 15_000, 15_500, 16_000]) }),
      poolSnapshot({ poolAddress: "PoolD111111111111111111111111111111111111", dexId: "raydium", volumeSeries: alignedSeries([10_000, 11_000, 12_000, 13_000, 14_000, 15_000, 15_500, 16_000]) }),
      poolSnapshot({ poolAddress: "PoolE111111111111111111111111111111111111", dexId: "raydium", volumeSeries: alignedSeries([10_000, 11_000, 12_000, 13_000, 14_000, 15_000, 15_500, 16_000]) }),
      poolSnapshot({ poolAddress: "PoolF111111111111111111111111111111111111", dexId: "raydium", volumeSeries: alignedSeries([10_000, 11_000, 12_000, 13_000, 14_000, 15_000, 15_500, 16_000]) }),
    ]);
    // A lost ~33 points; each other pool gained ~6.7 points — none gained 15+.
    assert.equal(result.migration.claimed, false);
    assert.ok(result.migration.basis.includes("did not demonstrably move elsewhere"));
  });

  it("does not claim migration on a short window", () => {
    const result = analyseMigration([
      poolSnapshot({
        poolAddress: POOL_A,
        volumeSeries: alignedSeries([100_000, 80_000, 60_000, 40_000]),
      }),
      poolSnapshot({
        poolAddress: POOL_B,
        dexId: "orca",
        volumeSeries: alignedSeries([10_000, 30_000, 50_000, 70_000]),
      }),
    ]);
    assert.equal(result.migration.claimed, false);
    assert.ok(result.migration.basis.includes("minimum 5"));
  });
});

describe("migration: missing-data honesty", () => {
  it("says liquidity history is unavailable and never invents it", () => {
    const result = analyseMigration([
      poolSnapshot({
        poolAddress: POOL_A,
        volumeSeries: alignedSeries([100_000, 100_000, 100_000, 100_000, 100_000, 100_000, 100_000, 100_000]),
      }),
      poolSnapshot({
        poolAddress: POOL_B,
        dexId: "orca",
        volumeSeries: alignedSeries([10_000, 10_000, 10_000, 10_000, 10_000, 10_000, 10_000, 10_000]),
      }),
    ]);
    assert.equal(result.coverage.liquidityHistoryAvailable, false);
    assert.equal(result.coverage.liquidityHistoryReason, LIQUIDITY_HISTORY_UNAVAILABLE_REASON);
    assert.ok(result.coverage.liquidityHistoryReason.includes("no historical liquidity series"));
    // Current reserves are snapshots, still reported.
    assert.equal(result.pools[0].reserveUsd, 2_000_000);
    assert.equal(result.coverage.alignedPoints, 8);
  });

  it("reports no pools honestly", () => {
    const result = analyseMigration([]);
    assert.equal(result.migration.claimed, false);
    assert.deepEqual(result.timeline, []);
    assert.ok(result.unavailable.some((u) => u.includes("No pool data")));
  });

  it("reports pools without volume history honestly", () => {
    const result = analyseMigration([
      poolSnapshot({ poolAddress: POOL_A, volumeSeries: undefined }),
      poolSnapshot({ poolAddress: POOL_B, dexId: "orca", volumeSeries: undefined }),
    ]);
    assert.deepEqual(result.timeline, []);
    assert.equal(result.migration.claimed, false);
    assert.ok(result.unavailable.some((u) => u.includes("No pool reported a volume history")));
    assert.equal(result.pools[0].trend, "insufficient-data");
  });

  it("lists gaps and excludes the missing day from the aligned window", () => {
    const full = alignedSeries([100_000, 100_000, 100_000, 100_000, 100_000, 100_000, 100_000, 100_000]);
    const missingOne = full.filter((_, i) => i !== 2);
    const result = analyseMigration([
      poolSnapshot({ poolAddress: POOL_A, volumeSeries: full }),
      poolSnapshot({ poolAddress: POOL_B, dexId: "orca", volumeSeries: missingOne }),
    ]);
    assert.equal(result.coverage.alignedPoints, 7);
    assert.equal(result.timeline.length, 7);
    assert.equal(result.coverage.gaps.length, 1);
    assert.equal(result.coverage.gaps[0].poolAddress, POOL_B);
    assert.equal(result.coverage.gaps[0].t, full[2].t);
    assert.ok(result.coverage.gaps[0].reason.includes("not treated as zero volume"));
  });

  it("reports no aligned window when histories do not overlap", () => {
    const now = Date.now();
    const day = 86_400_000;
    const early = Array.from({ length: 4 }, (_, i) => ({ t: now - (11 - i) * day, value: 100_000 }));
    const late = Array.from({ length: 4 }, (_, i) => ({ t: now - (3 - i) * day, value: 100_000 }));
    const result = analyseMigration([
      poolSnapshot({ poolAddress: POOL_A, volumeSeries: early }),
      poolSnapshot({ poolAddress: POOL_B, dexId: "orca", volumeSeries: late }),
    ]);
    assert.equal(result.coverage.alignedPoints, 0);
    assert.equal(result.migration.claimed, false);
    assert.ok(result.unavailable.some((u) => u.includes("No day was reported by every pool")));
  });

  it("is deterministic", () => {
    const pools = [
      poolSnapshot({
        poolAddress: POOL_A,
        volumeSeries: alignedSeries([100_000, 95_000, 90_000, 80_000, 70_000, 60_000, 50_000, 40_000]),
      }),
      poolSnapshot({
        poolAddress: POOL_B,
        dexId: "orca",
        volumeSeries: alignedSeries([10_000, 15_000, 20_000, 30_000, 40_000, 50_000, 60_000, 70_000]),
      }),
    ];
    assert.deepEqual(analyseMigration(pools), analyseMigration(pools));
  });
});
