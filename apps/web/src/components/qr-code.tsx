"use client";

import QRCode from "qrcode";
import { useEffect, useState } from "react";

/**
 * A QR code for `value` (the wallet address), drawn as inline SVG on a white tile: QR needs dark
 * modules on a light background whatever the theme, and every phone camera reads it.
 */
export function QrCode({ value, size = 96 }: { value: string; size?: number }) {
  const [svg, setSvg] = useState<string | null>(null);
  useEffect(() => {
    if (!value) return;
    let cancelled = false;
    QRCode.toString(value, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#000000", light: "#ffffff" } })
      .then((s) => !cancelled && setSvg(s))
      .catch(() => !cancelled && setSvg(null));
    return () => {
      cancelled = true;
    };
  }, [value]);
  return (
    <div
      className="shrink-0 overflow-hidden rounded-[12px] bg-on-media [&>svg]:h-full [&>svg]:w-full"
      style={{ width: size, height: size }}
      role="img"
      aria-label="wallet address QR code"
      // The SVG is generated locally by the qrcode library from the address string.
      dangerouslySetInnerHTML={svg ? { __html: svg } : undefined}
    />
  );
}
