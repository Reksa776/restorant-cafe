"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  Banknote,
  CheckCircle2,
  Clock,
  CreditCard,
  Copy,
  Loader2,
  QrCode,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import api from "@/lib/axios";
import { QrCodeDisplay } from "@/components/qr-code-display";
import { DuitkuPaymentDialog } from "@/components/payment/duitku-payment-dialog";
import {
  hostedPaymentUrl as resolveHostedPaymentUrl,
  providerLabel as resolveProviderLabel,
  resolveDuitkuCheckoutMode,
  resolveDuitkuReference,
  resolvePendingPaymentView,
  shouldAutoRedirectToHosted,
} from "@/lib/payment-ui";

// ============================================================
// Types
// ============================================================

interface PaymentPageData {
  orderNumber: string;
  orderType: string;
  paymentStatus: string;
  grandTotal: string;
  payment: {
    id: string;
    status: string;
    amount: string;
    method: string | null;
    provider: string | null;
    reference: string | null;
    transactionId: string | null;
    qrImage: string | null;
    qrString: string | null;
    paymentUrl: string | null;
    paidAt: string | null;
    expiresAt: string | null;
    createdAt: string;
  } | null;
}

type LoadState = "loading" | "loaded" | "not_found" | "error";

const POLL_INTERVAL_MS = 4000;

// All statuses that must STOP polling (H5) — PAID/FAILED/EXPIRED are the
// gateway terminal states; CANCELLED is the order-level terminal state.
const TERMINAL_PAYMENT_STATUSES = ["PAID", "EXPIRED", "FAILED", "CANCELLED"];

const formatRupiah = (value: string | number) =>
  `Rp${Number(value).toLocaleString("id-ID")}`;

/**
 * Effective payment status — the raw status, except a PENDING payment whose
 * expiry has passed counts as EXPIRED (the gateway may never deliver an
 * EXPIRED webhook, so the client must not rely on it). Polling uses this
 * value, not the raw status.
 */
function effectivePaymentStatus(data: PaymentPageData | null): string {
  const status = data?.payment?.status || data?.paymentStatus || "UNPAID";
  if (status === "PENDING" && data?.payment?.expiresAt) {
    const expiresAt = new Date(data.payment.expiresAt).getTime();
    if (!Number.isNaN(expiresAt) && Date.now() > expiresAt) {
      return "EXPIRED";
    }
  }
  return status;
}

// ============================================================
// Component
// ============================================================

