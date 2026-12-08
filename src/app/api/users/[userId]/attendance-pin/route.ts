import { NextRequest } from "next/server";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { requireAdmin } from "@/lib/auth-helpers";
import { attendanceService } from "@/services/attendance/attendance.service";

type Params = { params: Promise<{ userId: string }> };

/**
 * GET /api/users/[userId]/attendance-pin
 * ADMIN only. Which branches already have a PIN for this employee. Hashes are
 * never returned.
 */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const ctx = await requireAdmin();
    const { userId } = await params;
    const items = await attendanceService.listPins(ctx.restaurantId, userId);
    return successResponse({ items });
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
    console.error("Error listing attendance PINs:", error);
    return errorResponse("Gagal memuat PIN absensi", "INTERNAL_ERROR", 500);
  }
}

/**
 * PUT /api/users/[userId]/attendance-pin
 * Body: { branchId: string, pin: string }
 * Creates or replaces ONE branch PIN. The plaintext PIN is hashed server-side.
 */
export async function PUT(request: NextRequest, { params }: Params) {
  try {
    const ctx = await requireAdmin();
    const { userId } = await params;
    const body = (await request.json().catch(() => ({}))) as {
      branchId?: unknown;
      pin?: unknown;
    };

    if (typeof body.branchId !== "string" || !body.branchId.trim()) {
      return errorResponse("Cabang wajib dipilih", "VALIDATION_ERROR", 400);
    }

    const pin = await attendanceService.setPin({
      restaurantId: ctx.restaurantId,
      actorId: ctx.userId,
      userId,
      branchId: body.branchId.trim(),
      pin: body.pin,
    });

    return successResponse(pin, "PIN absensi disimpan");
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
    console.error("Error saving attendance PIN:", error);
    return errorResponse("Gagal menyimpan PIN absensi", "INTERNAL_ERROR", 500);
  }
}

/**
 * DELETE /api/users/[userId]/attendance-pin?branchId=...
 * ADMIN only. Removes the PIN of this employee at one branch.
 */
export async function DELETE(request: NextRequest, { params }: Params) {
  try {
    const ctx = await requireAdmin();
    const { userId } = await params;
    const branchId = request.nextUrl.searchParams.get("branchId")?.trim();
    if (!branchId) {
      return errorResponse("Cabang wajib dipilih", "VALIDATION_ERROR", 400);
    }

    const result = await attendanceService.removePin({
      restaurantId: ctx.restaurantId,
      actorId: ctx.userId,
      userId,
      branchId,
    });

    return successResponse(result, "PIN absensi dihapus");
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
    console.error("Error removing attendance PIN:", error);
    return errorResponse("Gagal menghapus PIN absensi", "INTERNAL_ERROR", 500);
  }
}
