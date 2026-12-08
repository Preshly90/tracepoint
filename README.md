# TRACEPOINT

**On-chain Market Forensics & Intelligence for Solana tokens.**

Paste a Solana mint address or a ticker and get a sourced due-diligence
memo: live market data, holder and liquidity signals, and evidence you can
verify — instead of vibes from a timeline.

Built for the **Long Tail Hackathon** (Superteam Earn × CoinGecko) —
**AI Agents track**. Submissions close **15 Dec 2026, 23:59 UTC**.

## Current status — Milestone 1: application shell ✅

This repo currently contains the **polished, responsive, dark forensic
application shell only**:

- Landing page with hero, token search, “Search → Investigate → Verify”,
  and an honest-uncertainty trust section.
- Investigation workspace (`/investigate`) with a token identity block and
  tabbed sections for Overview, Charts, Evidence, Intelligence and Proof.
- History page shell (`/history`) for past memos.
- Responsive top nav with active state and mobile menu, footer with
  CoinGecko attribution, accessibility basics (semantic headings, visible
  focus rings, 44px+ touch targets).
- A health endpoint (`/api/health`) that reports honest
  `not-implemented` states.

**No data is live yet.** Every panel that will hold market data shows an
honest empty state — the shell never renders fabricated prices, holders or
findings.

## Roadmap

| Milestone | Scope | Status |
| --- | --- | --- |
| 1 | Application shell (this repo state) | ✅ Done |
| 2 | Data layer — CoinGecko Pro API (server-side routes), token resolution, evidence capture | Next |
| 3 | Analysis engine — liquidity / concentration / trading-pattern signals + memo writer | Planned |
| 4 | Proof layer — memo fingerprinting and verification record | Planned |
| 5 | Demo video (≤ 3 min) + Superteam Earn submission | Planned |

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

## Honest uncertainty

On-chain patterns can flag issues worth investigating. They cannot prove
fraud, and they cannot tell you what a wallet holder intends. TRACEPOINT
shows the evidence, cites every source, and says plainly where the data
runs out — a red flag reads as “look closer”, never as a verdict. This is a
research tool, not investment advice.

## Attribution

Data by [CoinGecko API](https://www.coingecko.com/en/api).
