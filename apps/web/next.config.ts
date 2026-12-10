import type { NextConfig } from "next";

// The browser only ever talks to this Next.js origin. /api/* is forwarded to
// the Express API, so the session cookie is first-party and same-site
// (no CORS, no third-party cookie issues when web and API are on different hosts).
// Note: rewrites are resolved at build time, so API_INTERNAL_URL must be set when building.
const apiUrl = process.env.API_INTERNAL_URL ?? "http://localhost:4000";

const nextConfig: NextConfig = {
  output: "standalone",
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${apiUrl}/api/:path*` }];
  },
};

export default nextConfig;
