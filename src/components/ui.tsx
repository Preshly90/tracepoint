import type { ReactNode } from "react";

/** Shared shell primitives: cards, chips, honest empty states, skeletons. */

export function Chip({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "accent" | "ok" | "warn" | "bad" | "info";
}) {
  const tones: Record<string, string> = {
    neutral: "border-ink-600 bg-ink-800 text-mist-300",
    accent: "border-accent-500/40 bg-accent-950 text-accent-300",
    ok: "border-signal-ok/40 bg-signal-ok/10 text-signal-ok",
    warn: "border-signal-warn/40 bg-signal-warn/10 text-signal-warn",
    bad: "border-signal-bad/40 bg-signal-bad/10 text-signal-bad",
    info: "border-signal-info/40 bg-signal-info/10 text-signal-info",
  };
  return (
    <span
      className={`inline-flex min-h-7 items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

export function SectionCard({
  title,
  description,
  children,
  action,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-ink-700 bg-ink-900 p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-mist-50">{title}</h2>
          {description ? (
            <p className="mt-1 max-w-2xl text-sm leading-relaxed text-mist-500">
              {description}
            </p>
          ) : null}
        </div>
        {action}
      </div>
      <div className="mt-5">{children}</div>
    </section>
  );
}

/**
 * Honest empty state. Used everywhere the shell has no data yet.
 * Never invent a metric, price, holder count or finding to fill space.
 */
export function EmptyState({
  title,
  body,
  icon,
}: {
  title: string;
  body: string;
  icon?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center rounded-xl border border-dashed border-ink-600 bg-ink-850 px-5 py-10 text-center">
      {icon ? (
        <span aria-hidden="true" className="mb-4 grid size-12 place-items-center rounded-xl border border-ink-600 bg-ink-800 text-mist-500">
          {icon}
        </span>
      ) : null}
      <p className="text-sm font-semibold text-mist-100">{title}</p>
      <p className="mt-1.5 max-w-md text-sm leading-relaxed text-mist-500">{body}</p>
    </div>
  );
}

export function SkeletonBlock({ className = "" }: { className?: string }) {
  return (
    <div aria-hidden="true" className={`skeleton rounded-lg ${className}`} />
  );
}

/** Placeholder rows shown where a data panel will render in Milestone 2. */
export function SkeletonPanel({ rows = 3 }: { rows?: number }) {
  return (
    <div aria-hidden="true" className="flex flex-col gap-3">
      {Array.from({ length: rows }).map((_, i) => (
        <SkeletonBlock
          key={i}
          className={i === 0 ? "h-5 w-2/3" : "h-4 w-full"}
        />
      ))}
    </div>
  );
}

export const SearchIcon = (
  <svg width="22" height="22" viewBox="0 0 22 22" fill="none">
    <circle cx="10" cy="10" r="6.5" stroke="currentColor" strokeWidth="1.6" />
    <path d="M15 15l4.5 4.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
);

export const ShieldIcon = (
  <svg width="22" height="22" viewBox="0 0 22 22" fill="none">
    <path
      d="M11 2l7 2.8v5.4c0 4.4-3 7.6-7 8.8-4-1.2-7-4.4-7-8.8V4.8L11 2z"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinejoin="round"
    />
    <path d="M8 11l2.2 2.2L14.5 9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const DocIcon = (
  <svg width="22" height="22" viewBox="0 0 22 22" fill="none">
    <path d="M6 2.5h7L17.5 7v12.5h-11.5V2.5z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    <path d="M12.5 2.5V7H17" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    <path d="M8.5 11.5h5M8.5 14.5h5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
);

/**
 * Severity chip (roadmap §5.3): consistent palette, always icon +
 * text so severity never relies on colour alone.
 */
export function SeverityChip({
  severity,
}: {
  severity: "high" | "watch" | "info";
}) {
  const config = {
    high: { tone: "bad" as const, label: "HIGH" },
    watch: { tone: "warn" as const, label: "WATCH" },
    info: { tone: "info" as const, label: "INFO" },
  }[severity];
  return (
    <Chip tone={config.tone}>
      <svg
        width="12"
        height="12"
        viewBox="0 0 12 12"
        fill="none"
        aria-hidden="true"
        className="mr-1.5 shrink-0"
      >
        {severity === "high" ? (
          <path
            d="M6 1.5L11 10H1L6 1.5zM6 5v2.4M6 8.9v.1"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : severity === "watch" ? (
          <>
            <circle cx="6" cy="6" r="4.5" stroke="currentColor" strokeWidth="1.4" />
            <path d="M6 3.8V6l1.6 1.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </>
        ) : (
          <>
            <circle cx="6" cy="6" r="4.5" stroke="currentColor" strokeWidth="1.4" />
            <path d="M6 5.4v2.4M6 3.6v.1" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </>
        )}
      </svg>
      {config.label}
    </Chip>
  );
}
