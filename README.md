# TRACEPOINT

**On-chain Market Forensics & Intelligence for Solana tokens.**

Paste a Solana mint address or a ticker and get a sourced due-diligence
memo: live market data, holder and liquidity signals, and evidence you can
verify — instead of vibes from a timeline.

Built for the **Long Tail Hackathon** (Superteam Earn × CoinGecko) —
**Analytics, Data & Media track**. Submissions close **15 Dec 2026, 23:59 UTC**.

## Current status — all 4 milestones done ✅

**Live:** https://tracepoint-preshly90s-projects.vercel.app

All four milestones are integrated and deployed:

- **Milestone 1 — Application shell:** landing page with hero, token
  search, “Search → Investigate → Verify”, and an honest-uncertainty
  trust section; investigation workspace (`/investigate`) with a token
  identity block and tabbed sections for Overview, Charts, Evidence,
  Intelligence and Proof; history page (`/history`) for past memos;
  responsive top nav with active state and mobile menu, footer with
  CoinGecko attribution, accessibility basics (semantic headings,
  visible focus rings, 44px+ touch targets).
- **Milestone 2 — Data layer (live):** CoinGecko Pro API accessed
  server-side only, ticker → mint resolution with base58 validation,
  and API routes for token overview, market chart, evidence capture,
  health and verification (`/api/token`, `/api/chart`,
  `/api/evidence`, `/api/health`, `/api/verify`). Live data verified
  on the deployed site (USDC ~$1.00, SOL ~$59.91); an invalid address
  returns an honest 404. Nothing is ever fabricated — a source that
  fails shows an empty state and the reason.
- **Milestone 3 — Intelligence engine + memo writer:** five
  deterministic signal detectors (liquidity deterioration, volume
  anomalies, price–liquidity divergence, exit impact, holder
  concentration & authority risks) whose findings — grouped high /
  watch / info, each citing its source data and a confidence level —
  feed a plain-language memo with a qualified verdict, red flags and
  cited evidence. Memos are stored locally and listed in History.
- **Milestone 4 — Proof layer:** memo fingerprinting (canonical JSON
  → SHA-256, 64-char hex fingerprint) and a devnet-only anchor via the
  Solana Memo program, plus `/api/verify` to check a fingerprint
  against the on-chain memo. Anchoring proves a fingerprint was
  recorded on-chain at a particular time; it does not prove every
  analytical conclusion in the memo is true.
- **Dec 9 upgrades — classification, reliability, depth,
  differentiation, product, presentation:** address classification
  (wallet / program / SPL or Token-2022 mint / token account / PDA /
  unknown) at the investigation entry point; authority states
  (active / revoked / unknown — never revoked on a failed lookup);
  owner-attributed top holders; structured unavailable-data reasons;
  coverage-aware verdicts (adequate / partial / insufficient);
  explicit demo mode (a failed real lookup is an error, never silent
  fixture data); per-pool volume history and pool-aware exit
  simulation; liquidity migration intelligence, incident
  reconstruction and per-finding confidence; shareable reports with
  stable public links, JSON export, public verification page, token
  comparison and watchlists; six workspaces (Overview, Liquidity
  Intelligence, Market Reconstruction, Wallet Intelligence,
  Investigation Reports, Proof & Verification).

**Tests: 394/394 pass; TypeScript, lint and production build green.**

## Known limitations

- **Top-holders data works on the live site for normal tokens** via
  a dedicated Helius RPC (`SOLANA_RPC_URL`, tried first with public
  endpoints as fallback; verified live: PYTH top 10 holders, 45.6%
  top-10 share). For mega-tokens with millions of holders (USDC,
  wSOL) the RPC refuses the call, so top-holders still shows as
  unavailable for those — the app discloses this itself, and the
  holder-authority detector reports the gap instead of running on
  missing data.
- **The live devnet anchor is not yet demonstrated:** the fingerprint
  + verification flow is delivered and working; the remaining step is
  a live on-chain anchor transaction, blocked on Solana faucet funding
  for devnet SOL.

## Roadmap

| Milestone | Scope | Status |
| --- | --- | --- |
| 1 | Application shell | ✅ Done |
| 2 | Data layer — CoinGecko Pro API (server-side routes), token resolution, evidence capture | ✅ Done |
| 3 | Analysis engine — liquidity / concentration / trading-pattern signals + memo writer | ✅ Done |
| 4 | Proof layer — memo fingerprinting and verification record | ✅ Done |
| 5 | Demo video (≤ 3 min) + Superteam Earn submission | In progress — demo video recording; not yet submitted |

Extension points for the data / analysis / proof workstreams are documented
in [`src/lib/README.md`](src/lib/README.md).

## Stack

- **Next.js 16** (App Router, React 19, TypeScript)
- **Tailwind CSS 4** (CSS-first theme tokens in `src/app/globals.css`)
- **Vercel** hosting; CoinGecko Pro API accessed server-side only

## Getting started

```bash
npm install
cp .env.local.example .env.local   # add COINGECKO_API_KEY (server-side only)
npm run dev
```

Open http://localhost:3000.

### Environment variables

| Variable | Where | Notes |
| --- | --- | --- |
| `COINGECKO_API_KEY` | `.env.local` (gitignored) + Vercel Production/Preview | Pro key, header `x-cg-pro-api-key`, base `https://pro-api.coingecko.com/api/v3`. **Never** commit it, never expose it to browser code, never prefix it with `NEXT_PUBLIC_`. |
| `SOLANA_RPC_URL` | `.env.local` (gitignored) + Vercel Production/Preview | Dedicated Solana JSON-RPC endpoint URL (e.g. a Helius `https://mainnet.helius-rpc.com/?api-key=…` URL), tried first for all on-chain reads; the free public endpoints remain as fallback. Optional — without it the public endpoints are used and top-holders 403s from Vercel. **Never** commit it, never expose it to browser code, never prefix it with `NEXT_PUBLIC_`. |

## Honest uncertainty

On-chain patterns can flag issues worth investigating. They cannot prove
fraud, and they cannot tell you what a wallet holder intends. TRACEPOINT
shows the evidence, cites every source, and says plainly where the data
runs out — a red flag reads as “look closer”, never as a verdict. This is a
research tool, not investment advice.

## Attribution

Data by [CoinGecko API](https://www.coingecko.com/en/api).
