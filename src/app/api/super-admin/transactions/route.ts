import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse, parseOptionalDate, validationResponse } from "@/lib/super-admin-http";
import {
  listTransactions,
  recordManualPayment,
} from "@/lib/super-admin-saas";
import { requireSuperAdmin } from "@/lib/superadmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ManualPaymentSchema = z.object({
  restaurantId: z.string().trim().min(1, "Pilih toko terlebih dahulu"),
  planCode: z.string().trim().min(1, "Pilih paket terlebih dahulu"),
  billingCycle: z.enum(["MONTHLY", "YEARLY"]),
  months: z.number().int().min(1).max(60).optional(),
  periodEnd: z.string().trim().optional().nullable(),
  amount: z
    .number()
    .int()
    .min(0, "Nominal tidak boleh negatif")
    .max(1_000_000_000, "Nominal terlalu besar")
    .optional(),
  paymentMethod: z.string().trim().max(40).optional(),
  promoCode: z.string().trim().max(32).optional(),
  notes: z.string().trim().max(500).optional(),
  pending: z.boolean().optional(),
});

/** GET /api/super-admin/transactions?status=&q= — invoice history. */
export async function GET(request: NextRequest) {
  try {
    await requireSuperAdmin();
    const status = request.nextUrl.searchParams.get("status") ?? "";
    const q = request.nextUrl.searchParams.get("q") ?? "";
    const items = await listTransactions({ status, q });
    return NextResponse.json({ success: true, data: { items } });
  } catch (error) {
    return errorResponse(error, "GET /api/super-admin/transactions failed:");
  }
}

/**
 * POST /api/super-admin/transactions
 * "+ Catat Pembayaran Manual": records a PAID manual transfer and extends the
 * store's active period immediately.
 */
export async function POST(request: NextRequest) {
  try {
    await requireSuperAdmin();
    const body = (await request.json().catch(() => null)) as unknown;
    const parsed = ManualPaymentSchema.safeParse(body);
    if (!parsed.success) {
      return validationResponse(
        parsed.error.issues[0]?.message ?? "Data pembayaran tidak valid."
      );
    }

    const input = parsed.data;
    const result = await recordManualPayment({
      restaurantId: input.restaurantId,
      planCode: input.planCode,
      billingCycle: input.billingCycle,
      months: input.months,
      periodEnd: parseOptionalDate(input.periodEnd, "Tanggal berakhir"),
      amount: input.amount,
      paymentMethod: input.paymentMethod,
      promoCode: input.promoCode,
      notes: input.notes,
      pending: input.pending,
    });

    return NextResponse.json({
      success: true,
      message: input.pending
        ? `Tagihan ${result.invoiceNumber} dibuat dan menunggu pembayaran. Masa aktif toko belum berubah.`
        : `Pembayaran manual dicatat (${result.invoiceNumber}) dan masa aktif toko otomatis diperpanjang.`,
      data: {
        invoiceNumber: result.invoiceNumber,
        transactionId: result.transaction?.id ?? null,
      },
    });
  } catch (error) {
    return errorResponse(error, "POST /api/super-admin/transactions failed:");
  }
}
