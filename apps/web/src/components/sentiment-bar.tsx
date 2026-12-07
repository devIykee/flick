import { sentimentLabel } from "@/lib/format";

/**
 * The only social proof on the card. The green share is a `scaleX` over a red track so a
 * changing split animates with transform, never width. Before the first flick the track is a
 * neutral line rather than an invented split.
 */
export function SentimentBar({ pct, kind }: { pct: number | null; kind: "perp" | "prediction" }) {
  const share = pct === null ? 0 : Math.min(100, Math.max(0, pct)) / 100;
  return (
    <div>
      <div className={`relative h-0.5 overflow-hidden rounded-full ${pct === null ? "bg-border" : "bg-short"}`}>
        <div className="absolute inset-0 origin-left bg-long" style={{ transform: `scaleX(${share})` }} />
      </div>
      <p className="mt-1 text-body text-muted">{sentimentLabel(pct, kind)}</p>
    </div>
  );
}
