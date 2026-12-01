import { NextResponse } from "next/server";
import { AppError, ValidationError } from "@/lib/errors";

// ============================================================
// Shared response helpers for /api/super-admin/**.
//
// Every route runs `requireSuperAdmin()` first (401/403), validates the body
// with zod (400) and returns a FRIENDLY Indonesian message — never a raw
// Prisma error or stack trace.
// ============================================================

export function errorResponse(error: unknown, context: string) {
  if (error instanceof AppError) {
    return NextResponse.json(
      { success: false, message: error.message, error: error.code },
      { status: error.statusCode }
    );
  }
  console.error(context, error);
  return NextResponse.json(
    {
      success: false,
      message: "Terjadi gangguan sementara, silakan coba beberapa saat lagi.",
      error: "INTERNAL_ERROR",
    },
    { status: 500 }
  );
}

export function validationResponse(message: string) {
  return NextResponse.json(
    { success: false, message, error: "VALIDATION_ERROR" },
    { status: 400 }
  );
}

/** Accept an HTML date input (`YYYY-MM-DD`) or a full ISO timestamp. */
export function parseOptionalDate(
  value: string | null | undefined,
  label: string
): Date | null {
  if (!value) return null;
  const raw = value.trim();
  if (!raw) return null;
  // A date-only value means the whole day, so store the end of that day.
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T23:59:59` : raw;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    throw new ValidationError(`${label} tidak valid.`);
  }
  return date;
}

/** Accept `YYYY-MM-DD` (start of day) for promo validity windows. */
export function parseStartDate(
  value: string | null | undefined,
  label: string
): Date | null {
  if (!value) return null;
  const raw = value.trim();
  if (!raw) return null;
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00` : raw;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    throw new ValidationError(`${label} tidak valid.`);
  }
  return date;
}
