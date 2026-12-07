import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

// ============================================================
// PLATFORM AUDIT TRAIL
//
// The tenant `AuditLog` requires a restaurantId (and may reference a tenant
// user), so it cannot record catalog changes made by a SUPER_ADMIN who belongs
// to no tenant. Plan feature edits, add-on price edits and tenant feature
// overrides are recorded here instead.
//
// Best-effort: auditing must never fail the change it follows.
// ============================================================

export interface PlatformAuditInput {
  actorId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  /** Set when the change targets one tenant (feature override). */
  restaurantId?: string | null;
  details?: Record<string, unknown> | null;
}

export async function logPlatformAudit(
  input: PlatformAuditInput
): Promise<void> {
  try {
    await prisma.platformAuditLog.create({
      data: {
        actorId: input.actorId || null,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId || null,
        restaurantId: input.restaurantId || null,
        details: input.details
          ? (input.details as Prisma.InputJsonValue)
          : undefined,
      },
    });
  } catch (error) {
    console.error("[PlatformAudit] failed to write audit log:", error);
  }
}
