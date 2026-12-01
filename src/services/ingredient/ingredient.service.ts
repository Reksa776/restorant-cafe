import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { NotFoundError, ConflictError, ValidationError } from "@/lib/errors";
import type { CreateIngredientInput, UpdateIngredientInput, GetIngredientsInput } from "./ingredient.types";

// ============================================================
// Ingredient Service — CRUD (restaurant-scoped)
// ============================================================

/** Convert a client Rupiah number to Decimal(12,2); undefined stays undefined. */
function toMoney(value: number | null | undefined): Prisma.Decimal | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  return new Prisma.Decimal(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

function moneyToNumber(value: Prisma.Decimal | null): number | null {
  return value == null ? null : Number(value);
}

const PRIMARY_SUPPLIER_SELECT = { select: { id: true, name: true } } as const;

export class IngredientService {
  /**
   * A "pemasok utama" must belong to the same restaurant. Only the LINK is
   * touched — this never creates a supplier or an ingredient.
   */
  private async assertSupplierInRestaurant(restaurantId: string, supplierId: string) {
    const supplier = await prisma.supplier.findFirst({
      where: { id: supplierId, restaurantId },
      select: { id: true },
    });
    if (!supplier) {
      throw new ValidationError("Pemasok tidak ditemukan di restoran ini");
    }
  }

  /**
   * Create a new ingredient. Tenant-scoped via restaurantId.
   * Unique constraint: (restaurantId, name) prevents duplicates.
   */
  async createIngredient(
    input: CreateIngredientInput,
    restaurantId: string
  ) {
    // Check for duplicate name within restaurant
    const existing = await prisma.ingredient.findFirst({
      where: { restaurantId, name: input.name },
    });
    if (existing) {
      throw new ConflictError("Bahan baku dengan nama ini sudah ada");
    }

    const primarySupplierId = input.primarySupplierId?.trim() || null;
    if (primarySupplierId) {
      await this.assertSupplierInRestaurant(restaurantId, primarySupplierId);
    }

    // Tautan pemasok bersifat OPSIONAL dan hanya menghubungkan bahan baku
    // master yang baru dibuat ke pemasok milik restoran yang sama.
    const supplierIds = [
      ...new Set(
        [...(input.supplierIds ?? []), ...(primarySupplierId ? [primarySupplierId] : [])]
          .map((id) => id.trim())
          .filter(Boolean)
      ),
    ];
    if (supplierIds.length > 0) {
      const suppliers = await prisma.supplier.findMany({
        where: { restaurantId, id: { in: supplierIds } },
        select: { id: true },
      });
      if (suppliers.length !== supplierIds.length) {
        throw new ValidationError("Sebagian pemasok tidak ditemukan");
      }
    }

    return prisma.$transaction(async (tx) => {
      const ingredient = await tx.ingredient.create({
        data: {
          restaurantId,
          name: input.name,
          baseUnit: input.baseUnit,
          purchasePrice: toMoney(input.purchasePrice) ?? null,
          primarySupplierId,
        },
      });

      if (supplierIds.length > 0) {
        await tx.supplierIngredient.createMany({
          data: supplierIds.map((supplierId) => ({
            supplierId,
            ingredientId: ingredient.id,
          })),
          skipDuplicates: true,
        });
      }

      return ingredient;
    });
  }

  /**
   * List ingredients with pagination, search, and active filter.
   * Tenant-scoped via restaurantId.
   */
  async listIngredients(
    input: GetIngredientsInput,
    restaurantId: string
  ) {
    const { page, limit, search, isActive } = input;
    const skip = (page - 1) * limit;

    const where: Record<string, unknown> = { restaurantId };

    if (search) {
      where.name = { contains: search };
    }

    if (isActive !== undefined) {
      where.isActive = isActive === "true";
    }

    const [items, total] = await Promise.all([
      prisma.ingredient.findMany({
        where,
        include: {
          _count: {
            select: { branchIngredients: true },
          },
          primarySupplier: PRIMARY_SUPPLIER_SELECT,
        },
        orderBy: { name: "asc" },
        skip,
        take: limit,
      }),
      prisma.ingredient.count({ where }),
    ]);

    return {
      items: items.map((i) => ({
        id: i.id,
        name: i.name,
        baseUnit: i.baseUnit,
        isActive: i.isActive,
        purchasePrice: moneyToNumber(i.purchasePrice),
        primarySupplierId: i.primarySupplierId,
        primarySupplier: i.primarySupplier,
        branchCount: i._count.branchIngredients,
        createdAt: i.createdAt,
        updatedAt: i.updatedAt,
      })),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  /**
   * Get a single ingredient by ID. Tenant-scoped.
   */
  async getIngredient(id: string, restaurantId: string) {
    const ingredient = await prisma.ingredient.findFirst({
      where: { id, restaurantId },
      include: {
        primarySupplier: PRIMARY_SUPPLIER_SELECT,
        branchIngredients: {
          include: {
            branch: { select: { id: true, name: true, code: true } },
          },
          orderBy: { branch: { name: "asc" } },
        },
      },
    });

    if (!ingredient) {
      throw new NotFoundError("Bahan baku tidak ditemukan");
    }

    return {
      id: ingredient.id,
      name: ingredient.name,
      baseUnit: ingredient.baseUnit,
      isActive: ingredient.isActive,
      purchasePrice: moneyToNumber(ingredient.purchasePrice),
      primarySupplierId: ingredient.primarySupplierId,
      primarySupplier: ingredient.primarySupplier,
      createdAt: ingredient.createdAt,
      updatedAt: ingredient.updatedAt,
      branchStock: ingredient.branchIngredients.map((bi) => ({
        branchId: bi.branch.id,
        branchName: bi.branch.name,
        branchCode: bi.branch.code,
        stock: Number(bi.stock),
      })),
    };
  }

  /**
   * Update an ingredient master. Tenant-scoped, ADMIN only.
   *
   * Only master data changes here (name, unit, price reference, main supplier,
   * active flag). Stock quantity is NEVER patched here — it must go through the
   * official stock-adjustment endpoint so the in/out history and HPP stay
   * accurate.
   */
  async updateIngredient(
    id: string,
    input: UpdateIngredientInput,
    restaurantId: string
  ) {
    const existing = await prisma.ingredient.findFirst({
      where: { id, restaurantId },
    });
    if (!existing) {
      throw new NotFoundError("Bahan baku tidak ditemukan");
    }

    // Check for name conflict if renaming
    if (input.name && input.name !== existing.name) {
      const conflict = await prisma.ingredient.findFirst({
        where: { restaurantId, name: input.name, id: { not: id } },
      });
      if (conflict) {
        throw new ConflictError("Bahan baku dengan nama ini sudah ada");
      }
    }

    const primarySupplierId =
      input.primarySupplierId === undefined
        ? undefined
        : input.primarySupplierId?.trim() || null;

    if (primarySupplierId) {
      await this.assertSupplierInRestaurant(restaurantId, primarySupplierId);
    }

    return prisma.$transaction(async (tx) => {
      // Pemasok utama juga ditautkan ke bahan baku ini supaya muncul di
      // penyaringan bahan baku saat pembelian. Tautan pemasok lain tidak
      // dihapus, dan tidak ada master baru yang dibuat.
      if (primarySupplierId) {
        await tx.supplierIngredient.createMany({
          data: [{ supplierId: primarySupplierId, ingredientId: id }],
          skipDuplicates: true,
        });
      }

      return tx.ingredient.update({
        where: { id },
        data: {
          ...(input.name !== undefined && { name: input.name }),
          ...(input.baseUnit !== undefined && { baseUnit: input.baseUnit }),
          ...(input.isActive !== undefined && { isActive: input.isActive }),
          ...(input.purchasePrice !== undefined && {
            purchasePrice: toMoney(input.purchasePrice) ?? null,
          }),
          ...(primarySupplierId !== undefined && { primarySupplierId }),
        },
        include: { primarySupplier: PRIMARY_SUPPLIER_SELECT },
      });
    });
  }

  /**
   * Delete (or archive) an ingredient master. Tenant-scoped, ADMIN only.
   *
   * Safety guard, in order:
   *   1. Still used by a menu recipe / addon / option BOM → REFUSE. The message
   *      names the menu so the owner knows what to adjust first.
   *   2. Has purchase / stock-movement history (or leftover stock) → ARCHIVE
   *      (isActive = false) instead of deleting, so history and HPP reports
   *      stay intact and no foreign-key error can occur.
   *   3. Brand-new ingredient with no history → permanent delete, clearing the
   *      supplier links and branch stock rows in ONE transaction.
   */
  async deleteIngredient(id: string, restaurantId: string) {
    const ingredient = await prisma.ingredient.findFirst({
      where: { id, restaurantId },
      select: { id: true, name: true },
    });
    if (!ingredient) {
      throw new NotFoundError("Bahan baku tidak ditemukan");
    }

    const [recipeUses, addonUses, optionUses] = await Promise.all([
      prisma.recipeItem.findMany({
        where: { ingredientId: id, recipe: { restaurantId } },
        select: {
          recipe: {
            select: { product: { select: { name: true } } },
          },
        },
        take: 5,
      }),
      prisma.addonIngredient.findMany({
        where: { ingredientId: id, addon: { product: { restaurantId } } },
        select: {
          addon: { select: { name: true, product: { select: { name: true } } } },
        },
        take: 5,
      }),
      prisma.optionIngredient.findMany({
        where: {
          ingredientId: id,
          option: { group: { product: { restaurantId } } },
        },
        select: {
          option: {
            select: {
              name: true,
              group: { select: { product: { select: { name: true } } } },
            },
          },
        },
        take: 5,
      }),
    ]);

    const menuNames = [
      ...new Set(recipeUses.map((u) => u.recipe.product.name)),
    ];
    if (menuNames.length > 0) {
      throw new ConflictError(
        `Bahan baku ini masih dipakai di resep menu ${menuNames
          .map((n) => `"${n}"`)
          .join(", ")}. Hapus bahan ini dari resep menu tersebut terlebih dahulu sebelum menghapusnya.`
      );
    }

    const componentNames = [
      ...new Set([
        ...addonUses.map(
          (u) => `addon "${u.addon.name}" (${u.addon.product.name})`
        ),
        ...optionUses.map(
          (u) =>
            `pilihan "${u.option.name}" (${u.option.group.product.name})`
        ),
      ]),
    ];
    if (componentNames.length > 0) {
      throw new ConflictError(
        `Bahan baku ini masih dipakai di komposisi ${componentNames.join(
          ", "
        )}. Keluarkan bahan ini dari komposisi tersebut terlebih dahulu sebelum menghapusnya.`
      );
    }

    const [purchaseCount, movementCount, stockedBranchCount] = await Promise.all([
      prisma.purchaseIngredient.count({ where: { ingredientId: id } }),
      prisma.ingredientStockMovement.count({
        where: { ingredientId: id, restaurantId },
      }),
      prisma.branchIngredient.count({
        where: { ingredientId: id, stock: { gt: 0 } },
      }),
    ]);

    // Riwayat transaksi/stok tidak boleh hilang — arsipkan saja.
    if (purchaseCount > 0 || movementCount > 0 || stockedBranchCount > 0) {
      await prisma.ingredient.update({
        where: { id },
        data: { isActive: false, primarySupplierId: null },
      });
      return {
        action: "ARCHIVED" as const,
        message:
          "Bahan baku ini sudah punya riwayat pembelian atau pergerakan stok, jadi tidak dihapus permanen. Bahan baku dinonaktifkan dan disembunyikan dari daftar, sementara riwayat dan laporan HPP tetap utuh.",
      };
    }

    // Bahan baku baru tanpa riwayat: hapus permanen + bersihkan relasi.
    await prisma.$transaction(async (tx) => {
      await tx.supplierIngredient.deleteMany({ where: { ingredientId: id } });
      await tx.branchIngredient.deleteMany({ where: { ingredientId: id } });
      await tx.ingredient.delete({ where: { id } });
    });

    return {
      action: "DELETED" as const,
      message: "Bahan baku berhasil dihapus",
    };
  }
}

export const ingredientService = new IngredientService();
