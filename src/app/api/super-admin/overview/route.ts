import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/super-admin-http";
import { getSaasDashboard } from "@/lib/super-admin-saas";
import { requireSuperAdmin } from "@/lib/superadmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/super-admin/overview — SaaS revenue, growth and expiry analytics. */
export async function GET() {
  try {
    await requireSuperAdmin();
    const data = await getSaasDashboard();
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return errorResponse(error, "GET /api/super-admin/overview failed:");
  }
}
