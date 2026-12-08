/**
 * GET /api/token?query=<address|ticker>
 *
 * Resolve the input, then return the full token + market + on-chain
 * picture in one response. `token` is always present on a 200;
 * `market` / `onChain` are null when their source failed — see
 * `unavailable` for why. Nothing is ever fabricated.
 */

import { NextResponse, type NextRequest } from "next/server";
import {
  COINGECKO_ATTRIBUTION,
  CoinGeckoError,
  getCoinMarket,
  getOnchainToken,
} from "@/lib/coingecko";
import { resolveToken } from "@/lib/resolve-token";
import { getOnChainInfo } from "@/lib/solana";
import {
  toApiErrorBody,
  type TokenOverview,
  type UnavailableField,
} from "@/lib/types";

export async function GET(req: NextRequest) {
  const query = req.nextUrl.searchParams.get("query")?.trim() ?? "";
  if (!query) {
    return NextResponse.json(
      {
        error: {
          kind: "bad-request",
          message: "Missing required query parameter: ?query=<address|ticker>.",
          status: 400,
        },
      },
      { status: 400 },
    );
  }

  const resolved = await resolveToken(query);
  if (!resolved.ok) {
    return NextResponse.json(
      { error: resolved.error },
      { status: resolved.error.status },
    );
  }
  const { address } = resolved.token;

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
      : Promise.reject(
          new Error("Token has no linked CoinGecko coin id."),
        ),
    getOnChainInfo(address),
  ]);

  let market: TokenOverview["market"] = null;
  if (marketRes.status === "fulfilled") {
    market = marketRes.value;
  } else {
    unavailable.push({
      field: "market",
      reason: token.coingeckoCoinId
        ? `Market data unavailable: ${reasonOf(marketRes.reason)}`
        : "This token has no linked CoinGecko coin, so market data (24h volume, price changes) is unavailable.",
    });
  }

  let onChain: TokenOverview["onChain"] = null;
  if (onChainRes.status === "fulfilled") {
    onChain = onChainRes.value;
    if (onChain.topHoldersUnavailableReason) {
      unavailable.push({
        field: "topHolders",
        reason: `Top-holder data unavailable: ${onChain.topHoldersUnavailableReason}`,
      });
    }
  } else {
    unavailable.push({
      field: "onChain",
      reason: `On-chain data unavailable: ${reasonOf(onChainRes.reason)}`,
    });
  }

  const overview: TokenOverview = {
    token,
    market,
    onChain,
    unavailable,
    fetchedAt: new Date().toISOString(),
    attribution: COINGECKO_ATTRIBUTION,
  };
  return NextResponse.json(overview);
}

function reasonOf(err: unknown): string {
  return err instanceof Error ? err.message : "unknown error";
}
