import type { NextConfig } from "next";

/** Security headers on every page: no framing (clickjacking), no type sniffing, no camera/microphone/location. */
const SECURITY_HEADERS = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

/**
 * Hosted: the pages and the API share one address. Requests to /api/... are
 * forwarded to the backend (BACKEND_URL), so the sign-in cookie belongs to
 * this site and browsers keep it. Locally (no BACKEND_URL) nothing changes.
 */
const BACKEND_URL = process.env.BACKEND_URL?.replace(/\/$/, "");

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The development badge ("N", only under pnpm dev) sat on the Sign out button.
  devIndicators: { position: "bottom-right" },
  async rewrites() {
    return BACKEND_URL ? [{ source: "/api/:path*", destination: `${BACKEND_URL}/api/:path*` }] : [];
  },
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
  // cacheComponents / partialPrefetching are left off for the MVP: almost every
  // page shows per-school, per-user data, and cached output must never be
  // shared between schools. Revisit once tenant isolation is proven.
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
