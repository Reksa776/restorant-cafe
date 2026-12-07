import {
  makeWASocket,
  // Baileys exports this as a plain async helper, not a React hook. The alias
  // keeps eslint-plugin-react-hooks from treating the `use` prefix as a hook.
  useMultiFileAuthState as loadMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  Browsers,
  DEFAULT_CONNECTION_CONFIG,
  WASocket,
} from "@whiskeysockets/baileys";
import { Boom } from "@hapi/boom";
import QRCode from "qrcode";
import pino from "pino";
import path from "path";
import fs from "fs";
import type {
  WhatsAppProvider,
  ConnectionStatus,
} from "./baileys.provider";

const logger = pino({ level: "silent" });

// ============================================================
// Connection tuning
// ============================================================

/** How long a pairing may wait for the QR to be scanned before we give up. */
const QR_PAIRING_TIMEOUT_MS = 3 * 60 * 1000;

/** Transient network drops: at most 3 automatic attempts, then stop cleanly. */
const MAX_RECONNECT_ATTEMPTS = 3;
const RECONNECT_BASE_DELAY_MS = 1_000;
const RECONNECT_MAX_DELAY_MS = 16_000;

/** How long we wait for the WA Web version lookup before using the bundled one. */
const VERSION_LOOKUP_TIMEOUT_MS = 8_000;

/**
 * Statuses that mean the stored credentials are unusable. Keeping the folder
 * would only make every later connect fail again, so it is deleted and the
 * tenant must pair with a fresh QR.
 */
const NON_RECOVERABLE_STATUS_CODES = new Set<number>([
  DisconnectReason.loggedOut, // 401
  DisconnectReason.forbidden, // 403
  405, // session rejected by WhatsApp (not part of the v7 enum)
  DisconnectReason.badSession, // 500
  DisconnectReason.connectionReplaced, // 440
  DisconnectReason.multideviceMismatch, // 411
]);

const FALLBACK_WA_VERSION = DEFAULT_CONNECTION_CONFIG.version;

interface BaileysProviderCallbacks {
  onStatusChange?: (status: ConnectionStatus) => void;
  onQrCode?: (qr: string) => void;
  onLoggedOut?: () => void;
  onMaxRetriesExceeded?: () => void;
  onMessage?: (message: {
    id: string;
    from: string;
    to: string;
    content: string;
    type: string;
    timestamp: number;
  }) => void;
}

/** Minimal shape of a Baileys `connection.update` payload. */
interface ConnectionUpdate {
  connection?: "connecting" | "open" | "close";
  lastDisconnect?: { error?: Error };
  qr?: string;
}

export class BaileysProviderImpl implements WhatsAppProvider {
  private sock: WASocket | null = null;
  private status: ConnectionStatus = "DISCONNECTED";
  /** PNG data URL — safe to render directly with `<img src={qrCode} />`. */
  private qrCode: string | null = null;
  private connectedPhone: string | null = null;
  private lastError: string | null = null;
  private lastActiveAt: Date = new Date();
  private restaurantId: string;
  private sessionDir: string;
  private callbacks: BaileysProviderCallbacks = {};
  private reconnectAttempts = 0;
  private connectingPromise: Promise<void> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pairingTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * Every socket gets a generation number. Event handlers of an old socket are
   * ignored, so a delayed `connection.update` from a socket we already closed
   * can never flip the status of the new one or trigger a duplicate reconnect.
   */
  private socketGeneration = 0;

  constructor(restaurantId: string) {
    this.restaurantId = restaurantId;
    // Canonical variable is WHATSAPP_SESSION_DIR (M8). WHATSAPP_SESSION_PATH
    // is honored as a backward-compatible alias for environments that were
    // configured before the naming was consolidated.
    this.sessionDir =
      process.env.WHATSAPP_SESSION_DIR ||
      process.env.WHATSAPP_SESSION_PATH ||
      "/app/whatsapp-session";
  }

  // ============================================================
  // Session path helpers
  // ============================================================

  private getSessionPath(): string {
    return path.join(this.sessionDir, `restaurant-${this.restaurantId}`);
  }

  /**
   * Check if this restaurant has existing Baileys credential files.
   */
  hasExistingSession(): boolean {
    const sessionPath = this.getSessionPath();
    try {
      const credsPath = path.join(sessionPath, "creds.json");
      return fs.existsSync(credsPath);
    } catch {
      return false;
    }
  }

