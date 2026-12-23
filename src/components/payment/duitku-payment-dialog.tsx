"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import {
  AlertCircle,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Loader2,
  RefreshCw,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { QrCodeDisplay } from "@/components/qr-code-display";
import {
  duitkuPopScriptUrl,
  hostedPaymentUrl,
  isTerminalPaymentStatus,
  providerLabel,
  resolveDuitkuCheckoutMode,
  resolvePaymentDialogPlan,
  type DuitkuCheckoutMode,
} from "@/lib/payment-ui";

// ============================================================
// Unified payment dialog (no new tab).
//
// Layer 1: Duitku POP JS overlay (`checkout.process`) inside this dialog,
//          or an internal QR/instruction modal (`v2_modal`).
// Layer 2: Safe same-tab redirect to the hosted `paymentUrl` when the POP
//          script is blocked/unavailable or the gateway returns no QR.
//
// Client callbacks NEVER decide PAID: they only trigger a server status
// refresh. The webhook + server CAS remain the single source of truth.
// ============================================================

type PopCheckoutGlobal = {
  process?: (
    reference: string,
    callbacks: Record<string, (result: unknown) => void>,
    options?: Record<string, unknown>
  ) => void;
};

let popScriptPromise: Promise<void> | null = null;

function loadPopScript(src: string): Promise<void> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Browser tidak tersedia"));
  }
  const existing = (window as unknown as { checkout?: PopCheckoutGlobal })
    .checkout;
  if (existing && typeof existing.process === "function") {
    return Promise.resolve();
  }
  if (popScriptPromise) return popScriptPromise;

  popScriptPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.dataset.duitkuPop = "true";

    const timeout = window.setTimeout(() => {
      popScriptPromise = null;
      reject(new Error("Script Duitku POP tidak merespons."));
    }, 10_000);

    script.onload = () => {
      window.clearTimeout(timeout);
      const checkout = (window as unknown as { checkout?: PopCheckoutGlobal })
        .checkout;
      if (checkout && typeof checkout.process === "function") {
        resolve();
      } else {
        popScriptPromise = null;
        reject(new Error("Fungsi checkout.process tidak tersedia."));
      }
    };
    script.onerror = () => {
      window.clearTimeout(timeout);
      popScriptPromise = null;
      script.remove();
      reject(new Error("Script Duitku POP gagal dimuat."));
    };
    document.head.appendChild(script);
  });
  return popScriptPromise;
}

function formatAmount(value: number | string): string {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return String(value);
  return `Rp${numeric.toLocaleString("id-ID")}`;
}

const STATUS_LABEL: Record<string, string> = {
  PENDING: "Menunggu",
  PAID: "Lunas",
  EXPIRED: "Kedaluwarsa",
  FAILED: "Gagal",
  CANCELLED: "Dibatalkan",
  UNPAID: "Belum dibayar",
};

export interface DuitkuPaymentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  /** Reference used by Duitku POP `checkout.process`. */
  reference: string;
  /** Human-readable reference shown in the dialog (defaults to reference). */
  displayReference?: string;
  referenceLabel?: string;
  amount: number | string;
  status: string;
  provider?: string | null;
  paymentUrl?: string | null;
  qrImage?: string | null;
  qrString?: string | null;
  checkoutMode?: DuitkuCheckoutMode | null;
  /** Server-side status refresh (never a local status mutation). */
  onRefresh: () => Promise<void> | void;
  onPaid?: () => void;
  gatewayError?: string | null;
}

