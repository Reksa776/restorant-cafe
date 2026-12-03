// ============================================================
// PROFIL AKUN — konstanta & helper bersama (PURE, client + server).
//
// Label peran, inisial avatar, dan aturan kekuatan kata sandi dipakai di
// halaman /admin/profile DAN di validasi server, sehingga pesan yang dilihat
// pengguna selalu sama dengan aturan yang benar-benar ditegakkan.
// ============================================================

export type ProfileRole = "ADMIN" | "CASHIER" | "KITCHEN" | "SUPER_ADMIN";

/** Nama peran dalam bahasa sehari-hari. */
export const PROFILE_ROLE_LABEL: Record<ProfileRole, string> = {
  ADMIN: "Pemilik Usaha",
  CASHIER: "Kasir",
  KITCHEN: "Staf Dapur",
  SUPER_ADMIN: "Pengelola Aplikasi",
};

export function profileRoleLabel(role: string): string {
  return PROFILE_ROLE_LABEL[role as ProfileRole] ?? "Anggota Tim";
}

/** True for roles that work a shift/attendance (bukan pemilik usaha). */
export function isStaffRole(role: string): boolean {
  return role === "CASHIER" || role === "KITCHEN";
}

/** Inisial avatar: "Siti Rahma" → "SR" (maksimal 2 huruf). */
export function userInitials(name: string | null | undefined): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1]?.[0] ?? "" : "";
  return `${first}${last}`.toUpperCase() || "?";
}

export const PROFILE_NAME_MIN_LENGTH = 2;
export const PROFILE_NAME_MAX_LENGTH = 80;

/** Batas bcrypt (byte) — di atas ini hash dipotong diam-diam. */
export const PASSWORD_MAX_LENGTH = 72;
export const PASSWORD_MIN_LENGTH = 8;

export interface PasswordCheck {
  label: string;
  ok: boolean;
}

/** Daftar syarat kata sandi + statusnya (dipakai meter kekuatan & validasi). */
export function passwordChecks(password: string): PasswordCheck[] {
  return [
    {
      label: `Minimal ${PASSWORD_MIN_LENGTH} karakter`,
      ok: password.length >= PASSWORD_MIN_LENGTH,
    },
    { label: "Mengandung huruf", ok: /[a-zA-Z]/.test(password) },
    { label: "Mengandung angka", ok: /\d/.test(password) },
  ];
}

export type PasswordStrength = "empty" | "weak" | "fair" | "good" | "strong";

/**
 * Perkiraan kekuatan kata sandi untuk meter di UI. Bukan aturan keras —
 * aturan yang mengikat adalah `passwordChecks()` (server menolak bila gagal).
 */
export function passwordStrength(password: string): {
  level: PasswordStrength;
  score: number; // 0..4
  label: string;
} {
  if (!password) return { level: "empty", score: 0, label: "Belum diisi" };

  let score = 0;
  if (password.length >= PASSWORD_MIN_LENGTH) score += 1;
  if (password.length >= 12) score += 1;
  if (/[a-zA-Z]/.test(password) && /\d/.test(password)) score += 1;
  if (/[^a-zA-Z0-9]/.test(password)) score += 1;

  if (score <= 1) return { level: "weak", score, label: "Lemah" };
  if (score === 2) return { level: "fair", score, label: "Cukup" };
  if (score === 3) return { level: "good", score, label: "Kuat" };
  return { level: "strong", score, label: "Sangat kuat" };
}

/** True when every hard requirement in `passwordChecks()` is satisfied. */
export function isPasswordAcceptable(password: string): boolean {
  return passwordChecks(password).every((check) => check.ok);
}
