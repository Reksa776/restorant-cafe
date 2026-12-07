import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError, ValidationError } from "@/lib/errors";
import { requireRoles } from "@/lib/auth-helpers";
import { requirePlanFeature } from "@/services/billing/plan-guard.service";
import { normalizeProvider } from "@/services/delivery/delivery.service";
import {
  platformBiteshipMessage,
  resolveBiteshipApiKey,
} from "@/lib/shipping/biteship";

// ============================================================
// GET   /api/admin/settings/delivery — tenant delivery configuration
// PATCH /api/admin/settings/delivery — ADMIN update
//
// TENANT-LEVEL TOGGLE ONLY. Biteship credentials belong to the platform
// (PlatformSetting, managed at /super-admin/settings): this route never
// accepts, stores, returns or reads a tenant API key. The tenant simply turns
// instant delivery on and completes its branch pickup points.
//
// Tenant isolation: restaurantId always comes from the session.
// ============================================================

const UpdateDeliverySettingsSchema = z.object({
  deliveryEnabled: z.boolean().optional(),
  deliveryAutoDispatchOn: z.enum(["PAID", "READY"]).optional(),
});

interface BranchPickupRow {
  id: string;
  name: string;
  address: string | null;
  phone: string | null;
  postalCode: string | null;
  contactPhone: string | null;
  latitude: number | null;
  longitude: number | null;
}

/** What a courier needs to quote an ongkir and pick the order up. */
function missingPickupFields(branch: BranchPickupRow): string[] {
  const missing: string[] = [];
  if (!branch.address?.trim()) missing.push("Alamat");
  if (!branch.postalCode?.trim()) missing.push("Kode Pos");
  if (branch.latitude === null || branch.longitude === null) {
    missing.push("Koordinat (Latitude & Longitude)");
  }
  if (!branch.contactPhone?.trim() && !branch.phone?.trim()) {
    missing.push("Nomor Telepon Penjemputan");
  }
  return missing;
}

async function buildDto(restaurantId: string) {
  const [settings, branches, platform] = await Promise.all([
    prisma.restaurantSettings.findUnique({
      where: { restaurantId },
      select: {
        deliveryEnabled: true,
        deliveryProvider: true,
        deliveryAutoDispatchOn: true,
      },
    }),
    prisma.branch.findMany({
      where: { restaurantId, isActive: true },
      select: {
        id: true,
        name: true,
        address: true,
        phone: true,
        postalCode: true,
        contactPhone: true,
        latitude: true,
        longitude: true,
      },
      orderBy: { name: "asc" },
    }),
    resolveBiteshipApiKey(),
  ]);

  const needsAttention = branches
    .map((branch) => ({ branch, missing: missingPickupFields(branch) }))
    .filter((row) => row.missing.length > 0)
    .map((row) => ({
      id: row.branch.id,
      name: row.branch.name,
      missing: row.missing,
    }));

  return {
    deliveryEnabled: settings?.deliveryEnabled ?? false,
    deliveryProvider: normalizeProvider(settings?.deliveryProvider),
    deliveryAutoDispatchOn:
      settings?.deliveryAutoDispatchOn === "READY" ? "READY" : "PAID",
    /** Super Admin sudah mengaktifkan integrasi + kunci tersedia. */
    platformDeliveryAvailable: platform.enabled,
    /** Alasan untuk UI ketika layanan platform belum siap. */
    platformDeliveryMessage: platformBiteshipMessage(platform.reason),
    branches: {
      total: branches.length,
      ready: branches.length - needsAttention.length,
      needsAttention,
    },
  };
}

export async function GET() {
  try {
    const { restaurantId } = await requireRoles(["ADMIN"]);
    await requirePlanFeature(restaurantId, "delivery");
    return successResponse(await buildDto(restaurantId));
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode, undefined, error.details);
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
    await requirePlanFeature(restaurantId, "delivery");

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      throw new ValidationError("Body tidak valid");
    }

    const parsed = UpdateDeliverySettingsSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues[0]?.message ?? "Data tidak valid");
    }
    const input = parsed.data;

    const existing = await prisma.restaurantSettings.findUnique({
      where: { restaurantId },
      select: {
        deliveryEnabled: true,
        deliveryProvider: true,
        deliveryAutoDispatchOn: true,
      },
    });

    const nextEnabled = input.deliveryEnabled ?? existing?.deliveryEnabled ?? false;

    // A tenant may only switch on a service the platform actually provides,
    // and every active branch must have a complete pickup origin. Quotes are
    // server-side, so an incomplete branch would otherwise fail only at
    // checkout after the customer filled the cart.
    if (nextEnabled) {
      const platform = await resolveBiteshipApiKey();
      if (!platform.enabled) {
        throw new ValidationError(
          platformBiteshipMessage(platform.reason) ??
            "Layanan pengiriman instan platform belum siap."
        );
      }

      const branches = await prisma.branch.findMany({
        where: { restaurantId, isActive: true },
        select: {
          name: true,
          address: true,
          phone: true,
          postalCode: true,
          contactPhone: true,
          latitude: true,
          longitude: true,
        },
        orderBy: { name: "asc" },
      });
      if (branches.length === 0) {
        throw new ValidationError(
          "Tambahkan minimal satu cabang aktif sebelum mengaktifkan delivery."
        );
      }
      const incomplete = branches
        .map((branch) => ({
          name: branch.name,
          missing: missingPickupFields({ ...branch, id: "" }),
        }))
        .filter((row) => row.missing.length > 0);
      if (incomplete.length > 0) {
        throw new ValidationError(
          `Lengkapi titik jemput cabang sebelum mengaktifkan delivery: ${incomplete
            .map((row) => `${row.name} (${row.missing.join(", ")})`)
            .join("; ")}.`
        );
      }
    }

    // The platform owns the Biteship account: a real courier is used whenever
    // the tenant is enabled. `MOCK` (legacy demo) is upgraded on next save.
    const existingProvider = normalizeProvider(existing?.deliveryProvider);
    const nextProvider =
      existingProvider === "MOCK" ? "BITESHIP" : existingProvider;

    const settings = await prisma.restaurantSettings.upsert({
      where: { restaurantId },
      update: {
        deliveryEnabled: nextEnabled,
        deliveryProvider: nextProvider,
        deliveryAutoDispatchOn:
          input.deliveryAutoDispatchOn ??
          (existing?.deliveryAutoDispatchOn === "READY" ? "READY" : "PAID"),
      },
      create: {
        restaurantId,
        deliveryEnabled: nextEnabled,
        deliveryProvider: nextProvider,
        deliveryAutoDispatchOn: input.deliveryAutoDispatchOn ?? "PAID",
      },
      select: {
        deliveryEnabled: true,
        deliveryProvider: true,
        deliveryAutoDispatchOn: true,
      },
    });

    return successResponse(
      await buildDto(restaurantId),
      settings.deliveryEnabled
        ? "Pesan antar instan diaktifkan untuk toko ini"
        : "Pesan antar instan dinonaktifkan untuk toko ini"
    );
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode, undefined, error.details);
    }
    console.error("Error updating delivery settings:", error);
    return errorResponse(
      "Gagal menyimpan pengaturan pengiriman",
      "INTERNAL_ERROR",
      500
    );
  }
}
