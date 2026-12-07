import crypto from "crypto";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { auditService } from "@/services/audit/audit.service";
import {
  EXPORT_DATASETS,
  parseDataset as parseDatasetPure,
  toCsv,
  type ExportDataset,
} from "@/lib/tenant-export";

// ============================================================
// TENANT DATA RIGHTS (UU PDP)
//
// Export is tenant-scoped and read-only. Close/anonymize removes sessions +
// credentials and replaces customer PII, but NEVER deletes transaction rows:
// Order totals, payment rows, cost snapshots and accounting stay intact so
// P&L/HPP remain consistent.
// ============================================================

export { EXPORT_DATASETS, toCsv };
export type { ExportDataset };

/** Service wrapper: turns the pure validator's error into HTTP 400. */
export function parseDataset(value: string | null): ExportDataset {
  try {
    return parseDatasetPure(value);
  } catch (error) {
    throw new ValidationError(
      error instanceof Error ? error.message : "Dataset tidak valid"
    );
  }
}

export interface TenantExport {
  generatedAt: string;
  restaurant: {
    id: string;
    slug: string;
    name: string;
    isActive: boolean;
  };
  counts: Record<ExportDataset, number>;
  customers: Array<Record<string, unknown>>;
  orders: Array<Record<string, unknown>>;
  staff: Array<Record<string, unknown>>;
  audit: Array<Record<string, unknown>>;
}

export async function buildTenantExport(
  restaurantId: string
): Promise<TenantExport> {
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: restaurantId },
    select: { id: true, slug: true, name: true, isActive: true },
  });
  if (!restaurant) throw new NotFoundError("Restoran tidak ditemukan");

  const [customers, orders, staff, audit] = await Promise.all([
    prisma.customer.findMany({
      where: { restaurantId },
      select: {
        id: true,
        name: true,
        phone: true,
        whatsappId: true,
        email: true,
        isActive: true,
        createdAt: true,
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.order.findMany({
      where: { restaurantId },
      select: {
        id: true,
        orderNumber: true,
        branchId: true,
        customerId: true,
        status: true,
        paymentStatus: true,
        subtotal: true,
        discount: true,
        tax: true,
        serviceCharge: true,
        grandTotal: true,
        orderType: true,
        deliveryFee: true,
        createdAt: true,
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.user.findMany({
      where: { restaurantId },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        emailVerifiedAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.auditLog.findMany({
      where: { restaurantId },
      select: {
        id: true,
        branchId: true,
        userId: true,
        action: true,
        entityType: true,
        entityId: true,
        details: true,
        ipAddress: true,
        createdAt: true,
      },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  return {
    generatedAt: new Date().toISOString(),
    restaurant,
    counts: {
      customers: customers.length,
      orders: orders.length,
      staff: staff.length,
      audit: audit.length,
    },
    customers,
    orders,
    staff,
    // The export is the tenant's own data; the audit read model keeps the raw
    // details here because this is a data-subject export, not the UI viewer.
    audit,
  };
}

export interface TenantCloseResult {
  restaurantId: string;
  deactivatedUsers: number;
  anonymizedCustomers: number;
  sanitizedOrders: number;
}

/**
 * Close a tenant:
 *   1. deactivate + revoke every staff session and credential;
 *   2. anonymize customer PII (name/phone/whatsapp/email/password);
 *   3. remove free-text addresses/notes from orders;
 *   4. deactivate the restaurant.
 * No transaction/accounting row is deleted.
 */
export async function closeTenant(input: {
  restaurantId: string;
  actorUserId?: string | null;
  reason?: string;
}): Promise<TenantCloseResult> {
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: input.restaurantId },
    select: { id: true, slug: true, name: true },
  });
  if (!restaurant) throw new NotFoundError("Restoran tidak ditemukan");

  // A random, unusable bcrypt hash: even if an old session somehow survived,
  // the stored credential can never match a known password.
  const lockedPassword = await bcrypt.hash(
    crypto.randomBytes(32).toString("hex"),
    12
  );

  const result = await prisma.$transaction(async (tx) => {
    const users = await tx.user.updateMany({
      where: { restaurantId: restaurant.id },
      data: {
        isActive: false,
        sessionVersion: { increment: 1 },
        password: lockedPassword,
        phone: null,
        avatarUrl: null,
      },
    });

    const customers = await tx.customer.updateMany({
      where: { restaurantId: restaurant.id },
      data: {
        name: "Pelanggan Anonim",
        phone: null,
        whatsappId: null,
        email: null,
        password: null,
        isActive: false,
      },
    });

    const orders = await tx.order.updateMany({
      where: { restaurantId: restaurant.id },
      data: {
        deliveryAddress: null,
        deliveryNotes: null,
        notes: null,
      },
    });

    await tx.restaurant.update({
      where: { id: restaurant.id },
      data: {
        isActive: false,
        phone: null,
        email: null,
        address: null,
      },
    });

    return {
      deactivatedUsers: users.count,
      anonymizedCustomers: customers.count,
      sanitizedOrders: orders.count,
    };
  });

  await auditService.log({
    restaurantId: restaurant.id,
    userId: input.actorUserId ?? null,
    action: "TENANT_CLOSED_ANONYMIZED",
    entityType: "Restaurant",
    entityId: restaurant.id,
    details: {
      slug: restaurant.slug,
      name: restaurant.name,
      reason: input.reason ?? null,
      ...result,
      dataPreserved: true,
    },
  });

  return { restaurantId: restaurant.id, ...result };
}

export function datasetCsv(
  exportData: TenantExport,
  dataset: ExportDataset
): string {
  if (dataset === "customers") return toCsv(exportData.customers);
  if (dataset === "orders") return toCsv(exportData.orders);
  if (dataset === "staff") return toCsv(exportData.staff);
  return toCsv(exportData.audit);
}

