"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Banknote,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Minus,
  Printer,
  Plus,
  QrCode,
  Search,
  ShoppingCart,
  Store,
  Trash2,
  UtensilsCrossed,
  ShoppingBag,
  Truck,
  User,
  X,
} from "lucide-react";
import { toast } from "sonner";
import api from "@/lib/axios";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useBranchContext } from "@/hooks/use-branch-context";
import { orderService, type Order } from "@/services/order.service";
import { PrintBillDialog } from "@/components/admin/orders/print-bill-dialog";
import { DesktopPrintBadge } from "@/components/admin/desktop-print-badge";
import { paymentService } from "@/services/payment.service";
import { customerService } from "@/services/customer.service";
import { KasirQrisScreen } from "@/components/admin/orders/kasir-qris-screen";
import { CashierTableMap } from "@/components/admin/table-layout/cashier-table-map";
import type { CashierLayoutItem } from "@/components/admin/table-layout/cashier-table-map.helpers";
import { layoutService } from "@/services/layout.service";
import { isShiftNotOpen } from "@/lib/api-error-handler";
import { notifyShiftNotOpen } from "@/lib/notify-shift";
import {
  openConfirmedReceiptTab,
  receiptHrefFor,
} from "@/lib/receipt-window";

// ============================================================
// Types
// ============================================================

interface OptionGroup {
  id: string;
  name: string;
  type: string;
  isRequired: boolean;
  minSelect: number;
  maxSelect: number;
  options: Array<{
    id: string;
    name: string;
    priceAdjustment: number;
  }>;
}

interface Addon {
  id: string;
  name: string;
  price: number;
}

interface Category {
  id: string;
  name: string;
}

interface Product {
  id: string;
  name: string;
  description?: string;
  price: number;
  imageUrl?: string;
  category: { id: string; name: string } | null;
  optionGroups: OptionGroup[];
  addons: Addon[];
  stock: number | null;
  hasBranchProduct: boolean;
}

interface TableRow {
  id: string;
  number: number;
  name: string;
  capacity: number;
  status: string;
  branchId: string | null;
}

interface Selection {
  groupId: string;
  groupName: string;
  optionId: string;
  optionName: string;
  priceAdjustment: number;
}

interface CartLine {
  key: string;
  productId: string;
  name: string;
  basePrice: number;
  quantity: number;
  selections?: Selection[];
  addons?: Array<{ addonId: string; name: string; price: number; quantity: number }>;
  notes?: string;
}

interface CustomizationState {
  selections: Record<string, string | string[]>;
  addons: Record<string, number>;
  quantity: number;
  notes: string;
}

// ============================================================
// Helpers
// ============================================================

const rupiah = (v: string | number) =>
  `Rp${Number(v).toLocaleString("id-ID")}`;

function normalizeProduct(p: Product): Product {
  return {
    ...p,
    price: Number(p.price) || 0,
    stock: p.stock != null ? Number(p.stock) : null,
    hasBranchProduct: !!p.hasBranchProduct,
    optionGroups: (p.optionGroups || []).map((g) => ({
      ...g,
      options: (g.options || []).map((o) => ({
        ...o,
        priceAdjustment: Number(o.priceAdjustment) || 0,
      })),
    })),
    addons: (p.addons || []).map((a) => ({
      ...a,
      price: Number(a.price) || 0,
    })),
  };
}

/**
 * Kasir product thumbnail: fixed 4:3 container so cards never shift when the
 * image loads, with a graceful placeholder for products without an image and
 * for broken URLs (the browser's broken-image glyph never appears). Reuses
 * the existing `Product.imageUrl` / local /uploads/products/... served by the
 * current upload system — no new upload mechanism.
 */
function SafeProductImage({ url, alt }: { url?: string | null; alt: string }) {
  const [broken, setBroken] = useState(false);
  return (
    <div className="relative w-full aspect-[4/3] bg-gradient-to-br from-gray-100 to-gray-50 overflow-hidden flex-shrink-0 rounded-lg">
      {url && !broken ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={url}
          alt={alt}
          className="w-full h-full object-cover"
          loading="lazy"
          onError={() => setBroken(true)}
        />
      ) : (
        <div className="w-full h-full flex items-center justify-center">
          <UtensilsCrossed className="h-6 w-6 text-gray-300" />
        </div>
      )}
    </div>
  );
}

function hasCustomization(product: Product): boolean {
  const hasActiveGroup = (product.optionGroups || []).some(
    (group) =>
      Array.isArray(group.options) && group.options.length > 0
  );
  const hasActiveAddon = (product.addons || []).length > 0;
  return hasActiveGroup || hasActiveAddon;
}

function isSoldOut(product: Product): boolean {
  return product.stock != null && product.stock <= 0;
}

/**
 * Product has no BranchProduct row for the working branch → it is not yet
 * curated/available for sale there. Only meaningful when a branch context is
 * active (stock != null), which is always the case on this page.
 */
function isUnconfigured(product: Product): boolean {
  return product.stock != null && !product.hasBranchProduct;
}

function unitPriceOf(line: CartLine): number {
  const sel = (line.selections || []).reduce(
    (sum, s) => sum + Number(s.priceAdjustment || 0),
    0
  );
  const addons = (line.addons || []).reduce(
    (sum, a) => sum + Number(a.price || 0) * a.quantity,
    0
  );
  return line.basePrice + sel + addons;
}

function lineTotal(line: CartLine): number {
  return unitPriceOf(line) * line.quantity;
}

/**
 * Unique cart line key. Module-scope so it is not subject to the React
 * component purity rules (event handlers may call it freely).
 */
