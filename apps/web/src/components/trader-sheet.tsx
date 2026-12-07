"use client";

import type { MotionValue } from "framer-motion";
import { ExternalLink, UserCheck, UserPlus } from "lucide-react";
import { useEffect, useState } from "react";

import type { TraderPerpPosition, TraderPredictionPosition, TraderProfile } from "@/app/api/trader/route";
import { useFollowing } from "@/hooks/use-following";
import { formatUsd } from "@/lib/assets";
import { addressGradient } from "@/lib/colors";
import { usd } from "@/lib/trade-details";

import { Avatar, explorer, shortAddress, SideBadge, signedUsd } from "./market-bits";
import { Pressable } from "./pressable";
import { ScrollArea } from "./scroll-area";
import { Sheet } from "./sheet";
import { useToast } from "./toast";
import { useFlickWallet } from "./WalletProvider";

const HEIGHT_FRACTION = 0.82;

export interface TraderMirrorRequest {
  kind: "perp" | "prediction";
  marketId?: number;
  marketPda?: string;
  mode: "mirror" | "fade";
  side: "left" | "right";
  trader: string;
  entryLabel: string;
}

/**
 * In-app Trader Profile sheet (replaces ejecting mobile users to Solana Explorer).
 *
 * Grounded in Pelster & Hofmann (2018), Heimer (2016), Apesteguia et al. (2020), and Brier (1950):
 * - No public follower count (follow is private per device)
 * - Shows ALL open positions (winners & losers side by side) + average leverage
 * - Shows Bayesian-shrunk Brier calibration on settled predictions
 * - Offers explicit Mirror and Fade at the follower's own size & leverage
 */
