-- Biteship reconciliation & cancellation safety — purely additive.
--
-- `actualFee` / `feeDifference` come from the Biteship `order.price` webhook
-- when the courier recalculates the rate (e.g. actual weight differs). The
-- customer-facing `order.deliveryFee` and `order.grandTotal` are NEVER changed
-- by this webhook; the merchant can see the difference on the shipment.
--
-- `cancellationError` stores the provider failure when a courier cancel was
-- attempted after an order/refund cancellation. The shipment status becomes
-- CANCEL_FAILED so the admin dashboard can follow up manually.
-- `priceUpdatedAt` makes duplicate `order.price` events a no-op.

ALTER TABLE `ordershipment`
  ADD COLUMN `actualFee` INTEGER NULL,
  ADD COLUMN `feeDifference` INTEGER NULL,
  ADD COLUMN `cancellationError` TEXT NULL,
  ADD COLUMN `priceUpdatedAt` DATETIME(3) NULL;
