"use client";

import { animate, motion, useMotionValue } from "framer-motion";
import { AlertCircle, Check, LoaderCircle, X } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";

import { project, SPRING } from "@/lib/physics";
import { VelocityTracker } from "@/lib/velocity-tracker";

/** One toast notification. */
export interface ToastSpec {
  /** neutral = glass pill; long = confirmed green badge; short = error red badge. */
  tone: "neutral" | "long" | "short";
  text: string;
  /** Optional 1-line explanation of why something happened or what the action button does. */
  detail?: string;
  spinner?: boolean;
  action?: { label: string; onPress: () => void };
  link?: { label: string; href: string };
  onPress?: () => void;
  autoDismissMs?: number;
}

interface ToastApi {
  show: (spec: ToastSpec) => number;
  hide: (id: number) => void;
}

const ToastContext = createContext<ToastApi | null>(null);
const HIDDEN_Y = -160;

/**
 * Apple Dynamic Island-inspired floating pill banner: frosted glass surface with a crisp semantic
 * status emblem, clear two-line error diagnosis when needed, and a 1-tap fix button. Swipe up or
 * tap × to dismiss.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<{ id: number; spec: ToastSpec } | null>(null);
  const currentId = useRef<number | null>(null);
  const actionFiredId = useRef<number | null>(null);
  const nextId = useRef(1);
  const y = useMotionValue(HIDDEN_Y);
  const dragging = useRef(false);
  const press = useRef<{ id: number; originY: number; startY: number; moved: boolean } | null>(null);
  const tracker = useRef(new VelocityTracker());

  const clearIfCurrent = useCallback((id: number) => {
    if (currentId.current !== id) return;
    currentId.current = null;
    setCurrent(null);
  }, []);

  const hide = useCallback(
    (id: number, velocity = 0) => {
      if (currentId.current !== id) return;
      void animate(y, HIDDEN_Y, { ...SPRING.sheet, velocity }).then(() => clearIfCurrent(id));
    },
    [y, clearIfCurrent]
  );

  const show = useCallback(
    (spec: ToastSpec) => {
      const id = nextId.current++;
      currentId.current = id;
      actionFiredId.current = null;
      setCurrent({ id, spec });
      void animate(y, 0, SPRING.sheet);
      return id;
    },
    [y]
  );

  useEffect(() => {
    if (!current?.spec.autoDismissMs) return;
    const { id } = current;
    const timer = setTimeout(function tick() {
      if (dragging.current) return void setTimeout(tick, 500);
      hide(id);
    }, current.spec.autoDismissMs);
    return () => clearTimeout(timer);
  }, [current, hide]);

  const api = useMemo<ToastApi>(() => ({ show, hide: (id) => hide(id) }), [show, hide]);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    y.stop();
    dragging.current = true;
    press.current = { id: e.pointerId, originY: e.clientY - y.get(), startY: e.clientY, moved: false };
    tracker.current.reset();
    tracker.current.add(e.timeStamp, 0, e.clientY);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = press.current;
    if (!p || p.id !== e.pointerId) return;
    if (!p.moved && Math.abs(e.clientY - p.startY) < 6) return;
    if (!p.moved) {
      p.moved = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    tracker.current.add(e.timeStamp, 0, e.clientY);
    const dy = e.clientY - p.originY;
    y.set(dy < 0 ? dy : dy * 0.2);
  };
  const onPointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = press.current;
    press.current = null;
    dragging.current = false;
    if (!p || !current) return;
    if (!p.moved) {
      if (y.get() !== 0) void animate(y, 0, SPRING.sheet);
      return;
    }
    const { vy } = tracker.current.velocity(e.timeStamp);
    if (y.get() + project(vy) < -40) {
      hide(current.id, vy);
    } else {
      void animate(y, 0, { ...SPRING.sheet, velocity: vy });
    }
  };

  const spec = current?.spec;
  const isPersistent = Boolean(spec && !spec.spinner && !spec.autoDismissMs);
  const hasDetail = Boolean(spec?.detail);

  return (
    <ToastContext.Provider value={api}>
      {children}
      {spec && current && (
        <motion.div
          role={spec.tone === "short" ? "alert" : "status"}
          aria-live={spec.tone === "short" ? "assertive" : "polite"}
          className="pt-safe px-safe pointer-events-none fixed inset-x-0 top-0 z-50"
          style={{ y }}
        >
          <div className="px-2">
            <div
              className={`glass-pill no-callout pointer-events-auto mx-auto mt-1 flex min-h-[46px] max-w-[420px] touch-none items-center gap-1.5 text-[14px] font-medium text-text ${
                hasDetail ? "rounded-[22px] px-2 py-1.25" : "rounded-full px-1.5 py-1"
              }`}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerEnd}
              onPointerCancel={onPointerEnd}
              onClick={(e) => {
                if (e.target === e.currentTarget || !(e.target as HTMLElement).closest("a,button")) spec.onPress?.();
              }}
            >
              {spec.spinner ? (
                <span className="flex size-[26px] shrink-0 items-center justify-center rounded-full bg-fill text-accent">
                  <LoaderCircle size={15} strokeWidth={2.2} className="animate-spin" aria-hidden />
                </span>
              ) : spec.tone === "long" ? (
                <span className="flex size-[26px] shrink-0 items-center justify-center rounded-full bg-long/20 text-long">
                  <Check size={15} strokeWidth={2.5} aria-hidden />
                </span>
              ) : spec.tone === "short" ? (
                <span className="flex size-[26px] shrink-0 items-center justify-center rounded-full bg-short/20 text-short">
                  <AlertCircle size={15} strokeWidth={2.2} aria-hidden />
                </span>
              ) : null}

              <div className="min-w-0 flex-1 px-0.5">
                <span className="line-clamp-2 block leading-[18px] font-semibold">{spec.text}</span>
                {spec.detail && (
                  <span className="line-clamp-2 mt-[1px] block text-[12px] leading-[16px] font-normal text-muted">
                    {spec.detail}
                  </span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {spec.link && (
                  <a
                    href={spec.link.href}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-[30px] shrink-0 items-center rounded-full bg-fill px-2 text-[12px] font-semibold text-text transition-opacity active:opacity-75"
                  >
                    {spec.link.label}
                  </a>
                )}
                {spec.action && (
                  <button
                    type="button"
                    className={`inline-flex h-[30px] shrink-0 items-center rounded-full px-2.5 text-[12px] font-semibold transition-opacity active:opacity-80 ${
                      spec.tone === "short" ? "bg-text text-bg" : "bg-accent text-on-accent"
                    }`}
                    onClick={() => {
                      if (actionFiredId.current === current.id) return;
                      actionFiredId.current = current.id;
                      spec.action?.onPress();
                    }}
                  >
                    {spec.action.label}
                  </button>
                )}
                {isPersistent && (
                  <button
                    type="button"
                    aria-label="dismiss notification"
                    onClick={() => hide(current.id)}
                    className="flex size-[26px] shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-fill hover:text-text"
                  >
                    <X size={14} strokeWidth={2.2} />
                  </button>
                )}
              </div>
            </div>
          </div>
        </motion.div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside ToastProvider");
  return ctx;
}
