const WINDOW_MS = 80;
/** If the finger stopped this long before lifting, the release has no velocity. */
const STILL_MS = 40;

interface Sample {
  t: number;
  x: number;
  y: number;
}

/**
 * Release velocity from recent pointer samples. Pointer events arrive unevenly (coalesced on
 * iOS, throttled on some Android), so a short window beats the last two samples.
 */
export class VelocityTracker {
  private samples: Sample[] = [];

  /** Forget all samples (call on pointer down). */
  reset(): void {
    this.samples = [];
  }

  /** Record a pointer position at `t` (ms, `event.timeStamp`). */
  add(t: number, x: number, y: number): void {
    this.samples.push({ t, x, y });
    const cutoff = t - WINDOW_MS;
    while (this.samples.length > 2 && (this.samples[0]?.t ?? t) < cutoff) this.samples.shift();
  }

  /** Velocity in px/s at time `now` (ms). */
  velocity(now: number): { vx: number; vy: number } {
    const first = this.samples[0];
    const last = this.samples[this.samples.length - 1];
    if (!first || !last || last.t === first.t || now - last.t > STILL_MS) return { vx: 0, vy: 0 };
    const dt = (last.t - first.t) / 1000;
    return { vx: (last.x - first.x) / dt, vy: (last.y - first.y) / dt };
  }
}
