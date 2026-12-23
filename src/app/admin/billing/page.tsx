"use client";

import { PageHeader } from "@/components/ui/saas-surface";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  CreditCard,
  Loader2,
  Sparkles,
  Store,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { computeBranchCharges } from "@/lib/branch-billing";
import {
  hasPendingInvoice,
  resolveDuitkuReference,
} from "@/lib/payment-ui";
import { DuitkuPaymentDialog } from "@/components/payment/duitku-payment-dialog";
import {
  billingService,
  type BillingCycleCode,
  type BillingInvoice,
  type BillingOverview,
  type PlanCode,
} from "@/services/billing.service";

// ============================================================
// /admin/billing — SaaS plan, branch add-ons and invoices.
//
// Every amount shown here is a PREVIEW; the server recomputes it from
// PLAN_CATALOG when the invoice is created (a client price is never trusted).
// ============================================================

const UPGRADE_PLANS: PlanCode[] = ["BASIC", "PRO", "ENTERPRISE"];

const SUBSCRIPTION_STATUS_LABEL: Record<string, string> = {
  TRIAL: "Free Trial",
  ACTIVE: "Aktif",
  PAST_DUE: "Menunggu Pembayaran",
  CANCELLED: "Dibatalkan",
  EXPIRED: "Berakhir",
};

const INVOICE_STATUS_LABEL: Record<string, string> = {
  PENDING: "Menunggu",
  PAID: "Lunas",
  EXPIRED: "Kedaluwarsa",
  FAILED: "Gagal",
};

const INVOICE_TYPE_LABEL: Record<string, string> = {
  PLAN_UPGRADE: "Upgrade Paket",
  BRANCH_ADDON: "Add-On Cabang",
  RENEWAL: "Perpanjangan",
};

function formatRupiah(value: number): string {
  return `Rp${Number(value || 0).toLocaleString("id-ID")}`;
}

