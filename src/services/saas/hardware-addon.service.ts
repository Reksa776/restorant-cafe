import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from "@/lib/errors";
import { parseHardwareAddonImageUrl } from "@/lib/hardware-addon-image";
import { isSuperAdminRole } from "@/lib/superadmin";
import { logPlatformAudit } from "@/services/saas/platform-audit.service";

// ============================================================
// HARDWARE ADD-ONS — catalog sold SEPARATELY from the subscription.
//
// A hardware add-on is a one-time purchase (device / kit) and is never part
// of `totalRecurring`, a SaaS invoice or a Duitku/iPaymu payload. Only a
// SUPER_ADMIN may write the catalog; the actor is re-verified against the DB
// so a tenant session can never reach these functions even if a route guard
// were bypassed.
// ============================================================

export interface HardwareAddonInput {
  name: string;
  slug?: string | null;
  price: number;
  unitLabel?: string | null;
  description?: string | null;
  /** Opsional: hanya URL upload internal atau null (divalidasi di bawah). */
  imageUrl?: string | null;
  isActive?: boolean;
  sortOrder?: number;
}

async function assertHardwareEditor(actorId?: string): Promise<void> {
  if (!actorId) return;
  const actor = await prisma.user.findUnique({
    where: { id: actorId },
    select: { role: true, isActive: true },
  });
  if (!actor || !actor.isActive) {
    throw new UnauthorizedError("Sesi sudah berakhir, silakan masuk kembali");
  }
  if (!isSuperAdminRole(actor.role)) {
    throw new ForbiddenError(
      "Hanya akun SUPER_ADMIN yang dapat mengubah katalog add-on hardware"
    );
  }
}

function assertPrice(price: number): number {
  if (!Number.isFinite(price) || !Number.isInteger(price) || price <= 0) {
    throw new ValidationError("Harga add-on hardware harus bilangan bulat lebih besar dari 0.");
  }
  if (price > 1_000_000_000) {
    throw new ValidationError("Harga add-on hardware terlalu besar.");
  }
  return price;
}

function assertSortOrder(value: number): number {
  if (!Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
    throw new ValidationError("Urutan tampil harus bilangan bulat >= 0.");
  }
  return value;
}

function normalizeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

async function uniqueSlug(raw: string): Promise<string> {
  const base = normalizeSlug(raw) || "hardware";
  let candidate = base;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const existing = await prisma.hardwareAddon.findUnique({
      where: { slug: candidate },
      select: { id: true },
    });
    if (!existing) return candidate;
    candidate = `${base}-${attempt + 2}`;
  }
  return `${base}-${Date.now().toString(36)}`;
}

function normalizeName(name: string): string {
  const value = name.trim();
  if (value.length < 2 || value.length > 80) {
    throw new ValidationError("Nama add-on hardware harus 2–80 karakter.");
  }
  return value;
}

/** All hardware add-ons (Super Admin table, including inactive rows). */
export async function listHardwareAddons() {
  return prisma.hardwareAddon.findMany({
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
}

/**
 * Public catalog for the landing page: ONLY active rows, ordered by
 * `sortOrder ASC, createdAt ASC`.
 */
export async function getPublicHardwareAddons() {
  try {
    return await prisma.hardwareAddon.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    });
  } catch (error) {
    // The marketing page still renders if the table is not migrated yet.
    console.error("getPublicHardwareAddons failed:", error);
    return [];
  }
}

export async function createHardwareAddon(
  input: HardwareAddonInput,
  actorId?: string
) {
  await assertHardwareEditor(actorId);
  const name = normalizeName(input.name);
  const price = assertPrice(input.price);
  const sortOrder =
    input.sortOrder === undefined ? 0 : assertSortOrder(input.sortOrder);
  const slug = await uniqueSlug(input.slug || name);

  try {
    const row = await prisma.hardwareAddon.create({
      data: {
        name,
        slug,
        price,
        unitLabel: input.unitLabel?.trim() || "unit",
        description: input.description?.trim() || null,
        imageUrl: parseHardwareAddonImageUrl(input.imageUrl),
        isActive: input.isActive !== false,
        sortOrder,
      },
    });
    await logPlatformAudit({
      actorId,
      action: "HARDWARE_ADDON_CREATED",
      entityType: "HardwareAddon",
      entityId: row.id,
      details: { name: row.name, slug: row.slug, price: row.price },
    });
    return row;
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      throw new ValidationError(`Slug "${slug}" sudah dipakai.`);
    }
    throw error;
  }
}

export async function updateHardwareAddon(
  id: string,
  input: Partial<HardwareAddonInput>,
  actorId?: string
) {
  await assertHardwareEditor(actorId);
  const existing = await prisma.hardwareAddon.findUnique({ where: { id } });
  if (!existing) throw new NotFoundError("Add-on hardware tidak ditemukan.");

  const data: Prisma.HardwareAddonUpdateInput = {};
  if (input.name !== undefined) data.name = normalizeName(input.name);
  if (input.price !== undefined) data.price = assertPrice(input.price);
  if (input.unitLabel !== undefined) {
    data.unitLabel = input.unitLabel?.trim() || "unit";
  }
  if (input.description !== undefined) {
    data.description = input.description?.trim() || null;
  }
  if (input.imageUrl !== undefined) {
    data.imageUrl = parseHardwareAddonImageUrl(input.imageUrl);
  }
  if (input.isActive !== undefined) data.isActive = input.isActive;
  if (input.sortOrder !== undefined) {
    data.sortOrder = assertSortOrder(input.sortOrder);
  }
  if (input.slug !== undefined && input.slug !== null) {
    const slug = normalizeSlug(input.slug);
    if (!slug) throw new ValidationError("Slug add-on hardware tidak valid.");
    const clash = await prisma.hardwareAddon.findUnique({
      where: { slug },
      select: { id: true },
    });
    if (clash && clash.id !== id) {
      throw new ValidationError(`Slug "${slug}" sudah dipakai.`);
    }
    data.slug = slug;
  }

  const updated = await prisma.hardwareAddon.update({ where: { id }, data });
  await logPlatformAudit({
    actorId,
    action: "HARDWARE_ADDON_UPDATED",
    entityType: "HardwareAddon",
    entityId: updated.id,
    details: {
      changed: Object.keys(data),
      before: { name: existing.name, price: existing.price, isActive: existing.isActive },
      after: { name: updated.name, price: updated.price, isActive: updated.isActive },
    },
  });
  return updated;
}

export async function deleteHardwareAddon(id: string, actorId?: string) {
  await assertHardwareEditor(actorId);
  const existing = await prisma.hardwareAddon.findUnique({ where: { id } });
  if (!existing) throw new NotFoundError("Add-on hardware tidak ditemukan.");
  await prisma.hardwareAddon.delete({ where: { id } });
  await logPlatformAudit({
    actorId,
    action: "HARDWARE_ADDON_DELETED",
    entityType: "HardwareAddon",
    entityId: id,
    details: { name: existing.name, slug: existing.slug, price: existing.price },
  });
  return { id };
}
