import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  AppError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from "@/lib/errors";
import { verifySuperAdminPassword } from "@/lib/superadmin";
import {
  assertTenantDeleteNotThrottled,
  clearTenantDeleteFailures,
  recordTenantDeleteFailure,
} from "@/lib/tenant-delete-throttle";
import {
  createStorageAdapter,
  storageTarget,
} from "@/services/storage/storage";

// ============================================================
// PERMANENT TENANT DELETION (Super Admin clean-up only)
//
// This is deliberately SEPARATE from closeTenant():
//   - closeTenant() keeps every order/accounting row and only anonymizes PII.
//   - deleteTenantPermanently() removes the tenant and ALL of its rows.
//
// Safety contract:
//   1. Only a live User.role = SUPER_ADMIN may call it (checked here, not
//      only in the route).
//   2. The exact tenant slug AND the actor's password are required.
//   3. Wrong passwords are throttled and never touch tenant data.
//   4. All deletes run in ONE transaction, in FK-dependency order.
//   5. Platform audit rows are written inside the same transaction.
//   6. Uploaded files are removed best-effort AFTER the DB commit.
//   7. SUPER_ADMIN accounts are never deleted: a platform account linked to
//      the tenant is detached (restaurantId = null) instead.
// ============================================================

export interface TenantDeleteCounts {
  orders: number;
  orderItems: number;
  payments: number;
  products: number;
  branches: number;
  users: number;
  customers: number;
  featureOverrides: number;
  saasInvoices: number;
  reservations: number;
  payrollRuns: number;
  staffCompensations: number;
}

export interface TenantDeleteResult {
  tenantId: string;
  slug: string;
  name: string;
  counts: TenantDeleteCounts;
  detachedPlatformUsers: number;
}

export interface DeleteTenantInput {
  restaurantId: string;
  actorUserId: string;
  confirmSlug: string;
  password?: string;
}

interface TenantFileRefs {
  productImageUrls: string[];
  brandingLogoUrl: string | null;
  avatars: Array<{ userId: string; url: string }>;
}

/**
 * Delete a tenant and every row that belongs to it.
 *
 * Throws:
 *   403 FORBIDDEN        — actor is not a SUPER_ADMIN
 *   400 VALIDATION_ERROR — missing password or slug mismatch
 *   403 INVALID_PASSWORD — password does not match the session actor
 *   429 RATE_LIMITED     — too many wrong-password attempts
 */
