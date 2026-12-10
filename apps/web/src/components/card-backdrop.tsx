"use client";

import {
  CloudSun,
  Coins,
  Cpu,
  ExternalLink,
  Landmark,
  Play,
  Sparkles,
  TrendingUp,
  Trophy,
  X,
} from "lucide-react";
import Image from "next/image";
import { useEffect, useState } from "react";

import { ASSET_SOLID } from "@/lib/colors";
import type { EventInfo, ExternalInfo } from "@/lib/feed-types";
import { VENUE_LOGOS } from "@/lib/logos";
import {
  canNextOptimize,
  categoryPalette,
  isEmblemImageUrl,
  optimizeImageUrl,
  type CategoryIconKind,
} from "@/lib/media";

function CategoryGlyph({ kind }: { kind: CategoryIconKind }) {
  const props = { size: 28, strokeWidth: 1.75, "aria-hidden": true as const };
  switch (kind) {
    case "weather":
      return <CloudSun {...props} />;
    case "sports":
      return <Trophy {...props} />;
    case "politics":
      return <Landmark {...props} />;
    case "economy":
      return <TrendingUp {...props} />;
    case "crypto":
      return <Coins {...props} />;
    case "tech":
      return <Cpu {...props} />;
    default:
      return <Sparkles {...props} />;
  }
}

/**
 * Framed 16:9 Matchday Broadcast window for sports prediction cards:
 * - Default state renders an instant, 60fps Apple Sports-inspired matchday stage: official
 *   dual-team color wash layered over the club's 16:9 stadium/action photo (`homeBanner`),
 *   crisp official crests with graceful monogram fallback, and stadium/league eyebrow.
 * - Highlights video is cleanly opt-in (`▶ Highlights` pill): tapping plays the true uncropped
 *   16:9 YouTube player (`scale-100`, native controls, honest match label, crisp `×` close) —
 *   eliminating 175% zoomed blurry frames, blocked Safari autoplay play-button artifacts, and
 *   heavy hidden iframes during card swipes.
 */
