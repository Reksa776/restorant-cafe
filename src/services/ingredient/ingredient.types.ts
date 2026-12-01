import { z } from "zod/v4";

// ============================================================
// Ingredient Validation Schemas
// ============================================================

/** Harga beli satuan acuan (Rupiah). null = kosongkan. */
const PurchasePriceSchema = z
  .number()
  .min(0, "Harga beli satuan tidak boleh negatif")
  .max(9_999_999_999, "Harga beli satuan terlalu besar")
  .nullable();

export const CreateIngredientSchema = z.object({
  name: z.string().min(1, "Nama bahan baku wajib diisi").max(100),
  baseUnit: z.enum(["PCS", "GRAM", "KG", "ML", "LITER"]).default("PCS"),
  /** Pemasok yang menyuplai bahan baku ini (opsional, hanya tautan). */
  supplierIds: z.array(z.string().min(1)).max(50).optional(),
  /** Harga beli satuan acuan milik master (opsional). */
  purchasePrice: PurchasePriceSchema.optional(),
  /** Pemasok utama (opsional) — hanya tautan, tidak membuat data baru. */
  primarySupplierId: z.string().min(1).nullable().optional(),
});

export const UpdateIngredientSchema = z.object({
  name: z.string().min(1, "Nama bahan baku wajib diisi").max(100).optional(),
  baseUnit: z.enum(["PCS", "GRAM", "KG", "ML", "LITER"]).optional(),
  isActive: z.boolean().optional(),
  /** Harga beli satuan acuan; null mengosongkan nilai. */
  purchasePrice: PurchasePriceSchema.optional(),
  /** Pemasok utama; null menghapus pemasok utama (tautan pemasok lain tetap). */
  primarySupplierId: z.string().min(1).nullable().optional(),
});

export const GetIngredientsSchema = z.object({
  search: z.string().optional(),
  isActive: z.enum(["true", "false"]).optional(),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
});

export const AdjustIngredientStockSchema = z.object({
  branchId: z.string().min(1, "Cabang wajib dipilih"),
  targetStock: z.number().min(0, "Stok tidak boleh negatif"),
  openingUnitCost: z.number().min(0, "Biaya per satuan tidak boleh negatif").optional(),
  reason: z.string().min(1, "Alasan penyesuaian wajib diisi").max(500),
});

// ============================================================
// Types
// ============================================================

export type CreateIngredientInput = z.infer<typeof CreateIngredientSchema>;
export type UpdateIngredientInput = z.infer<typeof UpdateIngredientSchema>;
export type GetIngredientsInput = z.infer<typeof GetIngredientsSchema>;
export type AdjustIngredientStockInput = z.infer<typeof AdjustIngredientStockSchema>;
