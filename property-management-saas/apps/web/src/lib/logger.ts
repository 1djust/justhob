import { API_BASE_URL } from "@/lib/api";
import { supabase } from "@/lib/supabase";

const SENSITIVE_QUERY_KEY =
  /(?:password|secret|token|key|authorization|credential|code|otp)/i;

function sanitizeClientStack(error: unknown): string | undefined {
  if (!(error instanceof Error) || typeof error.stack !== "string") {
    return undefined;
  }
  // Normalize bundler relative dot-segments (e.g. webpack-internal:///../../)
  // so legitimate client error reports never trip API path-traversal WAF rules.
  return error.stack.replace(/\.\.[\\/]/g, "[up]/").slice(0, 4500);
}

function getSanitizedBrowserUrl(): string | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const url = new URL(window.location.href);
    const safeParams = new URLSearchParams();
    for (const [k, v] of url.searchParams.entries()) {
      safeParams.append(k, SENSITIVE_QUERY_KEY.test(k) ? "[REDACTED]" : v);
    }
    const qs = safeParams.toString();
    return `${url.origin}${url.pathname}${qs ? `?${qs}` : ""}`;
  } catch {
    return `${window.location.origin}${window.location.pathname}`;
  }
}

async function buildLogHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  try {
    const { data } = await supabase.auth.getSession();
    const accessToken = data?.session?.access_token;
    if (accessToken) {
      headers.Authorization = `Bearer ${accessToken}`;
    }
  } catch {
    // Proceed unauthenticated if session storage is unavailable
  }
  return headers;
}

/**
 * Client-side Logger Utility.
 *
 * Reports errors and warnings to the backend API ingestion route with
 * sanitized URL + authenticated user token (when signed in) without
 * leaking stack traces or internal failures into production visitor consoles.
 */
export const logger = {
  async error(
    message: string,
    error?: unknown,
    context?: Record<string, unknown>,
  ): Promise<void> {
    if (process.env.NODE_ENV === "development") {
      console.error(message, error, context);
    }

    try {
      const headers = await buildLogHeaders();
      await fetch(`${API_BASE_URL}/api/public/logs`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          level: "error",
          message: message.slice(0, 1800),
          stack: sanitizeClientStack(error),
          source: "web",
          context: {
            ...context,
            url: getSanitizedBrowserUrl(),
          },
        }),
      });
    } catch (reportError: unknown) {
      if (process.env.NODE_ENV === "development") {
        console.error("Failed to report error to API:", reportError);
      }
    }
  },

  async warn(
    message: string,
    context?: Record<string, unknown>,
  ): Promise<void> {
    if (process.env.NODE_ENV === "development") {
      console.warn(message, context);
    }

    try {
      const headers = await buildLogHeaders();
      await fetch(`${API_BASE_URL}/api/public/logs`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          level: "warn",
          message: message.slice(0, 1800),
          source: "web",
          context: {
            ...context,
            url: getSanitizedBrowserUrl(),
          },
        }),
      });
    } catch (reportError: unknown) {
      if (process.env.NODE_ENV === "development") {
        console.error("Failed to report warning to API:", reportError);
      }
    }
  },
};
