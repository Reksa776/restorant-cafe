import { NextRequest } from "next/server";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { requireAdmin } from "@/lib/auth-helpers";
import { requirePlanFeature } from "@/services/billing/plan-guard.service";
import {
  updateSupplier,
  setSupplierActive,
  getSupplier,
  toSupplierDto,
} from "@/services/supplier/supplier.service";

type Params = { params: Promise<{ id: string }> };

type SupplierPatch = {
  name?: string;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  notes?: string | null;
  ingredientIds?: string[];
};

/**
 * PATCH /api/admin/suppliers/[id] — ADMIN only (D3).
 * Updates supplier fields and/or toggles isActive (soft disable).
 */
export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const ctx = await requireAdmin();
    await requirePlanFeature(ctx.restaurantId, "purchasing");
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;

    if (!body || typeof body !== "object") {
      return errorResponse("Invalid request body", "VALIDATION_ERROR", 400);
    }

    const update: SupplierPatch = {};
    if (body.name !== undefined) update.name = typeof body.name === "string" ? body.name : undefined;
    if (body.phone !== undefined) update.phone = typeof body.phone === "string" ? body.phone : null;
    if (body.email !== undefined) update.email = typeof body.email === "string" ? body.email : null;
    if (body.address !== undefined) update.address = typeof body.address === "string" ? body.address : null;
    if (body.notes !== undefined) update.notes = typeof body.notes === "string" ? body.notes : null;

    // Tautan bahan baku: array kosong = lepaskan semua tautan.
    const hasIngredientUpdate = Array.isArray(body.ingredientIds);
    if (hasIngredientUpdate) {
      update.ingredientIds = (body.ingredientIds as unknown[]).filter(
        (v): v is string => typeof v === "string"
      );
    }

    const hasFields = Object.values(update).some((v) => v !== undefined);

    if (!hasFields && typeof body.isActive !== "boolean") {
      return errorResponse("Tidak ada perubahan yang dikirim", "VALIDATION_ERROR", 400);
    }

    if (hasFields) {
      await updateSupplier(ctx.restaurantId, id, update);
    }
    if (typeof body.isActive === "boolean") {
      await setSupplierActive(ctx.restaurantId, id, body.isActive);
    }

    const supplier = await getSupplier(ctx.restaurantId, id);
    return successResponse({ ...toSupplierDto(supplier) }, "Supplier diperbarui");
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error updating supplier:", error);
    return errorResponse("Failed to update supplier", "INTERNAL_ERROR", 500);
  }
}


