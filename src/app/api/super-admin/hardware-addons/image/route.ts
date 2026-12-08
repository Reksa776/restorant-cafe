import { NextRequest, NextResponse } from "next/server";
import { errorResponse } from "@/lib/super-admin-http";
import { requireSuperAdmin } from "@/lib/superadmin";
import { uploadHardwareAddonImage } from "@/services/upload/hardware-addon-image.service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST /api/super-admin/hardware-addons/image
 *
 * Multipart upload of the OPTIONAL catalog picture (field name: `file`).
 * The route authenticates with the SUPER_ADMIN guard and the service re-reads
 * the actor from the DB, so a non-SUPER_ADMIN role is always refused (403).
 *
 * The upload is a SEPARATE step from create/update: the returned `url` is
 * stored into `HardwareAddon.imageUrl` by the normal JSON endpoints, which
 * only accept this internal upload path (or null). Never part of subscription
 * billing, invoices or a Duitku/iPaymu payload.
 */
export async function POST(request: NextRequest) {
  try {
    const ctx = await requireSuperAdmin();

    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.startsWith("multipart/form-data")) {
      return NextResponse.json(
        {
          success: false,
          message: "Gunakan multipart/form-data untuk mengunggah gambar.",
          error: "INVALID_CONTENT_TYPE",
        },
        { status: 400 }
      );
    }

    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json(
        {
          success: false,
          message: "Pilih file gambar (JPEG, PNG, atau WebP) terlebih dahulu.",
          error: "VALIDATION_ERROR",
        },
        { status: 400 }
      );
    }

    const result = await uploadHardwareAddonImage(ctx.userId, file);

    return NextResponse.json({
      success: true,
      message: "Gambar add-on hardware berhasil diunggah.",
      data: result,
    });
  } catch (error) {
    return errorResponse(
      error,
      "POST /api/super-admin/hardware-addons/image failed:"
    );
  }
}
