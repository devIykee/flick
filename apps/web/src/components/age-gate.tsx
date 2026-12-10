"use client";

import { motion } from "framer-motion";
import { ShieldAlert } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { SPRING } from "@/lib/physics";

import { Pressable } from "./pressable";

export const LEGAL_ACK_STORAGE_KEY = "flick_legal_ack_v1";

/**
 * Calm, editorial first-visit 18+ age verification & Terms/Risk disclosure modal.
 * Persists acceptance in `localStorage` so returning adults go straight into the feed.
 * If the visitor indicates they are under 18, locks access behind a polite restriction screen.
 */
export function AgeGate({ onAccept }: { onAccept: () => void }) {
  const [underage, setUnderage] = useState(false);

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-labelledby="age-gate-title"
      className="pt-safe pb-safe px-safe fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-2 backdrop-blur-md"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={SPRING.fade}
    >
      <motion.div
        className="max-h-[90dvh] w-full max-w-[400px] overflow-y-auto rounded-[24px] border border-border bg-surface p-2.5 text-text shadow-[0_24px_64px_rgb(0_0_0/0.45)]"
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 8 }}
        transition={SPRING.sheet}
      >
        {underage ? (
          <div className="flex flex-col items-center gap-1.5 py-2 text-center">
            <span className="flex size-[48px] items-center justify-center rounded-full border border-short/30 bg-short/12 text-[16px] font-bold text-short">
              18+
            </span>
            <h2 id="age-gate-title" className="text-[22px] leading-[26px] font-bold tracking-[-0.03em] text-text">
              Adults 18+ Only
            </h2>
            <p className="text-[14px] leading-[20px] text-muted">
              flick is strictly restricted to individuals 18 years of age or older. Please close this tab if you are under 18.
            </p>
            <button
              type="button"
              onClick={() => setUnderage(false)}
              className="mt-1 text-[13px] font-medium text-muted underline underline-offset-2 hover:text-text"
            >
              I tapped by mistake
            </button>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-1.5">
              <span className="flex size-[42px] shrink-0 items-center justify-center rounded-full border border-short/30 bg-short/12 text-[14px] font-bold tracking-tight text-short">
                18+
              </span>
              <div className="min-w-0">
                <h2 id="age-gate-title" className="text-[20px] leading-[24px] font-bold tracking-[-0.03em] text-text">
                  Adults 18+ Only
                </h2>
                <p className="text-[12px] font-medium text-muted">Age & Risk Disclosure · Solana Devnet</p>
              </div>
            </div>

            <div className="mt-2 flex flex-col gap-1.25 rounded-[16px] border border-border bg-bg/70 p-1.75 text-[13px] leading-[19px] text-muted">
              <p>
                <strong className="font-semibold text-text">18+ Requirement:</strong> You confirm you are at least{" "}
                <strong className="font-semibold text-text">18 years old</strong> (or the legal age of majority in your
                jurisdiction) and not in a restricted territory.
              </p>
              <p>
                <strong className="font-semibold text-text">Devnet & High Risk:</strong> Perpetuals and prediction markets carry
                high risk of loss. flick runs on <strong className="font-semibold text-text">Solana devnet</strong> with test
                USDC (no real monetary value) and unaudited contracts.
              </p>
              <p className="flex items-start gap-0.75 text-[12px] leading-[17px]">
                <ShieldAlert size={14} strokeWidth={2} className="mt-[2px] shrink-0 text-muted" aria-hidden />
                <span>
                  Non-custodial interface — not financial advice. Read our{" "}
                  <Link
                    href="/terms"
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold text-text underline underline-offset-2 hover:text-accent"
                  >
                    Terms & Conditions
                  </Link>
                  ,{" "}
                  <Link
                    href="/privacy"
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold text-text underline underline-offset-2 hover:text-accent"
                  >
                    Privacy Policy
                  </Link>
                  , and{" "}
                  <Link
                    href="/risk"
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold text-text underline underline-offset-2 hover:text-accent"
                  >
                    Risk Disclosure
                  </Link>
                  .
                </span>
              </p>
            </div>

            <div className="mt-2 flex flex-col gap-1">
              <Pressable
                onClick={onAccept}
                className="flex h-[46px] w-full items-center justify-center rounded-full bg-accent text-[15px] font-semibold text-on-accent"
              >
                I am 18+ and Agree
              </Pressable>
              <button
                type="button"
                onClick={() => setUnderage(true)}
                className="py-0.75 text-[13px] font-medium text-muted hover:text-text"
              >
                I am under 18
              </button>
            </div>
          </>
        )}
      </motion.div>
    </motion.div>
  );
}
