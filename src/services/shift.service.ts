// ============================================================
// CLIENT-SIDE API wrapper (browser bundle) — thin axios calls into /api.
// The server-side implementation lives in ./shift/shift.service.ts (Prisma).
// (LOW-1)
// ============================================================
import api from "@/lib/axios";

export interface CashierShift {
  id: string;
  restaurantId: string;
  userId: string;
  shiftNumber: string;
  openingCash: string;
  closingCash?: string | null;
  expectedCash?: string | null;
  difference?: string | null;
  notes?: string | null;
  openedAt: string;
  closedAt?: string | null;
  status: "OPEN" | "CLOSED";
  createdAt: string;
  updatedAt: string;
  user?: { id: string; name: string; email?: string };
  /** Branch name/code for "Semua Cabang" views — the database id is never rendered. */
  branch?: {
    id: string;
    name: string;
    code: string;
  } | null;
  payments?: Array<{ id: string; amount: string; paidAt?: string | null; method?: string | null; order?: { orderNumber: string } | null }>;
  overrides?: Array<ShiftOverride>;
  _count?: { payments?: number };
}

export interface ShiftOverride {
  id: string;
  shiftId: string;
  reason: string;
  proposedClosingCash?: string | null;
  status: "PENDING" | "APPROVED" | "REJECTED";
  decisionNote?: string | null;
  requestedByCashierId: string;
  requestedAt: string;
  decidedAt?: string | null;
  shift?: { id: string; shiftNumber: string };
  requester?: { id: string; name: string };
}

export interface RefundRequest {
  id: string;
  orderId: string;
  amount: string;
  reason: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  requestedByCashierId: string;
  requestedAt: string;
  order?: { id: string; orderNumber: string };
  requester?: { id: string; name: string };
}

export interface CancellationRequest {
  id: string;
  orderId: string;
  reason: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  requestedByCashierId: string;
  requestedAt: string;
  order?: { id: string; orderNumber: string };
  requester?: { id: string; name: string };
}

export const shiftService = {
  async listShifts(filters?: {
    branchId?: string;
    userId?: string;
    status?: string;
    startDate?: string;
    endDate?: string;
  }): Promise<{ items: Array<CashierShift & { cashRevenue?: number; qrisRevenue?: number; totalRevenue?: number; transactionCount?: number }> }> {
    const params = new URLSearchParams();
    if (filters?.branchId) params.set("branchId", filters.branchId);
    if (filters?.userId) params.set("userId", filters.userId);
    if (filters?.status) params.set("status", filters.status);
    if (filters?.startDate) params.set("startDate", filters.startDate);
    if (filters?.endDate) params.set("endDate", filters.endDate);
    const qs = params.toString();
    const response = await api.get(`/shifts${qs ? `?${qs}` : ""}`);
    return response.data.data;
  },

  async getActiveShift(): Promise<{ shift: CashierShift | null }> {
    const response = await api.get("/shifts/active");
    return response.data.data;
  },

  async getShift(shiftId: string): Promise<{
    shift: CashierShift;
    totals: {
      openingCash: number;
      cashSales: number;
      refunds: number;
      expectedCash: number;
    };
    cashRevenue: number;
    qrisRevenue: number;
    totalRevenue: number;
    transactionCount: number;
  }> {
    const response = await api.get(`/shifts/${shiftId}`);
    return response.data.data;
  },

  async openShift(openingCash: number, notes?: string): Promise<CashierShift> {
    const response = await api.post("/shifts", { openingCash, notes });
    return response.data.data;
  },

  async closeShift(
    actualCash: number,
    notes?: string
  ): Promise<{
    shift: CashierShift;
    expectedCash: number;
    cashSales: number;
    refunds: number;
    difference: number;
  }> {
    const response = await api.post("/shifts/close", { actualCash, notes });
    return response.data.data;
  },

  async requestOverride(
    shiftId: string,
    reason: string,
    proposedClosingCash?: number
  ): Promise<ShiftOverride> {
    const response = await api.post(`/shifts/${shiftId}/override`, {
      reason,
      proposedClosingCash,
    });
    return response.data.data;
  },

  async decideOverride(
    overrideId: string,
    approve: boolean,
    password: string,
    decisionNote?: string
  ): Promise<ShiftOverride> {
    const response = await api.post(
      `/shifts/overrides/${overrideId}/decide`,
      { approve, password, decisionNote }
    );
    return response.data.data;
  },

  async reopenShift(
    shiftId: string,
    password: string,
    reason: string
  ): Promise<CashierShift> {
    const response = await api.post(`/shifts/${shiftId}/reopen`, {
      password,
      reason,
    });
    return response.data.data;
  },

  async requestRefund(
    orderId: string,
    amount: number,
    reason: string,
    /** CASH = uang keluar dari laci (mengurangi kas shift); TRANSFER = tidak. */
    method?: "CASH" | "TRANSFER"
  ) {
    const response = await api.post("/refunds", {
      orderId,
      amount,
      reason,
      method,
    });
    return response.data.data;
  },

  async decideRefund(
    refundId: string,
    approve: boolean,
    password: string,
    decisionNote?: string,
    confirmCourierCancel?: boolean
  ) {
    const response = await api.post(`/refunds/${refundId}/decide`, {
      approve,
      password,
      decisionNote,
      confirmCourierCancel: confirmCourierCancel === true,
    });
    return response.data.data;
  },

  async requestCancellation(orderId: string, reason: string) {
    const response = await api.post("/cancellations", { orderId, reason });
    return response.data.data;
  },

  async decideCancellation(
    requestId: string,
    approve: boolean,
    password: string,
    decisionNote?: string,
    confirmCourierCancel?: boolean
  ) {
    const response = await api.post(`/cancellations/${requestId}/decide`, {
      approve,
      password,
      decisionNote,
      confirmCourierCancel: confirmCourierCancel === true,
    });
    return response.data.data;
  },

  async listPendingApprovals(): Promise<{
    refunds: RefundRequest[];
    cancellations: CancellationRequest[];
    overrides: ShiftOverride[];
  }> {
    const response = await api.get("/refunds");
    return response.data.data;
  },

  async listMyPendingRefunds(): Promise<RefundRequest[]> {
    const response = await api.get("/refunds");
    return response.data.data;
  },
};

