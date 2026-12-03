"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  CalendarCheck,
  Camera,
  Check,
  Clock,
  CreditCard,
  KeyRound,
  Loader2,
  MapPin,
  ShieldCheck,
  Store,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader, SectionCard, StatusBadge, formatTanggal } from "@/components/ui/saas-surface";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { performLogout } from "@/lib/logout-client";
import {
  AVATAR_ALLOWED_MIME,
  AVATAR_MAX_BYTES,
  AVATAR_MAX_MB,
  isAllowedAvatarMime,
} from "@/lib/avatar";
import {
  PASSWORD_MAX_LENGTH,
  isPasswordAcceptable,
  passwordChecks,
  passwordStrength,
  userInitials,
} from "@/lib/profile";
import { profileService, type MyProfile } from "@/services/profile.service";

// ============================================================
// /admin/profile — Profil Saya (ADMIN, CASHIER, KITCHEN).
//
// Satu halaman, dua wajah:
//   • Kasir / Staf Dapur → penugasan, cabang, shift & absensi hari ini.
//   • Pemilik Usaha      → profil bisnis, alamat web toko, paket & tagihan.
//
// Semua bahasa memakai kalimat sehari-hari ("Kata sandi lama", "Foto profil")
// dan setiap endpoint hanya menyentuh akun milik sesi (tidak ada userId di
// URL maupun body).
// ============================================================

/** 6281234567890 → 0812 3456 7890 (hanya untuk tampilan). */
function displayPhone(phone: string | null): string {
  if (!phone) return "";
  const digits = phone.replace(/\D/g, "");
  const local = digits.startsWith("62") ? `0${digits.slice(2)}` : digits;
  if (local.length < 8) return local;
  return `${local.slice(0, 4)} ${local.slice(4, 8)} ${local.slice(8)}`.trim();
}

