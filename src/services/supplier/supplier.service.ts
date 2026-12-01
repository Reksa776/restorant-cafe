import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";

// ============================================================
// SUPPLIER SERVICE FOUNDATION (Phase B)
//
// Restaurant-scoped vendor master. Phase C adds the admin UI; the service
// layer (validation, tenant scoping, duplicate handling) is built here so the
// UI can only ever call into an already-safe API. isActive = soft
// disable/deletion — suppliers are never hard-deleted so Purchase history
// stays intact.
// ============================================================

export interface SupplierInput {
  name: string;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  notes?: string | null;
  /**
   * Bahan baku (master existing) yang disuplai pemasok ini. Hanya menautkan —
   * master bahan baku TIDAK pernah dibuat otomatis dari sini.
   */
  ingredientIds?: string[];
}

/** Inline ingredient shape the admin UI renders on a supplier row. */
export interface SupplierIngredientSummary {
  id: string;
  name: string;
  baseUnit: string;
}

const INGREDIENT_INCLUDE = {
  ingredients: {
    select: {
      ingredient: { select: { id: true, name: true, baseUnit: true } },
    },
  },
} as const;

type SupplierWithIngredients = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  notes: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  ingredients?: Array<{ ingredient: SupplierIngredientSummary }>;
};

/** Public supplier shape (ingredients flattened to a simple list). */
export function toSupplierDto(supplier: SupplierWithIngredients) {
  return {
    id: supplier.id,
    name: supplier.name,
    phone: supplier.phone,
    email: supplier.email,
    address: supplier.address,
    notes: supplier.notes,
    isActive: supplier.isActive,
    createdAt: supplier.createdAt,
    updatedAt: supplier.updatedAt,
    ingredients: (supplier.ingredients ?? []).map((link) => ({
      id: link.ingredient.id,
      name: link.ingredient.name,
      baseUnit: link.ingredient.baseUnit,
    })),
  };
}

/**
 * Menyimpan ulang tautan pemasok → bahan baku. Setiap id divalidasi milik
 * restoran yang sama supaya tenant lain tidak bisa ditautkan lewat body API.
 */
async function syncSupplierIngredients(
  restaurantId: string,
  supplierId: string,
  ingredientIds: string[] | undefined
) {
  if (ingredientIds === undefined) return;

  const ids = [...new Set(ingredientIds.filter((id) => typeof id === "string" && id.trim()))];

  if (ids.length > 0) {
    const valid = await prisma.ingredient.findMany({
      where: { restaurantId, id: { in: ids } },
      select: { id: true },
    });
    if (valid.length !== ids.length) {
      throw new ValidationError("Sebagian bahan baku tidak ditemukan");
    }
  }

  await prisma.$transaction([
    prisma.supplierIngredient.deleteMany({ where: { supplierId } }),
    ...(ids.length > 0
      ? [
          prisma.supplierIngredient.createMany({
            data: ids.map((ingredientId) => ({ supplierId, ingredientId })),
          }),
        ]
      : []),
  ]);
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

function normalizePhone(value: string | null | undefined): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  return value.trim();
}

export async function listSuppliers(
  restaurantId: string,
  opts: { search?: string; isActive?: boolean } = {}
) {
  const where: Prisma.SupplierWhereInput = {
    restaurantId,
    ...(typeof opts.isActive === "boolean" ? { isActive: opts.isActive } : {}),
    ...(opts.search?.trim() ? { name: { contains: opts.search.trim() } } : {}),
  };

  const [items, total] = await Promise.all([
    prisma.supplier.findMany({
      where,
      include: INGREDIENT_INCLUDE,
      orderBy: [{ isActive: "desc" }, { name: "asc" }],
      take: 200,
    }),
    prisma.supplier.count({ where }),
  ]);

  return {
    items: items.map(toSupplierDto),
    total,
  };
}

export async function getSupplier(restaurantId: string, id: string) {
  const supplier = await prisma.supplier.findFirst({
    where: { id, restaurantId },
    include: INGREDIENT_INCLUDE,
  });
  if (!supplier) {
    throw new NotFoundError("Supplier tidak ditemukan");
  }
  return supplier;
}

export async function createSupplier(restaurantId: string, input: SupplierInput) {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name) {
    throw new ValidationError("Nama supplier wajib diisi");
  }
  const phone = normalizePhone(input.phone);

  try {
    const supplier = await prisma.supplier.create({
      data: {
        restaurantId,
        name,
        phone,
        email: input.email?.trim() || null,
        address: input.address?.trim() || null,
        notes: input.notes?.trim() || null,
      },
    });

    await syncSupplierIngredients(restaurantId, supplier.id, input.ingredientIds);

    return prisma.supplier.findFirstOrThrow({
      where: { id: supplier.id },
      include: INGREDIENT_INCLUDE,
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ConflictError("Supplier dengan nama ini sudah ada");
    }
    throw error;
  }
}

export async function updateSupplier(
  restaurantId: string,
  id: string,
  input: Partial<SupplierInput>
) {
  const existing = await prisma.supplier.findFirst({ where: { id, restaurantId } });
  if (!existing) {
    throw new NotFoundError("Supplier tidak ditemukan");
  }

  const data: Prisma.SupplierUpdateInput = {};
  if (input.name !== undefined) {
    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (!name) {
      throw new ValidationError("Nama supplier wajib diisi");
    }
    data.name = name;
  }
  if (input.phone !== undefined) {
    data.phone = normalizePhone(input.phone);
  }
  if (input.email !== undefined) {
    data.email = input.email?.trim() || null;
  }
  if (input.address !== undefined) {
    data.address = input.address?.trim() || null;
  }
  if (input.notes !== undefined) {
    data.notes = input.notes?.trim() || null;
  }

  try {
    await syncSupplierIngredients(restaurantId, id, input.ingredientIds);

    return await prisma.supplier.update({
      where: { id },
      data,
      include: INGREDIENT_INCLUDE,
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ConflictError("Supplier dengan nama ini sudah ada");
    }
    throw error;
  }
}

export async function setSupplierActive(
  restaurantId: string,
  id: string,
  isActive: boolean
) {
  const existing = await prisma.supplier.findFirst({ where: { id, restaurantId } });
  if (!existing) {
    throw new NotFoundError("Supplier tidak ditemukan");
  }
  return prisma.supplier.update({
    where: { id },
    data: { isActive },
  });
}