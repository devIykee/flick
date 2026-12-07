"use client";

import { ExternalLink } from "lucide-react";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";

import { ASSET_SOLID } from "@/lib/colors";
import type { EventInfo, ExternalInfo } from "@/lib/feed-types";
import { VENUE_LOGOS } from "@/lib/logos";

/** Wait briefly after YouTube enters PLAYING state so its initial title/chrome fades out before reveal. */
const PLAYING_REVEAL_DELAY_MS = 650;

/**
 * Framed 16:9 media window inside a sports prediction card:
 * - Muted YouTube highlights loop revealed *only* once YouTube's JS API confirms active playback
 *   (playerState === 1), with 1.58× overscan cropping so controls, title bar, play button, and
 *   end-cards never show.
 * - Team crests + VS overlay neatly centered over a clean dark scrim, with a compact `Highlights`
 *   pill in the bottom-right corner.
 */
export function SportsMediaBox({ event, active }: { event: EventInfo; active: boolean }) {
  const vid = event.highlightsVideoId;
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const revealTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!vid || !active) {
      setPlaying(false);
      return;
    }

    const onMessage = (e: MessageEvent) => {
      if (e.origin !== "https://www.youtube-nocookie.com" && e.origin !== "https://www.youtube.com") return;
      if (iframeRef.current && e.source !== iframeRef.current.contentWindow) return;
      if (typeof e.data !== "string") return;
      try {
        const msg = JSON.parse(e.data) as { event?: string; info?: number | { playerState?: number } };
        const state =
          msg.event === "onStateChange" && typeof msg.info === "number"
            ? msg.info
            : msg.event === "infoDelivery" && typeof msg.info === "object" && msg.info !== null
              ? msg.info.playerState
              : undefined;
        if (state === undefined) return;
        if (revealTimer.current) {
          clearTimeout(revealTimer.current);
          revealTimer.current = null;
        }
        if (state === 1) {
          revealTimer.current = setTimeout(() => setPlaying(true), PLAYING_REVEAL_DELAY_MS);
        } else {
          setPlaying(false);
        }
      } catch {
        // Ignore non-JSON postMessage frames.
      }
    };

    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      if (revealTimer.current) {
        clearTimeout(revealTimer.current);
        revealTimer.current = null;
      }
    };
  }, [vid, active]);

  const originParam = typeof window !== "undefined" ? `&origin=${encodeURIComponent(window.location.origin)}` : "";

  const subscribePlayer = () => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), "https://www.youtube-nocookie.com");
    win.postMessage(
      JSON.stringify({ event: "command", func: "addEventListener", args: ["onStateChange"] }),
      "https://www.youtube-nocookie.com"
    );
  };

  return (
    <div
      className="relative aspect-[16/9] w-full shrink overflow-hidden rounded-[18px] bg-[#0e0e12]"
      style={{ boxShadow: "inset 0 0 0 1px rgb(255 255 255 / 0.1)" }}
    >
      {vid && (
        <Image
          src={`https://i.ytimg.com/vi/${vid}/hqdefault.jpg`}
          alt=""
          fill
          sizes="400px"
          className="pointer-events-none scale-[1.34] object-cover"
        />
      )}
      {vid && active && (
        <iframe
          ref={iframeRef}
          src={`https://www.youtube-nocookie.com/embed/${vid}?autoplay=1&mute=1&loop=1&playlist=${vid}&controls=0&fs=0&iv_load_policy=3&playsinline=1&modestbranding=1&rel=0&disablekb=1&enablejsapi=1${originParam}`}
          title={event.highlightsTitle ? `${event.highlightsTitle} highlights` : "match highlights"}
          allow="autoplay; encrypted-media; picture-in-picture"
          tabIndex={-1}
          onLoad={subscribePlayer}
          className={`pointer-events-none absolute top-1/2 left-1/2 aspect-video h-full min-w-full -translate-x-1/2 -translate-y-1/2 scale-[1.58] transition-opacity duration-700 ${
            playing ? "opacity-100" : "opacity-0"
          }`}
        />
      )}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background: "linear-gradient(180deg, rgb(0 0 0 / 0.38) 0%, rgb(0 0 0 / 0.52) 55%, rgb(0 0 0 / 0.72) 100%)",
        }}
      />
      <div className="pointer-events-none relative flex h-full items-center justify-around px-2">
        <TeamBadge name={event.home} badge={event.homeBadge} />
        <span className="flex size-[30px] items-center justify-center rounded-full bg-black/45 text-[11px] font-bold tracking-wider text-white/90 uppercase ring-1 ring-white/20 backdrop-blur-md">
          vs
        </span>
        <TeamBadge name={event.away} badge={event.awayBadge} />
      </div>
      {vid && (
        <a
          href={`https://www.youtube.com/watch?v=${vid}`}
          target="_blank"
          rel="noreferrer"
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute right-1.25 bottom-1.25 inline-flex items-center gap-0.5 rounded-full bg-black/55 px-1.25 py-[3px] text-[11px] font-semibold text-white backdrop-blur-md"
        >
          <span>Highlights</span>
          <ExternalLink size={10} strokeWidth={2.2} aria-hidden />
        </a>
      )}
    </div>
  );
}

function TeamBadge({ name, badge }: { name: string; badge: string | null }) {
  return (
    <div className="flex w-[40%] flex-col items-center gap-0.75">
      {badge ? (
        <Image src={badge} alt="" width={46} height={46} className="size-[44px] object-contain drop-shadow" unoptimized />
      ) : (
        <span className="flex size-[44px] items-center justify-center rounded-full bg-white/15 text-[14px] font-bold text-white uppercase">
          {name.slice(0, 3)}
        </span>
      )}
      <span
        className="w-full truncate text-center text-[13px] font-semibold text-white"
        style={{ textShadow: "0 1px 3px rgb(0 0 0 / 0.65)" }}
      >
        {name}
      </span>
    </div>
  );
}

/**
 * Framed 16:9 photo window for mirrored Polymarket / Panta prediction cards, with a clean
 * source credit badge tucked in the bottom-left corner (keeps cards native in every theme).
 */
export function ExternalMediaBox({ external }: { external: ExternalInfo }) {
  const logo = VENUE_LOGOS[external.source];
  const label = external.source === "panta" ? "Powered by Panta" : "via polymarket";

  return (
    <div
      className="relative aspect-[16/9] w-full shrink overflow-hidden rounded-[18px] bg-surface-2"
      style={{ boxShadow: "inset 0 0 0 1px var(--color-border)" }}
    >
      {external.image && <Image src={external.image} alt="" fill sizes="400px" className="object-cover" unoptimized />}
      <a
        href={external.url}
        target="_blank"
        rel="noreferrer"
        onPointerDown={(e) => e.stopPropagation()}
        className="absolute bottom-1.25 left-1.25 inline-flex items-center gap-0.75 rounded-full bg-black/65 px-1.25 py-[3px] text-[11px] font-semibold text-white backdrop-blur-md"
      >
        {logo && <Image src={logo} alt="" width={13} height={13} className="size-[13px] rounded-full" />}
        <span>{label}</span>
      </a>
    </div>
  );
}

/** Subtle theme-safe corner tint for perp and price-prediction cards. */
export function CardAmbient({ symbol }: { symbol: string | null }) {
  const tint = (symbol && ASSET_SOLID[symbol]) || "#4c6ef5";
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0"
      style={{
        background: `radial-gradient(95% 55% at 92% 0%, ${tint}22 0%, transparent 65%)`,
      }}
    />
  );
}
