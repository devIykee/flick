"use client";

import Image from "next/image";
import { useState } from "react";

import { ASSET_SOLID } from "@/lib/colors";
import type { FeedCard } from "@/lib/feed-types";
import { assetLogo } from "@/lib/logos";

/** Time after the embed loads before it fades in over the thumbnail (autoplay start-up). */
const VIDEO_FADE_DELAY_MS = 1200;

/**
 * The full-bleed picture behind a feed card, under a scrim that keeps its text legible:
 * - sports: the latest official highlights (muted YouTube loop on the top card) over its
 *   thumbnail;
 * - mirrored questions: the source market's own image;
 * - perps and price predictions: the asset's real logo, large and off-centre, on a wash of its
 *   brand colour.
 * The scrim never drops below 65% black, the level the `.media-card` palette is checked against
 * (globals.css, design-notes §3.10); it deepens toward the top and bottom, where the text sits.
 */
export function CardBackdrop({ card, active }: { card: FeedCard; active: boolean }) {
  const event = card.kind === "prediction" ? card.event : null;
  const external = card.kind === "prediction" ? card.external : null;
  const vid = event?.highlightsVideoId ?? null;
  // The player is black until autoplay starts; keep the thumbnail showing until then.
  const [playing, setPlaying] = useState(false);

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden bg-[#0a0a0b]" aria-hidden>
      {event ? (
        <>
          {vid && (
            // hqdefault is 4:3 with the 16:9 frame letterboxed inside; 4/3 ÷ 16/9 = 0.75, so 1.34× crops the bars.
            <Image src={`https://i.ytimg.com/vi/${vid}/hqdefault.jpg`} alt="" fill sizes="440px" className="scale-[1.34] object-cover" />
          )}
          {vid && active && (
            <iframe
              src={`https://www.youtube-nocookie.com/embed/${vid}?autoplay=1&mute=1&loop=1&playlist=${vid}&controls=0&playsinline=1&modestbranding=1&rel=0&disablekb=1`}
              title={event.highlightsTitle ? `${event.highlightsTitle} highlights` : "match highlights"}
              allow="autoplay; encrypted-media; picture-in-picture"
              tabIndex={-1}
              onLoad={() => setTimeout(() => setPlaying(true), VIDEO_FADE_DELAY_MS)}
              // Covers the card: a 16:9 video scaled to the card's height, centred.
              className={`absolute top-1/2 left-1/2 aspect-video h-full min-w-full -translate-x-1/2 -translate-y-1/2 scale-[1.35] transition-opacity duration-700 ${
                playing ? "opacity-100" : "opacity-0"
              }`}
            />
          )}
        </>
      ) : external?.image ? (
        <Image src={external.image} alt="" fill sizes="440px" className="object-cover" unoptimized />
      ) : (
        <AssetArt symbol={card.symbol} />
      )}
      <div
        className="absolute inset-0"
        style={{
          background:
            "linear-gradient(180deg, rgb(0 0 0 / 0.78) 0%, rgb(0 0 0 / 0.65) 30%, rgb(0 0 0 / 0.65) 55%, rgb(0 0 0 / 0.9) 100%)",
        }}
      />
    </div>
  );
}

/** The asset's logo, oversized and off the card's right edge, on a glow of its brand colour. */
function AssetArt({ symbol }: { symbol: string | null }) {
  const logo = assetLogo(symbol);
  const tint = (symbol && ASSET_SOLID[symbol]) || "#3b5bdb";
  return (
    <>
      <div
        className="absolute inset-0"
        style={{ background: `radial-gradient(110% 80% at 85% 20%, ${tint} 0%, ${tint}55 40%, #0a0a0b 85%)` }}
      />
      {logo && (
        <Image
          src={logo}
          alt=""
          width={256}
          height={256}
          className="absolute top-[6%] -right-[22%] w-[85%] max-w-none rotate-[-12deg] rounded-full opacity-90"
          priority={false}
        />
      )}
    </>
  );
}
