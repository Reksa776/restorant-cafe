"use client";

import { useCallback, useEffect, useState } from "react";
import api from "@/lib/axios";

export type StaffRole = "ADMIN" | "CASHIER" | "KITCHEN";

interface SessionInfo {
  userId: string;
  restaurantId: string;
  role: StaffRole;
  email?: string | null;
  /** True when the email is listed in SUPERADMIN_EMAILS (UI gate only). */
  isSuperAdmin?: boolean;
  /** Nama tampilan akun (dipakai kartu profil mini di sidebar). */
  name?: string | null;
  /** Foto profil yang dikelola aplikasi, null = tampilkan inisial. */
  avatarUrl?: string | null;
  /** Cabang penugasan utama, untuk label "Kasir · Cabang Pusat". */
  branchName?: string | null;
}

/**
 * Fetch the authenticated restaurant staff role (client-safe /api/auth/session).
 * Returns null while loading / when not authenticated.
 *
 * Dimuat ulang saat halaman /admin/profile menyimpan perubahan dan memancarkan
 * event `profile:updated`, sehingga kartu profil di sidebar langsung ikut
 * berubah tanpa reload halaman.
 */
export function useUserRole(): {
  role: StaffRole | null;
  session: SessionInfo | null;
  isLoading: boolean;
} {
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await api.get("/auth/session");
      const data = res.data?.data;
      if (data?.role) setSession(data as SessionInfo);
    } catch {
      // Not authenticated — role stays null.
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();

    const handleProfileUpdated = () => {
      void load();
    };
    window.addEventListener("profile:updated", handleProfileUpdated);
    return () => {
      window.removeEventListener("profile:updated", handleProfileUpdated);
    };
  }, [load]);

  return {
    role: session?.role ?? null,
    session,
    isLoading,
  };
}
