import { NextRequest } from "next/server";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError, ValidationError } from "@/lib/errors";
import { requireRoles } from "@/lib/auth-helpers";
import { requirePlanFeature } from "@/services/billing/plan-guard.service";
import { ingredientService } from "@/services/ingredient/ingredient.service";
import { UpdateIngredientSchema } from "@/services/ingredient/ingredient.types";

type Params = { params: Promise<{ id: string }> };

/**
 * GET /api/admin/ingredients/[id] — get ingredient detail (ADMIN + CASHIER).
 */
export async function GET(_request: NextRequest, { params }: Params) {
  try {
    const ctx = await requireRoles(["ADMIN", "CASHIER"]);
    await requirePlanFeature(ctx.restaurantId, "stockManagement");
    const { id } = await params;
    const ingredient = await ingredientService.getIngredient(id, ctx.restaurantId);
    return successResponse(ingredient);
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode, undefined, error.details);
    }
    console.error("Error getting ingredient:", error);
    return errorResponse("Failed to get ingredient", "INTERNAL_ERROR", 500);
  }
}

/**
 * PATCH /api/admin/ingredients/[id] — edit ingredient master (ADMIN only).
 *
 * Body: { name?, baseUnit?, purchasePrice?, primarySupplierId?, isActive? }
 * Tenant-scoped: the ingredient must belong to the caller's restaurant, and the
 * chosen main supplier must too. Stock quantity is NOT changed here — use
 * PUT /api/admin/ingredients/stock/[id] so the movement history stays correct.
 */
export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const ctx = await requireRoles(["ADMIN"]);
    await requirePlanFeature(ctx.restaurantId, "stockManagement");
    const { id } = await params;
    const body = await request.json();
    const parsed = UpdateIngredientSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues[0]?.message ?? "Data bahan baku tidak valid"
      );
    }
    const ingredient = await ingredientService.updateIngredient(
      id,
      parsed.data,
      ctx.restaurantId
    );
    return successResponse(ingredient, "Data bahan baku berhasil diperbarui");
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode, undefined, error.details);
    }
    console.error("Error updating ingredient:", error);
    return errorResponse("Gagal memperbarui bahan baku", "INTERNAL_ERROR", 500);
  }
}

/**
 * PUT /api/admin/ingredients/[id] — alias lama dari PATCH (ADMIN only).
 * Dipertahankan agar pemanggil lama tetap berjalan.
 */
export async function PUT(request: NextRequest, params: Params) {
  return PATCH(request, params);
}

/**
 * DELETE /api/admin/ingredients/[id] — hapus / arsipkan bahan baku (ADMIN only).
 *
 * Safety guard:
 * - masih dipakai di resep menu / komposisi addon / pilihan → ditolak (409)
 *   dengan pesan yang menyebut nama menunya;
 * - punya riwayat pembelian atau pergerakan stok → diarsipkan (isActive=false);
 * - bahan baru tanpa riwayat → dihapus permanen beserta tautan pemasoknya.
 */
export async function DELETE(_request: NextRequest, { params }: Params) {
  try {
    const ctx = await requireRoles(["ADMIN"]);
    await requirePlanFeature(ctx.restaurantId, "stockManagement");
    const { id } = await params;
    const result = await ingredientService.deleteIngredient(id, ctx.restaurantId);
    return successResponse(result, result.message);
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode, undefined, error.details);
    }
    console.error("Error deleting ingredient:", error);
    return errorResponse("Gagal menghapus bahan baku", "INTERNAL_ERROR", 500);
  }
}
