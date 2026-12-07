"use client";

import type { MotionValue } from "framer-motion";
import { useEffect, useState } from "react";

import type { LeaderboardResponse } from "@/app/api/leaderboard/route";
import { useFollowing } from "@/hooks/use-following";
import { addressGradient } from "@/lib/colors";

import { Avatar, shortAddress, signedUsd, Tabs } from "./market-bits";
import { ScrollArea } from "./scroll-area";
import { Sheet } from "./sheet";
import { useFlickWallet } from "./WalletProvider";

const HEIGHT_FRACTION = 0.8;
type Tab = "forecasters" | "perps";

/**
 * Skill-first Leaderboard sheet (Phase 1B):
 * - Forecasters ranked by Bayesian-shrunk Brier Score (Brier 1950; Tetlock & Mellers 2015)
 * - Perp traders ranked by leverage-adjusted open ROI (never raw $ PnL or follower count)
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
        if (!stopped) setData(body);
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
      <div className="px-2 pb-1">
        <p className="text-title font-bold">leaderboard</p>
        <p className="text-label text-muted">ranked by calibration & risk-adjusted skill — never follower count</p>
      </div>

      <Tabs
        tabs={["forecasters", "perps"] as const}
        value={tab}
        onChange={setTab}
        label={(k) => (k === "forecasters" ? "forecasters" : "perps")}
      />

      <ScrollArea className="flex-1 px-2 pt-1.5 pb-2">
        {!data ? (
          <p className="py-2 text-body text-muted">{error ? "leaderboard unavailable right now." : "scoring on-chain calls…"}</p>
        ) : tab === "forecasters" ? (
          <>
            <p className="pb-1 text-label text-muted">
              bayesian-shrunk brier score (lower is better · 0.25 = coin flip · shrunk with 3 prior draws)
            </p>
            {data.forecasters.length === 0 ? (
              <p className="py-2 text-body text-muted">no prediction holders indexed yet.</p>
            ) : (
              <ul className="flex flex-col">
                {data.forecasters.map((row, i) => (
                  <li key={row.wallet}>
                    <button
                      type="button"
                      onClick={() => onSelectTrader(row.wallet)}
                      className="flex w-full items-center gap-1 py-1 text-left"
                    >
                      <span className="w-3 text-label font-semibold text-muted tabular-nums">{`${i + 1}`}</span>
                      <Avatar text={row.wallet.slice(0, 2)} background={addressGradient(row.wallet)} size={36} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-0.5 text-body font-medium">
                          {row.wallet === me ? "you" : shortAddress(row.wallet)}
                          {isFollowing(row.wallet) && (
                            <span className="rounded-full bg-accent/20 px-0.5 text-label text-accent">following</span>
                          )}
                        </span>
                        <span className="block text-label text-muted tabular-nums">
                          {row.settled > 0
                            ? `${row.won}/${row.settled} settled`
                            : `${row.activeShares.toFixed(1)} active shares`}
                        </span>
                      </span>
                      <span className="text-right tabular-nums">
                        <span className="block text-body font-semibold">{`${row.brierScore.toFixed(3)}`}</span>
                        <span className={`block text-label ${row.skillPct > 0 ? "text-long" : row.skillPct < 0 ? "text-short" : "text-muted"}`}>
                          {row.settled > 0 ? `${row.skillPct >= 0 ? "+" : ""}${row.skillPct}% skill` : "unrated"}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <>
            <p className="pb-1 text-label text-muted">
              open risk-adjusted roi (penalizes high leverage · includes open losses)
            </p>
            {data.perps.length === 0 ? (
              <p className="py-2 text-body text-muted">no open perp positions right now.</p>
            ) : (
              <ul className="flex flex-col">
                {data.perps.map((row, i) => (
                  <li key={row.wallet}>
                    <button
                      type="button"
                      onClick={() => onSelectTrader(row.wallet)}
                      className="flex w-full items-center gap-1 py-1 text-left"
                    >
                      <span className="w-3 text-label font-semibold text-muted tabular-nums">{`${i + 1}`}</span>
                      <Avatar text={row.wallet.slice(0, 2)} background={addressGradient(row.wallet)} size={36} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-0.5 text-body font-medium">
                          {row.wallet === me ? "you" : shortAddress(row.wallet)}
                          {isFollowing(row.wallet) && (
                            <span className="rounded-full bg-accent/20 px-0.5 text-label text-accent">following</span>
                          )}
                        </span>
                        <span className="block text-label text-muted tabular-nums">
                          {`${row.openPositions} open · ${row.avgLeverage.toFixed(1)}x avg lev`}
                        </span>
                      </span>
                      <span className="text-right tabular-nums">
                        <span className={`block text-body font-semibold ${row.roiPct >= 0 ? "text-long" : "text-short"}`}>
                          {`${row.roiPct >= 0 ? "+" : ""}${row.roiPct.toFixed(1)}%`}
                        </span>
                        <span className="block text-label text-muted">{signedUsd(row.livePnlUsd)}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </ScrollArea>
    </Sheet>
  );
}