export function SportsMediaBox({ event, active }: { event: EventInfo; active: boolean }) {
  const vid = event.highlightsVideoId;
  const [watching, setWatching] = useState(false);
  const [bannerLoaded, setBannerLoaded] = useState(false);
  const [bannerFailed, setBannerFailed] = useState(false);

  // Stop playback cleanly when the card is swiped away or changes.
  useEffect(() => {
    if (!active) setWatching(false);
  }, [active, vid]);

  useEffect(() => {
    setBannerLoaded(false);
    setBannerFailed(false);
  }, [event.homeBanner]);

  const homeColor = event.homeColor ?? "#254a78";
  const awayColor = event.awayColor ?? "#4c2a54";
  const originParam = typeof window !== "undefined" ? `&origin=${encodeURIComponent(window.location.origin)}` : "";
  const banner = !bannerFailed ? (event.homeBanner ?? null) : null;
  const venueLabel = event.venue?.trim() || event.league;

  return (
    <div
      className="relative aspect-[16/9] w-full shrink overflow-hidden rounded-[18px] bg-[#0c0f16]"
      style={{
        background: `radial-gradient(68% 120% at 16% 50%, ${homeColor}55 0%, transparent 70%), radial-gradient(68% 120% at 84% 50%, ${awayColor}55 0%, transparent 70%), linear-gradient(180deg, #10141f 0%, #0b0e15 100%)`,
        boxShadow: "inset 0 0 0 1px var(--color-border)",
      }}
    >
      {watching && vid ? (
        <div
          className="absolute inset-0"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <iframe
            src={`https://www.youtube-nocookie.com/embed/${vid}?autoplay=1&playsinline=1&rel=0&modestbranding=1${originParam}`}
            title={event.highlightsTitle ? `${event.highlightsTitle} highlights` : "match highlights"}
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
            className="absolute inset-0 h-full w-full border-0 bg-black"
          />
          <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between gap-1 bg-gradient-to-b from-black/80 via-black/45 to-transparent px-1.5 pt-1.25 pb-2.5">
            <span className="truncate rounded-full bg-black/55 px-1.5 py-[3px] text-[10px] font-semibold text-white/90 backdrop-blur-md">
              {event.highlightsTitle ? `Last match · ${event.highlightsTitle}` : "Recent Highlights"}
            </span>
            <div className="pointer-events-auto flex shrink-0 items-center gap-0.75">
              <a
                href={`https://www.youtube.com/watch?v=${vid}`}
                target="_blank"
                rel="noreferrer"
                onPointerDown={(e) => e.stopPropagation()}
                aria-label="Open highlights on YouTube"
                className="flex size-[26px] items-center justify-center rounded-full bg-black/65 text-white/90 ring-1 ring-white/20 backdrop-blur-md transition-opacity active:opacity-75"
              >
                <ExternalLink size={12} strokeWidth={2.2} aria-hidden />
              </a>
              <button
                type="button"
                aria-label="Close highlights video"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  setWatching(false);
                }}
                className="flex size-[26px] items-center justify-center rounded-full bg-black/65 text-white ring-1 ring-white/20 backdrop-blur-md transition-opacity active:opacity-75"
              >
                <X size={13} strokeWidth={2.4} aria-hidden />
              </button>
            </div>
          </div>
        </div>
      ) : (
        <>
          {banner && (
            <Image
              src={banner}
              alt=""
              fill
              loading="eager"
              sizes="(max-width: 480px) 100vw, 420px"
              onLoad={() => setBannerLoaded(true)}
              onError={() => setBannerFailed(true)}
              className={`pointer-events-none object-cover object-center transition-opacity duration-500 ${
                bannerLoaded ? "opacity-40" : "opacity-0"
              }`}
            />
          )}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                "linear-gradient(180deg, rgb(8 10 16 / 0.34) 0%, rgb(8 10 16 / 0.44) 52%, rgb(8 10 16 / 0.78) 100%)",
            }}
          />

          {/* Subtle top-left stadium / league eyebrow */}
          {venueLabel && (
            <div className="pointer-events-none absolute top-1.25 left-1.5 right-1.5 flex items-center justify-between">
              <span className="max-w-[78%] truncate rounded-full bg-black/40 px-1.5 py-[3px] text-[10px] font-semibold tracking-[0.03em] text-white/85 ring-1 ring-white/15 backdrop-blur-md">
                {venueLabel}
              </span>
            </div>
          )}

          {/* Crisp centered matchup stage */}
          <div className="pointer-events-none relative flex h-full items-center justify-around px-2 pt-1.5">
            <TeamBadge name={event.home} badge={event.homeBadge} />
            <span className="flex size-[28px] shrink-0 items-center justify-center rounded-full bg-black/45 text-[10px] font-bold tracking-wider text-white/90 uppercase ring-1 ring-white/20 backdrop-blur-md">
              vs
            </span>
            <TeamBadge name={event.away} badge={event.awayBadge} />
          </div>

          {/* Clean opt-in highlights button */}
          {vid && (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                setWatching(true);
              }}
              className="absolute right-1.25 bottom-1.25 inline-flex items-center gap-[5px] rounded-full bg-black/70 px-1.5 py-[4px] text-[11px] font-semibold text-white ring-1 ring-white/20 backdrop-blur-md transition-opacity hover:bg-black/85 active:opacity-80"
            >
              <Play size={10} strokeWidth={2.5} fill="currentColor" aria-hidden />
              <span>Highlights</span>
            </button>
          )}
        </>
      )}
    </div>
  );
}

function TeamBadge({ name, badge }: { name: string; badge: string | null }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [badge]);

  return (
    <div className="flex w-[40%] flex-col items-center gap-0.75">
      <div className="flex size-[52px] items-center justify-center rounded-[16px] bg-white/[0.10] p-[6px] shadow-[0_8px_20px_rgb(0_0_0/0.35)] ring-1 ring-white/18 backdrop-blur-md">
        {badge && !failed ? (
          <Image
            src={badge}
            alt=""
            width={44}
            height={44}
            loading="eager"
            sizes="44px"
            onError={() => setFailed(true)}
            className="size-[40px] object-contain"
          />
        ) : (
          <span className="text-[14px] font-bold tracking-tight text-white uppercase">
            {name.slice(0, 3)}
          </span>
        )}
      </div>
      <span
        className="w-full truncate text-center text-[13px] font-semibold text-white"
        style={{ textShadow: "0 1px 4px rgb(0 0 0 / 0.7)" }}
      >
        {name}
      </span>
    </div>
  );
}

type FrameMode = "detecting" | "wide" | "square" | "emblem" | "fallback";

/**
 * Smart adaptive 16:9 media frame for mirrored World / Polymarket / Panta cards:
 * - `emblem`: Square transparent logos & category icons (e.g., `weather.png`, team crests, `nfl.png`)
 *   render uncropped inside a crisp frosted medallion on a curated category studio backdrop.
 * - `square`: 1:1 / portrait editorial artwork (e.g., Polymarket & Panta squares) renders completely
 *   uncropped inside a centered rounded frame over a softly blurred ambient backdrop of the same art.
 * - `wide`: True landscape photography renders full-bleed with a face-safe upper focal point
 *   (`object-[50%_22%]`) so portraits never slice off heads.
 * - `fallback`: Missing or broken URLs render curated category art instead of a blank grey box.
 */
