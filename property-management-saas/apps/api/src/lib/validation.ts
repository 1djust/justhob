/**
 * Shared strict input validation helpers for monetary values, dates,
 * phone/email formats, and safe asset URIs.
 */

const SAFE_IMAGE_DATA_URI_RE =
  /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;
const SAFE_IMAGE_OR_PDF_DATA_URI_RE =
  /^data:(?:image\/(?:png|jpeg|jpg|webp|gif)|application\/pdf);base64,[A-Za-z0-9+/=\s]+$/i;
const HTTP_URL_RE = /^https?:\/\//i;

export const MAX_MONETARY_AMOUNT = 1_000_000_000_000; // 1 trillion cap
export const PHONE_RE = /^\+?[0-9\s\-()]{7,20}$/;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const BANK_CODE_RE = /^[a-zA-Z0-9]{2,12}$/;
export const NUBAN_RE = /^\d{10}$/;

/**
 * Parses a strictly positive finite monetary value with at most 2 decimal places.
 * Rejects NaN, Infinity, -Infinity, <= 0, < 0.01, > max, and sub-cent precision.
 */
export function parsePositiveMoney(
  raw: string | number | null | undefined,
  max: number = MAX_MONETARY_AMOUNT,
): { ok: true; value: number } | { ok: false; error: string } {
  if (raw === null || raw === undefined) {
    return { ok: false, error: "Amount is required" };
  }
  const str = String(raw).trim();
  if (!str) {
    return { ok: false, error: "Amount is required" };
  }
  const num = Number(str);
  if (!Number.isFinite(num)) {
    return { ok: false, error: "Amount must be a finite number" };
  }
  if (num < 0.01) {
    return { ok: false, error: "Amount must be at least 0.01" };
  }
  if (num > max) {
    return {
      ok: false,
      error: `Amount must not exceed ${max.toLocaleString("en-US")}`,
    };
  }
  // Enforce max 2 decimal places (avoid rejecting clean floats like 19.99)
  if (Math.abs(Math.round(num * 100) - num * 100) > 1e-6) {
    return {
      ok: false,
      error: "Amount may have at most 2 decimal places",
    };
  }
  return { ok: true, value: Math.round(num * 100) / 100 };
}

/**
 * Parses a date string into a valid Date instance, returning null if invalid.
 */
export function parseValidDate(raw: string | null | undefined): Date | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

/**
 * Allows only http(s) URLs or base64 data URIs for raster images or PDFs.
 * Explicitly blocks data:image/svg+xml, data:text/html, javascript:, etc.
 */
export function isSafeImageOrPdfUri(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (HTTP_URL_RE.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
      return false;
    }
  }
  return SAFE_IMAGE_OR_PDF_DATA_URI_RE.test(trimmed);
}

/**
 * Allows only http(s) URLs or base64 data URIs for raster images (png/jpeg/jpg/webp/gif).
 */
export function isSafeImageUri(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (HTTP_URL_RE.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
      return false;
    }
  }
  return SAFE_IMAGE_DATA_URI_RE.test(trimmed);
}

export function isValidEmail(raw: string | null | undefined): boolean {
  if (!raw || typeof raw !== "string") return false;
  return EMAIL_RE.test(raw.trim());
}

export function isValidPhone(raw: string | null | undefined): boolean {
  if (!raw || typeof raw !== "string") return false;
  return PHONE_RE.test(raw.trim());
}
