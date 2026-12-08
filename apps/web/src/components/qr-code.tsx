"use client";

import QRCode from "qrcode";
import { useEffect, useState } from "react";

/**
 * A QR code for `value` (the wallet address), rendered as a PNG data URL on a white tile
 * (zero `dangerouslySetInnerHTML`): QR needs dark modules on a light background whatever the
 * theme, and every phone camera reads it.
 */
export function QrCode({ value, size = 96 }: { value: string; size?: number }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!value) return;
    let cancelled = false;
    QRCode.toDataURL(value, {
      width: size * 2,
      margin: 1,
      errorCorrectionLevel: "M",
      color: { dark: "#000000", light: "#ffffff" },
    })
      .then((url) => !cancelled && setSrc(url))
      .catch(() => !cancelled && setSrc(null));
    return () => {
      cancelled = true;
    };
  }, [value, size]);
  return (
    <div
      className="shrink-0 overflow-hidden rounded-[12px] bg-on-media"
      style={{ width: size, height: size }}
    >
      {src && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="wallet address QR code" width={size} height={size} className="size-full object-contain" />
      )}
    </div>
  );
}
