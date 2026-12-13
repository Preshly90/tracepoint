import test from "node:test";
import assert from "node:assert/strict";
import bs58 from "bs58";
import {
  SolanaError,
  SPL_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  getMintInfo,
  isSupportedMintProgram,
  isValidPublicKey,
  isValidSignature,
  parseMintAccount,
} from "../src/lib/solana";

/**
 * Roadmap §2.1/§2.2 acceptance: mint owner-program validation,
 * initialized-flag validation, strict address/signature validation.
 */

const originalFetch = globalThis.fetch;
test.afterEach(() => {
  globalThis.fetch = originalFetch;
});

const MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

function rpcResponse(result: unknown): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

/** 82-byte mint layout; `extraBytes` simulates Token-2022 extensions. */
function mintBytes(opts: {
  supply?: bigint;
  decimals?: number;
  initializedFlag?: number;
  mintAuthorityOption?: number;
  freezeAuthorityOption?: number;
  extraBytes?: number;
} = {}): Uint8Array {
  const buf = new Uint8Array(82 + (opts.extraBytes ?? 0));
  const view = new DataView(buf.buffer);
  view.setUint32(0, opts.mintAuthorityOption ?? 0, true);
  view.setBigUint64(36, opts.supply ?? BigInt(1_000_000), true);
  view.setUint8(44, opts.decimals ?? 6);
  view.setUint8(45, opts.initializedFlag ?? 1);
  view.setUint32(46, opts.freezeAuthorityOption ?? 0, true);
  return buf;
}

function mockAccount(owner: string | undefined, data: Uint8Array | null) {
  globalThis.fetch = (async () =>
    rpcResponse({
      context: { slot: 1 },
      value:
        data === null && owner === undefined
          ? null
          : {
              data:
                data === null
                  ? null
                  : [Buffer.from(data).toString("base64"), "base64"],
              ...(owner === undefined ? {} : { owner }),
              executable: false,
              lamports: 1_461_600,
            },
    })) as typeof fetch;
}

test("getMintInfo accepts a valid SPL Token mint and records the program", async () => {
  mockAccount(SPL_TOKEN_PROGRAM_ID, mintBytes());
  const mint = await getMintInfo(MINT);
  assert.equal(mint.programId, SPL_TOKEN_PROGRAM_ID);
  assert.equal(mint.decimals, 6);
  assert.equal(mint.isInitialized, true);
});

test("getMintInfo accepts a Token-2022 mint with extension bytes", async () => {
  mockAccount(TOKEN_2022_PROGRAM_ID, mintBytes({ extraBytes: 200 }));
  const mint = await getMintInfo(MINT);
  assert.equal(mint.programId, TOKEN_2022_PROGRAM_ID);
  assert.equal(mint.supply, "1000000");
});

test("getMintInfo rejects a mint-shaped account owned by another program", async () => {
  mockAccount("11111111111111111111111111111111", mintBytes());
  await assert.rejects(getMintInfo(MINT), (err: unknown) => {
    assert.ok(err instanceof SolanaError);
    assert.equal(err.kind, "unsupported-account");
    assert.equal(err.status, 422);
    assert.match(err.message, /not the SPL Token or Token-2022 program/);
    return true;
  });
});

test("getMintInfo rejects an account whose owner cannot be verified", async () => {
  mockAccount(undefined, mintBytes());
  await assert.rejects(getMintInfo(MINT), (err: unknown) => {
    assert.ok(err instanceof SolanaError);
    assert.equal(err.kind, "unsupported-account");
    return true;
  });
});

test("getMintInfo throws not-found for a missing account (distinct from unsupported)", async () => {
  mockAccount(undefined, null);
  await assert.rejects(getMintInfo(MINT), (err: unknown) => {
    assert.ok(err instanceof SolanaError);
    assert.equal(err.kind, "not-found");
    assert.equal(err.status, 404);
    return true;
  });
});

test("getMintInfo rejects truncated mint data from the token program", async () => {
  mockAccount(SPL_TOKEN_PROGRAM_ID, new Uint8Array(40));
  await assert.rejects(getMintInfo(MINT), (err: unknown) => {
    assert.ok(err instanceof SolanaError);
    assert.equal(err.kind, "unsupported-account");
    return true;
  });
});

test("getMintInfo rejects malformed authority option flags", async () => {
  mockAccount(SPL_TOKEN_PROGRAM_ID, mintBytes({ mintAuthorityOption: 2 }));
  await assert.rejects(getMintInfo(MINT), (err: unknown) => {
    assert.ok(err instanceof SolanaError);
    assert.equal(err.kind, "unsupported-account");
    return true;
  });
  mockAccount(SPL_TOKEN_PROGRAM_ID, mintBytes({ freezeAuthorityOption: 9 }));
  await assert.rejects(getMintInfo(MINT), (err: unknown) => {
    assert.ok(err instanceof SolanaError);
    assert.equal(err.kind, "unsupported-account");
    return true;
  });
});

test("parseMintAccount validates the initialized flag is exactly 0 or 1", () => {
  assert.equal(parseMintAccount(mintBytes({ initializedFlag: 2 })), null);
  assert.equal(parseMintAccount(mintBytes({ initializedFlag: 255 })), null);
  const uninitialised = parseMintAccount(mintBytes({ initializedFlag: 0 }));
  assert.ok(uninitialised);
  assert.equal(uninitialised.isInitialized, false);
  const initialised = parseMintAccount(mintBytes({ initializedFlag: 1 }));
  assert.ok(initialised);
  assert.equal(initialised.isInitialized, true);
});

test("isSupportedMintProgram accepts only the canonical token programs", () => {
  assert.equal(isSupportedMintProgram(SPL_TOKEN_PROGRAM_ID), true);
  assert.equal(isSupportedMintProgram(TOKEN_2022_PROGRAM_ID), true);
  assert.equal(isSupportedMintProgram("11111111111111111111111111111111"), false);
  assert.equal(isSupportedMintProgram(""), false);
});

test("isValidPublicKey rejects invalid alphabet, short, long and wrong decoded length", () => {
  assert.equal(isValidPublicKey(MINT), true);
  // Invalid alphabet (0, O, I, l are not base58).
  assert.equal(isValidPublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1O"), false);
  assert.equal(isValidPublicKey("0".repeat(44)), false);
  // Too short / too long.
  assert.equal(isValidPublicKey("EPjFWdd5"), false);
  assert.equal(isValidPublicKey("1".repeat(45)), false);
  // Base58-shaped but decodes to the wrong length: 33 zero bytes, and
  // 44 max-value chars (decodes to more than 32 bytes).
  assert.equal(isValidPublicKey("1".repeat(33)), false);
  assert.equal(isValidPublicKey("z".repeat(44)), false);
  assert.equal(isValidPublicKey(""), false);
});

test("isValidSignature accepts exactly 64 decoded bytes only", () => {
  const sig = bs58.encode(new Uint8Array(64).fill(7));
  assert.equal(isValidSignature(sig), true);
  // A 32-byte public key is not a signature.
  assert.equal(isValidSignature(MINT), false);
  assert.equal(isValidSignature(bs58.encode(new Uint8Array(63).fill(7))), false);
  assert.equal(isValidSignature(bs58.encode(new Uint8Array(65).fill(7))), false);
  assert.equal(isValidSignature("not a signature!"), false);
  assert.equal(isValidSignature(""), false);
});
