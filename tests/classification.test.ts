import test from "node:test";
import assert from "node:assert/strict";
import { PublicKey } from "@solana/web3.js";
import {
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { classifyAddress } from "../src/lib/classify";

const originalFetch = globalThis.fetch;

const SYSTEM_PROGRAM_ID = "11111111111111111111111111111111";
const BPF_LOADER_UPGRADEABLE_ID =
  "BPFLoaderUpgradeable11111111111111111111111";
const METAPLEX_METADATA_PROGRAM_ID =
  "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";
const MEMO_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

function rpcResponse(result: unknown): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

/** Deterministic address from a repeated byte. */
function pk(fill: number): string {
  return new PublicKey(new Uint8Array(32).fill(fill)).toBase58();
}

interface AccountFixture {
  lamports: number;
  owner: string;
  executable: boolean;
  /** Raw account data bytes. */
  data: Uint8Array;
}

function accountValue(f: AccountFixture) {
  return {
    lamports: f.lamports,
    owner: f.owner,
    executable: f.executable,
    rentEpoch: 0,
    data: [Buffer.from(f.data).toString("base64"), "base64"],
  };
}

/** 82-byte SPL Token mint. */
function mintBytes(opts: {
  supply?: bigint;
  decimals?: number;
  mintAuthority?: Uint8Array | null;
}): Uint8Array {
  const buf = new Uint8Array(82);
  const view = new DataView(buf.buffer);
  if (opts.mintAuthority) {
    view.setUint32(0, 1, true);
    buf.set(opts.mintAuthority, 4);
  }
  view.setBigUint64(36, opts.supply ?? BigInt(1000000000000), true);
  view.setUint8(44, opts.decimals ?? 6);
  view.setUint8(45, 1);
  return buf;
}

/**
 * Token-2022 mint: 82-byte base mint, zero padding to 165, then the
 * AccountType byte (1 = Mint) at offset 165, per the spl-token layout.
 */
function token2022MintBytes(): Uint8Array {
  const buf = new Uint8Array(166);
  buf.set(mintBytes({ decimals: 9, supply: BigInt(5000000000) }), 0);
  buf[165] = 1; // AccountType.Mint
  return buf;
}

/** 165-byte SPL Token account. */
function tokenAccountBytes(mint: PublicKey, owner: PublicKey): Uint8Array {
  const buf = new Uint8Array(165);
  buf.set(mint.toBuffer(), 0);
  buf.set(owner.toBuffer(), 32);
  const view = new DataView(buf.buffer);
  view.setBigUint64(64, BigInt(2500000), true); // amount
  view.setUint32(72, 0, true); // no delegate
  view.setUint8(76, 1); // state: Initialized
  view.setUint32(77, 0, true); // not native
  view.setBigUint64(81, BigInt(0), true); // delegated amount
  view.setUint32(89, 0, true); // no close authority
  return buf;
}

/** Token-2022 account: 165-byte base + AccountType byte (2 = Account). */
function token2022AccountBytes(mint: PublicKey, owner: PublicKey): Uint8Array {
  const buf = new Uint8Array(166);
  buf.set(tokenAccountBytes(mint, owner), 0);
  buf[165] = 2; // AccountType.Account
  return buf;
}

/** Metaplex metadata account data for a mint (key 4 = MetadataV1). */
function metadataBytes(mint: PublicKey): Uint8Array {
  const buf = new Uint8Array(100);
  buf[0] = 4;
  buf.set(new Uint8Array(32).fill(0x09), 1); // update authority
  buf.set(mint.toBuffer(), 33);
  return buf;
}

const MINT = new PublicKey(USDC);
const OWNER = new PublicKey(new Uint8Array(32).fill(0x22));
const ATA = getAssociatedTokenAddressSync(MINT, OWNER).toBase58();
const METADATA_PDA = PublicKey.findProgramAddressSync(
  [
    Buffer.from("metadata"),
    new PublicKey(METAPLEX_METADATA_PROGRAM_ID).toBuffer(),
    MINT.toBuffer(),
  ],
  new PublicKey(METAPLEX_METADATA_PROGRAM_ID),
)[0].toBase58();

const FIXTURES: Record<string, AccountFixture> = {
  // SPL mint (USDC).
  [USDC]: {
    lamports: 1461600,
    owner: TOKEN_PROGRAM_ID.toBase58(),
    executable: false,
    data: mintBytes({}),
  },
  // Token-2022 mint.
  [pk(0x44)]: {
    lamports: 1461600,
    owner: TOKEN_2022_PROGRAM_ID.toBase58(),
    executable: false,
    data: token2022MintBytes(),
  },
  // Associated token account (a PDA by derivation).
  [ATA]: {
    lamports: 2039280,
    owner: TOKEN_PROGRAM_ID.toBase58(),
    executable: false,
    data: tokenAccountBytes(MINT, OWNER),
  },
  // Ordinary (non-ATA) token account.
  [pk(0x33)]: {
    lamports: 2039280,
    owner: TOKEN_PROGRAM_ID.toBase58(),
    executable: false,
    data: tokenAccountBytes(MINT, OWNER),
  },
  // Token-2022 token account.
  [pk(0x55)]: {
    lamports: 2039280,
    owner: TOKEN_2022_PROGRAM_ID.toBase58(),
    executable: false,
    data: token2022AccountBytes(MINT, OWNER),
  },
  // Wallet: system-owned, no data.
  [pk(0x77)]: {
    lamports: 1000000,
    owner: SYSTEM_PROGRAM_ID,
    executable: false,
    data: new Uint8Array(0),
  },
  // System-owned account with data (e.g. a nonce account).
  [pk(0x78)]: {
    lamports: 1000000,
    owner: SYSTEM_PROGRAM_ID,
    executable: false,
    data: new Uint8Array(80),
  },
  // Executable program: the SPL Token program itself.
  [TOKEN_PROGRAM_ID.toBase58()]: {
    lamports: 1000000,
    owner: BPF_LOADER_UPGRADEABLE_ID,
    executable: true,
    data: new Uint8Array(100),
  },
  // Metaplex metadata PDA for the USDC mint.
  [METADATA_PDA]: {
    lamports: 1000000,
    owner: METAPLEX_METADATA_PROGRAM_ID,
    executable: false,
    data: metadataBytes(MINT),
  },
  // Metadata-program-owned account whose address does NOT re-derive
  // from the mint in its data — must stay unknown, not PDA.
  [pk(0x88)]: {
    lamports: 1000000,
    owner: METAPLEX_METADATA_PROGRAM_ID,
    executable: false,
    data: metadataBytes(MINT),
  },
  // Account owned by an unrelated program, unsupported layout.
  [pk(0x99)]: {
    lamports: 1000000,
    owner: MEMO_PROGRAM_ID,
    executable: false,
    data: new Uint8Array(50),
  },
  // Token-program-owned account whose data parses as neither mint nor account.
  [pk(0xaa)]: {
    lamports: 1000000,
    owner: TOKEN_PROGRAM_ID.toBase58(),
    executable: false,
    data: new Uint8Array(10),
  },
};

function installFixtureFetch() {
  globalThis.fetch = (async (_url: string, init?: { body?: unknown }) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      method?: string;
      params?: unknown[];
    };
    assert.equal(body.method, "getAccountInfo");
    const address = String((body.params as unknown[])[0]);
    const fixture = FIXTURES[address];
    return rpcResponse({
      context: { slot: 1 },
      value: fixture ? accountValue(fixture) : null,
    });
  }) as typeof fetch;
}

