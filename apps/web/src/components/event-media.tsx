"use client";

import { Play, Tv } from "lucide-react";
import Image from "next/image";

import type { EventInfo } from "@/lib/feed-types";

const ICON = { size: 20, strokeWidth: 1.5 } as const;

/**
 * The match behind a sports card: both badges over the latest official highlights of either team.
 * The top card plays them muted and looped in a YouTube embed (muted autoplay is allowed inline
 * on iOS) over the still thumbnail; cards underneath show only the thumbnail, so only one video
 * ever decodes. The embed
 * ignores pointer events so swiping still works; "highlights" opens the video on YouTube.
 */
export function EventMedia({ event, active }: { event: EventInfo; active: boolean }) {
  const vid = event.highlightsVideoId;
  const src = vid
    ? `https://www.youtube-nocookie.com/embed/${vid}?autoplay=1&mute=1&loop=1&playlist=${vid}&controls=0&playsinline=1&modestbranding=1&rel=0&disablekb=1`
    : null;
  return (
    <div className="relative h-21 min-h-10 w-full shrink overflow-hidden rounded-[16px] border border-border bg-bg">
      {/* The thumbnail always sits underneath, so a video that will not embed still shows the match. */}
      {vid && (
        <Image
          src={`https://i.ytimg.com/vi/${vid}/hqdefault.jpg`}
          alt=""
          fill
          sizes="400px"
          className="object-cover opacity-70"
        />
      )}
      {src && active && (
        <iframe
          src={src}
          title={event.highlightsTitle ? `${event.highlightsTitle} highlights` : "match highlights"}
          allow="autoplay; encrypted-media; picture-in-picture"
          // The card owns every touch; the video is backdrop only.
          className="pointer-events-none absolute top-1/2 left-1/2 aspect-video h-[160%] -translate-x-1/2 -translate-y-1/2"
          tabIndex={-1}
        />
      )}
      <div className="absolute inset-0 bg-scrim/45" aria-hidden />
      <div className="absolute inset-0 flex items-center justify-center gap-3 px-2">
        <Team name={event.home} badge={event.homeBadge} />
        <span className="text-label font-medium text-on-media uppercase">vs</span>
        <Team name={event.away} badge={event.awayBadge} />
      </div>
      {vid && (
        <a
          href={`https://www.youtube.com/watch?v=${vid}`}
          target="_blank"
          rel="noreferrer"
          // Links inside the card must not start a card drag.
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute right-1 bottom-1 flex h-4 items-center gap-0.5 rounded-full bg-scrim/60 px-1 text-label font-medium text-on-media"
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
        <Image src={`${badge}/small`} alt="" width={48} height={48} className="size-6 object-contain" unoptimized />
      ) : (
        <span className="size-6 rounded-full bg-surface" />
      )}
      <span className="line-clamp-1 text-label font-medium text-on-media">{name}</span>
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
