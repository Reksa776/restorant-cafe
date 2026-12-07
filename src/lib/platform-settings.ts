import { prisma } from "@/lib/prisma";
import { platformLogoUrl } from "@/lib/platform-logo";
import {
  DEFAULT_PUBLIC_PLATFORM_SETTINGS,
  DEFAULT_TRIAL_DAYS,
  buildSupportEmailUrl,
  buildWhatsappUrl,
  normalizeWhatsappNumber,
  type PublicPlatformSettings,
} from "@/lib/platform-settings.shared";

// ============================================================
// PLATFORM SETTINGS — server-side public reader.
//
// `/super-admin/settings` writes ONE `platformsetting` row (id = "platform").
// Landing page, `/login` and the owner admin shell read it through this helper
// so a change made by the Super Admin shows up without a redeploy.
//
// This is a PUBLIC projection: no bank account, no payment instructions, no
// secrets — only what a visitor may see. Reading never writes: an empty table
// simply falls back to the defaults below.
//
// Caching: a 15-second in-process cache keeps the landing page and admin shell
// from querying on every render, while still feeling instant after a settings
// save (the settings route also calls `invalidatePublicPlatformSettings`).
// ============================================================

export {
  DEFAULT_PUBLIC_PLATFORM_SETTINGS,
  buildSupportEmailUrl,
  buildWhatsappUrl,
  normalizeWhatsappNumber,
};
export type { PublicPlatformSettings };

const CACHE_TTL_MS = 15_000;
const FAILURE_CACHE_TTL_MS = 5_000;

let cache: { value: PublicPlatformSettings; expiresAt: number } | null = null;
let inFlight: Promise<PublicPlatformSettings> | null = null;

/** Drop the cached projection (called after /super-admin/settings saves). */
export function invalidatePublicPlatformSettings(): void {
  cache = null;
}

function cleanText(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim();
  return trimmed ? trimmed : null;
}

type PlatformRow = {
  appName: string | null;
  logoUrl: string | null;
  logoUpdatedAt: Date | null;
  tagline: string | null;
  supportWhatsapp: string | null;
  supportEmail: string | null;
  registrationOpen: boolean | null;
  defaultTrialDays: number | null;
  maintenanceMode: boolean | null;
};

/** Maps a DB row (or a partial/failed read) onto the public shape. */
function toPublicSettings(row: PlatformRow | null): PublicPlatformSettings {
  const appName = cleanText(row?.appName);
  const tagline = cleanText(row?.tagline);
  const trialDays = row?.defaultTrialDays;

  const logoVersion = row?.logoUpdatedAt ? row.logoUpdatedAt.getTime() : null;

  return {
    appName: appName ?? DEFAULT_PUBLIC_PLATFORM_SETTINGS.appName,
    logoUrl: platformLogoUrl(row?.logoUrl, logoVersion),
    logoVersion,
    // A saved row with an empty tagline means "hide the slogan" (Super Admin
    // cleared it); only a missing row — fresh install / failed read — falls
    // back to the default sentence.
    tagline: row ? (tagline ?? "") : DEFAULT_PUBLIC_PLATFORM_SETTINGS.tagline,
    supportWhatsapp: cleanText(row?.supportWhatsapp),
    supportEmail: cleanText(row?.supportEmail),
    registrationOpen:
      row?.registrationOpen ??
      DEFAULT_PUBLIC_PLATFORM_SETTINGS.registrationOpen,
    defaultTrialDays:
      typeof trialDays === "number" && Number.isFinite(trialDays)
        ? Math.min(Math.max(Math.trunc(trialDays), 0), 365)
        : DEFAULT_TRIAL_DAYS,
    maintenanceMode:
      row?.maintenanceMode ?? DEFAULT_PUBLIC_PLATFORM_SETTINGS.maintenanceMode,
  };
}

/**
 * Public app identity + help contacts used by the landing page, `/login` and
 * the owner admin shell. Never throws: a missing table, an empty row or an
 * unreachable database all resolve to safe defaults.
 */
export async function getPublicPlatformSettings(): Promise<PublicPlatformSettings> {
  const now = Date.now();
  if (cache && cache.expiresAt > now) return cache.value;
  if (inFlight) return inFlight;

  inFlight = (async () => {
    try {
      const row = await prisma.platformSetting.findUnique({
        where: { id: "platform" },
        select: {
          appName: true,
          logoUrl: true,
          logoUpdatedAt: true,
          tagline: true,
          supportWhatsapp: true,
          supportEmail: true,
          registrationOpen: true,
          defaultTrialDays: true,
          maintenanceMode: true,
        },
      });
      const value = toPublicSettings(row);
      cache = { value, expiresAt: Date.now() + CACHE_TTL_MS };
      return value;
    } catch (error) {
      // Fresh install / DB unavailable: render the default brand instead of
      // failing the whole page. Cache briefly so a dead DB is not hammered.
      console.error("getPublicPlatformSettings fallback:", error);
      const value = cache?.value ?? DEFAULT_PUBLIC_PLATFORM_SETTINGS;
      cache = { value, expiresAt: Date.now() + FAILURE_CACHE_TTL_MS };
      return value;
    } finally {
      inFlight = null;
    }
  })();

  return inFlight;
}
