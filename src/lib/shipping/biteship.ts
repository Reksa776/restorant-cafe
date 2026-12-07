import { prisma } from "@/lib/prisma";
import { decryptSecret } from "@/lib/secret-box";

// ============================================================
// BITESHIP PLATFORM CONFIG — satu sumber kredensial untuk SELURUH tenant.
//
// Kredensial dibaca HANYA dari `PlatformSetting` (Super Admin) dan sudah
// didekripsi, dengan fallback ke `process.env.BITESHIP_API_KEY`. Tabel
// `RestaurantSettings.deliveryApiKey` milik tenant tidak pernah dibaca lagi.
//
// Kontrak ke lapisan lain:
//   - `resolveBiteshipApiKey()`  → status siap pakai + kunci (server-only).
//   - `getPlatformBiteshipConfig()` → konfigurasi mentah untuk panel/test.
//
// Kunci TIDAK pernah dicetak ke log dan TIDAK pernah dikembalikan API dalam
// bentuk asli; panel hanya menerima `****1234`.
// ============================================================

const DEFAULT_BITESHIP_BASE_URL = "https://api.biteship.com";
const REQUEST_TIMEOUT_MS = 10_000;

/**
 * Biteship uses the same host for sandbox and production; the API key
 * (`biteship_test.*`) selects the environment. The override exists so tests
 * can point the provider at a local fake server, and so an operator can route
 * through an approved egress proxy without editing code.
 */
export function getBiteshipBaseUrl(): string {
  const configured = (process.env.BITESHIP_BASE_URL || "").trim();
  return (configured || DEFAULT_BITESHIP_BASE_URL).replace(/\/+$/, "");
}

export const PLATFORM_BITESHIP_DISABLED_MESSAGE =
  "Layanan pengiriman instan (Biteship) belum diaktifkan oleh Super Admin. Hubungi pengelola platform untuk mengaktifkannya.";

export const PLATFORM_BITESHIP_NOT_CONFIGURED_MESSAGE =
  "Layanan pengiriman instan platform aktif, tetapi Biteship API Key belum dikonfigurasi oleh Super Admin.";

export type BiteshipKeySource = "platform" | "env" | null;

export interface PlatformBiteshipConfig {
  /** Sakelar platform (PlatformSetting.biteshipEnabled). */
  enabled: boolean;
  /** Kunci terdekripsi dari platform, fallback env. Server-only. */
  apiKey: string | null;
  /** Secret webhook terdekripsi, fallback env. */
  webhookSecret: string | null;
  source: BiteshipKeySource;
}

export type BiteshipReadinessReason = "ACTIVE" | "DISABLED" | "NOT_CONFIGURED";

export interface BiteshipKeyResolution {
  /** True hanya saat platform mengaktifkan integrasi DAN ada kunci. */
  enabled: boolean;
  apiKey: string | null;
  source: BiteshipKeySource;
  reason: BiteshipReadinessReason;
}

function envApiKey(): string | null {
  return (process.env.BITESHIP_API_KEY || "").trim() || null;
}

function envWebhookSecret(): string | null {
  return (
    (process.env.BITESHIP_WEBHOOK_SECRET || "").trim() ||
    (process.env.DELIVERY_WEBHOOK_SECRET || "").trim() ||
    null
  );
}

/**
 * Read the single platform settings row. A fresh install (table missing / DB
 * unreachable) resolves to "not configured" instead of crashing checkout.
 */
async function readPlatformRow() {
  try {
    return await prisma.platformSetting.findUnique({
      where: { id: "platform" },
      select: {
        biteshipEnabled: true,
        biteshipApiKey: true,
        biteshipWebhookSecret: true,
      },
    });
  } catch (error) {
    console.error("[biteship] Gagal membaca PlatformSetting:", error);
    return null;
  }
}

/** Decrypted platform configuration (internal + Super Admin panel). */
export async function getPlatformBiteshipConfig(): Promise<PlatformBiteshipConfig> {
  const row = await readPlatformRow();
  const platformKey = decryptSecret(row?.biteshipApiKey)?.trim() || null;
  const platformSecret = decryptSecret(row?.biteshipWebhookSecret)?.trim() || null;
  const fallbackKey = envApiKey();

  return {
    enabled: Boolean(row?.biteshipEnabled),
    apiKey: platformKey ?? fallbackKey,
    webhookSecret: platformSecret ?? envWebhookSecret(),
    source: platformKey ? "platform" : fallbackKey ? "env" : null,
  };
}

