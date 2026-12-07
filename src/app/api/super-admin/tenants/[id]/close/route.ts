import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { successResponse } from "@/lib/api-response";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { requireSuperAdmin } from "@/lib/superadmin";
import { errorResponse } from "@/lib/super-admin-http";
import { closeTenant } from "@/services/privacy/tenant-data.service";

// POST /api/super-admin/tenants/[id]/close
// Body: { confirmSlug: "<exact tenant slug>", reason?: string }
//
// Destructive but non-destructive to financial history: sessions/credentials
// are revoked, customer PII is anonymized, order rows and accounting remain.
// Requiring the exact slug avoids an accidental id-only close.
const CloseSchema = z.object({
  confirmSlug: z.string().trim().min(1),
  reason: z.string().trim().max(500).optional(),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const platform = await requireSuperAdmin();
    const { id } = await params;

    const body = await request.json().catch(() => null);
    const parsed = CloseSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError("Body tidak valid: confirmSlug wajib diisi.");
    }

    const restaurant = await prisma.restaurant.findUnique({
      where: { id },
      select: { id: true, slug: true },
    });
    if (!restaurant) throw new NotFoundError("Restoran tidak ditemukan");
    if (parsed.data.confirmSlug !== restaurant.slug) {
      throw new ValidationError(
        "Konfirmasi slug tidak cocok. Ketik slug tenant persis untuk melanjutkan."
      );
    }

    const result = await closeTenant({
      restaurantId: id,
      actorUserId: platform.userId,
      reason: parsed.data.reason,
    });

    return successResponse(
      result,
      "Tenant ditutup. Kredensial dicabut dan PII pelanggan dianonimkan; data transaksi tetap utuh."
    );
  } catch (error) {
    return errorResponse(error, "POST /api/super-admin/tenants/[id]/close failed");
  }
}
