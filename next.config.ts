import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // Server-side document parsers are loaded as Node packages, not bundled.
  serverExternalPackages: ["mammoth", "unpdf", "xlsx"],
  // Tailwind runs through postcss.config.mjs for both `next dev` (Turbopack) and `next build`
  // (webpack — see package.json: Turbopack's chunk loader does not work on Cloudflare Workers).
};

export default nextConfig;