export const userService = {
  async listUsers(): Promise<{
    items: Array<{
      id: string;
      name: string;
      email: string;
      role: "ADMIN" | "CASHIER" | "KITCHEN";
      isActive: boolean;
      createdAt: string;
    }>;
  }> {
    const response = await api.get("/users");
    return response.data.data;
  },

  async createUser(data: {
    name: string;
    email: string;
    password: string;
    role: "ADMIN" | "CASHIER" | "KITCHEN";
    /** Optional branch assignment; omit/null = access to all branches. */
    branchId?: string | null;
  }) {
    const response = await api.post("/users", data);
    return response.data.data;
  },

  async setUserActive(userId: string, isActive: boolean) {
    const response = await api.patch(`/users/${userId}/status`, { isActive });
    return response.data.data;
  },

  /**
   * Edit a staff account (ADMIN only). `newPassword` is optional — omit/empty
   * to keep the existing password; `branchId: null` = all branches.
   */
  async updateUser(
    userId: string,
    data: {
      name?: string;
      email?: string;
      role?: "ADMIN" | "CASHIER" | "KITCHEN";
      isActive?: boolean;
      branchId?: string | null;
      newPassword?: string;
    }
  ) {
    const response = await api.patch(`/users/${userId}`, data);
    return response.data.data as {
      id: string;
      name: string;
      email: string;
      role: "ADMIN" | "CASHIER" | "KITCHEN";
      isActive: boolean;
      createdAt: string;
    };
  },

  /** Branch assignments for a staff user (empty = all branches). */
  async getUserBranches(userId: string): Promise<{ branchIds: string[] }> {
    const response = await api.get(`/users/${userId}/branches`);
    return response.data.data;
  },

  /** Replaces a user's branch assignments (empty = all branches). */
  async setUserBranches(userId: string, branchIds: string[]) {
    const response = await api.put(`/users/${userId}/branches`, { branchIds });
    return response.data.data;
  },

  async changeOwnPassword(currentPassword: string, newPassword: string) {
    const response = await api.patch("/users/me/password", {
      currentPassword,
      newPassword,
    });
    return response.data.data;
  },

  /** Branches where this employee already has an attendance PIN (no hash). */
  async getAttendancePins(userId: string): Promise<{
    items: Array<{
      branchId: string;
      lockedUntil: string | null;
      updatedAt: string;
    }>;
  }> {
    const response = await api.get(`/users/${userId}/attendance-pin`);
    return response.data.data;
  },

  /** Create/replace the PIN of one employee at ONE branch. */
  async setAttendancePin(userId: string, branchId: string, pin: string) {
    const response = await api.put(`/users/${userId}/attendance-pin`, {
      branchId,
      pin,
    });
    return response.data.data;
  },

  /** Remove the PIN of one employee at ONE branch. */
  async removeAttendancePin(userId: string, branchId: string) {
    const response = await api.delete(`/users/${userId}/attendance-pin`, {
      params: { branchId },
    });
    return response.data.data;
  },
};
