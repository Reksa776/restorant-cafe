import { NextResponse } from "next/server";
import { checkDatabaseHealth } from "@/services/health/health.service";

// ============================================================
// GET /api/health
//
// For the reverse proxy, PM2, the deploy workflow and uptime monitors.
//   200 { status: "ok",      database: "up" }
//   503 { status: "degraded", database: "down" }
//
// Deliberately unauthenticated (it must be callable by infra) and deliberately
// free of build IDs, environment names, connection strings, error messages or
// any other secret/internals.
// ============================================================

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const database = await checkDatabaseHealth();

  return NextResponse.json(
    {
      status: database.ok ? "ok" : "degraded",
      checks: {
        database: database.ok ? "up" : "down",
      },
      latencyMs: database.latencyMs,
      timestamp: new Date().toISOString(),
    },
    {
      status: database.ok ? 200 : 503,
      headers: { "Cache-Control": "no-store, max-age=0" },
    }
  );
}
