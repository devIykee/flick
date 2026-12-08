import { ImageResponse } from "next/og";

export const runtime = "edge";

/**
 * Dynamic 1200×630 Call Receipt card rendered for X, iMessage, Telegram, and Discord previews
 * when someone shares a Flick market or open call (`/?card=...&title=...&side=...`).
 */
export async function GET(req: Request): Promise<Response> {
  const q = new URL(req.url).searchParams;
  const title = (q.get("title") ?? "swipe to trade on solana").slice(0, 90);
  const kind = q.get("kind") === "perp" ? "perp" : "prediction";
  const rawSide = q.get("side") ?? "";
  const side = rawSide === "long" || rawSide === "short" || rawSide === "yes" || rawSide === "no" ? rawSide : "";
  const price = (q.get("price") ?? "").slice(0, 24);
  const probNum = Number(q.get("prob"));
  const scaledProb = probNum > 0 && probNum < 1 ? probNum * 100 : probNum;
  const prob = q.get("prob") !== null && Number.isFinite(scaledProb) ? String(Math.round(Math.min(100, Math.max(0, scaledProb)))) : null;
  const levNum = Number(q.get("lev"));
  const lev = q.get("lev") !== null && Number.isFinite(levNum) && levNum >= 1 && levNum <= 10 ? String(Math.round(levNum)) : null;
  const entry = (q.get("entry") ?? "").slice(0, 24);
  const pnl = (q.get("pnl") ?? "").slice(0, 24);
  const ref = (q.get("ref") ?? "").slice(0, 44);
  const shortRef = ref.length >= 8 ? `${ref.slice(0, 4)}…${ref.slice(-4)}` : ref;

  const isUp = side === "long" || side === "yes";
  const isDown = side === "short" || side === "no";
  const sideColor = isUp ? "#4ADE80" : isDown ? "#F87171" : "#A2BFFE";
  const headline = kind === "perp" ? price || title : prob ? `${prob}% yes` : title;
  const sideBadge = side ? (lev ? `${lev}x ${side}` : side).toUpperCase() : kind.toUpperCase();

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "56px 64px",
          background: "linear-gradient(145deg, #090A0F 0%, #11131C 58%, #0E1525 100%)",
          color: "#F5F7FA",
          fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, sans-serif",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
            <div style={{ fontSize: 38, fontWeight: 700, letterSpacing: "-0.03em" }}>flick</div>
            <div
              style={{
                fontSize: 20,
                fontWeight: 600,
                color: sideColor,
                background: `${sideColor}22`,
                border: `1px solid ${sideColor}55`,
                borderRadius: 999,
                padding: "8px 18px",
                textTransform: "uppercase",
              }}
            >
              {sideBadge}
            </div>
          </div>
          {shortRef ? (
            <div style={{ fontSize: 22, color: "#9CA3AF" }}>{`called by ${shortRef}`}</div>
          ) : (
            <div style={{ fontSize: 22, color: "#9CA3AF" }}>solana devnet</div>
          )}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
          <div style={{ fontSize: 44, fontWeight: 700, lineHeight: 1.15, letterSpacing: "-0.02em" }}>{title}</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: "28px" }}>
            <div style={{ fontSize: 82, fontWeight: 800, letterSpacing: "-0.03em", color: sideColor }}>{headline}</div>
            {pnl ? (
              <div
                style={{
                  fontSize: 40,
                  fontWeight: 700,
                  color: pnl.startsWith("+") ? "#4ADE80" : pnl.startsWith("-") || pnl.startsWith("−") ? "#F87171" : "#E5E7EB",
                }}
              >
                {pnl}
              </div>
            ) : null}
          </div>
          {entry ? <div style={{ fontSize: 26, color: "#A1A1AA" }}>{`entry ${entry}`}</div> : null}
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            borderTop: "1px solid rgba(255,255,255,0.12)",
            paddingTop: "24px",
            fontSize: 22,
            color: "#A1A1AA",
          }}
        >
          <div>one card · one call · one flick</div>
          <div style={{ color: "#A2BFFE", fontWeight: 600 }}>swipe to mirror or fade →</div>
        </div>
      </div>
    ),
    {
      width: 1200,
      height: 630,
      headers: { "Cache-Control": "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800" },
    }
  );
}
