import { NextResponse } from "next/server";
import { getPublicPlatformSettings } from "@/lib/platform-settings";

// Public and cookie-free: `appName`, `tagline`, help contacts, registration
// switch and trial length. Client components (/login, admin shell) read the
// same projection server components use, so both always agree.
export const dynamic = "force-dynamic";

export async function GET() {
  const settings = await getPublicPlatformSettings();

  return NextResponse.json(
    { success: true, data: settings },
    {
      headers: {
        // Short edge cache: a Super Admin change becomes visible quickly
        // without every page view hitting MySQL.
        "Cache-Control": "public, max-age=0, s-maxage=30, stale-while-revalidate=120",
      },
    }
  );
}
