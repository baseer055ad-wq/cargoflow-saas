import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  outputFileTracingIncludes: {
    "/workspace": ["./src/workspace-app/**/*"],
    "/workspace/assets/[...path]": ["./src/workspace-app/**/*"],
  },
  async redirects() {
    return [
      // The old static workspace lived at /app. Send bookmarks to the gated app.
      // /app/sw.js is intentionally not redirected: it is the kill-switch that
      // removes the old cache-first service worker.
      { source: "/app", destination: "/workspace", permanent: false },
      { source: "/app/index.html", destination: "/workspace", permanent: false },
    ];
  },
  async headers() {
    return [
      {
        source: "/app/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/app/" },
        ],
      },
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
// cache-bust: 20261129-5
