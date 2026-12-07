// ============================================================
// CLIENT-SIDE API wrapper (browser bundle) — thin axios calls into /api.
// The server-side implementation lives in ./menu/menu.service.ts (Prisma).
// (LOW-1)
// ============================================================
import api from "@/lib/axios";
import type { MenuImportMode } from "@/lib/menu-csv";

export interface Category {
  id: string;
  name: string;
  description?: string;
  sortOrder: number;
  isActive: boolean;
  productCount?: number;
}

export interface Product {
  id: string;
  name: string;
  description?: string;
  price: string;
  imageUrl?: string;
  isAvailable: boolean;
  isActive: boolean;
  category: {
    id: string;
    name: string;
  };
  createdAt: string;
  updatedAt: string;
}

export interface CreateProductData {
  categoryId: string;
  name: string;
  description?: string;
  price: number;
  /** null = no image / remove image; string = http(s) URL or uploaded asset */
  imageUrl?: string | null;
  isAvailable?: boolean;
}

export interface CreateCategoryData {
  name: string;
  description?: string;
  sortOrder?: number;
}

export interface OptionGroup {
  id: string;
  name: string;
  type: string;
  isRequired: boolean;
  minSelect: number;
  maxSelect: number;
  sortOrder: number;
  isActive: boolean;
  options: ProductOption[];
}

export interface ProductOption {
  id: string;
  name: string;
  priceAdjustment: number;
  sortOrder: number;
  isActive: boolean;
}

export interface ProductAddon {
  id: string;
  name: string;
  price: number;
  sortOrder: number;
  isActive: boolean;
}

export interface ProductWithCustomization extends Product {
  optionGroups: OptionGroup[];
  addons: ProductAddon[];
}

/**
 * H4.1 — one mini-BOM line (addon/option composition). Composition only:
 * the API never returns averageCost / WAC / HPP / stock.
 */
export interface BomItem {
  id: string;
  ingredientId: string;
  ingredientName: string;
  baseUnit: string;
  quantity: string;
  unit: string;
}

export interface BomItemInput {
  ingredientId: string;
  quantity: string;
  unit: string;
}

// Recipe / BOM (F.3) — composition only, never cost/stock fields.
export interface RecipeItem {
  id: string;
  ingredientId: string;
  ingredientName: string;
  baseUnit: string;
  quantity: string;
  unit: string;
}

export interface Recipe {
  id: string;
  productId: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  items: RecipeItem[];
}

export interface RecipeInputItem {
  ingredientId: string;
  /** Decimal string, e.g. "0.150" — never a JS float. */
  quantity: string;
  unit: string;
}

export interface MenuImportResult {
  mode: MenuImportMode;
  imported: number;
  categoriesCreated: number;
  skipped: Array<{ line: number; message: string }>;
  totalRows: number;
}