const jam = (iso: string | null): string =>
  iso
    ? new Date(iso).toLocaleTimeString("id-ID", {
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

/** Satu baris informasi ringkas (label kiri, nilai kanan). */
function InfoRow({
  icon: Icon,
  label,
  children,
}: {
  icon: typeof Store;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-[#F0EAE0] py-3 last:border-b-0 last:pb-0 first:pt-0">
      <span className="flex items-center gap-2 text-[13px] text-[#6E655D]">
        <Icon className="h-4 w-4 shrink-0 text-[#B08D57]" />
        {label}
      </span>
      <span className="min-w-0 text-right text-sm font-medium text-[#1F1B18]">
        {children}
      </span>
    </div>
  );
}

/** Tautan cepat bergaya kartu kecil. */
function QuickLink({
  href,
  icon: Icon,
  title,
  description,
}: {
  href: string;
  icon: typeof Store;
  title: string;
  description: string;
}) {
  return (
    <Link
      href={href}
      className="group flex items-center gap-3 rounded-xl border border-[#E6DFD3] bg-[#FBF9F5] px-3.5 py-3 transition-colors hover:border-[#C5A46D]/50 hover:bg-[#F4EFE6]"
    >
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#F4EFE6] text-[#B08D57] ring-1 ring-[#E6DFD3]">
        <Icon className="h-4 w-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-semibold text-[#1F1B18]">
          {title}
        </span>
        <span className="block text-[11px] leading-relaxed text-[#6E655D]">
          {description}
        </span>
      </span>
      <ArrowUpRight className="h-4 w-4 shrink-0 text-[#B08D57] opacity-60 transition-opacity group-hover:opacity-100" />
    </Link>
  );
}

export default function ProfilePage() {
  const [profile, setProfile] = useState<MyProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [imageBroken, setImageBroken] = useState(false);

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await profileService.getMine();
      setProfile(data);
      setName(data.user.name);
      setPhone(displayPhone(data.user.phone));
    } catch (error) {
      const message = (error as { response?: { data?: { message?: string } } })
        ?.response?.data?.message;
      toast.error(message || "Gagal memuat profil");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const isOwner = profile?.user.role === "ADMIN";
  const activeBranch =
    profile?.assignedBranches.find((b) => b.id === profile.activeBranchId) ??
    profile?.assignedBranches[0] ??
    null;

  const passwordStatus = useMemo(() => passwordChecks(newPassword), [newPassword]);
  const strength = useMemo(() => passwordStrength(newPassword), [newPassword]);
  const canSubmitPassword =
    Boolean(currentPassword) &&
    isPasswordAcceptable(newPassword) &&
    newPassword === confirmPassword &&
    !savingPassword;

  const strengthColor: Record<string, string> = {
    empty: "bg-[#E6DFD3]",
    weak: "bg-[#A8443E]",
    fair: "bg-[#A7761F]",
    good: "bg-[#4F6B49]",
    strong: "bg-[#2F4F34]",
  };

  const saveProfile = async () => {
    setSavingProfile(true);
    try {
      const updated = await profileService.update({ name, phone });
      setProfile((prev) =>
        prev
          ? {
              ...prev,
              user: {
                ...prev.user,
                name: updated.name,
                phone: updated.phone,
              },
            }
          : prev
      );
      setName(updated.name);
      setPhone(displayPhone(updated.phone));
      // Sidebar (kartu profil mini) membaca ulang /api/auth/session.
      window.dispatchEvent(new Event("profile:updated"));
      toast.success("Profil berhasil disimpan");
    } catch (error) {
      const message = (error as { response?: { data?: { message?: string } } })
        ?.response?.data?.message;
      toast.error(message || "Gagal menyimpan profil");
    } finally {
      setSavingProfile(false);
    }
  };

  const pickAvatar = () => fileInputRef.current?.click();

  const onAvatarSelected = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    if (!isAllowedAvatarMime(file.type)) {
      toast.error("Format foto harus PNG, JPG, atau WebP");
      return;
    }
    if (file.size > AVATAR_MAX_BYTES) {
      toast.error(`Ukuran foto maksimal ${AVATAR_MAX_MB} MB`);
      return;
    }

    setUploadingAvatar(true);
    try {
      const result = await profileService.uploadAvatar(file);
      setProfile((prev) =>
        prev
          ? { ...prev, user: { ...prev.user, avatarUrl: result.avatarUrl } }
          : prev
      );
      setImageBroken(false);
      window.dispatchEvent(new Event("profile:updated"));
      toast.success("Foto profil berhasil diperbarui");
    } catch (error) {
      const message = (error as { response?: { data?: { message?: string } } })
        ?.response?.data?.message;
      toast.error(message || "Gagal mengunggah foto profil");
    } finally {
      setUploadingAvatar(false);
    }
  };

  const removeAvatar = async () => {
    setUploadingAvatar(true);
    try {
      await profileService.removeAvatar();
      setProfile((prev) =>
        prev ? { ...prev, user: { ...prev.user, avatarUrl: null } } : prev
      );
      setImageBroken(false);
      window.dispatchEvent(new Event("profile:updated"));
      toast.success("Foto profil dihapus");
    } catch (error) {
      const message = (error as { response?: { data?: { message?: string } } })
        ?.response?.data?.message;
      toast.error(message || "Gagal menghapus foto profil");
    } finally {
      setUploadingAvatar(false);
    }
  };

  const submitPassword = async () => {
    if (newPassword !== confirmPassword) {
      toast.error("Konfirmasi kata sandi baru belum sama");
      return;
    }
    setSavingPassword(true);
    try {
      const result = await profileService.changePassword({
        currentPassword,
        newPassword,
        confirmPassword,
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      if (result.reauthenticated) {
        toast.success("Kata sandi berhasil diubah. Perangkat lain otomatis keluar.");
      } else {
        toast.success("Kata sandi diubah. Silakan masuk kembali.");
        window.setTimeout(() => void performLogout(), 1500);
      }
    } catch (error) {
      const message = (error as { response?: { data?: { message?: string } } })
        ?.response?.data?.message;
      toast.error(message || "Gagal mengubah kata sandi");
    } finally {
      setSavingPassword(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24 text-slate-400">
        <Loader2 className="h-6 w-6 animate-spin" />
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="space-y-6">
        <PageHeader
          eyebrow="Akun Saya"
          title="Profil Saya"
          description="Kami belum bisa memuat data profil Anda saat ini."
        />
        <SectionCard title="Coba lagi">
          <p className="text-sm text-[#6E655D]">
            Periksa koneksi internet Anda, lalu muat ulang halaman ini.
          </p>
          <Button className="mt-4" onClick={() => void load()}>
            Muat Ulang
          </Button>
        </SectionCard>
      </div>
    );
  }

  const { user, restaurant, staff } = profile;
  const showImage = Boolean(user.avatarUrl) && !imageBroken;

  return (
    <div className="space-y-6 sm:space-y-7">
      <PageHeader
        eyebrow="Akun Saya"
        title="Profil Saya"
        description="Atur nama, nomor WhatsApp, foto profil, dan kata sandi akun Anda. Perubahan di sini hanya berlaku untuk akun ini."
      />

      {/* ------------------------------------------------------------
          Kartu identitas — editorial, gelap, dengan inisial/foto besar.
      ------------------------------------------------------------ */}
      <section className="relative overflow-hidden rounded-2xl bg-[#231E1A] p-2 shadow-[0_24px_50px_-30px_rgba(35,30,26,0.7)] ring-1 ring-[#C5A46D]/25">
        <div
          aria-hidden
          className="pointer-events-none absolute -right-16 -top-24 h-64 w-64 rounded-full bg-[#C5A46D]/20 blur-3xl"
        />
        <div className="relative flex flex-col gap-5 rounded-[14px] border border-[#C5A46D]/20 p-5 sm:flex-row sm:items-center sm:p-7">
          <div className="relative shrink-0">
            {showImage ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={user.avatarUrl as string}
                alt={`Foto profil ${user.name}`}
                className="h-20 w-20 rounded-full border border-[#C5A46D]/50 object-cover sm:h-24 sm:w-24"
                onError={() => setImageBroken(true)}
              />
            ) : (
              <span className="grid h-20 w-20 place-items-center rounded-full border border-[#C5A46D]/40 bg-[#C5A46D]/10 font-serif text-3xl font-semibold text-[#E6D3B3] sm:h-24 sm:w-24 sm:text-4xl">
                {userInitials(user.name)}
              </span>
            )}
          </div>

          <div className="min-w-0 flex-1">
            <p className="eyebrow text-[#C5A46D]">Kartu Identitas</p>
            <h2 className="mt-2 font-serif text-3xl font-semibold leading-tight tracking-[-0.01em] text-[#FAF7F2] sm:text-4xl">
              {user.name}
            </h2>
            <p className="mt-1 break-all text-sm text-[#C9BFB4]">{user.email}</p>

            <div className="mt-4 flex flex-wrap items-center gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#C5A46D]/30 bg-[#C5A46D]/10 px-2.5 py-1 font-semibold text-[#E6D3B3]">
                <ShieldCheck className="h-3.5 w-3.5" />
                {user.roleLabel}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[#C9BFB4]">
                <CalendarCheck className="h-3.5 w-3.5" />
                Bergabung {formatTanggal(user.joinedAt)}
              </span>
              {!isOwner && activeBranch ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[#C9BFB4]">
                  <MapPin className="h-3.5 w-3.5" />
                  {activeBranch.name}
                </span>
              ) : null}
            </div>
          </div>
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-[1.15fr_0.85fr]">
        {/* ------------------------- Data diri ------------------------- */}
        <SectionCard
          title="Data Diri"
          description="Nama ini tampil di riwayat transaksi, absensi, dan aktivitas tim."
        >
          <div className="space-y-5">
            <div>
              <Label htmlFor="profile-name">Nama Lengkap</Label>
              <Input
                id="profile-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={80}
                placeholder="Contoh: Siti Rahmawati"
                className="mt-1.5"
              />
            </div>

            <div>
              <Label htmlFor="profile-phone">Nomor WhatsApp / HP</Label>
              <Input
                id="profile-phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                inputMode="tel"
                placeholder="0812 3456 7890"
                className="mt-1.5"
              />
              <p className="mt-1.5 text-[11px] leading-relaxed text-[#8B8175]">
                Boleh diawali 08… atau +62…. Dipakai untuk kontak darurat
                antar-staf, tidak ditampilkan ke pelanggan.
              </p>
            </div>

            <div className="rounded-xl border border-[#EFE8DC] bg-[#FBF9F5] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold text-[#1F1B18]">
                    Foto Profil
                  </p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-[#6E655D]">
                    PNG, JPG, atau WebP — maksimal {AVATAR_MAX_MB} MB. Tanpa
                    foto, kami tampilkan inisial nama Anda.
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={AVATAR_ALLOWED_MIME.join(",")}
                    className="hidden"
                    onChange={(e) => void onAvatarSelected(e)}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={pickAvatar}
                    disabled={uploadingAvatar}
                  >
                    {uploadingAvatar ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <Camera className="mr-2 h-4 w-4" />
                    )}
                    {user.avatarUrl ? "Ganti Foto" : "Pilih Foto"}
                  </Button>
                  {user.avatarUrl ? (
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => void removeAvatar()}
                      disabled={uploadingAvatar}
                      className="text-[#8E2E2B] hover:bg-[#FBECEB]"
                    >
                      <Trash2 className="mr-2 h-4 w-4" />
                      Hapus
                    </Button>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#F0EAE0] pt-4">
              <p className="text-[11px] text-[#8B8175]">
                Email dan peran akun hanya dapat diubah oleh pemilik usaha.
              </p>
              <Button onClick={() => void saveProfile()} disabled={savingProfile}>
                {savingProfile ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : null}
                Simpan Perubahan
              </Button>
            </div>
          </div>
        </SectionCard>

        {/* ------------- Informasi per peran (kanan) ------------- */}
        {isOwner ? (
          <SectionCard
            title="Profil Bisnis & Langganan"
            description="Ringkasan usaha yang Anda kelola dan paket yang sedang aktif."
          >
            <div>
              <InfoRow icon={Store} label="Nama Usaha">
                {restaurant?.name ?? "—"}
              </InfoRow>
              <InfoRow icon={ArrowUpRight} label="Alamat Web Toko">
                {restaurant?.storeUrl ? (
                  <a
                    href={restaurant.storeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="break-all text-[#8A6A35] underline decoration-[#C5A46D]/40 underline-offset-2"
                  >
                    {restaurant.storeUrl.replace(/^https?:\/\//, "")}
                  </a>
                ) : (
                  "—"
                )}
              </InfoRow>
              <InfoRow icon={MapPin} label="Cabang Aktif">
                {restaurant ? `${restaurant.activeBranchCount} cabang` : "—"}
              </InfoRow>
              <InfoRow icon={CreditCard} label="Paket Langganan">
                {restaurant ? (
                  <span className="inline-flex flex-wrap items-center justify-end gap-2">
                    {restaurant.planName}
                    <StatusBadge
                      label={restaurant.statusLabel}
                      tone={
                        restaurant.status === "ACTIVE"
                          ? "success"
                          : restaurant.status === "TRIAL"
                            ? "info"
                            : restaurant.status === "PAST_DUE"
                              ? "warning"
                              : "danger"
                      }
                    />
                  </span>
                ) : (
                  "—"
                )}
              </InfoRow>
              <InfoRow icon={CalendarCheck} label="Berlaku Sampai">
                {restaurant?.currentPeriodEnd ? (
                  <span>
                    {formatTanggal(restaurant.currentPeriodEnd)}
                    {typeof restaurant.daysRemaining === "number" ? (
                      <span className="ml-1 text-[11px] font-normal text-[#8B8175]">
                        ({restaurant.daysRemaining} hari lagi)
                      </span>
                    ) : null}
                  </span>
                ) : (
                  "—"
                )}
              </InfoRow>
            </div>

            <div className="mt-5 space-y-2">
              <QuickLink
                href="/admin/settings"
                icon={Store}
                title="Profil Usaha"
                description="Nama toko, alamat, logo, dan warna brand"
              />
              <QuickLink
                href="/admin/billing"
                icon={CreditCard}
                title="Paket & Tagihan"
                description="Lihat paket, tambah cabang, dan riwayat tagihan"
              />
            </div>
          </SectionCard>
        ) : (
          <SectionCard
            title="Penugasan & Kehadiran"
            description="Tempat Anda bertugas hari ini dan status absensinya."
          >
            <div>
              <InfoRow icon={Store} label="Toko / Restoran">
                {restaurant?.name ?? "—"}
              </InfoRow>
              <InfoRow icon={MapPin} label="Cabang Penugasan">
                {activeBranch ? (
                  <span>
                    {activeBranch.name}
                    <span className="ml-1 text-[11px] font-normal text-[#8B8175]">
                      ({activeBranch.code})
                    </span>
                  </span>
                ) : (
                  "Semua cabang"
                )}
              </InfoRow>
              <InfoRow icon={Clock} label="Shift Hari Ini">
                {staff?.openShift ? (
                  <span className="inline-flex flex-wrap items-center justify-end gap-2">
                    <StatusBadge label="Sedang Buka" tone="success" />
                    <span className="text-[11px] font-normal text-[#8B8175]">
                      sejak {jam(staff.openShift.openedAt)}
                    </span>
                  </span>
                ) : (
                  <StatusBadge label="Belum Buka Shift" tone="neutral" />
                )}
              </InfoRow>
              <InfoRow icon={CalendarCheck} label="Absensi Hari Ini">
                {staff?.todayAttendance ? (
                  <span className="inline-flex flex-wrap items-center justify-end gap-2">
                    <StatusBadge
                      label={staff.todayAttendance.statusLabel}
                      tone={
                        staff.todayAttendance.status === "PRESENT"
                          ? "success"
                          : staff.todayAttendance.status === "LATE"
                            ? "warning"
                            : staff.todayAttendance.status === "ABSENT"
                              ? "danger"
                              : "info"
                      }
                    />
                    <span className="text-[11px] font-normal text-[#8B8175]">
                      masuk {jam(staff.todayAttendance.clockInAt)}
                      {staff.todayAttendance.clockOutAt
                        ? ` · pulang ${jam(staff.todayAttendance.clockOutAt)}`
                        : ""}
                    </span>
                  </span>
                ) : (
                  <StatusBadge label="Belum Absen" tone="neutral" />
                )}
              </InfoRow>
            </div>

            <div className="mt-5 space-y-2">
              <QuickLink
                href="/admin/attendance"
                icon={CalendarCheck}
                title="Isi Absensi"
                description="Catat jam masuk dan jam pulang hari ini"
              />
              <QuickLink
                href="/admin/shifts"
                icon={Clock}
                title="Shift Kasir"
                description="Buka atau tutup shift dan lihat riwayatnya"
              />
            </div>
          </SectionCard>
        )}
      </div>

      {/* ---------------------- Ganti kata sandi ---------------------- */}
      <SectionCard
        title="Keamanan Akun"
        description="Ganti kata sandi secara berkala. Setelah diganti, perangkat lain yang masih masuk akan otomatis keluar."
      >
        <div className="grid gap-5 lg:grid-cols-3">
          <div>
            <Label htmlFor="current-password">Kata Sandi Lama</Label>
            <Input
              id="current-password"
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="mt-1.5"
            />
          </div>
          <div>
            <Label htmlFor="new-password">Kata Sandi Baru</Label>
            <Input
              id="new-password"
              type="password"
              autoComplete="new-password"
              value={newPassword}
              maxLength={PASSWORD_MAX_LENGTH}
              onChange={(e) => setNewPassword(e.target.value)}
              className="mt-1.5"
            />
          </div>
          <div>
            <Label htmlFor="confirm-password">Ulangi Kata Sandi Baru</Label>
            <Input
              id="confirm-password"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              maxLength={PASSWORD_MAX_LENGTH}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="mt-1.5"
            />
            {confirmPassword && confirmPassword !== newPassword ? (
              <p className="mt-1.5 text-[11px] text-[#8E2E2B]">
                Belum sama dengan kata sandi baru.
              </p>
            ) : null}
          </div>
        </div>

        <div className="mt-5 rounded-xl border border-[#EFE8DC] bg-[#FBF9F5] p-3.5">
          <div className="flex items-center justify-between gap-3">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#8B8175]">
              Kekuatan Kata Sandi
            </p>
            <p className="text-[11px] font-semibold text-[#574F48]">
              {strength.label}
            </p>
          </div>
          <div className="mt-2 flex gap-1">
            {[0, 1, 2, 3].map((index) => (
              <span
                key={index}
                className={`h-1.5 flex-1 rounded-full ${
                  index < strength.score
                    ? strengthColor[strength.level]
                    : "bg-[#E6DFD3]"
                }`}
              />
            ))}
          </div>
          <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5">
            {passwordStatus.map((check) => (
              <li
                key={check.label}
                className={`flex items-center gap-1.5 text-[11px] ${
                  check.ok ? "text-[#2F4F34]" : "text-[#8B8175]"
                }`}
              >
                <span
                  className={`grid h-3.5 w-3.5 place-items-center rounded-full ${
                    check.ok ? "bg-[#EEF3EC]" : "bg-[#F4EFE6]"
                  }`}
                >
                  {check.ok ? (
                    <Check className="h-2.5 w-2.5" />
                  ) : (
                    <span className="h-1 w-1 rounded-full bg-[#B6AC9D]" />
                  )}
                </span>
                {check.label}
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="flex items-center gap-1.5 text-[11px] text-[#8B8175]">
            <KeyRound className="h-3.5 w-3.5" />
            Kata sandi disimpan terenkripsi (bcrypt) — kami tidak pernah bisa
            membacanya.
          </p>
          <Button
            onClick={() => void submitPassword()}
            disabled={!canSubmitPassword}
          >
            {savingPassword ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : null}
            Simpan Kata Sandi
          </Button>
        </div>
      </SectionCard>

      <p className="pb-2 text-center text-[11px] text-[#9C9387]">
        Butuh bantuan? Hubungi pemilik usaha atau tim dukungan dari menu bantuan
        di sidebar.
      </p>
    </div>
  );
}
