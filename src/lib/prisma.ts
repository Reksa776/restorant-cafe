import { PrismaClient } from "@prisma/client";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { parseDatabaseUrl } from "@/lib/database-url";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

/**
 * Pool size for the MariaDB driver. Default 10 (was 5): the WhatsApp session
 * restore at boot, concurrent route handlers and a dev reload used to compete
 * for 5 connections and surfaced as `pool timeout (limit=5)`. Override with
 * DATABASE_CONNECTION_LIMIT (1–50) without touching code.
 */
function databaseConnectionLimit(): number {
  const parsed = Number.parseInt(
    (process.env.DATABASE_CONNECTION_LIMIT || "").trim(),
    10
  );
  if (!Number.isFinite(parsed)) return 10;
  return Math.min(50, Math.max(1, parsed));
}

/**
 * Build a Prisma client for `databaseUrl` (defaults to `DATABASE_URL`).
 *
 * Exported so the STEP 2C.4 (F-2) regression suite can drive the real wiring
 * with a differently-encoded credential instead of re-implementing it.
 */
export function createPrismaClient(databaseUrl = process.env.DATABASE_URL) {
  if (!databaseUrl) {
    throw new Error("DATABASE_URL environment variable is not set");
  }

  // F-2: `new URL(...).username/.password` return the *encoded* userinfo and the
  // MariaDB adapter passes an object config to the driver verbatim, so the
  // credentials must be decoded exactly once here (see `@/lib/database-url`).
  const { host, port, user, password, database } = parseDatabaseUrl(databaseUrl);
  const adapter = new PrismaMariaDb({
    host,
    port,
    user,
    password,
    database,
    connectionLimit: databaseConnectionLimit(),
  });

  return new PrismaClient({
    adapter,
    log:
      process.env.NODE_ENV === "development"
        ? ["query", "error", "warn"]
        : ["error"],
  });
}

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

// Cache the singleton in EVERY runtime, not only development. Webpack emits
// `src/lib/prisma.ts` in both the server chunks and the separate
// `instrumentation.js` bundle; without a global cache each bundle opens its
// own pool and the DB limit is consumed twice. A dev HMR reload likewise
// reuses the same client instead of leaking one pool per reload.
globalForPrisma.prisma = prisma;
