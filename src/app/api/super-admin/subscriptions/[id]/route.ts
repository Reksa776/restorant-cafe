import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse, parseOptionalDate, validationResponse } from "@/lib/super-admin-http";
import {
  changeSubscription,
  setTenantSuspended,
} from "@/lib/super-admin-saas";
import { requireSuperAdmin } from "@/lib/superadmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const BodySchema = z.object({
  action: z.enum(["RENEW", "SUSPEND", "ACTIVATE"]),
  planCode: z.string().trim().min(1).max(24).optional(),
  billingCycle: z.enum(["MONTHLY", "YEARLY"]).optional(),
  months: z.number().int().min(1).max(60).optional(),
  periodEnd: z.string().trim().optional().nullable(),
  recordPayment: z.boolean().optional(),
  amount: z.number().int().min(0).max(1_000_000_000).optional(),
  promoCode: z.string().trim().max(32).optional().nullable(),
  paymentMethod: z.string().trim().max(40).optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
});

/**
 * PATCH /api/super-admin/subscriptions/[restaurantId]
 * - RENEW    : change plan and/or extend the active period (+ optional PAID row)
 * - SUSPEND  : revoke the store's access without deleting its subscription
 * - ACTIVATE : restore access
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
      return validationResponse(
        parsed.error.issues[0]?.message ?? "Data langganan tidak valid."
      );
    }

    const input = parsed.data;

    if (input.action === "SUSPEND" || input.action === "ACTIVATE") {
      const result = await setTenantSuspended(id, input.action === "SUSPEND");
      return NextResponse.json({
        success: true,
        message:
          input.action === "SUSPEND"
            ? "Akses toko ditangguhkan. Pemilik tidak bisa memakai aplikasi sampai diaktifkan kembali."
            : "Akses toko diaktifkan kembali.",
        data: result,
      });
    }

    if (!input.planCode || !input.billingCycle) {
      return validationResponse("Pilih paket dan siklus tagihan terlebih dahulu.");
    }

    const result = await changeSubscription(id, {
      planCode: input.planCode,
      billingCycle: input.billingCycle,
      months: input.months,
      periodEnd: parseOptionalDate(input.periodEnd, "Tanggal berakhir"),
      recordPayment: input.recordPayment,
      amount: input.amount,
      promoCode: input.promoCode ?? null,
      paymentMethod: input.paymentMethod ?? null,
      notes: input.notes ?? null,
    });

    return NextResponse.json({
      success: true,
      message: result.transaction
        ? `Langganan diperbarui dan pembayaran ${result.invoiceNumber} dicatat sebagai lunas.`
        : "Paket & masa aktif toko berhasil diperbarui.",
      data: {
        invoiceNumber: result.invoiceNumber,
        transactionId: result.transaction?.id ?? null,
      },
    });
  } catch (error) {
    return errorResponse(
      error,
      "PATCH /api/super-admin/subscriptions/[id] failed:"
    );
  }
}
