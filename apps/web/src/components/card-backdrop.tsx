"use client";

import { ExternalLink } from "lucide-react";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";

import { ASSET_SOLID, addressGradient } from "@/lib/colors";
import type { EventInfo, ExternalInfo } from "@/lib/feed-types";
import { VENUE_LOGOS } from "@/lib/logos";

/** Delay after iframe load before revealing muted video (long enough for YouTube fade-in to clear). */
const FALLBACK_REVEAL_MS = 1100;
const PLAYING_REVEAL_MS = 450;

/**
 * Framed 16:9 media window inside a sports prediction card:
 * - Plays muted YouTube highlights cleanly with 1.75× overscan crop so the top title bar, bottom
 *   controls and the thin pillarbox bars some uploads carry are clipped outside the frame.
 * - Uses YouTube JS API when available to hide immediately on error/pause/end, with a smart
 *   load fallback so mobile Safari never gets stuck hidden on `youtube-nocookie` handshake quirks.
 * - Falls back to a refined Apple Sports ambient stadium wash if no highlight clip exists.
 */
export function SportsMediaBox({ event, active }: { event: EventInfo; active: boolean }) {
  const vid = event.highlightsVideoId;
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const blockedRef = useRef(false);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    blockedRef.current = false;
    setPlaying(false);
    if (!vid || !active) return;

    const onMessage = (e: MessageEvent) => {
      if (e.origin !== "https://www.youtube.com" && e.origin !== "https://www.youtube-nocookie.com") return;
      if (iframeRef.current && e.source !== iframeRef.current.contentWindow) return;
      if (typeof e.data !== "string") return;
      try {
        const msg = JSON.parse(e.data) as { event?: string; info?: number | { playerState?: number } };
        if (msg.event === "onError") {
          blockedRef.current = true;
          if (timerRef.current) clearTimeout(timerRef.current);
          setPlaying(false);
          return;
        }
        const state =
          msg.event === "onStateChange" && typeof msg.info === "number"
            ? msg.info
            : msg.event === "infoDelivery" && typeof msg.info === "object" && msg.info !== null
              ? msg.info.playerState
              : undefined;
        if (state === undefined) return;
        if (timerRef.current) clearTimeout(timerRef.current);
        if (state === 1) {
          timerRef.current = setTimeout(() => setPlaying(true), PLAYING_REVEAL_MS);
        } else if (state === 2 || state === 0) {
          blockedRef.current = true;
          setPlaying(false);
        }
      } catch {
        // Ignore non-JSON postMessage payloads.
      }
    };

    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [vid, active]);

  const originParam = typeof window !== "undefined" ? `&origin=${encodeURIComponent(window.location.origin)}` : "";

  const handleLoad = () => {
    const win = iframeRef.current?.contentWindow;
    if (win) {
      win.postMessage(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), "https://www.youtube.com");
      win.postMessage(
        JSON.stringify({ event: "command", func: "addEventListener", args: ["onStateChange"] }),
        "https://www.youtube.com"
      );
      win.postMessage(
        JSON.stringify({ event: "command", func: "addEventListener", args: ["onError"] }),
        "https://www.youtube.com"
      );
    }
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      if (!blockedRef.current) setPlaying(true);
    }, FALLBACK_REVEAL_MS);
  };

  return (
    <div
      className="relative aspect-[16/9] w-full shrink overflow-hidden rounded-[18px] bg-[#101116]"
      style={{
        background: vid ? "#101116" : addressGradient(`${event.home}-${event.away}`),
        boxShadow: "inset 0 0 0 1px var(--color-border)",
      }}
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
          src={`https://www.youtube.com/embed/${vid}?autoplay=1&mute=1&loop=1&playlist=${vid}&controls=0&fs=0&iv_load_policy=3&playsinline=1&modestbranding=1&rel=0&disablekb=1&enablejsapi=1${originParam}`}
          title={event.highlightsTitle ? `${event.highlightsTitle} highlights` : "match highlights"}
          allow="autoplay; encrypted-media; picture-in-picture"
          tabIndex={-1}
          onLoad={handleLoad}
          className={`pointer-events-none absolute top-1/2 left-1/2 aspect-video h-full min-w-full -translate-x-1/2 -translate-y-1/2 scale-[1.75] transition-opacity duration-700 ${
            playing ? "opacity-100" : "opacity-0"
          }`}
        />
      )}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background: "linear-gradient(180deg, rgb(0 0 0 / 0.34) 0%, rgb(0 0 0 / 0.48) 55%, rgb(0 0 0 / 0.72) 100%)",
        }}
      />
      <div className="pointer-events-none relative flex h-full items-center justify-around px-2">
        <TeamBadge name={event.home} badge={event.homeBadge} />
        <span className="flex size-[28px] items-center justify-center rounded-full bg-black/45 text-[11px] font-bold tracking-wider text-white/90 uppercase ring-1 ring-white/20 backdrop-blur-md">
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
        <Image src={badge} alt="" width={46} height={46} className="size-[44px] object-contain drop-shadow-sm" unoptimized />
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

/** Framed 16:9 photo window for mirrored World / Polymarket / Panta cards with high-contrast credit pill. */
export function ExternalMediaBox({ external }: { external: ExternalInfo }) {
  const logo = VENUE_LOGOS[external.source];
  // Panta's terms require exactly "Powered by Panta"; other sources are credited by name.
  const label = external.source === "panta" ? "Powered by Panta" : `via ${external.source}`;

  return (
    <div
      className="relative aspect-[16/9] w-full shrink overflow-hidden rounded-[18px] bg-surface-2"
      style={{ boxShadow: "inset 0 0 0 1px var(--color-border)" }}
    >
      {external.image && <Image src={external.image} alt="" fill sizes="400px" className="object-cover" unoptimized />}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[44%]"
        style={{ background: "linear-gradient(180deg, transparent 0%, rgb(0 0 0 / 0.42) 100%)" }}
      />
      <a
        href={external.url}
        target="_blank"
        rel="noreferrer"
        onPointerDown={(e) => e.stopPropagation()}
        className="absolute bottom-1.25 left-1.25 inline-flex items-center gap-[6px] rounded-full bg-black/80 px-[10px] py-[4px] text-[11px] font-semibold text-white ring-1 ring-white/20 backdrop-blur-md"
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
        background: `radial-gradient(90% 50% at 92% 0%, ${tint}18 0%, transparent 62%)`,
      }}
    />
  );
}
