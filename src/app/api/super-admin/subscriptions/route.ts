import { NextRequest, NextResponse } from "next/server";
import { errorResponse } from "@/lib/super-admin-http";
import { listSubscriptionRows } from "@/lib/super-admin-saas";
import { requireSuperAdmin } from "@/lib/superadmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/super-admin/subscriptions?q=... — every owner + plan state. */
export async function GET(request: NextRequest) {
  try {
    await requireSuperAdmin();
    const q = request.nextUrl.searchParams.get("q") ?? "";
    const items = await listSubscriptionRows(q);
    return NextResponse.json({ success: true, data: { items } });
  } catch (error) {
    return errorResponse(error, "GET /api/super-admin/subscriptions failed:");
  }
}
