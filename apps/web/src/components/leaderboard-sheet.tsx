"use client";

import type { MotionValue } from "framer-motion";
import { useEffect, useState } from "react";

import type { LeaderboardResponse } from "@/app/api/leaderboard/route";
import { useFollowing } from "@/hooks/use-following";
import { addressGradient } from "@/lib/colors";

import { useHandles } from "./handles-provider";
import { Avatar, signedUsd, Tabs } from "./market-bits";
import { ScrollArea } from "./scroll-area";
import { Sheet, SheetHeader } from "./sheet";
import { useFlickWallet } from "./WalletProvider";

const HEIGHT_FRACTION = 0.82;
type Tab = "forecasters" | "perps";

/**
 * Skill-first Leaderboard sheet with standardized SheetHeader, Apple Segmented Control, and
 * iOS inset grouped rows (Forecasters by Bayesian-shrunk Brier; Perps by leverage-adjusted ROI).
 */
export function LeaderboardSheet({
  open,
  onClose,
  progress,
  onSelectTrader,
}: {
  open: boolean;
  onClose: () => void;
  progress: MotionValue<number>;
  onSelectTrader: (wallet: string) => void;
}) {
  const [tab, setTab] = useState<Tab>("forecasters");
  const [data, setData] = useState<LeaderboardResponse | null>(null);
  const [error, setError] = useState(false);
  const { publicKey } = useFlickWallet();
  const { isFollowing } = useFollowing();
  const { labelOf, avatarText } = useHandles();
  const me = publicKey?.toBase58();

  useEffect(() => {
    if (!open) return;
    let stopped = false;
    setError(false);
    fetch("/api/leaderboard", { cache: "no-store" })
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json() as Promise<LeaderboardResponse>;
      })
      .then((body) => {
        if (stopped) return;
        setData(body);
        if (body.forecasters.every((f) => f.settled === 0) && body.perps.length > 0) {
          setTab("perps");
        }
      })
      .catch(() => {
        if (!stopped) setError(true);
      });
    return () => {
      stopped = true;
    };
  }, [open]);

  return (
    <Sheet open={open} onClose={onClose} heightFraction={HEIGHT_FRACTION} progress={progress} label="leaderboard">
      <SheetHeader
        title="Leaderboard"
        subtitle="Ranked by calibration & risk-adjusted skill"
        onClose={onClose}
      />

      <Tabs
        tabs={["forecasters", "perps"] as const}
        value={tab}
        onChange={setTab}
        label={(k) => (k === "forecasters" ? "Forecasters" : "Perp Traders")}
      />

      <ScrollArea className="flex-1 px-2 pt-1.5 pb-6">
        {!data ? (
          <div className="inset-group px-2 py-2 text-[14px] text-muted">
            {error ? "Leaderboard unavailable right now." : "Scoring on-chain calls…"}
          </div>
        ) : tab === "forecasters" ? (
          <div className="flex flex-col gap-1.5">
            <p className="px-0.5 text-[12px] text-muted">
              Bayesian-shrunk Brier score (lower is better · 0.25 = coin flip · 3 prior draws)
            </p>
            {data.forecasters.length === 0 ? (
              <div className="inset-group px-2 py-2 text-[14px] text-muted">No prediction holders indexed yet.</div>
            ) : (
              <ul className="inset-group divide-y divide-border px-2">
                {data.forecasters.map((row, i) => (
                  <li key={row.wallet}>
                    <button
                      type="button"
                      onClick={() => onSelectTrader(row.wallet)}
                      className="flex w-full items-center gap-1.25 py-1.25 text-left"
                    >
                      <span className="w-[22px] text-[13px] font-bold text-muted tabular-nums">{`${i + 1}`}</span>
                      <Avatar text={avatarText(row.wallet)} background={addressGradient(row.wallet)} size={36} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1 text-[14px] font-semibold text-text">
                          <span className="truncate">{labelOf(row.wallet, me)}</span>
                          {isFollowing(row.wallet) && (
                            <span className="shrink-0 rounded-full bg-accent/18 px-1 py-[1px] text-[11px] font-semibold text-accent">Following</span>
                          )}
                        </span>
                        <span className="block text-[12px] text-muted tabular-nums">
                          {row.settled > 0
                            ? `${row.won}/${row.settled} settled`
                            : `${row.activeShares.toFixed(1)} active shares`}
                        </span>
                      </span>
                      <span className="text-right tabular-nums">
                        <span className="block text-[14px] font-bold text-text">{row.brierScore.toFixed(3)}</span>
                        <span className={`block text-[12px] font-medium ${row.skillPct > 0 ? "text-long" : row.skillPct < 0 ? "text-short" : "text-muted"}`}>
                          {row.settled > 0 ? `${row.skillPct >= 0 ? "+" : ""}${row.skillPct}% skill` : "Unrated"}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            <p className="px-0.5 text-[12px] text-muted">
              Open leverage-adjusted ROI (penalizes high leverage · includes open losses)
            </p>
            {data.perps.length === 0 ? (
              <div className="inset-group px-2 py-2 text-[14px] text-muted">No open perp positions right now.</div>
            ) : (
              <ul className="inset-group divide-y divide-border px-2">
                {data.perps.map((row, i) => (
                  <li key={row.wallet}>
                    <button
                      type="button"
                      onClick={() => onSelectTrader(row.wallet)}
                      className="flex w-full items-center gap-1.25 py-1.25 text-left"
                    >
                      <span className="w-[22px] text-[13px] font-bold text-muted tabular-nums">{`${i + 1}`}</span>
                      <Avatar text={avatarText(row.wallet)} background={addressGradient(row.wallet)} size={36} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1 text-[14px] font-semibold text-text">
                          <span className="truncate">{labelOf(row.wallet, me)}</span>
                          {isFollowing(row.wallet) && (
                            <span className="shrink-0 rounded-full bg-accent/18 px-1 py-[1px] text-[11px] font-semibold text-accent">Following</span>
                          )}
                        </span>
                        <span className="block text-[12px] text-muted tabular-nums">
                          {`${row.openPositions} open · ${row.avgLeverage.toFixed(1)}x avg lev`}
                        </span>
                      </span>
                      <span className="text-right tabular-nums">
                        <span className={`block text-[14px] font-bold ${row.roiPct >= 0 ? "text-long" : "text-short"}`}>
                          {`${row.roiPct >= 0 ? "+" : ""}${row.roiPct.toFixed(1)}%`}
                        </span>
                        <span className="block text-[12px] text-muted">{signedUsd(row.livePnlUsd)}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </ScrollArea>
    </Sheet>
  );
}
