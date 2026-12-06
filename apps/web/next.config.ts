import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@flick/sdk", "@pm-amm/sdk"],
  webpack: (config) => {
    config.resolve.fallback = {
      ...config.resolve.fallback,
      fs: false,
      os: false,
      path: false,
    };
    return config;
  },
};

export default nextConfig;