  /**
   * Remove all session/credential files for this restaurant.
   * Called on logout, badSession, or connectionReplaced to ensure clean state.
   */
  cleanupSessionFiles(): void {
    const sessionPath = this.getSessionPath();
    try {
      if (fs.existsSync(sessionPath)) {
        fs.rmSync(sessionPath, { recursive: true, force: true });
        console.log(
          `[Baileys] Restaurant ${this.restaurantId}: Session files cleaned up`
        );
      }
    } catch (error) {
      console.error(
        `[Baileys] Restaurant ${this.restaurantId}: Failed to clean session files:`,
        error
      );
    }
  }

  // ============================================================
  // Status management
  // ============================================================

  private setStatus(status: ConnectionStatus) {
    this.status = status;
    this.callbacks.onStatusChange?.(status);
  }

  private touchLastActive() {
    this.lastActiveAt = new Date();
  }

  private clearReconnectTimer() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearPairingTimer() {
    if (this.pairingTimer) {
      clearTimeout(this.pairingTimer);
      this.pairingTimer = null;
    }
  }

  private clearTimers() {
    this.clearReconnectTimer();
    this.clearPairingTimer();
  }

  /**
   * Close the current socket and invalidate its event handlers.
   * Never touches the credential folder.
   */
  private closeSocket() {
    this.socketGeneration++;
    const sock = this.sock;
    this.sock = null;
    this.clearTimers();
    if (sock) {
      try {
        sock.end(undefined);
      } catch (error) {
        console.error(
          `[Baileys] Restaurant ${this.restaurantId}: Socket close failed:`,
          error instanceof Error ? error.message : error
        );
      }
    }
  }

  // ============================================================
  // Callback registration
  // ============================================================

  onStatusChange(callback: (status: ConnectionStatus) => void) {
    this.callbacks.onStatusChange = callback;
  }

  onQrCode(callback: (qr: string) => void) {
    this.callbacks.onQrCode = callback;
  }

  onLoggedOut(callback: () => void) {
    this.callbacks.onLoggedOut = callback;
  }

  onMaxRetriesExceeded(callback: () => void) {
    this.callbacks.onMaxRetriesExceeded = callback;
  }

  onMessage(
    callback: (message: {
      id: string;
      from: string;
      to: string;
      content: string;
      type: string;
      timestamp: number;
    }) => void
  ) {
    this.callbacks.onMessage = callback;
  }

  // ============================================================
  // Getters
  // ============================================================

  getConnectionStatus(): ConnectionStatus {
    return this.status;
  }

  getQrCode(): string | null {
    // Freshness is handled by the pairing window below: while a QR is on screen
    // Baileys keeps rotating it, and after QR_PAIRING_TIMEOUT_MS we stop.
    return this.qrCode;
  }

  getConnectedPhone(): string | null {
    return this.connectedPhone;
  }

  getLastError(): string | null {
    return this.lastError;
  }

  getLastActiveAt(): Date {
    return this.lastActiveAt;
  }

  isHealthy(): boolean {
    if (!this.sock) return false;
    if (this.status !== "CONNECTED") return false;
    // Consider unhealthy if no activity for 5 minutes
    const fiveMinutesAgo = Date.now() - 5 * 60 * 1000;
    return this.lastActiveAt.getTime() > fiveMinutesAgo;
  }

  // ============================================================
  // Connect
  // ============================================================

  /**
   * Create the tenant's socket.
   *
   * `resetSession` wipes this tenant's credential folder first — used by the
   * "Hubungkan WhatsApp" action so a corrupt legacy session can never swallow
   * the `qr` event. Callers are serialized by the session manager lock, and the
   * provider itself also refuses to open a second socket while one is being
   * created.
   */
  async connect(
    options: { resetSession?: boolean } = {}
  ): Promise<void> {
    if (this.connectingPromise) {
      await this.connectingPromise;
      // A reset asked for a brand new pairing — continue below and replace it.
      if (!options.resetSession) return;
    }

    if (this.sock && !options.resetSession) {
      console.log(
        `[Baileys] Restaurant ${this.restaurantId}: Socket already exists, skipping connect`
      );
      return;
    }

    const run = this.openSocket(options.resetSession === true);
    this.connectingPromise = run;
    try {
      await run;
    } finally {
      if (this.connectingPromise === run) {
        this.connectingPromise = null;
      }
    }
  }

