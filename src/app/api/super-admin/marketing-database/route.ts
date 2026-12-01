import { NextRequest, NextResponse } from "next/server";
import { AppError } from "@/lib/errors";
import {
  getMarketingDatabase,
  MARKETING_SEGMENTS,
  MARKETING_TAG_OPTIONS,
} from "@/lib/super-admin-data";
import { requireSuperAdmin } from "@/lib/superadmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/super-admin/marketing-database?segment=all&q=...
 *
 * Database kontak pemilik usaha untuk CRM. `segment` adalah salah satu kunci
 * MARKETING_SEGMENTS; nilai tidak dikenal jatuh ke "all".
 */
export async function GET(request: NextRequest) {
  try {
    await requireSuperAdmin();
    const params = request.nextUrl.searchParams;
    const result = await getMarketingDatabase({
      segment: params.get("segment"),
      query: params.get("q"),
    });

    return NextResponse.json({
      success: true,
      data: {
        segment: result.segment,
        counts: result.counts,
        segments: MARKETING_SEGMENTS,
        tagOptions: MARKETING_TAG_OPTIONS,
        items: result.items,
      },
    });
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json(
        { success: false, message: error.message, error: error.code },
        { status: error.statusCode }
      );
    }
    console.error("GET /api/super-admin/marketing-database failed:", error);
    return NextResponse.json(
      {
        success: false,
        message: "Terjadi gangguan sementara, silakan coba beberapa saat lagi.",
        error: "INTERNAL_ERROR",
      },
      { status: 500 }
    );
  }
}
