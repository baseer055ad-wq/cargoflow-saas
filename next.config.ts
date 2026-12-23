import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // @napi-rs/canvas ships a native .node addon that Turbopack cannot bundle;
  // keep it external so it loads from the traced node_modules at runtime.
  serverExternalPackages: ["@napi-rs/canvas", "sharp", "tesseract.js", "pdf-parse"],
  outputFileTracingIncludes: {
    "/workspace": ["./src/workspace-app/**/*"],
    "/workspace/assets/[...path]": ["./src/workspace-app/**/*"],
    // Document Agent: pdfjs worker + tesseract.js worker scripts/core are loaded
    // from disk at runtime by absolute path, so they must be traced into the
    // serverless function bundle (Netlify).
    //
    // Fix 1 (PDF: "DOMMatrix is not defined"): pdfjs-dist polyfills DOMMatrix/
    // ImageData/Path2D from @napi-rs/canvas via a dynamic
    // `createRequire(...)("@napi-rs/canvas")` that Next's static tracer cannot
    // see, so the module was missing from the deployed bundle. Trace it (and
    // its native platform binaries under @napi-rs/canvas-*) explicitly.
    //
    // Fix 2 (OCR: "Cannot find module '..'"): tesseract.js's Node worker script
    // does `require('..')` (the parent worker-script/index.js) and further
    // requires src/createWorker.js, worker-script/utils and runtime deps
    // (regenerator-runtime, is-url, wasm-feature-detect). The previous pattern
    // traced only worker-script/node/**, leaving those out of the bundle.
    // Trace tesseract.js src/** in full (1.6 MB) plus its runtime deps.
    "/api/ai/upload": [
      "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
      "./node_modules/@napi-rs/canvas/**/*",
      "./node_modules/@napi-rs/canvas-*/**/*",
      "./node_modules/tesseract.js/src/**/*",
      "./node_modules/tesseract.js-core/**/*",
      "./node_modules/regenerator-runtime/**/*",
      "./node_modules/is-url/**/*",
      "./node_modules/wasm-feature-detect/**/*",
      "./src/lib/ai/tessdata/eng.traineddata",
      "./node_modules/@img/sharp-*/**/*",
      "./node_modules/bmp-js/**/*",
      "./node_modules/zlibjs/**/*",
    ],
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
