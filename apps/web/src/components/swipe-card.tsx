"use client";

import {
  animate,
  motion,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
  useTransform,
  type MotionValue,
} from "framer-motion";
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type Ref,
} from "react";

import {
  COMMIT_FRACTION,
  LONG_PRESS_MS,
  LONG_PRESS_SLOP_PX,
  MAX_ROTATION_DEG,
  MAX_TINT_OPACITY,
  MOMENTUM_PX_PER_SEC,
  project,
  rubberband,
  SPRING,
  STAMP_FRACTION,
} from "@/lib/physics";
import { VelocityTracker } from "@/lib/velocity-tracker";

import { useSettings } from "./settings-provider";

/** Where a committed card goes: right = long/yes, left = short/no, up = skip. */
export type SwipeDirection = "right" | "left" | "up";

/** Imperative handle for buttons and arrow keys. */
export interface SwipeCardHandle {
  /**
   * Commit as if flung. Left/right on a gated card only report the intent (the card stays) unless
   * `confirmed`, which the feed passes once the trade is confirmed.
   */
  fling(direction: SwipeDirection, confirmed?: boolean): void;
}

const FLING_VELOCITY = 1600;

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

/** Snaps a stamp in with a little overshoot when `visible` flips on, out when it flips off. */
function useStamp(visible: MotionValue<boolean>) {
  const opacity = useMotionValue(0);
  const scale = useMotionValue(1.3);
  useMotionValueEvent(visible, "change", (on) => {
    void animate(opacity, on ? 1 : 0, SPRING.stamp);
    void animate(scale, on ? 1 : 1.3, SPRING.stamp);
  });
  return { opacity, scale };
}

/**
 * One draggable card. Drag follows the finger 1:1 by writing motion values directly, so a drag
 * never re-renders React. Release decides from the projected landing point, hands the release
 * velocity to the spring, and any running spring can be grabbed mid-flight. Taps do nothing.
 */
