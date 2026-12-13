/**
 * GET /api/evidence?address=<mint>
 *
 * Every figure behind a token, each with its source URL and label, for
 * the evidence panel. Figures that could not be obtained are listed in
 * `unavailable` — structured (field, source, reason, retrievedAt,
 * retryable) — never shown as zero or a guess.
 *
 * Authority figures use explicit states: an unverified authority is
 * shown as "Unknown", never as "Revoked". Reliability: per-client rate
 * limiting (30/min), request coalescing for concurrent identical
 * lookups, and a bounded cache (200 entries, 60s TTL). A cache hit
 * returns the original `fetchedAt` — the retrieval time.
 */

import { NextResponse, type NextRequest } from "next/server";
import {
  COINGECKO_ATTRIBUTION,
  CoinGeckoError,
  coinGeckoCoinSource,
  getCoinMarket,
  getOnchainToken,
  geckoTerminalTokenSource,
} from "@/lib/coingecko";
import { getOnChainInfo, isValidPublicKey, solscanTokenSource } from "@/lib/solana";
import {
  apiRateLimiter,
  BoundedCache,
  clientKey,
  coalesce,
  tooManyRequestsBody,
} from "@/lib/rate-limit";
import {
  makeUnavailableField,
  toApiErrorBody,
  type EvidenceItem,
  type EvidenceResponse,
  type UnavailableField,
} from "@/lib/types";

/** Successful evidence responses only; keyed by mint address. */
const evidenceCache = new BoundedCache<EvidenceResponse>({
  maxEntries: 200,
  defaultTtlMs: 60_000,
});

function usd(n: number | null): string {
  if (n === null) return "Unavailable";
  return n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: n < 1 ? 6 : 2,
  });
}

