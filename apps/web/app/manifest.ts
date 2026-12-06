import type { MetadataRoute } from "next";

/** PWA manifest. `standalone` plus the bg colour keep the home-screen launch free of browser chrome and white flashes. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "flick",
    short_name: "flick",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#0A0A0B",
    theme_color: "#0A0A0B",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
