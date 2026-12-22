"use client";

import * as React from "react";
import { apiFetch, API_BASE_URL } from "@/lib/api";
import { sanitizeUrl } from "@/lib/sanitize-url";

const CACHE_TTL_MS = 4 * 60 * 1000; // 4 min (< 5 min signed URL expiry)
const signedUrlCache = new Map<string, { url: string; expiresAt: number }>();

function isSupabaseUploadsUrl(rawUrl: string): boolean {
  return /\/storage\/v1\/object\/(public|sign|authenticated)\/uploads\//i.test(
    rawUrl,
  );
}

/**
 * Resolves a stored PropertyStack Supabase Storage URL to a short-lived signed
 * download URL via the authenticated `/api/uploads/signed-url` endpoint.
 * Falls back to the sanitized raw URL if the route is temporarily unavailable
 * while legacy public bucket URLs remain readable.
 */
export async function resolveSignedAssetUrl(rawUrl: string): Promise<string> {
  const safeRaw = sanitizeUrl(rawUrl);
  if (
    !safeRaw ||
    safeRaw.startsWith("data:") ||
    safeRaw.startsWith("blob:") ||
    !isSupabaseUploadsUrl(safeRaw)
  ) {
    return safeRaw;
  }

  const now = Date.now();
  const cached = signedUrlCache.get(safeRaw);
  if (cached && cached.expiresAt > now) {
    return cached.url;
  }

  try {
    const res = (await apiFetch(
      `${API_BASE_URL}/api/uploads/signed-url?url=${encodeURIComponent(safeRaw)}`,
      { silent: true },
    )) as { signedUrl?: string; expiresIn?: number };
    if (res?.signedUrl) {
      const ttlMs = res.expiresIn
        ? Math.max(30_000, (res.expiresIn - 60) * 1000)
        : CACHE_TTL_MS;
      signedUrlCache.set(safeRaw, {
        url: res.signedUrl,
        expiresAt: now + ttlMs,
      });
      return res.signedUrl;
    }
  } catch {
    // Graceful fallback during rollout while legacy public bucket URLs remain readable
  }

  return safeRaw;
}

/**
 * Resolves a stored PropertyStack Supabase asset URL to a short-lived signed URL
 * routed through the same-origin `/api/documents/proxy` endpoint for safe inline
 * PDF/image rendering.
 */
export async function resolveSignedAssetProxyUrl(
  rawUrl: string,
): Promise<string> {
  const safeRaw = sanitizeUrl(rawUrl);
  if (!safeRaw || safeRaw.startsWith("data:") || safeRaw.startsWith("blob:")) {
    return safeRaw;
  }

  const resolved = await resolveSignedAssetUrl(safeRaw);
  return `/api/documents/proxy?url=${encodeURIComponent(resolved)}`;
}

/**
 * React hook that lazily resolves a Supabase Storage asset URL to a short-lived
 * signed URL (optionally wrapped in `/api/documents/proxy`).
 */
export function useSignedAssetUrl(
  rawUrl: string | null | undefined,
  options?: { proxy?: boolean },
): string {
  const proxy = Boolean(options?.proxy);
  const safeRaw = rawUrl ? sanitizeUrl(rawUrl) : "";
  const shouldResolve = Boolean(
    safeRaw &&
      !safeRaw.startsWith("data:") &&
      !safeRaw.startsWith("blob:") &&
      isSupabaseUploadsUrl(safeRaw),
  );

  const fallback =
    safeRaw && proxy && !safeRaw.startsWith("data:") && !safeRaw.startsWith("blob:")
      ? `/api/documents/proxy?url=${encodeURIComponent(safeRaw)}`
      : safeRaw;

  const [resolvedMap, setResolvedMap] = React.useState<{
    source: string;
    url: string;
  } | null>(null);

  React.useEffect(() => {
    if (!shouldResolve) return;
    let cancelled = false;
    const loader = proxy ? resolveSignedAssetProxyUrl : resolveSignedAssetUrl;
    loader(safeRaw)
      .then((nextUrl) => {
        if (!cancelled) {
          setResolvedMap({ source: `${proxy ? "p:" : "d:"}${safeRaw}`, url: nextUrl });
        }
      })
      .catch(() => {
        // Keep safe fallback on transport failure
      });
    return () => {
      cancelled = true;
    };
  }, [safeRaw, shouldResolve, proxy]);

  const cacheKey = `${proxy ? "p:" : "d:"}${safeRaw}`;
  if (shouldResolve && resolvedMap?.source === cacheKey) {
    return resolvedMap.url;
  }
  return fallback;
}

/**
 * Click handler helper to open a stored Supabase asset in a new tab using a
 * freshly resolved short-lived signed URL (avoids spamming requests on list mount).
 */
export async function openSignedAsset(rawUrl: string): Promise<void> {
  const target = await resolveSignedAssetUrl(rawUrl);
  if (target && typeof window !== "undefined") {
    window.open(target, "_blank", "noopener,noreferrer");
  }
}
