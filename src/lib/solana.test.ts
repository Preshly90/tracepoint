import test from "node:test";
import assert from "node:assert/strict";
import {
  SolanaError,
  base58Encode,
  getMintInfo,
  getOnChainInfo,
  getTokenLargestAccounts,
  getTokenSupply,
  isBase58Address,
  parseMintAccount,
} from "./solana";

const originalFetch = globalThis.fetch;

function rpcResponse(result: unknown): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

test.afterEach(() => {
  globalThis.fetch = originalFetch;
});

/** Build a fake 82-byte mint account. */
function mintBytes(opts: {
  mintAuthority?: Uint8Array | null;
  freezeAuthority?: Uint8Array | null;
  supply?: bigint;
  decimals?: number;
  initialized?: boolean;
}): Uint8Array {
  const buf = new Uint8Array(82);
  const view = new DataView(buf.buffer);
  if (opts.mintAuthority) {
    view.setUint32(0, 1, true);
    buf.set(opts.mintAuthority, 4);
  }
  view.setBigUint64(36, opts.supply ?? BigInt(1000000000000), true);
  view.setUint8(44, opts.decimals ?? 6);
  view.setUint8(45, opts.initialized === false ? 0 : 1);
  if (opts.freezeAuthority) {
    view.setUint32(46, 1, true);
    buf.set(opts.freezeAuthority, 50);
  }
  return buf;
}

test("isBase58Address accepts 32-44 char base58, rejects the rest", () => {
  assert.equal(
    isBase58Address("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"),
    true,
  );
  assert.equal(isBase58Address("So11111111111111111111111111111111111111112"), true);
  assert.equal(isBase58Address("11111111111111111111111111111111"), true);
  assert.equal(isBase58Address("not an address!"), false);
  assert.equal(isBase58Address("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v0"), false); // 0 not in base58
  assert.equal(isBase58Address("short"), false);
});

test("base58Encode: zero bytes, single bytes, leading zeros", () => {
  assert.equal(base58Encode(new Uint8Array(32)), "1".repeat(32));
  assert.equal(base58Encode(new Uint8Array([0])), "1");
  assert.equal(base58Encode(new Uint8Array([1])), "2");
  assert.equal(base58Encode(new Uint8Array([57])), "z");
  assert.equal(base58Encode(new Uint8Array([58])), "21");
  assert.equal(
    base58Encode(new Uint8Array([0, 0, 1])),
    "112",
  );
});

test("parseMintAccount reads authorities, supply, decimals", () => {
  const mintAuth = new Uint8Array(32).fill(0x02);
  const freezeAuth = new Uint8Array(32).fill(0x03);
  const mint = parseMintAccount(
    mintBytes({
      mintAuthority: mintAuth,
      freezeAuthority: freezeAuth,
      supply: BigInt("8627769154625661"),
      decimals: 6,
    }),
  );
  assert.ok(mint);
  assert.equal(mint.mintAuthority, base58Encode(mintAuth));
  assert.equal(mint.freezeAuthority, base58Encode(freezeAuth));
  assert.equal(mint.supply, "8627769154625661");
  assert.equal(mint.decimals, 6);
  assert.equal(mint.isInitialized, true);
});

test("parseMintAccount: revoked authorities are null", () => {
  const mint = parseMintAccount(mintBytes({}));
  assert.ok(mint);
  assert.equal(mint.mintAuthority, null);
  assert.equal(mint.freezeAuthority, null);
});

test("parseMintAccount rejects short data", () => {
  assert.equal(parseMintAccount(new Uint8Array(10)), null);
  assert.equal(parseMintAccount(new Uint8Array(81)), null);
});

