import type { NextConfig } from "next";

const config: NextConfig = {
  reactStrictMode: true,
  // The SDK ships ESM from a workspace package; transpiling keeps one module graph for web3.js.
  transpilePackages: ["@flick/sdk"],
};

export default config;
