import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  base58Encode,
  getOnChainInfo,
  getTokenSupply,
  isLargestAccountsLimitError,
  isValidPublicKey,
  parseMintAccount,
  sharePercentRaw,
  SolanaError,
} from "../src/lib/solana";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function rpcResponse(result: unknown): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function rpcError(code: number, message: string): Response {
  return new Response(
    JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code, message } }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

/** Build a fake 82-byte mint account. */
function mintBytes(opts: {
  mintAuthority?: Uint8Array | null;
  freezeAuthority?: Uint8Array | null;
  mintAuthorityOption?: number;
  freezeAuthorityOption?: number;
  supply?: bigint;
  decimals?: number;
  initialized?: boolean;
}): Uint8Array {
  const buf = new Uint8Array(82);
  const view = new DataView(buf.buffer);
  view.setUint32(0, opts.mintAuthorityOption ?? (opts.mintAuthority ? 1 : 0), true);
  if (opts.mintAuthority) buf.set(opts.mintAuthority, 4);
  view.setBigUint64(36, opts.supply ?? BigInt(10000000000), true);
  view.setUint8(44, opts.decimals ?? 6);
  view.setUint8(45, opts.initialized === false ? 0 : 1);
  view.setUint32(46, opts.freezeAuthorityOption ?? (opts.freezeAuthority ? 1 : 0), true);
  if (opts.freezeAuthority) buf.set(opts.freezeAuthority, 50);
  return buf;
}

/** Build a fake 165-byte SPL Token account (mint 0..32, owner 32..64, amount u64 at 64). */
function tokenAccountBytes(owner: Uint8Array, amount: bigint): Uint8Array {
  const buf = new Uint8Array(165);
  buf.set(owner, 32);
  new DataView(buf.buffer).setBigUint64(64, amount, true);
  return buf;
}

const MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

