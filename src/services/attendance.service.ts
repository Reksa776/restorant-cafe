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

export const attendanceService = {
  async getMine(): Promise<{
    today: AttendanceRecord | null;
    items: AttendanceRecord[];
  }> {
    const response = await api.get("/attendance");
    return response.data.data;
  },

  async clockIn(notes?: string): Promise<AttendanceRecord> {
    const response = await api.post("/attendance", { notes: notes || undefined });
    return response.data.data;
  },

  async clockOut(notes?: string): Promise<AttendanceRecord> {
    const response = await api.post("/attendance/clock-out", {
      notes: notes || undefined,
    });
    return response.data.data;
  },
};
