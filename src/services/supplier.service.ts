// ============================================================
// CLIENT-SIDE API wrapper (browser bundle) — thin axios calls into /api.
// The server-side implementation lives in ./supplier/supplier.service.ts.
// ============================================================
import api from "@/lib/axios";

export interface SupplierIngredient {
  id: string;
  name: string;
  baseUnit: string;
}

export interface Supplier {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  notes: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  /** Bahan baku master yang ditautkan ke pemasok ini. */
  ingredients: SupplierIngredient[];
}

export interface ListSuppliersResult {
  items: Supplier[];
  total: number;
}

export const supplierService = {
  async list(params?: { search?: string; isActive?: boolean }): Promise<ListSuppliersResult> {
    const response = await api.get("/admin/suppliers", { params });
    return response.data.data;
  },

  async create(data: {
    name: string;
    phone?: string | null;
    email?: string | null;
    address?: string | null;
    notes?: string | null;
    /** Tautkan ke bahan baku master yang sudah ada (tidak membuat master baru). */
    ingredientIds?: string[];
  }): Promise<Supplier> {
    const response = await api.post("/admin/suppliers", data);
    return response.data.data;
  },

  async update(
    id: string,
    data: {
      name?: string;
      phone?: string | null;
      email?: string | null;
      address?: string | null;
      notes?: string | null;
      isActive?: boolean;
      ingredientIds?: string[];
    }
  ): Promise<Supplier> {
    const response = await api.patch(`/admin/suppliers/${id}`, data);
    return response.data.data;
  },
};