import { prisma } from "@/lib/prisma";

/** Prisma unique-constraint violation (`P2002`) — a duplicate row, not a fault. */
function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === "P2002";
}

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

export interface SessionInfo {
  restaurantId: string;
  status: ConnectionStatus;
  phoneNumber: string | null;
  /** Alias of `phoneNumber`, kept for existing dashboard widgets. */
  phone: string | null;
  qrCode: string | null;
  lastError: string | null;
  updatedAt: Date;
  /** Alias of `updatedAt`, kept for existing dashboard widgets. */
  lastActiveAt: Date;
}

export interface ConnectOptions {
  /**
   * Delete this restaurant's stored credentials before pairing so Baileys is
   * guaranteed to emit a brand new `qr` instead of hanging on a stale session.
   * Requested by the "Hubungkan WhatsApp" / "Buat QR Baru" actions.
   */
  resetSession?: boolean;
}

/**
 * Minimal interface for the Baileys provider.
 * Defined here to avoid importing heavy Baileys deps at module load.
 */
interface ProviderInstance {
  getConnectionStatus(): ConnectionStatus;
  getConnectedPhone(): string | null;
  getQrCode(): string | null;
  getLastActiveAt(): Date;
  isHealthy(): boolean;
  connect(options?: { resetSession?: boolean }): Promise<void>;
  disconnect(): Promise<void>;
  forceReconnect(): Promise<void>;
  refreshQr(): Promise<void>;
  sendMessage(to: string, message: string): Promise<void>;
  hasExistingSession(): boolean;
  cleanupSessionFiles(): void;
  getLastError(): string | null;
  onStatusChange(callback: (status: ConnectionStatus) => void): void;
  onQrCode(callback: (qr: string) => void): void;
  onLoggedOut(callback: () => void): void;
  onMaxRetriesExceeded(callback: () => void): void;
  onMessage(
    callback: (message: {
      id: string;
      from: string;
      to: string;
      content: string;
      type: string;
      timestamp: number;
    }) => void
  ): void;
}

// ============================================================
// Lazy Baileys provider import
// ============================================================

let ProviderClass: (new (restaurantId: string) => ProviderInstance) | null = null;

async function loadProviderClass(): Promise<
  new (restaurantId: string) => ProviderInstance
> {
  if (!ProviderClass) {
    const mod = await import(
      "./providers/baileys/baileys.provider.impl"
    );
    ProviderClass = mod.BaileysProviderImpl as unknown as new (
      restaurantId: string
    ) => ProviderInstance;
  }
  return ProviderClass;
}

// ============================================================
// Session Manager — one Baileys connection per restaurant
// ============================================================

class WhatsAppSessionManager {
  /** One isolated Baileys provider per restaurantId (multi-tenant registry). */
  private sessions: Map<string, ProviderInstance> = new Map();
  private callbackRegistered: Set<string> = new Set();
  private restorePromise: Promise<void> | null = null;

  /**
   * One in-flight initialization per restaurantId. A second click (or a second
   * admin tab) waits for the running promise instead of opening a rival
   * WASocket on the same `creds.json`.
   */
  private connectingLocks: Map<string, Promise<void>> = new Map();

  /**
   * Get or create a provider for a specific restaurant.
   * Each restaurant gets its own isolated Baileys connection.
   */
  private async getOrCreateProvider(
    restaurantId: string
  ): Promise<ProviderInstance> {
    let provider = this.sessions.get(restaurantId);
    if (!provider) {
      const Cls = await loadProviderClass();
      provider = new Cls(restaurantId);
      this.sessions.set(restaurantId, provider);
    }
    return provider;
  }

