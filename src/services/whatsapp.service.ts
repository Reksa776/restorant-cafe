// ============================================================
// CLIENT-SIDE API wrapper (browser bundle) — thin axios calls into /api.
// The server-side implementation lives in ./whatsapp/ (session-manager +
// Baileys provider). (LOW-1)
// ============================================================
import api from "@/lib/axios";

// ============================================================
// Types
// ============================================================

export type ConnectionStatus =
  | "DISCONNECTED"
  | "CONNECTING"
  | "QR_REQUIRED"
  | "CONNECTED"
  | "RECONNECTING"
  | "ERROR";

export interface WhatsAppStatus {
  restaurantId: string;
  status: ConnectionStatus;
  phone: string | null;
  qrCode: string | null;
  lastActiveAt: string;
  lastError: string | null;
  queue?: {
    waiting: number;
    active: number;
    completed: number;
    failed: number;
  };
}

export interface QrResponse {
  qrCode: string | null;
  status: ConnectionStatus;
  message: string;
}

// ============================================================
// WhatsApp Service (Client-side)
// ============================================================

export const whatsappService = {
  /**
   * Get current WhatsApp connection status.
   */
  async getStatus(): Promise<WhatsAppStatus> {
    const response = await api.get("/admin/whatsapp/status");
    return response.data.data;
  },

  /**
   * Initiate WhatsApp connection.
   * After calling this, poll /qr for QR code.
   */
  async connect(): Promise<WhatsAppStatus> {
    const response = await api.post("/admin/whatsapp/connect");
    return response.data.data;
  },

  /**
   * Disconnect WhatsApp.
   */
  async disconnect(): Promise<WhatsAppStatus> {
    const response = await api.post("/admin/whatsapp/disconnect");
    return response.data.data;
  },

  /**
   * Force reconnect WhatsApp.
   * Closes existing connection and reconnects from scratch.
   * Used when admin wants to retry after error.
   */
  async reconnect(): Promise<WhatsAppStatus> {
    const response = await api.post("/admin/whatsapp/reconnect");
    return response.data.data;
  },

  /**
   * Get QR code for WhatsApp pairing.
   * Returns qrCode (base64 data URL or null), status, and message.
   */
  async getQrCode(): Promise<QrResponse> {
    const response = await api.get("/admin/whatsapp/qr");
    return response.data.data;
  },

  /**
   * Send a test message from THIS store's connected WhatsApp number.
   * Throws with the API's friendly message when the store is not connected.
   */
  async sendTest(to: string): Promise<void> {
    await api.post("/admin/whatsapp/test-send", { to });
  },
};
