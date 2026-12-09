import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  BURN_ADDRESS,
  compareConcentration,
  KNOWN_AMM_PROGRAMS,
  labelHolderAddress,
  trackConcentrationChange,
} from "../src/lib/concentration";
import { baseOnchain } from "./fixtures";

const RAYDIUM_AMM = "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8";
const ORCA_WHIRLPOOL = "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc";
const POOL_A = "PoolA111111111111111111111111111111111111";

describe("concentration: evidence-backed labels", () => {
  it("labels the burn address and only the burn address by constant", () => {
    assert.equal(BURN_ADDRESS, "1nc1nerator11111111111111111111111111111111");
    const label = labelHolderAddress(BURN_ADDRESS);
    assert.equal(label.kind, "burn");
    assert.ok(label.label.includes("Burn address"));
    assert.ok(label.evidence.includes("incinerator"));
  });

  it("labels a token account owned by a known AMM program as a pool vault", () => {
    const label = labelHolderAddress("VaultAcct11111111111111111111111111111111", {
      accountOwner: RAYDIUM_AMM,
    });
    assert.equal(label.kind, "pool-vault");
    assert.ok(label.label.includes("Raydium AMM v4"));
    assert.ok(label.evidence.includes(RAYDIUM_AMM));
    const orca = labelHolderAddress("VaultAcct22222222222222222222222222222222", {
      accountOwner: ORCA_WHIRLPOOL,
    });
    assert.equal(orca.kind, "pool-vault");
    assert.ok(orca.label.includes("Orca Whirlpool"));
  });

  it("labels a pool account from the supplied pool data", () => {
    const label = labelHolderAddress(POOL_A, {
      pools: [{ poolAddress: POOL_A, dexId: "raydium", reserveUsd: 2_000_000, feePct: 0.25 }],
    });
    assert.equal(label.kind, "pool-vault");
    assert.ok(label.label.includes("Liquidity pool account"));
    assert.ok(label.evidence.includes(POOL_A));
  });

  it("labels a token account whose owner is a pool account in the pool data", () => {
    const label = labelHolderAddress("VaultAcct33333333333333333333333333333333", {
      accountOwner: POOL_A,
      pools: [{ poolAddress: POOL_A, dexId: "raydium", reserveUsd: 2_000_000, feePct: 0.25 }],
    });
    assert.equal(label.kind, "pool-vault");
    assert.ok(label.label.includes("Pool vault"));
  });

  it("leaves an ordinary wallet unlabelled — never guesses exchange or team", () => {
    const label = labelHolderAddress("Wallet1111111111111111111111111111111111");
    assert.equal(label.kind, "unlabelled");
    assert.equal(label.label, "Unlabelled");
    assert.ok(label.evidence.includes("not labelled as an exchange"));
  });

  it("leaves a token account with an unknown owner unlabelled", () => {
    const label = labelHolderAddress("Acct111111111111111111111111111111111111", {
      accountOwner: "SomeWallet111111111111111111111111111111",
    });
    assert.equal(label.kind, "unlabelled");
  });

  it("the known-program list covers the major Solana AMMs", () => {
    const ids = KNOWN_AMM_PROGRAMS.map((p) => p.programId);
    assert.ok(ids.includes(RAYDIUM_AMM));
    assert.ok(ids.includes(ORCA_WHIRLPOOL));
    assert.ok(ids.includes("LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo"));
  });
});

