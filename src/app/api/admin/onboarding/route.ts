import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { requireAdmin } from "@/lib/auth-helpers";
import {
  dismissActivationChecklist,
  getActivationChecklist,
} from "@/services/onboarding/onboarding.service";

// ============================================================
// ADMIN ACTIVATION CHECKLIST
//
// GET  → checklist progress computed from real tenant data.
// POST → dismiss the checklist for the CURRENT tenant (persisted in DB).
//
// `restaurantId` always comes from the ADMIN session, so one tenant can never
// dismiss or read another tenant's onboarding state.
// ============================================================

export async function GET() {
  try {
    const { restaurantId } = await requireAdmin();
    const checklist = await getActivationChecklist(restaurantId);
    return successResponse(checklist);
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error fetching activation checklist:", error);
    return errorResponse(
      "Gagal memuat checklist aktivasi",
      "INTERNAL_ERROR",
      500
    );
  }
}

export async function POST() {
  try {
    const { restaurantId } = await requireAdmin();
    await dismissActivationChecklist(restaurantId);
    return successResponse({ dismissed: true }, "Checklist aktivasi disembunyikan");
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error dismissing activation checklist:", error);
    return errorResponse(
      "Gagal menyembunyikan checklist aktivasi",
      "INTERNAL_ERROR",
      500
    );
  }
}
