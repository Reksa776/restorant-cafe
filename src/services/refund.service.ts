// ============================================================
// CLIENT-SIDE API wrapper — laporan pengembalian dana milik pemilik.
// Endpoint: /api/admin/refunds (ADMIN only).
// ============================================================
import api from "@/lib/axios";

export type RefundStatus = "PENDING" | "APPROVED" | "REJECTED";

export interface RefundReportItem {
  id: string;
  orderNumber: string;
  branchName: string | null;
  branchCode: string | null;
  customerName: string | null;
  cashierName: string | null;
  amount: number;
  reason: string;
  status: RefundStatus;
  decisionNote: string | null;
  requestedAt: string;
  decidedAt: string | null;
}

export interface RefundReportSummary {
  totalRefunded: number;
  totalRecords: number;
  approvedCount: number;
  rejectedCount: number;
  pendingCount: number;
  pendingAmount: number;
}

export interface RefundReport {
  items: RefundReportItem[];
  summary: RefundReportSummary;
}

export const refundService = {
  async getReport(): Promise<RefundReport> {
    const response = await api.get("/admin/refunds");
    return response.data.data as RefundReport;
  },
};
