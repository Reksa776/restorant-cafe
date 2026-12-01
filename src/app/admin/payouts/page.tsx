"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownToLine,
  Building2,
  CheckCircle2,
  Copy,
  CreditCard,
  Landmark,
  Loader2,
  Pencil,
  RefreshCw,
  ShieldCheck,
  TriangleAlert,
  UserRound,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  walletService,
  type WalletLedgerEntry,
  type WalletOverview,
  type WithdrawalRecord,
  type WithdrawalStatus,
} from "@/services/wallet.service";
import { cn } from "@/lib/utils";

// ============================================================
// REKENING & PENCAIRAN DANA — bahasa pemilik usaha, bukan bahasa bank.
//
// Tidak ada istilah teknis (Disbursement / Settlement Batch / Webhook /
// Payload / Gateway Reference). Pemilik hanya melihat:
//   - Saldo yang bisa dicairkan
//   - Rekening tujuan (seperti kartu ATM)
//   - Riwayat pencairan: nominal, biaya admin, dana diterima bersih, status
// ============================================================

const BANKS = [
  "BCA",
  "BRI",
  "Mandiri",
  "BNI",
  "BSI",
  "CIMB Niaga",
  "Permata",
  "Bank Jago",
  "SeaBank",
] as const;

const STATUS_META: Record<
  WithdrawalStatus,
  { label: string; className: string; dot: string }
> = {
  PENDING: {
    label: "Menunggu Diproses",
    className: "bg-amber-50 text-amber-800 ring-1 ring-amber-200",
    dot: "bg-amber-500",
  },
  PROCESSING: {
    label: "Sedang Diproses Bank",
    className: "bg-sky-50 text-sky-800 ring-1 ring-sky-200",
    dot: "bg-sky-500",
  },
  COMPLETED: {
    label: "Sudah Masuk Rekening",
    className: "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200",
    dot: "bg-emerald-500",
  },
  REJECTED: {
    label: "Gagal — Periksa Rekening",
    className: "bg-rose-50 text-rose-800 ring-1 ring-rose-200",
    dot: "bg-rose-500",
  },
};

const LEDGER_LABEL: Record<WalletLedgerEntry["type"], string> = {
  ORDER_CREDIT: "Pesanan masuk",
  PLATFORM_FEE: "Biaya layanan",
  WITHDRAWAL_HOLD: "Dana pencairan ditahan",
  WITHDRAWAL_RELEASE: "Dana pencairan dikembalikan",
  WITHDRAWAL_DISBURSED: "Dana sudah dicairkan",
  ADJUSTMENT: "Penyesuaian saldo",
};

function rupiah(value: number): string {
  return `Rp${Number(value || 0).toLocaleString("id-ID")}`;
}

function formatDateTime(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function errorMessage(error: unknown, fallback: string): string {
  return (
    (error as { response?: { data?: { message?: string } } })?.response?.data
      ?.message || fallback
  );
}

function StatusPill({ status }: { status: WithdrawalStatus }) {
  const meta = STATUS_META[status];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold",
        meta.className
      )}
    >
      <span className={cn("h-1.5 w-1.5 rounded-full", meta.dot)} />
      {meta.label}
    </span>
  );
}

