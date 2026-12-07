"use client";

import { motion } from "framer-motion";
import Image from "next/image";
import { useId } from "react";

import { usd } from "@/lib/trade-details";

/** `4Fz1…k2Q9`. */
export const shortAddress = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
/** Solana devnet explorer link for a transaction or address. */
export const explorer = (kind: "tx" | "address", id: string) => `https://explorer.solana.com/${kind}/${id}?cluster=devnet`;
/** `+$1.20` / `−$0.40`. */
export const signedUsd = (v: number) => `${v >= 0 ? "+" : "−"}${usd(Math.abs(v))}`;

/**
 * Round avatar: real logo with subtle glass ring when available, else initials on a clean tint.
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
      <span className="relative shrink-0 overflow-hidden rounded-full bg-fill ring-1 ring-border" style={box}>
        <Image src={logo} alt="" fill sizes={`${size}px`} className="object-cover" unoptimized={logo.startsWith("http")} />
      </span>
    );
  }
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-full text-[12px] font-bold text-white uppercase"
      style={{ ...box, background, textShadow: "0 1px 2px rgb(0 0 0 / 0.3)" }}
    >
      {text}
    </span>
  );
}

/** Tinted semantic pill badge (`5x long`, `yes`, `short`, `no`). */
export function SideBadge({ up, children }: { up: boolean; children: string }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-1 py-[2px] text-[11px] leading-none font-semibold ${
        up ? "bg-long/16 text-long" : "bg-short/16 text-short"
      }`}
    >
      {children}
    </span>
  );
}

/**
 * Apple iOS Segmented Control with spring-animated sliding active thumb (`layoutId`).
 */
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
  const groupId = useId();
  return (
    <div className="px-2">
      <div role="tablist" className="relative flex rounded-full bg-fill p-[3px]">
        {tabs.map((k) => {
          const active = value === k;
          return (
            <button
              key={k}
              role="tab"
              type="button"
              aria-selected={active}
              onClick={() => onChange(k)}
              className={`relative z-10 flex h-[32px] flex-1 items-center justify-center rounded-full px-1 text-[13px] font-semibold transition-colors ${
                active ? "text-text" : "text-muted"
              }`}
            >
              {active && (
                <motion.span
                  layoutId={`seg-${groupId}`}
                  transition={{ type: "spring", visualDuration: 0.24, bounce: 0.08 }}
                  className="absolute inset-0 -z-10 rounded-full bg-surface-2"
                  style={{ boxShadow: "inset 0 1px 0 var(--specular), 0 1px 4px rgb(0 0 0 / 0.25)" }}
                />
              )}
              <span className="truncate">{label(k)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
