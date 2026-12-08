"use client";

import { useCallback, useState } from "react";
import { toast } from "sonner";
import { orderService } from "@/services/order.service";
import { getErrorMessage } from "@/lib/api-error-handler";
import type { KitchenStatusAction } from "@/lib/kitchen-priority";

/**
 * Sends the kitchen status transition for one order — the SAME rules for the
 * kanban ticket and the priority panel, so both buttons can never drift.
 *
 * PENDING needs a two-step transition (PENDING → CONFIRMED → PROCESSING); the
 * API schema deliberately rejects PENDING as a target and accepts only one
 * status per PATCH, so both calls are required.
 */
export function useKitchenAdvance(
  orderId: string,
  action: KitchenStatusAction,
  onActionDone: () => void
) {
  const [loading, setLoading] = useState(false);

  const advance = useCallback(async () => {
    if (loading) return;
    setLoading(true);
    try {
      if (action.intermediateStatus) {
        await orderService.updateOrderStatus(orderId, action.intermediateStatus);
      }
      await orderService.updateOrderStatus(orderId, action.targetStatus);
      onActionDone();
    } catch (err: unknown) {
      // Surface the server's reason (e.g. "Stok bahan baku Meat tidak cukup")
      // instead of the generic axios message.
      const msg =
        getErrorMessage(err) ||
        (err instanceof Error ? err.message : "Gagal mengupdate status");
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [loading, orderId, action, onActionDone]);

  return { loading, advance };
}
