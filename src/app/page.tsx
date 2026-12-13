import Link from "next/link";
import { TokenSearch } from "@/components/TokenSearch";
import { Chip, SectionCard } from "@/components/ui";

const HOW_IT_WORKS = [
  {
    step: "01",
    title: "Search",
    body: "Paste a Solana mint address or a ticker. TRACEPOINT resolves the token and pulls live market data from the CoinGecko API.",
  },
  {
    step: "02",
    title: "Investigate",
    body: "The engine reads price, liquidity, holder and trading patterns and assembles a due-diligence memo — every claim linked to its source.",
  },
  {
    step: "03",
    title: "Verify",
    body: "Check the evidence yourself. Each memo carries its sources and a proof record, so a finding is only as strong as the data behind it.",
  },
];

const SIGNALS = [
  { label: "Liquidity depth", note: "Thin pools move fast — on small caps, size is the story." },
  { label: "Holder concentration", note: "A few wallets holding most of the supply is a risk to price, not a verdict." },
  { label: "Trading patterns", note: "Volume spikes, wash-like flow and sudden holder churn get flagged for a closer look." },
  { label: "Contract & metadata", note: "Mint authority, freeze authority and metadata mismatches, checked against the chain." },
];

export default function Home() {
  return (
    <div className="w-full">
      {/* ── Hero ─────────────────────────────────────────── */}
      <section className="relative overflow-hidden">
        <div aria-hidden="true" className="hero-grid absolute inset-0" />
        <div aria-hidden="true" className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-accent-500/60 to-transparent" />
        <div className="relative mx-auto w-full max-w-6xl px-4 pt-14 pb-12 sm:px-6 sm:pt-20 sm:pb-16">
          <div className="flex flex-wrap items-center gap-2">
            <Chip tone="accent">Long Tail Hackathon · Analytics, Data &amp; Media</Chip>
            <Chip>Solana</Chip>
            <Chip>Data by CoinGecko API</Chip>
          </div>

          <h1 className="mt-6 max-w-3xl text-4xl leading-[1.05] font-extrabold tracking-tight text-mist-50 sm:text-5xl md:text-6xl">
            Know what you&apos;re
            <span className="text-accent-400"> holding</span> before
            the market tells you.
          </h1>

          <p className="mt-5 max-w-2xl text-base leading-relaxed text-mist-300 sm:text-lg">
            TRACEPOINT is a token due-diligence platform for Solana. Paste an
            address or a ticker and get a sourced forensic memo — live market
            data, holder and liquidity signals, and evidence you can verify,
            instead of vibes from a timeline.
          </p>

          <div className="mt-8 max-w-2xl">
            <TokenSearch />
          </div>

          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
            <Link
              href="/investigate"
              className="inline-flex min-h-12 items-center justify-center rounded-xl bg-accent-500 px-6 text-[15px] font-semibold text-ink-950 transition-colors hover:bg-accent-400"
            >
              Open the investigation workspace
            </Link>
            <a
              href="#how-it-works"
              className="inline-flex min-h-12 items-center justify-center rounded-xl border border-ink-600 bg-ink-900 px-6 text-[15px] font-semibold text-mist-100 transition-colors hover:border-ink-500 hover:bg-ink-800"
            >
              How it works
            </a>
          </div>
        </div>
      </section>

      {/* ── How it works ─────────────────────────────────── */}
      <section id="how-it-works" className="mx-auto w-full max-w-6xl scroll-mt-20 px-4 py-12 sm:px-6">
        <p className="text-xs font-semibold tracking-[0.18em] text-accent-400 uppercase">
          How it works
        </p>
        <h2 className="mt-2 max-w-xl text-2xl font-extrabold tracking-tight text-mist-50 sm:text-3xl">
          Search. Investigate. Verify.
        </h2>
        <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-mist-500">
          Three steps, no black box. The memo shows its work at every stage,
          so you can disagree with it — with evidence.
        </p>

        <ol className="mt-8 grid gap-4 md:grid-cols-3">
          {HOW_IT_WORKS.map((item) => (
            <li
              key={item.step}
              className="rounded-2xl border border-ink-700 bg-ink-900 p-6"
            >
              <p aria-hidden="true" className="font-mono text-sm font-bold text-accent-400">
                {item.step}
              </p>
              <h3 className="mt-3 text-lg font-bold text-mist-50">{item.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-mist-300">{item.body}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* ── What gets checked ────────────────────────────── */}
      <section className="mx-auto w-full max-w-6xl px-4 py-12 sm:px-6">
        <SectionCard
          title="What the memo checks"
          description="Four lenses on every token. Each one is a signal to investigate further — not a score to blindly trust."
        >
          <ul className="grid gap-4 sm:grid-cols-2">
            {SIGNALS.map((signal) => (
              <li
                key={signal.label}
                className="rounded-xl border border-ink-700 bg-ink-850 p-5"
              >
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-[15px] font-bold text-mist-50">{signal.label}</h3>
                  <Chip tone="neutral">Signal</Chip>
                </div>
                <p className="mt-2 text-sm leading-relaxed text-mist-300">{signal.note}</p>
              </li>
            ))}
          </ul>
          <p className="mt-5 text-sm leading-relaxed text-mist-500">
            Live now: the investigation workspace below runs on real CoinGecko
            market data. Its intelligence engine checks five signal families
            and writes a deterministic memo with every figure sourced, and
            the proof layer fingerprints each memo with SHA-256 so it can be
            verified.
          </p>
        </SectionCard>
      </section>

      {/* ── Trust / uncertainty ──────────────────────────── */}
      <section className="mx-auto w-full max-w-6xl px-4 py-12 sm:px-6">
        <div className="rounded-2xl border border-signal-warn/30 bg-signal-warn/5 p-6 sm:p-8">
          <h2 className="text-xl font-extrabold tracking-tight text-mist-50 sm:text-2xl">
            Honest about uncertainty
          </h2>
          <p className="mt-3 max-w-3xl text-[15px] leading-relaxed text-mist-300">
            On-chain patterns can flag issues worth investigating. They cannot
            prove fraud, and they cannot tell you what a wallet holder
            intends. TRACEPOINT shows you the evidence, cites every source,
            and says plainly where the data runs out — so a red flag reads as
            “look closer”, never as a verdict.
          </p>
          <ul className="mt-5 grid gap-3 text-sm text-mist-300 sm:grid-cols-3">
            <li className="rounded-xl border border-ink-700 bg-ink-900/70 p-4">
              <span className="font-semibold text-mist-50">Sourced, always.</span>
              <span className="mt-1 block leading-relaxed text-mist-500">
                Every claim in a memo links back to the data it came from.
              </span>
            </li>
            <li className="rounded-xl border border-ink-700 bg-ink-900/70 p-4">
              <span className="font-semibold text-mist-50">No fabricated data.</span>
              <span className="mt-1 block leading-relaxed text-mist-500">
                If a source is unavailable, the memo says so instead of guessing.
              </span>
            </li>
            <li className="rounded-xl border border-ink-700 bg-ink-900/70 p-4">
              <span className="font-semibold text-mist-50">Not investment advice.</span>
              <span className="mt-1 block leading-relaxed text-mist-500">
                A memo informs your own judgement. It never replaces it.
              </span>
            </li>
          </ul>
        </div>
      </section>

      {/* ── CTA ──────────────────────────────────────────── */}
      <section className="mx-auto w-full max-w-6xl px-4 pt-4 pb-16 sm:px-6">
        <div className="flex flex-col items-start gap-5 rounded-2xl border border-accent-500/30 bg-accent-950/40 p-6 sm:p-8 md:flex-row md:items-center md:justify-between">
          <div>
            <h2 className="text-xl font-extrabold tracking-tight text-mist-50 sm:text-2xl">
              Got a token you&apos;re unsure about?
            </h2>
            <p className="mt-2 max-w-xl text-[15px] leading-relaxed text-mist-300">
              Run it through the workspace. Live CoinGecko market data and
              on-chain evidence are pulled in, checked by the intelligence
              engine, and written up as a sourced memo you can verify.
            </p>
          </div>
          <Link
            href="/investigate"
            className="inline-flex min-h-12 shrink-0 items-center justify-center rounded-xl bg-accent-500 px-6 text-[15px] font-semibold text-ink-950 transition-colors hover:bg-accent-400"
          >
            Start an investigation
          </Link>
        </div>
        <p className="mt-6 text-center text-xs text-mist-600">
          Data by CoinGecko API · Built for the Long Tail Hackathon (Superteam
          Earn × CoinGecko) · Analytics, Data &amp; Media track
        </p>
      </section>
    </div>
  );
}
