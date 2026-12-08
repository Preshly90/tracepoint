import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import bs58 from "bs58";
import { PublicKey, TransactionInstruction } from "@solana/web3.js";
import {
  MEMO_PROGRAM_ID,
  buildMemoInstruction,
  canonicalJson,
  extractMemo,
  extractMemos,
  fingerprintMemo,
  isFingerprint,
  sha256Hex,
  verifyAgainstTransaction,
} from "../src/lib/proof";

/** A small but realistic memo, in two different key orders. */
const MEMO_A = {
  version: 1,
  token: "So11111111111111111111111111111111111111112",
  ticker: "SOL",
  generatedAt: "2026-12-08T05:30:00.000Z",
  verdict: "No red flags in the sampled data.",
  confidence: 0.72,
  summary: "Liquidity looks adequate; holder concentration is moderate.",
  signals: [
    {
      id: "liquidity-depth",
      label: "Liquidity depth adequate",
      confidence: 0.8,
      sources: ["coingecko:market"],
    },
  ],
  evidence: [
    {
      source: "CoinGecko",
      url: "https://pro-api.coingecko.com/api/v3/coins/solana",
      capturedAt: "2026-12-08T05:29:00.000Z",
    },
  ],
};

const MEMO_B_SHUFFLED = {
  evidence: [
    {
      capturedAt: "2026-12-08T05:29:00.000Z",
      url: "https://pro-api.coingecko.com/api/v3/coins/solana",
      source: "CoinGecko",
    },
  ],
  signals: [
    {
      sources: ["coingecko:market"],
      confidence: 0.8,
      label: "Liquidity depth adequate",
      id: "liquidity-depth",
    },
  ],
  summary: "Liquidity looks adequate; holder concentration is moderate.",
  confidence: 0.72,
  verdict: "No red flags in the sampled data.",
  generatedAt: "2026-12-08T05:30:00.000Z",
  ticker: "SOL",
  token: "So11111111111111111111111111111111111111112",
  version: 1,
};

describe("canonicalise", () => {
  it("sorts keys recursively and preserves array order", () => {
    assert.equal(
      canonicalJson({ b: 1, a: { d: 4, c: 3 }, arr: [{ z: 1, y: 2 }] }),
      '{"a":{"c":3,"d":4},"arr":[{"y":2,"z":1}],"b":1}',
    );
  });

  it("drops undefined values and nulls non-finite numbers like JSON.stringify", () => {
    assert.equal(canonicalJson({ a: undefined, b: NaN, c: Infinity, d: 1 }), '{"b":null,"c":null,"d":1}');
    assert.equal(canonicalJson([undefined, 1]), "[null,1]");
  });

  it("produces identical canonical JSON for shuffled key order", () => {
    assert.equal(canonicalJson(MEMO_A), canonicalJson(MEMO_B_SHUFFLED));
  });
});

