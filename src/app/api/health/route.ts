/**
 * Health / status — honest state of each layer, never fake data.
 * Milestones 2–4: the data layer is live, the intelligence engine is
 * implemented, and the proof layer is implemented (devnet). CoinGecko +
 * Solana checks are cached 60s so a health poll does not burn API calls.
 */

import { NextResponse } from "next/server";
import { pingCoinGecko } from "@/lib/coingecko";
import { getSolanaHealth } from "@/lib/solana";

const CACHE_TTL_MS = 60_000;

interface HealthCache {
  at: number;
  coingeckoReachable: boolean;
  solanaReachable: boolean;
}

let cached: HealthCache | null = null;

export async function GET() {
  const now = Date.now();
  if (!cached || now - cached.at > CACHE_TTL_MS) {
    const [coingeckoReachable, solanaReachable] = await Promise.all([
      pingCoinGecko(),
      getSolanaHealth(),
    ]);
    cached = { at: now, coingeckoReachable, solanaReachable };
  }

  const keyConfigured = Boolean(process.env.COINGECKO_API_KEY);
  const dataLayerLive = keyConfigured && cached.coingeckoReachable;

  return NextResponse.json({
    service: "tracepoint",
    milestone: 4,
    status: dataLayerLive && cached.solanaReachable ? "live" : "degraded",
    dataLayer: dataLayerLive
      ? cached.solanaReachable
        ? "live"
        : "degraded"
      : keyConfigured
        ? "degraded"
        : "not-configured",
    coingecko: {
      keyConfigured,
      reachable: cached.coingeckoReachable,
    },
    solanaRpc: {
      reachable: cached.solanaReachable,
    },
    analysisEngine: "implemented",
    proofLayer: "implemented",
    checkedAt: new Date(cached.at).toISOString(),
  });
}