export async function deleteTenantPermanently(
  input: DeleteTenantInput
): Promise<TenantDeleteResult> {
  // ------------------------------------------------------------
  // 1. Actor check (server-side, independent of the route guard)
  // ------------------------------------------------------------
  const actor = await prisma.user.findUnique({
    where: { id: input.actorUserId },
    select: { id: true, role: true, isActive: true },
  });

  if (!actor || !actor.isActive) {
    throw new UnauthorizedError("Sesi sudah berakhir, silakan masuk kembali");
  }
  if (actor.role !== "SUPER_ADMIN") {
    throw new ForbiddenError(
      "Hanya akun SUPER_ADMIN yang dapat menghapus tenant secara permanen"
    );
  }

  assertTenantDeleteNotThrottled(actor.id);

  // ------------------------------------------------------------
  // 2. Tenant + slug confirmation
  // ------------------------------------------------------------
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: input.restaurantId },
    select: { id: true, slug: true, name: true },
  });
  if (!restaurant) throw new NotFoundError("Restoran tidak ditemukan");

  if (input.confirmSlug !== restaurant.slug) {
    throw new ValidationError(
      "Konfirmasi slug tidak cocok. Ketik slug tenant persis untuk melanjutkan."
    );
  }

  // ------------------------------------------------------------
  // 3. Password re-verification (same bcrypt hash as login)
  // ------------------------------------------------------------
  try {
    await verifySuperAdminPassword(actor.id, input.password);
  } catch (error) {
    if (error instanceof AppError && error.code === "INVALID_PASSWORD") {
      recordTenantDeleteFailure(actor.id);
    }
    throw error;
  }
  clearTenantDeleteFailures(actor.id);

  // ------------------------------------------------------------
  // 4. Files to remove AFTER commit (never inside the transaction)
  // ------------------------------------------------------------
  const [productRows, settings, tenantUsers] = await Promise.all([
    prisma.product.findMany({
      where: { restaurantId: restaurant.id, imageUrl: { not: null } },
      select: { imageUrl: true },
    }),
    prisma.restaurantSettings.findUnique({
      where: { restaurantId: restaurant.id },
      select: { logoUrl: true },
    }),
    prisma.user.findMany({
      where: { restaurantId: restaurant.id, role: { not: "SUPER_ADMIN" } },
      select: { id: true, avatarUrl: true },
    }),
  ]);

  const files: TenantFileRefs = {
    productImageUrls: productRows
      .map((row) => row.imageUrl)
      .filter((url): url is string => Boolean(url)),
    brandingLogoUrl: settings?.logoUrl ?? null,
    avatars: tenantUsers
      .filter((user): user is { id: string; avatarUrl: string } =>
        Boolean(user.avatarUrl)
      )
      .map((user) => ({ userId: user.id, url: user.avatarUrl })),
  };

  // ------------------------------------------------------------
  // 5. Transactional, FK-ordered deletion
  // ------------------------------------------------------------
  const result = await prisma.$transaction(async (tx) => {
    const counts: TenantDeleteCounts = {
      orders: await tx.order.count({ where: { restaurantId: restaurant.id } }),
      orderItems: await tx.orderItem.count({
        where: { order: { restaurantId: restaurant.id } },
      }),
      payments: await tx.payment.count({
        where: { restaurantId: restaurant.id },
      }),
      products: await tx.product.count({
        where: { restaurantId: restaurant.id },
      }),
      branches: await tx.branch.count({
        where: { restaurantId: restaurant.id },
      }),
      users: await tx.user.count({ where: { restaurantId: restaurant.id } }),
      customers: await tx.customer.count({
        where: { restaurantId: restaurant.id },
      }),
      featureOverrides: await tx.restaurantFeatureOverride.count({
        where: { restaurantId: restaurant.id },
      }),
      saasInvoices: await tx.saasInvoice.count({
        where: { restaurantId: restaurant.id },
      }),
      reservations: await tx.reservation.count({
        where: { restaurantId: restaurant.id },
      }),
      payrollRuns: await tx.payrollRun.count({
        where: { restaurantId: restaurant.id },
      }),
      staffCompensations: await tx.staffCompensation.count({
        where: { restaurantId: restaurant.id },
      }),
    };

    // Platform accounts must survive. Detach them before any user delete so
    // the tenant row no longer references them.
    const detached = await tx.user.updateMany({
      where: { restaurantId: restaurant.id, role: "SUPER_ADMIN" },
      data: { restaurantId: null },
    });

    // --- Rows without an FK to Restaurant (scalar restaurantId) ----------
    await tx.reservation.deleteMany({ where: { restaurantId: restaurant.id } });
    await tx.notification.deleteMany({ where: { restaurantId: restaurant.id } });
    await tx.whatsAppMessage.deleteMany({
      where: { restaurantId: restaurant.id },
    });
    await tx.whatsAppSession.deleteMany({
      where: { restaurantId: restaurant.id },
    });

    // --- Tenant audit log (must never survive its tenant) ----------------
    await tx.auditLog.deleteMany({ where: { restaurantId: restaurant.id } });

    // --- Orders: refunds/cancellations/overrides/payments first ----------
    await tx.cancellationRequest.deleteMany({
      where: { restaurantId: restaurant.id },
    });
    await tx.shiftOverride.deleteMany({
      where: { restaurantId: restaurant.id },
    });
    await tx.refundItem.deleteMany({
      where: { refund: { restaurantId: restaurant.id } },
    });
    await tx.refund.deleteMany({ where: { restaurantId: restaurant.id } });
    await tx.orderShipment.deleteMany({
      where: { restaurantId: restaurant.id },
    });
    await tx.orderItemCostSnapshot.deleteMany({
      where: { restaurantId: restaurant.id },
    });
    await tx.paymentTransaction.deleteMany({
      where: { payment: { restaurantId: restaurant.id } },
    });
    await tx.payment.deleteMany({ where: { restaurantId: restaurant.id } });
    await tx.orderStatusHistory.deleteMany({
      where: { order: { restaurantId: restaurant.id } },
    });
    await tx.orderItem.deleteMany({
      where: { order: { restaurantId: restaurant.id } },
    });
    await tx.order.deleteMany({ where: { restaurantId: restaurant.id } });

    // --- Customers + promos (PromoUsage references both) -----------------
    await tx.promoUsage.deleteMany({
      where: { promo: { restaurantId: restaurant.id } },
    });
    await tx.promo.deleteMany({ where: { restaurantId: restaurant.id } });
    await tx.customer.deleteMany({ where: { restaurantId: restaurant.id } });

    // --- Purchasing / inventory ------------------------------------------
    await tx.purchaseItem.deleteMany({
      where: { purchase: { restaurantId: restaurant.id } },
    });
    await tx.purchaseIngredient.deleteMany({
      where: { purchase: { restaurantId: restaurant.id } },
    });
    await tx.purchase.deleteMany({ where: { restaurantId: restaurant.id } });
    await tx.supplierIngredient.deleteMany({
      where: { supplier: { restaurantId: restaurant.id } },
    });
    await tx.supplier.deleteMany({ where: { restaurantId: restaurant.id } });
    await tx.stockMovement.deleteMany({
      where: { restaurantId: restaurant.id },
    });
    await tx.ingredientStockMovement.deleteMany({
      where: { restaurantId: restaurant.id },
    });
    await tx.recipeItem.deleteMany({
      where: { recipe: { restaurantId: restaurant.id } },
    });
    await tx.recipe.deleteMany({ where: { restaurantId: restaurant.id } });
    await tx.productRecommendation.deleteMany({
      where: { restaurantId: restaurant.id },
    });
    // BranchProduct / ProductAddon / ProductOption / AddonIngredient /
    // OptionIngredient / Recipe cascade with the product or branch delete.
    await tx.branchProduct.deleteMany({
      where: { branch: { restaurantId: restaurant.id } },
    });
    await tx.product.deleteMany({ where: { restaurantId: restaurant.id } });
    await tx.ingredient.deleteMany({ where: { restaurantId: restaurant.id } });
    await tx.category.deleteMany({ where: { restaurantId: restaurant.id } });

    // --- Accounting / attendance -----------------------------------------
    await tx.expense.deleteMany({ where: { restaurantId: restaurant.id } });
    await tx.expenseCategory.deleteMany({
      where: { restaurantId: restaurant.id },
    });
    await tx.attendancePin.deleteMany({
      where: { restaurantId: restaurant.id },
    });
    await tx.attendance.deleteMany({ where: { restaurantId: restaurant.id } });

    // --- Payroll (snapshots + rate cards) BEFORE staff/branches --------------
    // PayrollRun/StaffCompensation cascade on restaurant delete, but they are
    // removed explicitly here so the FK order is obvious and auditable.
    await tx.payrollRun.deleteMany({ where: { restaurantId: restaurant.id } });
    await tx.staffCompensation.deleteMany({
      where: { restaurantId: restaurant.id },
    });

    // --- Shifts (after payments/refunds/overrides) -----------------------
    await tx.cashierShift.deleteMany({ where: { restaurantId: restaurant.id } });

    // --- Staff (platform accounts already detached above) ----------------
    await tx.emailVerificationToken.deleteMany({
      where: { user: { restaurantId: restaurant.id } },
    });
    await tx.passwordResetToken.deleteMany({
      where: { user: { restaurantId: restaurant.id } },
    });
    await tx.userBranch.deleteMany({
      where: { user: { restaurantId: restaurant.id } },
    });
    await tx.user.deleteMany({ where: { restaurantId: restaurant.id } });

    // --- Tables / layouts / branches -------------------------------------
    await tx.tableLayout.deleteMany({ where: { restaurantId: restaurant.id } });
    await tx.table.deleteMany({ where: { restaurantId: restaurant.id } });
    await tx.branch.deleteMany({ where: { restaurantId: restaurant.id } });

    // --- Settings, entitlement, SaaS billing, wallet ---------------------
    await tx.restaurantSettings.deleteMany({
      where: { restaurantId: restaurant.id },
    });
    await tx.restaurantFeatureOverride.deleteMany({
      where: { restaurantId: restaurant.id },
    });
    await tx.saasInvoice.deleteMany({ where: { restaurantId: restaurant.id } });
    await tx.saaSSubscriptionTransaction.deleteMany({
      where: { restaurantId: restaurant.id },
    });
    await tx.restaurantSubscription.deleteMany({
      where: { restaurantId: restaurant.id },
    });
    await tx.walletLedger.deleteMany({ where: { restaurantId: restaurant.id } });
    await tx.withdrawalRequest.deleteMany({
      where: { restaurantId: restaurant.id },
    });
    await tx.restaurantWallet.deleteMany({
      where: { restaurantId: restaurant.id },
    });

    // --- Finally the tenant itself ---------------------------------------
    await tx.restaurant.delete({ where: { id: restaurant.id } });

    // Platform audit is INSIDE the transaction so a committed deletion always
    // has exactly one audit record. It is platform-scoped (no FK), so it
    // survives the tenant row it describes.
    await tx.platformAuditLog.create({
      data: {
        actorId: actor.id,
        action: "TENANT_PERMANENTLY_DELETED",
        entityType: "Restaurant",
        entityId: restaurant.id,
        restaurantId: restaurant.id,
        details: {
          tenantId: restaurant.id,
          slug: restaurant.slug,
          name: restaurant.name,
          actorId: actor.id,
          detachedPlatformUsers: detached.count,
          counts,
        } as unknown as Prisma.InputJsonValue,
      },
    });

    return { counts, detachedPlatformUsers: detached.count };
  });

  // ------------------------------------------------------------
  // 6. Best-effort file cleanup AFTER commit. Missing files/errors are
  //    ignored: the tenant data is already gone, so the response must not
  //    depend on object storage.
  // ------------------------------------------------------------
  await cleanupTenantFiles(restaurant.id, files);

  return {
    tenantId: restaurant.id,
    slug: restaurant.slug,
    name: restaurant.name,
    ...result,
  };
}

async function cleanupTenantFiles(
  restaurantId: string,
  files: TenantFileRefs
): Promise<void> {
  const products = createStorageAdapter(storageTarget("products"));
  const branding = createStorageAdapter(storageTarget("branding"));
  const avatars = createStorageAdapter(storageTarget("avatars"));

  for (const url of files.productImageUrls) {
    try {
      await products.deleteByUrl(url, restaurantId);
    } catch (error) {
      console.warn("[TenantDelete] product image cleanup failed:", error);
    }
  }

  if (files.brandingLogoUrl) {
    try {
      await branding.deleteByUrl(files.brandingLogoUrl, restaurantId);
    } catch (error) {
      console.warn("[TenantDelete] branding cleanup failed:", error);
    }
  }

  for (const avatar of files.avatars) {
    try {
      await avatars.deleteByUrl(avatar.url, avatar.userId);
    } catch (error) {
      console.warn("[TenantDelete] avatar cleanup failed:", error);
    }
  }
}
