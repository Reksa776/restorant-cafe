import { NextRequest } from "next/server";
import { z } from "zod";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError, ValidationError } from "@/lib/errors";
import { requireAdmin } from "@/lib/auth-helpers";
import { importMenuCsv } from "@/services/menu/menu-import.service";

// ============================================================
// POST /api/admin/menu/import — bulk menu import from CSV
//
// `restaurantId` comes exclusively from the ADMIN session; the body can only
// carry the CSV text and the explicit import mode. The service re-parses and
// re-validates the same CSV the client previewed, then writes atomically inside
// one transaction scoped to that restaurant.
// ============================================================

const ImportMenuSchema = z.object({
  csv: z
    .string()
    .min(1, "File CSV kosong")
    .max(2_000_000, "File CSV terlalu besar (maksimal 2 MB)"),
  mode: z.enum(["ALL_OR_NOTHING", "VALID_ONLY"]).default("ALL_OR_NOTHING"),
});

export async function POST(request: NextRequest) {
  try {
    const { restaurantId } = await requireAdmin();

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      throw new ValidationError("Body tidak valid");
    }

    const parsed = ImportMenuSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.message);
    }

    const result = await importMenuCsv(restaurantId, parsed.data);

    const message =
      result.imported > 0
        ? `${result.imported} menu berhasil diimpor${
            result.categoriesCreated > 0
              ? `, ${result.categoriesCreated} kategori baru dibuat`
              : ""
          }.`
        : "Tidak ada menu yang diimpor.";

    return successResponse(result, message);
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error importing menu CSV:", error);
    return errorResponse("Gagal mengimpor menu", "INTERNAL_ERROR", 500);
  }
}
