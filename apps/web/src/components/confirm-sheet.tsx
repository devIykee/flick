"use client";

import { computeLiquidationPriceUsd, type PythPriceSnapshot } from "@flick/sdk";
import type { MotionValue } from "framer-motion";
import { useEffect, useState } from "react";

import { formatUsd } from "@/lib/assets";
import type { FeedCard } from "@/lib/feed-types";
import { marketLogo } from "@/lib/logos";
import { MAX_TAKE_LEN } from "@/lib/social";
import { sharesFor, usd } from "@/lib/trade-details";

import { Avatar } from "./market-bits";
import { Pressable } from "./pressable";
import { Sheet } from "./sheet";

const HEIGHT_FRACTION = 0.5;
/** `programs/flick_perps` maintenance margin when the feed has no stats yet. */
const DEFAULT_MAINTENANCE_MARGIN_BPS = 500;

/** A trade waiting for the user's go-ahead. */
export interface PendingTrade {
  card: FeedCard;
  direction: "left" | "right";
  sizeUsd: number;
  leverage: number;
  /** Came from a swipe, key or button on the feed: the card flies out once confirmed. */
  fromStack: boolean;
}

/**
 * The short gate between a swipe and a transaction (owner's request): what the trade is, what it
 * costs and what it can pay or lose, an optional take that is posted on-chain with the trade, and
 * cancel / confirm. Swiping stays fast, but nothing leaves the wallet without a deliberate tap.
 * Without a wallet yet, confirm becomes "set up wallet to trade".
 */
export function ConfirmSheet({
  open,
  onClose,
  progress,
  pending,
  price,
  walletReady,
  onConfirm,
}: {
  open: boolean;
  onClose: () => void;
  progress: MotionValue<number>;
  pending: PendingTrade | null;
  /** Live Pyth price for a perp. */
  price: PythPriceSnapshot | undefined;
  /** False before the user has set up a wallet: confirming asks for one first. */
  walletReady: boolean;
  onConfirm: (take: string) => void;
}) {
  const [take, setTake] = useState("");
  const pendingKey = pending ? `${pending.card.id}:${pending.direction}` : null;
  useEffect(() => setTake(""), [pendingKey]);

  return (
    <Sheet open={open} onClose={onClose} heightFraction={HEIGHT_FRACTION} progress={progress} label="confirm trade">
      {pending && <Body pending={pending} price={price} take={take} setTake={setTake} walletReady={walletReady} onClose={onClose} onConfirm={onConfirm} />}
    </Sheet>
  );
}

function Body({
  pending,
  price,
  take,
  setTake,
  walletReady,
  onClose,
  onConfirm,
}: {
  pending: PendingTrade;
  price: PythPriceSnapshot | undefined;
  take: string;
  setTake: (t: string) => void;
  walletReady: boolean;
  onClose: () => void;
  onConfirm: (take: string) => void;
}) {
  const { card, direction, sizeUsd, leverage } = pending;
  const up = direction === "right";
  let side: string;
  let headline: string;
  let detail: string;
  if (card.kind === "perp") {
    side = up ? "long" : "short";
    headline = `${side} ${card.symbol} · $${sizeUsd} × ${leverage}x`;
    const mm = card.stats?.maintenanceMarginBps ?? DEFAULT_MAINTENANCE_MARGIN_BPS;
    const live = price && price.priceUsd > 0 ? price.priceUsd : null;
    detail = live
      ? `${usd(sizeUsd * leverage)} position · liquidates at ${formatUsd(computeLiquidationPriceUsd(live, leverage, up, mm))}`
      : `${usd(sizeUsd * leverage)} position`;
  } else {
    side = up ? "yes" : "no";
    const p = up ? card.probYes : 1 - card.probYes;
    headline = `${side} · $${sizeUsd} at ${Math.round(p * 100)}¢`;
    detail = `pays ${usd(sharesFor(sizeUsd, p))} if ${side} · you can lose $${sizeUsd}`;
  }
  const title = card.kind === "perp" ? card.symbol : card.question;

  return (
    <div className="flex flex-1 flex-col px-2 pb-2">
      <div className="flex items-center gap-1">
        <Avatar logo={marketLogo(card)} text={title.slice(0, 1)} size={40} />
        <p className="line-clamp-2 min-w-0 flex-1 text-body font-medium text-muted">{title}</p>
      </div>
      <p className={`mt-2 text-title font-bold ${up ? "text-long" : "text-short"}`}>{headline}</p>
      <p className="mt-0.5 text-body text-muted">{detail}</p>

      <label className="mt-2 block">
        <span className="sr-only">your take, optional</span>
        <input
          value={take}
          onChange={(e) => setTake(e.target.value.slice(0, MAX_TAKE_LEN))}
          maxLength={MAX_TAKE_LEN}
          placeholder="add your take (optional)"
          enterKeyHint="send"
          onKeyDown={(e) => e.key === "Enter" && walletReady && onConfirm(take)}
          className="h-6 w-full rounded-full border border-border bg-transparent px-2 text-body outline-none placeholder:text-muted focus:border-text"
        />
      </label>
      <p className="mt-0.5 h-2.5 text-label text-muted">{take ? `posted on-chain with your trade · ${MAX_TAKE_LEN - take.length} left` : ""}</p>

      <div className="mt-auto flex flex-col gap-1 pt-2">
        <div className="flex gap-1">
          <Pressable className="h-6 flex-1 rounded-full border border-border text-body font-medium" onClick={onClose}>
            cancel
          </Pressable>
          <Pressable
            className={`h-6 flex-[2] rounded-full text-body font-semibold ${
              walletReady ? (up ? "bg-long text-on-long" : "bg-short text-white") : "bg-accent text-on-accent"
            }`}
            onClick={() => onConfirm(take)}
          >
            {walletReady ? `confirm ${side}` : "set up wallet to trade"}
          </Pressable>
        </div>
        <p className="text-center text-[11px] leading-[15px] text-muted">
          18+ only · Solana devnet ·{" "}
          <a href="/terms" target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-text">
            Terms
          </a>
          {" · "}
          <a href="/risk" target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-text">
            Risk Disclosure
          </a>
        </p>
      </div>
    </div>
  );
}