  private async openSocket(resetSession: boolean): Promise<void> {
    this.clearTimers();
    this.reconnectAttempts = 0;
    this.lastError = null;
    this.connectedPhone = null;
    this.qrCode = null;
    this.setStatus("CONNECTING");

    if (resetSession) {
      // Close first (invalidates old handlers), then drop stale credentials so
      // Baileys is guaranteed to emit a brand new `qr` immediately.
      this.closeSocket();
      this.cleanupSessionFiles();
      console.log(
        `[Baileys] Restaurant ${this.restaurantId}: Starting a fresh pairing`
      );
    }

    try {
      const sessionPath = this.getSessionPath();

      // Ensure session directory exists
      if (!fs.existsSync(sessionPath)) {
        fs.mkdirSync(sessionPath, { recursive: true });
      }

      const { state, saveCreds } = await loadMultiFileAuthState(sessionPath);
      const version = await this.resolveWaVersion();

      const generation = ++this.socketGeneration;
      const isCurrent = () => generation === this.socketGeneration;

      const sock = makeWASocket({
        version,
        auth: {
          creds: state.creds,
          keys: makeCacheableSignalKeyStore(state.keys, logger),
        },
        // Stable production defaults: no history sync, no presence side effects
        // and long timeouts so a slow network does not abort the handshake.
        browser: Browsers.macOS("Chrome"),
        printQRInTerminal: false,
        logger,
        syncFullHistory: false,
        markOnlineOnConnect: false,
        connectTimeoutMs: 60_000,
        defaultQueryTimeoutMs: 60_000,
        keepAliveIntervalMs: 25_000,
        generateHighQualityLinkPreview: false,
      });

      this.sock = sock;

      // Handle credentials update — save to disk
      sock.ev.on("creds.update", () => {
        if (!isCurrent()) return;
        void saveCreds();
      });

      // Handle connection updates
      sock.ev.on("connection.update", (update) => {
        if (!isCurrent()) return;
        void this.handleConnectionUpdate(update as ConnectionUpdate, generation);
      });

      // Handle incoming messages — update last active
      sock.ev.on("messages.upsert", (msg) => {
        if (!isCurrent()) return;
        this.touchLastActive();

        if (msg.type !== "notify") return;

        for (const m of msg.messages) {
          // Skip status broadcasts and self-sent messages
          if (m.key.fromMe) continue;
          if (!m.message) continue;

          const from = m.key.remoteJid || "";
          const content = this.extractMessageContent(m.message);
          const type = this.getMessageType(m.message);

          if (content) {
            this.callbacks.onMessage?.({
              id: m.key.id || "",
              from,
              to: this.sock?.user?.id || "",
              content,
              type,
              timestamp: m.messageTimestamp
                ? typeof m.messageTimestamp === "number"
                  ? m.messageTimestamp
                  : Number(m.messageTimestamp)
                : Date.now() / 1000,
            });
          }
        }
      });

      // Update last active on message receipt acknowledgment
      sock.ev.on("messages.update", () => {
        if (!isCurrent()) return;
        this.touchLastActive();
      });

      console.log(
        `[Baileys] Restaurant ${this.restaurantId}: Socket created, waiting for connection...`
      );
    } catch (error) {
      console.error(
        `[Baileys] Restaurant ${this.restaurantId}: Connection error:`,
        error
      );
      this.lastError =
        "Gagal menyiapkan koneksi WhatsApp. Periksa koneksi internet server lalu coba lagi.";
      this.closeSocket();
      this.setStatus("ERROR");
      throw error;
    }
  }

  /**
   * Latest WA Web version, with an offline-safe fallback so socket creation
   * never fails (or hangs) just because WhatsApp's version endpoint is down.
   */
  private async resolveWaVersion(): Promise<
    typeof DEFAULT_CONNECTION_CONFIG.version
  > {
    try {
      const latest = await Promise.race([
        fetchLatestBaileysVersion().then((result) => result.version),
        new Promise<null>((resolve) =>
          setTimeout(() => resolve(null), VERSION_LOOKUP_TIMEOUT_MS)
        ),
      ]);
      if (latest) return latest;
    } catch (error) {
      console.warn(
        `[Baileys] Restaurant ${this.restaurantId}: Version lookup failed, using bundled version:`,
        error instanceof Error ? error.message : error
      );
    }
    return FALLBACK_WA_VERSION;
  }

  // ============================================================
  // connection.update handlers
  // ============================================================

