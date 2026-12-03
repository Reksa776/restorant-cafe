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
  /** Connected number, e.g. "628123456789". */
  phoneNumber: string | null;
  /** Alias of `phoneNumber` for older widgets. */
  phone: string | null;
  /** PNG data URL ready for `<img src={qrCode} />`, or null. */
  qrCode: string | null;
  lastError: string | null;
  /** ISO timestamp of the last state change. */
  updatedAt: string;
  /** Alias of `updatedAt` for older widgets. */
  lastActiveAt: string;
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
   * `resetSession` discards the store's stored credentials first, forcing a
   * brand new QR (used by "Buat QR Baru").
   */
  async connect(resetSession = false): Promise<WhatsAppStatus> {
    const response = await api.post("/admin/whatsapp/connect", {
      resetSession,
    });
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
