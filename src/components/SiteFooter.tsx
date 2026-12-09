import Link from "next/link";

export function SiteFooter() {
  return (
    <footer className="border-t border-ink-700 bg-ink-900">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-10 sm:px-6 md:flex-row md:items-start md:justify-between">
        <div className="max-w-sm">
          <p className="text-sm font-extrabold tracking-[0.18em] text-mist-50">
            TRACEPOINT
          </p>
          <p className="mt-2 text-sm leading-relaxed text-mist-500">
            On-chain market forensics &amp; intelligence for Solana tokens.
            Patterns flag issues for investigation — they do not prove fraud
            or wallet intent.
          </p>
        </div>

        <nav aria-label="Footer" className="flex flex-col gap-1 text-sm">
          <span className="mb-1 text-xs font-semibold tracking-[0.14em] text-mist-500 uppercase">
            Product
          </span>
          <Link href="/" className="min-h-9 rounded px-1 py-1 text-mist-300 hover:text-mist-50">
            Home
          </Link>
          <Link href="/investigate" className="min-h-9 rounded px-1 py-1 text-mist-300 hover:text-mist-50">
            Investigate
          </Link>
          <Link href="/history" className="min-h-9 rounded px-1 py-1 text-mist-300 hover:text-mist-50">
            History
          </Link>
        </nav>

        <div className="flex flex-col gap-1 text-sm">
          <span className="mb-1 text-xs font-semibold tracking-[0.14em] text-mist-500 uppercase">
            Data
          </span>
          <p className="py-1 text-mist-300">Data by CoinGecko API</p>
          <p className="py-1 text-mist-500">
            Long Tail Hackathon · Analytics, Data &amp; Media track
          </p>
          <p className="py-1 text-mist-500">Solana · December 2026</p>
        </div>
      </div>
      <div className="border-t border-ink-700">
        <p className="mx-auto w-full max-w-6xl px-4 py-4 text-xs leading-relaxed text-mist-600 sm:px-6">
          TRACEPOINT is a research tool, not investment advice. Every finding
          in a memo is linked to its source so you can verify it yourself.
        </p>
      </div>
    </footer>
  );
}