  private async handleConnectionUpdate(
    update: ConnectionUpdate,
    generation: number
  ): Promise<void> {
    if (generation !== this.socketGeneration) return;

    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      await this.handleQr(qr, generation);
    }

    if (connection === "open") {
      this.handleOpen();
      return;
    }

    if (connection === "close") {
      this.handleClose(lastDisconnect);
    }
  }

  /**
   * QR received: convert to a PNG data URL on the server and stop any pending
   * reconnect timer — while the user is scanning, reconnect churn only makes
   * the code disappear.
   */
  private async handleQr(qr: string, generation: number): Promise<void> {
    this.clearReconnectTimer();

    let dataUrl: string;
    try {
      dataUrl = await QRCode.toDataURL(qr, { width: 320, margin: 2 });
    } catch (error) {
      console.error(
        `[Baileys] Restaurant ${this.restaurantId}: Failed to render QR image:`,
        error instanceof Error ? error.message : error
      );
      this.lastError =
        "QR code gagal dibuat. Klik Buat QR Baru untuk mencoba lagi.";
      return;
    }

    // A newer socket (or a closed one) may have taken over while rendering.
    if (generation !== this.socketGeneration) return;

    this.qrCode = dataUrl;
    this.lastError = null;
    this.touchLastActive();
    this.setStatus("QR_REQUIRED");
    this.callbacks.onQrCode?.(dataUrl);

    // One pairing window per socket, independent of how often Baileys rotates
    // the QR image. Without a scan we stop instead of holding a dead socket.
    if (!this.pairingTimer) {
      this.pairingTimer = setTimeout(() => {
        this.pairingTimer = null;
        if (generation !== this.socketGeneration) return;
        if (this.status !== "QR_REQUIRED") return;
        console.log(
          `[Baileys] Restaurant ${this.restaurantId}: QR expired without a scan`
        );
        this.lastError =
          "Waktu pemindaian QR code habis. Klik Hubungkan lagi untuk membuat QR baru.";
        this.connectedPhone = null;
        this.qrCode = null;
        this.closeSocket();
        this.setStatus("DISCONNECTED");
      }, QR_PAIRING_TIMEOUT_MS);
    }
  }

  /**
   * Connection open: reset retries, drop the QR, persist the phone number.
   */
  private handleOpen(): void {
    this.clearTimers();
    this.qrCode = null;
    this.lastError = null;
    this.reconnectAttempts = 0;
    this.touchLastActive();

    const me = this.sock?.user;
    if (me?.id) {
      // "628123456789:12@s.whatsapp.net" → "628123456789"
      this.connectedPhone = me.id.split(":")[0].split("@")[0];
    }

    this.setStatus("CONNECTED");
  }

  private handleClose(
    lastDisconnect: ConnectionUpdate["lastDisconnect"]
  ): void {
    const statusCode = (lastDisconnect?.error as Boom | undefined)?.output
      ?.statusCode;

    // Invalidate this socket, then decide what the *next* socket should be.
    this.socketGeneration++;
    this.sock = null;
    this.qrCode = null;
    this.clearTimers();

    // 515 — the normal event right after the phone finishes scanning. The
    // handshake is not complete yet; reconnect immediately and KEEP creds.json.
    if (statusCode === DisconnectReason.restartRequired) {
      this.reconnectAttempts = 0;
      this.lastError = null;
      this.setStatus("RECONNECTING");
      this.scheduleReconnect(0);
      return;
    }

    // Invalid/discarded credentials — never auto-reconnect without a new QR.
    if (statusCode !== undefined && NON_RECOVERABLE_STATUS_CODES.has(statusCode)) {
      console.log(
        `[Baileys] Restaurant ${this.restaurantId}: Connection closed (${statusCode}), credentials discarded`
      );
      this.connectedPhone = null;
      this.reconnectAttempts = 0;
      this.lastError =
        statusCode === DisconnectReason.loggedOut
          ? "WhatsApp toko ini sudah keluar dari perangkat tertaut. Hubungkan lagi dengan QR baru."
          : "Sesi WhatsApp toko ini tidak valid lagi. Hubungkan lagi dengan QR baru.";
      this.cleanupSessionFiles();
      this.setStatus("DISCONNECTED");
      if (statusCode === DisconnectReason.loggedOut) {
        this.callbacks.onLoggedOut?.();
      }
      return;
    }

    // Transient (network drop, timeout, server restart): capped backoff.
    if (this.reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
      this.reconnectAttempts++;
      const delay = Math.min(
        RECONNECT_BASE_DELAY_MS * Math.pow(2, this.reconnectAttempts - 1),
        RECONNECT_MAX_DELAY_MS
      );
      console.log(
        `[Baileys] Restaurant ${this.restaurantId}: Reconnecting in ${delay}ms (attempt ${this.reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS})`
      );
      this.setStatus("RECONNECTING");
      this.scheduleReconnect(delay);
      return;
    }

    // Give up cleanly — no infinite loop. A new connect starts a new budget.
    console.log(
      `[Baileys] Restaurant ${this.restaurantId}: Giving up after ${MAX_RECONNECT_ATTEMPTS} reconnect attempts`
    );
    this.connectedPhone = null;
    this.reconnectAttempts = 0;
    this.lastError =
      "Koneksi WhatsApp terputus dan gagal disambungkan ulang. Periksa internet server, lalu klik Hubungkan.";
    this.setStatus("DISCONNECTED");
    this.callbacks.onMaxRetriesExceeded?.();
  }

  private scheduleReconnect(delayMs: number): void {
    this.clearReconnectTimer();
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect().catch((error) => {
        console.error(
          `[Baileys] Restaurant ${this.restaurantId}: Reconnect failed:`,
          error instanceof Error ? error.message : error
        );
      });
    }, delayMs);
  }

  // ============================================================
  // Disconnect
  // ============================================================

  async disconnect(): Promise<void> {
    this.reconnectAttempts = 0;
    this.lastError = null;
    this.closeSocket();
    this.qrCode = null;
    this.connectedPhone = null;
    this.setStatus("DISCONNECTED");
  }

  // ============================================================
  // Refresh QR — close and reconnect to get new QR
  // ============================================================

  async refreshQr(): Promise<void> {
    console.log(
      `[Baileys] Restaurant ${this.restaurantId}: Refreshing QR code`
    );

    this.reconnectAttempts = 0;
    this.closeSocket();
    this.qrCode = null;
    this.lastError = null;

    // Reconnect to generate new QR
    await this.connect();
  }

  // ============================================================
  // Force Reconnect — close and reconnect from scratch
  // ============================================================

  async forceReconnect(): Promise<void> {
    console.log(
      `[Baileys] Restaurant ${this.restaurantId}: Force reconnecting`
    );

    this.reconnectAttempts = 0;
    this.closeSocket();
    this.qrCode = null;
    this.lastError = null;
    this.connectedPhone = null;

    // Reconnect
    await this.connect();
  }

  // ============================================================
  // Send message
  // ============================================================

  async sendMessage(to: string, message: string): Promise<void> {
    if (!this.sock || this.status !== "CONNECTED") {
      throw new Error(
        `WhatsApp not connected for restaurant ${this.restaurantId}`
      );
    }

    // Format phone number to JID
    const jid = to.includes("@")
      ? to
      : `${to.replace(/[^0-9]/g, "")}@s.whatsapp.net`;

    await this.sock.sendMessage(jid, { text: message });
    this.touchLastActive();
  }

  // ============================================================
  // Message parsing helpers
  // ============================================================

  private extractMessageContent(
    message: ReturnType<typeof Object> & Record<string, unknown>
  ): string {
    const msg = message as Record<string, unknown>;
    if (msg.conversation) return msg.conversation as string;
    if (msg.extendedTextMessage) {
      const ext = msg.extendedTextMessage as Record<string, unknown>;
      return (ext.text as string) || "";
    }
    if (msg.imageMessage) {
      const img = msg.imageMessage as Record<string, unknown>;
      return (img.caption as string) || "[Image]";
    }
    if (msg.videoMessage) {
      const vid = msg.videoMessage as Record<string, unknown>;
      return (vid.caption as string) || "[Video]";
    }
    if (msg.documentMessage) return "[Document]";
    if (msg.audioMessage) return "[Audio]";
    if (msg.stickerMessage) return "[Sticker]";
    return "";
  }

  private getMessageType(
    message: ReturnType<typeof Object> & Record<string, unknown>
  ): string {
    const msg = message as Record<string, unknown>;
    if (msg.conversation || msg.extendedTextMessage) return "text";
    if (msg.imageMessage) return "image";
    if (msg.videoMessage) return "video";
    if (msg.documentMessage) return "document";
    if (msg.audioMessage) return "audio";
    if (msg.stickerMessage) return "sticker";
    return "unknown";
  }
}
