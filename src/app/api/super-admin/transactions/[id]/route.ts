import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse, validationResponse } from "@/lib/super-admin-http";
import {
  confirmTransactionPaid,
  updateTransactionStatus,
} from "@/lib/super-admin-saas";
import { requireSuperAdmin } from "@/lib/superadmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const BodySchema = z.object({
  action: z.enum(["CONFIRM", "FAIL", "REFUND"]),
});

/**
 * PATCH /api/super-admin/transactions/[id]
 * CONFIRM : PENDING → PAID and the store's subscription is activated/extended.
 * FAIL    : PENDING → FAILED.
 * REFUND  : PAID → REFUNDED (the paid period is left untouched).
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireSuperAdmin();
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as unknown;
    const parsed = BodySchema.safeParse(body);
    if (!parsed.success) {
      return validationResponse("Aksi tagihan tidak valid.");
    }

    if (parsed.data.action === "CONFIRM") {
      const transaction = await confirmTransactionPaid(id);
      return NextResponse.json({
        success: true,
        message:
          "Tagihan dikonfirmasi lunas. Masa aktif langganan toko otomatis diperpanjang.",
        data: { id: transaction.id, status: transaction.status },
      });
    }

    const transaction = await updateTransactionStatus(id, parsed.data.action);
    return NextResponse.json({
      success: true,
      message:
        parsed.data.action === "FAIL"
          ? "Tagihan ditandai gagal."
          : "Tagihan ditandai dikembalikan (refund).",
      data: { id: transaction.id, status: transaction.status },
    });
  } catch (error) {
    return errorResponse(
      error,
      "PATCH /api/super-admin/transactions/[id] failed:"
    );
  }
}
