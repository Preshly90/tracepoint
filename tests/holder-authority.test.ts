import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  detectHolderAuthority,
  resolveAuthorityState,
} from "../src/lib/signals/holder-authority";
import { makeInput } from "./fixtures";

describe("holder-authority", () => {
  it("reports info when mint authority is revoked", () => {
    const { findings } = detectHolderAuthority(makeInput());
    assert.ok(findings.some((f) => f.id === "auth-mint-revoked" && f.severity === "info"));
  });

  it("flags an active mint authority as high", () => {
    const { findings } = detectHolderAuthority(
      makeInput({}, { mintAuthority: "MintAuth11111111111111111111111111111111" }),
    );
    const f = findings.find((x) => x.id === "auth-mint-active");
    assert.ok(f && f.severity === "high");
    assert.ok(f.uncertainty.includes("not proof of misuse"));
  });

  it("flags an active freeze authority as watch", () => {
    const { findings } = detectHolderAuthority(
      makeInput({}, { freezeAuthority: "FreezeAuth11111111111111111111111111111" }),
    );
    assert.ok(findings.some((f) => f.id === "auth-freeze-active" && f.severity === "watch"));
  });

  it("flags a single holder over 30% as high", () => {
    const { findings } = detectHolderAuthority(
      makeInput(
        {},
        {
          topHolders: [
            { address: "Whale11111111111111111111111111111111111", amount: "3400000000000", pct: 34 },
            { address: "HolderB1111111111111111111111111111111111", amount: "100000000000", pct: 1 },
          ],
        },
      ),
    );
    assert.ok(findings.some((f) => f.id === "holders-top1-extreme" && f.severity === "high"));
  });

  it("flags top-5 concentration over 70% as high", () => {
    const { findings } = detectHolderAuthority(
      makeInput(
        {},
        {
          topHolders: [
            { address: "H111111111111111111111111111111111111111", amount: "1", pct: 20 },
            { address: "H211111111111111111111111111111111111111", amount: "1", pct: 18 },
            { address: "H311111111111111111111111111111111111111", amount: "1", pct: 15 },
            { address: "H411111111111111111111111111111111111111", amount: "1", pct: 12 },
            { address: "H511111111111111111111111111111111111111", amount: "1", pct: 10 },
          ],
        },
      ),
    );
    // top1 20% → watch; top5 75% → high
    assert.ok(findings.some((f) => f.id === "holders-top5-extreme" && f.severity === "high"));
    assert.ok(findings.some((f) => f.id === "holders-top1-high" && f.severity === "watch"));
  });

  it("omits the concentration check and says why when no holders are listed", () => {
    const { findings, unavailable } = detectHolderAuthority(makeInput({}, { topHolders: [] }));
    assert.ok(!findings.some((f) => f.id.startsWith("holders-")));
    assert.ok(unavailable.some((u) => u.includes("No holder data was available")));
  });

  it("is deterministic", () => {
    const input = makeInput({}, { mintAuthority: "MintAuth11111111111111111111111111111111" });
    assert.deepEqual(detectHolderAuthority(input), detectHolderAuthority(input));
  });

  it("never reports an unknown mint authority as revoked", () => {
    const { findings, unavailable, ran } = detectHolderAuthority(
      makeInput(
        {},
        {
          mintAuthorityState: { status: "unknown", reason: "Solana RPC failed." },
          freezeAuthorityState: { status: "revoked" },
        },
      ),
    );
    assert.ok(!findings.some((f) => f.id === "auth-mint-revoked"));
    assert.ok(!findings.some((f) => f.id === "auth-mint-active"));
    assert.ok(
      unavailable.some((u) => u.includes("Mint authority state could not be verified")),
      "expected an unavailable reason for the mint authority",
    );
    // Freeze state is known, so the family still ran.
    assert.equal(ran, true);
  });

  it("never reports an unknown freeze authority as revoked or active", () => {
    const { findings, unavailable } = detectHolderAuthority(
      makeInput(
        {},
        {
          freezeAuthorityState: { status: "unknown", reason: "Not fetched." },
        },
      ),
    );
    assert.ok(!findings.some((f) => f.id === "auth-freeze-active"));
    assert.ok(
      unavailable.some((u) => u.includes("Freeze authority state could not be verified")),
    );
  });

  it("marks the check as not run when both authorities are unknown and no holders exist", () => {
    const { findings, unavailable, ran, checkId } = detectHolderAuthority(
      makeInput(
        {},
        {
          mintAuthorityState: { status: "unknown", reason: "RPC failed." },
          freezeAuthorityState: { status: "unknown", reason: "RPC failed." },
          topHolders: [],
        },
      ),
    );
    assert.equal(checkId, "holder-authority");
    assert.equal(ran, false);
    assert.equal(findings.length, 0);
    assert.ok(unavailable.length >= 2);
  });

  it("resolveAuthorityState: legacy null is unknown, never revoked", () => {
    const state = resolveAuthorityState(undefined, null);
    assert.equal(state.status, "unknown");
    const active = resolveAuthorityState(undefined, "MintAuth11111111111111111111111111111111");
    assert.equal(active.status, "active");
    if (active.status === "active") {
      assert.equal(active.address, "MintAuth11111111111111111111111111111111");
    }
    const explicit = resolveAuthorityState(
      { status: "revoked" },
      "MintAuth11111111111111111111111111111111",
    );
    assert.equal(explicit.status, "revoked");
  });

  it("words an unattributed top holder as a token account, not a wallet", () => {
    const { findings } = detectHolderAuthority(
      makeInput(
        {},
        {
          topHolders: [
            { address: "Acct111111111111111111111111111111111111", amount: "3400000000000", pct: 34, attribution: "unattributed" },
            { address: "HolderB1111111111111111111111111111111111", amount: "100000000000", pct: 1, attribution: "owner" },
          ],
        },
      ),
    );
    const f = findings.find((x) => x.id === "holders-top1-extreme");
    assert.ok(f);
    assert.ok(f.summary.includes("token account"), f.summary);
    assert.ok(f.summary.includes("could not be resolved"));
  });

  it("words a resolved-owner top holder as a wallet", () => {
    const { findings } = detectHolderAuthority(
      makeInput(
        {},
        {
          topHolders: [
            { address: "Whale11111111111111111111111111111111111", amount: "3400000000000", pct: 34, attribution: "owner" },
            { address: "HolderB1111111111111111111111111111111111", amount: "100000000000", pct: 1, attribution: "owner" },
          ],
        },
      ),
    );
    const f = findings.find((x) => x.id === "holders-top1-extreme");
    assert.ok(f);
    assert.ok(f.summary.includes("single wallet holds"));
  });
});
