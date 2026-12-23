import type { NextConfig } from "next";
import { builtinModules } from "node:module";

// Packages that must never be bundled into a server bundle (webpack build).
const SERVER_EXTERNAL_PACKAGES = [
  "@prisma/adapter-mariadb",
  "mariadb",
  "iconv-lite",
  "sharp",
  "detect-libc",
  "@whiskeysockets/baileys",
  "libsignal",
];

// ============================================================
// PHASE 5 — PRODUCTION HARDENING (H6 / H10)
//
// Baseline security headers applied to EVERY route (`/:path*`). Applied here
// (not only in the nginx config) so the guarantees also hold for direct
// `next start` / PM2 deployments behind another reverse proxy.
//
// Deliberate allowlist for Permissions-Policy:
//   camera=(self)      — barcode scanner + attendance QR scan
//   geolocation=(self) — delivery checkout address pin
//   microphone=()      — never used
//
// Ad-hoc `allowedDevOrigins: ["100.88.79.104"]` was removed: a hardcoded
// developer IP must never ship in the production config. If you need a dev
// origin, set `ALLOWED_DEV_ORIGINS` (comma separated) in your LOCAL .env.
// ============================================================

// Duitku POP loads its JS overlay + payment iframe from the sandbox and
// production hosts. Allow only those origins; `unsafe-eval` is limited to
// development (Next dev/Turbopack HMR) and is never sent in production.
const DUITKU_ORIGINS = [
  "https://sandbox.duitku.com",
  "https://passport.duitku.com",
  "https://api-sandbox.duitku.com",
  "https://api-prod.duitku.com",
].join(" ");

