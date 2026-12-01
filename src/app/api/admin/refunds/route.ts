import { NextRequest } from "next/server";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import {
  requireRoles,
  branchHintFrom,
  authorizedBranches,
} from "@/lib/auth-helpers";
import { prisma } from "@/lib/prisma";

/**
 * GET /api/admin/refunds — laporan pengembalian dana untuk PEMILIK (ADMIN).
 *
 * Halaman /admin/refunds sebelumnya hanya menampilkan antrian yang masih
 * menunggu persetujuan. Endpoint ini melengkapi riwayatnya (selesai & ditolak)
 * plus ringkasan angka supaya pemilik bisa membaca:
 *   - Total Dana Dikembalikan
 *   - Jumlah Transaksi Dibatalkan / Refund
 *   - Menunggu Persetujuan
 *
 * Tenant-scoped + branch-scoped (x-branch-id / "Semua Cabang").
 */
export async function GET(request: NextRequest) {
  try {
    const branchId = branchHintFrom(request);
    const ctx = await requireRoles(["ADMIN"], branchId);
    const scope = authorizedBranches(ctx);
    const branchWhere =
      scope && scope.length > 0 ? { branchId: { in: scope } } : {};

    const where = { restaurantId: ctx.restaurantId, ...branchWhere };

    const [items, approvedTotal, pendingTotal, grouped] = await Promise.all([
      prisma.refund.findMany({
        where,
        include: {
          order: {
            select: {
              orderNumber: true,
              customer: { select: { name: true } },
              branch: { select: { name: true, code: true } },
            },
          },
          requester: { select: { name: true } },
        },
        orderBy: { requestedAt: "desc" },
        take: 300,
      }),
      prisma.refund.aggregate({
        where: { ...where, status: "APPROVED" },
        _sum: { amount: true },
      }),
      prisma.refund.aggregate({
        where: { ...where, status: "PENDING" },
        _sum: { amount: true },
      }),
      prisma.refund.groupBy({
        by: ["status"],
        where,
        _count: { _all: true },
      }),
    ]);

    const counts: Record<string, number> = {};
    for (const row of grouped) counts[row.status] = row._count._all;

    return successResponse({
      items: items.map((refund) => ({
        id: refund.id,
        orderNumber: refund.order.orderNumber,
        branchName: refund.order.branch?.name ?? null,
        branchCode: refund.order.branch?.code ?? null,
        customerName: refund.order.customer?.name ?? null,
        cashierName: refund.requester.name,
        amount: Number(refund.amount),
        reason: refund.reason,
        status: refund.status,
        decisionNote: refund.decisionNote,
        requestedAt: refund.requestedAt,
        decidedAt: refund.decidedAt,
      })),
      summary: {
        totalRefunded: Number(approvedTotal._sum.amount ?? 0),
        totalRecords:
          (counts.APPROVED ?? 0) + (counts.REJECTED ?? 0) + (counts.PENDING ?? 0),
        approvedCount: counts.APPROVED ?? 0,
        rejectedCount: counts.REJECTED ?? 0,
        pendingCount: counts.PENDING ?? 0,
        pendingAmount: Number(pendingTotal._sum.amount ?? 0),
      },
    });
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error loading refund report:", error);
    return errorResponse("Gagal memuat laporan pengembalian dana", "INTERNAL_ERROR", 500);
  }
}