test.beforeEach(() => {
  delete process.env.SOLANA_RPC_URL;
});

test.afterEach(() => {
  globalThis.fetch = originalFetch;
  delete process.env.SOLANA_RPC_URL;
});

test("invalid key is unknown with a reason and makes no RPC call", async () => {
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    return rpcResponse({});
  }) as typeof fetch;
  for (const bad of ["not an address!", "111", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v0"]) {
    const r = await classifyAddress(bad);
    assert.equal(r.class, "unknown");
    assert.match(r.reason, /not a valid Solana address/i);
    assert.match(r.reason, /no RPC call/i);
    assert.equal(r.evidence.owner, null);
    assert.equal(r.cluster, "mainnet-beta");
    assert.ok(!Number.isNaN(Date.parse(r.fetchedAt)));
  }
  assert.equal(calls, 0);
});

test("wallet: system-owned account with no data", async () => {
  installFixtureFetch();
  const r = await classifyAddress(pk(0x77));
  assert.equal(r.class, "wallet");
  assert.equal(r.evidence.executable, false);
  assert.equal(r.evidence.owner, SYSTEM_PROGRAM_ID);
  assert.equal(r.evidence.dataLength, 0);
  assert.equal(r.evidence.lamports, 1000000);
  assert.match(r.reason, /system-program-owned/i);
  assert.match(r.reason, /not necessarily a human-controlled wallet/i);
});

test("wallet: system-owned account with data is still a wallet, with the caveat", async () => {
  installFixtureFetch();
  const r = await classifyAddress(pk(0x78));
  assert.equal(r.class, "wallet");
  assert.equal(r.evidence.dataLength, 80);
  assert.match(r.reason, /not necessarily a human-controlled wallet/i);
});

test("off-curve address is not called a PDA merely for being off-curve", async () => {
  installFixtureFetch();
  // The associated token account address is off-curve, but here the
  // fixture is a plain system-owned account at that address.
  const offCurve = ATA;
  assert.equal(PublicKey.isOnCurve(new PublicKey(offCurve).toBuffer()), false);
  const saved = FIXTURES[offCurve];
  FIXTURES[offCurve] = {
    lamports: 1000000,
    owner: SYSTEM_PROGRAM_ID,
    executable: false,
    data: new Uint8Array(0),
  };
  try {
    const r = await classifyAddress(offCurve);
    assert.equal(r.class, "wallet");
    assert.notEqual(r.class, "pda");
  } finally {
    if (saved) FIXTURES[offCurve] = saved;
    else delete FIXTURES[offCurve];
  }
});