describe("isValidPublicKey (base58, exactly 32 bytes)", () => {
  it("accepts real 32-byte public keys", () => {
    assert.equal(isValidPublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"), true);
    assert.equal(isValidPublicKey("So11111111111111111111111111111111111111112"), true);
    assert.equal(isValidPublicKey("11111111111111111111111111111111"), true);
  });

  it("rejects base58 strings that do not decode to 32 bytes", () => {
    // 44 leading '1's decode to 44 zero bytes, not 32.
    assert.equal(isValidPublicKey("11111111111111111111111111111111111111111111"), false);
    // 33 leading '1's decode to 33 zero bytes, not 32.
    assert.equal(isValidPublicKey("111111111111111111111111111111111"), false);
  });

  it("rejects non-base58 and short strings", () => {
    assert.equal(isValidPublicKey("not an address!"), false);
    assert.equal(isValidPublicKey("short"), false);
    assert.equal(isValidPublicKey(""), false);
  });

  it("rejects a 44-char base58 string without calling RPC", async () => {
    let called = false;
    globalThis.fetch = (async () => {
      called = true;
      return rpcResponse({});
    }) as typeof fetch;
    await assert.rejects(
      getTokenSupply("11111111111111111111111111111111111111111111"),
      (err: unknown) => {
        assert.ok(err instanceof SolanaError);
        assert.equal(err.kind, "invalid-address");
        return true;
      },
    );
    assert.equal(called, false);
  });
});

describe("parseMintAccount malformed authority options", () => {
  it("returns null when an authority option is neither 0 nor 1", () => {
    // Corrupt read: option 2 must not be rendered as revoked.
    assert.equal(
      parseMintAccount(mintBytes({ mintAuthorityOption: 2, supply: BigInt(1000) })),
      null,
    );
    assert.equal(
      parseMintAccount(mintBytes({ freezeAuthorityOption: 7, supply: BigInt(1000) })),
      null,
    );
  });
});

describe("sharePercentRaw (BigInt-exact)", () => {
  it("computes exact shares above 2^53", () => {
    assert.equal(sharePercentRaw("9007199254740993", "9007199254740993"), 100);
    assert.equal(sharePercentRaw("4503599627370497", "9007199254740993"), 50);
  });

  it("returns null for bad input or zero supply", () => {
    assert.equal(sharePercentRaw("abc", "1000"), null);
    assert.equal(sharePercentRaw("10", "0"), null);
    assert.equal(sharePercentRaw("10", "abc"), null);
  });

  it("computes fractional shares to 4 decimal places", () => {
    assert.equal(sharePercentRaw("1", "3"), 33.3333);
  });
});

describe("isLargestAccountsLimitError", () => {
  it("matches the mega-token enumeration failure", () => {
    assert.equal(
      isLargestAccountsLimitError("Solana RPC error: too many accounts requested"),
      true,
    );
    assert.equal(isLargestAccountsLimitError("Too many requests for a specific RPC call"), false);
    assert.equal(isLargestAccountsLimitError("connection reset"), false);
  });
});

describe("getOnChainInfo authority states", () => {
  function mockFetch(mintB64: string, supply = "10000000000") {
    globalThis.fetch = (async (_url: string, init?: { body?: unknown }) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { method?: string };
      if (body.method === "getAccountInfo") {
        return rpcResponse({ context: { slot: 1 }, value: { data: [mintB64, "base64"], owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" } });
      }
      if (body.method === "getTokenSupply") {
        return rpcResponse({
          context: { slot: 1 },
          value: { amount: supply, decimals: 6, uiAmount: 10000, uiAmountString: "10000" },
        });
      }
      if (body.method === "getTokenLargestAccounts") {
        return rpcResponse({ context: { slot: 1 }, value: [] });
      }
      if (body.method === "getMultipleAccounts") {
        return rpcResponse({ context: { slot: 1 }, value: [] });
      }
      throw new Error(`unexpected method ${body.method}`);
    }) as typeof fetch;
  }

  it("reports active and revoked states from verified mint data", async () => {
    const mintAuth = new Uint8Array(32).fill(0x05);
    const mintB64 = Buffer.from(
      mintBytes({ mintAuthority: mintAuth, supply: BigInt(10000000000) }),
    ).toString("base64");
    mockFetch(mintB64);
    const info = await getOnChainInfo(MINT);
    assert.equal(info.mintAuthorityState.status, "active");
    if (info.mintAuthorityState.status === "active") {
      assert.equal(info.mintAuthorityState.address, base58Encode(mintAuth));
    }
    assert.equal(info.mintAuthority, base58Encode(mintAuth));
    assert.equal(info.freezeAuthorityState.status, "revoked");
    assert.equal(info.freezeAuthority, null);
  });

  it("reports revoked for both authorities when the mint stores nulls", async () => {
    const mintB64 = Buffer.from(
      mintBytes({ supply: BigInt(10000000000) }),
    ).toString("base64");
    mockFetch(mintB64);
    const info = await getOnChainInfo(MINT);
    assert.equal(info.mintAuthorityState.status, "revoked");
    assert.equal(info.freezeAuthorityState.status, "revoked");
  });
});

describe("getOnChainInfo holder attribution by owner", () => {
  const ownerBytes = new Uint8Array(32).fill(0x09);
  const ownerAddress = base58Encode(ownerBytes);
  const otherOwnerBytes = new Uint8Array(32).fill(0x0a);
  const otherOwnerAddress = base58Encode(otherOwnerBytes);

  function mockFetch(opts: {
    largest: { address: string; amount: string; uiAmount: number }[];
    parsedOwners: (string | null)[];
    multipleAccountsThrows?: boolean;
    /** When true, the base64 fallback also returns no account data. */
    fallbackReturnsNull?: boolean;
  }) {
    const mintB64 = Buffer.from(
      mintBytes({ supply: BigInt(10000000000) }),
    ).toString("base64");
    globalThis.fetch = (async (_url: string, init?: { body?: unknown }) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        method?: string;
        params?: unknown[];
      };
      if (body.method === "getAccountInfo") {
        return rpcResponse({ context: { slot: 1 }, value: { data: [mintB64, "base64"], owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" } });
      }
      if (body.method === "getTokenSupply") {
        return rpcResponse({
          context: { slot: 1 },
          value: { amount: "10000000000", decimals: 6, uiAmount: 10000, uiAmountString: "10000" },
        });
      }
      if (body.method === "getTokenLargestAccounts") {
        return rpcResponse({
          context: { slot: 1 },
          value: opts.largest.map((h) => ({ ...h, decimals: 6 })),
        });
      }
      if (body.method === "getMultipleAccounts") {
        if (opts.multipleAccountsThrows) {
          throw new Error("unexpected method getMultipleAccounts");
        }
        const params = body.params as [string[], { encoding: string }];
        const encoding = params[1]?.encoding;
        if (encoding === "jsonParsed") {
          return rpcResponse({
            context: { slot: 1 },
            value: opts.parsedOwners.map((owner) =>
              owner === null
                ? { data: null, executable: false, lamports: 0, owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", rentEpoch: 0, space: 165 }
                : {
                    data: { parsed: { info: { owner }, type: "account" }, program: "spl-token", space: 165 },
                    executable: false,
                    lamports: 0,
                    owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
                    rentEpoch: 0,
                    space: 165,
                  },
            ),
          });
        }
        // base64 fallback: owner bytes at 32..64 (unless told to return nothing).
        if (opts.fallbackReturnsNull) {
          return rpcResponse({
            context: { slot: 1 },
            value: params[0].map(() => ({
              data: null,
              executable: false,
              lamports: 0,
              owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
              rentEpoch: 0,
              space: 165,
            })),
          });
        }
        return rpcResponse({
          context: { slot: 1 },
          value: params[0].map(() => ({
            data: [
              Buffer.from(tokenAccountBytes(otherOwnerBytes, BigInt(1000000000))).toString("base64"),
              "base64",
            ],
            executable: false,
            lamports: 0,
            owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
            rentEpoch: 0,
            space: 165,
          })),
        });
      }
      throw new Error(`unexpected method ${body.method}`);
    }) as typeof fetch;
  }

  it("aggregates multiple token accounts under one owner", async () => {
    mockFetch({
      largest: [
        { address: "AcctA1111111111111111111111111111111111", amount: "6000000000", uiAmount: 6000 },
        { address: "AcctB1111111111111111111111111111111111", amount: "1000000000", uiAmount: 1000 },
      ],
      parsedOwners: [ownerAddress, ownerAddress],
    });
    const info = await getOnChainInfo(MINT);
    // Raw accounts are preserved separately…
    assert.equal(info.topTokenAccounts.length, 2);
    assert.equal(info.topTokenAccounts[0]?.owner, ownerAddress);
    assert.equal(info.topTokenAccountsSharePercent, 70);
    // …but owners are aggregated into one holder entry.
    assert.equal(info.topHolders.length, 1);
    assert.equal(info.topHolders[0]?.address, ownerAddress);
    assert.equal(info.topHolders[0]?.amount, "7000000000");
    assert.equal(info.topHolders[0]?.sharePercent, 70);
    assert.equal(info.topHolders[0]?.attribution, "owner");
    assert.deepEqual(info.topHolders[0]?.tokenAccounts, [
      "AcctA1111111111111111111111111111111111",
      "AcctB1111111111111111111111111111111111",
    ]);
    assert.equal(info.topHoldersSharePercent, 70);
    assert.equal(info.holderAttributionUnavailableReason, null);
  });

  it("resolves an owner via the raw-layout fallback when parsed info is missing", async () => {
    mockFetch({
      largest: [
        { address: "AcctA1111111111111111111111111111111111", amount: "6000000000", uiAmount: 6000 },
      ],
      parsedOwners: [null],
    });
    const info = await getOnChainInfo(MINT);
    assert.equal(info.topHolders.length, 1);
    assert.equal(info.topHolders[0]?.address, otherOwnerAddress);
    assert.equal(info.topHolders[0]?.attribution, "owner");
  });

  it("labels balances unattributed when the owner cannot be resolved", async () => {
    mockFetch({
      largest: [
        { address: "AcctA1111111111111111111111111111111111", amount: "6000000000", uiAmount: 6000 },
        { address: "AcctB1111111111111111111111111111111111", amount: "1000000000", uiAmount: 1000 },
      ],
      parsedOwners: [ownerAddress, null],
      fallbackReturnsNull: true,
    });
    const info = await getOnChainInfo(MINT);
    // First account resolved via jsonParsed; second unresolvable by
    // either path — it stays a raw token account, labelled unattributed.
    assert.equal(info.topHolders.length, 2);
    assert.equal(info.topHolders[0]?.attribution, "owner");
    assert.equal(info.topHolders[0]?.address, ownerAddress);
    assert.equal(info.topHolders[1]?.attribution, "unattributed");
    assert.equal(info.topHolders[1]?.address, "AcctB1111111111111111111111111111111111");
    assert.equal(info.topHolders[1]?.sharePercent, 10);
    assert.equal(info.topHoldersSharePercent, 70);
    // No RPC failure occurred, so there is no attribution-failure reason.
    assert.equal(info.holderAttributionUnavailableReason, null);
  });

  it("falls back to unattributed holders when owner resolution fails entirely", async () => {
    mockFetch({
      largest: [
        { address: "AcctA1111111111111111111111111111111111", amount: "6000000000", uiAmount: 6000 },
        { address: "AcctB1111111111111111111111111111111111", amount: "1000000000", uiAmount: 1000 },
      ],
      parsedOwners: [ownerAddress, ownerAddress],
      multipleAccountsThrows: true,
    });
    const info = await getOnChainInfo(MINT);
    assert.equal(info.topHolders.length, 2);
    assert.ok(info.topHolders.every((h) => h.attribution === "unattributed"));
    assert.equal(info.topHolders[0]?.address, "AcctA1111111111111111111111111111111111");
    assert.equal(info.topHolders[0]?.sharePercent, 60);
    assert.equal(info.topHoldersSharePercent, 70);
    assert.ok(info.holderAttributionUnavailableReason);
  });

  it("reports the mega-token enumeration failure as an explicit reason, not an empty list", async () => {
    const mintB64 = Buffer.from(
      mintBytes({ supply: BigInt(10000000000) }),
    ).toString("base64");
    globalThis.fetch = (async (_url: string, init?: { body?: unknown }) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { method?: string };
      if (body.method === "getAccountInfo") {
        return rpcResponse({ context: { slot: 1 }, value: { data: [mintB64, "base64"], owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" } });
      }
      if (body.method === "getTokenSupply") {
        return rpcResponse({
          context: { slot: 1 },
          value: { amount: "10000000000", decimals: 6, uiAmount: 10000, uiAmountString: "10000" },
        });
      }
      // getTokenLargestAccounts: the mega-token failure (USDC/wSOL).
      return rpcError(-32602, "too many accounts requested");
    }) as typeof fetch;
    const info = await getOnChainInfo(MINT);
    assert.equal(info.topHolders.length, 0);
    assert.equal(info.topTokenAccounts.length, 0);
    assert.ok(info.topHoldersUnavailableReason);
    assert.ok(
      info.topHoldersUnavailableReason.includes("very large mints"),
      info.topHoldersUnavailableReason,
    );
    assert.ok(info.topHoldersUnavailableReason.includes("USDC"));
    // Supply and authorities still came through.
    assert.equal(info.supplyUiAmount, 10000);
    assert.equal(info.mintAuthorityState.status, "revoked");
  });
});