export function DuitkuPaymentDialog({
  open,
  onOpenChange,
  title = "Pembayaran",
  reference,
  displayReference,
  referenceLabel = "Nomor Referensi",
  amount,
  status,
  provider,
  paymentUrl,
  qrImage,
  qrString,
  checkoutMode,
  onRefresh,
  onPaid,
  gatewayError,
}: DuitkuPaymentDialogProps) {
  const mode = resolveDuitkuCheckoutMode(checkoutMode);
  const plan = resolvePaymentDialogPlan({
    provider,
    mode,
    reference,
    status,
    qrImage,
    qrString,
    paymentUrl,
  });
  const url = hostedPaymentUrl({ paymentUrl });
  const label = providerLabel(provider);
  const statusUpper = (status || "").trim().toUpperCase();
  const shownReference = displayReference || reference;

  const [popState, setPopState] = useState<"idle" | "loading" | "ready" | "error">(
    "idle"
  );
  const [popError, setPopError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const refreshingRef = useRef(false);
  const popStartedRef = useRef<string | null>(null);

  const onRefreshRef = useRef(onRefresh);
  useEffect(() => {
    onRefreshRef.current = onRefresh;
  }, [onRefresh]);

  const onPaidRef = useRef(onPaid);
  useEffect(() => {
    onPaidRef.current = onPaid;
  }, [onPaid]);

  const refresh = useCallback(async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    try {
      await onRefreshRef.current();
    } finally {
      refreshingRef.current = false;
      setRefreshing(false);
    }
  }, []);

  // Reset the POP overlay state whenever the dialog opens for a new payment.
  useEffect(() => {
    if (!open) {
      popStartedRef.current = null;
      return;
    }
    popStartedRef.current = null;
    setPopState("idle");
    setPopError(null);
  }, [open, plan, reference, retryKey]);

  // Priority 1 — Duitku POP JS overlay inside the current page.
  useEffect(() => {
    if (!open || plan !== "pop_overlay" || !reference) return;
    const key = `${reference}|${paymentUrl || ""}|${retryKey}`;
    if (popStartedRef.current === key) return;
    popStartedRef.current = key;

    let cancelled = false;
    setPopState("loading");
    setPopError(null);

    (async () => {
      try {
        await loadPopScript(duitkuPopScriptUrl(paymentUrl));
        if (cancelled) return;
        const checkout = (window as unknown as { checkout?: PopCheckoutGlobal })
          .checkout;
        if (!checkout || typeof checkout.process !== "function") {
          throw new Error("Fungsi checkout.process tidak tersedia.");
        }
        // Callbacks only trigger a server refresh — never mark PAID locally.
        checkout.process(
          reference,
          {
            successEvent: () => {
              void refresh();
            },
            pendingEvent: () => {
              void refresh();
            },
            errorEvent: () => {
              if (cancelled) return;
              setPopState("error");
              setPopError(
                "Gateway Duitku melaporkan pembayaran gagal. Periksa status atau buka halaman pembayaran."
              );
            },
            closeEvent: () => {
              void refresh();
            },
          },
          { defaultLanguage: "id" }
        );
        if (!cancelled) setPopState("ready");
      } catch (error) {
        if (cancelled) return;
        setPopState("error");
        setPopError(
          error instanceof Error
            ? error.message
            : "Dialog Duitku tidak dapat dibuka."
        );
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, plan, reference, paymentUrl, retryKey, refresh]);

  // Poll server status while the dialog is open; stop on terminal states.
  useEffect(() => {
    if (!open) return;
    if (isTerminalPaymentStatus(statusUpper)) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 5000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [open, statusUpper, refresh]);

  // Notify once when the server confirms PAID.
  const paidNotifiedRef = useRef(false);
  useEffect(() => {
    if (statusUpper === "PAID") {
      if (!paidNotifiedRef.current) {
        paidNotifiedRef.current = true;
        onPaidRef.current?.();
      }
    } else {
      paidNotifiedRef.current = false;
    }
  }, [statusUpper]);

  // Explicit redirect mode: leave in the SAME tab (never _blank).
  useEffect(() => {
    if (!open || plan !== "same_tab_redirect" || mode !== "redirect") return;
    if (!url) return;
    window.location.assign(url);
  }, [open, plan, mode, url]);

  const openSameTab = () => {
    if (!url) return;
    window.location.assign(url);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CreditCard className="h-4 w-4" /> {title}
          </DialogTitle>
          <DialogDescription>
            {referenceLabel}:{" "}
            <span className="font-mono text-slate-700">{shownReference}</span>
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-0.5">
          {/* Summary */}
          <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3 text-sm">
            <div>
              <p className="text-[11px] uppercase tracking-wide text-slate-500">
                Nominal
              </p>
              <p className="font-bold text-slate-900">{formatAmount(amount)}</p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wide text-slate-500">
                Status
              </p>
              <p
                className={
                  statusUpper === "PAID"
                    ? "font-semibold text-emerald-700"
                    : statusUpper === "PENDING"
                      ? "font-semibold text-amber-700"
                      : "font-semibold text-rose-700"
                }
              >
                {STATUS_LABEL[statusUpper] ?? statusUpper ?? "—"}
              </p>
            </div>
            <div className="col-span-2 flex items-center justify-between border-t border-slate-200 pt-2 text-xs text-slate-500">
              <span>Gateway</span>
              <span className="font-medium text-slate-700">{label}</span>
            </div>
          </div>

          {/* PAID */}
          {plan === "paid" && (
            <div className="flex flex-col items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-center">
              <CheckCircle2 className="h-8 w-8 text-emerald-500" />
              <p className="text-sm font-semibold text-emerald-800">
                Pembayaran berhasil dikonfirmasi server.
              </p>
              <p className="text-xs text-emerald-700">
                Paket aktif setelah server menerima webhook pembayaran.
              </p>
            </div>
          )}

          {/* Duitku POP JS overlay */}
          {plan === "pop_overlay" && (
            <div className="space-y-2">
              {(popState === "idle" || popState === "loading") && (
                <div className="flex flex-col items-center gap-2 rounded-lg border border-slate-200 bg-white p-5 text-center">
                  <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
                  <p className="text-sm text-slate-600">
                    Menyiapkan dialog pembayaran {label}...
                  </p>
                </div>
              )}

              {popState === "ready" && (
                <div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-800">
                  <p className="font-medium">
                    Jendela pembayaran {label} terbuka di atas halaman ini.
                  </p>
                  <p className="text-xs text-blue-700">
                    Selesaikan pembayaran di jendela tersebut. Status diperbarui
                    otomatis dari server.
                  </p>
                </div>
              )}

              {popState === "error" && (
                <div className="space-y-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
                  <p className="flex items-center gap-1.5 font-medium">
                    <AlertCircle className="h-4 w-4" /> Dialog {label} tidak dapat
                    dibuka
                  </p>
                  <p className="text-xs text-rose-700">
                    {popError ||
                      "Script pembayaran diblokir atau tidak tersedia."}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Internal QR / instruction modal (v2_modal) */}
          {plan === "qr" && (
            <div className="flex flex-col items-center gap-3 rounded-lg border border-slate-200 bg-white p-4 text-center">
              {qrImage ? (
                <Image
                  src={qrImage}
                  alt="QRIS"
                  width={220}
                  height={220}
                  unoptimized
                  className="h-auto w-full max-w-[220px] rounded-lg object-contain"
                />
              ) : (
                <QrCodeDisplay
                  value={qrString || ""}
                  size={220}
                  ariaLabel="QRIS"
                />
              )}
              <p className="text-xs text-slate-600">
                Pindai QRIS dengan aplikasi bank atau e-wallet, lalu tekan Cek
                Status Pembayaran.
              </p>
            </div>
          )}

          {/* Safe same-tab fallback */}
          {plan === "same_tab_redirect" && (
            <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
              <p className="font-medium">
                Lanjutkan pembayaran di halaman {label}.
              </p>
              <p className="text-xs text-amber-700">
                Halaman pembayaran dibuka di tab yang sama. Status tetap
                diverifikasi oleh server.
              </p>
            </div>
          )}

          {/* Explicit error — never an endless loading state */}
          {plan === "error" && (
            <div className="space-y-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
              <p className="flex items-center gap-1.5 font-medium">
                <XCircle className="h-4 w-4" /> Pembayaran belum dapat dilanjutkan
              </p>
              <p className="text-xs text-rose-700">
                {gatewayError ||
                  `Gateway ${label} tidak mengembalikan URL pembayaran atau kode QR. Periksa kredensial dan konfigurasi gateway.`}
              </p>
            </div>
          )}

          {(plan === "same_tab_redirect" || plan === "error") && url && (
            <Button
              type="button"
              className="w-full"
              onClick={openSameTab}
            >
              <ExternalLink className="h-4 w-4" /> Buka di halaman ini
            </Button>
          )}

          {plan === "pop_overlay" && popState === "error" && (
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                type="button"
                variant="outline"
                className="flex-1"
                onClick={() => setRetryKey((value) => value + 1)}
              >
                <RefreshCw className="h-4 w-4" /> Coba Dialog Lagi
              </Button>
              {url && (
                <Button type="button" className="flex-1" onClick={openSameTab}>
                  <ExternalLink className="h-4 w-4" /> Buka di halaman ini
                </Button>
              )}
            </div>
          )}

          {plan === "pop_overlay" && popState === "ready" && url && (
            <button
              type="button"
              onClick={openSameTab}
              className="w-full text-center text-xs font-medium text-brand-primary hover:underline"
            >
              Buka di halaman ini
            </button>
          )}
        </div>

        <DialogFooter>
          {plan !== "paid" && (
            <Button
              type="button"
              variant="outline"
              onClick={() => void refresh()}
              disabled={refreshing}
            >
              {refreshing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="h-4 w-4" />
              )}
              Cek Status Pembayaran
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            onClick={() => onOpenChange(false)}
          >
            {plan === "paid" ? "Tutup" : "Tutup Dialog"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
