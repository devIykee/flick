"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";

import { ASSET_SOLID } from "@/lib/colors";
import type { FeedCard } from "@/lib/feed-types";

/** Wait briefly after YouTube enters PLAYING state so its initial title/chrome fades out before reveal. */
const PLAYING_REVEAL_DELAY_MS = 650;

/**
 * Full-bleed atmospheric backdrop behind a feed card:
 * - Sports: muted YouTube highlights loop revealed *only* once YouTube's JS API confirms active
 *   playback (playerState === 1), with overscan cropping so controls, title bar, play button, and
 *   end-cards never show on mobile or desktop. If iOS blocks autoplay (e.g. Low Power Mode), the
 *   crisp match thumbnail remains cleanly visible with zero broken player chrome.
 * - Mirrored questions: source market photograph under refined legibility scrim.
 * - Perps & price predictions: calm Apple studio radial lighting tinted by the asset's brand hue
 *   over deep obsidian.
 */
export function CardBackdrop({ card, active }: { card: FeedCard; active: boolean }) {
  const event = card.kind === "prediction" ? card.event : null;
  const external = card.kind === "prediction" ? card.external : null;
  const vid = event?.highlightsVideoId ?? null;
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
    // Register with YouTube's embed widget so it streams `infoDelivery` / `onStateChange` events.
    win.postMessage(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), "https://www.youtube-nocookie.com");
    win.postMessage(
      JSON.stringify({ event: "command", func: "addEventListener", args: ["onStateChange"] }),
      "https://www.youtube-nocookie.com"
    );
  };

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden bg-[#0c0c0f]" aria-hidden>
      {event ? (
        <>
          {vid && (
            <Image src={`https://i.ytimg.com/vi/${vid}/hqdefault.jpg`} alt="" fill sizes="440px" className="scale-[1.34] object-cover" />
          )}
          {vid && active && (
            <iframe
              ref={iframeRef}
              src={`https://www.youtube-nocookie.com/embed/${vid}?autoplay=1&mute=1&loop=1&playlist=${vid}&controls=0&fs=0&iv_load_policy=3&playsinline=1&modestbranding=1&rel=0&disablekb=1&enablejsapi=1${originParam}`}
              title={event.highlightsTitle ? `${event.highlightsTitle} highlights` : "match highlights"}
              allow="autoplay; encrypted-media; picture-in-picture"
              tabIndex={-1}
              onLoad={subscribePlayer}
              // Overscan (1.58×) crops YouTube's top title bar and bottom watermark/controls cleanly outside the card.
              className={`pointer-events-none absolute top-1/2 left-1/2 aspect-video h-full min-w-full -translate-x-1/2 -translate-y-1/2 scale-[1.58] transition-opacity duration-700 ${
                playing ? "opacity-100" : "opacity-0"
              }`}
            />
          )}
          <div
            className="absolute inset-0"
            style={{
              background:
                "linear-gradient(180deg, rgb(6 6 10 / 0.72) 0%, rgb(6 6 10 / 0.56) 35%, rgb(6 6 10 / 0.82) 72%, rgb(6 6 10 / 0.94) 100%)",
            }}
          />
        </>
      ) : external?.image ? (
        <>
          <Image src={external.image} alt="" fill sizes="440px" className="object-cover" unoptimized />
          <div
            className="absolute inset-0"
            style={{
              background:
                "linear-gradient(180deg, rgb(6 6 10 / 0.7) 0%, rgb(6 6 10 / 0.48) 38%, rgb(6 6 10 / 0.86) 75%, rgb(6 6 10 / 0.95) 100%)",
            }}
          />
        </>
      ) : (
        <StudioWash symbol={card.symbol} />
      )}
    </div>
  );
}

/** Calm studio radial wash tinted by the asset's brand colour, inspired by Apple Wallet & Stocks. */
function StudioWash({ symbol }: { symbol: string | null }) {
  const tint = (symbol && ASSET_SOLID[symbol]) || "#4c6ef5";
  return (
    <>
      <div
        className="absolute inset-0"
        style={{
          background: `radial-gradient(115% 65% at 88% 0%, ${tint}52 0%, ${tint}1e 38%, transparent 72%), radial-gradient(80% 55% at 0% 100%, ${tint}24 0%, transparent 65%), linear-gradient(180deg, #17171b 0%, #101014 55%, #0c0c0f 100%)`,
        }}
      />
      <div
        className="absolute inset-x-0 top-0 h-[1px]"
        style={{ background: "linear-gradient(90deg, transparent 5%, rgb(255 255 255 / 0.22) 50%, transparent 95%)" }}
      />
    </>
  );
}
