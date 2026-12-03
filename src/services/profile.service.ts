// ============================================================
// CLIENT-SIDE API wrapper (browser bundle) — /api/profile.
// Implementasi server (Prisma + otorisasi) ada di
// ./profile/profile.service.ts.
// ============================================================
import api from "@/lib/axios";

export interface ProfileBranch {
  id: string;
  name: string;
  code: string;
  isActive: boolean;
}

export interface MyProfile {
  user: {
    id: string;
    name: string;
    email: string;
    phone: string | null;
    avatarUrl: string | null;
    role: "ADMIN" | "CASHIER" | "KITCHEN" | "SUPER_ADMIN";
    roleLabel: string;
    joinedAt: string;
  };
  assignedBranches: ProfileBranch[];
  activeBranchId: string | null;
  restaurant: {
    id: string;
    name: string;
    slug: string;
    storeUrl: string;
    activeBranchCount: number;
    planCode: string;
    planName: string;
    billingCycle: "MONTHLY" | "YEARLY";
    status: string;
    statusLabel: string;
    currentPeriodEnd: string | null;
    daysRemaining: number | null;
  } | null;
  staff: {
    openShift: {
      id: string;
      shiftNumber: string;
      openedAt: string;
      openingCash: string;
      branchName: string | null;
    } | null;
    todayAttendance: {
      id: string;
      clockInAt: string;
      clockOutAt: string | null;
      status: string;
      statusLabel: string;
      branchName: string | null;
    } | null;
  } | null;
}

export interface UpdateProfileInput {
  name?: string;
  phone?: string | null;
  avatarUrl?: string | null;
}

export const profileService = {
  async getMine(): Promise<MyProfile> {
    const response = await api.get("/profile");
    return response.data.data;
  },

  async update(input: UpdateProfileInput) {
    const response = await api.patch("/profile", input);
    return response.data.data;
  },

  async uploadAvatar(file: File): Promise<{ avatarUrl: string }> {
    const form = new FormData();
    form.append("file", file);
    const response = await api.post("/profile/avatar", form);
    return response.data.data;
  },

  async removeAvatar(): Promise<{ avatarUrl: null }> {
    const response = await api.delete("/profile/avatar");
    return response.data.data;
  },

  async changePassword(input: {
    currentPassword: string;
    newPassword: string;
    confirmPassword: string;
  }): Promise<{ success: boolean; reauthenticated: boolean }> {
    const response = await api.post("/profile/password", input);
    return response.data.data;
  },
};
