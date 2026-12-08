import { NextRequest } from "next/server";
import { successResponse, createdResponse, errorResponse } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { requireRoles, branchHintFrom } from "@/lib/auth-helpers";
import { attendanceService } from "@/services/attendance/attendance.service";

/**
 * GET /api/attendance
 *
 * Absensi MILIK SENDIRI — today's record plus the latest history. Every
 * employee reads only their own rows (filtered by the session userId), so this
 * endpoint can never expose another employee's attendance.
 */
export async function GET(request: NextRequest) {
  try {
    const ctx = await requireRoles(
      ["ADMIN", "CASHIER", "KITCHEN"],
      branchHintFrom(request)
    );

    const [today, items] = await Promise.all([
      attendanceService.getToday(ctx),
      attendanceService.listMine(ctx),
    ]);

    return successResponse({ today, items });
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error loading attendance:", error);
    return errorResponse("Gagal memuat data absensi", "INTERNAL_ERROR", 500);
  }
}

/**
 * POST /api/attendance — Absen Masuk (PIN).
 *
 * Body: { pin: string, notes?: string }
 * Guarded by the `attendancePin` entitlement. The timestamp comes from the
 * server and the branch is resolved server-side, so neither can be forged.
 */
export async function POST(request: NextRequest) {
  try {
    const ctx = await requireRoles(
      ["ADMIN", "CASHIER", "KITCHEN"],
      branchHintFrom(request)
    );
    const body = (await request.json().catch(() => ({}))) as {
      pin?: unknown;
      notes?: string | null;
    };

    const record = await attendanceService.clockInWithPin(ctx, {
      pin: body?.pin,
      notes: body?.notes ?? null,
    });
    return createdResponse(record, "Absen masuk tercatat");
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(
        error.message,
        error.code,
        error.statusCode,
        undefined,
        error.details
      );
    }
    console.error("Error clocking in:", error);
    return errorResponse("Gagal mencatat absen masuk", "INTERNAL_ERROR", 500);
  }
}