export default function PayoutsPage() {
  const [data, setData] = useState<WalletOverview | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [editingBank, setEditingBank] = useState(false);

  const [ownerName, setOwnerName] = useState("");
  const [ownerNik, setOwnerNik] = useState("");
  const [ownerPhone, setOwnerPhone] = useState("");
  const [ownerAddress, setOwnerAddress] = useState("");

  const [bankName, setBankName] = useState<string>(BANKS[0]);
  const [accountNumber, setAccountNumber] = useState("");
  const [accountHolder, setAccountHolder] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);

  const [amount, setAmount] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const bankSectionRef = useRef<HTMLDivElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const overview = await walletService.getOverview();
      setData(overview);
      setOwnerName(overview.wallet.ownerFullName ?? "");
      setOwnerNik(overview.wallet.ownerNik ?? "");
      setOwnerPhone(overview.wallet.ownerPhone ?? "");
      setOwnerAddress(overview.wallet.ownerAddress ?? "");
      if (overview.wallet.bankName) {
        setBankName(overview.wallet.bankName);
        setAccountNumber(overview.wallet.bankAccountNumber ?? "");
        setAccountHolder(overview.wallet.bankAccountHolder ?? "");
      }
    } catch (error) {
      toast.error(errorMessage(error, "Gagal memuat saldo"));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const wallet = data?.wallet;
  const config = data?.config;
  const isProfileComplete = Boolean(wallet?.profileComplete);
  const hasBank = Boolean(
    wallet?.bankName && wallet?.bankAccountNumber && wallet?.bankAccountHolder
  );

  const numericAmount = useMemo(() => {
    const parsed = Number(amount);
    return Number.isFinite(parsed) ? Math.floor(parsed) : 0;
  }, [amount]);

  const netEstimate = config
    ? Math.max(0, numericAmount - config.payoutFlatFee)
    : 0;

  const canSaveProfile =
    ownerName.trim().length >= 3 &&
    ownerNik.replace(/\D/g, "").length === 16 &&
    ownerPhone.replace(/\D/g, "").length >= 9 &&
    ownerAddress.trim().length >= 5 &&
    accountNumber.replace(/\D/g, "").length >= 6 &&
    accountHolder.trim().length >= 3;

  const goToBankForm = () => {
    setEditingBank(true);
    bankSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const saveProfile = async () => {
    setSavingProfile(true);
    try {
      await walletService.updateProfile({
        ownerFullName: ownerName,
        ownerNik,
        ownerPhone,
        ownerAddress,
        bankName,
        bankAccountNumber: accountNumber,
        bankAccountHolder: accountHolder,
      });
      toast.success("Rekening tujuan berhasil disimpan");
      setEditingBank(false);
      await load();
    } catch (error) {
      toast.error(errorMessage(error, "Gagal menyimpan rekening"));
    } finally {
      setSavingProfile(false);
    }
  };

  const withdraw = async () => {
    if (!config) return;
    if (!isProfileComplete) {
      toast.error("Lengkapi rekening tujuan terlebih dahulu.");
      goToBankForm();
      return;
    }
    if (numericAmount < config.minWithdrawal) {
      toast.error(`Minimal pencairan ${rupiah(config.minWithdrawal)}`);
      return;
    }
    if (numericAmount > (wallet?.availableBalance ?? 0)) {
      toast.error("Nominal melebihi saldo yang bisa dicairkan");
      return;
    }

    setSubmitting(true);
    try {
      const result = await walletService.withdraw(numericAmount);
      if (result.disbursement.success) {
        toast.success(
          `Pencairan ${rupiah(result.withdrawal.netAmount)} sedang dikirim ke ${result.withdrawal.bankName} ${result.withdrawal.bankAccountNumber}`
        );
      } else {
        toast.warning(
          "Pengajuan pencairan sudah dicatat. Dana akan masuk ke rekening Anda setelah diproses bank."
        );
      }
      setAmount("");
      await load();
    } catch (error) {
      toast.error(errorMessage(error, "Gagal mengajukan pencairan"));
    } finally {
      setSubmitting(false);
    }
  };

  const copyAccount = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success("Nomor rekening disalin");
    } catch {
      toast.error("Gagal menyalin nomor rekening");
    }
  };

  if (isLoading) {
    return (
      <div className="flex h-64 items-center justify-center text-muted-foreground">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" />
        Memuat saldo…
      </div>
    );
  }

  if (!data || !wallet || !config) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
          <p className="text-sm text-muted-foreground">
            Saldo belum bisa dimuat.
          </p>
          <Button variant="outline" onClick={() => void load()}>
            <RefreshCw className="mr-2 h-4 w-4" />
            Coba lagi
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-serif text-3xl font-semibold tracking-[-0.02em] text-[#1F1B18] sm:text-4xl">
            Rekening &amp; Pencairan Dana
          </h1>
          <span
            aria-hidden
            className="mt-3 block h-px w-16 bg-gradient-to-r from-[#C5A46D]/80 to-transparent"
          />
          <p className="mt-1 text-sm text-muted-foreground">
            Uang dari penjualan online bisa Anda cairkan sendiri ke rekening
            bank kapan saja.
          </p>
        </div>
        <Button variant="outline" onClick={() => void load()}>
          <RefreshCw className="mr-2 h-4 w-4" />
          Muat ulang
        </Button>
      </div>

      {/* ===== Kartu saldo utama ===== */}
      <div className="relative overflow-hidden rounded-2xl bg-[#231E1A] p-6 text-[#FAF7F2] shadow-[0_24px_50px_-30px_rgba(35,30,26,0.7)] ring-1 ring-[#C5A46D]/30">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <p className="eyebrow flex items-center gap-2 text-[#C5A46D]">
              <Wallet className="h-3.5 w-3.5" />
              Saldo Siap Dicairkan
            </p>
            <p className="display-number mt-3 text-4xl text-[#FAF7F2] sm:text-5xl">
              {rupiah(wallet.availableBalance)}
            </p>
            <p className="mt-2 text-sm leading-relaxed text-[#C9BFB4]">
              {wallet.pendingBalance > 0
                ? `${rupiah(wallet.pendingBalance)} masih dalam proses pengiriman`
                : "Seluruh saldo bisa dicairkan sekarang"}
            </p>

            <div className="mt-4 flex flex-wrap gap-x-6 gap-y-1 text-xs text-[#B3A79A]">
              <span>Total pendapatan bersih: {rupiah(wallet.totalEarned)}</span>
              <span>Sudah dicairkan: {rupiah(wallet.totalWithdrawn)}</span>
            </div>

            <div className="mt-5 rounded-lg border border-[#C5A46D]/20 bg-white/[0.04] p-3.5 text-sm">
              <p className="flex items-center gap-2 font-medium">
                <CreditCard className="h-4 w-4" />
                Rekening tujuan
              </p>
              {hasBank ? (
                <p className="mt-1 text-[#F4EFE6]">
                  {wallet.bankName} · {wallet.bankAccountNumber} · a.n.{" "}
                  {wallet.bankAccountHolder}
                </p>
              ) : (
                <p className="mt-1 text-[#E0C088]">
                  Belum ada rekening. Atur dulu di bagian Rekening Bank Tujuan.
                </p>
              )}
            </div>
          </div>

          {/* Form pencairan */}
          <div className="w-full max-w-sm rounded-xl border border-[#E6DFD3] bg-[#FFFDF9] p-4 text-[#1F1B18] shadow-[0_10px_30px_-24px_rgba(35,30,26,0.6)]">
            <p className="text-sm font-semibold">Ajukan Pencairan Dana</p>
            <div className="mt-3 space-y-2">
              <Label htmlFor="amount" className="text-xs text-slate-500">
                Nominal yang ingin dicairkan
              </Label>
              <Input
                id="amount"
                ref={amountRef}
                type="number"
                inputMode="numeric"
                min={0}
                step={1000}
                placeholder={`Minimal ${rupiah(config.minWithdrawal)}`}
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                className="h-11 text-lg font-semibold"
                disabled={!isProfileComplete}
              />
            </div>

            <div className="mt-2 flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setAmount(String(Math.floor(wallet.availableBalance / 2)))
                }
                disabled={
                  !isProfileComplete ||
                  wallet.availableBalance < config.minWithdrawal * 2
                }
              >
                50%
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setAmount(String(wallet.availableBalance))}
                disabled={
                  !isProfileComplete || wallet.availableBalance < config.minWithdrawal
                }
              >
                Semua saldo
              </Button>
            </div>

            <div className="mt-3 space-y-1 rounded-lg bg-slate-50 p-3 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-500">Nominal diajukan</span>
                <span className="font-medium">{rupiah(numericAmount)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Biaya admin</span>
                <span className="font-medium">−{rupiah(config.payoutFlatFee)}</span>
              </div>
              <div className="flex justify-between border-t border-slate-200 pt-1">
                <span className="font-medium text-slate-700">Dana diterima bersih</span>
                <span className="font-bold text-emerald-700">{rupiah(netEstimate)}</span>
              </div>
            </div>

            <Button
              className="mt-3 h-11 w-full"
              onClick={() => void withdraw()}
              disabled={
                submitting ||
                !isProfileComplete ||
                numericAmount < config.minWithdrawal ||
                numericAmount > wallet.availableBalance
              }
            >
              {submitting ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <ArrowDownToLine className="mr-2 h-4 w-4" />
              )}
              Ajukan Pencairan Dana
            </Button>

            {!isProfileComplete && (
              <button
                type="button"
                onClick={goToBankForm}
                className="mt-2 flex w-full items-start gap-1.5 text-left text-xs text-amber-700 hover:underline"
              >
                <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                Rekening belum lengkap. Klik untuk melengkapi.
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ===== 1. Rekening Bank Tujuan ===== */}
      <div ref={bankSectionRef} className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold">Rekening Bank Tujuan</h2>
            <p className="text-sm text-muted-foreground">
              Dana pencairan hanya dikirim ke rekening ini.
            </p>
          </div>
          {isProfileComplete && !editingBank && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200">
              <ShieldCheck className="h-3.5 w-3.5" />
              Rekening Terverifikasi
            </span>
          )}
        </div>

        <div className="grid gap-6 lg:grid-cols-5">
          {/* Kartu rekening seperti ATM */}
          <div className="lg:col-span-2">
            <div className="relative h-52 w-full overflow-hidden rounded-2xl bg-gradient-to-br from-slate-800 via-slate-900 to-gray-950 p-5 text-white shadow-lg">
              <div className="absolute -right-8 -top-10 h-40 w-40 rounded-full bg-white/5" />
              <div className="absolute -bottom-12 -left-6 h-36 w-36 rounded-full bg-white/5" />
              <div className="relative flex h-full flex-col justify-between">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="text-[11px] uppercase tracking-widest text-white/60">
                      Rekening Pencairan
                    </p>
                    <p className="mt-1 text-xl font-semibold">
                      {hasBank ? wallet.bankName : "Belum diatur"}
                    </p>
                  </div>
                  <Landmark className="h-7 w-7 text-white/70" />
                </div>

                <div>
                  <p className="font-mono text-lg tracking-[0.2em]">
                    {wallet.bankAccountNumber
                      ? wallet.bankAccountNumber.replace(/(\d{4})(?=\d)/g, "$1 ")
                      : "•••• •••• ••••"}
                  </p>
                  <div className="mt-3 flex items-end justify-between">
                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-white/50">
                        Nama Pemilik Rekening
                      </p>
                      <p className="text-sm font-medium">
                        {wallet.bankAccountHolder || "—"}
                      </p>
                    </div>
                    {hasBank && (
                      <button
                        type="button"
                        onClick={() => void copyAccount(wallet.bankAccountNumber ?? "")}
                        className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-1 text-[11px] font-medium hover:bg-white/20"
                      >
                        <Copy className="h-3 w-3" />
                        Salin
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <Button
              variant="outline"
              className="mt-3 w-full"
              onClick={() => setEditingBank((v) => !v)}
            >
              <Pencil className="mr-2 h-4 w-4" />
              {editingBank ? "Tutup Form Rekening" : "Ubah Rekening"}
            </Button>
          </div>

          {/* Form rekening */}
          <div className="lg:col-span-3">
            {!editingBank ? (
              <Card>
                <CardContent className="space-y-3 pt-6 text-sm">
                  <div className="flex justify-between border-b border-slate-100 pb-2">
                    <span className="text-slate-500">Nama bank</span>
                    <span className="font-medium">{wallet.bankName || "—"}</span>
                  </div>
                  <div className="flex justify-between border-b border-slate-100 pb-2">
                    <span className="text-slate-500">Nomor rekening</span>
                    <span className="font-mono font-medium">
                      {wallet.bankAccountNumber || "—"}
                    </span>
                  </div>
                  <div className="flex justify-between border-b border-slate-100 pb-2">
                    <span className="text-slate-500">Nama pemilik rekening</span>
                    <span className="font-medium">{wallet.bankAccountHolder || "—"}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Nama pemilik usaha (sesuai KTP)</span>
                    <span className="font-medium">{wallet.ownerFullName || "—"}</span>
                  </div>
                  {!isProfileComplete && (
                    <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 ring-1 ring-amber-200">
                      Lengkapi data pemilik (nama, KTP 16 digit, WhatsApp, alamat)
                      dan rekening agar pencairan bisa dilakukan.
                    </p>
                  )}
                </CardContent>
              </Card>
            ) : (
              <Card>
                <CardHeader className="border-b pb-3">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <UserRound className="h-4 w-4 text-muted-foreground" />
                    Ubah Rekening &amp; Data Pemilik
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4 pt-4">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="grid gap-1.5">
                      <Label htmlFor="ownerName">Nama Lengkap sesuai KTP</Label>
                      <Input
                        id="ownerName"
                        placeholder="Contoh: Budi Santoso"
                        value={ownerName}
                        onChange={(event) => setOwnerName(event.target.value)}
                      />
                    </div>
                    <div className="grid gap-1.5">
                      <Label htmlFor="ownerNik">Nomor KTP (16 digit)</Label>
                      <Input
                        id="ownerNik"
                        inputMode="numeric"
                        maxLength={16}
                        placeholder="16 digit angka"
                        value={ownerNik}
                        onChange={(event) => setOwnerNik(event.target.value)}
                        className="font-mono"
                      />
                    </div>
                    <div className="grid gap-1.5">
                      <Label htmlFor="ownerPhone">Nomor WhatsApp</Label>
                      <Input
                        id="ownerPhone"
                        inputMode="tel"
                        placeholder="081234567890"
                        value={ownerPhone}
                        onChange={(event) => setOwnerPhone(event.target.value)}
                      />
                    </div>
                    <div className="grid gap-1.5">
                      <Label htmlFor="ownerAddress">Alamat Domisili</Label>
                      <Input
                        id="ownerAddress"
                        placeholder="Alamat sesuai KTP"
                        value={ownerAddress}
                        onChange={(event) => setOwnerAddress(event.target.value)}
                      />
                    </div>
                  </div>

                  <div className="h-px bg-slate-100" />

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="grid gap-1.5">
                      <Label htmlFor="bankName">Bank</Label>
                      <select
                        id="bankName"
                        value={bankName}
                        onChange={(event) => setBankName(event.target.value)}
                        className="h-10 w-full rounded-lg border border-input bg-transparent px-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        {BANKS.map((bank) => (
                          <option key={bank} value={bank}>
                            {bank}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="grid gap-1.5">
                      <Label htmlFor="accountNumber">Nomor Rekening</Label>
                      <Input
                        id="accountNumber"
                        inputMode="numeric"
                        placeholder="1234567890"
                        value={accountNumber}
                        onChange={(event) => setAccountNumber(event.target.value)}
                      />
                    </div>
                    <div className="grid gap-1.5 sm:col-span-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Label htmlFor="accountHolder">Nama Pemilik Rekening</Label>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          disabled={ownerName.trim().length < 3}
                          onClick={() => setAccountHolder(ownerName.trim())}
                        >
                          <Copy className="mr-1.5 h-3.5 w-3.5" />
                          Samakan dengan Nama KTP
                        </Button>
                      </div>
                      <Input
                        id="accountHolder"
                        placeholder="Sesuai buku tabungan"
                        value={accountHolder}
                        onChange={(event) => setAccountHolder(event.target.value)}
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
                    <Button
                      onClick={() => void saveProfile()}
                      disabled={savingProfile || !canSaveProfile}
                    >
                      {savingProfile && (
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      )}
                      Simpan Rekening
                    </Button>
                    <Button variant="ghost" onClick={() => setEditingBank(false)}>
                      Batal
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      </div>

      {/* ===== 2. Riwayat Pencairan ===== */}
      <Card>
        <CardHeader className="border-b">
          <CardTitle className="flex items-center gap-2 text-base">
            <Building2 className="h-4 w-4 text-muted-foreground" />
            Riwayat Pencairan Dana ke Rekening
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-0">
          {data.withdrawals.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-10 text-center">
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-400">
                <Landmark className="h-5 w-5" />
              </span>
              <p className="text-sm font-medium text-slate-900">Belum ada pencairan</p>
              <p className="max-w-sm text-xs text-muted-foreground">
                Setiap pencairan akan tampil di sini lengkap dengan biaya admin,
                dana diterima bersih, dan statusnya.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Tanggal Pengajuan</TableHead>
                    <TableHead className="text-right">Nominal Dicairkan</TableHead>
                    <TableHead className="text-right">Biaya Admin</TableHead>
                    <TableHead className="text-right">Dana Diterima Bersih</TableHead>
                    <TableHead>Rekening Tujuan</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.withdrawals.map((item: WithdrawalRecord) => (
                    <TableRow key={item.id}>
                      <TableCell className="whitespace-nowrap text-xs text-slate-500">
                        {formatDateTime(item.createdAt)}
                        <span className="mt-0.5 block font-mono text-[10px] text-slate-400">
                          {item.withdrawalCode}
                        </span>
                      </TableCell>
                      <TableCell className="text-right font-medium tabular-nums">
                        {rupiah(item.amount)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-slate-500">
                        {item.feeAmount > 0 ? `−${rupiah(item.feeAmount)}` : "—"}
                      </TableCell>
                      <TableCell className="text-right font-bold tabular-nums text-emerald-700">
                        {rupiah(item.netAmount)}
                      </TableCell>
                      <TableCell className="text-sm text-slate-600">
                        <p className="font-medium">
                          {item.bankName} · {item.bankAccountNumber}
                        </p>
                        <p className="text-xs text-slate-400">
                          a.n. {item.bankAccountHolder}
                        </p>
                      </TableCell>
                      <TableCell>
                        <StatusPill status={item.status} />
                        {item.status === "REJECTED" && item.rejectionReason && (
                          <p className="mt-1 max-w-[200px] text-[11px] text-rose-700">
                            {item.rejectionReason}
                          </p>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Riwayat saldo (sederhana, tanpa istilah teknis) */}
      <Card>
        <CardHeader className="border-b">
          <CardTitle className="flex items-center gap-2 text-base">
            <CheckCircle2 className="h-4 w-4 text-muted-foreground" />
            Uang Masuk &amp; Keluar dari Saldo
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-0">
          {data.ledger.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              Belum ada pergerakan saldo.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {data.ledger.map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-start justify-between gap-3 py-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900">
                      {LEDGER_LABEL[entry.type]}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {entry.description}
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      {formatDateTime(entry.createdAt)}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p
                      className={cn(
                        "text-sm font-bold",
                        entry.amount >= 0 ? "text-emerald-600" : "text-slate-600"
                      )}
                    >
                      {entry.amount >= 0 ? "+" : "−"}
                      {rupiah(Math.abs(entry.amount))}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      saldo menjadi {rupiah(entry.balanceAfter)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