test("getTokenSupply parses the RPC result", async () => {
  globalThis.fetch = (async () =>
    rpcResponse({
      context: { slot: 1 },
      value: {
        amount: "8627769154625661",
        decimals: 6,
        uiAmount: 8627769154.625661,
        uiAmountString: "8627769154.625661",
      },
    })) as typeof fetch;
  const s = await getTokenSupply(
    "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  );
  assert.equal(s.amount, "8627769154625661");
  assert.equal(s.decimals, 6);
  assert.equal(s.uiAmount, 8627769154.625661);
});

test("getTokenSupply rejects a malformed address without calling RPC", async () => {
  let called = false;
  globalThis.fetch = (async () => {
    called = true;
    return rpcResponse({});
  }) as typeof fetch;
  await assert.rejects(getTokenSupply("nope"), (err: unknown) => {
    assert.ok(err instanceof SolanaError);
    assert.equal(err.kind, "invalid-address");
    return true;
  });
  assert.equal(called, false);
});

test("getMintInfo throws not-found when the account does not exist", async () => {
  globalThis.fetch = (async () =>
    rpcResponse({ context: { slot: 1 }, value: null })) as typeof fetch;
  await assert.rejects(
    getMintInfo("11111111111111111111111111111111"),
    (err: unknown) => {
      assert.ok(err instanceof SolanaError);
      assert.equal(err.kind, "not-found");
      return true;
    },
  );
});

test("JSON-RPC 429 on the primary is retried on the fallback", async () => {
  const seen: string[] = [];
  globalThis.fetch = (async (url: string) => {
    seen.push(url);
    if (url.includes("api.mainnet-beta")) {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          error: { code: 429, message: "Too many requests for a specific RPC call" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return rpcResponse({
      context: { slot: 1 },
      value: {
        amount: "1000000",
        decimals: 6,
        uiAmount: 1,
        uiAmountString: "1",
      },
    });
  }) as typeof fetch;
  const s = await getTokenSupply(
    "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  );
  assert.equal(s.amount, "1000000");
  assert.equal(seen.length, 2);
});

test("SOLANA_RPC_URL is tried first when set", async () => {
  const seen: string[] = [];
  process.env.SOLANA_RPC_URL = "https://helius.example/rpc-key";
  try {
    globalThis.fetch = (async (url: string) => {
      seen.push(url);
      return rpcResponse({
        context: { slot: 1 },
        value: {
          amount: "1000000",
          decimals: 6,
          uiAmount: 1,
          uiAmountString: "1",
        },
      });
    }) as typeof fetch;
    const s = await getTokenSupply(
      "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    );
    assert.equal(s.amount, "1000000");
    assert.equal(seen[0], "https://helius.example/rpc-key");
    assert.equal(seen.length, 1);
  } finally {
    delete process.env.SOLANA_RPC_URL;
  }
});

test("an empty SOLANA_RPC_URL is ignored", async () => {
  const seen: string[] = [];
  process.env.SOLANA_RPC_URL = "   ";
  try {
    globalThis.fetch = (async (url: string) => {
      seen.push(url);
      return rpcResponse({
        context: { slot: 1 },
        value: {
          amount: "1000000",
          decimals: 6,
          uiAmount: 1,
          uiAmountString: "1",
        },
      });
    }) as typeof fetch;
    const s = await getTokenSupply(
      "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    );
    assert.equal(s.amount, "1000000");
    assert.equal(seen[0], "https://api.mainnet-beta.solana.com");
    assert.equal(seen.length, 1);
  } finally {
    delete process.env.SOLANA_RPC_URL;
  }
});

test("HTTP 403 on the primary falls back to the second endpoint", async () => {
  const seen: string[] = [];
  globalThis.fetch = (async (url: string) => {
    seen.push(url);
    if (url.includes("api.mainnet-beta")) {
      return new Response("Forbidden", { status: 403 });
    }
    return rpcResponse({
      context: { slot: 1 },
      value: {
        amount: "1000000",
        decimals: 6,
        uiAmount: 1,
        uiAmountString: "1",
      },
    });
  }) as typeof fetch;
  const s = await getTokenSupply(
    "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  );
  assert.equal(s.amount, "1000000");
  assert.equal(seen.length, 2);
});

test("HTTP 403 on every endpoint rejects as unreachable", async () => {
  globalThis.fetch = (async () =>
    new Response("Forbidden", { status: 403 })) as typeof fetch;
  await assert.rejects(
    getTokenSupply("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"),
    (err: unknown) => {
      assert.ok(err instanceof SolanaError);
      assert.equal(err.kind, "unavailable");
      assert.match(err.message, /Solana RPC unreachable: Solana RPC HTTP 403/);
      return true;
    },
  );
});

test("a hung primary endpoint times out and the fallback is tried", async () => {
  const seen: string[] = [];
  globalThis.fetch = ((url: string, init?: { signal?: AbortSignal }) => {
    seen.push(url);
    if (url.includes("api.mainnet-beta")) {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(init.signal?.reason ?? new Error("aborted"));
        });
      });
    }
    return rpcResponse({
      context: { slot: 1 },
      value: {
        amount: "1000000",
        decimals: 6,
        uiAmount: 1,
        uiAmountString: "1",
      },
    });
  }) as typeof fetch;
  const start = Date.now();
  const s = await getTokenSupply(
    "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  );
  assert.equal(s.amount, "1000000");
  assert.equal(seen.length, 2);
  assert.ok(Date.now() - start < 30_000, `took ${Date.now() - start}ms`);
});

test("RPC transport failure falls back to the second endpoint", async () => {
  const seen: string[] = [];
  globalThis.fetch = (async (url: string) => {
    seen.push(url);
    if (url.includes("api.mainnet-beta")) {
      throw new Error("connection reset");
    }
    return rpcResponse({
      context: { slot: 1 },
      value: {
        amount: "1000000",
        decimals: 6,
        uiAmount: 1,
        uiAmountString: "1",
      },
    });
  }) as typeof fetch;
  const s = await getTokenSupply(
    "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  );
  assert.equal(s.amount, "1000000");
  assert.equal(seen.length, 2);
});

test("getOnChainInfo combines mint, supply and holder shares", async () => {
  const mintAuth = new Uint8Array(32).fill(0x05);
  const mintB64 = Buffer.from(
    mintBytes({ mintAuthority: mintAuth, supply: BigInt(10000000000) }),
  ).toString("base64");

  globalThis.fetch = (async (_url: string, init?: { body?: unknown }) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      method?: string;
    };
    if (body.method === "getAccountInfo") {
      return rpcResponse({
        context: { slot: 1 },
        value: { data: [mintB64, "base64"], owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" },
      });
    }
    if (body.method === "getTokenSupply") {
      return rpcResponse({
        context: { slot: 1 },
        value: {
          amount: "10000000000",
          decimals: 6,
          uiAmount: 10000,
          uiAmountString: "10000",
        },
      });
    }
    if (body.method === "getTokenLargestAccounts") {
      return rpcResponse({
        context: { slot: 1 },
        value: [
          { address: "Holder11111111111111111111111111111111", amount: "6000000000", uiAmount: 6000, decimals: 6 },
          { address: "Holder22222222222222222222222222222222", amount: "1000000000", uiAmount: 1000, decimals: 6 },
        ],
      });
    }
    throw new Error(`unexpected method ${body.method}`);
  }) as typeof fetch;

  const info = await getOnChainInfo(
    "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  );
  assert.equal(info.mintAuthority, base58Encode(mintAuth));
  assert.equal(info.freezeAuthority, null);
  assert.equal(info.supplyUiAmount, 10000);
  assert.equal(info.topHolders.length, 2);
  assert.equal(info.topHolders[0]?.sharePercent, 60);
  assert.equal(info.topHolders[1]?.sharePercent, 10);
  assert.equal(info.topHoldersSharePercent, 70);
});

test("getOnChainInfo records a holder-fetch failure instead of an empty list", async () => {
  const mintB64 = Buffer.from(mintBytes({ supply: BigInt(10000000000) })).toString("base64");

  globalThis.fetch = (async (_url: string, init?: { body?: unknown }) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      method?: string;
    };
    if (body.method === "getAccountInfo") {
      return rpcResponse({
        context: { slot: 1 },
        value: { data: [mintB64, "base64"], owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" },
      });
    }
    if (body.method === "getTokenSupply") {
      return rpcResponse({
        context: { slot: 1 },
        value: {
          amount: "10000000000",
          decimals: 6,
          uiAmount: 10000,
          uiAmountString: "10000",
        },
      });
    }
    // getTokenLargestAccounts: rate-limited on every endpoint.
    return new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        error: { code: 429, message: "Too many requests for a specific RPC call" },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  const info = await getOnChainInfo(
    "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  );
  assert.equal(info.topHolders.length, 0);
  assert.equal(info.topHoldersSharePercent, null);
  assert.ok(info.topHoldersUnavailableReason);
  assert.ok(info.topHoldersUnavailableReason.includes("rate-limited"));
  // Supply and authorities still came through.
  assert.equal(info.supplyUiAmount, 10000);
  assert.equal(info.isInitialized, true);
});

test("getTokenLargestAccounts honours the limit", async () => {
  globalThis.fetch = (async () =>
    rpcResponse({
      context: { slot: 1 },
      value: Array.from({ length: 20 }, (_, i) => ({
        address: `Holder${i}111111111111111111111111111111`,
        amount: "1",
        uiAmount: 0.000001,
        decimals: 6,
      })),
    })) as typeof fetch;
  const holders = await getTokenLargestAccounts(
    "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    3,
  );
  assert.equal(holders.length, 3);
});
