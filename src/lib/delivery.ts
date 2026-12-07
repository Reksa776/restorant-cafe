// ============================================================
// INSTANT DELIVERY — shared display helpers (client + server).
//
// Biteship speaks in courier COMPANY codes ("gojek", "grab") and SERVICE
// codes ("instant", "same_day"). Customers know the brands as GoSend and
// GrabExpress, so every screen renders through these helpers instead of
// echoing raw API codes ("gojek — instant").
//
// Pure functions only: safe to import from a client component and from the
// provider/service layer without pulling in Node APIs.
// ============================================================

export const DELIVERY_COURIER_COMPANIES = ["gojek", "grab"] as const;

/** Normalize provider spellings to Biteship's company codes. */
export function normalizeCourierCode(code: string | null | undefined): string {
  const value = (code || "").trim().toLowerCase();
  if (["gojek", "go-jek", "gosend", "go-send", "go_send"].includes(value)) {
    return "gojek";
  }
  if (["grab", "grabexpress", "grab-express", "grab_express"].includes(value)) {
    return "grab";
  }
  return value;
}

/** Customer-facing courier brand: GoSend / GrabExpress / fallback label. */
export function courierBrandName(
  code: string | null | undefined,
  fallback?: string | null
): string {
  switch (normalizeCourierCode(code)) {
    case "gojek":
      return "GoSend";
    case "grab":
      return "GrabExpress";
    case "mock":
      return "Kurir Internal";
    default: {
      const cleaned = (fallback || code || "").trim();
      return cleaned || "Kurir";
    }
  }
}

function humanizeService(value: string): string {
  return value
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

/** "Instant" / "Same Day" from a Biteship service code. */
export function courierServiceName(
  serviceType: string | null | undefined,
  fallback?: string | null
): string {
  const value = (serviceType || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (value === "instant") return "Instant";
  if (value === "same_day" || value === "sameday") return "Same Day";
  const cleaned = (fallback || serviceType || "").trim();
  return cleaned ? humanizeService(cleaned) : "";
}

/**
 * Full customer-facing label: "GoSend Instant", "GoSend Same Day",
 * "GrabExpress Instant". Falls back to the API-provided names for unknown
 * couriers.
 */
export function courierServiceLabel(
  courierCode: string | null | undefined,
  serviceType: string | null | undefined,
  fallbackCourierName?: string | null,
  fallbackServiceName?: string | null
): string {
  const brand = courierBrandName(courierCode, fallbackCourierName);
  const service = courierServiceName(serviceType, fallbackServiceName);
  return service ? `${brand} ${service}` : brand;
}

/** Tailwind badge colors per courier brand (no external logo assets). */
export function courierAccentClass(code: string | null | undefined): string {
  switch (normalizeCourierCode(code)) {
    case "gojek":
      return "border-emerald-200 bg-emerald-50 text-emerald-700";
    case "grab":
      return "border-green-200 bg-green-50 text-green-700";
    case "mock":
      return "border-slate-200 bg-slate-50 text-slate-600";
    default:
      return "border-slate-200 bg-slate-50 text-slate-600";
  }
}

export const SHIPMENT_STATUS_LABELS: Record<string, string> = {
  PENDING: "Menunggu Kurir",
  ALLOCATING: "Mencari Driver",
  PICKING_UP: "Driver Menuju Outlet",
  IN_DELIVERY: "Sedang Diantar",
  DELIVERED: "Terkirim",
  CANCELLED: "Dibatalkan",
  FAILED: "Gagal Memanggil Driver",
  CANCEL_FAILED: "Gagal Membatalkan Kurir",
  ON_HOLD: "Ditahan Kurir",
  RETURNING: "Dikembalikan ke Outlet",
  RETURNED: "Sudah Dikembalikan",
  DISPOSED: "Dibuang Kurir",
};

export function shipmentStatusLabel(status: string | null | undefined): string {
  const key = (status || "").trim().toUpperCase();
  return SHIPMENT_STATUS_LABELS[key] || status || "-";
}
