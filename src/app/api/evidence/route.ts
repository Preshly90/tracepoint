/**
 * GET /api/evidence?address=<mint>
 *
 * Every figure behind a token, each with its source URL and label, for
 * the evidence panel. Figures that could not be obtained are listed in
 * `unavailable` — never shown as zero or a guess.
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
import { getOnChainInfo, solscanTokenSource } from "@/lib/solana";
import {
  toApiErrorBody,
  type EvidenceItem,
  type EvidenceResponse,
  type UnavailableField,
} from "@/lib/types";
import { isBase58Address } from "@/lib/solana";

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
  if (!isBase58Address(address)) {
    return NextResponse.json(
      {
        error: {
          kind: "invalid-address",
          message: "Not a valid Solana address (base58, 32–44 characters).",
          status: 400,
        },
      },
      { status: 400 },
    );
  }

  let token;
  try {
    token = await getOnchainToken(address);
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
    unavailable.push({
      field: "market",
      reason: token.coingeckoCoinId
        ? "Market data unavailable from CoinGecko."
        : "This token has no linked CoinGecko coin, so market data is unavailable.",
    });
  }

  if (onChainRes.status === "fulfilled") {
    const o = onChainRes.value;
    const src = solscanTokenSource(address);
    if (o.topHoldersUnavailableReason) {
      unavailable.push({
        field: "topHolders",
        reason: `Top-holder data unavailable: ${o.topHoldersUnavailableReason}`,
      });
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
    items.push({
      label: "Mint authority",
      value: o.mintAuthority,
      displayValue:
        o.mintAuthority === null ? "Revoked (none)" : o.mintAuthority,
      source: src,
      note:
        o.mintAuthority === null
          ? "No new tokens can be minted."
          : "The mint authority can create new tokens.",
    });
    items.push({
      label: "Freeze authority",
      value: o.freezeAuthority,
      displayValue:
        o.freezeAuthority === null ? "Revoked (none)" : o.freezeAuthority,
      source: src,
      note:
        o.freezeAuthority === null
          ? "No account can be frozen."
          : "The freeze authority can freeze holder accounts.",
    });
    const top = o.topHolders[0];
    if (top) {
      items.push({
        label: "Largest holder",
        value: top.address,
        displayValue: `${top.address.slice(0, 8)}… (${top.sharePercent === null ? "?" : `${top.sharePercent.toFixed(2)}%`} of supply)`,
        source: src,
      });
    }
    items.push({
      label: "Top 10 holders, combined share",
      value:
        o.topHoldersSharePercent === null
          ? null
          : String(o.topHoldersSharePercent),
      displayValue:
        o.topHoldersSharePercent === null
          ? "Unavailable"
          : `${o.topHoldersSharePercent.toFixed(2)}% of supply`,
      source: src,
    });
  } else {
    unavailable.push({
      field: "onChain",
      reason: "On-chain data unavailable from Solana RPC.",
    });
  }

  const body: EvidenceResponse = {
    address,
    token: { name: token.name, symbol: token.symbol },
    items,
    unavailable,
    fetchedAt: new Date().toISOString(),
    attribution: COINGECKO_ATTRIBUTION,
  };
  return NextResponse.json(body);
}