export default function PaymentPage({
  params,
}: {
  params: Promise<{ orderNumber: string }>;
}) {
  const [orderNumber, setOrderNumber] = useState<string | null>(null);
  const [data, setData] = useState<PaymentPageData | null>(null);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [qrSrc, setQrSrc] = useState<string | null>(null);
  const [qrFailed, setQrFailed] = useState(false);
  const [countdown, setCountdown] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState<
    "idle" | "regenerate" | "cashier"
  >("idle");
  const [payDialogOpen, setPayDialogOpen] = useState(false);
  const mountedRef = useRef(true);
  const dialogOpenedRef = useRef<string | null>(null);
  const router = useRouter();

  // Resolve params once (Next 16 params is a Promise).
  useEffect(() => {
    let cancelled = false;
    params.then(({ orderNumber: num }) => {
      if (!cancelled) setOrderNumber(num);
    });
    return () => {
      cancelled = true;
    };
  }, [params]);

  const loadPayment = useCallback(async () => {
    if (!orderNumber) return;
    try {
      const res = await api.get(`/public/payments/${orderNumber}`);
      setData(res.data.data);
      setLoadState("loaded");
    } catch (error) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const status = (error as any)?.response?.status;
      if (status === 404) {
        setLoadState("not_found");
      } else if (mountedRef.current) {
        setLoadState("error");
      }
    }
  }, [orderNumber]);

  // Derived once per render so the polling effect below depends on the
  // effective values instead of on the whole (re-fetched) payload object.
  const paymentMethod = data?.payment?.method;
  const effectiveStatus = effectivePaymentStatus(data);

  // Initial load + poll every 4s. Polling stops on terminal states
  // (PAID/EXPIRED/FAILED) and for cashier (KASIR) intents — a cashier row
  // flips only when the admin marks it paid, which the order page tracks.
  // Interval is always cleaned up on unmount.
  useEffect(() => {
    mountedRef.current = true;
    if (!orderNumber) return;
    loadPayment();
    const interval = setInterval(() => {
      if (!mountedRef.current) return;
      // Effective status — stops on ALL terminal states, including the
      // locally-computed EXPIRED for a PENDING payment past its expiry
      // (H5). The interval tears itself down so polling never runs forever.
      if (
        TERMINAL_PAYMENT_STATUSES.includes(effectiveStatus) ||
        (paymentMethod === "KASIR" && effectiveStatus === "UNPAID")
      ) {
        clearInterval(interval);
        return;
      }
      loadPayment();
    }, POLL_INTERVAL_MS);
    return () => {
      mountedRef.current = false;
      clearInterval(interval);
    };
  }, [orderNumber, loadPayment, effectiveStatus, paymentMethod]);

  // QR source: prefer the gateway's QrImage; fall back to rendering QrString
  // with the project's existing qrcode library (never a fake/custom QR when
  // the gateway provided one).
  useEffect(() => {
    if (!data?.payment) return;
    const { qrImage, qrString } = data.payment;
    if (qrImage) {
      setQrSrc(qrImage);
      setQrFailed(false);
      return;
    }
    if (qrString) {
      let cancelled = false;
      setQrFailed(false);
      (async () => {
        try {
          const QRCode = (await import("qrcode")).default;
          const url = await QRCode.toDataURL(qrString, {
            width: 300,
            margin: 1,
          });
          if (!cancelled) setQrSrc(url);
        } catch {
          if (!cancelled) setQrFailed(true);
        }
      })();
      return () => {
        cancelled = true;
      };
    }
    setQrSrc(null);
    setQrFailed(true);
  }, [data?.payment]);

  // Countdown from expiresAt (tick every second). Never shows "Menunggu
  // pembayaran" past the expiry: the effective status flips to EXPIRED.
  useEffect(() => {
    if (!data?.payment?.expiresAt) return;
    const expiresAt = new Date(data.payment.expiresAt).getTime();
    if (Number.isNaN(expiresAt)) return;

    const tick = () => {
      const remaining = Math.max(0, expiresAt - Date.now());
      const totalSec = Math.floor(remaining / 1000);
      const h = Math.floor(totalSec / 3600);
      const m = Math.floor((totalSec % 3600) / 60);
      const s = totalSec % 60;
      setCountdown(
        [h, m, s].map((n) => n.toString().padStart(2, "0")).join(":")
      );
    };
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [data?.payment?.expiresAt]);

  // Duitku POP returns a hosted paymentUrl (no QR). Open the unified payment
  // dialog automatically ONCE per payment (no new tab); the dialog falls back
  // to a same-tab redirect if the POP script or embed is unavailable.
  useEffect(() => {
    const payment = data?.payment;
    if (!payment) return;
    if (TERMINAL_PAYMENT_STATUSES.includes(effectivePaymentStatus(data))) return;
    if (!shouldAutoRedirectToHosted(payment)) return;
    if (dialogOpenedRef.current === payment.id) return;
    dialogOpenedRef.current = payment.id;
    setPayDialogOpen(true);
  }, [data]);

  const isTerminal = TERMINAL_PAYMENT_STATUSES.includes(effectiveStatus);

  /**
   * "Generate QR Baru" — create a fresh QRIS payment on the same order. The
   * server expires any stale PENDING row first, so this works even when the
   * gateway never sent an EXPIRED webhook.
   */
  const refreshStatus = async () => {
    if (!orderNumber) return;
    await loadPayment();
  };

  const regenerateQr = async () => {
    if (!orderNumber) return;
    setActionBusy("regenerate");
    try {
      await api.post("/public/payments", {
        orderNumber,
        method: "QRIS",
      });
      toast.success("QRIS baru berhasil dibuat.");
      await loadPayment();
    } catch (error) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const msg = (error as any)?.response?.data?.message;
      toast.error(msg || "Gagal membuat QRIS baru");
      // Refresh from the server so a stale view cannot linger.
      loadPayment();
    } finally {
      if (mountedRef.current) setActionBusy("idle");
    }
  };

  /**
   * "Bayar ke Kasir" — switch the failed/expired QRIS to a KASIR payment on
   * the same order, then hand the customer to the order page banner.
   */
  const switchToCashier = async () => {
    if (!orderNumber) return;
    setActionBusy("cashier");
    try {
      await api.post(
        `/public/payments/${orderNumber}/switch-to-cashier`
      );
      toast.success("Pembayaran dialihkan ke kasir.");
      router.push(`/order/${orderNumber}`);
    } catch (error) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const msg = (error as any)?.response?.data?.message;
      toast.error(msg || "Gagal mengalihkan pembayaran ke kasir");
      loadPayment();
    } finally {
      if (mountedRef.current) setActionBusy("idle");
    }
  };

  // ============================================================
  // Loading / not-found / error states
  // ============================================================

  if (loadState === "loading") {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-3">
        <Loader2 className="h-8 w-8 animate-spin text-slate-400" />
        <p className="text-slate-500 font-medium">Memuat pembayaran...</p>
      </div>
    );
  }

  if (loadState === "not_found") {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] text-center px-4 space-y-4">
        <div className="w-16 h-16 rounded-full bg-rose-50 flex items-center justify-center">
          <XCircle className="h-8 w-8 text-rose-500" />
        </div>
        <h1 className="text-xl font-bold">Pesanan Tidak Ditemukan</h1>
        <p className="text-slate-500 text-sm">
          Pesanan dengan nomor tersebut tidak ditemukan.
        </p>
        <Link
          href="/menu"
          className="bg-brand-primary text-brand-primary-foreground px-6 py-2.5 rounded-xl font-medium hover:bg-brand-primary/90 transition-colors"
        >
          Kembali ke Menu
        </Link>
      </div>
    );
  }

  if (loadState === "error") {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] text-center px-4 space-y-4">
        <p className="text-slate-500 text-sm">
          Gagal memuat status pembayaran. Silakan coba lagi.
        </p>
        <button
          onClick={loadPayment}
          className="flex items-center gap-2 bg-brand-primary text-brand-primary-foreground px-6 py-2.5 rounded-xl font-medium hover:bg-brand-primary/90 transition-colors"
        >
          <RefreshCw className="h-4 w-4" />
          Coba Lagi
        </button>
      </div>
    );
  }

  // ============================================================
  // No payment created yet
  // ============================================================

  const displayOrderNumber = data?.orderNumber ?? "";
  const payment = data?.payment ?? null;

  if (!payment) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] text-center px-4 space-y-4">
        <div className="w-16 h-16 rounded-full bg-amber-50 flex items-center justify-center">
          <CreditCard className="h-8 w-8 text-amber-500" />
        </div>
        <h1 className="text-xl font-bold">Pembayaran Belum Dibuat</h1>
        <p className="text-slate-500 text-sm max-w-sm">
          Pembayaran belum dibuat untuk pesanan ini. Silakan kembali ke
          halaman pesanan untuk memilih metode pembayaran.
        </p>
        <Link
          href={`/order/${displayOrderNumber}`}
          className="bg-brand-primary text-brand-primary-foreground px-6 py-2.5 rounded-xl font-medium hover:bg-brand-primary/90 transition-colors"
        >
          Lihat Pesanan
        </Link>
      </div>
    );
  }

  const isQris = payment.method === "QRIS";
  const hasQr = !!(qrSrc && !qrFailed);
  const providerLabel = resolveProviderLabel(payment.provider);
  const hostedPaymentUrl = resolveHostedPaymentUrl(payment);
  const pendingView = resolvePendingPaymentView({
    provider: payment.provider,
    method: payment.method,
    qrImage: payment.qrImage,
    qrString: payment.qrString,
    paymentUrl: payment.paymentUrl,
  });
  const isQrisFallback =
    isQris && (effectiveStatus === "EXPIRED" || effectiveStatus === "FAILED");

  // ============================================================
  // PAID / EXPIRED / FAILED terminal views
  // ============================================================

  if (isTerminal) {
    // PAID — success view (never offers a switch).
    if (effectiveStatus === "PAID") {
      return (
        <div className="max-w-md mx-auto py-6">
          <div className="bg-white rounded-2xl border border-slate-200 p-6 text-center space-y-4">
            <div className="w-20 h-20 rounded-full mx-auto flex items-center justify-center bg-emerald-50">
              <CheckCircle2 className="h-10 w-10 text-emerald-500" />
            </div>

            <div>
              <h1 className="text-2xl font-bold text-emerald-700">
                Pembayaran Berhasil
              </h1>
              <p className="text-slate-500 text-sm mt-1">
                Pesanan #{displayOrderNumber}
              </p>
            </div>

            <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3">
              <p className="text-sm font-medium text-emerald-800">
                {formatRupiah(payment.amount)} telah dibayar
                {payment.method ? ` via ${payment.method}` : ""}
              </p>
              {payment.paidAt && (
                <p className="text-xs text-emerald-700 mt-0.5">
                  {new Date(payment.paidAt).toLocaleString("id-ID")}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-2.5 pt-1">
              <Link
                href={`/order/${displayOrderNumber}`}
                className="flex items-center justify-center gap-2 bg-brand-primary text-brand-primary-foreground py-3 rounded-xl font-medium hover:bg-brand-primary/90 transition-colors"
              >
                Lihat Status Pesanan
              </Link>
              <Link
                href="/menu"
                className="text-sm text-slate-400 hover:text-slate-600 transition-colors py-1"
              >
                Kembali ke Menu
              </Link>
            </div>
          </div>
        </div>
      );
    }

    // EXPIRED / FAILED on a QRIS payment — offer regenerate + cashier switch
    // (keeps the same order; the old QRIS row stays as history).
    if (isQrisFallback) {
      return (
        <div className="max-w-md mx-auto py-6">
          <div className="bg-white rounded-2xl border border-slate-200 p-6 text-center space-y-4">
            <div className="w-20 h-20 rounded-full mx-auto flex items-center justify-center bg-rose-50">
              <XCircle className="h-10 w-10 text-rose-500" />
            </div>

            <div>
              <h1 className="text-2xl font-bold text-rose-700">
                {effectiveStatus === "EXPIRED"
                  ? "Pembayaran Kedaluwarsa"
                  : "Pembayaran Gagal"}
              </h1>
              <p className="text-slate-500 text-sm mt-1">
                Pesanan #{displayOrderNumber}
              </p>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3">
              <p className="text-sm font-semibold text-slate-800">
                Pembayaran QRIS tidak dapat digunakan.
              </p>
              <p className="text-xs text-slate-500 mt-1">
                {effectiveStatus === "EXPIRED"
                  ? "Waktu pembayaran QRIS telah habis. Buat QRIS baru atau bayar langsung di kasir."
                  : "Pembayaran QRIS tidak berhasil diproses. Buat QRIS baru atau bayar langsung di kasir."}
              </p>
            </div>

            <div className="flex flex-col gap-2.5 pt-1">
              <button
                onClick={regenerateQr}
                disabled={actionBusy !== "idle"}
                className="flex items-center justify-center gap-2 bg-brand-primary text-brand-primary-foreground py-3 rounded-xl font-medium hover:bg-brand-primary/90 transition-colors disabled:opacity-50"
              >
                {actionBusy === "regenerate" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RefreshCw className="h-4 w-4" />
                )}
                Generate QR Baru
              </button>
              <button
                onClick={switchToCashier}
                disabled={actionBusy !== "idle"}
                className="flex items-center justify-center gap-2 bg-emerald-600 text-white py-3 rounded-xl font-medium hover:bg-emerald-700 transition-colors disabled:opacity-50"
              >
                {actionBusy === "cashier" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Banknote className="h-4 w-4" />
                )}
                Bayar ke Kasir
              </button>
              <Link
                href={`/order/${displayOrderNumber}`}
                className="text-sm text-slate-400 hover:text-slate-600 transition-colors py-1"
              >
                Lihat Status Pesanan
              </Link>
              <Link
                href="/menu"
                className="text-sm text-slate-400 hover:text-slate-600 transition-colors py-1"
              >
                Kembali ke Menu
              </Link>
            </div>
          </div>
        </div>
      );
    }

    // EXPIRED / FAILED on a non-QRIS payment (legacy VA etc.) — existing view.
    return (
      <div className="max-w-md mx-auto py-6">
        <div className="bg-white rounded-2xl border border-slate-200 p-6 text-center space-y-4">
          <div className="w-20 h-20 rounded-full mx-auto flex items-center justify-center bg-rose-50">
            <XCircle className="h-10 w-10 text-rose-500" />
          </div>

          <div>
            <h1 className="text-2xl font-bold text-rose-700">
              {effectiveStatus === "EXPIRED"
                ? "Pembayaran Kedaluwarsa"
                : "Pembayaran Gagal"}
            </h1>
            <p className="text-slate-500 text-sm mt-1">
              Pesanan #{displayOrderNumber}
            </p>
          </div>

          <p className="text-sm text-slate-500">
            {effectiveStatus === "EXPIRED"
              ? "Waktu pembayaran telah habis. Silakan buat pembayaran baru dari halaman pesanan."
              : "Pembayaran tidak berhasil diproses. Silakan coba lagi dari halaman pesanan."}
          </p>

          <div className="flex flex-col gap-2.5 pt-1">
            <Link
              href={`/order/${displayOrderNumber}`}
              className="flex items-center justify-center gap-2 bg-brand-primary text-brand-primary-foreground py-3 rounded-xl font-medium hover:bg-brand-primary/90 transition-colors"
            >
              Lihat Status Pesanan
            </Link>
            <Link
              href="/menu"
              className="text-sm text-slate-400 hover:text-slate-600 transition-colors py-1"
            >
              Kembali ke Menu
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // ============================================================
  // KASIR UNPAID — switched from QRIS (or chosen at checkout). Payment is
  // collected at the cashier; the banner with the order number is shown.
  // ============================================================

  if (payment.method === "KASIR" && payment.status === "UNPAID") {
    return (
      <div className="max-w-md mx-auto py-6 space-y-4">
        <div className="text-center">
          <h1 className="text-2xl font-bold">Pembayaran Pesanan</h1>
          <p className="text-slate-500 text-sm mt-1">
            Pesanan #{displayOrderNumber}
          </p>
        </div>

        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-6 text-center space-y-4">
          <div className="w-20 h-20 rounded-full mx-auto flex items-center justify-center bg-white">
            <Banknote className="h-10 w-10 text-amber-500" />
          </div>
          <div className="space-y-1">
            <h2 className="text-xl font-bold text-amber-900">
              Silakan lakukan pembayaran di kasir.
            </h2>
            <p className="text-sm text-amber-800">
              Pembayaran QRIS dialihkan ke kasir — pesanan tetap sama, tanpa
              membuat pesanan baru.
            </p>
          </div>
          <div className="bg-white rounded-xl border border-amber-200 px-4 py-3">
            <p className="text-xs text-slate-500">Nomor Pesanan</p>
            <p className="text-lg font-bold font-mono">{displayOrderNumber}</p>
            <p className="text-xs text-slate-500 mt-1">
              Tunjukkan nomor pesanan ini kepada kasir.
            </p>
          </div>
          <div className="bg-white rounded-xl px-4 py-3 flex items-center justify-between">
            <span className="text-sm text-slate-500">Total Pembayaran</span>
            <span className="text-xl font-bold">
              {formatRupiah(payment.amount)}
            </span>
          </div>
          <div className="bg-white rounded-xl border border-slate-100 px-4 py-3 flex flex-col items-center gap-2">
            <QrCodeDisplay
              value={displayOrderNumber}
              size={168}
              ariaLabel={`QR pesanan ${displayOrderNumber}`}
            />
            <p className="text-xs text-slate-500">
              Tunjukkan QR ini ke kasir saat membayar.
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-2.5">
          <Link
            href={`/order/${displayOrderNumber}`}
            className="flex items-center justify-center gap-2 bg-brand-primary text-brand-primary-foreground py-3 rounded-xl font-medium hover:bg-brand-primary/90 transition-colors"
          >
            Lihat Status Pesanan
          </Link>
          <Link
            href="/menu"
            className="text-sm text-slate-400 hover:text-slate-600 transition-colors text-center py-1"
          >
            Kembali ke Menu
          </Link>
        </div>
      </div>
    );
  }

  // ============================================================
  // PENDING — QRIS payment view
  // ============================================================

  return (
    <div className="max-w-md mx-auto py-6 space-y-4">
      {/* Header */}
      <div className="text-center">
        <h1 className="text-2xl font-bold">Pembayaran Pesanan</h1>
        <p className="text-slate-500 text-sm mt-1">
          Pesanan #{displayOrderNumber}
        </p>
      </div>

      {/* Amount */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 flex items-center justify-between">
        <span className="text-sm text-slate-500">Total Pembayaran</span>
        <span className="text-xl font-bold">
          {formatRupiah(payment.amount)}
        </span>
      </div>

      {/* QR Code */}
      <div className="bg-white rounded-2xl border border-slate-200 p-6">
        {hasQr ? (
          <div className="flex flex-col items-center gap-3">
            <Image
              src={qrSrc!}
              alt="QRIS"
              width={280}
              height={280}
              unoptimized
              className="w-full max-w-[280px] h-auto mx-auto object-contain rounded-lg"
              onError={() => setQrFailed(true)}
            />
            <div className="flex items-center gap-1.5 text-slate-400 text-xs">
              <QrCode className="h-3.5 w-3.5" />
              <span>QRIS — {providerLabel}</span>
            </div>
          </div>
        ) : pendingView === "hosted_checkout" && hostedPaymentUrl ? (
          <div className="flex flex-col items-center justify-center gap-3 py-8 text-center">
            <div className="w-16 h-16 rounded-full bg-blue-50 flex items-center justify-center">
              <CreditCard className="h-8 w-8 text-blue-500" />
            </div>
            <p className="text-sm text-slate-600 max-w-xs">
              Pembayaran diproses melalui {providerLabel} (hosted checkout).
              Halaman pembayaran akan terbuka otomatis. Jika tidak terbuka,
              gunakan tombol di bawah.
            </p>
            <button
              type="button"
              onClick={() => setPayDialogOpen(true)}
              className="inline-flex items-center justify-center gap-2 bg-brand-primary text-brand-primary-foreground px-6 py-2.5 rounded-xl font-medium hover:bg-brand-primary/90 transition-colors"
            >
              <CreditCard className="h-4 w-4" />
              Lanjutkan Pembayaran {providerLabel}
            </button>
            {payment.reference && (
              <p className="text-xs text-slate-400 font-mono">
                Ref: {payment.reference}
              </p>
            )}
          </div>
        ) : qrFailed || pendingView === "qr_unavailable" ? (
          <div className="flex flex-col items-center justify-center gap-3 py-8 text-center">
            <div className="w-16 h-16 rounded-full bg-rose-50 flex items-center justify-center">
              <XCircle className="h-8 w-8 text-rose-500" />
            </div>
            <p className="text-sm font-medium text-rose-700 max-w-xs">
              Pembayaran belum dapat dilanjutkan
            </p>
            <p className="text-sm text-slate-500 max-w-xs">
              Gateway {providerLabel} tidak mengembalikan kode QR maupun URL
              pembayaran. Periksa konfigurasi gateway, lalu coba lagi.
            </p>
            {payment.reference && (
              <p className="text-xs text-slate-400 font-mono">
                Ref: {payment.reference}
              </p>
            )}
            {isQris && (
              <button
                type="button"
                onClick={regenerateQr}
                disabled={actionBusy !== "idle"}
                className="inline-flex items-center justify-center gap-2 border border-slate-300 bg-white px-5 py-2.5 rounded-xl font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw className="h-4 w-4" />
                Coba Buat Ulang Pembayaran
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center gap-3 py-8 text-center">
            <div className="w-16 h-16 rounded-full bg-slate-100 flex items-center justify-center">
              <QrCode className="h-8 w-8 text-slate-400" />
            </div>
            <p className="text-sm text-slate-500">Menyiapkan QR...</p>
          </div>
        )}

        {isQris && (hasQr || payment.qrString) && (
          <p className="text-center text-sm text-slate-600 mt-4 px-2">
            Scan QRIS menggunakan aplikasi mobile banking atau e-wallet yang
            mendukung QRIS.
          </p>
        )}
        {isQris && payment.transactionId && (
          <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border bg-slate-50 px-3 py-2">
            <div className="min-w-0">
              <p className="text-xs text-slate-500">Transaction ID {providerLabel}</p>
              <p className="truncate font-mono text-sm text-slate-800">{payment.transactionId}</p>
            </div>
            <button type="button" className="inline-flex shrink-0 items-center gap-1 rounded-md border bg-white px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100" onClick={async () => {
              try { await navigator.clipboard.writeText(payment.transactionId!); toast.success("Transaction ID berhasil disalin."); }
              catch { toast.error("Tidak bisa menyalin Transaction ID."); }
            }}>
              <Copy className="h-3.5 w-3.5" /> Salin
            </button>
          </div>
        )}
        {isQris && !payment.transactionId && <p className="mt-3 text-center text-xs text-slate-500">Transaction ID {providerLabel} belum tersedia.</p>}
      </div>

      {/* Status */}
      {pendingView === "qr_unavailable" || (qrFailed && !hasQr) ? (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex items-center gap-3">
          <XCircle className="h-5 w-5 text-rose-500 flex-shrink-0" />
          <div className="flex-1">
            <p className="text-sm font-medium text-rose-800">
              Pembayaran tertunda karena data pembayaran tidak tersedia.
            </p>
            <p className="text-xs text-rose-700 mt-0.5">
              Gunakan tombol &quot;Cek Status&quot; di bawah. Jika tetap gagal,
              hubungi kasir atau admin toko.
            </p>
          </div>
        </div>
      ) : (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-center gap-3">
          <Loader2 className="h-5 w-5 text-amber-500 animate-spin flex-shrink-0" />
          <div className="flex-1">
            <p className="text-sm font-medium text-amber-800">
              {pendingView === "hosted_checkout"
                ? `Menunggu pembayaran melalui ${providerLabel}...`
                : "Menunggu pembayaran..."}
            </p>
            {countdown && (
              <p className="text-xs text-amber-700 mt-0.5 flex items-center gap-1">
                <Clock className="h-3 w-3" />
                Pembayaran berlaku hingga: {countdown}
              </p>
            )}
          </div>
        </div>
      )}

      {/* Actions */}
      <div className="flex flex-col gap-2.5 pt-1">
        <button
          type="button"
          onClick={() => void refreshStatus()}
          className="flex items-center justify-center gap-2 border border-slate-300 bg-white text-slate-700 py-3 rounded-xl font-medium hover:bg-slate-50 transition-colors"
        >
          <RefreshCw className="h-4 w-4" />
          Cek Status Pembayaran
        </button>
        <Link
          href={`/order/${displayOrderNumber}`}
          className="flex items-center justify-center gap-2 border border-slate-300 bg-white text-slate-700 py-3 rounded-xl font-medium hover:bg-slate-50 transition-colors"
        >
          Lihat Status Pesanan
        </Link>
        <Link
          href="/menu"
          className="text-sm text-slate-400 hover:text-slate-600 transition-colors text-center py-1"
        >
          Kembali ke Menu
        </Link>
      </div>

      {/* Security note */}
      <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-400 pt-1">
        <ShieldCheck className="h-3 w-3" />
        <span>Status pembayaran diperbarui otomatis dari server</span>
      </div>

      <DuitkuPaymentDialog
        open={payDialogOpen}
        onOpenChange={setPayDialogOpen}
        title="Pembayaran Pesanan"
        reference={resolveDuitkuReference({
          reference: payment.reference,
          transactionId: payment.transactionId,
          merchantOrderId: displayOrderNumber,
        })}
        displayReference={displayOrderNumber}
        referenceLabel="Nomor Pesanan"
        amount={payment.amount}
        status={effectiveStatus}
        provider={payment.provider}
        paymentUrl={payment.paymentUrl}
        qrImage={payment.qrImage}
        qrString={payment.qrString}
        checkoutMode={resolveDuitkuCheckoutMode()}
        onRefresh={refreshStatus}
        onPaid={() => {
          setPayDialogOpen(false);
          toast.success("Pembayaran berhasil dikonfirmasi server.");
        }}
      />
    </div>
  );
}
