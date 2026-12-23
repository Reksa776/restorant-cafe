// ============================================================
// Next.js instrumentation hook.
//
// Restores every tenant's persisted WhatsApp session at process boot, so a
// PM2/server restart reconnects the restaurants that were CONNECTED before —
// without waiting for someone to open the WhatsApp settings page.
//
// The heavy work lives in `instrumentation-node.ts` and is imported ONLY in
// the Node.js runtime. The Edge compilation (middleware) sees an empty
// `register()` and must never resolve Prisma/MariaDB/Baileys/Node built-ins.
// ============================================================

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { registerNode } = await import("./instrumentation-node");
  await registerNode();
}
