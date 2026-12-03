"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Users, ArrowRight, AlertCircle, Table2, CalendarDays } from "lucide-react";
import { toast } from "sonner";
import api from "@/lib/axios";
import { useCart } from "@/hooks/use-cart";
import { useBranding } from "@/hooks/use-branding";

// ============================================================
// Types
// ============================================================

interface TableInfo {
  tableId: string;
  tableNumber: number;
  tableName: string;
  capacity: number;
  status: string;
  branch?: {
    id: string;
    code: string;
    name: string;
  } | null;
  restaurant: {
    id: string;
    name: string;
    branding?: {
      siteName: string;
      logoUrl: string | null;
      primaryColor: string;
      secondaryColor: string;
      accentColor: string;
    };
  };
}

/**
 * Shared QR landing page for both QR payloads:
 * - legacy `/t/{tableNumber}` (branchCode = null)
 * - multi-branch `/t/{branchCode}/{tableNumber}` (branchCode set)
 */
export default function TableLanding({
  tableNumberParam,
  branchCodeParam,
}: {
  tableNumberParam: string;
  branchCodeParam?: string | null;
}) {
  const router = useRouter();
  const { setTableContext } = useCart();
  const { applyBranding } = useBranding();
  const [tableInfo, setTableInfo] = useState<TableInfo | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [visitorCount, setVisitorCount] = useState<string>("1");
  const [isContinuing, setIsContinuing] = useState(false);

  const loadTableInfo = async () => {
    try {
      const params = new URLSearchParams({ number: tableNumberParam });
      if (branchCodeParam) {
        params.set("branchCode", branchCodeParam);
      }
      const res = await api.get(`/public/tables/lookup?${params.toString()}`);
      setTableInfo(res.data.data);

      // Apply the tenant's website branding so the landing page (and the
      // menu we navigate to) already uses the right theme.
      const branding = res.data.data?.restaurant?.branding;
      if (branding) {
        applyBranding({
          siteName: branding.siteName,
          logoUrl: branding.logoUrl,
          primaryColor: branding.primaryColor,
          secondaryColor: branding.secondaryColor,
          accentColor: branding.accentColor,
        });
      }
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Meja tidak ditemukan";
      setError(message);
    } finally {
      setIsLoading(false);
    }
  };

  const isValidVisitorCount = () => {
    const count = parseInt(visitorCount, 10);

    if (isNaN(count) || count < 1) {
      toast.error("Jumlah pengunjung minimal 1 orang");
      return false;
    }

    if (count > 100) {
      toast.error("Jumlah pengunjung terlalu banyak");
      return false;
    }
    return true;
  };

  const applyTableContext = () => {
    const count = parseInt(visitorCount, 10);
    if (!tableInfo) return;

    // Persist table context in cart (branch context included so the menu
    // menu and checkout stay on the right branch).
    setTableContext({
      tableId: tableInfo.tableId,
      tableNumber: tableInfo.tableNumber,
      tableName: tableInfo.tableName,
      restaurantId: tableInfo.restaurant.id,
      visitorCount: count,
      branchId: tableInfo.branch?.id ?? null,
      branchCode: tableInfo.branch?.code ?? null,
      branchName: tableInfo.branch?.name ?? null,
    });
  };

  const handleContinue = () => {
    if (!isValidVisitorCount()) return;
    setIsContinuing(true);
    applyTableContext();
    // Navigate to menu
    router.push("/menu");
  };

  const handleReserve = () => {
    if (!isValidVisitorCount()) return;
    applyTableContext();
    // Navigate to the customer reservation wizard (R5) — the table context
    // pre-fills branch + table there. Ordering state is untouched.
    router.push("/reservasi");
  };

  useEffect(() => {
    const timer = setTimeout(() => loadTableInfo(), 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ============================================================
  // Loading
  // ============================================================

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-4">
        <Loader2 className="h-10 w-10 animate-spin text-slate-400" />
        <p className="text-slate-500 font-medium">Memuat informasi meja...</p>
      </div>
    );
  }

  // ============================================================
  // Error
  // ============================================================

  if (error || !tableInfo) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-4 text-center px-4">
        <div className="w-16 h-16 rounded-full bg-rose-50 flex items-center justify-center">
          <AlertCircle className="h-8 w-8 text-rose-500" />
        </div>
        <h1 className="text-xl font-bold text-slate-900">Meja Tidak Ditemukan</h1>
        <p className="text-slate-500 text-sm max-w-sm">
          {error || "QR code tidak valid atau meja tidak tersedia."}
        </p>
        <button
          onClick={() => router.push("/menu")}
          className="bg-brand-primary text-brand-primary-foreground px-6 py-2 rounded-lg font-medium hover:bg-brand-primary/90 transition-colors"
        >
          Lihat Menu
        </button>
      </div>
    );
  }

  // ============================================================
  // Render
  // ============================================================

  return (
    <div className="flex flex-col items-center justify-center min-h-[60vh] gap-6 px-4">
      {/* Welcome — website branding (logo + site name) */}
      <div className="text-center space-y-2">
        {tableInfo.restaurant.branding?.logoUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={tableInfo.restaurant.branding.logoUrl}
            alt={tableInfo.restaurant.branding.siteName || tableInfo.restaurant.name}
            className="mx-auto h-14 w-14 object-contain"
            onError={(e) => {
              // Hide broken logos instead of showing the broken-image icon.
              e.currentTarget.style.display = "none";
            }}
          />
        )}
        <p className="text-sm text-slate-400">
          {tableInfo.restaurant.branding?.siteName || tableInfo.restaurant.name}
        </p>
        {tableInfo.branch?.name && (
          <p className="text-xs font-medium text-slate-500">
            Cabang {tableInfo.branch.name}
          </p>
        )}
        <h1 className="text-3xl font-bold text-brand-primary">
          Selamat Datang
        </h1>
        <span className="inline-flex items-center gap-1.5 bg-brand-primary text-brand-primary-foreground text-sm font-semibold px-3.5 py-1.5 rounded-full">
          <Table2 className="h-4 w-4" />
          Meja {tableInfo.tableNumber}
        </span>
        <p className="text-xs text-slate-400">
          Kapasitas meja: {tableInfo.capacity} orang
        </p>
      </div>

      {/* Divider */}
      <div className="w-16 h-px bg-slate-200" />

      {/* Visitor Count */}
      <div className="w-full max-w-xs space-y-3">
        <label className="block text-base font-semibold text-slate-900 text-center">
          Berapa orang yang makan?
        </label>
        <div className="flex items-center justify-center gap-4">
          <button
            onClick={() => {
              const current = parseInt(visitorCount, 10) || 1;
              if (current > 1) setVisitorCount(String(current - 1));
            }}
            className="w-12 h-12 rounded-full bg-brand-secondary flex items-center justify-center hover:bg-brand-accent transition-colors text-xl font-bold"
          >
            -
          </button>
          <input
            type="number"
            min="1"
            max="100"
            value={visitorCount}
            onChange={(e) => {
              const val = e.target.value;
              if (val === "" || (parseInt(val, 10) >= 1 && parseInt(val, 10) <= 100)) {
                setVisitorCount(val);
              }
            }}
            className="w-20 text-center text-2xl font-bold border-b-2 border-brand-primary focus:outline-none focus:border-brand-primary bg-transparent py-2 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
          />
          <button
            onClick={() => {
              const current = parseInt(visitorCount, 10) || 1;
              if (current < 100) setVisitorCount(String(current + 1));
            }}
            className="w-12 h-12 rounded-full bg-brand-secondary flex items-center justify-center hover:bg-brand-accent transition-colors text-xl font-bold"
          >
            +
          </button>
        </div>
        <p className="text-center text-xs text-slate-400 flex items-center justify-center gap-1">
          <Users className="h-3 w-3" />
          orang
        </p>
      </div>

      {/* Continue Button */}
      <button
        onClick={handleContinue}
        disabled={isContinuing}
        className="w-full max-w-xs bg-brand-primary text-brand-primary-foreground py-3 rounded-xl font-medium hover:bg-brand-primary/90 transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
      >
        {isContinuing ? (
          <Loader2 className="h-5 w-5 animate-spin" />
        ) : (
          <>
            Mulai Pesan
            <ArrowRight className="h-4 w-4" />
          </>
        )}
      </button>

      {/* Reservasi Meja Ini (R5) — separate CTA that pre-fills branch+table
          on /reservasi without touching ordering/table status. */}
      <button
        onClick={handleReserve}
        disabled={isContinuing}
        className="w-full max-w-xs inline-flex items-center justify-center gap-2 rounded-xl border border-brand-primary/40 bg-brand-secondary/60 text-brand-secondary-foreground py-3 font-medium hover:bg-brand-secondary transition-colors disabled:opacity-50"
      >
        <CalendarDays className="h-4 w-4" />
        Reservasi Meja Ini
      </button>
    </div>
  );
}
