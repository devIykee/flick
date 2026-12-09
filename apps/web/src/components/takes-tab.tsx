"use client";

import { PublicKey, Transaction } from "@solana/web3.js";
import { Send } from "lucide-react";
import { useState } from "react";

import type { MarketTake } from "@/lib/market-activity";
import { addressGradient } from "@/lib/colors";
import { buildTakeIx, MAX_TAKE_LEN, sanitizeTakeText } from "@/lib/social";
import { ago } from "@/lib/trade-details";

import { useHandles } from "./handles-provider";
import { Avatar, SideBadge } from "./market-bits";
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
 * 100% on-chain skin-in-the-game Takes tab (Solana SPL Memo v1/v2).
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
  const { labelOf, avatarText } = useHandles();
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
    } catch (err) {
      toast.hide(pending);
      const { diagnoseTxError } = await import("@/lib/tx-error");
      const diag = diagnoseTxError(err, { domain: "memo", fallbackTitle: "Couldn't post take" });
      const runFix = async () => {
        if (diag.fixKind === "fund_sol" || diag.fixKind === "fund_usdc") {
          const funding = toast.show({ tone: "neutral", text: "claiming devnet SOL…", spinner: true });
          try {
            await wallet.fundWallet();
            toast.hide(funding);
            void submit();
          } catch {
            toast.hide(funding);
            toast.show({
              tone: "short",
              text: "Devnet faucet is busy",
              detail: "Tap to try again.",
              action: { label: "Retry", onPress: () => void runFix() },
            });
          }
          return;
        }
        void submit();
      };
      toast.show({
        tone: "short",
        text: diag.title,
        detail: diag.detail,
        action: { label: diag.actionLabel, onPress: () => void runFix() },
      });
    } finally {
      setPosting(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      {myPositionLabel ? (
        <div className="inset-group p-1.5">
          <div className="flex items-center justify-between pb-1 text-[11px] font-semibold tracking-[0.03em] text-muted uppercase">
            <span>{`Verified holder · ${myPositionLabel}`}</span>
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
              placeholder="Share your thesis (stored on-chain)…"
              className="h-[40px] min-w-0 flex-1 rounded-full bg-fill px-1.75 text-[14px] text-text placeholder:text-muted focus:ring-1 focus:ring-accent focus:outline-none"
            />
            <Pressable
              disabled={posting || !sanitizeTakeText(draft)}
              aria-label="post take"
              onClick={() => void submit()}
              className="flex size-[40px] shrink-0 items-center justify-center rounded-full bg-accent text-on-accent disabled:opacity-40"
            >
              <Send size={16} strokeWidth={2} />
            </Pressable>
          </div>
        </div>
      ) : (
        <p className="inset-group px-2 py-1.5 text-[13px] text-muted">
          Skin-in-the-game takes: hold an active position in this market to post an on-chain thesis.
        </p>
      )}

      {takes.length === 0 ? (
        <p className="px-0.5 py-2 text-[14px] text-muted">No takes yet. Holders can post their thesis on-chain.</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {takes.map((t) => {
            const pos = t.position;
            const isUp = pos ? pos.side === "long" || pos.side === "yes" : null;
            return (
              <li key={t.signature} className="inset-group p-1.75">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onSelectTrader(t.author)}
                    className="flex min-w-0 flex-1 items-center gap-1 text-left"
                  >
                    <Avatar text={avatarText(t.author)} background={addressGradient(t.author)} size={32} />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-0.75 text-[14px] font-semibold text-text">
                        {labelOf(t.author, me)}
                        {pos && isUp !== null ? (
                          <SideBadge up={isUp}>{pos.label}</SideBadge>
                        ) : (
                          <span className="rounded-full bg-fill px-1 py-[2px] text-[11px] font-medium text-muted">Exited</span>
                        )}
                      </span>
                    </span>
                  </button>
                  <span className="shrink-0 text-[12px] text-muted tabular-nums">{t.time ? ago(t.time) : ""}</span>
                </div>
                <p className="mt-1 text-[14px] leading-[20px] text-text">{t.text}</p>
                {pos && isUp !== null && t.author !== me && (
                  <div className="mt-1.25 flex items-center gap-1">
                    <Pressable
                      onClick={() =>
                        onMirrorFade({
                          mode: "mirror",
                          side: isUp ? "right" : "left",
                          trader: t.author,
                          entryLabel: pos.label,
                        })
                      }
                      className="h-[30px] rounded-full bg-fill px-1.5 text-[12px] font-semibold text-text"
                    >
                      Mirror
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
                      className="h-[30px] rounded-full bg-fill px-1.5 text-[12px] font-semibold text-muted"
                    >
                      Fade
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
