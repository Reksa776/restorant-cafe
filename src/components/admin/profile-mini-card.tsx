"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { userInitials } from "@/lib/profile";
import type { StaffRole } from "@/hooks/use-user-role";

/**
 * Kartu/chip profil — pintu masuk /admin/profile.
 *
 * Dua varian dari satu komponen supaya avatar, inisial, dan label peran tidak
 * pernah berbeda antar-tempat:
 *
 *   "card"  → kaki sidebar, tepat di atas tombol "Keluar". Foto/inisial, nama
 *             dan peran ("Kasir · Cabang Pusat"). Wrapper-nya `shrink-0` di
 *             layout, jadi tidak ikut tergulung bersama daftar menu.
 *   "chip"  → topbar desktop (samping BranchSelector) dan header mobile.
 *             Ringkas: avatar/inisial + nama, tanpa baris peran.
 *
 * Datanya diteruskan dari layout (satu fetch /api/auth/session), jadi tidak ada
 * request tambahan; saat halaman profil menyimpan perubahan, hook sesi memuat
 * ulang dan nama/foto di sini ikut berubah tanpa reload.
 */
export function ProfileMiniCard({
  role,
  name,
  avatarUrl,
  branchName,
  isLoading,
  onNavigate,
  variant = "card",
}: {
  role: StaffRole | null;
  name?: string | null;
  avatarUrl?: string | null;
  branchName?: string | null;
  isLoading?: boolean;
  onNavigate?: () => void;
  /** "card" = kaki sidebar, "chip" = topbar desktop / header mobile. */
  variant?: "card" | "chip";
}) {
  const pathname = usePathname();
  // Which URL failed to load — NOT a boolean. Storing the URL means a newly
  // uploaded avatar (different URL) is retried automatically, without a
  // setState-in-effect reset that would cause a cascading render.
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
  const showImage = Boolean(avatarUrl) && brokenUrl !== avatarUrl;

  const isActive = pathname === "/admin/profile";
  const isChip = variant === "chip";

  const roleLabel =
    role === "ADMIN"
      ? "Pemilik Usaha"
      : role === "KITCHEN"
        ? "Staf Dapur"
        : role === "CASHIER"
          ? "Kasir"
          : "Akun Saya";

  const roleText =
    role && role !== "ADMIN" && branchName
      ? `${roleLabel} · ${branchName}`
      : roleLabel;

  const displayName = name?.trim() || (isLoading ? "Memuat…" : "Profil Saya");

  return (
    <Link
      href="/admin/profile"
      onClick={onNavigate}
      aria-current={isActive ? "page" : undefined}
      title={`Buka profil ${displayName}`}
      className={cn(
        "group flex items-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B08D57]/40",
        isChip
          ? "max-w-[10rem] gap-2 rounded-full border bg-stone-100/80 px-1.5 py-1 sm:max-w-[12rem] sm:px-2"
          : "gap-3 rounded-xl border px-3 py-2.5",
        isActive
          ? "border-[#B08D57] bg-stone-200/70"
          : "border-stone-200 bg-stone-100/80 hover:border-[#B08D57] hover:bg-stone-100"
      )}
    >
      {showImage && avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={avatarUrl}
          alt={`Foto profil ${displayName}`}
          className={cn(
            "shrink-0 rounded-full border border-stone-200 object-cover",
            isChip ? "h-6 w-6" : "h-9 w-9"
          )}
          onError={() => setBrokenUrl(avatarUrl)}
        />
      ) : (
        <span
          className={cn(
            "grid shrink-0 place-items-center rounded-full bg-[#231E1A] font-serif font-semibold text-[#E6D3B3] ring-1 ring-[#C5A46D]/30",
            isChip ? "h-6 w-6 text-[10px]" : "h-9 w-9 text-[13px]"
          )}
        >
          {userInitials(name)}
        </span>
      )}

      {isChip ? (
        <span className="min-w-0 truncate text-[12px] font-semibold text-[#1F1B18]">
          {displayName}
        </span>
      ) : (
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold text-[#1F1B18]">
            {displayName}
          </span>
          <span className="block truncate text-[11px] text-[#8B8175]">
            {roleText}
          </span>
        </span>
      )}

      {isChip ? null : (
        <ChevronRight className="h-4 w-4 shrink-0 text-[#B08A52] opacity-50 transition-opacity group-hover:opacity-100" />
      )}
    </Link>
  );
}