  /**
   * Register callbacks on a provider exactly once per restaurant.
   * Prevents duplicate callback registration on reconnect.
   */
  private registerCallbacks(
    restaurantId: string,
    provider: ProviderInstance
  ): void {
    if (this.callbackRegistered.has(restaurantId)) {
      return;
    }
    this.callbackRegistered.add(restaurantId);

    provider.onStatusChange(async (status) => {
      await this.updateSessionStatus(
        restaurantId,
        status,
        provider,
        provider.getLastError() || undefined
      );
    });

    provider.onLoggedOut(async () => {
      console.log(
        `[SessionManager] Restaurant ${restaurantId}: Logout detected, cleaning up session files`
      );
      // Clean up invalid session files
      provider.cleanupSessionFiles();
      await this.updateSessionStatus(
        restaurantId,
        "DISCONNECTED",
        provider,
        provider.getLastError() || undefined
      );
    });

    provider.onMaxRetriesExceeded(async () => {
      console.log(
        `[SessionManager] Restaurant ${restaurantId}: Max reconnect retries exceeded`
      );
      // Stop cleanly instead of looping: the owner can start a new attempt.
      await this.updateSessionStatus(
        restaurantId,
        "DISCONNECTED",
        provider,
        "Koneksi WhatsApp terputus dan gagal disambungkan ulang. Periksa internet server, lalu klik Hubungkan."
      );
    });

    provider.onMessage(async (message) => {
      await this.handleIncomingMessage(restaurantId, message);
    });
  }

  /**
   * Connect a restaurant's WhatsApp session.
   *
   * Concurrent calls for the same tenant are serialized through
   * `connectingLocks`, so a double click (or two admin tabs) can never create a
   * second socket writing the same `creds.json`.
   */
  async connect(
    restaurantId: string,
    options: ConnectOptions = {}
  ): Promise<SessionInfo> {
    const provider = await this.getOrCreateProvider(restaurantId);

    // Register callbacks (once per restaurant)
    this.registerCallbacks(restaurantId, provider);

    const inFlight = this.connectingLocks.get(restaurantId);
    if (inFlight) {
      // Wait for the running initialization instead of racing it.
      await inFlight;
      if (!options.resetSession) {
        return this.getSessionInfo(restaurantId, provider);
      }
    }

    const currentStatus = provider.getConnectionStatus();

    if (currentStatus === "CONNECTED") {
      return this.getSessionInfo(restaurantId, provider);
    }

    if (!options.resetSession) {
      // A pairing/connection already in progress: reuse its socket + QR.
      if (
        currentStatus === "CONNECTING" ||
        currentStatus === "RECONNECTING" ||
        (currentStatus === "QR_REQUIRED" && provider.getQrCode())
      ) {
        return this.getSessionInfo(restaurantId, provider);
      }
    }

    const task = (async () => {
      try {
        await provider.connect(options);
      } catch (error) {
        console.error(
          `[SessionManager] Restaurant ${restaurantId}: Connection failed:`,
          error
        );
        await this.updateSessionStatus(
          restaurantId,
          "ERROR",
          provider,
          error instanceof Error
            ? this.sanitizeError(error.message)
            : "Unknown connection error"
        );
      }
    })();

    this.connectingLocks.set(restaurantId, task);
    try {
      await task;
    } finally {
      if (this.connectingLocks.get(restaurantId) === task) {
        this.connectingLocks.delete(restaurantId);
      }
    }

    await this.syncDbSession(restaurantId, provider);
    return this.getSessionInfo(restaurantId, provider);
  }

  /**
   * Disconnect a restaurant's WhatsApp session.
   */
  async disconnect(restaurantId: string): Promise<SessionInfo> {
    const provider = this.sessions.get(restaurantId);
    if (provider) {
      await provider.disconnect();
      // Tenant isolation: only THIS restaurant's credential folder is removed.
      // Every other tenant keeps its own socket + folder untouched — one owner
      // disconnecting can never log out somebody else's WhatsApp.
      provider.cleanupSessionFiles();
      this.sessions.delete(restaurantId);
      this.callbackRegistered.delete(restaurantId);
    }

    // Any in-flight init for this tenant is now irrelevant; drop the lock.
    this.connectingLocks.delete(restaurantId);

    await this.updateDbStatus(restaurantId, "DISCONNECTED");

    const now = new Date();
    return {
      restaurantId,
      status: "DISCONNECTED",
      phoneNumber: null,
      phone: null,
      qrCode: null,
      lastError: null,
      updatedAt: now,
      lastActiveAt: now,
    };
  }

