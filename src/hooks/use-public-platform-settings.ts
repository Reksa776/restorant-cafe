"use client";

import { useEffect, useState } from "react";
import {
  DEFAULT_PUBLIC_PLATFORM_SETTINGS,
  type PublicPlatformSettings,
} from "@/lib/platform-settings.shared";

// ============================================================
// usePublicPlatformSettings — client mirror of the public projection.
//
// `/login` and the admin shell are client components (the host/role is only
// known in the browser), so they read the same data through the public
// endpoint. One module-level cache + one in-flight promise keep multiple
// consumers (sidebar + dashboard) from firing duplicate requests.
//
// `applyPublicPlatformSettings()` is the write side: /super-admin/settings
// calls it with the freshly saved payload, which seeds the cache and pushes
// the new `appName`/`tagline` to every mounted consumer immediately — no
// reload, no extra round-trip.

// ============================================================

const CLIENT_CACHE_TTL_MS = 60_000;

let clientCache: { value: PublicPlatformSettings; expiresAt: number } | null =
  null;
let clientRequest: Promise<PublicPlatformSettings> | null = null;
const listeners = new Set<(value: PublicPlatformSettings) => void>();

function isPublicSettings(value: unknown): value is PublicPlatformSettings {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<PublicPlatformSettings>;
  return typeof candidate.appName === "string";
}

function loadPlatformSettings(): Promise<PublicPlatformSettings> {
  const now = Date.now();
  if (clientCache && clientCache.expiresAt > now) {
    return Promise.resolve(clientCache.value);
  }
  if (clientRequest) return clientRequest;

  clientRequest = fetch("/api/public/platform", { cache: "no-store" })
    .then(async (response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = (await response.json().catch(() => null)) as {
        data?: unknown;
      } | null;
      const data = payload?.data;
      if (!isPublicSettings(data)) throw new Error("Respons pengaturan tidak valid");
      clientCache = {
        value: data,
        expiresAt: Date.now() + CLIENT_CACHE_TTL_MS,
      };
      return data;
    })
    .catch(() => {
      // Never blank the brand: keep the last good value or the static default.
      return clientCache?.value ?? DEFAULT_PUBLIC_PLATFORM_SETTINGS;
    })
    .finally(() => {
      clientRequest = null;
    });

  return clientRequest;
}

/**
 * Seed the client mirror with a value that was just saved on the server and
 * notify every mounted consumer. Safe to call from any client component.
 */
export function applyPublicPlatformSettings(
  value: PublicPlatformSettings
): void {
  clientCache = {
    value,
    expiresAt: Date.now() + CLIENT_CACHE_TTL_MS,
  };
  clientRequest = null;
  listeners.forEach((listener) => listener(value));
}

/** Drop the client cache and reload from `/api/public/platform`. */
export function refreshPublicPlatformSettings(): void {
  clientCache = null;
  clientRequest = null;
  loadPlatformSettings().then((value) => {
    listeners.forEach((listener) => listener(value));
  });
}

export function usePublicPlatformSettings(
  initial?: PublicPlatformSettings
): PublicPlatformSettings {
  const [settings, setSettings] = useState<PublicPlatformSettings>(
    () => clientCache?.value ?? initial ?? DEFAULT_PUBLIC_PLATFORM_SETTINGS
  );

  useEffect(() => {
    let alive = true;
    const listener = (value: PublicPlatformSettings) => setSettings(value);
    listeners.add(listener);
    loadPlatformSettings().then((value) => {
      if (alive) setSettings(value);
    });
    return () => {
      alive = false;
      listeners.delete(listener);
    };
  }, []);

  return settings;
}
