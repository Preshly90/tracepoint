/**
 * Roadmap §4.2 fixture tests: legacy + versioned (v0 with loaded
 * addresses) + failed transaction decoding. Offline fixtures shaped
 * like `getTransaction` jsonParsed results.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  decodeParsedTransaction,
  fetchTxReconstruction,
} from "../src/lib/tx-reconstruction";

const SIG =
  "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUc";
const WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const DEST = "7qbRF6YsyGuLUVs6Y1q64bdVrfe4ZcUUz1JRdoVNUJnm";
const MINT = "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3";

const legacyTx: {
  slot: number;
  blockTime: number;
  version: string | number;
  transaction: unknown;
  meta: Record<string, unknown>;
} = {
  slot: 300000000,
  blockTime: 1765584000,
  version: "legacy",
  transaction: {
    signatures: [SIG],
    message: {
      accountKeys: [
        { pubkey: WALLET, signer: true, writable: true },
        { pubkey: DEST, signer: false, writable: true },
        {
          pubkey: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
          signer: false,
          writable: false,
        },
      ],
      instructions: [
        {
          programId: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
          program: "spl-token",
          parsed: {
            type: "transferChecked",
            info: {
              source: WALLET,
              destination: DEST,
              authority: WALLET,
              mint: MINT,
              tokenAmount: { amount: "5000000", decimals: 6, uiAmount: 5 },
            },
          },
        },
      ],
    },
  },
  meta: {
    err: null,
    fee: 5000,
    preBalances: [1000000000, 0, 1],
    postBalances: [999995000, 0, 1],
    preTokenBalances: [
      {
        accountIndex: 0,
        mint: MINT,
        owner: WALLET,
        uiTokenAmount: { amount: "10000000", decimals: 6, uiAmount: 10 },
      },
    ],
    postTokenBalances: [
      {
        accountIndex: 0,
        mint: MINT,
        owner: WALLET,
        uiTokenAmount: { amount: "5000000", decimals: 6, uiAmount: 5 },
      },
      {
        accountIndex: 1,
        mint: MINT,
        owner: DEST,
        uiTokenAmount: { amount: "5000000", decimals: 6, uiAmount: 5 },
      },
    ],
    innerInstructions: [],
  },
};

test("tx: legacy transaction decodes transfer, fee, balances, facts vs interpretation", () => {
  const tx = decodeParsedTransaction(SIG, legacyTx, "2026-12-13T00:00:00.000Z");
  assert.ok(tx);
  assert.equal(tx.status, "success");
  assert.equal(tx.version, "legacy");
  assert.equal(tx.slot, 300000000);
  assert.equal(tx.feeLamports, 5000);
  assert.deepEqual(tx.signers, [WALLET]);
  assert.equal(tx.tokenTransfers.length, 1);
  assert.equal(tx.tokenTransfers[0]?.amountUi, 5);
  assert.equal(tx.tokenTransfers[0]?.mint, MINT);
  assert.equal(tx.balanceChanges.length, 1);
  assert.equal(tx.tokenBalanceChanges.length, 2);
  assert.ok(tx.facts.some((f) => f.includes("Token transfer of 5")));
  assert.ok(tx.interpretation[0]?.startsWith("Interpretation only"));
  assert.match(tx.sourceUrl, /solscan\.io\/tx\//);
});

test("tx: v0 transaction includes lookup-table loaded addresses", () => {
  const v0 = structuredClone(legacyTx);
  v0.version = 0;
  v0.meta.loadedAddresses = {
    writable: ["LoadedWritable1111111111111111111111111111"],
    readonly: ["LoadedReadonly1111111111111111111111111111"],
  };
  v0.meta.preBalances = [1000000000, 0, 1, 500, 0];
  v0.meta.postBalances = [999995000, 0, 1, 0, 0];
  const tx = decodeParsedTransaction(SIG, v0, "2026-12-13T00:00:00.000Z");
  assert.ok(tx);
  assert.equal(tx.version, 0);
  assert.equal(tx.accountKeys.length, 5);
  assert.ok(tx.accountKeys.includes("LoadedWritable1111111111111111111111111111"));
  assert.ok(
    tx.balanceChanges.some(
      (c) => c.account === "LoadedWritable1111111111111111111111111111",
    ),
  );
});

test("tx: failed transaction reports failed status and fee-only interpretation", () => {
  const failed = structuredClone(legacyTx);
  failed.meta.err = { InstructionError: [0, "Custom"] };
  const tx = decodeParsedTransaction(SIG, failed, "2026-12-13T00:00:00.000Z");
  assert.ok(tx);
  assert.equal(tx.status, "failed");
  assert.ok(tx.error?.includes("InstructionError"));
  assert.ok(tx.interpretation.some((i) => i.includes("failed on-chain")));
});

test("tx: missing result decodes to null; bad signature rejected before RPC", async () => {
  assert.equal(decodeParsedTransaction(SIG, null), null);
  assert.equal(decodeParsedTransaction(SIG, {}), null);
  await assert.rejects(
    fetchTxReconstruction("too-short"),
    /valid Solana transaction signature/,
  );
});
