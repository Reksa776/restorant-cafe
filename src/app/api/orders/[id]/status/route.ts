import { NextRequest } from "next/server";
import { orderService } from "@/services/order/order.service";
import { UpdateOrderStatusSchema } from "@/services/order/order.types";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { requireRoles, branchHintFrom, authorizedBranches } from "@/lib/auth-helpers";
import { ORDER_STATUS_HINT } from "@/lib/order-status";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const branchId = branchHintFrom(request);
    const ctx = await requireRoles(["ADMIN", "CASHIER"], branchId);
    const { id } = await params;
    const body = await request.json();

    const parsed = UpdateOrderStatusSchema.safeParse(body);
    if (!parsed.success) {
      // Translate the raw Zod issue into a message the cashier can act on.
      // The `status` case is by far the most common (a UI sending a display
      // label instead of the enum), so it gets the explicit allowed list.
      const issues = parsed.error.issues.map((issue) => ({
        field: issue.path.join(".") || "body",
        message: issue.message,
      }));
      const hasStatusIssue = parsed.error.issues.some(
        (issue) => issue.path[0] === "status"
      );
      const message = hasStatusIssue
        ? `Status pesanan tidak valid. ${ORDER_STATUS_HINT}`
        : issues[0]?.message || "Data permintaan tidak valid.";

      return errorResponse(message, "VALIDATION_ERROR", 400, issues);
    }

    const result = await orderService.updateOrderStatus(
      id,
      parsed.data,
      ctx.restaurantId,
      ctx.userId,
      authorizedBranches(ctx)
    );

    return successResponse(
      {
        ...result.order,
        whatsappTriggered: result.whatsappTriggered,
      },
      "Order status updated successfully"
    );
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error updating order status:", error);
    return errorResponse(
      "Failed to update order status",
      "INTERNAL_ERROR",
      500
    );
  }
}
