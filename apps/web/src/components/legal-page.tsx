import Link from "next/link";
import { ArrowLeft, ShieldAlert } from "lucide-react";
import type { ReactNode } from "react";

type LegalTab = "terms" | "privacy" | "risk";

const NAV_ITEMS: readonly { id: LegalTab; href: string; label: string }[] = [
  { id: "terms", href: "/terms", label: "Terms & Conditions" },
  { id: "privacy", href: "/privacy", label: "Privacy Policy" },
  { id: "risk", href: "/risk", label: "Risk Disclosure" },
];

/**
 * Shared Medium-editorial layout for Flick's legal & compliance pages (`/terms`, `/privacy`, `/risk`).
 * Inherits the user's active theme CSS variables seamlessly and keeps Satoshi editorial typography.
 */
export function LegalPage({
  active,
  title,
  subtitle,
  updated = "December 10, 2026",
  children,
}: {
  active: LegalTab;
  title: string;
  subtitle: string;
  updated?: string;
  children: ReactNode;
}) {
  return (
    <div className="min-h-dvh bg-bg text-text">
      <header className="sticky top-0 z-20 border-b border-border bg-bg/92 backdrop-blur-md">
        <div className="mx-auto flex max-w-[740px] items-center justify-between gap-2 px-2.5 py-1.5">
          <Link
            href="/"
            className="inline-flex items-center gap-0.75 rounded-full border border-border bg-surface px-1.75 py-0.75 text-[13px] font-semibold text-text transition-colors hover:bg-fill"
          >
            <ArrowLeft size={14} strokeWidth={2.1} aria-hidden />
            <span>Back to flick</span>
          </Link>
          <span className="inline-flex items-center gap-0.75 rounded-full border border-short/30 bg-short/10 px-1.5 py-[4px] text-[11px] font-semibold tracking-[0.02em] text-short">
            <ShieldAlert size={12} strokeWidth={2.2} aria-hidden />
            <span>18+ Only · Solana Devnet</span>
          </span>
        </div>
        <nav aria-label="Legal documents" className="mx-auto flex max-w-[740px] items-center gap-2.5 overflow-x-auto px-2.5">
          {NAV_ITEMS.map((item) => {
            const current = item.id === active;
            return (
              <Link
                key={item.id}
                href={item.href}
                className={`relative shrink-0 py-1.25 text-[13px] transition-colors ${
                  current ? "font-semibold text-text" : "font-medium text-muted hover:text-text"
                }`}
              >
                {item.label}
                {current && <span className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-text" aria-hidden />}
              </Link>
            );
          })}
        </nav>
      </header>

      <main className="mx-auto max-w-[740px] px-2.5 py-4 pb-8">
        <div className="border-b border-border pb-3">
          <p className="text-[12px] font-semibold tracking-[0.04em] text-muted uppercase">{`Effective ${updated}`}</p>
          <h1 className="mt-1 text-[32px] leading-[36px] font-bold tracking-[-0.035em] text-text sm:text-[38px] sm:leading-[42px]">
            {title}
          </h1>
          <p className="mt-1.25 text-[16px] leading-[24px] text-muted">{subtitle}</p>
        </div>

        <article className="mt-3 flex flex-col gap-3 text-[15px] leading-[24px] text-text/90">
          {children}
        </article>

        <footer className="mt-5 border-t border-border pt-2.5 text-[13px] leading-[20px] text-muted">
          <p>
            flick is an experimental, open-source non-custodial interface on Solana devnet. Strictly for adults{" "}
            <strong className="font-semibold text-text">18 years of age or older</strong>. Devnet tokens have zero monetary value.
          </p>
        </footer>
      </main>
    </div>
  );
}

export function LegalSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.25">
      <h2 className="text-[19px] leading-[24px] font-bold tracking-[-0.02em] text-text">{title}</h2>
      <div className="flex flex-col gap-1.25 text-text/88">{children}</div>
    </section>
  );
}
