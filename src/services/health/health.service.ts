export interface HealthCheck {
  ok: boolean;
  latencyMs: number;
}

/**
 * Lightweight database connectivity probe (`SELECT 1`) with a hard timeout.
 * Never returns or logs the connection string / credentials.
 */
export async function checkDatabaseHealth(
  timeoutMs = 3000,
  /** Injectable probe for unit tests; defaults to a real Prisma query. */
  probe?: () => Promise<unknown>
): Promise<HealthCheck> {
  const started = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    const runProbe =
      probe ??
      (async () => {
        const { prisma } = await import("@/lib/prisma");
        return prisma.$queryRaw`SELECT 1`;
      });
    await Promise.race([
      runProbe(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("database health check timed out")),
          timeoutMs
        );
      }),
    ]);
    return { ok: true, latencyMs: Date.now() - started };
  } catch (error) {
    // Log only the message — Prisma errors can contain a connection URL.
    console.error(
      "[Health] database check failed:",
      error instanceof Error ? error.message : "unknown error"
    );
    return { ok: false, latencyMs: Date.now() - started };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