export function TraderSheet({
  wallet,
  onClose,
  progress,
  onMirrorFade,
}: {
  wallet: string | null;
  onClose: () => void;
  progress: MotionValue<number>;
  onMirrorFade: (req: TraderMirrorRequest) => void;
}) {
  const open = wallet !== null;
  const [profile, setProfile] = useState<TraderProfile | null>(null);
  const [error, setError] = useState(false);
  const { publicKey } = useFlickWallet();
  const { isFollowing, toggleFollow } = useFollowing();
  const toast = useToast();
  const me = publicKey?.toBase58();

  useEffect(() => {
    if (!wallet) return;
    let stopped = false;
    setProfile(null);
    setError(false);
    fetch(`/api/trader?wallet=${wallet}`, { cache: "no-store" })
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json() as Promise<TraderProfile>;
      })
      .then((data) => {
        if (!stopped) setProfile(data);
      })
      .catch(() => {
        if (!stopped) setError(true);
      });
    return () => {
      stopped = true;
    };
  }, [wallet]);

  const following = wallet ? isFollowing(wallet) : false;
  const isMe = wallet !== null && wallet === me;

  const handleFollow = () => {
    if (!wallet) return;
    const nowFollowing = toggleFollow(wallet);
    toast.show({
      tone: "neutral",
      text: nowFollowing ? `privately following ${shortAddress(wallet)}` : `unfollowed ${shortAddress(wallet)}`,
      autoDismissMs: 2000,
    });
  };

  const renderPerp = (p: TraderPerpPosition) => {
    const entryDelta =
      p.liveUsd !== null && p.entryUsd > 0 ? ((p.liveUsd - p.entryUsd) / p.entryUsd) * 100 : null;
    const entryNote = `${shortAddress(profile!.wallet)} entered ${p.isLong ? "long" : "short"} at ${formatUsd(p.entryUsd)}${
      p.liveUsd !== null && entryDelta !== null
        ? ` · now ${formatUsd(p.liveUsd)} (${entryDelta >= 0 ? "+" : ""}${entryDelta.toFixed(1)}%)`
        : ""
    }`;
    return (
      <li key={p.marketId} className="rounded-card border border-border/70 bg-bg/40 p-1.5">
        <div className="flex items-center justify-between gap-1">
          <div className="min-w-0">
            <span className="flex items-center gap-0.5 text-body font-semibold">
              {p.symbol}
              <SideBadge up={p.isLong}>{`${p.leverage}x ${p.isLong ? "long" : "short"}`}</SideBadge>
            </span>
            <span className="block text-label text-muted tabular-nums">{`entry ${formatUsd(p.entryUsd)} · size ${usd(p.sizeUsd)}`}</span>
          </div>
          <span className={`text-body font-semibold tabular-nums ${p.pnlUsd === null ? "text-muted" : p.pnlUsd >= 0 ? "text-long" : "text-short"}`}>
            {p.pnlUsd === null ? "—" : signedUsd(p.pnlUsd)}
          </span>
        </div>
        {!isMe && (
          <div className="mt-1 flex gap-1">
            <Pressable
              onClick={() =>
                onMirrorFade({
                  kind: "perp",
                  marketId: p.marketId,
                  mode: "mirror",
                  side: p.isLong ? "right" : "left",
                  trader: profile!.wallet,
                  entryLabel: entryNote,
                })
              }
              className="h-3.5 rounded-full border border-border px-1.5 text-label font-medium text-text"
            >
              mirror
            </Pressable>
            <Pressable
              onClick={() =>
                onMirrorFade({
                  kind: "perp",
                  marketId: p.marketId,
                  mode: "fade",
                  side: p.isLong ? "left" : "right",
                  trader: profile!.wallet,
                  entryLabel: entryNote,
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
  };

  const renderPred = (p: TraderPredictionPosition) => {
    const isYes = p.side === "yes";
    const entryNote = `${shortAddress(profile!.wallet)} holds ${p.shares.toFixed(1)} ${p.side.toUpperCase()}${
      p.probYes !== null ? ` · yes now ${Math.round(p.probYes * 100)}¢` : ""
    }`;
    return (
      <li key={`${p.marketPda}-${p.side}`} className="rounded-card border border-border/70 bg-bg/40 p-1.5">
        <div className="flex items-start justify-between gap-1">
          <div className="min-w-0 flex-1">
            <p className="text-body leading-snug font-medium">{p.question}</p>
            <span className="mt-0.5 flex items-center gap-0.5 text-label text-muted tabular-nums">
              <SideBadge up={isYes}>{`${p.shares.toFixed(1)} ${p.side}`}</SideBadge>
              {p.resolved ? (
                <span className={p.won ? "text-long" : "text-short"}>{p.won ? "won" : "lost"}</span>
              ) : p.probYes !== null ? (
                <span>{`now ${Math.round((isYes ? p.probYes : 1 - p.probYes) * 100)}¢`}</span>
              ) : null}
            </span>
          </div>
        </div>
        {!isMe && !p.resolved && (
          <div className="mt-1 flex gap-1">
            <Pressable
              onClick={() =>
                onMirrorFade({
                  kind: "prediction",
                  marketPda: p.marketPda,
                  mode: "mirror",
                  side: isYes ? "right" : "left",
                  trader: profile!.wallet,
                  entryLabel: entryNote,
                })
              }
              className="h-3.5 rounded-full border border-border px-1.5 text-label font-medium text-text"
            >
              mirror
            </Pressable>
            <Pressable
              onClick={() =>
                onMirrorFade({
                  kind: "prediction",
                  marketPda: p.marketPda,
                  mode: "fade",
                  side: isYes ? "left" : "right",
                  trader: profile!.wallet,
                  entryLabel: entryNote,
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
  };

  return (
    <Sheet open={open} onClose={onClose} heightFraction={HEIGHT_FRACTION} progress={progress} label="trader profile">
      {wallet && (
        <>
          <div className="flex shrink-0 items-center gap-1.5 px-2 pb-1.5">
            <Avatar text={wallet.slice(0, 2)} background={addressGradient(wallet)} size={44} />
            <div className="min-w-0 flex-1">
              <p className="text-title font-bold">{isMe ? "you" : shortAddress(wallet)}</p>
              <a
                href={explorer("address", wallet)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-0.5 text-label text-muted"
              >
                <span>solana explorer</span>
                <ExternalLink size={12} strokeWidth={1.75} />
              </a>
            </div>
            {!isMe && (
              <Pressable
                onClick={handleFollow}
                aria-pressed={following}
                className={`flex h-4.5 items-center gap-0.5 rounded-full px-1.5 text-label font-semibold ${
                  following ? "bg-accent text-on-accent" : "border border-border text-text"
                }`}
              >
                {following ? <UserCheck size={14} strokeWidth={1.75} /> : <UserPlus size={14} strokeWidth={1.75} />}
                <span>{following ? "following" : "follow"}</span>
              </Pressable>
            )}
          </div>

          <ScrollArea className="flex-1 px-2 pb-2">
            {!profile ? (
              <p className="py-2 text-body text-muted">{error ? "couldn't load trader profile." : "reading on-chain positions…"}</p>
            ) : (
              <div className="flex flex-col gap-2">
                <div className="grid grid-cols-3 gap-1">
                  <div className="rounded-card border border-border/70 bg-bg/40 p-1.5">
                    <p className="text-label text-muted">calibration</p>
                    <p className="mt-0.5 text-body font-bold tabular-nums">
                      {profile.stats.brierScore !== null ? `${profile.stats.brierScore.toFixed(2)} brier` : "unrated"}
                    </p>
                    <p className="text-label text-muted">
                      {profile.stats.settledPredictions > 0
                        ? `${profile.stats.wonPredictions}/${profile.stats.settledPredictions} settled`
                        : "no settled calls"}
                    </p>
                  </div>
                  <div className="rounded-card border border-border/70 bg-bg/40 p-1.5">
                    <p className="text-label text-muted">open roi</p>
                    <p
                      className={`mt-0.5 text-body font-bold tabular-nums ${
                        profile.stats.openRoiPct === null
                          ? "text-muted"
                          : profile.stats.openRoiPct >= 0
                            ? "text-long"
                            : "text-short"
                      }`}
                    >
                      {profile.stats.openRoiPct !== null
                        ? `${profile.stats.openRoiPct >= 0 ? "+" : ""}${profile.stats.openRoiPct.toFixed(1)}%`
                        : "—"}
                    </p>
                    <p className="text-label text-muted tabular-nums">
                      {profile.stats.avgLeverage !== null ? `${profile.stats.avgLeverage.toFixed(1)}x avg lev` : "no open perps"}
                    </p>
                  </div>
                  <div className="rounded-card border border-border/70 bg-bg/40 p-1.5">
                    <p className="text-label text-muted">open book</p>
                    <p className="mt-0.5 text-body font-bold tabular-nums">{profile.perps.length + profile.predictions.filter((p) => !p.resolved).length}</p>
                    <p className="text-label text-muted">live calls</p>
                  </div>
                </div>

                <p className="text-label text-muted">
                  follows stay private on your device. every open position is shown, winners and losers alike.
                </p>

                {profile.perps.length > 0 && (
                  <section>
                    <p className="pb-1 text-label font-medium text-muted uppercase">open perps</p>
                    <ul className="flex flex-col gap-1">{profile.perps.map(renderPerp)}</ul>
                  </section>
                )}

                {profile.predictions.length > 0 && (
                  <section>
                    <p className="pb-1 text-label font-medium text-muted uppercase">predictions</p>
                    <ul className="flex flex-col gap-1">{profile.predictions.map(renderPred)}</ul>
                  </section>
                )}

                {profile.perps.length === 0 && profile.predictions.length === 0 && (
                  <p className="py-2 text-body text-muted">no active on-chain positions right now.</p>
                )}
              </div>
            )}
          </ScrollArea>
        </>
      )}
    </Sheet>
  );
}
