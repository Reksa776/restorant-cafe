// ============================================================
// CLIENT-SIDE API wrapper (browser bundle) — thin axios calls into /api.
// The server-side implementation lives in ./ingredient/ingredient.service.ts
// ============================================================
import api from "@/lib/axios";

export interface IngredientSupplierRef {
  id: string;
  name: string;
}

export interface Ingredient {
  id: string;
  name: string;
  baseUnit: string;
  isActive: boolean;
  /** Harga beli satuan acuan milik master (null = belum diisi). */
  purchasePrice: number | null;
  primarySupplierId: string | null;
  primarySupplier: IngredientSupplierRef | null;
  branchCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface IngredientDetail extends Omit<Ingredient, "branchCount"> {
  branchStock: Array<{
    branchId: string;
    branchName: string;
    branchCode: string;
    stock: number;
  }>;
}

export interface IngredientStockRow {
  id: string;
  branchId: string;
  branchName: string;
  branchCode: string;
  ingredientId: string;
  ingredientName: string;
  baseUnit: string;
  stock: number;
  /** G.3 — WAC for this branch (null when never purchased). */
  averageCost: number | null;
  /** G.3 — last purchase unit cost for this branch (null when never purchased). */
  lastPurchaseCost: number | null;
  /** G.3 — ingredient master active flag. */
  isActive: boolean;
  /** Harga beli satuan acuan dari master (null = belum diisi). */
  purchasePrice: number | null;
  primarySupplierId: string | null;
}

export interface IngredientStockMovementRow {
  id: string;
  branchId: string;
  branchCode: string | null;
  branchName: string | null;
  ingredientId: string;
  ingredientName: string | null;
  baseUnit: string | null;
  type: "IN" | "OUT" | "ADJUSTMENT";
  quantity: number;
  balanceAfter: number;
  refType: string | null;
  refId: string | null;
  reason: string | null;
  userId: string | null;
  userName: string | null;
  createdAt: string;
}

interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export const ingredientService = {
  async list(params?: {
    search?: string;
    isActive?: string;
    page?: number;
    limit?: number;
  }): Promise<PaginatedResult<Ingredient>> {
    const response = await api.get("/admin/ingredients", { params });
    return response.data.data;
  },

  async get(id: string): Promise<IngredientDetail> {
    const response = await api.get(`/admin/ingredients/${id}`);
    return response.data.data;
  },

  async create(data: {
    name: string;
    baseUnit?: string;
    /** Pemasok yang menyuplai bahan baku ini (opsional). */
    supplierIds?: string[];
    purchasePrice?: number | null;
    primarySupplierId?: string | null;
  }): Promise<Ingredient> {
    const response = await api.post("/admin/ingredients", data);
    return response.data.data;
  },

  async update(
    id: string,
    data: {
      name?: string;
      baseUnit?: string;
      isActive?: boolean;
      /** null mengosongkan harga beli satuan. */
      purchasePrice?: number | null;
      /** null menghapus pemasok utama (tautan pemasok lain tetap). */
      primarySupplierId?: string | null;
    }
  ): Promise<Ingredient> {
    const response = await api.patch(`/admin/ingredients/${id}`, data);
    return response.data.data;
  },

  /**
   * Hapus bahan baku. Server bisa mengarsipkan (bila sudah ada riwayat) dan
   * mengembalikan pesan yang siap ditampilkan ke pemilik.
   */
  async remove(
    id: string
  ): Promise<{ action: "DELETED" | "ARCHIVED"; message: string }> {
    const response = await api.delete(`/admin/ingredients/${id}`);
    return {
      action: response.data?.data?.action ?? "DELETED",
      message: response.data?.message ?? "Bahan baku berhasil dihapus",
    };
  },

  async getStock(params?: {
    branchId?: string;
    view?: string;
    ingredientId?: string;
    type?: string;
    limit?: number;
  }): Promise<{ items: IngredientStockRow[]; total: number }> {
    const response = await api.get("/admin/ingredients/stock", { params });
    return response.data.data;
  },

  async adjustStock(
    ingredientId: string,
    data: {
      branchId: string;
      targetStock: number;
      openingUnitCost?: number;
      reason: string;
    }
  ): Promise<{
    ingredientId: string;
    ingredientName: string;
    baseUnit: string;
    branchId: string;
    branchName: string;
    previousStock: number;
    targetStock: number;
    delta: number;
    movementType: string;
    newBalance: number;
  }> {
    const response = await api.put(
      `/admin/ingredients/stock/${ingredientId}`,
      data
    );
    return response.data.data;
  },

  async getMovements(params?: {
    branchId?: string;
    ingredientId?: string;
    type?: string;
    limit?: number;
  }): Promise<{ items: IngredientStockMovementRow[]; total: number }> {
    const response = await api.get("/admin/ingredients/stock", {
      params: { ...params, view: "movements" },
    });
    return response.data.data;
  },
};