  /**
   * Refresh QR code for a restaurant's pending connection.
   * Closes existing socket and reconnects to generate new QR.
   */
  async refreshQr(restaurantId: string): Promise<SessionInfo> {
    const provider = this.sessions.get(restaurantId);
    if (!provider) {
      // No active session — initiate fresh connection
      return this.connect(restaurantId);
    }

    const currentStatus = provider.getConnectionStatus();

    // Only refresh if in QR_REQUIRED or CONNECTING state
    if (
      currentStatus !== "QR_REQUIRED" &&
      currentStatus !== "CONNECTING"
    ) {
      return this.getSessionInfo(restaurantId, provider);
    }

    try {
      await provider.refreshQr();
    } catch (error) {
      console.error(
        `[SessionManager] Restaurant ${restaurantId}: QR refresh failed:`,
        error
      );
      await this.updateSessionStatus(
        restaurantId,
        "ERROR",
        provider,
        error instanceof Error
          ? this.sanitizeError(error.message)
          : "QR refresh failed"
      );
    }

    await this.syncDbSession(restaurantId, provider);
    return this.getSessionInfo(restaurantId, provider);
  }

  /**
   * Force reconnect a restaurant's WhatsApp session.
   * Closes the current connection and reconnects from scratch.
   * Used when admin wants to retry after error or force a fresh connection.
   */
  async forceReconnect(restaurantId: string): Promise<SessionInfo> {
    const provider = this.sessions.get(restaurantId);
    if (provider) {
      // Disconnect current connection without removing from session manager
      await provider.disconnect();
      this.callbackRegistered.delete(restaurantId);
    }

    // Connect (will create new provider if needed)
    return this.connect(restaurantId);
  }

  /**
   * Get session info for a restaurant.
   */
  async getStatus(restaurantId: string): Promise<SessionInfo> {
    const provider = this.sessions.get(restaurantId);
    if (provider) {
      return this.getSessionInfo(restaurantId, provider);
    }

    // Fallback to DB state
    const dbSession = await prisma.whatsAppSession.findUnique({
      where: { restaurantId },
    });

    const updatedAt = dbSession?.lastActiveAt || new Date();
    const phone = dbSession?.phone || null;

    return {
      restaurantId,
      status: (dbSession?.status as ConnectionStatus) || "DISCONNECTED",
      phoneNumber: phone,
      phone,
      qrCode: null,
      lastError: dbSession?.lastError || null,
      updatedAt,
      lastActiveAt: updatedAt,
    };
  }

  /**
   * Get QR code for a restaurant's pending connection.
   * Returns null if QR has expired.
   */
  getQrCode(restaurantId: string): string | null {
    const provider = this.sessions.get(restaurantId);
    return provider?.getQrCode() || null;
  }

  /**
   * Send a message through a restaurant's WhatsApp connection.
   */
  async sendMessage(
    restaurantId: string,
    to: string,
    message: string
  ): Promise<void> {
    const provider = this.sessions.get(restaurantId);
    if (!provider || provider.getConnectionStatus() !== "CONNECTED") {
      throw new Error(
        `WhatsApp not connected for restaurant ${restaurantId}`
      );
    }
    await provider.sendMessage(to, message);
  }

  /**
   * Check if a restaurant has an active WhatsApp connection.
   */
  isConnected(restaurantId: string): boolean {
    const provider = this.sessions.get(restaurantId);
    return provider?.getConnectionStatus() === "CONNECTED";
  }

  /**
   * Check connection health for a restaurant.
   * Returns healthy status based on socket and last activity.
   */
  isHealthy(restaurantId: string): boolean {
    const provider = this.sessions.get(restaurantId);
    return provider?.isHealthy() ?? false;
  }

  /**
   * Restore persisted tenant sessions at most once per process.
   * Called from boot (instrumentation) and lazily from the first status poll,
   * so a PM2 restart reconnects every previously CONNECTED restaurant without
   * waiting for someone to open the WhatsApp page.
   */
  ensureSessionsRestored(): Promise<void> {
    this.restorePromise ??= this.restoreSessions();
    return this.restorePromise;
  }