function pct(n: number | null): string {
  if (n === null) return "Unavailable";
  return `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;
}

function num(n: number | null): string {
  if (n === null) return "Unavailable";
  return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

export async function GET(req: NextRequest) {
  const address = req.nextUrl.searchParams.get("address")?.trim() ?? "";

  if (!address) {
    return NextResponse.json(
      {
        error: {
          kind: "bad-request",
          message: "Missing required query parameter: ?address=<mint>.",
          status: 400,
        },
      },
      { status: 400 },
    );
  }
  if (!isValidPublicKey(address)) {
    return NextResponse.json(
      {
        error: {
          kind: "invalid-address",
          message: "Not a valid Solana address (base58 public key, exactly 32 bytes when decoded).",
          status: 400,
        },
      },
      { status: 400 },
    );
  }

  const limit = apiRateLimiter.check(`evidence:${clientKey(req)}`);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: tooManyRequestsBody(limit.retryAfterSeconds ?? 60) },
      { status: 429 },
    );
  }

  const cacheKey = `evidence:${address}`;
  const cached = evidenceCache.get(cacheKey);
  if (cached) {
    // Original `fetchedAt` is preserved: it is the retrieval time.
    return NextResponse.json(cached.value);
  }

  try {
    const body = await coalesce(cacheKey, () => buildEvidence(address));
    evidenceCache.set(cacheKey, body);
    return NextResponse.json(body);
  } catch (err) {
    if (err instanceof CoinGeckoError && err.kind === "not-found") {
      return NextResponse.json(
        {
          error: {
            kind: "not-found",
            message: "No token found on Solana for this address.",
            status: 404,
          },
        },
        { status: 404 },
      );
    }
    const body = toApiErrorBody(err);
    return NextResponse.json({ error: body }, { status: body.status });
  }
}

/** Upstream fetch for one mint address. */
async function buildEvidence(address: string): Promise<EvidenceResponse> {
  const token = await getOnchainToken(address);
  const retrievedAt = new Date().toISOString();

  const unavailable: UnavailableField[] = [];
  const [marketRes, onChainRes] = await Promise.allSettled([
    token.coingeckoCoinId
      ? getCoinMarket(token.coingeckoCoinId)
      : Promise.reject(new Error("no-linked-coin")),
    getOnChainInfo(address),
  ]);

  const items: EvidenceItem[] = [];
  const cgSource = geckoTerminalTokenSource(address);

  items.push({
    label: "Token",
    value: `${token.name} (${token.symbol})`,
    displayValue: `${token.name} (${token.symbol})`,
    source: cgSource,
  });
  items.push({
    label: "Mint address",
    value: address,
    displayValue: address,
    source: solscanTokenSource(address),
  });
  items.push({
    label: "Price (USD)",
    value: token.priceUsd === null ? null : String(token.priceUsd),
    displayValue: usd(token.priceUsd),
    source: cgSource,
    note: "CoinGecko onchain price across tracked pools.",
  });
  items.push({
    label: "Fully diluted valuation (USD)",
    value: token.fdvUsd === null ? null : String(token.fdvUsd),
    displayValue: usd(token.fdvUsd),
    source: cgSource,
  });
  if (token.marketCapUsd !== null) {
    items.push({
      label: "Market cap (USD)",
      value: String(token.marketCapUsd),
      displayValue: usd(token.marketCapUsd),
      source: cgSource,
    });
  }
  items.push({
    label: "Total reserve / liquidity (USD)",
    value:
      token.totalReserveUsd === null ? null : String(token.totalReserveUsd),
    displayValue: usd(token.totalReserveUsd),
    source: cgSource,
    note: "Total reserves across tracked pools.",
  });
  items.push({
    label: "Total supply",
    value:
      token.totalSupply === null ? null : String(token.totalSupply),
    displayValue:
      token.totalSupply === null
        ? "Unavailable"
        : `${num(token.totalSupply)} ${token.symbol}`,
    source: cgSource,
  });

  if (marketRes.status === "fulfilled" && token.coingeckoCoinId) {
    const m = marketRes.value;
    const src = coinGeckoCoinSource(token.coingeckoCoinId);
    items.push({
      label: "Market price (USD)",
      value: m.priceUsd === null ? null : String(m.priceUsd),
      displayValue: usd(m.priceUsd),
      source: src,
    });
    items.push({
      label: "Market cap (USD)",
      value: m.marketCapUsd === null ? null : String(m.marketCapUsd),
      displayValue: usd(m.marketCapUsd),
      source: src,
    });
    items.push({
      label: "24h trading volume (USD)",
      value:
        m.totalVolumeUsd24h === null ? null : String(m.totalVolumeUsd24h),
      displayValue: usd(m.totalVolumeUsd24h),
      source: src,
    });
    items.push({
      label: "Price change, 24h",
      value:
        m.priceChange24hPct === null ? null : String(m.priceChange24hPct),
      displayValue: pct(m.priceChange24hPct),
      source: src,
    });
    items.push({
      label: "Price change, 7d",
      value:
        m.priceChange7dPct === null ? null : String(m.priceChange7dPct),
      displayValue: pct(m.priceChange7dPct),
      source: src,
    });
    items.push({
      label: "Price change, 30d",
      value:
        m.priceChange30dPct === null ? null : String(m.priceChange30dPct),
      displayValue: pct(m.priceChange30dPct),
      source: src,
    });
  } else {
    unavailable.push(
      makeUnavailableField(
        "market",
        "coingecko",
        token.coingeckoCoinId
          ? "Market data unavailable from CoinGecko."
          : "This token has no linked CoinGecko coin, so market data is unavailable.",
        token.coingeckoCoinId !== null,
        retrievedAt,
      ),
    );
  }

  if (onChainRes.status === "fulfilled") {
    const o = onChainRes.value;
    const src = solscanTokenSource(address);
    if (o.topHoldersUnavailableReason) {
      unavailable.push(
        makeUnavailableField(
          "topHolders",
          "solana-rpc",
          `Top-holder data unavailable: ${o.topHoldersUnavailableReason}`,
          true,
          retrievedAt,
        ),
      );
    }
    if (o.holderAttributionUnavailableReason) {
      unavailable.push(
        makeUnavailableField(
          "topHolders",
          "solana-rpc",
          `Holder attribution unavailable: ${o.holderAttributionUnavailableReason} Holders are reported as raw token accounts.`,
          true,
          retrievedAt,
        ),
      );
    }
    items.push({
      label: "On-chain supply",
      value: o.supply,
      displayValue:
        o.supplyUiAmount === null
          ? "Unavailable"
          : `${num(o.supplyUiAmount)} ${token.symbol}`,
      source: src,
    });
    // Authority states are explicit: unknown is "Unknown", never "Revoked".
    const mintState = o.mintAuthorityState;
    items.push({
      label: "Mint authority",
      value: mintState.status === "active" ? mintState.address : null,
      displayValue:
        mintState.status === "active"
          ? mintState.address
          : mintState.status === "revoked"
            ? "Revoked (none)"
            : "Unknown — could not be verified",
      source: src,
      note:
        mintState.status === "active"
          ? "The mint authority can create new tokens."
          : mintState.status === "revoked"
            ? "No new tokens can be minted."
            : "The mint authority could not be verified, so revocation cannot be claimed.",
    });
    const freezeState = o.freezeAuthorityState;
    items.push({
      label: "Freeze authority",
      value: freezeState.status === "active" ? freezeState.address : null,
      displayValue:
        freezeState.status === "active"
          ? freezeState.address
          : freezeState.status === "revoked"
            ? "Revoked (none)"
            : "Unknown — could not be verified",
      source: src,
      note:
        freezeState.status === "active"
          ? "The freeze authority can freeze holder accounts."
          : freezeState.status === "revoked"
            ? "No account can be frozen."
            : "The freeze authority could not be verified, so revocation cannot be claimed.",
    });
    const top = o.topHolders[0];
    if (top) {
      // An unattributed entry is a raw token account, not a verified wallet.
      const isOwner = top.attribution === "owner";
      items.push({
        label: isOwner ? "Largest sampled holder" : "Largest sampled token account",
        value: top.address,
        displayValue: `${top.address.slice(0, 8)}… (${top.sharePercent === null ? "?" : `${top.sharePercent.toFixed(2)}%`} of supply)`,
        source: src,
        note: isOwner
          ? "Largest resolved owner within the sampled top 10 token accounts."
          : "Owner could not be resolved, so this is the largest raw token account in the sample, not a verified wallet.",
      });
    }
    const sampleSize = o.topTokenAccounts.length;
    const attributedCount = o.topTokenAccounts.filter(
      (a) => a.owner !== null,
    ).length;
    items.push({
      label: "Owner concentration among sampled top 10 token accounts",
      value:
        o.topHoldersSharePercent === null
          ? null
          : String(o.topHoldersSharePercent),
      displayValue:
        o.topHoldersSharePercent === null
          ? "Unavailable"
          : `${o.topHoldersSharePercent.toFixed(2)}% of supply`,
      source: src,
      note: `Sample of the ${sampleSize} largest token accounts; owners resolved for ${attributedCount} of ${sampleSize}. Aggregated by owner where resolved. A wallet may hold further accounts outside the sample, so this is not a complete holder ranking.`,
    });
    if (
      o.topTokenAccountsSharePercent !== null &&
      o.topTokenAccountsSharePercent !== o.topHoldersSharePercent
    ) {
      items.push({
        label: "Sampled top 10 token accounts, combined share",
        value: String(o.topTokenAccountsSharePercent),
        displayValue: `${o.topTokenAccountsSharePercent.toFixed(2)}% of supply`,
        source: src,
        note: "Raw token-account concentration within the sample, before owner aggregation.",
      });
    }
  } else {
    unavailable.push(
      makeUnavailableField(
        "onChain",
        "solana-rpc",
        "On-chain data unavailable from Solana RPC.",
        true,
        retrievedAt,
      ),
    );
  }

  // Provider/timestamp metadata per item (roadmap §3.4): every
  // evidence block names who produced it and when it was retrieved.
  for (const item of items) {
    item.provider = item.source.label.toLowerCase().includes("solscan")
      ? "solana-rpc"
      : "coingecko-onchain";
    item.retrievedAt = retrievedAt;
  }

  const body: EvidenceResponse = {
    address,
    token: { name: token.name, symbol: token.symbol },
    items,
    unavailable,
    fetchedAt: retrievedAt,
    attribution: COINGECKO_ATTRIBUTION,
  };
  return body;
}
