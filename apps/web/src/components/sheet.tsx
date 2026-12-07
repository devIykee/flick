"use client";

import { animate, motion, useMotionValue, useMotionValueEvent, useTransform, type MotionValue } from "framer-motion";
import { ChevronLeft, X } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";

import {
  project,
  rubberband,
  SHEET_DISMISS_FRACTION,
  SHEET_DRAG_SLOP_PX,
  SHEET_SCRIM_OPACITY,
  SPRING,
} from "@/lib/physics";
import { VelocityTracker } from "@/lib/velocity-tracker";

import { Pressable } from "./pressable";

/**
 * Medium-inspired editorial sheet header: crisp Satoshi title, subtle subtitle, optional trailing
 * pill, and quiet circular hairline controls.
 */
export function SheetHeader({
  title,
  subtitle,
  onBack,
  backLabel = "back",
  onClose,
  trailing,
}: {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  backLabel?: string;
  onClose: () => void;
  trailing?: ReactNode;
}) {
  return (
    <div className="flex shrink-0 items-center justify-between gap-1 px-2 pt-0.5 pb-1.5">
      <div className="flex min-w-0 items-center gap-1">
        {onBack && (
          <Pressable
            aria-label={backLabel}
            className="flex size-[32px] shrink-0 items-center justify-center rounded-full border border-border text-text"
            onClick={onBack}
          >
            <ChevronLeft size={17} strokeWidth={1.8} />
          </Pressable>
        )}
        <div className="min-w-0">
          <h2 className="truncate text-[20px] leading-[24px] font-bold tracking-[-0.025em] text-text">{title}</h2>
          {subtitle && <p className="mt-[2px] truncate text-[12px] text-muted">{subtitle}</p>}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {trailing}
        <Pressable
          aria-label="close"
          className="flex size-[32px] items-center justify-center rounded-full border border-border text-muted hover:text-text"
          onClick={onClose}
        >
          <X size={15} strokeWidth={1.9} />
        </Pressable>
      </div>
    </div>
  );
}

/**
 * Apple iOS bottom sheet with 34px concentric top radius, specular top highlight, velocity-projected
 * swipe-down dismiss, rubberband overdrag, and live `progress` feed-scaling.
 */
export function Sheet({
  open,
  onClose,
  heightFraction,
  progress,
  label,
  children,
}: {
  open: boolean;
  onClose: () => void;
  /** Share of the screen height, e.g. 0.72. */
  heightFraction: number;
  progress: MotionValue<number>;
  /** Accessible name. */
  label: string;
  children: ReactNode;
}) {
  const [mounted, setMounted] = useState(open);
  const panel = useRef<HTMLDivElement>(null);
  const y = useMotionValue(typeof window === "undefined" ? 1000 : window.innerHeight);
  const scrim = useTransform(progress, (p) => p * Math.min(0.55, SHEET_SCRIM_OPACITY + 0.12));
  const releaseVelocity = useRef(0);
  const press = useRef<{ id: number; startY: number; originY: number; dragging: boolean } | null>(null);
  const tracker = useRef(new VelocityTracker());
  const pressOnScrim = useRef(false);

  const height = () => panel.current?.offsetHeight ?? window.innerHeight * heightFraction;

  useMotionValueEvent(y, "change", (v) => progress.set(Math.min(1, Math.max(0, 1 - v / height()))));

  useEffect(() => {
    if (open) setMounted(true);
  }, [open]);

  useEffect(() => {
    if (!mounted) return;
    const velocity = releaseVelocity.current;
    releaseVelocity.current = 0;
    if (open) {
      void animate(y, 0, { ...SPRING.sheet, velocity });
      return;
    }
    const controls = animate(y, height(), { ...SPRING.sheet, velocity });
    void controls.then(() => setMounted(false));
    return () => controls.stop();
  }, [open, mounted, y]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!mounted) return null;

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!open) return;
    y.stop();
    press.current = { id: e.pointerId, startY: e.clientY, originY: e.clientY - y.get(), dragging: false };
    tracker.current.reset();
    tracker.current.add(e.timeStamp, 0, e.clientY);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = press.current;
    if (!p || p.id !== e.pointerId) return;
    if (!p.dragging) {
      if (Math.abs(e.clientY - p.startY) < SHEET_DRAG_SLOP_PX) return;
      p.dragging = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    tracker.current.add(e.timeStamp, 0, e.clientY);
    const dy = e.clientY - p.originY;
    y.set(dy >= 0 ? dy : rubberband(dy, height()));
  };

  const onPointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = press.current;
    if (!p || p.id !== e.pointerId) return;
    press.current = null;
    if (!p.dragging) {
      if (y.get() !== 0) void animate(y, 0, SPRING.sheet);
      return;
    }
    const { vy } = e.type === "pointercancel" ? { vy: 0 } : tracker.current.velocity(e.timeStamp);
    if (y.get() + project(vy) > height() * SHEET_DISMISS_FRACTION) {
      releaseVelocity.current = vy;
      onClose();
    } else {
      void animate(y, 0, { ...SPRING.sheet, velocity: vy });
    }
  };

  return (
    <>
      <motion.div
        className="fixed inset-0 z-30 bg-scrim"
        style={{ opacity: scrim, pointerEvents: open ? "auto" : "none" }}
        onPointerDown={() => {
          pressOnScrim.current = true;
        }}
        onClick={() => {
          if (open && pressOnScrim.current) onClose();
          pressOnScrim.current = false;
        }}
        aria-hidden
      />
      <motion.div
        ref={panel}
        role="dialog"
        aria-modal
        aria-label={label}
        className="material no-callout pb-safe px-safe fixed inset-x-0 bottom-0 z-40 mx-auto flex max-w-feed touch-none flex-col rounded-t-sheet border-t border-border"
        style={{
          y,
          height: `calc(${heightFraction * 100}dvh + env(safe-area-inset-bottom))`,
          pointerEvents: open ? "auto" : "none",
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
      >
        <div className="material pointer-events-none absolute inset-x-0 top-full h-[50dvh]" aria-hidden />
        <div className="flex h-[22px] shrink-0 items-center justify-center">
          <div className="h-[5px] w-[38px] rounded-grabber bg-grabber" />
        </div>
        {children}
      </motion.div>
    </>
  );
}
