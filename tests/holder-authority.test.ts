import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { detectHolderAuthority } from "../src/lib/signals/holder-authority";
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
});
