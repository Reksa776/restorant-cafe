import { NextRequest } from "next/server";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { requireAdmin } from "@/lib/auth-helpers";
import { requireSuperAdmin } from "@/lib/superadmin";
import { auditService } from "@/services/audit/audit.service";
import { billingService } from "@/services/billing/billing.service";
import {
  isMockBillingExplicitlyAllowed,
  isProductionPaymentGateway,
  isProductionSimulationOverrideEnabled,
} from "@/services/billing/saas-payment";
import { evaluateMockBillingAccess } from "@/lib/saas-billing-policy";

// ============================================================
// POST /api/admin/billing/invoices/[id]/confirm-mock
//
// Settles a SIMULATED invoice as PAID. This is an operational testing tool,
// never a payment path:
//
//   1. SAAS_ALLOW_MOCK_BILLING must be exactly "true" (default off).
//   2. When IPAYMU_ENV=production, the deliberate
//      SAAS_ALLOW_PRODUCTION_SIMULATION=true override is ALSO required, and
//      only a platform owner (SUPER_ADMIN / SUPERADMIN_EMAILS) may call it.
//   3. Only invoices whose externalRef starts with "MOCK-" can be settled;
//      real iPaymu invoices go through the verified webhook only.
//   4. A tenant owner can only settle their OWN invoice.
//
// Every simulation settlement writes an audit log entry with the acting
// platform owner / tenant admin.
// ============================================================
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const production = process.env.NODE_ENV === "production";
    const liveGateway = isProductionPaymentGateway();
    const access = evaluateMockBillingAccess({
      allowMock: isMockBillingExplicitlyAllowed(),
      production,
      productionGateway: liveGateway,
      productionOverride: isProductionSimulationOverrideEnabled(),
    });

    if (!access.allowed) {
      return errorResponse(
        access.reason === "FLAG_DISABLED"
          ? "Simulasi pembayaran dinonaktifkan. Set SAAS_ALLOW_MOCK_BILLING=true hanya untuk staging."
          : "Simulasi pembayaran tidak dapat digunakan saat gateway production aktif tanpa override eksplisit.",
        "FORBIDDEN",
        403
      );
    }

    const { id } = await params;

    // Live production simulation is a platform-owner break-glass action; a
    // tenant ADMIN must never be able to mark their own invoice paid there.
    if (access.requiresPlatformOwner) {
      const platform = await requireSuperAdmin();
      const invoice = await billingService.getInvoiceById(id);
      if (!invoice.externalRef?.startsWith("MOCK-")) {
        return errorResponse(
          "Hanya invoice simulasi yang dapat diselesaikan melalui endpoint ini.",
          "INVALID_INVOICE",
          409
        );
      }
      const paid = await billingService.confirmInvoicePaid(id);
      await auditService.log({
        restaurantId: invoice.restaurantId,
        userId: platform.userId,
        action: "SAAS_INVOICE_SIMULATED_PAID",
        entityType: "SaasInvoice",
        entityId: id,
        details: {
          invoiceNumber: invoice.invoiceNumber,
          amount: invoice.amount,
          environment: "production-override",
        },
      });
      return successResponse(paid, "Invoice ditandai lunas (simulasi platform)");
    }

    console.warn(
      `[Billing] confirm-mock used for invoice ${id} (NODE_ENV=${
        process.env.NODE_ENV || "unset"
      }, IPAYMU_ENV=${liveGateway ? "production" : "sandbox"})`
    );

    const ctx = await requireAdmin();

    // Tenant ownership check BEFORE any state change (404 for foreign ids).
    const invoice = await billingService.getInvoiceForRestaurant(
      id,
      ctx.restaurantId
    );
    if (!invoice.externalRef?.startsWith("MOCK-")) {
      return errorResponse(
        "Hanya invoice simulasi yang dapat diselesaikan melalui endpoint ini.",
        "INVALID_INVOICE",
        409
      );
    }

    const paid = await billingService.confirmInvoicePaid(id);
    await auditService.log({
      restaurantId: ctx.restaurantId,
      userId: ctx.userId,
      action: "SAAS_INVOICE_SIMULATED_PAID",
      entityType: "SaasInvoice",
      entityId: id,
      details: {
        invoiceNumber: invoice.invoiceNumber,
        amount: invoice.amount,
        environment: production ? "production-sandbox-credentials" : "non-production",
      },
    });

    return successResponse(paid, "Invoice ditandai lunas (simulasi)");
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error confirming mock invoice:", error);
    return errorResponse(
      "Gagal mengonfirmasi invoice",
      "INTERNAL_ERROR",
      500
    );
  }
}