describe("concentration: owner vs account views", () => {
  function onchainWithBoth() {
    return baseOnchain({
      topHolders: [
        { address: "OwnerA1111111111111111111111111111111111", amount: "300000000000", pct: 30, tokenAccounts: ["AcctA1111111111111111111111111111111111", "AcctB1111111111111111111111111111111111"], attribution: "owner" },
        { address: "OwnerB1111111111111111111111111111111111", amount: "100000000000", pct: 10, tokenAccounts: ["AcctC1111111111111111111111111111111111"], attribution: "owner" },
      ],
      topTokenAccounts: [
        { address: "AcctA1111111111111111111111111111111111", amount: "200000000000", pct: 20, owner: "OwnerA1111111111111111111111111111111111" },
        { address: "AcctB1111111111111111111111111111111111", amount: "100000000000", pct: 10, owner: "OwnerA1111111111111111111111111111111111" },
        { address: "AcctC1111111111111111111111111111111111", amount: "100000000000", pct: 10, owner: "OwnerB1111111111111111111111111111111111" },
      ],
    });
  }

  it("reports owner and account concentration separately", () => {
    const result = compareConcentration(onchainWithBoth());
    assert.equal(result.owner.available, true);
    assert.equal(result.owner.top1Pct, 30);
    assert.equal(result.owner.top5Pct, 40);
    assert.equal(result.account.available, true);
    assert.equal(result.account.top1Pct, 20);
    assert.equal(result.account.top5Pct, 40);
    // One owner holds two accounts: the account top-5 equals the owner
    // top-5 here only because the split owner still totals 30 across
    // two accounts; the views are computed independently either way.
    assert.equal(result.ownerLowerByPoints, 0);
  });

  it("distinguishes the largest owner from the largest account when one owner splits across accounts", () => {
    const onchain = baseOnchain({
      topHolders: [
        { address: "OwnerA1111111111111111111111111111111111", amount: "500000000000", pct: 50, tokenAccounts: ["AcctA1111111111111111111111111111111111", "AcctB1111111111111111111111111111111111", "AcctC1111111111111111111111111111111111", "AcctD1111111111111111111111111111111111", "AcctE1111111111111111111111111111111111", "AcctF1111111111111111111111111111111111"], attribution: "owner" },
      ],
      topTokenAccounts: [
        { address: "AcctA1111111111111111111111111111111111", amount: "100000000000", pct: 10, owner: "OwnerA1111111111111111111111111111111111" },
        { address: "AcctB1111111111111111111111111111111111", amount: "100000000000", pct: 10, owner: "OwnerA1111111111111111111111111111111111" },
        { address: "AcctC1111111111111111111111111111111111", amount: "100000000000", pct: 10, owner: "OwnerA1111111111111111111111111111111111" },
        { address: "AcctD1111111111111111111111111111111111", amount: "100000000000", pct: 10, owner: "OwnerA1111111111111111111111111111111111" },
        { address: "AcctE1111111111111111111111111111111111", amount: "100000000000", pct: 10, owner: "OwnerA1111111111111111111111111111111111" },
        { address: "AcctF1111111111111111111111111111111111", amount: "100000000000", pct: 10, owner: "OwnerA1111111111111111111111111111111111" },
      ],
    });
    const result = compareConcentration(onchain);
    // The largest owner holds 50% across six accounts; the largest
    // single account holds only 10%. The account view understates
    // the largest owner — which is why the two are never conflated.
    assert.equal(result.owner.top1Pct, 50);
    assert.equal(result.account.top1Pct, 10);
    assert.equal(result.owner.top5Pct, 50);
    assert.equal(result.account.top5Pct, 50);
    // The account view's top 5 are all the same owner: the two views
    // disagree about the largest single holder, which is exactly why
    // they are reported separately.
    assert.ok(result.notes.some((n) => n.includes("no shared control is inferred")));
  });

  it("reports the account view unavailable when no raw accounts were returned", () => {
    const result = compareConcentration(baseOnchain());
    assert.equal(result.owner.available, true);
    assert.equal(result.account.available, false);
    assert.ok(result.account.reason?.includes("No account data was available"));
    assert.ok(result.unavailable.some((u) => u.includes("account")));
    assert.equal(result.ownerLowerByPoints, null);
  });

  it("reports both views unavailable when no holder data exists", () => {
    const result = compareConcentration(baseOnchain({ topHolders: [] }));
    assert.equal(result.owner.available, false);
    assert.equal(result.account.available, false);
    assert.equal(result.unavailable.length, 2);
  });

  it("never infers shared control: the notes say so explicitly", () => {
    const result = compareConcentration(baseOnchain());
    assert.ok(
      result.notes.some((n) => n.includes("no shared control is inferred without evidence")),
    );
  });
});

describe("concentration: change tracking", () => {
  it("tracks per-owner changes only when a previous snapshot exists", () => {
    const result = trackConcentrationChange(
      {
        capturedAt: "2026-12-08T05:00:00.000Z",
        topHolders: [
          { address: "OwnerA1111111111111111111111111111111111", amount: "350000000000", pct: 35 },
          { address: "OwnerB1111111111111111111111111111111111", amount: "100000000000", pct: 10 },
        ],
      },
      {
        capturedAt: "2026-12-01T05:00:00.000Z",
        topHolders: [
          { address: "OwnerA1111111111111111111111111111111111", amount: "300000000000", pct: 30 },
          { address: "OwnerB1111111111111111111111111111111111", amount: "100000000000", pct: 10 },
        ],
      },
    );
    assert.equal(result.changed, true);
    assert.equal(result.deltas[0].address, "OwnerA1111111111111111111111111111111111");
    assert.equal(result.deltas[0].changePoints, 5);
    assert.ok(result.basis.includes("2026-12-01"));
  });

  it("reports no change when the snapshots match", () => {
    const snapshot = {
      capturedAt: "2026-12-08T05:00:00.000Z",
      topHolders: [{ address: "OwnerA1111111111111111111111111111111111", amount: "300000000000", pct: 30 }],
    };
    const result = trackConcentrationChange(snapshot, {
      capturedAt: "2026-12-01T05:00:00.000Z",
      topHolders: [{ address: "OwnerA1111111111111111111111111111111111", amount: "300000000000", pct: 30 }],
    });
    assert.equal(result.changed, false);
    assert.deepEqual(result.deltas[0].changePoints, 0);
  });

  it("claims no change without a previous snapshot", () => {
    const result = trackConcentrationChange(
      {
        capturedAt: "2026-12-08T05:00:00.000Z",
        topHolders: [{ address: "OwnerA1111111111111111111111111111111111", amount: "300000000000", pct: 30 }],
      },
      null,
    );
    assert.equal(result.changed, false);
    assert.deepEqual(result.deltas, []);
    assert.ok(result.basis.includes("No historical holder snapshot was available"));
  });
});
