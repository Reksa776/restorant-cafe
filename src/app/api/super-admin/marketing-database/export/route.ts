import { NextRequest, NextResponse } from "next/server";
import { AppError } from "@/lib/errors";
import {
  getMarketingDatabase,
  type MarketingContactRow,
} from "@/lib/super-admin-data";
import { requireSuperAdmin } from "@/lib/superadmin";
import { normalizeWhatsappNumber } from "@/lib/platform-settings.shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/super-admin/marketing-database/export?segment=...&q=...
 *
 * Ekspor CSV (UTF-8 + BOM agar rapi dibuka di Excel) dari hasil filter yang
 * sedang aktif. Nomor WhatsApp dinormalisasi ke format `628...` supaya siap
 * di-import ke tools broadcast WhatsApp.
 */

function csvCell(value: string | number | null | undefined): string {
  const text = value === null || value === undefined ? "" : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

function formatDate(value: Date | null | undefined): string {
  if (!value) return "";
  return value.toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

const HEADERS = [
  "Nama Pemilik",
  "Nama Usaha",
  "No WhatsApp",
  "Email",
  "Kota",
  "Jenis Usaha",
  "Paket",
  "Status Langganan",
  "Status Segmen",
  "Sumber Pendaftaran",
  "Tanggal Daftar",
  "Total Transaksi",
  "Transaksi 30 Hari",
  "Terakhir Transaksi",
  "Catatan Terakhir",
  "Label Marketing",
];

function toCsvRow(row: MarketingContactRow): string {
  return [
    row.ownerName,
    row.name,
    normalizeWhatsappNumber(row.phone),
    row.email,
    row.city,
    row.businessType,
    row.planLabel,
    row.subscriptionStatusLabel,
    row.statusLabel,
    row.referralSource,
    formatDate(row.createdAt),
    row.totalOrders,
    row.recentOrders,
    formatDate(row.lastOrderAt),
    row.marketingNotes,
    row.marketingTags.join(", "),
  ]
    .map(csvCell)
    .join(",");
}

export async function GET(request: NextRequest) {
  try {
    await requireSuperAdmin();
    const params = request.nextUrl.searchParams;
    const result = await getMarketingDatabase({
      segment: params.get("segment"),
      query: params.get("q"),
    });

    const csv = [
      HEADERS.map(csvCell).join(","),
      ...result.items.map(toCsvRow),
    ].join("\r\n");
    const filename = `database-marketing-${new Date()
      .toISOString()
      .slice(0, 10)}.csv`;

    return new NextResponse(`\uFEFF${csv}\r\n`, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json(
        { success: false, message: error.message, error: error.code },
        { status: error.statusCode }
      );
    }
    console.error(
      "GET /api/super-admin/marketing-database/export failed:",
      error
    );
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
