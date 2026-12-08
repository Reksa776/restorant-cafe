"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { ArrowLeft, Loader2, Printer } from "lucide-react";
import { orderService, type Order } from "@/services/order.service";
import { OrderReceipt } from "@/components/admin/orders/print-bill-dialog";
import { printReceiptSmart } from "@/lib/desktop-bridge";
import { Button } from "@/components/ui/button";

// ============================================================
// STRUK PESANAN (tab baru)
//
// Halaman struk khusus yang dibuka di tab baru setelah pembayaran. Semua
// angka (subtotal/diskon/pajak/total) dibaca dari Order yang tersimpan —
// halaman ini tidak pernah menghitung ulang uang.
//
// Auth + isolasi tenant ditangani server: halaman berada di bawah /admin dan
// data diambil lewat /api/orders/by-number/[orderNumber] yang memfilter
// restaurantId dari sesi (dan branchId untuk staf yang di-scope cabang).
// ============================================================

export default function OrderReceiptPage({
  params,
}: {
  params: Promise<{ orderNumber: string }>;
}) {
  const [orderNumber, setOrderNumber] = useState<string | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [state, setState] = useState<"loading" | "loaded" | "not_found" | "error">(
    "loading"
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);

  // Deferred past the effect body so React never sees a synchronous setState
  // inside an effect (same pattern as the order detail page).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { orderNumber: num } = await params;
      if (cancelled) return;
      setMounted(true);
      setOrderNumber(num);
    })();
    return () => {
      cancelled = true;
    };
  }, [params]);

  useEffect(() => {
    if (!orderNumber) return;
    let cancelled = false;
    (async () => {
      await Promise.resolve();
      if (cancelled) return;
      setState("loading");
      try {
        const data = await orderService.getOrderByNumberScoped(orderNumber);
        if (cancelled) return;
        setOrder(data);
        setState("loaded");
      } catch (error) {
        if (cancelled) return;
        const response = (
          error as { response?: { status?: number; data?: { message?: string } } }
        )?.response;
        setErrorMessage(response?.data?.message ?? null);
        setState(response?.status === 404 ? "not_found" : "error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [orderNumber]);

  if (state === "loading") {
    return (
      <div className="flex items-center justify-center py-24 text-slate-400">
        <Loader2 className="h-6 w-6 animate-spin" />
      </div>
    );
  }

  if (state !== "loaded" || !order) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold text-slate-900">Struk tidak ditemukan</h1>
        <p className="mt-1 text-sm text-slate-500">
          {state === "not_found"
            ? "Pesanan ini tidak ada di toko Anda."
            : errorMessage || "Gagal memuat struk. Coba lagi dari halaman pesanan."}
        </p>
        <Link
          href="/admin/orders"
          className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-emerald-700 hover:underline"
        >
          <ArrowLeft className="h-4 w-4" /> Kembali ke Pesanan
        </Link>
      </div>
    );
  }

  const siteName =
    order.restaurant?.settings?.siteName || order.restaurant?.name || "Restoran";
  const logoUrl = order.restaurant?.settings?.logoUrl || null;
  const restAddress = order.restaurant?.address || null;
  const restPhone = order.restaurant?.phone || null;

  const receipt = (
    <OrderReceipt
      order={order}
      siteName={siteName}
      logoUrl={logoUrl}
      restAddress={restAddress}
      restPhone={restPhone}
    />
  );

  return (
    <div className="min-h-screen bg-slate-100 py-4 print:bg-white print:py-0">
      <div className="print:hidden mx-auto mb-3 flex w-full max-w-[72mm] items-center justify-between gap-2 px-2">
        <Link
          href={`/admin/orders/${order.orderNumber}`}
          className="inline-flex items-center gap-1 text-sm font-medium text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="h-4 w-4" /> Kembali
        </Link>
        <Button size="sm" onClick={() => void printReceiptSmart()}>
          <Printer className="mr-1 h-4 w-4" /> Cetak
        </Button>
      </div>

      {/* Screen preview */}
      <div className="bill-inner mx-auto w-[72mm] max-w-[72mm] bg-white px-2 py-3 text-[13px] shadow-sm print:hidden">
        {receipt}
      </div>

      {/* Print copy — the global print stylesheet only prints #print-root. */}
      {mounted
        ? createPortal(
            <div id="print-root" className="hidden">
              <div className="bill-inner mx-auto w-[72mm] max-w-[72mm] bg-white px-1 py-2 text-[13px] leading-relaxed">
                {receipt}
              </div>
            </div>,
            document.body
          )
        : null}
    </div>
  );
}
