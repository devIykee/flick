"use client";

import { Play, Tv } from "lucide-react";
import Image from "next/image";

import type { EventInfo } from "@/lib/feed-types";

const ICON = { size: 20, strokeWidth: 1.5 } as const;

/**
 * The match on a sports card: both badges and names, and a link to the highlights on YouTube.
 * The highlights themselves play behind the whole card (`CardBackdrop`).
 */
export function Matchup({ event }: { event: EventInfo }) {
  const vid = event.highlightsVideoId;
  return (
    <div className="flex flex-col items-center gap-1">
      <div className="flex items-center justify-center gap-3">
        <Team name={event.home} badge={event.homeBadge} />
        <span className="text-label font-medium uppercase">vs</span>
        <Team name={event.away} badge={event.awayBadge} />
      </div>
      {vid && (
        <a
          href={`https://www.youtube.com/watch?v=${vid}`}
          target="_blank"
          rel="noreferrer"
          // Links inside the card must not start a card drag or open the trading view.
          onPointerDown={(e) => e.stopPropagation()}
          className="flex h-4 items-center gap-0.5 rounded-full border border-border bg-surface px-1 text-label font-medium"
        >
          <Play size={14} strokeWidth={1.5} aria-hidden />
          highlights
        </a>
      )}
    </div>
  );
}

function Team({ name, badge }: { name: string; badge: string | null }) {
  return (
    <div className="flex w-14 flex-col items-center gap-0.5 text-center">
      {badge ? (
        <Image src={`${badge}/small`} alt="" width={64} height={64} className="size-8 object-contain drop-shadow-[0_2px_6px_rgb(0_0_0/0.5)]" unoptimized />
      ) : (
        <span className="size-8 rounded-full bg-surface" />
      )}
      <span className="line-clamp-1 text-label font-medium">{name}</span>
    </div>
  );
}

/** "watch: Paramount+ US (United States) · HBO Max BR (Brazil)", or nothing when unlisted. */
export function WatchLine({ event }: { event: EventInfo }) {
  if (event.tv.length === 0) return null;
  return (
    <p className="flex items-center gap-0.5 truncate text-body text-muted">
      <Tv {...ICON} className="shrink-0" aria-hidden />
      <span className="truncate">{event.tv.map((t) => `${t.channel} (${t.country})`).join(" · ")}</span>
    </p>
  );
}
