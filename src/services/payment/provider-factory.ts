import { AppError } from "@/lib/errors";
import { IpaymuProvider } from "./providers/ipaymu/ipaymu.provider";
import { DuitkuProvider } from "./providers/duitku/duitku.provider";
import type { PaymentProvider } from "./payment.types";

export type PaymentGateway = "ipaymu" | "duitku";

/**
 * Select the active payment gateway from configuration:
 * 1. Explicit `PAYMENT_GATEWAY` ("duitku" | "ipaymu") wins.
 * 2. Otherwise, a non-empty `DUITKU_ENV` activates Duitku (sandbox/production).
 * 3. Otherwise iPaymu — an empty DUITKU_ENV never changes the running iPaymu
 *    production flow.
 */
export function resolvePaymentGateway(): PaymentGateway {
  const explicit = (process.env.PAYMENT_GATEWAY || "").trim().toLowerCase();
  if (explicit) {
    if (explicit === "duitku" || explicit === "ipaymu") return explicit;
    throw new AppError(
      `PAYMENT_GATEWAY tidak valid ("${explicit}"). Gunakan "duitku" atau "ipaymu".`,
      500,
      "PAYMENT_GATEWAY_INVALID"
    );
  }
  if ((process.env.DUITKU_ENV || "").trim()) return "duitku";
  return "ipaymu";
}

export function isDuitkuGatewayActive(): boolean {
  return resolvePaymentGateway() === "duitku";
}

export function createPaymentProvider(): PaymentProvider {
  return resolvePaymentGateway() === "duitku"
    ? new DuitkuProvider()
    : new IpaymuProvider();
}