function makeCartKey(productId: string): string {
  return `${productId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

// ============================================================
// Struk di tab baru (auto buka + cetak sekali)
//
// Tunai: tab struk dibuka SINKRON di dalam gesture klik Bayar — sebelum
// `await` apa pun — supaya popup blocker tidak memblokir. Tab itu dibiarkan
// kosong sampai server mengonfirmasi pembayaran, lalu diarahkan ke halaman
// struk dengan `?autoprint=1` (halaman struk mencetak tepat satu kali). Bila
// pembayaran gagal/dibatalkan, tab ditutup lagi.
//
// QRIS: saat pesanan dibuat TIDAK ada tab struk / placeholder yang dibuka.
// Tab struk hanya dibuka di callback `onPaid`, yaitu setelah status order
// yang diperbarui webhook iPaymu menyatakan lunas.
// ============================================================

const RECEIPT_WINDOW_NAME = "tersaji-receipt";

function openReceiptWindow(): Window | null {
  try {
    return window.open("", RECEIPT_WINDOW_NAME);
  } catch {
    return null;
  }
}

function customizationLabel(line: CartLine): string {
  const parts: string[] = [];
  for (const s of line.selections || []) {
    parts.push(s.optionName);
  }
  for (const a of line.addons || []) {
    parts.push(`+${a.name} x${a.quantity}`);
  }
  if (line.notes) parts.push(`Catatan: ${line.notes}`);
  return parts.join(" · ");
}

// ============================================================
// Admin cart persistence (per branch)
//
// The kasir cart is namespaced under `admin_cart_<branchId>` so each branch
// keeps its own basket with prices snapshotted from that branch's menu at
// add time. Branch switching reloads the page; on mount the active branch's
// namespace is loaded, so carts are never mixed across branches.
// localStorage is only a key namespace — authorization stays server-side.
// ============================================================

function isAdminCartSelection(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const s = value as Record<string, unknown>;
  return (
    typeof s.groupId === "string" &&
    typeof s.groupName === "string" &&
    typeof s.optionId === "string" &&
    typeof s.optionName === "string" &&
    typeof s.priceAdjustment === "number" &&
    Number.isFinite(s.priceAdjustment)
  );
}

function isAdminCartAddon(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const a = value as Record<string, unknown>;
  return (
    typeof a.addonId === "string" &&
    typeof a.name === "string" &&
    typeof a.price === "number" &&
    Number.isFinite(a.price) &&
    typeof a.quantity === "number" &&
    Number.isInteger(a.quantity) &&
    a.quantity > 0
  );
}

function isValidAdminCartLine(item: unknown): item is CartLine {
  if (!item || typeof item !== "object") return false;
  const o = item as Record<string, unknown>;
  if (
    typeof o.key !== "string" ||
    typeof o.productId !== "string" ||
    typeof o.name !== "string" ||
    typeof o.quantity !== "number" ||
    !Number.isInteger(o.quantity) ||
    o.quantity <= 0 ||
    typeof o.basePrice !== "number" ||
    !Number.isFinite(o.basePrice)
  ) {
    return false;
  }
  if (
    o.selections !== undefined &&
    (!Array.isArray(o.selections) || !o.selections.every(isAdminCartSelection))
  ) {
    return false;
  }
  if (
    o.addons !== undefined &&
    (!Array.isArray(o.addons) || !o.addons.every(isAdminCartAddon))
  ) {
    return false;
  }
  if (o.notes !== undefined && typeof o.notes !== "string") return false;
  return true;
}

function adminCartKey(branchId: string): string {
  return `admin_cart_${branchId}`;
}

function loadAdminCart(branchId: string): CartLine[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(adminCartKey(branchId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isValidAdminCartLine) : [];
  } catch {
    return [];
  }
}

function saveAdminCart(branchId: string, items: CartLine[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(adminCartKey(branchId), JSON.stringify(items));
  } catch {
    // Storage full/unavailable — the in-memory cart still works this visit.
  }
}

// ============================================================
// Customization Modal (variants / addons / notes)
// ============================================================

function CustomizeModal({
  product,
  initial,
  onClose,
  onConfirm,
}: {
  product: Product;
  initial?: CartLine | null;
  onClose: () => void;
  onConfirm: (state: CustomizationState) => void;
}) {
  const [state, setState] = useState<CustomizationState>(() => {
    const selections: Record<string, string | string[]> = {};
    for (const s of initial?.selections || []) {
      const group = product.optionGroups.find((g) => g.id === s.groupId);
      if (group?.type === "MULTI") {
        const existing = selections[s.groupId];
        selections[s.groupId] = Array.isArray(existing)
          ? [...existing, s.optionId]
          : [s.optionId];
      } else {
        selections[s.groupId] = s.optionId;
      }
    }
    // Auto-select the first option of required SINGLE groups when adding new.
    if (!initial) {
      for (const group of product.optionGroups) {
        if (group.isRequired && group.type === "SINGLE" && group.options.length > 0) {
          selections[group.id] = group.options[0].id;
        }
      }
    }
    const addons: Record<string, number> = {};
    for (const a of initial?.addons || []) addons[a.addonId] = a.quantity;
    return {
      selections,
      addons,
      quantity: initial?.quantity || 1,
      notes: initial?.notes || "",
    };
  });

  const unitPrice =
    Number(product.price) +
    (() => {
      let adj = 0;
      for (const group of product.optionGroups) {
        const selected = state.selections[group.id];
        if (!selected) continue;
        const ids = Array.isArray(selected) ? selected : [selected];
        for (const oid of ids) {
          const opt = group.options.find((o) => o.id === oid);
          if (opt) adj += Number(opt.priceAdjustment) || 0;
        }
      }
      return adj;
    })() +
    Object.entries(state.addons).reduce(
      (sum, [id, qty]) =>
        sum + (Number(product.addons.find((a) => a.id === id)?.price) || 0) * qty,
      0
    );

  const isMulti = (group: OptionGroup) => group.type === "MULTI";

  const handleGroupSelect = (groupId: string, optionId: string, group: OptionGroup) => {
    if (isMulti(group)) {
      setState((prev) => {
        const current = prev.selections[groupId];
        const arr = Array.isArray(current) ? current : current ? [current] : [];
        const selected = arr.includes(optionId);
        if (!selected && arr.length >= group.maxSelect) {
          toast.error(`Maksimal pilih ${group.maxSelect} opsi`);
          return prev;
        }
        const next = selected
          ? arr.filter((id) => id !== optionId)
          : [...arr, optionId];
        return { ...prev, selections: { ...prev.selections, [groupId]: next } };
      });
    } else {
      setState((prev) => ({
        ...prev,
        selections: { ...prev.selections, [groupId]: optionId },
      }));
    }
  };

  const toggleAddon = (addonId: string) => {
    setState((prev) => ({
      ...prev,
      addons: { ...prev.addons, [addonId]: prev.addons[addonId] ? 0 : 1 },
    }));
  };

  const isValid = product.optionGroups.every((group) => {
    if (!group.isRequired) return true;
    const selected = state.selections[group.id];
    if (!selected) return false;
    if (isMulti(group)) {
      const arr = Array.isArray(selected) ? selected : [selected];
      return arr.length >= group.minSelect && arr.length <= group.maxSelect;
    }
    return true;
  });

  const total = unitPrice * state.quantity;

  return (
    <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div className="relative bg-white w-full sm:max-w-md max-h-[90vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl">
        <div className="sticky top-0 bg-white border-b border-slate-100 px-4 py-3 flex items-center justify-between">
          <div>
            <h2 className="font-bold text-base">{product.name}</h2>
            <p className="text-sm text-slate-500">{rupiah(product.price)}</p>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center hover:bg-gray-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="px-4 py-4 space-y-5">
          {product.optionGroups.map((group) => (
            <div key={group.id}>
              <div className="flex items-center gap-2 mb-2">
                <h3 className="text-sm font-medium">{group.name}</h3>
                {group.isRequired && (
                  <span className="text-[10px] bg-red-50 text-red-600 px-1.5 py-0.5 rounded-full font-medium">
                    Wajib
                  </span>
                )}
                {isMulti(group) && (
                  <span className="text-[10px] bg-slate-100 text-slate-500 px-1.5 py-0.5 rounded-full">
                    {group.minSelect > 0
                      ? `Pilih ${group.minSelect}-${group.maxSelect}`
                      : `Hingga ${group.maxSelect}`}
                  </span>
                )}
              </div>
              <div className="space-y-1.5">
                {group.options.map((option) => {
                  const isSelected = isMulti(group)
                    ? (() => {
                        const val = state.selections[group.id];
                        const arr = Array.isArray(val) ? val : val ? [val] : [];
                        return arr.includes(option.id);
                      })()
                    : state.selections[group.id] === option.id;
                  return (
                    <button
                      key={option.id}
                      onClick={() => handleGroupSelect(group.id, option.id, group)}
                      className={`w-full flex items-center justify-between p-3 rounded-lg border-2 transition-colors text-sm ${
                        isSelected
                          ? "border-brand-primary bg-brand-secondary text-brand-primary"
                          : "border-slate-200 hover:border-brand-primary/40"
                      }`}
                    >
                      <span>{option.name}</span>
                      {Number(option.priceAdjustment) !== 0 && (
                        <span className="text-slate-500 text-xs">
                          {Number(option.priceAdjustment) > 0 ? "+" : ""}
                          Rp{Math.abs(Number(option.priceAdjustment)).toLocaleString("id-ID")}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}

          {product.addons.length > 0 && (
            <div>
              <h3 className="text-sm font-medium mb-2">Tambahan</h3>
              <div className="space-y-1.5">
                {product.addons.map((addon) => {
                  const qty = state.addons[addon.id] || 0;
                  return (
                    <div
                      key={addon.id}
                      className="flex items-center justify-between p-3 rounded-lg border border-slate-200"
                    >
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => toggleAddon(addon.id)}
                          className={`w-4 h-4 rounded border-2 flex items-center justify-center ${
                            qty > 0 ? "border-brand-primary bg-brand-primary" : "border-gray-300"
                          }`}
                        >
                          {qty > 0 && (
                            <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                            </svg>
                          )}
                        </button>
                        <span className="text-sm">{addon.name}</span>
                      </div>
                      <span className="text-xs text-slate-500">
                        + {rupiah(addon.price)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <h3 className="text-sm font-medium mb-2">Jumlah</h3>
            <div className="flex items-center gap-3">
              <button
                onClick={() =>
                  setState((prev) => ({
                    ...prev,
                    quantity: Math.max(1, prev.quantity - 1),
                  }))
                }
                className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center hover:bg-gray-200"
              >
                <Minus className="h-4 w-4" />
              </button>
              <span className="w-10 text-center text-lg font-bold">{state.quantity}</span>
              <button
                onClick={() =>
                  setState((prev) => ({ ...prev, quantity: prev.quantity + 1 }))
                }
                className="w-10 h-10 rounded-full bg-brand-primary text-brand-primary-foreground flex items-center justify-center hover:bg-brand-primary/90"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div>
            <h3 className="text-sm font-medium mb-2">
              Catatan <span className="text-slate-400 font-normal">(opsional)</span>
            </h3>
            <textarea
              value={state.notes}
              onChange={(e) => setState((prev) => ({ ...prev, notes: e.target.value }))}
              placeholder="Contoh: Es batu sedikit, tanpa sambal..."
              rows={2}
              className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-primary focus:border-transparent resize-none"
            />
          </div>
        </div>

        <div className="sticky bottom-0 bg-white border-t border-slate-100 px-4 py-3">
          <button
            onClick={() => onConfirm(state)}
            disabled={!isValid}
            className="w-full bg-brand-primary text-brand-primary-foreground py-3 rounded-xl font-medium hover:bg-brand-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
          >
            <span>{initial ? "Simpan Perubahan" : "Tambah ke Pesanan"}</span>
            <span className="font-bold">{rupiah(total)}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

// ============================================================
// Main Page — Kasir Buat Pesanan Manual
// ============================================================

export default function KasirManualOrderPage() {
  const { session, branchId, branches, isLoading: ctxLoading } = useBranchContext();

  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [menuLoading, setMenuLoading] = useState(true);
  const [menuError, setMenuError] = useState<string | null>(null);
  const [tables, setTables] = useState<TableRow[]>([]);
  const [tableLayoutItems, setTableLayoutItems] = useState<CashierLayoutItem[]>(
    []
  );
  const [tableLayoutZones, setTableLayoutZones] = useState<import("@/services/layout.service").LayoutZoneView[]>([]);

  // Product picker filters
  const [searchQuery, setSearchQuery] = useState("");
  const [activeCategoryId, setActiveCategoryId] = useState<string>("all");

  // Cart (persisted per branch under `admin_cart_<branchId>`)
  const [cart, setCart] = useState<CartLine[]>([]);
  const [cartHydrated, setCartHydrated] = useState(false);
  const cartHydratedRef = useRef(false);
  const cartBranchRef = useRef<string | null>(null);

  // Customization modal
  const [customizing, setCustomizing] = useState<{ product: Product; line?: CartLine } | null>(null);

  // Order details
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [customerMatches, setCustomerMatches] = useState<Array<{ id: string; name?: string | null; phone?: string | null }>>([]);
  const [orderType, setOrderType] = useState<"DINE_IN" | "TAKEAWAY" | "DELIVERY">("DINE_IN");
  const [tableId, setTableId] = useState("");
  const [notes, setNotes] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<"CASH" | "QRIS">("CASH");

  // Submission
  const [submitting, setSubmitting] = useState(false);
  const [phase, setPhase] = useState<"pick" | "cash" | "qris" | "paid-success">("pick");
  const [createdOrder, setCreatedOrder] = useState<Order | null>(null);
  const [cashierPaymentId, setCashierPaymentId] = useState<string | null>(null);
  const [cashReceivedRaw, setCashReceivedRaw] = useState("");
  // Receipt preview dialog. Closing it (button / Esc / click outside) returns
  // the cashier to a fresh order form — the paid order itself is untouched.
  const [receiptOpen, setReceiptOpen] = useState(false);
  // True when the browser refused the receipt tab opened on the payment click;
  // the dialog then shows a real <a target="_blank"> fallback.
  const [receiptPopupBlocked, setReceiptPopupBlocked] = useState(false);
  const receiptWindowRef = useRef<Window | null>(null);

  const workingBranch =
    branchId
      ? branches.find((b) => b.id === branchId) ?? null
      : branches.length === 1
        ? branches[0]
        : null;

  const workingBranchId = workingBranch?.id ?? null;

  useEffect(() => {
    const term = `${customerName.trim()} ${customerPhone.trim()}`.trim();
    if (term.length < 2 || customerId) {
      setCustomerMatches([]);
      return;
    }
    const timer = setTimeout(() => {
      customerService.searchForOrder(term)
        .then(setCustomerMatches)
        .catch(() => setCustomerMatches([]));
    }, 250);
    return () => clearTimeout(timer);
  }, [customerName, customerPhone, customerId]);

  // ============================================================
  // Data loading — branch-scoped menu (reuses /api/public/menu so the kasir
  // sees exactly what the customer sees at this branch: BranchProduct
  // availability → price override → stock, never another branch's products).
  // ============================================================
  useEffect(() => {
    if (ctxLoading || !workingBranch || !session) return;
    let alive = true;
    (async () => {
      setMenuLoading(true);
      setMenuError(null);
      try {
        const res = await api.get("/public/menu", {
          params: {
            restaurantId: session.restaurantId,
            branchCode: workingBranch.code,
          },
        });
        if (!alive) return;
        setCategories(res.data.data.categories || []);
        setProducts(
          (res.data.data.products || []).map((p: Product) => normalizeProduct(p))
        );
      } catch (error) {
        if (!alive) return;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const msg = (error as any)?.response?.data?.message;
        setMenuError(
          typeof msg === "string" && msg ? msg : "Gagal memuat menu cabang"
        );
      } finally {
        if (alive) setMenuLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [ctxLoading, workingBranch, session]);

  // Tables (admin-scoped endpoint; filtered to the working branch so the
  // picker never offers a table the server would reject as cross-branch).
  useEffect(() => {
    if (!workingBranch) return;
    let alive = true;
    (async () => {
      try {
        const res = await api.get("/tables");
        if (!alive) return;
        setTables(
          (res.data.data || []).filter(
            (t: TableRow) => !t.branchId || t.branchId === workingBranch.id
          )
        );
      } catch {
        if (!alive) return;
        setTables([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [workingBranch]);

  // Floor-layout shapes for the DINE_IN table picker (reuses the layout
  // editor's data). A failure is NOT a blocker — the grid falls back to
  // RECTANGLE cards so the picker always works.
  useEffect(() => {
    if (!workingBranch?.id) return;
    let alive = true;
    Promise.resolve()
      .then(() => layoutService.getAdminBranchLayout(workingBranch.id))
      .then((layout) => {
        if (!alive) return;
        setTableLayoutItems(layout.items);
        setTableLayoutZones(layout.zones ?? []);
      })
      .catch(() => {
        if (!alive) return;
        setTableLayoutItems([]);
        setTableLayoutZones([]);
      });
    return () => {
      alive = false;
    };
  }, [workingBranch]);

  // Hydrate this branch's persisted cart exactly once, after branch context
  // is ready. Branch switching reloads the whole page, so this always loads
  // the namespace of the branch currently being viewed — carts never leak
  // across branches.
  useEffect(() => {
    if (ctxLoading || !workingBranchId || cartHydratedRef.current) return;
    cartHydratedRef.current = true;
    const stored = loadAdminCart(workingBranchId);
    setCart(stored);
    cartBranchRef.current = workingBranchId;
    setCartHydrated(true);
  }, [ctxLoading, workingBranchId]);

  // Persist every cart change to the active branch's namespace. Guarded by
  // cartHydrated so the initial empty state never clobbers a stored cart.
  useEffect(() => {
    if (!cartHydrated || !workingBranchId) return;
    saveAdminCart(workingBranchId, cart);
  }, [cart, cartHydrated, workingBranchId]);

  // ============================================================
  // Cart operations
  // ============================================================

  const cartQtyForProduct = useCallback(
    (productId: string) =>
      cart
        .filter((l) => l.productId === productId)
        .reduce((sum, l) => sum + l.quantity, 0),
    [cart]
  );

  const addSimple = (product: Product) => {
    if (isUnconfigured(product)) {
      toast.error(`${product.name} belum tersedia di cabang ini`);
      return;
    }
    if (isSoldOut(product)) {
      toast.error(`${product.name} sudah habis`);
      return;
    }
    if (hasCustomization(product)) {
      setCustomizing({ product });
      return;
    }
    const key = makeCartKey(product.id);
    setCart((prev) => [...prev, { key, productId: product.id, name: product.name, basePrice: product.price, quantity: 1 }]);
  };

  const confirmCustomize = (state: CustomizationState) => {
    if (!customizing) return;
    const { product, line } = customizing;
    if (isUnconfigured(product)) {
      toast.error(`${product.name} belum tersedia di cabang ini`);
      setCustomizing(null);
      return;
    }
    if (isSoldOut(product)) {
      toast.error(`${product.name} sudah habis`);
      setCustomizing(null);
      return;
    }
    const selections: Selection[] = product.optionGroups
      .map((group) => {
        const selectedVal = state.selections[group.id];
        if (!selectedVal) return null;
        const ids = Array.isArray(selectedVal) ? selectedVal : [selectedVal];
        return ids
          .map((oid) => {
            const option = group.options.find((o) => o.id === oid);
            if (!option) return null;
            return {
              groupId: group.id,
              groupName: group.name,
              optionId: option.id,
              optionName: option.name,
              priceAdjustment: Number(option.priceAdjustment) || 0,
            };
          })
          .filter(Boolean) as Selection[];
      })
      .flat()
      .filter(Boolean) as Selection[];

    const addons = product.addons
      .map((addon) => {
        const qty = state.addons[addon.id] || 0;
        if (qty <= 0) return null;
        return { addonId: addon.id, name: addon.name, price: Number(addon.price) || 0, quantity: qty };
      })
      .filter(Boolean) as Array<{ addonId: string; name: string; price: number; quantity: number }>;

    const nextLine: CartLine = {
      key: line?.key || makeCartKey(product.id),
      productId: product.id,
      name: product.name,
      basePrice: product.price,
      quantity: state.quantity,
      selections,
      addons,
      notes: state.notes || undefined,
    };

    setCart((prev) =>
      line ? prev.map((l) => (l.key === line.key ? nextLine : l)) : [...prev, nextLine]
    );
    setCustomizing(null);
    toast.success(`${product.name} ditambahkan`);
  };

  const changeQty = (key: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((l) => {
          if (l.key !== key) return l;
          const product = products.find((p) => p.id === l.productId);
          const stock = product?.stock;
          const next = l.quantity + delta;
          if (next < 1) return null; // remove at 0
          if (stock != null && next > stock) {
            toast.error(`Stok ${l.name} tersisa ${stock}`);
            return l;
          }
          return { ...l, quantity: next };
        })
        .filter(Boolean) as CartLine[]
    );
  };

  const removeLine = (key: string) => {
    setCart((prev) => prev.filter((l) => l.key !== key));
  };

  // ============================================================
  // Derived totals (display-only; server recomputes everything)
  // ============================================================
  const subtotal = cart.reduce((s, l) => s + lineTotal(l), 0);
  const isDineIn = orderType === "DINE_IN";
  // H5 — the server no longer applies a hardcoded tax/service charge; the
  // bill is exactly the subtotal, so the preview matches what is persisted.
  const grandTotal = subtotal;

  // Halaman struk khusus (tab baru) — auth + restaurantId/branchId divalidasi
  // server oleh /api/orders/by-number/[orderNumber].
  const receiptHref = createdOrder
    ? receiptHrefFor(createdOrder.orderNumber, false)
    : null;
  const receiptAutoPrintHref = createdOrder
    ? receiptHrefFor(createdOrder.orderNumber, true)
    : null;

  const openReceiptTab = useCallback(() => {
    const win = openReceiptWindow();
    receiptWindowRef.current = win;
    setReceiptPopupBlocked(!win || win.closed);
    return win;
  }, []);

  // Drop every reference to the receipt window (never keep a stale one).
  const closeReceiptTab = useCallback(() => {
    const win = receiptWindowRef.current;
    receiptWindowRef.current = null;
    if (win && !win.closed) win.close();
  }, []);

  // QRIS only — open the receipt tab on a server-confirmed PAID order. No tab
  // is opened (and no placeholder painted) while the QRIS is still pending.
  const openConfirmedReceipt = useCallback((orderNumber: string) => {
    const { outcome } = openConfirmedReceiptTab(orderNumber, (url, name) =>
      window.open(url, name)
    );
    // The tab is already on the autoprint receipt URL, so the reference is
    // dropped right away — nothing here may close the cashier's receipt.
    receiptWindowRef.current = null;
    setReceiptPopupBlocked(outcome === "blocked");
    if (outcome === "blocked") setReceiptOpen(true);
    return outcome;
  }, []);

  const redirectReceiptTab = useCallback((orderNumber: string): boolean => {
    const win = receiptWindowRef.current;
    receiptWindowRef.current = null;
    if (!win || win.closed) {
      setReceiptPopupBlocked(true);
      return false;
    }
    try {
      win.location.replace(receiptHrefFor(orderNumber, true));
      return true;
    } catch {
      try {
        win.close();
      } catch {
        // Window already gone.
      }
      setReceiptPopupBlocked(true);
      return false;
    }
  }, []);

  // A blank receipt tab pre-opened for a cash payment must not be left behind
  // when the cashier leaves this page before it is redirected.
  useEffect(
    () => () => {
      const win = receiptWindowRef.current;
      receiptWindowRef.current = null;
      if (win && !win.closed) win.close();
    },
    []
  );

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      if (activeCategoryId !== "all" && p.category?.id !== activeCategoryId) return false;
      if (q) {
        const hay = `${p.name} ${p.description || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [products, searchQuery, activeCategoryId]);

  // ============================================================
  // Order + payment submission (reuses existing engines)
  // ============================================================

  const handleSubmit = async () => {
    if (cart.length === 0) {
      toast.error("Keranjang kosong");
      return;
    }
    if (!customerName.trim()) {
      toast.error("Nama pelanggan wajib diisi");
      return;
    }
    if (isDineIn && !tableId) {
      toast.error("Pilih meja untuk dine-in");
      return;
    }
    if (cart.length > 0 && cartBranchRef.current !== workingBranch?.id) {
      toast.error(
        "Keranjang tidak cocok dengan cabang aktif. Kosongkan lalu pilih item ulang."
      );
      return;
    }
    // QRIS opens NO receipt tab here: the tab is opened only in `onPaid`, after
    // the webhook-confirmed PAID status lands.
    setSubmitting(true);
    try {
      // 1. Find-or-create the customer (restaurant from session, server-side).
      const customer = customerId
        ? { id: customerId }
        : await customerService.findOrCreateCustomer({
            name: customerName.trim(),
            phone: customerPhone.trim() || undefined,
          });

      // 2. Create the order — server validates products, branch stock,
      //    variants/addons and recomputes all prices.
      const items = cart.map((l) => ({
        productId: l.productId,
        quantity: l.quantity,
        ...(l.selections && l.selections.length > 0 ? { selections: l.selections } : {}),
        ...(l.addons && l.addons.length > 0 ? { addons: l.addons } : {}),
        ...(l.notes ? { notes: l.notes } : {}),
      }));
      const orderRes = await api.post("/orders", {
        customerId: customer.id,
        orderType,
        tableId: isDineIn ? tableId : undefined,
        items,
        notes: notes.trim() || undefined,
      });
      const order = orderRes.data.data as Order;
      setCreatedOrder(order);
      setPhase(paymentMethod === "CASH" ? "cash" : "qris");
    } catch (error) {
      closeReceiptTab();
      setReceiptPopupBlocked(false);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const msg = (error as any)?.response?.data?.message;
      // A cashier without an open shift is blocked BEFORE the order is
      // created (POST /api/orders enforces SHIFT_NOT_OPEN), so no order row,
      // payment row or stock change exists. Surface the actionable shift
      // notification instead of a generic error.
      if (isShiftNotOpen(error)) {
        notifyShiftNotOpen(msg);
        return;
      }
      toast.error(typeof msg === "string" && msg ? msg : "Gagal membuat pesanan");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCashSubmit = async () => {
    if (!createdOrder) return;
    const due = Number(createdOrder.grandTotal);
    const digits = cashReceivedRaw.replace(/[^\d]/g, "");
    const received = digits ? Number(digits) : 0;
    if (!received || received < due) {
      toast.error("Uang yang diterima kurang dari total tagihan");
      return;
    }
    // Open the receipt tab before any await — the click on "Konfirmasi
    // Pembayaran" is the last user gesture we get.
    openReceiptTab();
    setSubmitting(true);
    try {
      let paymentId = cashierPaymentId;
      if (!paymentId) {
        const created = await paymentService.createPayment(createdOrder.id, {
          method: "KASIR",
        });
        paymentId = created.id;
        setCashierPaymentId(paymentId);
      }
      await paymentService.markCashierPaymentPaid(paymentId, received);
      try {
        setCreatedOrder(await orderService.getOrderByNumberScoped(createdOrder.orderNumber));
      } catch {
        setCreatedOrder({ ...createdOrder, paymentStatus: "PAID" });
      }
      // Redirect the tab already opened on the click; a blocked tab falls back
      // to the direct link inside the (closable) receipt dialog.
      const redirected = redirectReceiptTab(createdOrder.orderNumber);
      setPhase("paid-success");
      if (!redirected) setReceiptOpen(true);
    } catch (error) {
      closeReceiptTab();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const msg = (error as any)?.response?.data?.message;
      if (isShiftNotOpen(error)) {
        notifyShiftNotOpen(msg);
        return;
      }
      toast.error(typeof msg === "string" && msg ? msg : "Gagal memproses pembayaran kasir");
    } finally {
      setSubmitting(false);
    }
  };

  const resetAll = () => {
    closeReceiptTab();
    setReceiptPopupBlocked(false);
    setCart([]);
    setCustomerName("");
    setCustomerPhone("");
    setTableId("");
    setNotes("");
    setCashReceivedRaw("");
    setCashierPaymentId(null);
    setCreatedOrder(null);
    setReceiptOpen(false);
    setPhase("pick");
  };

  // ============================================================
  // Loading / branch guard
  // ============================================================

  if (ctxLoading) {
    return (
      <div className="flex items-center justify-center h-64 text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
    );
  }

  if (!workingBranch) {
    return (
      <div className="space-y-4 max-w-md mx-auto py-16 text-center">
        <Store className="h-10 w-10 mx-auto text-muted-foreground" />
        <h1 className="text-2xl font-bold">Buat Pesanan</h1>
        <p className="text-sm text-muted-foreground">
          Pilih cabang terlebih dahulu untuk membuat pesanan. Kasir hanya dapat
          membuat pesanan pada cabang yang diizinkan.
        </p>
        <Link href="/admin/orders">
          <Button variant="outline">Kembali ke Pesanan</Button>
        </Link>
      </div>
    );
  }

  // ============================================================
  // QRIS payment screen (full page after order creation)
  // ============================================================
  if (phase === "qris" && createdOrder) {
    return (
      <div className="max-w-md mx-auto py-6">
        <div className="flex items-center justify-between mb-4">
          <h1 className="text-2xl font-bold">Pembayaran QRIS</h1>
        </div>
        <KasirQrisScreen
          orderNumber={createdOrder.orderNumber}
          amount={createdOrder.grandTotal}
          backHref="/admin/orders"
          backLabel="Kembali ke Pesanan"
          onPaid={async () => {
            // `onPaid` only fires from the server-side payment status (iPaymu
            // webhook → PAID). Re-read the order and require a server-confirmed
            // PAID before any receipt tab is opened — the client signal alone
            // is never enough.
            let confirmed: Order | null = null;
            try {
              const fresh = await orderService.getOrderByNumberScoped(
                createdOrder.orderNumber
              );
              if (fresh.paymentStatus === "PAID") confirmed = fresh;
            } catch {
              confirmed = null;
            }
            if (confirmed) setCreatedOrder(confirmed);
            setPhase("paid-success");
            if (confirmed) {
              openConfirmedReceipt(createdOrder.orderNumber);
            } else {
              // PAID could not be verified yet: no auto tab, but the cashier
              // can still open the autoprint receipt from the dialog link.
              setReceiptPopupBlocked(true);
              setReceiptOpen(true);
            }
            toast.success("Pembayaran QRIS berhasil");
          }}
        />
        <div className="mt-6 text-center">
          <Button variant="outline" size="sm" onClick={resetAll}>
            Buat Pesanan Baru
          </Button>
        </div>
      </div>
    );
  }

  // ============================================================
  // Cash payment screen
  // ============================================================
  if (phase === "cash" && createdOrder) {
    const due = Number(createdOrder.grandTotal);
    const digits = cashReceivedRaw.replace(/[^\d]/g, "");
    const received = digits ? Number(digits) : 0;
    const change = Math.max(0, received - due);
    const hasInput = cashReceivedRaw.trim().length > 0;
    const insufficient = hasInput && received < due;
    const canSubmit = hasInput && !insufficient && received >= due && !submitting;

    return (
      <div className="max-w-md mx-auto py-6">
        <h1 className="text-2xl font-bold mb-4">Pembayaran Cash</h1>
        <div className="rounded-xl border bg-muted/30 p-3 space-y-1.5 text-sm">
          <div className="flex justify-between">
            <span className="text-muted-foreground">Nomor Pesanan</span>
            <span className="font-mono font-semibold">{createdOrder.orderNumber}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Total Tagihan</span>
            <span className="font-bold text-base tabular-nums">{rupiah(due)}</span>
          </div>
        </div>

        <div className="mt-4 space-y-2">
          <Label htmlFor="cash-received">Uang Diterima (Rp)</Label>
          <Input
            id="cash-received"
            inputMode="numeric"
            autoFocus
            placeholder="0"
            value={cashReceivedRaw}
            onChange={(e) => setCashReceivedRaw(e.target.value)}
            className={insufficient ? "border-red-400" : ""}
          />
          {insufficient && (
            <p className="text-xs font-medium text-red-600">
              Uang yang diterima kurang dari total tagihan
            </p>
          )}
          <Button variant="outline" size="sm" onClick={() => setCashReceivedRaw(String(due))}>
            Uang Pas
          </Button>
        </div>

        <div className="mt-4 rounded-xl bg-slate-100 p-3 flex items-center justify-between">
          <span className="text-sm text-muted-foreground flex items-center gap-1.5">
            <Banknote className="h-4 w-4" />
            Kembalian
          </span>
          <span className={`text-xl font-bold tabular-nums ${insufficient ? "text-red-600" : "text-green-700"}`}>
            {hasInput ? rupiah(change) : "Rp0"}
          </span>
        </div>

        <Button
          className="mt-4 w-full bg-green-600 hover:bg-green-700"
          disabled={!canSubmit}
          onClick={handleCashSubmit}
        >
          {submitting ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : null}
          Konfirmasi Pembayaran
        </Button>
        <div className="mt-3 text-center">
          <Button variant="ghost" size="sm" onClick={resetAll}>
            Batalkan
          </Button>
        </div>
      </div>
    );
  }

  // ============================================================
  // Cash success
  // ============================================================
  if (phase === "paid-success" && createdOrder) {
    return (
      <div className="max-w-md mx-auto py-6">
        <div className="rounded-xl border border-green-200 bg-green-50 p-6 text-center">
          <div className="w-16 h-16 rounded-full bg-green-100 mx-auto flex items-center justify-center">
            <CheckCircle2 className="h-9 w-9 text-green-600" />
          </div>
          <h3 className="text-xl font-bold text-green-700 mt-3">Pembayaran Berhasil</h3>
          <p className="text-sm text-muted-foreground font-mono mt-1">
            {createdOrder.orderNumber}
          </p>
          <div className="mt-3 rounded-lg bg-white border border-green-200 px-4 py-3">
            <p className="text-sm font-semibold text-green-800">
              {rupiah(createdOrder.grandTotal)} telah dibayar
            </p>
          </div>
        </div>
        <div className="mt-4 flex flex-col gap-2">
          {/* Aksi struk di tab baru: anchor asli (target=_blank) supaya tidak
              pernah diblokir popup blocker. */}
          <a
            href={receiptHref ?? undefined}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Button className="w-full">
              <ExternalLink className="mr-2 h-4 w-4" />
              Buka Struk di Tab Baru
            </Button>
          </a>
          <Button
            variant="outline"
            className="w-full"
            onClick={() => setReceiptOpen(true)}
          >
            <Printer className="mr-2 h-4 w-4" />
            Lihat &amp; Cetak Struk
          </Button>
          <Link href={`/admin/orders/${createdOrder.orderNumber}`}>
            <Button variant="outline" className="w-full">
              Lihat Pesanan
            </Button>
          </Link>
          <Button variant="ghost" onClick={resetAll}>
            Buat Pesanan Baru
          </Button>
        </div>
        <PrintBillDialog
          order={createdOrder}
          open={receiptOpen}
          receiptHref={receiptHref}
          receiptAutoPrintHref={receiptAutoPrintHref}
          popupBlocked={receiptPopupBlocked}
          onOpenChange={(open) => {
            setReceiptOpen(open);
            // Tutup/Esc/klik luar selalu melepas kasir ke form pesanan baru;
            // order yang sudah lunas tidak dibatalkan.
            if (!open) resetAll();
          }}
        />
      </div>
    );
  }

  // ============================================================
  // Main POS render
  // ============================================================
  const totalItems = cart.reduce((s, l) => s + l.quantity, 0);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Link href="/admin/orders" className="text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <h1 className="text-2xl font-bold">Buat Pesanan</h1>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-secondary border border-brand-accent px-2.5 py-1 text-xs font-medium text-brand-primary">
            <Store className="h-3.5 w-3.5" />
            {workingBranch.name} ({workingBranch.code})
          </span>
        </div>
        {/* Silent-print indicator — visible only inside the desktop app. */}
        <DesktopPrintBadge />
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        {/* ---------------- Product picker ---------------- */}
        <div className="space-y-4">
          {/* Search */}
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari produk..."
              className="pl-9"
            />
          </div>

          {/* Category chips */}
          <div className="flex gap-2 overflow-x-auto pb-1">
            <button
              onClick={() => setActiveCategoryId("all")}
              className={`flex-shrink-0 rounded-full px-4 py-1.5 text-sm font-medium border transition-colors ${
                activeCategoryId === "all"
                  ? "bg-brand-primary text-brand-primary-foreground border-brand-primary"
                  : "bg-white text-slate-700 border-slate-200 hover:border-brand-primary/40"
              }`}
            >
              Semua
            </button>
            {categories.map((cat) => (
              <button
                key={cat.id}
                onClick={() => setActiveCategoryId(cat.id)}
                className={`flex-shrink-0 rounded-full px-4 py-1.5 text-sm font-medium border transition-colors ${
                  activeCategoryId === cat.id
                    ? "bg-brand-primary text-brand-primary-foreground border-brand-primary"
                    : "bg-white text-slate-700 border-slate-200 hover:border-brand-primary/40"
                }`}
              >
                {cat.name}
              </button>
            ))}
          </div>

          {/* Product grid */}
          {menuLoading ? (
            <div className="flex items-center justify-center py-16 text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : menuError ? (
            <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-center">
              <p className="text-sm text-red-700">{menuError}</p>
            </div>
          ) : filteredProducts.length === 0 ? (
            <div className="text-center py-16 text-muted-foreground">
              Tidak ada produk yang cocok
            </div>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
              {filteredProducts.map((product) => {
                const soldOut = isSoldOut(product);
                const unconfigured = isUnconfigured(product);
                const unavailable = soldOut || unconfigured;
                const qtyInCart = cartQtyForProduct(product.id);
                const needsCustomization = hasCustomization(product);
                return (
                  <div
                    key={product.id}
                    className="bg-white rounded-xl border border-slate-200 p-3 flex flex-col min-w-0"
                  >
                    <SafeProductImage url={product.imageUrl} alt={product.name} />
                    <h3 className="text-sm font-semibold leading-snug line-clamp-2 mt-2">
                      {product.name}
                      {unconfigured && (
                        <span className="ml-1.5 align-middle inline-block bg-amber-100 text-amber-800 text-[10px] font-bold px-1.5 py-0.5 rounded uppercase">
                          Belum Tersedia
                        </span>
                      )}
                      {soldOut && !unconfigured && (
                        <span className="ml-1.5 align-middle inline-block bg-gray-800 text-white text-[10px] font-bold px-1.5 py-0.5 rounded uppercase">
                          Habis
                        </span>
                      )}
                    </h3>
                    <p className="text-sm font-bold text-slate-900 mt-1 tabular-nums">
                      {rupiah(product.price)}
                    </p>
                    <div className="mt-auto pt-2.5">
                      {unavailable ? (
                        <button
                          type="button"
                          disabled
                          title={
                            unconfigured
                              ? "Belum tersedia di cabang ini"
                              : "Stok habis"
                          }
                          className="w-full min-h-10 rounded-lg bg-slate-100 text-slate-400 text-sm font-medium px-3 cursor-not-allowed"
                        >
                          {unconfigured
                            ? "Belum Tersedia di Cabang Ini"
                            : "Habis"}
                        </button>
                      ) : qtyInCart === 0 ? (
                        <button
                          type="button"
                          onClick={() => addSimple(product)}
                          className="w-full min-h-10 rounded-lg bg-brand-primary text-brand-primary-foreground text-sm font-medium hover:bg-brand-primary/90 active:scale-[0.98]"
                        >
                          {needsCustomization ? "Pilih Produk" : "+ Tambah"}
                        </button>
                      ) : (
                        <div className="flex items-center bg-brand-primary rounded-lg overflow-hidden h-10">
                          <button
                            type="button"
                            onClick={() => {
                              const line = cart.find((l) => l.productId === product.id);
                              if (line) changeQty(line.key, -1);
                            }}
                            className="flex-1 h-full flex items-center justify-center text-brand-primary-foreground hover:bg-brand-primary/90 active:scale-95"
                            aria-label={`Kurangi ${product.name}`}
                          >
                            <Minus className="h-4 w-4" />
                          </button>
                          <span className="w-12 text-center text-sm font-bold text-white tabular-nums">
                            {qtyInCart}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              const line = cart.find((l) => l.productId === product.id);
                              if (line) changeQty(line.key, 1);
                            }}
                            className="flex-1 h-full flex items-center justify-center text-brand-primary-foreground hover:bg-brand-primary/90 active:scale-95"
                            aria-label={`Tambah ${product.name}`}
                          >
                            <Plus className="h-4 w-4" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* ---------------- Cart + order details ---------------- */}
        <div className="space-y-4 lg:sticky lg:top-6 self-start">
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold flex items-center gap-2">
                <ShoppingCart className="h-4 w-4" />
                Pesanan ({totalItems})
              </h2>
              {cart.length > 0 && (
                <button
                  onClick={() => setCart([])}
                  className="text-xs text-slate-400 hover:text-red-600"
                >
                  Kosongkan
                </button>
              )}
            </div>

            {cart.length === 0 ? (
              <p className="text-sm text-slate-400 text-center py-8">
                Belum ada item — pilih produk dari menu
              </p>
            ) : (
              <div className="mt-3 space-y-2.5 max-h-72 overflow-y-auto pr-1">
                {cart.map((line) => (
                  <div key={line.key} className="rounded-lg border border-slate-100 p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-medium truncate">
                        {line.name}
                        <span className="text-slate-400"> x{line.quantity}</span>
                      </p>
                      <button
                        onClick={() => removeLine(line.key)}
                        className="text-gray-300 hover:text-red-600"
                        aria-label={`Hapus ${line.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    {customizationLabel(line) && (
                      <p className="text-[11px] text-slate-400 truncate">
                        {customizationLabel(line)}
                      </p>
                    )}
                    <div className="mt-1.5 flex items-center justify-between">
                      <div className="flex items-center bg-slate-100 rounded-md overflow-hidden h-7">
                        <button
                          onClick={() => changeQty(line.key, -1)}
                          className="w-7 h-full flex items-center justify-center text-slate-600 hover:bg-gray-200"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="w-7 text-center text-xs font-bold tabular-nums">
                          {line.quantity}
                        </span>
                        <button
                          onClick={() => changeQty(line.key, 1)}
                          className="w-7 h-full flex items-center justify-center text-slate-600 hover:bg-gray-200"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                      <span className="text-sm font-semibold tabular-nums">
                        {rupiah(lineTotal(line))}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Totals */}
            <div className="mt-3 border-t pt-2 space-y-1 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-500">Subtotal</span>
                <span className="tabular-nums">{rupiah(subtotal)}</span>
              </div>
              <div className="flex justify-between font-bold text-base pt-1">
                <span>Total Tagihan</span>
                <span className="tabular-nums">{rupiah(grandTotal)}</span>
              </div>
            </div>
          </div>

          {/* Customer */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <h2 className="font-semibold flex items-center gap-2">
              <User className="h-4 w-4" />
              Pelanggan
            </h2>
            <div className="space-y-1">
              <Label htmlFor="cust-name">Nama</Label>
              <Input
                id="cust-name"
                value={customerName}
                onChange={(e) => { setCustomerName(e.target.value); setCustomerId(null); }}
                placeholder="Nama pelanggan"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="cust-phone">No. HP / WhatsApp (opsional)</Label>
              <Input
                id="cust-phone"
                value={customerPhone}
                onChange={(e) => { setCustomerPhone(e.target.value); setCustomerId(null); }}
                placeholder="081234567890"
                inputMode="tel"
              />
            </div>
            {customerMatches.length > 0 && (
              <div className="rounded-md border divide-y max-h-44 overflow-y-auto">
                {customerMatches.map((customer) => (
                  <button
                    key={customer.id}
                    type="button"
                    className="block w-full px-3 py-2 text-left hover:bg-slate-50"
                    onClick={() => {
                      setCustomerId(customer.id);
                      setCustomerName(customer.name || "");
                      setCustomerPhone(customer.phone || "");
                      setCustomerMatches([]);
                    }}
                  >
                    <span className="block text-sm font-medium">{customer.name || "Tanpa nama"}</span>
                    <span className="block text-xs text-slate-500">{customer.phone || "Tanpa nomor telepon"}</span>
                  </button>
                ))}
              </div>
            )}
            {customerId && <p className="text-xs text-green-700">Pelanggan terdaftar dipilih.</p>}
          </div>

          {/* Order type + table */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <h2 className="font-semibold">Tipe Pesanan</h2>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { value: "DINE_IN" as const, label: "Makan di Tempat", icon: UtensilsCrossed },
                  { value: "TAKEAWAY" as const, label: "Bawa Pulang", icon: ShoppingBag },
                  { value: "DELIVERY" as const, label: "Diantar", icon: Truck },
                ]
              ).map((opt) => {
                const Icon = opt.icon;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setOrderType(opt.value)}
                    className={`flex flex-col items-center gap-1 rounded-lg border-2 p-2.5 text-xs font-medium transition-colors ${
                      orderType === opt.value
                        ? "border-brand-primary bg-brand-secondary text-brand-primary"
                        : "border-slate-200 hover:border-brand-primary/40 text-slate-600"
                    }`}
                  >
                    <Icon className="h-5 w-5" />
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {isDineIn && (
              <div className="space-y-1">
                <Label>Pilih Meja</Label>
                <CashierTableMap
                  tables={tables}
                  layoutItems={tableLayoutItems}
                  zones={tableLayoutZones}
                  selectedTableId={tableId || null}
                  onSelectTable={(id) => setTableId(id)}
                />
              </div>
            )}

            <div className="space-y-1">
              <Label htmlFor="order-notes">Catatan Pesanan (opsional)</Label>
              <textarea
                id="order-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={2}
                placeholder="Catatan untuk dapur / kurir"
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-primary resize-none"
              />
            </div>
          </div>

          {/* Payment method */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <h2 className="font-semibold">Metode Pembayaran</h2>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setPaymentMethod("CASH")}
                className={`flex items-center gap-2 rounded-xl border-2 p-3 text-sm font-medium transition-colors ${
                  paymentMethod === "CASH"
                    ? "border-green-500 bg-green-50 text-green-700"
                    : "border-slate-200 hover:border-green-300 text-slate-600"
                }`}
              >
                <Banknote className="h-5 w-5" />
                Cash / Tunai
              </button>
              <button
                type="button"
                onClick={() => setPaymentMethod("QRIS")}
                className={`flex items-center gap-2 rounded-xl border-2 p-3 text-sm font-medium transition-colors ${
                  paymentMethod === "QRIS"
                    ? "border-brand-primary bg-brand-secondary text-brand-primary"
                    : "border-slate-200 hover:border-brand-primary/40 text-slate-600"
                }`}
              >
                <QrCode className="h-5 w-5" />
                QRIS
              </button>
            </div>
            <Button
              className="w-full"
              size="lg"
              disabled={submitting || cart.length === 0}
              onClick={handleSubmit}
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 mr-1 animate-spin" />
              ) : (
                <CheckCircle2 className="h-4 w-4 mr-1" />
              )}
              Buat Pesanan &amp; {paymentMethod === "CASH" ? "Bayar Cash" : "Bayar QRIS"}
            </Button>
            <p className="text-[11px] text-slate-400 text-center">
              Stok &amp; harga divalidasi server — stok berkurang saat pesanan
              selesai (COMPLETED).
            </p>
          </div>
        </div>
      </div>

      {/* Customization modal */}
      {customizing && (
        <CustomizeModal
          product={customizing.product}
          initial={customizing.line || null}
          onClose={() => setCustomizing(null)}
          onConfirm={confirmCustomize}
        />
      )}
    </div>
  );
}