  /**
   * Attempt to restore sessions from DB on application restart.
   * Checks for existing credential files and reconnects if valid.
   */
  async restoreSessions(): Promise<void> {
    try {
      // Restore sessions that were active before restart
      // CONNECTED/RECONNECTING: definitely should reconnect
      // QR_REQUIRED: was mid-pairing, reconnect will either succeed or show QR again
      const activeSessions = await prisma.whatsAppSession.findMany({
        where: {
          status: {
            in: ["CONNECTED", "RECONNECTING", "QR_REQUIRED"],
          },
        },
        // Only the tenant id is needed here — keep the boot query light.
        select: { restaurantId: true },
      });

      for (const dbSession of activeSessions) {
        const restaurantId = dbSession.restaurantId;

        // A provider already lives in this process (connected, pairing, or
        // restoring) — never start a second socket for the same tenant.
        if (this.sessions.has(restaurantId)) continue;

        // Check if credential files exist
        const provider = await this.getOrCreateProvider(restaurantId);
        if (provider.hasExistingSession()) {
          console.log(
            `[SessionManager] Restaurant ${restaurantId}: Restoring session from disk`
          );
          this.registerCallbacks(restaurantId, provider);

          try {
            await provider.connect();
          } catch (error) {
            console.error(
              `[SessionManager] Restaurant ${restaurantId}: Session restore failed:`,
              error
            );
            await this.updateDbStatus(
              restaurantId,
              "DISCONNECTED",
              "Session restore failed"
            );
          }
        } else {
          // No credentials — mark as disconnected
          console.log(
            `[SessionManager] Restaurant ${restaurantId}: No credentials found, marking as disconnected`
          );
          await this.updateDbStatus(restaurantId, "DISCONNECTED");
        }
      }
    } catch (error) {
      console.error(
        `[SessionManager] Failed to restore sessions:`,
        error
      );
    }
  }

  // ============================================================
  // Private Helpers
  // ============================================================

  private getSessionInfo(
    restaurantId: string,
    provider: ProviderInstance
  ): SessionInfo {
    const phone = provider.getConnectedPhone();
    const updatedAt = provider.getLastActiveAt();

    return {
      restaurantId,
      status: provider.getConnectionStatus(),
      phoneNumber: phone,
      phone,
      qrCode: provider.getQrCode(),
      lastError: provider.getLastError(),
      updatedAt,
      lastActiveAt: updatedAt,
    };
  }

  /**
   * Synchronize provider state with database.
   */
  private async syncDbSession(
    restaurantId: string,
    provider: ProviderInstance
  ): Promise<void> {
    const status = provider.getConnectionStatus();
    const phone = provider.getConnectedPhone();

    try {
      const existing = await prisma.whatsAppSession.findUnique({
        where: { restaurantId },
      });

      // Preserve phone during RECONNECTING (don't clear it until fully disconnected)
      const shouldClearPhone =
        status === "DISCONNECTED" ||
        status === "ERROR";
      const phoneValue =
        status === "CONNECTED"
          ? phone
          : shouldClearPhone
            ? null
            : existing?.phone || null;

      const data: {
        status: ConnectionStatus;
        phone: string | null;
        lastActiveAt: Date;
        isActive: boolean;
        lastError: string | null;
      } = {
        status,
        phone: phoneValue,
        lastActiveAt: new Date(),
        isActive: status === "CONNECTED",
        lastError: provider.getLastError(),
      };

      if (existing) {
        await prisma.whatsAppSession.update({
          where: { restaurantId },
          data,
        });
      } else {
        await prisma.whatsAppSession.create({
          data: {
            restaurantId,
            sessionId: `session-${restaurantId}-${Date.now()}`,
            ...data,
          },
        });
      }
    } catch (error) {
      console.error(
        `[SessionManager] Failed to sync DB for restaurant ${restaurantId}:`,
        error
      );
    }
  }

  /**
   * Update session status in DB with full lifecycle support.
   */
  private async updateSessionStatus(
    restaurantId: string,
    status: ConnectionStatus,
    provider: ProviderInstance,
    lastError?: string
  ): Promise<void> {
    try {
      const existing = await prisma.whatsAppSession.findUnique({
        where: { restaurantId },
      });

      // Preserve phone during RECONNECTING (don't clear until fully disconnected)
      const shouldClearPhone =
        status === "DISCONNECTED" || status === "ERROR";
      const phoneValue =
        status === "CONNECTED"
          ? provider.getConnectedPhone()
          : shouldClearPhone
            ? null
            : existing?.phone || null;

      const data: {
        status: ConnectionStatus;
        phone: string | null;
        lastError: string | null;
        lastActiveAt: Date;
        isActive: boolean;
      } = {
        status,
        phone: phoneValue,
        lastError: lastError || null,
        lastActiveAt: new Date(),
        isActive: status === "CONNECTED",
      };

      if (existing) {
        await prisma.whatsAppSession.update({
          where: { restaurantId },
          data,
        });
      } else {
        await prisma.whatsAppSession.create({
          data: {
            restaurantId,
            sessionId: `session-${restaurantId}-${Date.now()}`,
            ...data,
          },
        });
      }
    } catch (error) {
      console.error(
        `[SessionManager] Failed to update session status for restaurant ${restaurantId}:`,
        error
      );
    }
  }

