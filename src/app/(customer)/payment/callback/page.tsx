"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import Link from "next/link";
import { Clock, ArrowRight, Shield, RefreshCw } from "lucide-react";
import { resolveCallbackDestination } from "@/lib/payment-ui";

function CallbackContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const [countdown, setCountdown] = useState(5);

  // Extract order/invoice reference from query params.
  // Duitku returns merchantOrderId (= orderNumber or INV-SAAS-... invoice
  // number) plus its own reference; iPaymu uses ref/reference. Prefer
  // merchantOrderId, then invoice, then ref/reference.
  const ref =
    searchParams.get("merchantOrderId") ||
    searchParams.get("invoice") ||
    searchParams.get("ref") ||
    searchParams.get("reference") ||
    "";

  const destination = resolveCallbackDestination(ref);

  // CRITICAL: Never trust URL query params as proof of payment.
  // Actual payment state MUST come from server-side webhook/database.
  // The destination page (order tracking / admin billing) polls the server
  // and refreshes the real status.
  useEffect(() => {
    if (destination.kind === "none") return;

    const timer = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          router.push(destination.href);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [destination.href, destination.kind, router]);

  return (
    <div className="flex flex-col items-center justify-center min-h-[60vh] text-center px-4">
      {/* Status Icon — always show "verifying" state */}
      <div className="mb-6">
        <div className="w-20 h-20 rounded-full bg-blue-50 flex items-center justify-center">
          <Shield className="h-10 w-10 text-blue-500" />
        </div>
      </div>

      {/* Status Message — always neutral, never claims success */}
      <h1 className="text-xl font-bold mb-2">
        Pembayaran Sedang Diverifikasi
      </h1>

      <p className="text-slate-500 text-sm mb-6 max-w-sm">
        Pembayaran Anda sedang kami verifikasi. Status terakhir akan ditampilkan
        di halaman tujuan. Muat ulang halaman tersebut jika status belum
        berubah.
      </p>

      {/* Reference */}
      {ref && (
        <div className="bg-slate-50 rounded-lg px-4 py-3 mb-6">
          <p className="text-xs text-slate-400">
            {destination.kind === "billing" ? "Nomor Invoice" : "Nomor Pesanan"}
          </p>
          <p className="font-mono font-bold text-sm">{ref}</p>
        </div>
      )}

      {/* Actions */}
      <div className="flex flex-col gap-3 w-full max-w-xs">
        {destination.kind !== "none" && (
          <Link
            href={destination.href}
            className="flex items-center justify-center gap-2 bg-brand-primary text-brand-primary-foreground py-3 rounded-xl font-medium hover:bg-brand-primary/90 transition-colors"
          >
            <RefreshCw className="h-4 w-4" />
            {destination.kind === "billing"
              ? "Cek Status Tagihan"
              : "Cek Status Pesanan"}
            <ArrowRight className="h-4 w-4" />
          </Link>
        )}

        <Link
          href="/menu"
          className="text-sm text-slate-400 hover:text-slate-600 transition-colors"
        >
          Kembali ke Menu
        </Link>
      </div>

      {/* Auto-redirect indicator */}
      {destination.kind !== "none" && countdown > 0 && (
        <div className="flex items-center gap-2 text-xs text-slate-400 mt-6">
          <Clock className="h-3 w-3" />
          <p>Mengalihkan dalam {countdown} detik...</p>
        </div>
      )}
    </div>
  );
}

export default function PaymentCallbackPage() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center min-h-[60vh]">
          <p className="text-slate-500">Memuat...</p>
        </div>
      }
    >
      <CallbackContent />
    </Suspense>
  );
}
