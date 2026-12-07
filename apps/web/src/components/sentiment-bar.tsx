import { sentimentLabel } from "@/lib/format";

/**
 * The only social proof on the card. The green share is a `scaleX` over a red track so a
 * changing split animates with transform, never width. Before the first flick the track is a
 * neutral line rather than an invented split. In Blind Mode, hides the split until after swipe
 * to prevent information cascades (Bikhchandani et al. 1992).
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
  const share = effectivePct === null ? 0 : Math.min(100, Math.max(0, effectivePct)) / 100;
  return (
    <div>
      <div className={`relative h-0.5 overflow-hidden rounded-full ${effectivePct === null ? "bg-border" : "bg-short"}`}>
        <div className="absolute inset-0 origin-left bg-long" style={{ transform: `scaleX(${share})` }} />
      </div>
      <p className="mt-1 text-body text-muted">
        {blind ? "blind mode · crowd hidden until you flick" : sentimentLabel(pct, kind)}
      </p>
    </div>
  );
}
