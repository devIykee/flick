"use client";

import { PublicKey, Transaction } from "@solana/web3.js";
import { Send } from "lucide-react";
import { useState } from "react";

import type { MarketTake } from "@/lib/market-activity";
import { addressGradient } from "@/lib/colors";
import { buildTakeIx, MAX_TAKE_LEN, sanitizeTakeText } from "@/lib/social";
import { ago } from "@/lib/trade-details";

import { Avatar, shortAddress, SideBadge } from "./market-bits";
import { Pressable } from "./pressable";
import { useToast } from "./toast";
import { useFlickWallet } from "./WalletProvider";

export interface MirrorAction {
  mode: "mirror" | "fade";
  side: "left" | "right";
  trader: string;
  entryLabel: string;
}

/**
 * 100% on-chain skin-in-the-game Takes tab (Solana SPL Memo v2).
 * Only wallets currently holding an open position on this market can post a take, and every take
 * carries the author's live verified position status (or "closed" if they exited), eliminating
 * unverified shills and stealth-flipped calls.
 */
export function TakesTab({
  marketKey,
  takes,
  myPositionLabel,
  onPosted,
  onSelectTrader,
  onMirrorFade,
}: {
  marketKey: string;
  takes: readonly MarketTake[];
  /** Non-null when the current wallet holds an active position in this market. */
  myPositionLabel: string | null;
  onPosted: () => void;
  onSelectTrader: (wallet: string) => void;
  onMirrorFade: (action: MirrorAction) => void;
}) {
  const wallet = useFlickWallet();
  const toast = useToast();
  const [draft, setDraft] = useState("");
  const [posting, setPosting] = useState(false);
  const me = wallet.publicKey?.toBase58();

  const submit = async () => {
    const clean = sanitizeTakeText(draft);
    if (!clean || !wallet.publicKey || posting) return;
    setPosting(true);
    const pending = toast.show({ tone: "neutral", text: "posting take on-chain", spinner: true });
    try {
      const ix = buildTakeIx(wallet.publicKey, new PublicKey(marketKey), clean);
      await wallet.signAndSend(new Transaction().add(ix));
      setDraft("");
      toast.hide(pending);
      toast.show({ tone: "long", text: "take posted on-chain", autoDismissMs: 2500 });
      onPosted();
    } catch {
      toast.show({ tone: "short", text: "take failed · need devnet SOL", autoDismissMs: 3000 });
    } finally {
      setPosting(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      {myPositionLabel ? (
        <div className="rounded-card border border-border bg-bg/60 p-1.5">
          <div className="flex items-center justify-between pb-1 text-label text-muted">
            <span>{`verified holder · ${myPositionLabel}`}</span>
            <span className="tabular-nums">{`${draft.length}/${MAX_TAKE_LEN}`}</span>
          </div>
          <div className="flex items-center gap-1">
            <input
              type="text"
              value={draft}
              maxLength={MAX_TAKE_LEN}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void submit();
              }}
              placeholder="share your thesis (stored on-chain)…"
              className="h-5 min-w-0 flex-1 rounded-full border border-border bg-surface px-1.5 text-body text-text placeholder:text-muted focus:border-accent focus:outline-none"
            />
            <Pressable
              disabled={posting || !sanitizeTakeText(draft)}
              aria-label="post take"
              onClick={() => void submit()}
              className="flex size-5 shrink-0 items-center justify-center rounded-full bg-accent text-on-accent disabled:opacity-40"
            >
              <Send size={16} strokeWidth={1.75} />
            </Pressable>
          </div>
        </div>
      ) : (
        <p className="rounded-card border border-border/70 px-1.5 py-1 text-label text-muted">
          skin-in-the-game takes: swipe a position in this market to post an on-chain thesis.
        </p>
      )}

      {takes.length === 0 ? (
        <p className="py-2 text-body text-muted">no takes yet. holders can post their thesis on-chain.</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {takes.map((t) => {
            const pos = t.position;
            const isUp = pos ? pos.side === "long" || pos.side === "yes" : null;
            return (
              <li key={t.signature} className="rounded-card border border-border/70 bg-bg/40 p-1.5">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onSelectTrader(t.author)}
                    className="flex min-w-0 flex-1 items-center gap-1 text-left"
                  >
                    <Avatar text={t.author.slice(0, 2)} background={addressGradient(t.author)} size={32} />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-0.5 text-body font-medium">
                        {t.author === me ? "you" : shortAddress(t.author)}
                        {pos && isUp !== null ? (
                          <SideBadge up={isUp}>{pos.label}</SideBadge>
                        ) : (
                          <span className="rounded-full bg-border px-0.5 text-label text-muted">exited</span>
                        )}
                      </span>
                    </span>
                  </button>
                  <span className="shrink-0 text-label text-muted tabular-nums">{t.time ? ago(t.time) : ""}</span>
                </div>
                <p className="mt-1 text-body leading-snug text-text">{t.text}</p>
                {pos && isUp !== null && t.author !== me && (
                  <div className="mt-1 flex items-center gap-1">
                    <Pressable
                      onClick={() =>
                        onMirrorFade({
                          mode: "mirror",
                          side: isUp ? "right" : "left",
                          trader: t.author,
                          entryLabel: pos.label,
                        })
                      }
                      className="h-3.5 rounded-full border border-border px-1.5 text-label font-medium text-text"
                    >
                      mirror
                    </Pressable>
                    <Pressable
                      onClick={() =>
                        onMirrorFade({
                          mode: "fade",
                          side: isUp ? "left" : "right",
                          trader: t.author,
                          entryLabel: pos.label,
                        })
                      }
                      className="h-3.5 rounded-full border border-border px-1.5 text-label font-medium text-muted"
                    >
                      fade
                    </Pressable>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
