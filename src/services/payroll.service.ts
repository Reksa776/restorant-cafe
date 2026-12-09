// ============================================================
// CLIENT-SIDE API wrapper (browser bundle) — thin axios calls into /api.
// The server-side implementation lives in ./payroll/payroll.service.ts
// (Prisma + authorization + snapshot rules).
// ============================================================
import api from "@/lib/axios";
import type {
  PayrollAdjustment,
  PayrollHolidayDate,
  PayrollHolidaySource,
  PayrollItem,
  PayrollSchemeCode,
  PayrollTotals,
} from "@/lib/payroll";

export type PayrollBoardStatus = "PREVIEW" | "DRAFT" | "FINALIZED";

export interface PayrollBoard {
  branch: { id: string; name: string; code: string };
  periodStart: string;
  periodEnd: string;
  status: PayrollBoardStatus;
  runId: string | null;
  canEdit: boolean;
  finalizedAt: string | null;
  autoSyncNationalHolidays: boolean;
  holidaySource: PayrollHolidaySource;
  holidayDates: PayrollHolidayDate[];
  items: PayrollItem[];
  totals: PayrollTotals;
  warnings: string[];
}

export interface CompensationRow {
  userId: string;
  userName: string;
  userRole: string;
  scheme: PayrollSchemeCode;
  baseRate: number;
  weeklyOffDay: number | null;
  effectiveFrom: string;
}

export interface CompensationBoard {
  branch: { id: string; name: string; code: string };
  rows: CompensationRow[];
  staff: Array<{ id: string; name: string; role: string }>;
}

export const payrollService = {
  async getBoard(params: {
    branchId: string;
    periodStart: string;
    periodEnd: string;
    autoSyncNationalHolidays?: boolean;
  }): Promise<PayrollBoard> {
    const response = await api.get("/payroll", { params });
    return response.data.data;
  },

  /** Creates or refreshes the DRAFT snapshot (attendance is re-read server-side). */
  async saveDraft(params: {
    branchId: string;
    periodStart: string;
    periodEnd: string;
    autoSyncNationalHolidays?: boolean;
  }): Promise<PayrollBoard> {
    const response = await api.post("/payroll", params);
    return response.data.data;
  },

  async updateAdjustments(
    runId: string,
    adjustments: PayrollAdjustment[]
  ): Promise<PayrollBoard> {
    const response = await api.patch(`/payroll/${runId}`, { adjustments });
    return response.data.data;
  },

  async finalize(runId: string): Promise<PayrollBoard> {
    const response = await api.post(`/payroll/${runId}/finalize`);
    return response.data.data;
  },

  async listCompensations(branchId: string): Promise<CompensationBoard> {
    const response = await api.get("/payroll/compensation", {
      params: { branchId },
    });
    return response.data.data;
  },

  async upsertCompensation(input: {
    branchId: string;
    userId: string;
    scheme: PayrollSchemeCode;
    baseRate: number;
    weeklyOffDay: number | null;
    effectiveFrom: string;
  }): Promise<CompensationRow> {
    const response = await api.post("/payroll/compensation", input);
    return response.data.data;
  },
};
