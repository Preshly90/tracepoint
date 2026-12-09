"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { WalletButton } from "@/components/WalletButton";

const NAV_ITEMS = [
  { href: "/", label: "Home" },
  { href: "/investigate", label: "Investigate" },
  { href: "/history", label: "History" },
];

function LogoMark() {
  return (
    <span
      aria-hidden="true"
      className="grid size-8 shrink-0 place-items-center rounded-lg border border-accent-500/40 bg-accent-950 text-accent-300"
    >
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.5" />
        <circle cx="8" cy="8" r="1.8" fill="currentColor" />
        <path d="M8 0.5v3M8 12.5v3M0.5 8h3M12.5 8h3" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    </span>
  );
}

export function SiteNav() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  return (
    <header className="border-b border-ink-700 bg-ink-950/90 backdrop-blur md:sticky md:top-0 md:z-40">
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <Link
          href="/"
          className="flex min-h-11 items-center gap-2.5 rounded-lg"
          aria-label="TRACEPOINT — home"
        >
          <LogoMark />
          <span className="leading-none">
            <span className="block text-[15px] font-extrabold tracking-[0.18em] text-mist-50">
              TRACEPOINT
            </span>
            <span className="mt-1 block text-[10px] font-medium tracking-[0.14em] text-mist-500 uppercase">
              Market Forensics
            </span>
          </span>
        </Link>

        {/* Desktop nav */}
        <nav aria-label="Primary" className="hidden items-center gap-1 md:flex">
          {NAV_ITEMS.map((item) => {
            const active =
              item.href === "/"
                ? pathname === "/"
                : pathname === item.href || pathname.startsWith(item.href + "/");
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`rounded-lg px-3.5 py-2.5 text-sm font-medium transition-colors ${
                  active
                    ? "bg-ink-800 text-accent-300"
                    : "text-mist-300 hover:bg-ink-800 hover:text-mist-50"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
          <Link
            href="/investigate"
            className="ml-2 inline-flex min-h-11 items-center rounded-lg bg-accent-500 px-4 text-sm font-semibold text-ink-950 transition-colors hover:bg-accent-400"
          >
            New investigation
          </Link>
          <span className="ml-2">
            <WalletButton />
          </span>
        </nav>

        {/* Mobile menu toggle */}
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls="mobile-nav"
          aria-label={open ? "Close menu" : "Open menu"}
          className="grid size-11 place-items-center rounded-lg border border-ink-700 text-mist-100 md:hidden"
        >
          {open ? (
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
              <path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          ) : (
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
              <path d="M3 5.5h14M3 10h14M3 14.5h14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          )}
        </button>
      </div>

      {/* Mobile nav panel */}
      {open && (
        <nav
          id="mobile-nav"
          aria-label="Mobile"
          className="border-t border-ink-700 bg-ink-950 px-4 py-3 md:hidden"
        >
          <ul className="flex flex-col gap-1">
            {NAV_ITEMS.map((item) => {
              const active =
                item.href === "/"
                  ? pathname === "/"
                  : pathname === item.href || pathname.startsWith(item.href + "/");
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    onClick={() => setOpen(false)}
                    className={`flex min-h-12 items-center rounded-lg px-3 text-[15px] font-medium ${
                      active
                        ? "bg-ink-800 text-accent-300"
                        : "text-mist-300 hover:bg-ink-800 hover:text-mist-50"
                    }`}
                  >
                    {item.label}
                  </Link>
                </li>
              );
            })}
            <li>
              <Link
                href="/investigate"
                onClick={() => setOpen(false)}
                className="mt-2 flex min-h-12 items-center justify-center rounded-lg bg-accent-500 px-4 text-[15px] font-semibold text-ink-950"
              >
                New investigation
              </Link>
            </li>
            <li className="mt-2 flex justify-center">
              <WalletButton />
            </li>
          </ul>
        </nav>
      )}
    </header>
  );
}
