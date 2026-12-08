# `src/lib/` — server-side modules

All four milestones are now live in this directory: the application shell,
the CoinGecko data layer, the intelligence engine with its deterministic
memo writer, and the proof layer (SHA-256 fingerprinting and verification).
This directory is where the server-side work lands. **Nothing in here may call the CoinGecko API from
browser code** — all external data access goes through Next.js API routes
under `src/app/api/`, which run server-side.

## Where things go

| Milestone | Module | File(s) | Notes |
| --- | --- | --- | --- |
| 2 — Data layer | CoinGecko client (Pro API, `x-cg-pro-api-key` header, base `https://pro-api.coingecko.com/api/v3`) | `src/lib/coingecko.ts` | Server-only. Key read from `COINGECKO_API_KEY` env var. Never import from a client component. |
| 2 — Data layer | Token resolution (ticker → mint address, address validation) | `src/lib/resolve-token.ts` | Base58 validation already lives in `TokenSearch` / `InvestigateWorkspace` — reuse, don't duplicate. |
| 2 — Data layer | API routes: token overview, market chart, evidence capture | `src/app/api/token/route.ts`, `src/app/api/chart/route.ts`, `src/app/api/evidence/route.ts` | Return typed JSON or an honest error. Never fabricate a price, holder count or finding when a source is down. |
| 3 — Analysis engine | Signal detectors (liquidity, concentration, trading patterns) + memo writer | `src/lib/signals/`, `src/lib/memo.ts` | Every signal must cite its source data and a confidence level. |
| 3 — Analysis engine | Memo storage (history page) | `src/lib/history.ts` | Local-first; shape must match what `/history` renders. |
| 4 — Proof layer | Memo fingerprinting + anchoring | `src/lib/proof.ts` | Feeds the Proof tab in `InvestigateWorkspace`. |

## Rules for later workstreams

1. **Server-side only for secrets.** `COINGECKO_API_KEY` is a server env var
   (Vercel Production + Preview). No `NEXT_PUBLIC_` prefix, no client fetch
   to `pro-api.coingecko.com`.
2. **No fake data, ever.** If a source fails, the UI shows the empty state
   and the reason — it never renders invented metrics.
3. **Uncertainty is a feature.** Patterns flag issues for investigation; they
   do not prove fraud or wallet intent. Keep that language in the UI and in
   memo copy.
4. **Types first.** Add shared types in `src/lib/types.ts` before wiring the
   workspace panels to real data.
