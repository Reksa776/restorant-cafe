"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { userInitials } from "@/lib/profile";
import type { StaffRole } from "@/hooks/use-user-role";

/**
 * Kartu profil mini di kaki sidebar — tepat di atas tombol "Keluar".
 *
 * Menampilkan avatar/inisial, nama pengguna, dan label peran:
 *   ADMIN          → "Pemilik Usaha"
 *   CASHIER        → "Kasir · Cabang Pusat"
 *   KITCHEN        → "Staf Dapur · Cabang Pusat"
 *
 * Satu klik membuka /admin/profile. Datanya diteruskan dari sidebar (yang
 * sudah memanggil /api/auth/session), jadi tidak ada request tambahan; saat
 * halaman profil menyimpan perubahan, hook sesi memuat ulang dan nama/foto di
 * sini ikut berubah tanpa reload.
 */
export function ProfileMiniCard({
  role,
  name,
  avatarUrl,
  branchName,
  isLoading,
  onNavigate,
}: {
  role: StaffRole | null;
  name?: string | null;
  avatarUrl?: string | null;
  branchName?: string | null;
  isLoading?: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const [imageBroken, setImageBroken] = useState(false);

  useEffect(() => {
    setImageBroken(false);
  }, [avatarUrl]);

  const isActive = pathname === "/admin/profile";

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
      className={cn(
        "group flex items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B08D57]/30",
        isActive
          ? "border-[#C5A46D]/45 bg-[#F4EFE6]"
          : "border-[#E6DFD3] bg-[#FFFDF9] hover:border-[#C5A46D]/40 hover:bg-[#FBF9F5]"
      )}
    >
      {avatarUrl && !imageBroken ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={avatarUrl}
          alt={`Foto profil ${displayName}`}
          className="h-9 w-9 shrink-0 rounded-full border border-[#E6DFD3] object-cover"
          onError={() => setImageBroken(true)}
        />
      ) : (
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#231E1A] font-serif text-[13px] font-semibold text-[#E6D3B3] ring-1 ring-[#C5A46D]/30">
          {userInitials(name)}
        </span>
      )}

      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-semibold text-[#1F1B18]">
          {displayName}
        </span>
        <span className="block truncate text-[11px] text-[#8B8175]">
          {roleText}
        </span>
      </span>

      <ChevronRight className="h-4 w-4 shrink-0 text-[#B08A52] opacity-50 transition-opacity group-hover:opacity-100" />
    </Link>
  );
}