export const menuService = {
  // Bulk import (CSV) — server re-validates and writes atomically per tenant.
  async importMenuCsv(data: {
    csv: string;
    mode: MenuImportMode;
  }): Promise<MenuImportResult> {
    const response = await api.post("/admin/menu/import", data);
    return response.data.data;
  },

  // Categories
  async getCategories(): Promise<Category[]> {
    const response = await api.get("/menu/categories");
    return response.data.data;
  },

  async createCategory(data: CreateCategoryData): Promise<Category> {
    const response = await api.post("/menu/categories", data);
    return response.data.data;
  },

  async updateCategory(
    id: string,
    data: Partial<CreateCategoryData>
  ): Promise<Category> {
    const response = await api.put(`/menu/categories/${id}`, data);
    return response.data.data;
  },

  async deleteCategory(id: string): Promise<void> {
    await api.delete(`/menu/categories/${id}`);
  },

  // Products
  async getProducts(params?: {
    categoryId?: string;
    isAvailable?: boolean;
    search?: string;
  }): Promise<Product[]> {
    const response = await api.get("/menu/products", { params });
    return response.data.data;
  },

  async getProduct(id: string): Promise<Product> {
    const response = await api.get(`/menu/products/${id}`);
    return response.data.data;
  },

  async getProductWithCustomization(id: string): Promise<ProductWithCustomization> {
    const response = await api.get(`/menu/products/${id}`);
    return response.data.data;
  },

  async createProduct(data: CreateProductData): Promise<Product> {
    const response = await api.post("/menu/products", data);
    return response.data.data;
  },

  async updateProduct(
    id: string,
    data: Partial<CreateProductData>
  ): Promise<Product> {
    const response = await api.put(`/menu/products/${id}`, data);
    return response.data.data;
  },

  async deleteProduct(id: string): Promise<void> {
    await api.delete(`/menu/products/${id}`);
  },

  /**
   * Upload a product image (multipart). Returns the public URL to store in
   * Product.imageUrl. Only ADMIN sessions are authorized.
   */
  async uploadProductImage(file: File): Promise<{
    url: string;
    mime: string;
    size: number;
  }> {
    const formData = new FormData();
    formData.append("file", file);
    // Important: the shared axios instance defaults to "Content-Type:
    // application/json". For multipart we must NOT set a Content-Type at all
    // so the browser adds the correct boundary itself — otherwise the server
    // rejects the request (500: unsupported content type).
    const response = await api.post("/admin/uploads/product-image", formData, {
      headers: { "Content-Type": undefined },
    });
    return response.data.data;
  },

  async toggleProductAvailability(id: string): Promise<Product> {
    const response = await api.patch(`/menu/products/${id}/toggle-availability`);
    return response.data.data;
  },

  // Option Groups
  async getOptionGroups(productId: string): Promise<OptionGroup[]> {
    const response = await api.get(`/menu/products/${productId}/option-groups`);
    return response.data.data;
  },

  async createOptionGroup(
    productId: string,
    data: { name: string; type?: string; isRequired?: boolean; minSelect?: number; maxSelect?: number; sortOrder?: number }
  ): Promise<OptionGroup> {
    const response = await api.post(`/menu/products/${productId}/option-groups`, data);
    return response.data.data;
  },

  async updateOptionGroup(
    productId: string,
    groupId: string,
    data: Partial<{ name: string; type: string; isRequired: boolean; minSelect: number; maxSelect: number; sortOrder: number; isActive: boolean }>
  ): Promise<OptionGroup> {
    const response = await api.patch(`/menu/products/${productId}/option-groups/${groupId}`, data);
    return response.data.data;
  },

  async deleteOptionGroup(productId: string, groupId: string): Promise<void> {
    await api.delete(`/menu/products/${productId}/option-groups/${groupId}`);
  },

  // Options
  async getOptions(groupId: string): Promise<ProductOption[]> {
    const response = await api.get(`/menu/option-groups/${groupId}/options`);
    return response.data.data;
  },

  async createOption(
    groupId: string,
    data: { name: string; priceAdjustment?: number; sortOrder?: number }
  ): Promise<ProductOption> {
    const response = await api.post(`/menu/option-groups/${groupId}/options`, data);
    return response.data.data;
  },

  async updateOption(
    groupId: string,
    optionId: string,
    data: Partial<{ name: string; priceAdjustment: number; sortOrder: number; isActive: boolean }>
  ): Promise<ProductOption> {
    const response = await api.patch(`/menu/option-groups/${groupId}/options/${optionId}`, data);
    return response.data.data;
  },

  async deleteOption(groupId: string, optionId: string): Promise<void> {
    await api.delete(`/menu/option-groups/${groupId}/options/${optionId}`);
  },

  // Addons
  async getAddons(productId: string): Promise<ProductAddon[]> {
    const response = await api.get(`/menu/products/${productId}/addons`);
    return response.data.data;
  },

  async createAddon(
    productId: string,
    data: { name: string; price: number; sortOrder?: number }
  ): Promise<ProductAddon> {
    const response = await api.post(`/menu/products/${productId}/addons`, data);
    return response.data.data;
  },

  async updateAddon(
    productId: string,
    addonId: string,
    data: Partial<{ name: string; price: number; sortOrder: number; isActive: boolean }>
  ): Promise<ProductAddon> {
    const response = await api.patch(`/menu/products/${productId}/addons/${addonId}`, data);
    return response.data.data;
  },

  async deleteAddon(productId: string, addonId: string): Promise<void> {
    await api.delete(`/menu/products/${productId}/addons/${addonId}`);
  },

  // Recipe / BOM (F.3)
  async getRecipe(productId: string): Promise<Recipe | null> {
    const response = await api.get(`/admin/menu/products/${productId}/recipe`);
    return response.data.data;
  },

  async saveRecipe(productId: string, items: RecipeInputItem[]): Promise<Recipe | null> {
    const response = await api.put(`/admin/menu/products/${productId}/recipe`, {
      items,
    });
    return response.data.data;
  },

  async deleteRecipe(productId: string): Promise<void> {
    await api.delete(`/admin/menu/products/${productId}/recipe`);
  },

  // Addon / Option mini-BOM (H4.1) — komposisi bahan, bukan HPP/WAC.
  async getAddonBom(productId: string, addonId: string): Promise<BomItem[]> {
    const response = await api.get(
      `/menu/products/${productId}/addons/${addonId}/bom`
    );
    return response.data.data.items;
  },

  async saveAddonBom(
    productId: string,
    addonId: string,
    items: BomItemInput[]
  ): Promise<BomItem[]> {
    const response = await api.put(
      `/menu/products/${productId}/addons/${addonId}/bom`,
      { items }
    );
    return response.data.data.items;
  },

  async getOptionBom(groupId: string, optionId: string): Promise<BomItem[]> {
    const response = await api.get(
      `/menu/option-groups/${groupId}/options/${optionId}/bom`
    );
    return response.data.data.items;
  },

  async saveOptionBom(
    groupId: string,
    optionId: string,
    items: BomItemInput[]
  ): Promise<BomItem[]> {
    const response = await api.put(
      `/menu/option-groups/${groupId}/options/${optionId}/bom`,
      { items }
    );
    return response.data.data.items;
  },
};
