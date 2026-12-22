/**
 * Security helpers for validating user-supplied asset URLs and preventing SSRF.
 */

export const MAX_REMOTE_ASSET_BYTES = 10 * 1024 * 1024; // 10 MB

/**
 * Validates that a URL is a safe HTTP(S) or PDF/image data URI for storage/display.
 */
export function isSafeAssetUri(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  return /^(https?:\/\/|data:(application\/pdf|image\/(png|jpeg|jpg|webp|gif));base64,)/i.test(
    trimmed,
  );
}

/**
 * Strictly validates that a remote URL points ONLY to this project's configured
 * Supabase Storage origin (/storage/v1/object/...) before any server-side fetch().
 * Prevents SSRF to private networks, cloud metadata endpoints, or arbitrary hosts.
 */
export function isAllowedSupabaseAssetUrl(rawUrl: string): boolean {
  const supabaseUrl = process.env.SUPABASE_URL;
  if (!supabaseUrl) return false;

  const trimmed = rawUrl.trim();
  // Reject dot-segment traversal BEFORE URL parsing normalizes ".." away
  if (/(?:^|[\\/])\.\.(?:[\\/]|$)|%2e/i.test(trimmed) || trimmed.includes("\\")) {
    return false;
  }

  try {
    const allowedOrigin = new URL(supabaseUrl);
    const parsed = new URL(trimmed);

    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.hostname.toLowerCase() !== allowedOrigin.hostname.toLowerCase()) {
      return false;
    }

    const decodedPath = decodeURIComponent(parsed.pathname);
    const isAllowedBucketPath =
      decodedPath.startsWith("/storage/v1/object/public/uploads/") ||
      decodedPath.startsWith("/storage/v1/object/sign/uploads/") ||
      decodedPath.startsWith("/storage/v1/object/authenticated/uploads/");

    if (
      !isAllowedBucketPath ||
      decodedPath.includes("..") ||
      decodedPath.includes("\\")
    ) {
      return false;
    }

    return true;
  } catch {
    return false;
  }
}

/**
 * Extracts the sanitized relative object path inside the `uploads` Supabase Storage
 * bucket from a validated project asset URL (public, signed, or authenticated).
 * Returns null if the URL fails origin, protocol, bucket, or traversal checks.
 */
export function extractUploadsObjectPath(rawUrl: string): string | null {
  if (!isAllowedSupabaseAssetUrl(rawUrl)) {
    return null;
  }

  try {
    const parsed = new URL(rawUrl.trim());
    const decodedPath = decodeURIComponent(parsed.pathname);
    const prefixes = [
      "/storage/v1/object/public/uploads/",
      "/storage/v1/object/sign/uploads/",
      "/storage/v1/object/authenticated/uploads/",
    ];
    const matchedPrefix = prefixes.find((prefix) =>
      decodedPath.startsWith(prefix),
    );
    if (!matchedPrefix) return null;

    const objectPath = decodedPath.slice(matchedPrefix.length).replace(/^\/+/, "");
    if (!objectPath || objectPath.includes("..") || objectPath.includes("\\")) {
      return null;
    }
    return objectPath;
  } catch {
    return null;
  }
}

/**
 * Safely fetches a remote asset only if it passes the Supabase Storage allowlist,
 * refusing redirects and enforcing a maximum byte size.
 */
export async function fetchAllowedSupabaseAsset(
  rawUrl: string,
  maxBytes: number = MAX_REMOTE_ASSET_BYTES,
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  if (!isAllowedSupabaseAssetUrl(rawUrl)) {
    return null;
  }

  const res = await fetch(rawUrl.trim(), {
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) return null;

  const contentLengthHeader = res.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredSize = Number(contentLengthHeader);
    if (!Number.isFinite(declaredSize) || declaredSize > maxBytes) {
      return null;
    }
  }

  const buf = await res.arrayBuffer();
  if (buf.byteLength > maxBytes) {
    return null;
  }

  return {
    contentType: (res.headers.get("content-type") || "").toLowerCase(),
    bytes: new Uint8Array(buf),
  };
}