  /**
   * Update DB status directly (used during disconnect cleanup).
   */
  private async updateDbStatus(
    restaurantId: string,
    status: string,
    lastError?: string
  ): Promise<void> {
    try {
      await prisma.whatsAppSession.update({
        where: { restaurantId },
        data: {
          status: status as ConnectionStatus,
          phone: null,
          lastError: lastError || null,
          lastActiveAt: new Date(),
          isActive: false,
        },
      });
    } catch (error) {
      console.error(
        `[SessionManager] Failed to update DB status for restaurant ${restaurantId}:`,
        error
      );
    }
  }

  /**
   * Sanitize error messages to prevent credential/internal data leakage.
   */
  private sanitizeError(message: string): string {
    // Remove any potential path information
    let sanitized = message.replace(/\/[^\s]+\//g, "/***...");
    // Remove any potential credential patterns
    sanitized = sanitized.replace(
      /password[=:]\s*\S+/gi,
      "password=***"
    );
    sanitized = sanitized.replace(
      /secret[=:]\s*\S+/gi,
      "secret=***"
    );
    // Truncate very long messages
    if (sanitized.length > 200) {
      sanitized = sanitized.substring(0, 200) + "...";
    }
    return sanitized;
  }

  /**
   * Handle incoming WhatsApp message — store in database.
   *
   * `whatsappmessage.messageId` is UNIQUE. When Baileys restores a stored
   * session, WhatsApp re-delivers messages it already handed us; the old
   * `create()` threw `P2002` (`Unique constraint failed on
   * whatsappmessage_messageId_key`) on every replay and filled the PM2 log.
   * An upsert makes a replay a silent no-op: the first delivery already wrote
   * the row, so `update: {}` deliberately leaves it untouched (no duplicate
   * side effects, original `createdAt` preserved).
   */
  private async handleIncomingMessage(
    restaurantId: string,
    message: {
      id: string;
      from: string;
      to: string;
      content: string;
      type: string;
      timestamp: number;
    }
  ): Promise<void> {
    const messageId = message.id?.trim();
    const data = {
      restaurantId,
      direction: "INCOMING",
      from: message.from,
      to: message.to,
      content: message.content,
      type: message.type,
      status: "received",
      metadata: {
        timestamp: message.timestamp,
      },
    };

    try {
      // Without an id there is no unique key to match on — `messageId` is
      // nullable, so a plain insert is the only option (and never collides).
      if (!messageId) {
        await prisma.whatsAppMessage.create({ data });
        return;
      }

      await prisma.whatsAppMessage.upsert({
        where: { messageId },
        create: { ...data, messageId },
        update: {},
      });
    } catch (error) {
      // Two sockets restoring at once can still race between the upsert's
      // lookup and its insert. The row exists either way, so swallow it.
      if (isUniqueViolation(error)) return;

      console.error(
        `[SessionManager] Restaurant ${restaurantId}: Failed to store incoming message:`,
        error instanceof Error ? error.message : error
      );
    }
  }
}

// ============================================================
// Singleton export
// ============================================================

const globalForSessionManager = globalThis as unknown as {
  whatsappSessionManager: WhatsAppSessionManager | undefined;
};

// ONE registry per Node process — in every environment, not just dev.
// Server route modules and the instrumentation hook can be bundled as separate
// chunks, so a plain module-level singleton risks one `Map` per bundle (a QR
// created by /connect would then be invisible to /status, and boot restore
// could open a second socket). Pinning it on globalThis guarantees every
// caller shares the same per-tenant session registry.
const managerInstance =
  globalForSessionManager.whatsappSessionManager ??
  new WhatsAppSessionManager();
globalForSessionManager.whatsappSessionManager = managerInstance;

export const whatsappSessionManager = managerInstance;
