import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AppError } from "@/lib/errors";
import { requireSuperAdmin } from "@/lib/superadmin";
import {
  getPlatformBiteshipConfig,
  testBiteshipConnection,
} from "@/lib/shipping/biteship";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// ============================================================
// POST /api/super-admin/settings/biteship-test
//
// Validates a Biteship API key against the lightweight `GET /v1/couriers`
// endpoint (no courier is booked, no fee is charged).
//
// Body: { apiKey?: string }
//   - apiKey present → test the candidate the Super Admin just typed (it is
//     not persisted here; the settings PATCH saves it).
//   - apiKey absent  → test the stored platform key, then env fallback.
//
// The key is never logged and never echoed back in the response.
// ============================================================

const BodySchema = z.object({
  apiKey: z.string().trim().max(500).optional(),
});

export async function POST(request: NextRequest) {
  try {
    await requireSuperAdmin();

    const raw = (await request.json().catch(() => null)) as unknown;
    const parsed = BodySchema.safeParse(raw ?? {});
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          message: parsed.error.issues[0]?.message ?? "Data tidak valid",
          error: "VALIDATION_ERROR",
        },
        { status: 400 }
      );
    }

    const typed = (parsed.data.apiKey ?? "").trim();
    // A masked echo ("****1234") is never a usable key — fall back to stored.
    const candidate =
      typed && !typed.startsWith("****")
        ? typed
        : (await getPlatformBiteshipConfig()).apiKey;

    const result = await testBiteshipConnection(candidate);

    return NextResponse.json(
      {
        success: result.ok,
        message: result.message,
        data: {
          ok: result.ok,
          courierCount: result.courierCount,
          courierNames: result.courierNames,
        },
      },
      { status: result.ok ? 200 : 400 }
    );
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json(
        { success: false, message: error.message, error: error.code },
        { status: error.statusCode }
      );
    }
    console.error("POST /api/super-admin/settings/biteship-test failed:", error);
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