function formatDate(value: string | null): string {
  if (!value) return "-";
  return new Date(value).toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function Stat({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
      <p className="text-[11px] uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-0.5 text-lg font-bold text-slate-900">{value}</p>
      {hint && <p className="text-[11px] text-slate-500">{hint}</p>}
    </div>
  );
}

export default function BillingPage() {
  const [data, setData] = useState<BillingOverview | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [cycle, setCycle] = useState<BillingCycleCode>("MONTHLY");
  const [addonQty, setAddonQty] = useState(1);
  const [busy, setBusy] = useState<string | null>(null);
  const [highlightInvoice, setHighlightInvoice] = useState<string | null>(null);
  const [payInvoice, setPayInvoice] = useState<BillingInvoice | null>(null);
  const pollingRef = useRef(false);
  const livePayInvoice = payInvoice
    ? (data?.invoices.find((invoice) => invoice.id === payInvoice.id) ??
      payInvoice)
    : null;

  const load = useCallback(async () => {
    try {
      const overview = await billingService.getOverview();
      setData(overview);
      setCycle(overview.subscription.billingCycle);
    } catch (error) {
      const message =
        (error as { response?: { data?: { message?: string } } })?.response?.data
          ?.message || "Gagal memuat data billing";
      toast.error(message);
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Deferred initial load (setState happens in the async continuation, never
  // synchronously in the effect body). The gateway return URL carries
  // `?invoice=<invoiceNumber>` (or merchantOrderId/reference) so the page
  // refreshes and highlights the invoice the customer just paid.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      await Promise.resolve();
      if (cancelled) return;
      try {
        const params = new URLSearchParams(window.location.search);
        const invoiceRef =
          params.get("invoice") ||
          params.get("merchantOrderId") ||
          params.get("reference");
        if (invoiceRef) setHighlightInvoice(invoiceRef);
      } catch {
        // URL parsing unavailable — skip highlighting.
      }
      void load();
    })();
    return () => {
      cancelled = true;
    };
  }, [load]);

  // Fallback status polling: refresh the overview every 5s while any invoice
  // is still PENDING (covers a delayed or missed gateway webhook), and
  // refresh again when the tab regains focus after returning from Duitku.
  const pending = data ? hasPendingInvoice(data.invoices) : false;
  useEffect(() => {
    if (!pending) return;
    const interval = setInterval(() => {
      if (pollingRef.current) return;
      pollingRef.current = true;
      void load().finally(() => {
        pollingRef.current = false;
      });
    }, 5000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [pending, load]);

  const handleCheckout = async (
    planCode: PlanCode,
    type: "PLAN_UPGRADE" | "BRANCH_ADDON",
    qty?: number
  ) => {
    const key = type === "BRANCH_ADDON" ? `addon-${qty}` : `plan-${planCode}`;
    setBusy(key);
    try {
      const result = await billingService.checkout({
        type,
        planCode,
        billingCycle: cycle,
        addonBranchesQty: type === "BRANCH_ADDON" ? qty : undefined,
      });

      const hostedUrl =
        result.invoice.paymentUrl &&
        /^https?:\/\//i.test(result.invoice.paymentUrl)
          ? result.invoice.paymentUrl
          : null;
      if (result.paymentMode === "MOCK") {
        toast.success(
          "Mode simulasi: invoice dibuat. Klik 'Simulasi Lunas' pada riwayat invoice."
        );
      } else if (!hostedUrl) {
        toast.error(
          `Gateway ${
            result.paymentMode === "DUITKU" ? "Duitku" : "iPaymu"
          } tidak mengembalikan URL pembayaran. Periksa kredensial dan konfigurasi gateway.`
        );
      } else {
        setPayInvoice(result.invoice);
        toast.success("Invoice dibuat. Selesaikan pembayaran di dialog.");
      }
      await load();
    } catch (error) {
      const message =
        (error as { response?: { data?: { message?: string } } })?.response?.data
          ?.message || "Gagal membuat tagihan";
      toast.error(message);
    } finally {
      setBusy(null);
    }
  };

  const handleConfirmMock = async (invoice: BillingInvoice) => {
    setBusy(`confirm-${invoice.id}`);
    try {
      await billingService.confirmMock(invoice.id);
      toast.success("Invoice lunas — paket langganan diperbarui.");
      await load();
    } catch (error) {
      const message =
        (error as { response?: { data?: { message?: string } } })?.response?.data
          ?.message || "Gagal mengonfirmasi invoice";
      toast.error(message);
    } finally {
      setBusy(null);
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-24 text-slate-400">
        <Loader2 className="h-6 w-6 animate-spin" />
      </div>
    );
  }

  if (!data) {
    return (
      <PageHeader
        title="Paket & Tagihan"
        description="Data paket tidak dapat dimuat. Muat ulang halaman ini."
      />
    );
  }

  const { subscription, usage } = data;
  const checkoutMode = data.checkoutMode;
  const currentPlan = data.catalog.find((p) => p.code === subscription.planCode);
  const isMock = data.paymentMode === "MOCK";
  // The SERVER decides this (flag + gateway environment + role policy).
  const canConfirmMock = data.simulation.tenantCanConfirm;
  // Every extra branch costs exactly 1× the ACTIVE plan price of the cycle
  // (never the strike price). Preview only: the server recomputes it.
  const addonUnitPrice =
    cycle === "YEARLY"
      ? (currentPlan?.yearlyPrice ?? 0)
      : (currentPlan?.monthlyPrice ?? 0);
  const branchBilling = data.branchBilling;
  const branchPreview = computeBranchCharges({
    includedBranches: branchBilling?.includedBranches ?? 1,
    billableBranchCount:
      branchBilling?.billableBranchCount ?? usage.branches.used,
    unitPlanPrice: addonUnitPrice,
  });

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Pengaturan Toko"
        title="Paket & Tagihan"
        description="Kelola paket langganan, jumlah cabang, dan riwayat tagihan toko Anda."
      />

      {/* ===== Status paket aktif ===== */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Sparkles className="h-5 w-5" /> Paket Aktif
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-2xl font-bold">{subscription.planName}</span>
            <Badge
              className={
                subscription.status === "ACTIVE" || subscription.status === "TRIAL"
                  ? "bg-emerald-100 text-emerald-800"
                  : "bg-amber-100 text-amber-800"
              }
            >
              {SUBSCRIPTION_STATUS_LABEL[subscription.status] ??
                subscription.status}
            </Badge>
            <span className="text-sm text-slate-500">
              {subscription.billingCycle === "YEARLY" ? "Tahunan" : "Bulanan"}
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <Stat
              label="Sisa masa aktif"
              value={`${subscription.daysRemaining} hari`}
              hint={`Berakhir ${formatDate(subscription.currentPeriodEnd)}`}
            />
            <Stat
              label="Kuota cabang"
              value={`${usage.branches.used} / ${usage.branches.limit} cabang`}
              hint={
                usage.branches.extra > 0
                  ? `Termasuk ${usage.branches.extra} add-on`
                  : "1 cabang utama"
              }
            />
            <Stat
              label="Transaksi bulan ini"
              value={
                usage.transactions.limit
                  ? `${usage.transactions.used} / ${usage.transactions.limit}`
                  : `${usage.transactions.used}`
              }
              hint={
                usage.transactions.limit
                  ? "Batas paket Starter"
                  : "Unlimited"
              }
            />
          </div>

          <p className="flex items-center gap-1.5 text-xs text-slate-500">
            <Users className="h-3.5 w-3.5" />
            Staf terpakai: {usage.staff.used}
            {usage.staff.limit ? ` / ${usage.staff.limit}` : " (unlimited)"}
          </p>

          {subscription.inGrace && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Masa aktif paket sudah berakhir, tetapi Anda masih dalam masa
              tenggang {subscription.gracePeriodDays} hari sampai{" "}
              <strong>{formatDate(subscription.graceEndsAt)}</strong>. Setelah
              itu paket otomatis turun ke Starter (data tidak dihapus).
            </p>
          )}

          {subscription.status === "EXPIRED" && (
            <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              Masa langganan telah berakhir. Akun dibatasi ke paket Starter;
              seluruh data transaksi, stok, dan laporan tetap tersimpan aman.
              Pilih paket di bawah untuk mengaktifkan kembali fitur berbayar.
            </p>
          )}

          <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
            <strong>Jadwal perubahan paket:</strong> upgrade aktif segera setelah
            invoice lunas. Tidak ada proration otomatis. Downgrade ke paket
            Starter hanya terjadi setelah masa aktif + masa tenggang berakhir
            tanpa pembayaran.
          </p>

          {isMock && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Mode simulasi pembayaran aktif (kredensial gateway SaaS belum
              diset).{" "}
              {data.simulation.enabled
                ? "Invoice simulasi dapat diselesaikan dengan tombol “Simulasi Lunas” pada staging."
                : "Settlement simulasi dinonaktifkan karena SAAS_ALLOW_MOCK_BILLING bukan true."}
            </p>
          )}
        </CardContent>
      </Card>

      {/* ===== Upgrade paket ===== */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-bold">Upgrade Paket</h2>
        <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1">
          <button
            type="button"
            onClick={() => setCycle("MONTHLY")}
            className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
              cycle === "MONTHLY"
                ? "bg-brand-primary text-brand-primary-foreground"
                : "text-slate-600 hover:bg-slate-50"
            }`}
          >
            Bulanan
          </button>
          <button
            type="button"
            onClick={() => setCycle("YEARLY")}
            className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
              cycle === "YEARLY"
                ? "bg-brand-primary text-brand-primary-foreground"
                : "text-slate-600 hover:bg-slate-50"
            }`}
          >
            Tahunan
            <span className="ml-1 text-[10px] opacity-80">(Hemat 2 bulan)</span>
          </button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {data.catalog
          .filter((plan) => UPGRADE_PLANS.includes(plan.code))
          .map((plan) => {
            const price =
              cycle === "YEARLY" ? plan.yearlyPrice : plan.monthlyPrice;
            const isCurrent =
              subscription.planCode === plan.code &&
              subscription.status !== "EXPIRED";
            const currentIndex = data.catalog.findIndex(
              (p) => p.code === subscription.planCode
            );
            const targetIndex = data.catalog.findIndex(
              (p) => p.code === plan.code
            );
            const isDowngrade =
              targetIndex < currentIndex &&
              subscription.status !== "EXPIRED" &&
              subscription.status !== "CANCELLED";
            const busyKey = `plan-${plan.code}`;

            return (
              <Card
                key={plan.code}
                className={
                  plan.code === "PRO" ? "border-2 border-brand-primary" : ""
                }
              >
                <CardHeader>
                  <CardTitle className="flex items-center justify-between gap-2">
                    <span>{plan.name}</span>
                    {plan.code === "PRO" && (
                      <Badge className="bg-brand-primary text-brand-primary-foreground">
                        Best Value
                      </Badge>
                    )}
                  </CardTitle>
                  <p className="text-xs text-slate-500">{plan.tagline}</p>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <span className="text-2xl font-bold">
                      {formatRupiah(price)}
                    </span>
                    <span className="text-sm text-slate-500">
                      /{cycle === "YEARLY" ? "tahun" : "bulan"}
                    </span>
                    {cycle === "YEARLY" && plan.monthlyPrice > 0 && (
                      <p className="text-[11px] text-emerald-600">
                        Setara {formatRupiah(Math.round(plan.yearlyPrice / 12))}
                        /bulan
                      </p>
                    )}
                  </div>

                  <ul className="space-y-1.5">
                    {plan.highlights.map((item) => (
                      <li
                        key={item}
                        className="flex items-start gap-1.5 text-xs text-slate-600"
                      >
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                        {item}
                      </li>
                    ))}
                  </ul>

                  <Button
                    type="button"
                    className="w-full"
                    variant={plan.code === "PRO" ? "default" : "outline"}
                    disabled={isCurrent || isDowngrade || busy !== null}
                    onClick={() => handleCheckout(plan.code, "PLAN_UPGRADE")}
                  >
                    {busy === busyKey ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : isCurrent ? (
                      "Paket Aktif"
                    ) : isDowngrade ? (
                      "Downgrade tidak tersedia"
                    ) : (
                      `Upgrade ke ${plan.name}`
                    )}
                  </Button>
                </CardContent>
              </Card>
            );
          })}
      </div>

      {/* ===== Add-On Cabang ===== */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Store className="h-5 w-5" /> Cabang Tambahan (1× Harga Paket)
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Rincian berulang: paket utama + cabang tambahan × harga paket. */}
          <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50/60 p-3 text-sm">
            <div className="flex justify-between gap-3">
              <span className="text-slate-600">
                Paket utama ({subscription.planName})
              </span>
              <span className="font-semibold">
                {formatRupiah(branchPreview.baseAmount)}
              </span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-slate-600">
                {branchPreview.extraBranches} cabang tambahan ×{" "}
                {formatRupiah(branchPreview.unitPlanPrice)}
              </span>
              <span className="font-semibold">
                {formatRupiah(branchPreview.extraBranchAmount)}
              </span>
            </div>
            <div className="flex justify-between gap-3 border-t border-slate-200 pt-1.5">
              <span className="font-medium text-slate-700">Total berulang</span>
              <span className="font-bold text-slate-900">
                {formatRupiah(branchPreview.totalRecurring)}
                /{cycle === "YEARLY" ? "tahun" : "bulan"}
              </span>
            </div>
          </div>

          {!currentPlan?.canBuyBranchAddon ? (
            <p className="text-sm text-slate-600">
              Paket Starter hanya mendukung 1 cabang utama. Upgrade ke Basic
              atau lebih tinggi untuk cabang tambahan (1× harga paket).
            </p>
          ) : (
            <>
              <p className="text-sm text-slate-600">
                Setiap cabang tambahan di atas {branchPreview.includedBranches}{" "}
                cabang utama ditagih 1× harga paket aktif ({" "}
                <span className="font-semibold">
                  {formatRupiah(addonUnitPrice)}
                </span>
                /{cycle === "YEARLY" ? "tahun" : "bulan"} per cabang). Beli
                Add-On Cabang untuk menambah kuota; cabang baru bisa dibuat
                setelah add-on lunas.
              </p>

              <div className="flex flex-wrap items-center gap-2">
                {[1, 2, 3].map((qty) => (
                  <button
                    key={qty}
                    type="button"
                    onClick={() => setAddonQty(qty)}
                    className={`rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                      addonQty === qty
                        ? "border-brand-primary bg-brand-secondary text-brand-secondary-foreground"
                        : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    +{qty} cabang
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
                <p className="text-sm">
                  Total:{" "}
                  <span className="text-lg font-bold">
                    {formatRupiah(addonUnitPrice * addonQty)}
                  </span>
                  <span className="text-xs text-slate-500">
                    {" "}
                    /{cycle === "YEARLY" ? "tahun" : "bulan"}
                  </span>
                </p>
                <Button
                  type="button"
                  disabled={busy !== null}
                  onClick={() =>
                    handleCheckout(
                      subscription.planCode,
                      "BRANCH_ADDON",
                      addonQty
                    )
                  }
                >
                  {busy === `addon-${addonQty}` ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    `Beli ${addonQty} Add-On Cabang`
                  )}
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* ===== Riwayat invoice ===== */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CreditCard className="h-5 w-5" /> Riwayat Invoice
          </CardTitle>
        </CardHeader>
        <CardContent>
          {data.invoices.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">
              Belum ada invoice.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs uppercase tracking-wide text-slate-500">
                    <th className="py-2 pr-3">Invoice</th>
                    <th className="py-2 pr-3">Tanggal</th>
                    <th className="py-2 pr-3">Jenis</th>
                    <th className="py-2 pr-3">Paket</th>
                    <th className="py-2 pr-3 text-right">Total</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {data.invoices.map((invoice) => {
                    const canPay =
                      invoice.status === "PENDING" &&
                      !!invoice.paymentUrl &&
                      /^https?:\/\//i.test(invoice.paymentUrl);
                    const isHighlighted =
                      highlightInvoice !== null &&
                      (invoice.invoiceNumber === highlightInvoice ||
                        invoice.externalRef === highlightInvoice);
                    return (
                      <tr
                        key={invoice.id}
                        className={`border-b last:border-0 ${
                          isHighlighted ? "bg-amber-50/60" : ""
                        }`}
                      >
                        <td className="py-2.5 pr-3 font-mono text-xs">
                          {invoice.invoiceNumber}
                        </td>
                        <td className="py-2.5 pr-3 text-slate-600">
                          {formatDate(invoice.createdAt)}
                        </td>
                        <td className="py-2.5 pr-3 text-slate-600">
                          {INVOICE_TYPE_LABEL[invoice.type] ?? invoice.type}
                        </td>
                        <td className="py-2.5 pr-3 text-slate-600">
                          {invoice.targetPlanCode}
                          {invoice.addonBranchesQty > 0
                            ? ` · +${invoice.addonBranchesQty} cabang`
                            : ""}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-medium">
                          {formatRupiah(invoice.amount)}
                        </td>
                        <td className="py-2.5 pr-3">
                          <Badge
                            className={
                              invoice.status === "PAID"
                                ? "bg-emerald-100 text-emerald-800"
                                : invoice.status === "PENDING"
                                  ? "bg-amber-100 text-amber-800"
                                  : "bg-slate-100 text-slate-600"
                            }
                          >
                            {INVOICE_STATUS_LABEL[invoice.status] ??
                              invoice.status}
                          </Badge>
                        </td>
                        <td className="py-2.5">
                          <div className="flex flex-wrap gap-2">
                            {canPay && (
                              <button
                                type="button"
                                onClick={() => setPayInvoice(invoice)}
                                className="text-xs font-medium text-brand-primary hover:underline"
                              >
                                Lanjut Bayar
                              </button>
                            )}
                            {invoice.status === "PENDING" && (
                              <button
                                type="button"
                                onClick={() => void load()}
                                disabled={busy !== null}
                                className="text-xs font-medium text-slate-600 hover:text-black disabled:opacity-50"
                              >
                                Cek Status
                              </button>
                            )}
                            {invoice.status === "PENDING" &&
                              canConfirmMock &&
                              !!invoice.externalRef?.startsWith("MOCK-") && (
                              <button
                                type="button"
                                onClick={() => handleConfirmMock(invoice)}
                                disabled={busy !== null}
                                className="text-xs font-medium text-slate-600 hover:text-black disabled:opacity-50"
                              >
                                {busy === `confirm-${invoice.id}` ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  "Simulasi Lunas"
                                )}
                              </button>
                            )}
                            {invoice.status !== "PENDING" && !canPay && (
                              <span className="text-xs text-slate-400">-</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <DuitkuPaymentDialog
        open={livePayInvoice !== null}
        onOpenChange={(open) => {
          if (!open) setPayInvoice(null);
        }}
        title="Pembayaran Paket"
        reference={
          livePayInvoice
            ? resolveDuitkuReference({
                externalRef: livePayInvoice.externalRef,
                merchantOrderId: livePayInvoice.invoiceNumber,
              })
            : ""
        }
        displayReference={livePayInvoice?.invoiceNumber}
        referenceLabel="Nomor Invoice"
        amount={livePayInvoice?.amount ?? 0}
        status={livePayInvoice?.status ?? ""}
        provider={data.paymentMode === "DUITKU" ? "duitku" : "ipaymu"}
        paymentUrl={livePayInvoice?.paymentUrl}
        checkoutMode={checkoutMode}
        onRefresh={async () => {
          await load();
        }}
        onPaid={() => {
          toast.success(
            "Pembayaran dikonfirmasi server. Paket langganan diperbarui."
          );
          setPayInvoice(null);
        }}
      />
    </div>
  );
}
