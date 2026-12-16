/** @type {import('next').NextConfig} */
const nextConfig = {
  // Lets a test build run beside the dev server: NEXT_DIST_DIR=.next-build next build
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
  // The E-commerce label reader (lib/ecom/ocr.js) loads these native / WASM packages at runtime.
  serverExternalPackages: ["puppeteer", "jimp", "tesseract.js", "@napi-rs/canvas", "pdfjs-dist", "@zxing/library", "whatsapp-web.js", "qrcode", "@whiskeysockets/baileys", "pino"],
  // Tesseract (the label OCR) starts a worker thread and loads its WASM core and the language file by NAME at run time,
  // so the build's file tracing cannot see them. A host that deploys only the traced files (Hostinger) then lacks them
  // and "Starting the OCR engine" never finishes. Listing them here makes the build ship them with the E-commerce routes.
  outputFileTracingIncludes: {
    "/api/ecom/**": ["./node_modules/tesseract.js/**/*", "./node_modules/tesseract.js-core/**/*", "./ocr-data/**/*"],
    "/instrumentation": ["./node_modules/tesseract.js/**/*", "./node_modules/tesseract.js-core/**/*", "./ocr-data/**/*"],
  },
  // Hides the dev-mode route indicator badge (bottom-left "N" circle).
  devIndicators: false,
  // The /api proxy buffers request bodies (default 10MB) and silently truncates bigger ones —
  // uploads (screenshots, invoices, mail attachments) must not be cut short.
  // The old Settings > Reports page now lives in the main menu as Business Reports.
  // Security headers on every response. The CSP is deliberately limited to what cannot break the app's own scripts and
  // styles (clickjacking, <base>/<object> injection, form hijacking); a full script-src policy needs its own test pass.
  // HSTS is ignored by browsers on plain http (local dev) and applies on the https production domain.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=()" },
          { key: "Strict-Transport-Security", value: "max-age=15552000" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'" },
        ],
      },
    ];
  },
  async redirects() {
    return [{ source: "/reports", destination: "/businessReports", permanent: false }];
  },
  // pptxgenjs (Business Reports > Export PPT, runs in the browser) lists node:fs / node:https in its ES build.
  // They are server-only and never called in the browser, but webpack cannot read the node: scheme, so the
  // production build (npm run build = next build --webpack, also the Docker / Hostinger build) failed on them.
  webpack(config, { isServer, webpack }) {
    if (!isServer) {
      config.plugins.push(new webpack.NormalModuleReplacementPlugin(/^node:/, (resource) => { resource.request = resource.request.replace(/^node:/, ""); }));
      config.resolve.fallback = { ...(config.resolve.fallback || {}), fs: false, https: false, http: false, os: false, path: false, express: false, "image-size": false };
    }
    return config;
  },
  // `next dev` uses Turbopack, which ignores the webpack hook above; an empty block keeps Next from complaining about it.
  turbopack: {},
  experimental: { proxyClientMaxBodySize: "50mb" },
};

export default nextConfig;