describe("sha256Hex / fingerprintMemo", () => {
  it("matches Node crypto on a known vector", async () => {
    // Standard SHA-256 test vector: sha256("abc").
    const input = new TextEncoder().encode("abc");
    const expected = createHash("sha256").update(input).digest("hex");
    assert.equal(
      expected,
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    assert.equal(await sha256Hex(input), expected);
  });

  it("matches Node crypto on the canonical memo bytes", async () => {
    const expected = createHash("sha256")
      .update(canonicalJson(MEMO_A), "utf8")
      .digest("hex");
    assert.equal(await fingerprintMemo(MEMO_A), expected);
    assert.ok(isFingerprint(expected));
  });

  it("is stable under key-order shuffling", async () => {
    assert.equal(await fingerprintMemo(MEMO_A), await fingerprintMemo(MEMO_B_SHUFFLED));
  });

  it("changes when memo content changes", async () => {
    const other = { ...MEMO_A, confidence: 0.71 };
    assert.notEqual(await fingerprintMemo(MEMO_A), await fingerprintMemo(other));
  });
});

describe("buildMemoInstruction", () => {
  it("builds a Memo-program instruction carrying the fingerprint", async () => {
    const fp = await fingerprintMemo(MEMO_A);
    const ix = buildMemoInstruction(fp);
    assert.ok(ix.programId.equals(MEMO_PROGRAM_ID));
    assert.equal(Buffer.from(ix.data).toString("utf8"), fp);
    assert.equal(ix.keys.length, 0);
  });

  it("rejects a non-fingerprint payload", () => {
    assert.throws(() => buildMemoInstruction("not-a-fingerprint"), /64 lowercase hex/);
  });
});

describe("extractMemo", () => {
  const FP = "a".repeat(64);

  it("extracts a memo from a legacy transaction fixture", () => {
    const memoIx = new TransactionInstruction({
      keys: [],
      programId: MEMO_PROGRAM_ID,
      data: Buffer.from(FP, "utf8"),
    });
    // Legacy Message shape: instruction data is base58.
    const fixture = {
      transaction: {
        message: {
          accountKeys: [new PublicKey("11111111111111111111111111111111"), MEMO_PROGRAM_ID],
          instructions: [
            {
              programIdIndex: 1,
              accounts: [],
              data: bs58.encode(memoIx.data),
            },
          ],
          recentBlockhash: "11111111111111111111111111111111",
        },
      },
      meta: { logMessages: [`Program log: Memo (len 64): "${FP}"`] },
    } as never;
    assert.deepEqual(extractMemos(fixture), [FP]);
    assert.equal(extractMemo(fixture), FP);
  });

  it("extracts a memo from a versioned transaction fixture", () => {
    const fixture = {
      transaction: {
        message: {
          staticAccountKeys: [new PublicKey("11111111111111111111111111111111"), MEMO_PROGRAM_ID],
          compiledInstructions: [
            {
              programIdIndex: 1,
              accountKeyIndexes: [],
              data: Buffer.from(FP, "utf8"),
            },
          ],
        },
      },
      meta: { logMessages: [] },
    } as never;
    assert.equal(extractMemo(fixture), FP);
  });

  it("falls back to log lines when instruction data is absent", () => {
    const fixture = {
      transaction: { message: { accountKeys: [], instructions: [] } },
      meta: { logMessages: [`Program log: Memo (len 64): "${FP}"`] },
    } as never;
    assert.equal(extractMemo(fixture), FP);
  });

  it("returns null when there is no memo", () => {
    const fixture = {
      transaction: { message: { accountKeys: [], instructions: [] } },
      meta: { logMessages: ["Program log: done"] },
    } as never;
    assert.equal(extractMemo(fixture), null);
    assert.equal(extractMemo(null), null);
    assert.equal(extractMemo(undefined), null);
  });
});

describe("verifyAgainstTransaction", () => {
  const FP = "b".repeat(64);

  function fixtureWithMemo(memo: string) {
    return {
      transaction: {
        message: {
          staticAccountKeys: [new PublicKey("11111111111111111111111111111111"), MEMO_PROGRAM_ID],
          compiledInstructions: [
            { programIdIndex: 1, accountKeyIndexes: [], data: Buffer.from(memo, "utf8") },
          ],
        },
      },
      meta: { logMessages: [] },
    } as never;
  }

  it("matches when the on-chain memo equals the expected fingerprint", () => {
    const r = verifyAgainstTransaction(fixtureWithMemo(FP), FP);
    assert.equal(r.match, true);
    assert.equal(r.txFound, true);
    assert.equal(r.memoFound, true);
    assert.equal(r.onChainMemo, FP);
  });

  it("mismatches when the on-chain memo differs", () => {
    const r = verifyAgainstTransaction(fixtureWithMemo("c".repeat(64)), FP);
    assert.equal(r.match, false);
    assert.equal(r.txFound, true);
    assert.equal(r.memoFound, true);
  });

  it("reports tx not found honestly", () => {
    const r = verifyAgainstTransaction(null, FP);
    assert.equal(r.match, false);
    assert.equal(r.txFound, false);
    assert.equal(r.memoFound, false);
  });

  it("reports a transaction with no memo honestly", () => {
    const r = verifyAgainstTransaction(
      { transaction: { message: { accountKeys: [], instructions: [] } }, meta: { logMessages: [] } } as never,
      FP,
    );
    assert.equal(r.match, false);
    assert.equal(r.txFound, true);
    assert.equal(r.memoFound, false);
  });

  it("flags a memo object that recomputes to a different fingerprint", () => {
    const r = verifyAgainstTransaction(fixtureWithMemo(FP), FP, "d".repeat(64));
    assert.equal(r.match, true);
    assert.match(r.detail, /recomputes to a different fingerprint/);
  });
});
