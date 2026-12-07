"use client";

import Image from "next/image";

import { usd } from "@/lib/trade-details";

/** `4Fz1…k2Q9`. */
export const shortAddress = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
/** Solana devnet explorer link for a transaction or address. */
export const explorer = (kind: "tx" | "address", id: string) => `https://explorer.solana.com/${kind}/${id}?cluster=devnet`;
/** `+$1.20` / `−$0.40`. */
export const signedUsd = (v: number) => `${v >= 0 ? "+" : "−"}${usd(Math.abs(v))}`;

/**
 * A round avatar: a real logo when there is one (assets, venues, team badges, source images),
 * otherwise initials on a background (an asset's brand colour or a wallet's own gradient).
 */
export function Avatar({
  logo,
  text,
  background = "#3a3a3c",
  size = 40,
}: {
  logo?: string | null;
  text: string;
  background?: string;
  size?: number;
}) {
  const box = { width: size, height: size };
  if (logo) {
    return (
      <span className="relative shrink-0 overflow-hidden rounded-full bg-white/10" style={box}>
        <Image src={logo} alt="" fill sizes={`${size}px`} className="object-cover" unoptimized={logo.startsWith("http")} />
      </span>
    );
  }
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-full text-label font-bold text-white uppercase"
      style={{ ...box, background, textShadow: "0 1px 2px rgb(0 0 0 / 0.35)" }}
    >
      {text}
    </span>
  );
}

/** A tinted pill for a side: "5x long", "yes". Colour plus the word, so it reads without colour. */
export function SideBadge({ up, children }: { up: boolean; children: string }) {
  return (
    <span className={`rounded-full px-0.5 text-label font-semibold ${up ? "bg-long/15 text-long" : "bg-short/15 text-short"}`}>{children}</span>
  );
}

/** Underlined tabs, as in trading apps: the selected one in text colour over an accent bar. */
export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
}: {
  tabs: readonly T[];
  value: T;
  onChange: (t: T) => void;
  label: (t: T) => string;
}) {
  return (
    <div role="tablist" className="flex border-b border-border px-2">
      {tabs.map((k) => (
        <button
          key={k}
          role="tab"
          type="button"
          aria-selected={value === k}
          onClick={() => onChange(k)}
          className={`-mb-px h-5 flex-1 border-b-2 text-body font-medium ${value === k ? "border-accent text-text" : "border-transparent text-muted"}`}
        >
          {label(k)}
        </button>
      ))}
    </div>
  );
}
