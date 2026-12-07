import { EyeOff } from "lucide-react";

import { sentimentLabel } from "@/lib/format";

/**
 * Compact theme-aware crowd split meter on the card footer. Uses `scaleX` over a semantic track so
 * updates animate purely on the compositor. In Blind Mode, hides the split until after swiping.
 */
export function SentimentBar({
  pct,
  kind,
  blind = false,
}: {
  pct: number | null;
  kind: "perp" | "prediction";
  blind?: boolean;
}) {
  const effectivePct = blind ? null : pct;
  const clamped = effectivePct === null ? null : Math.min(100, Math.max(0, effectivePct));
  const upPct = clamped === null ? null : Math.round(clamped);
  const downPct = upPct === null ? null : 100 - upPct;
  const share = clamped === null ? 0 : clamped / 100;
  const upLabel = kind === "perp" ? "long" : "yes";
  const downLabel = kind === "perp" ? "short" : "no";

  return (
    <div>
      <div className="mb-0.75 flex items-center justify-between text-[12px] font-medium text-muted">
        <span className="flex items-center gap-0.5 tabular-nums">
          {blind && <EyeOff size={12} strokeWidth={2} aria-hidden />}
          {blind
            ? "Blind mode · swipe to reveal crowd"
            : upPct === null
              ? sentimentLabel(null, kind)
              : `${upPct}% flicked ${upLabel}`}
        </span>
        {downPct !== null && (
          <span className="tabular-nums opacity-75">
            {`${downPct}% ${downLabel}`}
          </span>
        )}
      </div>
      <div className={`relative h-[5px] overflow-hidden rounded-full ${clamped === null ? "bg-fill" : "bg-short/80"}`}>
        <div className="absolute inset-0 origin-left rounded-full bg-long" style={{ transform: `scaleX(${share})` }} />
      </div>
    </div>
  );
}
