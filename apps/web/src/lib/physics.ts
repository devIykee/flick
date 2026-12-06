import type { Transition } from "framer-motion";

/**
 * Swipe physics. Sources: Apple WWDC18 "Designing Fluid Interfaces" (projection, momentum
 * overshoot) and WWDC23 "Animate with springs" (duration + bounce springs). framer-motion's
 * `visualDuration` + `bounce` is the same perceptual parameterisation as SwiftUI's.
 */

/** `UIScrollView.DecelerationRate.normal`: velocity kept per millisecond. */
export const DECELERATION_RATE = 0.998;

/**
 * Where a released object would come to rest under constant deceleration (Apple's `project`).
 * Deciding on this instead of raw distance lets a short fast flick commit and a long slow drag
 * released near the edge still return.
 *
 * @param velocityPxPerSec - Release velocity.
 * @returns Extra distance in px.
 */
export function project(velocityPxPerSec: number, rate: number = DECELERATION_RATE): number {
  return ((velocityPxPerSec / 1000) * rate) / (1 - rate);
}

/**
 * UIScrollView's rubber band: resistance grows with distance and never exceeds `dimension`.
 *
 * @param offset - Raw finger offset in px (signed).
 * @param dimension - Size of the element along the axis.
 */
export function rubberband(offset: number, dimension: number, coefficient = 0.55): number {
  const sign = Math.sign(offset);
  const d = Math.abs(offset);
  return sign * (1 - 1 / ((d * coefficient) / dimension + 1)) * dimension;
}

/** Projected landing past this share of screen width commits (docs/ui.md). */
export const COMMIT_FRACTION = 0.35;
/** The LONG / SHORT / SKIP stamp appears at this share of screen width (docs/ui.md). */
export const STAMP_FRACTION = 0.2;
/** Rotation at full drag, i.e. one card width (docs/ui.md). */
export const MAX_ROTATION_DEG = 12;
/** Tint opacity cap (docs/ui.md). It peaks at the commit threshold, so full colour means "let go". */
export const MAX_TINT_OPACITY = 0.35;
/** Long press opens the size sheet (docs/ui.md). */
export const LONG_PRESS_MS = 400;
/** Movement that cancels a pending long press; finger jitter stays under this. */
export const LONG_PRESS_SLOP_PX = 10;
/** A sheet closes when its projected resting offset passes this share of its height. */
export const SHEET_DISMISS_FRACTION = 0.5;
/** Feed scale behind an open sheet (docs/ui.md). */
export const FEED_SCALE_UNDER_SHEET = 0.94;
/** Dim over the feed behind an open sheet (docs/ui.md: 40% black). */
export const SHEET_SCRIM_OPACITY = 0.4;
/** Pointer travel before a press on a sheet becomes a drag, so taps on chips stay taps. */
export const SHEET_DRAG_SLOP_PX = 6;
/** A release slower than this earns no overshoot when it springs back (WWDC18: reward momentum). */
export const MOMENTUM_PX_PER_SEC = 500;

/**
 * Pixel-unit springs stop once within half a pixel and slower than 10px/s: the sub-pixel tail is
 * invisible but would otherwise keep a bounce-free spring running for twice its visual duration.
 */
const PX_REST = { restDelta: 0.5, restSpeed: 10 } as const;

/** Springs. Bounce 0 unless momentum or the spec asks for it; WWDC23 caps tasteful bounce ~0.4. */
export const SPRING = {
  /** Card exit: no bounce (docs/ui.md). */
  exit: { type: "spring", bounce: 0, visualDuration: 0.35, ...PX_REST },
  /** Reduced-motion stand-in for flies and scale (opacity / scale units, so no pixel rest). */
  fade: { type: "spring", bounce: 0, visualDuration: 0.3 },
  /** Next card growing to full size: slight bounce 0.15 (docs/ui.md). */
  enter: { type: "spring", bounce: 0.15, visualDuration: 0.4 },
  /** Released below the threshold, slowly. */
  settle: { type: "spring", bounce: 0, visualDuration: 0.3, ...PX_REST },
  /** Released below the threshold with momentum. */
  settleMomentum: { type: "spring", bounce: 0.2, visualDuration: 0.35, ...PX_REST },
  /** Press feedback on tappable controls. */
  press: { type: "spring", bounce: 0, visualDuration: 0.15 },
  /** Sheet open / close / settle: no bounce (docs/ui.md). */
  sheet: { type: "spring", bounce: 0, visualDuration: 0.4, ...PX_REST },
  /** Tutorial nudge out: unhurried so it reads as a demonstration, not a swipe. */
  hint: { type: "spring", bounce: 0, visualDuration: 0.6, ...PX_REST },
  /** Stamp label snapping in. */
  stamp: { type: "spring", bounce: 0.3, visualDuration: 0.2 },
} as const satisfies Record<string, Transition>;
