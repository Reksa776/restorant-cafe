/**
 * PM2 process definition for the production Next.js server.
 *
 * Versioned on purpose: the deploy pipeline must never address the process by
 * a numeric id (`pm2 stop 2` / `pm2 start 2`). PM2 ids are assigned by start
 * order and change on a fresh host or after `pm2 delete`; a stale id either
 * stops nothing (leaving the OLD server running while `.next` is replaced) or
 * starts nothing at all — which is how a restart can end up with a missing /
 * half-written `.next` and Next's "Could not find a production build" error.
 *
 * Start/restart it with the NAME-based commands:
 *   pm2 startOrReload ecosystem.config.cjs --update-env
 *   pm2 save
 *
 * The app itself runs `npm run start`, whose `prestart` hook verifies
 * `.next` (BUILD_ID + required manifests) before `next start` is allowed to
 * run. If the build artifact is missing or incomplete, the process aborts with
 * an actionable message instead of a Next.js startup error, and PM2 retries
 * only a bounded number of times (see max_restarts).
 */
const path = require("path");

// Allows a deploy script to point PM2 at the checked-out app directory while
// keeping this file in the repository root (default = directory of this file).
const APP_DIR = process.env.APP_DIR
  ? path.resolve(process.env.APP_DIR)
  : __dirname;

module.exports = {
  apps: [
    {
      name: "restorant-cafe",
      cwd: APP_DIR,
      // npm (not the `next` binary directly) so npm's `prestart` build
      // verification gate always runs before the server starts.
      script: "npm",
      args: "run start",
      interpreter: "none",
      exec_mode: "fork",
      instances: 1,
      autorestart: true,
      // A broken/missing build must not restart forever and flood the logs.
      max_restarts: 5,
      min_uptime: "30s",
      restart_delay: 3000,
      kill_timeout: 15000,
      env: {
        NODE_ENV: "production",
        NEXT_TELEMETRY_DISABLED: "1",
        // Must match the reverse-proxy upstream: http://127.0.0.1:3000
        // `npm run start` also passes `-H 127.0.0.1 -p 3000` explicitly.
        PORT: "3000",
        // Only the reverse proxy on the same host should reach the app directly.
        HOSTNAME: "127.0.0.1",
      },
      out_file: path.join(APP_DIR, "logs/pm2-out.log"),
      error_file: path.join(APP_DIR, "logs/pm2-error.log"),
      merge_logs: true,
      time: true,
    },
  ],
};
