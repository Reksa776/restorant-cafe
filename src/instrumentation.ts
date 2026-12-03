// ============================================================
// Next.js instrumentation hook (server runtime only).
//
// Restores every tenant's persisted WhatsApp session at process boot, so a
// PM2/server restart reconnects the restaurants that were CONNECTED before —
// without waiting for an owner to open the WhatsApp settings page.
//
// The manager itself is idempotent (`ensureSessionsRestored` runs once per
// process and skips tenants that already have a provider in memory), so the
// lazy restore on the first status poll remains a safe fallback.
// ============================================================

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  try {
    const { whatsappSessionManager } = await import(
      "@/services/whatsapp/session-manager"
    );
    // Fire-and-forget: boot must never be blocked by WhatsApp/network/DB
    // availability. Failures are already logged inside the manager.
    void whatsappSessionManager.ensureSessionsRestored().catch((error) => {
      console.error(
        "[Instrumentation] WhatsApp session restore failed:",
        error instanceof Error ? error.message : error
      );
    });
  } catch (error) {
    console.error(
      "[Instrumentation] WhatsApp session manager unavailable:",
      error instanceof Error ? error.message : error
    );
  }
}
