// ============================================================
// Node.js-only part of the Next.js instrumentation hook.
//
// Kept in a separate module so the Edge compilation of
// `src/instrumentation.ts` never pulls Prisma / MariaDB / Baileys / Node
// built-ins into the Edge bundle (or fails to resolve them). The Edge
// `register()` stays empty; this file runs only in the Node server runtime.
// ============================================================

export async function registerNode(): Promise<void> {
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
