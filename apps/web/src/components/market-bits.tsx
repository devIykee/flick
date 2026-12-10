"use client";

import { motion } from "framer-motion";
import Image from "next/image";
import { useEffect, useId, useState } from "react";

import { canNextOptimize, isEmblemImageUrl, optimizeImageUrl } from "@/lib/media";
import { usd } from "@/lib/trade-details";

/** `4Fz1…k2Q9`. */
export const shortAddress = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
/** Solana devnet explorer link for a transaction or address. */
export const explorer = (kind: "tx" | "address", id: string) => `https://explorer.solana.com/${kind}/${id}?cluster=devnet`;
/** `+$1.20` / `−$0.40`. */
export const signedUsd = (v: number) => `${v >= 0 ? "+" : "−"}${usd(Math.abs(v))}`;

/**
 * Round avatar: optimized logo with graceful monogram fallback when missing or broken.
 * Emblems & team crests render `object-contain` with breathing room so logos are never clipped.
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
  const [failed, setFailed] = useState(false);
  const resolved = logo ? (logo.startsWith("http") ? optimizeImageUrl(logo) : logo) : null;
  useEffect(() => {
    setFailed(false);
  }, [resolved]);

  const box = { width: size, height: size };
  if (resolved && !failed) {
    const isRemote = resolved.startsWith("http");
    const emblem = isRemote && isEmblemImageUrl(resolved);
    return (
      <span className="relative shrink-0 overflow-hidden rounded-full bg-fill ring-1 ring-border" style={box}>
        <Image
          src={resolved}
          alt=""
          fill
          sizes={`${size}px`}
          onError={() => setFailed(true)}
          className={emblem ? "object-contain p-[4px]" : "object-cover object-[50%_22%]"}
          unoptimized={isRemote && !canNextOptimize(resolved)}
        />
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
 * Medium-style horizontal editorial underline tabs with a crisp spring-animated indicator.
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
      <div role="tablist" className="no-scrollbar flex items-center gap-2.5 overflow-x-auto border-b border-border">
        {tabs.map((k) => {
          const active = value === k;
          return (
            <button
              key={k}
              role="tab"
              type="button"
              aria-selected={active}
              onClick={() => onChange(k)}
              className={`relative shrink-0 pb-1.25 pt-0.5 text-[14px] tracking-[-0.01em] transition-colors ${
                active ? "font-semibold text-text" : "font-medium text-muted hover:text-text"
              }`}
            >
              <span className="truncate">{label(k)}</span>
              {active && (
                <motion.span
                  layoutId={`tab-underline-${groupId}`}
                  transition={{ type: "spring", visualDuration: 0.22, bounce: 0.06 }}
                  className="absolute inset-x-0 bottom-[-1px] h-[1.5px] rounded-full bg-text"
                />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
