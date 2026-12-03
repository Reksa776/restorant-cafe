import type { CartItem } from "@/hooks/use-cart";

// ============================================================
// Cart ↔ branch reconciliation.
//
// Prices and stock are PER BRANCH (BranchProduct.priceOverride /
// stock / isAvailable). When a customer moves their cart to another
// outlet, the lines that the new branch cannot sell must go and the
// remaining lines must be repriced from the NEW branch — otherwise
// the cart would show (and submit) the old outlet's prices.
//
// Prices are still recomputed server-side at order creation; this is
// purely so the customer sees the truth before paying.
// ============================================================

export interface BranchMenuProduct {
  id: string;
  price: number | string;
  isAvailable?: boolean;
  /** null/undefined = stock not tracked for this product. */
  stock?: number | null;
}

export interface CartReconcileResult {
  items: CartItem[];
  /** Product names dropped because the new branch cannot sell them. */
  removed: string[];
  /** Product names whose quantity was capped to the new branch stock. */
  quantityAdjusted: string[];
  /** Product names whose unit price changed with the new branch. */
  priceChanged: string[];
}

function displayPriceFor(item: CartItem, basePrice: number): number {
  let displayPrice = basePrice;
  for (const selection of item.selections ?? []) {
    displayPrice += Number(selection.priceAdjustment) || 0;
  }
  for (const addon of item.addons ?? []) {
    displayPrice += (Number(addon.price) || 0) * (Number(addon.quantity) || 0);
  }
  return displayPrice;
}

/**
 * Rebuild the cart against one branch's menu.
 * - missing / unavailable / zero-stock product → line removed
 * - quantity above the branch stock → capped
 * - base price replaced with the branch price (display price recomputed,
 *   selections and addons are kept: their adjustments are product-level)
 */
export function reconcileCartWithBranch(
  items: CartItem[],
  products: BranchMenuProduct[]
): CartReconcileResult {
  const byId = new Map(products.map((p) => [p.id, p]));
  const removed: string[] = [];
  const quantityAdjusted: string[] = [];
  const priceChanged: string[] = [];
  const nextItems: CartItem[] = [];

  for (const item of items) {
    const product = byId.get(item.productId);
    const stock =
      product?.stock === null || product?.stock === undefined
        ? null
        : Number(product.stock);

    if (!product || product.isAvailable === false || (stock !== null && stock <= 0)) {
      removed.push(item.name);
      continue;
    }

    let quantity = item.quantity;
    if (stock !== null && quantity > stock) {
      quantity = stock;
      quantityAdjusted.push(item.name);
    }

    const basePrice = Number(product.price) || 0;
    const priceBefore = Number(item.price) || 0;
    if (basePrice !== priceBefore) {
      priceChanged.push(item.name);
    }

    nextItems.push({
      ...item,
      quantity,
      price: basePrice,
      displayPrice: displayPriceFor(item, basePrice),
    });
  }

  return { items: nextItems, removed, quantityAdjusted, priceChanged };
}
