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
