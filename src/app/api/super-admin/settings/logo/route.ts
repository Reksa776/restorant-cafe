import { NextRequest, NextResponse } from "next/server";
import { AppError } from "@/lib/errors";
import { platformLogoUrl } from "@/lib/platform-logo";
import { requireSuperAdmin } from "@/lib/superadmin";
import {
  removePlatformLogo,
  uploadPlatformLogo,
  type PlatformLogoState,
} from "@/services/upload/platform-logo.service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function serialize(state: PlatformLogoState) {
  return {
    logoUrl: platformLogoUrl(state.storedUrl, state.updatedAt),
    logoUpdatedAt: state.updatedAt,
  };
}

function errorResponse(error: unknown) {
  if (error instanceof AppError) {
    return NextResponse.json(
      { success: false, message: error.message, error: error.code },
      { status: error.statusCode }
    );
  }
  console.error("Platform logo route failed:", error);
  return NextResponse.json(
    {
      success: false,
      message: "Terjadi gangguan sementara, silakan coba beberapa saat lagi.",
      error: "INTERNAL_ERROR",
    },
    { status: 500 }
  );
}

/**
 * POST /api/super-admin/settings/logo
 *
 * Multipart upload of the platform logo. The route authenticates with the
 * existing SUPER_ADMIN guard, then delegates persistence + validation to the
 * service (storage adapter, magic-byte MIME, 2 MB cap, audit trail).
 */
export async function POST(request: NextRequest) {
  try {
    const admin = await requireSuperAdmin();
    const form = await request.formData().catch(() => null);
    const file = form?.get("logo");

    if (!(file instanceof File)) {
      return NextResponse.json(
        {
          success: false,
          message: "Pilih file logo (PNG atau WebP) terlebih dahulu.",
          error: "VALIDATION_ERROR",
        },
        { status: 400 }
      );
    }

    const state = await uploadPlatformLogo(
      { userId: admin.userId, role: admin.role },
      file
    );

    return NextResponse.json({
      success: true,
      message: "Logo aplikasi berhasil diperbarui",
      data: {
        ...serialize(state),
        mime: state.mime,
        size: state.size,
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}

/** DELETE /api/super-admin/settings/logo — kembali ke brand bawaan. */
export async function DELETE() {
  try {
    const admin = await requireSuperAdmin();
    const state = await removePlatformLogo({
      userId: admin.userId,
      role: admin.role,
    });

    return NextResponse.json({
      success: true,
      message: "Logo aplikasi dihapus. Brand bawaan dipakai kembali.",
      data: serialize(state),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