test("executable program: the SPL Token program itself", async () => {
  installFixtureFetch();
  const r = await classifyAddress(TOKEN_PROGRAM_ID.toBase58());
  assert.equal(r.class, "program");
  assert.equal(r.evidence.executable, true);
  assert.equal(r.evidence.owner, BPF_LOADER_UPGRADEABLE_ID);
  assert.match(r.reason, /executable program account/i);
});

test("SPL mint parses via the token program", async () => {
  installFixtureFetch();
  const r = await classifyAddress(USDC);
  assert.equal(r.class, "spl-mint");
  assert.equal(r.evidence.tokenProgram, "spl-token");
  assert.equal(r.evidence.decimals, 6);
  assert.equal(r.evidence.supply, "1000000000000");
  assert.equal(r.evidence.executable, false);
});

test("Token-2022 mint parses via the Token-2022 program", async () => {
  installFixtureFetch();
  const r = await classifyAddress(pk(0x44));
  assert.equal(r.class, "token-2022-mint");
  assert.equal(r.evidence.tokenProgram, "token-2022");
  assert.equal(r.evidence.decimals, 9);
  assert.equal(r.evidence.supply, "5000000000");
});

test("token account resolves mint and owner; a program-owned account is not a program", async () => {
  installFixtureFetch();
  const r = await classifyAddress(pk(0x33));
  assert.equal(r.class, "token-account");
  assert.notEqual(r.class, "program");
  assert.equal(r.evidence.mint, USDC);
  assert.equal(r.evidence.tokenAccountOwner, OWNER.toBase58());
  assert.equal(r.evidence.isAssociatedTokenAccount, false);
  assert.equal(r.evidence.tokenProgram, "spl-token");
});

test("associated token account is recognised by re-derivation", async () => {
  installFixtureFetch();
  const r = await classifyAddress(ATA);
  assert.equal(r.class, "token-account");
  assert.equal(r.evidence.isAssociatedTokenAccount, true);
  assert.match(r.reason, /associated token account/i);
  assert.match(r.reason, /program-derived/i);
});

test("Token-2022 token account parses", async () => {
  installFixtureFetch();
  const r = await classifyAddress(pk(0x55));
  assert.equal(r.class, "token-account");
  assert.equal(r.evidence.tokenProgram, "token-2022");
  assert.equal(r.evidence.mint, USDC);
});

test("PDA: Metaplex metadata account whose address re-derives from the mint", async () => {
  installFixtureFetch();
  const r = await classifyAddress(METADATA_PDA);
  assert.equal(r.class, "pda");
  assert.equal(r.evidence.controllingProgram, METAPLEX_METADATA_PROGRAM_ID);
  assert.equal(r.evidence.mint, USDC);
  assert.match(r.reason, /program-derived address/i);
});

test("PDA is not claimed when the address does not re-derive from the mint", async () => {
  installFixtureFetch();
  const r = await classifyAddress(pk(0x88));
  assert.equal(r.class, "unknown");
  assert.match(r.reason, /does not re-derive/i);
});

test("missing account is unknown with a reason", async () => {
  installFixtureFetch();
  const r = await classifyAddress(pk(0xbb));
  assert.equal(r.class, "unknown");
  assert.match(r.reason, /no account exists/i);
});

test("token-program-owned data that parses as neither mint nor account is unknown", async () => {
  installFixtureFetch();
  const r = await classifyAddress(pk(0xaa));
  assert.equal(r.class, "unknown");
  assert.match(r.reason, /does not parse as a mint or a token account/i);
});

test("account owned by an unrelated program with an unsupported layout is unknown", async () => {
  installFixtureFetch();
  const r = await classifyAddress(pk(0x99));
  assert.equal(r.class, "unknown");
  assert.match(r.reason, /no derivation evidence/i);
});

test("RPC failure on every endpoint is unknown, not a throw", async () => {
  globalThis.fetch = (async () => {
    throw new Error("connection reset");
  }) as typeof fetch;
  const r = await classifyAddress(USDC);
  assert.equal(r.class, "unknown");
  assert.match(r.reason, /RPC unavailable/i);
});

test("RPC timeout is unknown with a timeout reason", async () => {
  globalThis.fetch = ((_url: string, init?: { signal?: AbortSignal }) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(init.signal?.reason ?? new Error("aborted"));
      });
    })) as typeof fetch;
  const start = Date.now();
  const r = await classifyAddress(USDC, { timeoutMs: 50 });
  assert.equal(r.class, "unknown");
  assert.match(r.reason, /timed out/i);
  assert.ok(Date.now() - start < 5000, `took ${Date.now() - start}ms`);
});