/**
 * Central resolution used by the delivery service:
 *  - DISABLED        → Super Admin belum menyalakan integrasi.
 *  - NOT_CONFIGURED  → aktif, tetapi tidak ada kunci (panel maupun env).
 *  - ACTIVE          → kunci siap dipakai (tidak pernah dari data tenant).
 */
export async function resolveBiteshipApiKey(): Promise<BiteshipKeyResolution> {
  const config = await getPlatformBiteshipConfig();

  if (!config.enabled) {
    return {
      enabled: false,
      apiKey: null,
      source: config.source,
      reason: "DISABLED",
    };
  }
  if (!config.apiKey) {
    return {
      enabled: false,
      apiKey: null,
      source: null,
      reason: "NOT_CONFIGURED",
    };
  }
  return {
    enabled: true,
    apiKey: config.apiKey,
    source: config.source,
    reason: "ACTIVE",
  };
}

/** Human-readable reason for the tenant UI / API validation message. */
export function platformBiteshipMessage(
  reason: BiteshipReadinessReason
): string | null {
  if (reason === "DISABLED") return PLATFORM_BITESHIP_DISABLED_MESSAGE;
  if (reason === "NOT_CONFIGURED") return PLATFORM_BITESHIP_NOT_CONFIGURED_MESSAGE;
  return null;
}

/** Never expose the full secret: "****1234" (last four characters). */
export function maskBiteshipApiKey(
  apiKey: string | null | undefined
): string | null {
  const trimmed = (apiKey ?? "").trim();
  if (!trimmed) return null;
  return `****${trimmed.slice(-4)}`;
}

/** `https://<ROOT_DOMAIN>/api/webhooks/biteship` from a base URL. */
export function buildBiteshipWebhookUrl(
  baseUrl: string | null | undefined
): string {
  const base = (baseUrl ?? "").trim().replace(/\/+$/, "");
  return `${base}/api/webhooks/biteship`;
}

export interface BiteshipConnectionTest {
  ok: boolean;
  message: string;
  courierCount: number;
  courierNames: string[];
}

interface BiteshipCourierRow {
  courier_name?: unknown;
  courier_code?: unknown;
}

/**
 * Lightweight validation against `GET /v1/couriers` (the same endpoint the
 * checkout quotes use). Never throws: a bad key/timeout is a `{ ok: false }`
 * result the Super Admin panel can render as a toast.
 */
export async function testBiteshipConnection(
  apiKey: string | null | undefined
): Promise<BiteshipConnectionTest> {
  const key = (apiKey ?? "").trim();
  if (!key) {
    return {
      ok: false,
      message: "API Key Biteship belum diisi.",
      courierCount: 0,
      courierNames: [],
    };
  }

  let response: Response;
  try {
    response = await fetch(`${getBiteshipBaseUrl()}/v1/couriers`, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
        Authorization: key,
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      message: `Gagal menghubungi Biteship: ${message.slice(0, 160)}`,
      courierCount: 0,
      courierNames: [],
    };
  }

  const rawText = await response.text();
  let payload: { success?: boolean; error?: string; message?: string; couriers?: unknown } | null =
    null;
  try {
    payload = rawText.trim()
      ? (JSON.parse(rawText) as {
          success?: boolean;
          error?: string;
          message?: string;
          couriers?: unknown;
        })
      : null;
  } catch {
    return {
      ok: false,
      message: `Biteship mengembalikan respons non-JSON (HTTP ${response.status}).`,
      courierCount: 0,
      courierNames: [],
    };
  }

  if (!response.ok || !payload || payload.success === false) {
    const detail =
      payload?.error ||
      payload?.message ||
      (response.status === 401
        ? "API Key ditolak (401 Unauthorized)."
        : `HTTP ${response.status}`);
    return {
      ok: false,
      message: `Biteship: ${String(detail).slice(0, 200)}`,
      courierCount: 0,
      courierNames: [],
    };
  }

  const rows: BiteshipCourierRow[] = Array.isArray(payload.couriers)
    ? (payload.couriers as BiteshipCourierRow[])
    : [];
  const courierNames = [
    ...new Set(
      rows
        .map((row) =>
          typeof row.courier_name === "string"
            ? row.courier_name.trim()
            : typeof row.courier_code === "string"
              ? row.courier_code.trim()
              : ""
        )
        .filter((name): name is string => Boolean(name))
    ),
  ];

  return {
    ok: true,
    message: `Koneksi Biteship berhasil — ${courierNames.length || rows.length} kurir tersedia.`,
    courierCount: courierNames.length || rows.length,
    courierNames: courierNames.slice(0, 8),
  };
}