export function ExternalMediaBox({ external }: { external: ExternalInfo }) {
  const logo = VENUE_LOGOS[external.source];
  // Panta's terms require exactly "Powered by Panta"; other sources are credited by name.
  const label = external.source === "panta" ? "Powered by Panta" : `via ${external.source}`;
  const src = optimizeImageUrl(external.image);
  const emblem = isEmblemImageUrl(src);
  const palette = categoryPalette(external.category);
  const optimizable = src ? canNextOptimize(src) : false;

  const [mode, setMode] = useState<FrameMode>(() => (!src ? "fallback" : emblem ? "emblem" : "detecting"));
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setLoaded(false);
    setMode(!src ? "fallback" : emblem ? "emblem" : "detecting");
  }, [src, emblem]);

  const handlePhotoLoad = (img: HTMLImageElement) => {
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const ratio = w > 0 && h > 0 ? w / h : 1.5;
    setMode(ratio >= 1.28 ? "wide" : "square");
    setLoaded(true);
  };

  return (
    <div
      className="relative aspect-[16/9] w-full shrink overflow-hidden rounded-[18px]"
      style={{
        background: palette.background,
        boxShadow: "inset 0 0 0 1px var(--color-border)",
      }}
    >
      {/* Curated subtle radial studio glow (always visible behind loading, emblems, and fallback) */}
      <div aria-hidden className="pointer-events-none absolute inset-0" style={{ background: palette.glow }} />

      {mode === "fallback" || !src ? (
        <div className="pointer-events-none relative flex h-full flex-col items-center justify-center gap-1 text-white/85">
          <span className="flex size-[60px] items-center justify-center rounded-[18px] bg-white/[0.10] ring-1 ring-white/20 backdrop-blur-md">
            <CategoryGlyph kind={palette.icon} />
          </span>
        </div>
      ) : mode === "emblem" ? (
        <div className="pointer-events-none relative flex h-full items-center justify-center">
          <div className="flex size-[84px] items-center justify-center rounded-[22px] bg-white/[0.11] p-[11px] shadow-[0_14px_34px_rgb(0_0_0/0.42)] ring-1 ring-white/20 backdrop-blur-md">
            <Image
              src={src}
              alt=""
              width={64}
              height={64}
              loading="eager"
              sizes="64px"
              unoptimized={!optimizable}
              onLoad={() => setLoaded(true)}
              onError={() => setMode("fallback")}
              className={`size-[62px] object-contain transition-opacity duration-300 ${
                loaded ? "opacity-100" : "opacity-0"
              }`}
            />
          </div>
        </div>
      ) : mode === "square" ? (
        <>
          {/* Softly blurred ambient backdrop reusing the exact same optimized sizes URL (0 extra fetches) */}
          <Image
            src={src}
            alt=""
            fill
            loading="eager"
            sizes="(max-width: 480px) 100vw, 420px"
            unoptimized={!optimizable}
            onError={() => setMode("fallback")}
            aria-hidden
            className="pointer-events-none scale-110 object-cover blur-2xl brightness-[0.48] saturate-[1.25]"
          />
          <div className="pointer-events-none relative flex h-full items-center justify-center py-1.75">
            <div className="relative aspect-square h-full max-w-[68%] overflow-hidden rounded-[14px] bg-black/25 shadow-[0_14px_34px_rgb(0_0_0/0.5)] ring-1 ring-white/22">
              <Image
                src={src}
                alt=""
                fill
                loading="eager"
                sizes="(max-width: 480px) 100vw, 420px"
                unoptimized={!optimizable}
                onError={() => setMode("fallback")}
                className="object-cover object-[50%_22%]"
              />
            </div>
          </div>
        </>
      ) : (
        /* `wide` or `detecting` — smooth fade-in with portrait-safe focal point (`object-[50%_22%]`) */
        <Image
          src={src}
          alt=""
          fill
          loading="eager"
          sizes="(max-width: 480px) 100vw, 420px"
          unoptimized={!optimizable}
          onLoad={(e) => handlePhotoLoad(e.currentTarget)}
          onError={() => setMode("fallback")}
          className={`pointer-events-none object-cover object-[50%_22%] transition-opacity duration-300 ${
            loaded ? "opacity-100" : "opacity-0"
          }`}
        />
      )}

      {/* Subtle bottom scrim so the venue credit pill stays legible on any bright photo */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[44%]"
        style={{ background: "linear-gradient(180deg, transparent 0%, rgb(0 0 0 / 0.45) 100%)" }}
      />
      <a
        href={external.url}
        target="_blank"
        rel="noreferrer"
        onPointerDown={(e) => e.stopPropagation()}
        className="absolute bottom-1.25 left-1.25 inline-flex items-center gap-[6px] rounded-full bg-black/78 px-[10px] py-[4px] text-[11px] font-semibold text-white ring-1 ring-white/20 backdrop-blur-md"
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
