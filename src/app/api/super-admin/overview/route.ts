import { NextResponse } from "next/server";
import { AppError } from "@/lib/errors";
import { getPlatformOverview } from "@/lib/super-admin-data";
import { requireSuperAdmin } from "@/lib/superadmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/super-admin/overview — platform KPI cards + recent activity. */
export async function GET() {
  try {
    await requireSuperAdmin();
    const data = await getPlatformOverview();
    return NextResponse.json({ success: true, data });
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json(
        { success: false, message: error.message, error: error.code },
        { status: error.statusCode }
      );
    }
    console.error("GET /api/super-admin/overview failed:", error);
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
