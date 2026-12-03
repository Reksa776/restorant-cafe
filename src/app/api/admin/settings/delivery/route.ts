import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError, ValidationError } from "@/lib/errors";
import { requireRoles } from "@/lib/auth-helpers";
import {
  maskApiKey,
  normalizeProvider,
} from "@/services/delivery/delivery.service";

// ============================================================
// GET   /api/admin/settings/delivery — tenant delivery configuration
// PATCH /api/admin/settings/delivery — ADMIN update (BYOK)
//
// The API key is write-only from the client's perspective: GET returns
// `deliveryApiKeyMasked` ("****1234") and `hasApiKey`, never the secret.
// PATCH only overwrites the stored key when a NEW non-empty value is sent;
// `clearApiKey: true` removes it.
//
// Tenant isolation: restaurantId always comes from the session.
// ============================================================

const UpdateDeliverySettingsSchema = z.object({
  deliveryEnabled: z.boolean().optional(),
  deliveryProvider: z.enum(["MOCK", "BITESHIP", "GRABEXPRESS"]).optional(),
  deliveryAutoDispatchOn: z.enum(["PAID", "READY"]).optional(),
  deliveryApiKey: z.string().max(500).optional().nullable(),
  clearApiKey: z.boolean().optional(),
});

const MASK_PREFIX = "****";

/** Deployment-wide fallback key (single-outlet setups / staging). */
function hasEnvApiKey(): boolean {
  return Boolean((process.env.BITESHIP_API_KEY || "").trim());
}

function toDto(settings: {
  deliveryEnabled: boolean;
  deliveryProvider: string;
  deliveryApiKey: string | null;
  deliveryAutoDispatchOn: string;
} | null) {
  return {
    deliveryEnabled: settings?.deliveryEnabled ?? false,
    deliveryProvider: normalizeProvider(settings?.deliveryProvider),
    deliveryApiKeyMasked: maskApiKey(settings?.deliveryApiKey),
    hasApiKey: Boolean(settings?.deliveryApiKey),
    /** True when BITESHIP_API_KEY is set on the server (no key stored here). */
    hasEnvApiKey: hasEnvApiKey(),
    deliveryAutoDispatchOn:
      settings?.deliveryAutoDispatchOn === "READY" ? "READY" : "PAID",
  };
}

export async function GET() {
  try {
    const { restaurantId } = await requireRoles(["ADMIN"]);

    const settings = await prisma.restaurantSettings.findUnique({
      where: { restaurantId },
      select: {
        deliveryEnabled: true,
        deliveryProvider: true,
        deliveryApiKey: true,
        deliveryAutoDispatchOn: true,
      },
    });

    return successResponse(toDto(settings));
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error fetching delivery settings:", error);
    return errorResponse(
      "Gagal memuat pengaturan pengiriman",
      "INTERNAL_ERROR",
      500
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const { restaurantId } = await requireRoles(["ADMIN"]);

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      throw new ValidationError("Body tidak valid");
    }

    const parsed = UpdateDeliverySettingsSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.message);
    }
    const input = parsed.data;

    const existing = await prisma.restaurantSettings.findUnique({
      where: { restaurantId },
      select: {
        deliveryEnabled: true,
        deliveryProvider: true,
        deliveryApiKey: true,
        deliveryAutoDispatchOn: true,
      },
    });

    // A masked value echoed back by the UI is never treated as a new key.
    const submittedKey = input.deliveryApiKey?.trim();
    const isMaskedEcho = Boolean(
      submittedKey && submittedKey.startsWith(MASK_PREFIX)
    );
    const nextApiKey = input.clearApiKey
      ? null
      : submittedKey && !isMaskedEcho
        ? submittedKey
        : (existing?.deliveryApiKey ?? null);

    const nextProvider =
      input.deliveryProvider ??
      normalizeProvider(existing?.deliveryProvider);
    const nextEnabled = input.deliveryEnabled ?? existing?.deliveryEnabled ?? false;

    // A real courier cannot be enabled without credentials. The stored key or
    // the deployment fallback is enough; MOCK never needs one.
    if (
      nextEnabled &&
      nextProvider !== "MOCK" &&
      !nextApiKey &&
      !hasEnvApiKey()
    ) {
      throw new ValidationError(
        "API key Biteship wajib diisi untuk mengaktifkan GoSend/GrabExpress. Isi di Pengaturan → Pengiriman Instan atau set BITESHIP_API_KEY di server."
      );
    }

    const settings = await prisma.restaurantSettings.upsert({
      where: { restaurantId },
      update: {
        deliveryEnabled: nextEnabled,
        deliveryProvider: nextProvider,
        deliveryApiKey: nextApiKey,
        deliveryAutoDispatchOn:
          input.deliveryAutoDispatchOn ??
          (existing?.deliveryAutoDispatchOn === "READY" ? "READY" : "PAID"),
      },
      create: {
        restaurantId,
        deliveryEnabled: nextEnabled,
        deliveryProvider: nextProvider,
        deliveryApiKey: nextApiKey,
        deliveryAutoDispatchOn: input.deliveryAutoDispatchOn ?? "PAID",
      },
      select: {
        deliveryEnabled: true,
        deliveryProvider: true,
        deliveryApiKey: true,
        deliveryAutoDispatchOn: true,
      },
    });

    return successResponse(
      toDto(settings),
      "Pengaturan pengiriman berhasil disimpan"
    );
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error updating delivery settings:", error);
    return errorResponse(
      "Gagal menyimpan pengaturan pengiriman",
      "INTERNAL_ERROR",
      500
    );
  }
}
