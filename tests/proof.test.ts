import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import bs58 from "bs58";
import { PublicKey, TransactionInstruction } from "@solana/web3.js";
import {
  MEMO_PROGRAM_ID,
  buildMemoInstruction,
  canonicalJson,
  canonicalise,
  decodeInstructionData,
  extractMemo,
  extractMemos,
  fingerprintMemo,
  isFingerprint,
  isMemoProgramId,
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

// ── Spec §8 proof-verification matrix: realistic RPC fixtures ──────────

describe("decodeInstructionData (spec §2 P0)", () => {
  const FP = "a".repeat(64);
  const bytes = Buffer.from(FP, "utf8");

  it("decodes a base58 string", () => {
    assert.deepEqual(Buffer.from(decodeInstructionData(bs58.encode(bytes)) ?? []), bytes);
  });

  it("passes a Uint8Array through unchanged", () => {
    const arr = new Uint8Array(bytes);
    assert.deepEqual(Buffer.from(decodeInstructionData(arr) ?? []), bytes);
  });

  it("converts a JSON number array to bytes", () => {
    assert.deepEqual(Buffer.from(decodeInstructionData(Array.from(bytes)) ?? []), bytes);
  });

  it("decodes a base64 string (encoding: base64 responses)", () => {
    assert.deepEqual(
      Buffer.from(decodeInstructionData(bytes.toString("base64")) ?? []),
      bytes,
    );
  });

  it("returns null for undecodable data instead of throwing", () => {
    assert.equal(decodeInstructionData("not base58!!!"), null);
    assert.equal(decodeInstructionData(""), null);
    assert.equal(decodeInstructionData([256, -1, 1.5]), null);
    assert.equal(decodeInstructionData(42), null);
    assert.equal(decodeInstructionData(null), null);
  });
});

describe("isMemoProgramId", () => {
  it("accepts a PublicKey and a base58 string for the Memo program", () => {
    assert.equal(isMemoProgramId(MEMO_PROGRAM_ID), true);
    assert.equal(isMemoProgramId(MEMO_PROGRAM_ID.toBase58()), true);
    assert.equal(isMemoProgramId(new PublicKey("11111111111111111111111111111111")), false);
    assert.equal(isMemoProgramId("11111111111111111111111111111111"), false);
    assert.equal(isMemoProgramId(undefined), false);
    assert.equal(isMemoProgramId(null), false);
  });
});

describe("extractMemos — RPC fixture matrix (spec §8)", () => {
  const FP = "e".repeat(64);
  const FP_BYTES = Buffer.from(FP, "utf8");
  const FEE_PAYER = "11111111111111111111111111111111";

  /** Legacy message as web3.js returns it: PublicKey keys, base58 data. */
  function legacyWeb3Tx(data: string | Uint8Array | number[]) {
    return {
      transaction: {
        message: {
          accountKeys: [new PublicKey(FEE_PAYER), MEMO_PROGRAM_ID],
          instructions: [{ programIdIndex: 1, accounts: [], data }],
          recentBlockhash: FEE_PAYER,
        },
      },
      meta: { logMessages: [] },
    } as never;
  }

  /** Versioned message as web3.js returns it: static keys, compiled ix. */
  function versionedWeb3Tx(data: string | Uint8Array | number[]) {
    return {
      transaction: {
        message: {
          staticAccountKeys: [new PublicKey(FEE_PAYER), MEMO_PROGRAM_ID],
          compiledInstructions: [{ programIdIndex: 1, accountKeyIndexes: [], data }],
        },
      },
      meta: { logMessages: [] },
    } as never;
  }

  /** Raw JSON-RPC message: string keys, base58 data — both versions. */
  function rawRpcTx(versioned: boolean) {
    const keys = [FEE_PAYER, MEMO_PROGRAM_ID.toBase58()];
    const ix = { programIdIndex: 1, data: bs58.encode(FP_BYTES) };
    return {
      transaction: {
        message: versioned
          ? {
              accountKeys: keys,
              compiledInstructions: [{ ...ix, accountKeyIndexes: [] }],
            }
          : {
              accountKeys: keys,
              instructions: [{ ...ix, accounts: [] }],
              recentBlockhash: FEE_PAYER,
            },
      },
      meta: { logMessages: [] },
    } as never;
  }

  it("legacy transaction, base58 instruction data", () => {
    assert.equal(extractMemo(legacyWeb3Tx(bs58.encode(FP_BYTES))), FP);
  });

  it("legacy transaction, byte-array instruction data (Uint8Array)", () => {
    assert.equal(extractMemo(legacyWeb3Tx(new Uint8Array(FP_BYTES))), FP);
  });

  it("legacy transaction, byte-array instruction data (JSON number array)", () => {
    assert.equal(extractMemo(legacyWeb3Tx(Array.from(FP_BYTES))), FP);
  });

  it("legacy transaction, base64 instruction data", () => {
    assert.equal(extractMemo(legacyWeb3Tx(FP_BYTES.toString("base64"))), FP);
  });

  it("versioned transaction, byte-array instruction data", () => {
    assert.equal(extractMemo(versionedWeb3Tx(new Uint8Array(FP_BYTES))), FP);
  });

  it("versioned transaction, base58 instruction data (P0: used to throw)", () => {
    // web3.js used to assume compiled-instruction data was already bytes;
    // TextDecoder.decode on a base58 string throws. Must decode first.
    assert.equal(extractMemo(versionedWeb3Tx(bs58.encode(FP_BYTES))), FP);
  });

  it("versioned transaction, byte-array data as a JSON number array", () => {
    assert.equal(extractMemo(versionedWeb3Tx(Array.from(FP_BYTES))), FP);
  });

  it("raw JSON-RPC legacy transaction (string account keys)", () => {
    assert.equal(extractMemo(rawRpcTx(false)), FP);
  });

  it("raw JSON-RPC versioned transaction (string account keys, base58 data)", () => {
    assert.equal(extractMemo(rawRpcTx(true)), FP);
  });

  it("ignores a non-memo instruction and finds the memo one", () => {
    const otherProgram = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
    const fixture = {
      transaction: {
        message: {
          staticAccountKeys: [new PublicKey(FEE_PAYER), otherProgram, MEMO_PROGRAM_ID],
          compiledInstructions: [
            { programIdIndex: 1, accountKeyIndexes: [], data: Buffer.from("noise", "utf8") },
            { programIdIndex: 2, accountKeyIndexes: [], data: FP_BYTES },
          ],
        },
      },
      meta: { logMessages: [] },
    } as never;
    assert.equal(extractMemo(fixture), FP);
  });

  it("skips undecodable instruction data and falls back to log lines", () => {
    const fixture = {
      transaction: {
        message: {
          staticAccountKeys: [new PublicKey(FEE_PAYER), MEMO_PROGRAM_ID],
          compiledInstructions: [
            { programIdIndex: 1, accountKeyIndexes: [], data: "not base58!!!" },
          ],
        },
      },
      meta: { logMessages: [`Program log: Memo (len 64): "${FP}"`] },
    } as never;
    assert.equal(extractMemo(fixture), FP);
  });
});

describe("verifyAgainstTransaction — wrong network / tampered report (spec §8)", () => {
  const FP = "f".repeat(64);
  const OTHER_FP = "1".repeat(64);

  function versionedFixtureWithMemo(memo: string) {
    return {
      transaction: {
        message: {
          staticAccountKeys: [
            new PublicKey("11111111111111111111111111111111"),
            MEMO_PROGRAM_ID,
          ],
          compiledInstructions: [
            { programIdIndex: 1, accountKeyIndexes: [], data: Buffer.from(memo, "utf8") },
          ],
        },
      },
      meta: { logMessages: [] },
    } as never;
  }

  it("rejects a mainnet transaction as wrong network, not as a pass", () => {
    const r = verifyAgainstTransaction(null, FP, null, versionedFixtureWithMemo(FP));
    assert.equal(r.match, false);
    assert.equal(r.txFound, false);
    assert.equal(r.wrongNetwork, true);
    assert.equal(r.network, "mainnet");
    assert.match(r.detail, /Wrong network: this transaction exists on Solana mainnet, not devnet/);
    assert.match(r.detail, /devnet only/);
  });

  it("reports a mainnet transaction with no memo as wrong network too", () => {
    const mainnetNoMemo = {
      transaction: { message: { accountKeys: [], instructions: [] } },
      meta: { logMessages: [] },
    } as never;
    const r = verifyAgainstTransaction(null, FP, null, mainnetNoMemo);
    assert.equal(r.wrongNetwork, true);
    assert.equal(r.network, "mainnet");
    assert.equal(r.memoFound, false);
    assert.equal(r.match, false);
  });

  it("distinguishes not-found-anywhere from wrong network", () => {
    const r = verifyAgainstTransaction(null, FP);
    assert.equal(r.wrongNetwork, false);
    assert.equal(r.network, "unknown");
    assert.match(r.detail, /not on mainnet either/);
  });

  it("marks a devnet match with network devnet and recomputedMatch", () => {
    const r = verifyAgainstTransaction(versionedFixtureWithMemo(FP), FP, FP);
    assert.equal(r.match, true);
    assert.equal(r.network, "devnet");
    assert.equal(r.wrongNetwork, false);
    assert.equal(r.recomputedMatch, true);
  });

  it("reports recomputedMatch null when no memo was supplied", () => {
    const r = verifyAgainstTransaction(versionedFixtureWithMemo(FP), FP);
    assert.equal(r.match, true);
    assert.equal(r.recomputedMatch, null);
  });

  it("fails a tampered report: memo recomputes to a different fingerprint", () => {
    // The report was changed after anchoring: the tampered memo
    // recomputes to OTHER_FP, which is not what the chain holds.
    const r = verifyAgainstTransaction(
      versionedFixtureWithMemo(FP),
      OTHER_FP,
      OTHER_FP,
    );
    assert.equal(r.match, false);
    assert.equal(r.txFound, true);
    assert.equal(r.memoFound, true);
    assert.equal(r.recomputedMatch, true);
    assert.match(r.detail, /Mismatch|tampered/);
  });

  it("fails a tampered report whose recomputed fingerprint disagrees with the expected hash", () => {
    const r = verifyAgainstTransaction(
      versionedFixtureWithMemo(FP),
      FP,
      OTHER_FP,
    );
    assert.equal(r.match, true);
    assert.equal(r.recomputedMatch, false);
    assert.match(r.detail, /recomputes to a different fingerprint/);
  });
});

describe("canonicalise — report payload (spec §6)", () => {
  it("serialises Dates through toJSON, like JSON.stringify", () => {
    assert.equal(
      canonicalJson({ at: new Date("2026-12-08T05:30:00.000Z") }),
      '{"at":"2026-12-08T05:30:00.000Z"}',
    );
    // Without the toJSON handling a Date canonicalised to {}.
    assert.notEqual(canonicalise({ at: new Date(0) }), { at: {} });
  });

  it("fingerprints the full report payload stably under key shuffling", async () => {
    const report = {
      version: 1,
      methodologyVersion: "1.0.0",
      token: "So11111111111111111111111111111111111111112",
      generatedAt: "2026-12-08T05:30:00.000Z",
      verdict: "No red flags in the sampled data.",
      evidence: [
        {
          source: "coingecko",
          url: "https://pro-api.coingecko.com/api/v3/coins/solana",
          capturedAt: "2026-12-08T05:29:00.000Z",
        },
        {
          source: "solscan",
          url: "https://solscan.io/token/So11111111111111111111111111111111111111112",
          capturedAt: "2026-12-08T05:29:00.000Z",
        },
      ],
    };
    const shuffled = {
      evidence: [
        {
          url: "https://pro-api.coingecko.com/api/v3/coins/solana",
          capturedAt: "2026-12-08T05:29:00.000Z",
          source: "coingecko",
        },
        {
          capturedAt: "2026-12-08T05:29:00.000Z",
          url: "https://solscan.io/token/So11111111111111111111111111111111111111112",
          source: "solscan",
        },
      ],
      verdict: "No red flags in the sampled data.",
      generatedAt: "2026-12-08T05:30:00.000Z",
      token: "So11111111111111111111111111111111111111112",
      methodologyVersion: "1.0.0",
      version: 1,
    };
    assert.equal(await fingerprintMemo(report), await fingerprintMemo(shuffled));
  });

  it("changes the fingerprint when a covered field changes", async () => {
    const base = {
      version: 1,
      methodologyVersion: "1.0.0",
      token: "So11111111111111111111111111111111111111112",
      generatedAt: "2026-12-08T05:30:00.000Z",
      evidence: [
        { source: "coingecko", url: "https://example.invalid", capturedAt: "2026-12-08T05:29:00.000Z" },
      ],
    };
    const fp = await fingerprintMemo(base);
    // Data-source timestamp changed.
    assert.notEqual(
      fp,
      await fingerprintMemo({
        ...base,
        evidence: [
          { source: "coingecko", url: "https://example.invalid", capturedAt: "2026-12-08T05:31:00.000Z" },
        ],
      }),
    );
    // Methodology version changed.
    assert.notEqual(fp, await fingerprintMemo({ ...base, methodologyVersion: "1.1.0" }));
    // Report version changed.
    assert.notEqual(fp, await fingerprintMemo({ ...base, version: 2 }));
  });
});
