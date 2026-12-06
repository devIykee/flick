"use client";

import { animate, motion, useMotionValue } from "framer-motion";
import { LoaderCircle } from "lucide-react";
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

/** One toast. Copy follows docs/ui.md: lowercase, short, no exclamation marks. */
export interface ToastSpec {
  /** neutral = material; long = green (confirmed); short = red (failed). */
  tone: "neutral" | "long" | "short";
  text: string;
  spinner?: boolean;
  /** Trailing button, e.g. "get funds". */
  action?: { label: string; onPress: () => void };
  /** Trailing link, e.g. "view tx". */
  link?: { label: string; href: string };
  /** Tapping the toast body, e.g. retry. */
  onPress?: () => void;
  /** Omit to stay until dismissed. */
  autoDismissMs?: number;
}

interface ToastApi {
  /** Shows `spec`, replacing any toast on screen. Returns its id. */
  show: (spec: ToastSpec) => number;
  /** Hides the toast if it is still `id`; a newer toast is left alone. */
  hide: (id: number) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

/** Hides above the screen edge, below the status bar's notch on any phone. */
const HIDDEN_Y = -160;

/**
 * One toast at a time, sliding down from the top. New toasts replace old ones in place. Swipe up
 * to dismiss (projected, like the sheets); auto-dismiss pauses while a finger is on it.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<{ id: number; spec: ToastSpec } | null>(null);
  // Mirrors `current.id` so callbacks can check it without side effects inside state updaters.
  const currentId = useRef<number | null>(null);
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
    // Down is resisted: the toast already sits where it belongs.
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
  const tone =
    spec?.tone === "long" ? "bg-long text-bg" : spec?.tone === "short" ? "bg-short text-text" : "material text-text";

  return (
    <ToastContext.Provider value={api}>
      {children}
      {spec && (
        <motion.div
          role="status"
          aria-live="polite"
          className="pt-safe px-safe pointer-events-none fixed inset-x-0 top-0 z-50"
          style={{ y }}
        >
          <div className="px-2">
          <div
            className={`no-callout pointer-events-auto mx-auto mt-1 flex min-h-6 max-w-feed touch-none items-center gap-1 rounded-card px-2 text-body ${tone}`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerEnd}
            onPointerCancel={onPointerEnd}
            onClick={(e) => {
              if (e.target === e.currentTarget || !(e.target as HTMLElement).closest("a,button")) spec.onPress?.();
            }}
          >
            {spec.spinner && <LoaderCircle size={20} strokeWidth={1.5} className="shrink-0 animate-spin" aria-hidden />}
            <span className="flex-1 py-1.5">{spec.text}</span>
            {spec.action && (
              <button
                type="button"
                className="shrink-0 py-1.5 font-semibold text-accent"
                onClick={spec.action.onPress}
              >
                {spec.action.label}
              </button>
            )}
            {spec.link && (
              <a href={spec.link.href} target="_blank" rel="noreferrer" className="shrink-0 py-1.5 font-semibold underline">
                {spec.link.label}
              </a>
            )}
          </div>
          </div>
        </motion.div>
      )}
    </ToastContext.Provider>
  );
}

/** The toast API. Must be inside `ToastProvider`. */
export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside ToastProvider");
  return ctx;
}
