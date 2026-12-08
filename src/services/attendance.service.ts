// ============================================================
// CLIENT-SIDE API wrapper (browser bundle) — thin axios calls into /api.
// The server-side implementation lives in ./attendance/attendance.service.ts
// (Prisma + authorization).
// ============================================================
import api from "@/lib/axios";

export type AttendanceStatus = "PRESENT" | "LATE" | "ABSENT" | "ON_LEAVE";

export interface AttendanceRecord {
  id: string;
  /** `YYYY-MM-DD` of the working day. */
  workDate: string;
  clockInAt: string;
  clockOutAt: string | null;
  status: AttendanceStatus;
  notes: string | null;
  branch: { id: string; name: string; code: string } | null;
}

export interface AttendanceSummaryRow {
  userId: string;
  userName: string;
  userRole: string;
  branchId: string;
  branchName: string;
  branchCode: string;
  presentDays: number;
  totalWorkedMinutes: number;
  openSessions: number;
}

export interface AttendanceLogRow {
  id: string;
  userId: string;
  userName: string;
  userRole: string;
  workDate: string;
  clockInAt: string;
  clockOutAt: string | null;
  status: string;
  notes: string | null;
}

export interface AttendanceLog {
  from: string;
  to: string;
  branch: { id: string; name: string; code: string };
  rows: AttendanceLogRow[];
}

export interface AttendanceSummary {
  from: string;
  to: string;
  branch: { id: string; name: string; code: string };
  rows: AttendanceSummaryRow[];
  totals: {
    staffCount: number;
    presentDays: number;
    totalWorkedMinutes: number;
    openSessions: number;
  };
}

export const attendanceService = {
  async getMine(): Promise<{
    today: AttendanceRecord | null;
    items: AttendanceRecord[];
  }> {
    const response = await api.get("/attendance");
    return response.data.data;
  },

  /** PIN is sent to the server only; it is never stored client-side. */
  async clockIn(pin: string, notes?: string): Promise<AttendanceRecord> {
    const response = await api.post("/attendance", {
      pin,
      notes: notes || undefined,
    });
    return response.data.data;
  },

  async clockOut(pin: string, notes?: string): Promise<AttendanceRecord> {
    const response = await api.post("/attendance/clock-out", {
      pin,
      notes: notes || undefined,
    });
    return response.data.data;
  },

  /** Admin monthly/date-range recap for one branch (aggregated server-side). */
  async getSummary(params: {
    branchId: string;
    from: string;
    to: string;
    userId?: string;
  }): Promise<AttendanceSummary> {
    const response = await api.get("/attendance/summary", { params });
    return response.data.data;
  },

  /**
   * Admin monitoring log: raw attendance rows of ONE branch (ADMIN only).
   * Never contains PIN data.
   */
  async getLog(params: {
    branchId: string;
    from: string;
    to: string;
    userId?: string;
  }): Promise<AttendanceLog> {
    const response = await api.get("/attendance/log", { params });
    return response.data.data;
  },

  /**
   * Face attendance slot status. When `attendanceFace` is locked the API
   * returns 403 FEATURE_LOCKED; when open it reports NOT_AVAILABLE honestly.
   */
  async getFaceStatus(): Promise<{
    status: "NOT_AVAILABLE";
    available: false;
    message: string;
  }> {
    const response = await api.get("/attendance/face");
    return response.data.data;
  },
};
