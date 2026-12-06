import type { MetadataRoute } from "next";

/** PWA manifest configured per Section 3 iOS web polish spec. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "flick",
    short_name: "flick",
    description: "swipe to trade perps and predictions on solana",
    start_url: "/",
    display: "standalone",
    background_color: "#0A0A0B",
    theme_color: "#0A0A0B",
    orientation: "portrait",
  };
}