export function SwipeCard({
  ref,
  children,
  depth,
  exiting,
  horizontalEnabled,
  labels,
  onCommit,
  onExited,
  onLongPress,
  tradeBlocked,
  onTradeBlocked,
  hint,
}: {
  ref?: Ref<SwipeCardHandle>;
  children: ReactNode;
  /** 0 = top (interactive). Cards behind sit at 0.95. */
  depth: number;
  /** Committed and flying out; no longer interactive. */
  exiting: boolean;
  /** False blocks left/right (price paused); skip still works. */
  horizontalEnabled: boolean;
  /** Stamp text for right and left, e.g. LONG / SHORT. */
  labels: { right: string; left: string };
  onCommit: (direction: SwipeDirection) => void;
  /** Exit animation finished; the parent can unmount the card. */
  onExited: () => void;
  onLongPress?: () => void;
  /**
   * Left/right go through a confirmation (and, without funds, the funds prompt) first: the card
   * springs back and this fires with the direction; the feed flies the card out once confirmed.
   */
  tradeBlocked: boolean;
  onTradeBlocked: (direction: "left" | "right") => void;
  /** Tutorial: nudge the card this way to preview its tint and stamp. Null = rest. */
  hint: SwipeDirection | null;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  const { haptics } = useSettings().settings;
  const el = useRef<HTMLDivElement>(null);
  const width = useRef(390);
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const opacity = useMotionValue(1);

  const threshold = () => COMMIT_FRACTION * window.innerWidth;
  const stampAt = () => STAMP_FRACTION * window.innerWidth;

  const rotate = useTransform(x, (v) =>
    reduceMotion ? 0 : Math.max(-1, Math.min(1, v / width.current)) * MAX_ROTATION_DEG
  );
  // Axis intent: the tint follows how much the drag is sideways rather than up. An upward skip
  // always drifts a little sideways; without this the card flashed green or red on a skip.
  // Full tint once |x| leads the upward travel by half the commit distance, none while up leads.
  const horizontalIntent = () => clamp01((Math.abs(x.get()) - Math.max(0, -y.get())) / (0.5 * threshold()));
  const tintRight = useTransform(() => clamp01(x.get() / threshold()) * horizontalIntent() * MAX_TINT_OPACITY);
  const tintLeft = useTransform(() => clamp01(-x.get() / threshold()) * horizontalIntent() * MAX_TINT_OPACITY);
  const showRight = useTransform(() => x.get() >= stampAt() && x.get() > -y.get());
  const showLeft = useTransform(() => -x.get() >= stampAt() && -x.get() > -y.get());
  const showSkip = useTransform(() => -y.get() >= stampAt() && -y.get() > Math.abs(x.get()));
  const right = useStamp(showRight);
  const left = useStamp(showLeft);
  const skip = useStamp(showSkip);

  const drag = useRef<{ id: number; originX: number; originY: number; startX: number; startY: number } | null>(null);
  const tracker = useRef(new VelocityTracker());
  const longPress = useRef<{ timer: ReturnType<typeof setTimeout> | undefined; fired: boolean }>({
    timer: undefined,
    fired: false,
  });
  const committed = useRef(false);

  useEffect(() => {
    const node = el.current;
    if (!node) return;
    const measure = () => {
      width.current = node.offsetWidth || width.current;
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    return () => ro.disconnect();
  }, []);

  const commit = useCallback(
    (direction: SwipeDirection, vx: number, vy: number) => {
      if (committed.current) return;
      committed.current = true;
      if (haptics) navigator.vibrate?.(12);
      onCommit(direction);

      if (reduceMotion) {
        void animate(opacity, 0, SPRING.fade).then(onExited);
        return;
      }
      const offscreenX = window.innerWidth + width.current;
      // A skip leaves straight up: its sideways velocity is drift, not intent.
      const targetX = direction === "up" ? x.get() : direction === "right" ? offscreenX : -offscreenX;
      const targetY = direction === "up" ? -window.innerHeight * 1.2 : y.get() + project(vy) / 2;
      void Promise.all([
        animate(x, targetX, { ...SPRING.exit, velocity: direction === "up" ? 0 : vx }),
        animate(y, targetY, { ...SPRING.exit, velocity: vy }),
      ]).then(onExited);
    },
    [haptics, onCommit, onExited, opacity, reduceMotion, x, y]
  );

  useImperativeHandle(
    ref,
    () => ({
      fling(direction, confirmed = false) {
        if (direction !== "up" && !horizontalEnabled) return;
        if (direction !== "up" && tradeBlocked && !confirmed) return onTradeBlocked(direction);
        const v = FLING_VELOCITY;
        commit(direction, direction === "right" ? v : direction === "left" ? -v : 0, direction === "up" ? -v : 0);
      },
    }),
    [commit, horizontalEnabled, tradeBlocked, onTradeBlocked]
  );

  // Tutorial nudge: ease past the stamp threshold and back, so the tint and stamp show without a
  // commit. A finger landing mid-nudge stops it like any other spring.
  useEffect(() => {
    if (!hint || reduceMotion || depth !== 0 || exiting) return;
    const reach = (STAMP_FRACTION + 0.06) * window.innerWidth;
    const target = hint === "right" ? { x: reach, y: 0 } : hint === "left" ? { x: -reach, y: 0 } : { x: 0, y: -reach };
    let cancelled = false;
    const run = async () => {
      await Promise.all([animate(x, target.x, SPRING.hint), animate(y, target.y, SPRING.hint)]);
      if (cancelled || drag.current) return;
      await new Promise((r) => setTimeout(r, 350));
      if (cancelled || drag.current) return;
      await Promise.all([animate(x, 0, SPRING.settle), animate(y, 0, SPRING.settle)]);
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [hint, reduceMotion, depth, exiting, x, y]);

  const settle = (vx: number, vy: number) => {
    const fast = Math.hypot(vx, vy) > MOMENTUM_PX_PER_SEC;
    const spring = fast ? SPRING.settleMomentum : SPRING.settle;
    void animate(x, 0, { ...spring, velocity: vx });
    void animate(y, 0, { ...spring, velocity: vy });
  };

  const clearLongPress = () => clearTimeout(longPress.current.timer);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (depth !== 0 || exiting || committed.current || drag.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    // Grab mid-flight: stop the spring where it is and keep the finger's offset to it.
    x.stop();
    y.stop();
    drag.current = {
      id: e.pointerId,
      originX: e.clientX - x.get(),
      originY: e.clientY - y.get(),
      startX: e.clientX,
      startY: e.clientY,
    };
    tracker.current.reset();
    tracker.current.add(e.timeStamp, e.clientX, e.clientY);
    longPress.current.fired = false;
    clearLongPress();
    if (onLongPress) {
      longPress.current.timer = setTimeout(() => {
        longPress.current.fired = true;
        onLongPress();
      }, LONG_PRESS_MS);
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > LONG_PRESS_SLOP_PX) clearLongPress();
    if (longPress.current.fired) return;
    tracker.current.add(e.timeStamp, e.clientX, e.clientY);
    const dx = e.clientX - d.originX;
    const dy = e.clientY - d.originY;
    // Blocked directions resist instead of freezing, so the card still feels alive.
    x.set(horizontalEnabled ? dx : rubberband(dx, width.current));
    y.set(dy > 0 ? rubberband(dy, width.current) : dy);
  };

  const onPointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    clearLongPress();
    const { vx, vy } = e.type === "pointercancel" ? { vx: 0, vy: 0 } : tracker.current.velocity(e.timeStamp);
    if (longPress.current.fired) return settle(0, 0);

    const px = x.get() + project(vx);
    const py = y.get() + project(vy);
    const t = threshold();
    if (horizontalEnabled && Math.abs(px) > t && Math.abs(px) >= -py) {
      if (tradeBlocked) {
        onTradeBlocked(px > 0 ? "right" : "left");
        return settle(vx, vy);
      }
      return commit(px > 0 ? "right" : "left", vx, vy);
    }
    if (-py > t && -py > Math.abs(px)) return commit("up", vx, vy);
    settle(vx, vy);
  };

  // Solid surface behind the stamp so it reads cleanly over the chip it covers.
  const stampBase = "pointer-events-none absolute rounded-full border-2 bg-surface px-1.5 text-title font-bold uppercase";

  return (
    <motion.div
      ref={el}
      className="no-callout absolute inset-0 touch-none"
      style={{
        x,
        y,
        rotate,
        opacity,
        transformOrigin: "50% 100%",
        zIndex: exiting ? 10 : 3 - depth,
        pointerEvents: depth === 0 && !exiting ? "auto" : "none",
      }}
      initial={false}
      animate={{ scale: depth === 0 || exiting ? 1 : 0.95 }}
      transition={reduceMotion ? SPRING.fade : SPRING.enter}
      aria-hidden={depth !== 0 || exiting}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onContextMenu={(e) => e.preventDefault()}
    >
      {children}
      <motion.div className="pointer-events-none absolute inset-0 rounded-card bg-long" style={{ opacity: tintRight }} />
      <motion.div className="pointer-events-none absolute inset-0 rounded-card bg-short" style={{ opacity: tintLeft }} />
      <motion.span className={`${stampBase} top-3 left-3 border-long text-long`} style={{ opacity: right.opacity, scale: right.scale }}>
        {labels.right}
      </motion.span>
      <motion.span className={`${stampBase} top-3 right-3 border-short text-short`} style={{ opacity: left.opacity, scale: left.scale }}>
        {labels.left}
      </motion.span>
      {/* Skip moves the card up under the top bar, so its stamp sits mid-card, not at the top. */}
      <motion.span
        className={`${stampBase} inset-x-0 top-1/2 mx-auto w-fit -translate-y-1/2 border-muted text-muted`}
        style={{ opacity: skip.opacity, scale: skip.scale }}
      >
        skip
      </motion.span>
    </motion.div>
  );
}
