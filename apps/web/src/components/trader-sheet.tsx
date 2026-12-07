"use client";

import type { MotionValue } from "framer-motion";
import { ExternalLink, UserCheck, UserPlus, X } from "lucide-react";
import { useEffect, useState } from "react";

import type { TraderPerpPosition, TraderPredictionPosition, TraderProfile } from "@/app/api/trader/route";
import { useFollowing } from "@/hooks/use-following";
import { formatUsd } from "@/lib/assets";
import { addressGradient } from "@/lib/colors";
import { usd } from "@/lib/trade-details";

import { useHandles } from "./handles-provider";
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
  const { handleOf, labelOf, avatarText } = useHandles();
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
  const traderHandle = handleOf(wallet);
  const traderName = wallet ? labelOf(wallet, me) : "";

  const handleFollow = () => {
    if (!wallet) return;
    const nowFollowing = toggleFollow(wallet);
    const display = handleOf(wallet) ?? shortAddress(wallet);
    toast.show({
      tone: "neutral",
      text: nowFollowing ? `privately following ${display}` : `unfollowed ${display}`,
      autoDismissMs: 2000,
    });
  };

  const renderPerp = (p: TraderPerpPosition) => {
    const entryDelta =
      p.liveUsd !== null && p.entryUsd > 0 ? ((p.liveUsd - p.entryUsd) / p.entryUsd) * 100 : null;
    const actor = handleOf(profile!.wallet) ?? shortAddress(profile!.wallet);
    const entryNote = `${actor} entered ${p.isLong ? "long" : "short"} at ${formatUsd(p.entryUsd)}${
      p.liveUsd !== null && entryDelta !== null
        ? ` · now ${formatUsd(p.liveUsd)} (${entryDelta >= 0 ? "+" : ""}${entryDelta.toFixed(1)}%)`
        : ""
    }`;
    return (
      <li key={p.marketId} className="inset-group p-1.75">
        <div className="flex items-center justify-between gap-1">
          <div className="min-w-0">
            <span className="flex items-center gap-0.75 text-[15px] font-semibold text-text">
              {p.symbol}
              <SideBadge up={p.isLong}>{`${p.leverage}x ${p.isLong ? "long" : "short"}`}</SideBadge>
            </span>
            <span className="mt-0.25 block text-[12px] text-muted tabular-nums">{`Entry ${formatUsd(p.entryUsd)} · Size ${usd(p.sizeUsd)}`}</span>
          </div>
          <span className={`text-[15px] font-bold tabular-nums ${p.pnlUsd === null ? "text-muted" : p.pnlUsd >= 0 ? "text-long" : "text-short"}`}>
            {p.pnlUsd === null ? "—" : signedUsd(p.pnlUsd)}
          </span>
        </div>
        {!isMe && (
          <div className="mt-1.25 flex gap-1">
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
              className="h-[32px] rounded-full bg-fill px-1.75 text-[12px] font-semibold text-text"
            >
              Mirror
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
              className="h-[32px] rounded-full bg-fill px-1.75 text-[12px] font-semibold text-muted"
            >
              Fade
            </Pressable>
          </div>
        )}
      </li>
    );
  };

  const renderPred = (p: TraderPredictionPosition) => {
    const isYes = p.side === "yes";
    const actor = handleOf(profile!.wallet) ?? shortAddress(profile!.wallet);
    const entryNote = `${actor} holds ${p.shares.toFixed(1)} ${p.side.toUpperCase()}${
      p.probYes !== null ? ` · yes now ${Math.round(p.probYes * 100)}¢` : ""
    }`;
    return (
      <li key={`${p.marketPda}-${p.side}`} className="inset-group p-1.75">
        <div className="flex items-start justify-between gap-1">
          <div className="min-w-0 flex-1">
            <p className="text-[14px] leading-[19px] font-semibold text-text">{p.question}</p>
            <span className="mt-0.75 flex items-center gap-0.75 text-[12px] text-muted tabular-nums">
              <SideBadge up={isYes}>{`${p.shares.toFixed(1)} ${p.side}`}</SideBadge>
              {p.resolved ? (
                <span className={p.won ? "font-semibold text-long" : "font-semibold text-short"}>{p.won ? "Won" : "Lost"}</span>
              ) : p.probYes !== null ? (
                <span>{`Now ${Math.round((isYes ? p.probYes : 1 - p.probYes) * 100)}¢`}</span>
              ) : null}
            </span>
          </div>
        </div>
        {!isMe && !p.resolved && (
          <div className="mt-1.25 flex gap-1">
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
              className="h-[32px] rounded-full bg-fill px-1.75 text-[12px] font-semibold text-text"
            >
              Mirror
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
              className="h-[32px] rounded-full bg-fill px-1.75 text-[12px] font-semibold text-muted"
            >
              Fade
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
            <Avatar text={avatarText(wallet)} background={addressGradient(wallet)} size={42} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[18px] leading-[22px] font-bold tracking-[-0.02em] text-text">
                {traderName}
              </p>
              <a
                href={explorer("address", wallet)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-0.5 text-[12px] font-medium text-muted"
              >
                <span>{traderHandle ? `${shortAddress(wallet)} · Explorer` : "Solana Explorer"}</span>
                <ExternalLink size={11} strokeWidth={2} />
              </a>
            </div>
            {!isMe && (
              <Pressable
                onClick={handleFollow}
                aria-pressed={following}
                className={`flex h-[34px] items-center gap-0.75 rounded-full px-1.5 text-[13px] font-semibold ${
                  following ? "bg-accent text-on-accent" : "bg-fill text-text"
                }`}
              >
                {following ? <UserCheck size={14} strokeWidth={2} /> : <UserPlus size={14} strokeWidth={2} />}
                <span>{following ? "Following" : "Follow"}</span>
              </Pressable>
            )}
            <Pressable
              aria-label="close"
              className="flex size-[32px] shrink-0 items-center justify-center rounded-full bg-fill text-muted"
              onClick={onClose}
            >
              <X size={16} strokeWidth={2.2} />
            </Pressable>
          </div>

          <ScrollArea className="flex-1 px-2 pb-2">
            {!profile ? (
              <div className="inset-group px-2 py-2 text-[14px] text-muted">
                {error ? "Couldn't load trader profile." : "Reading on-chain positions…"}
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                <div className="grid grid-cols-3 gap-1">
                  <div className="inset-group rounded-tile p-1.5">
                    <p className="text-[11px] font-semibold tracking-[0.03em] text-muted uppercase">Calibration</p>
                    <p className="mt-0.5 text-[15px] font-bold text-text tabular-nums">
                      {profile.stats.brierScore !== null ? `${profile.stats.brierScore.toFixed(2)}` : "Unrated"}
                    </p>
                    <p className="text-[11px] text-muted">
                      {profile.stats.settledPredictions > 0
                        ? `${profile.stats.wonPredictions}/${profile.stats.settledPredictions} settled`
                        : "Brier score"}
                    </p>
                  </div>
                  <div className="inset-group rounded-tile p-1.5">
                    <p className="text-[11px] font-semibold tracking-[0.03em] text-muted uppercase">Open ROI</p>
                    <p
                      className={`mt-0.5 text-[15px] font-bold tabular-nums ${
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
                    <p className="text-[11px] text-muted tabular-nums">
                      {profile.stats.avgLeverage !== null ? `${profile.stats.avgLeverage.toFixed(1)}x avg` : "No perps"}
                    </p>
                  </div>
                  <div className="inset-group rounded-tile p-1.5">
                    <p className="text-[11px] font-semibold tracking-[0.03em] text-muted uppercase">Open Book</p>
                    <p className="mt-0.5 text-[15px] font-bold text-text tabular-nums">
                      {profile.perps.length + profile.predictions.filter((p) => !p.resolved).length}
                    </p>
                    <p className="text-[11px] text-muted">Live calls</p>
                  </div>
                </div>

                <p className="px-0.5 text-[12px] text-muted">
                  Follows stay private on your device. Every open position is shown, winners and losers alike.
                </p>

                {profile.perps.length > 0 && (
                  <section>
                    <p className="pb-1 px-0.5 text-[12px] font-semibold tracking-[0.03em] text-muted uppercase">Open Perps</p>
                    <ul className="flex flex-col gap-1">{profile.perps.map(renderPerp)}</ul>
                  </section>
                )}

                {profile.predictions.length > 0 && (
                  <section>
                    <p className="pb-1 px-0.5 text-[12px] font-semibold tracking-[0.03em] text-muted uppercase">Predictions</p>
                    <ul className="flex flex-col gap-1">{profile.predictions.map(renderPred)}</ul>
                  </section>
                )}

                {profile.perps.length === 0 && profile.predictions.length === 0 && (
                  <div className="inset-group px-2 py-2 text-[14px] text-muted">No active on-chain positions right now.</div>
                )}
              </div>
            )}
          </ScrollArea>
        </>
      )}
    </Sheet>
  );
}
