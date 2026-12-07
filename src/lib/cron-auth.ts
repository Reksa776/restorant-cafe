import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-response";

// ============================================================
// Shared authentication for /api/internal/cron/**.
//
// The shared `x-cron-secret` header is compared against CRON_SECRET in
// constant time. A missing CRON_SECRET fails CLOSED (503) so a fresh install
// can never expose a maintenance endpoint by accident.
// ============================================================

export function cronSecretFromRequest(request: NextRequest): string {
  return (request.headers.get("x-cron-secret") || "").trim();
}

export function secretsMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Returns a ready-to-return error response when the call is not authorized,
 * or null when the request may proceed.
 */
export function guardCronRequest(request: NextRequest): NextResponse | null {
  const secret = (process.env.CRON_SECRET || "").trim();
  if (!secret) {
    return errorResponse(
      "CRON_SECRET belum dikonfigurasi — endpoint cron dinonaktifkan.",
      "SERVICE_UNAVAILABLE",
      503
    );
  }
  if (!secretsMatch(cronSecretFromRequest(request), secret)) {
    return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
  }
  return null;
}