const isDev = process.env.NODE_ENV === "development";

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""} ${DUITKU_ORIGINS}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  `connect-src 'self' ws: wss: ${DUITKU_ORIGINS}`,
  `frame-src 'self' ${DUITKU_ORIGINS}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  `form-action 'self' ${DUITKU_ORIGINS}`,
].join("; ");

const SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: CONTENT_SECURITY_POLICY },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(self), microphone=(), geolocation=(self)",
  },
];

const allowedDevOrigins = (process.env.ALLOWED_DEV_ORIGINS ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

const nextConfig: NextConfig = {
  poweredByHeader: false,

  // Expose the checkout dialogs mode (pop_dialog | v2_modal | redirect) to the
  // browser bundle without duplicating it as a NEXT_PUBLIC variable.
  env: {
    NEXT_PUBLIC_DUITKU_CHECKOUT_MODE:
      process.env.DUITKU_CHECKOUT_MODE ||
      process.env.NEXT_PUBLIC_DUITKU_CHECKOUT_MODE ||
      "",
  },

  // `standalone` output is required by the Docker image (the runner stage
  // copies `.next/standalone` + `server.js`), but it forces the runtime
  // command to `node .next/standalone/server.js`: Next.js explicitly warns
  // that `next start` "does not work with output: standalone". PM2 deployments
  // on this same repo use `next start -p 3001`, so the output mode is enabled
  // only by the Docker build (`ENV BUILD_STANDALONE=1` in the Dockerfile).
  // Both deployment paths therefore stay 100% functional.
  ...(process.env.BUILD_STANDALONE === "1"
    ? { output: "standalone" as const }
    : {}),

  // ============================================================
  // BUILD MEMORY — VPS 1–2 GB RAM (anti-hang / anti-OOM)
  //
  // `next build` compiles ~160 pages + ~150 route handlers through Turbopack.
  // Each of these knobs removes a large, easily-avoidable RAM consumer while
  // keeping every feature and the emitted bundle behaviour identical:
  //
  //   productionBrowserSourceMaps: false — no giant client source-map pass.
  //   optimizePackageImports            — per-import rewrites instead of
  //     pulling the whole barrel of these large libraries into the graph.
  //   workerThreads: false / cpus: 1    — one build worker; no fan-out of
  //     N parallel compilers each holding its own heap on a 1–2 vCPU box.
  //
  // TypeScript errors are NOT ignored: `npm run build` fails when types are
  // broken, and the CI workflow also runs `npm run typecheck` + `npm run lint`
  // before it builds. The heap cap itself comes from NODE_OPTIONS in the
  // `build` script and in the Dockerfile builder stage — not from here.
  // ============================================================
  productionBrowserSourceMaps: false,

  // Native/Node-only database, image and WhatsApp drivers must stay external
  // in the server bundle. Without this, webpack tries to bundle the nested
  // `mariadb` / `iconv-lite` packages from `@prisma/adapter-mariadb` and
  // fails on Node built-ins (`fs`, `os`, `crypto`, `stream`,
  // `string_decoder`). Turbopack treats them as external by default; webpack
  // does not.
  serverExternalPackages: SERVER_EXTERNAL_PACKAGES,

  // Images are served EXACTLY as uploaded (tenant logos, menu photos and the
  // generated QR codes are already sized by their uploader / renderer). The
  // Next.js image optimizer would re-encode every request through `sharp` and
  // cache the result on the same small VPS that runs MySQL and the app — CPU
  // and disk spent to resize images that are displayed at upload size anyway.
  images: { unoptimized: true },

  experimental: {
    // Only packages that are actually installed (package.json) — `date-fns` is
    // NOT a dependency of this app, so it must not appear here.
    optimizePackageImports: ["lucide-react", "recharts", "@base-ui/react"],
    workerThreads: false,
    // Measured on this repo (Next 16 / Turbopack, 180 pages + ~150 route
    // handlers), same tree, cold `.next`:
    //   1 worker  → 29.8s compile, ~2.8 GB peak RSS
    //   2 workers → 29.5s compile, ~3.1 GB peak RSS
    // The second worker buys no measurable time here (the graph is dominated
    // by page-data/static generation, not parallel compiles) but costs ~350 MB,
    // so the RAM-safe single worker stays.
    cpus: 1,
  },

  ...(allowedDevOrigins.length > 0 ? { allowedDevOrigins } : {}),

  // The `serverExternalPackages` option is not applied to the separately
  // compiled `instrumentation.ts` bundle, and this project runs on Node 26
  // where webpack does not auto-externalize Node built-ins. Force both the
  // built-ins and the server-only packages to stay `require()`d at runtime.
  webpack(config, { isServer, nextRuntime, webpack }) {
    // Edge bundles (middleware, edge routes) already externalize their
    // supported built-ins as `node:*` via Next's own edge config. Do NOT add
    // our Node externals there: `commonjs buffer` emits `require("buffer")`
    // into middleware, which Edge cannot resolve ("Native module not found:
    // buffer"). Also keep the Node-only instrumentation module out of the Edge
    // compilation — the dynamic import is unreachable in Edge, but webpack
    // still tries to resolve its Prisma/MariaDB/Baileys dependencies.
    if (isServer && nextRuntime === "edge") {
      config.plugins.push(
        new webpack.IgnorePlugin({
          // IgnorePlugin tests the raw REQUEST string, not the resolved path.
          resourceRegExp: /^\.\/instrumentation-node(\.[cm]?[jt]s)?$/,
        })
      );
      return config;
    }

    if (isServer) {
      type ExternalCallback = (
        err?: Error | null,
        result?: string
      ) => void;
      const serverExternals = (
        { request }: { request?: string },
        callback: ExternalCallback
      ) => {
        if (!request) return callback();
        const bare = request.replace(/^node:/, "");
        const pkg = request
          .split("/")
          .slice(0, request.startsWith("@") ? 2 : 1)
          .join("/");
        if (
          builtinModules.includes(bare) ||
          SERVER_EXTERNAL_PACKAGES.includes(pkg)
        ) {
          return callback(null, `commonjs ${request}`);
        }
        callback();
      };
      const existing = Array.isArray(config.externals)
        ? config.externals
        : config.externals
          ? [config.externals]
          : [];
      config.externals = [serverExternals, ...existing];
    }
    return config;
  },

  async headers() {
    return [
      {
        source: "/:path*",
        headers: SECURITY_HEADERS,
      },
    ];
  },
};

export default nextConfig;
