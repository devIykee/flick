import type { NextConfig } from "next";

const config: NextConfig = {
  reactStrictMode: true,
  // The SDK ships ESM from a workspace package; transpiling keeps one module graph for web3.js.
  transpilePackages: ["@flick/sdk"],
  images: {
    // Team badges (TheSportsDB) and highlight thumbnails (YouTube) on sports cards.
    remotePatterns: [
      { protocol: "https", hostname: "r2.thesportsdb.com" },
      { protocol: "https", hostname: "i.ytimg.com" },
    ],
  },
};

export default config;
