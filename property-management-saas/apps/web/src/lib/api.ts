import { supabase } from "./supabase";
import { toast } from "sonner";

const isProduction =
  typeof window !== "undefined" &&
  process.env.NODE_ENV !== "development" &&
  (window.location.hostname === "propertystack.vercel.app" ||
    (!window.location.hostname.includes("localhost") &&
      window.location.hostname !== "127.0.0.1" &&
      !window.location.hostname.startsWith("192.168.") &&
      !window.location.hostname.startsWith("10.") &&
      !window.location.hostname.endsWith(".local") &&
      window.location.hostname !== "BitachonAttorneys" &&
      window.location.hostname.includes(".")));

const envApiUrl = process.env.NEXT_PUBLIC_API_URL;
export const API_BASE_URL =
  envApiUrl && !envApiUrl.includes("justhob.onrender.com")
    ? envApiUrl
    : (isProduction
      ? "https://propertystack.onrender.com"
      : typeof window !== "undefined"
        ? `http://${window.location.hostname}:3002`
        : "http://localhost:3002");

export interface ApiOptions extends RequestInit {
  silent?: boolean;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  details?: unknown;

  constructor(
    message: string,
    status: number,
    code?: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function getCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

function isTrustedApiOrigin(url: string): boolean {
  if (!url.startsWith("http://") && !url.startsWith("https://")) {
    return true;
  }
  try {
    const parsedTarget = new URL(url);
    const allowedOrigins = new Set<string>([new URL(API_BASE_URL).origin]);
    const configuredSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (configuredSupabaseUrl) {
      try {
        allowedOrigins.add(new URL(configuredSupabaseUrl).origin);
      } catch {
        // Ignore malformed env value
      }
    }
    return allowedOrigins.has(parsedTarget.origin);
  } catch {
    return false;
  }
}

export async function apiFetch(url: string, options: ApiOptions = {}) {
  const targetUrl = url.startsWith("http") ? url : `${API_BASE_URL}${url}`;
  const isTrustedTarget = isTrustedApiOrigin(url);

  const { data } = await supabase.auth.getSession();
  const session = data?.session;

  const headers = new Headers(options.headers || {});
  // Security: Only attach bearer credentials to trusted API backend targets
  if (session?.access_token && isTrustedTarget) {
    headers.set("Authorization", `Bearer ${session.access_token}`);
  }

  const method = options.method?.toUpperCase() || "GET";

  // Security: CSRF protection on state-changing requests
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method) && isTrustedTarget) {
    headers.set("X-Requested-With", "XMLHttpRequest");
    let csrfToken = getCookie("csrf_token");
    if (!csrfToken && typeof window !== "undefined") {
      try {
        const csrfRes = await fetch(`${API_BASE_URL}/api/csrf-token`, {
          credentials: "include",
        });
        if (csrfRes.ok) {
          const csrfData = (await csrfRes.json()) as { csrfToken?: string };
          csrfToken = csrfData.csrfToken || getCookie("csrf_token");
        }
      } catch {
        // Fall back gracefully if offline or mock
      }
    }
    if (csrfToken) {
      headers.set("X-CSRF-Token", csrfToken);
    }
  }

  // Ensure Content-Type is set if body is present or if it's a mutation, and not form data
  if (
    ["POST", "PUT", "PATCH"].includes(method) &&
    !(options.body instanceof FormData) &&
    !headers.has("Content-Type")
  ) {
    headers.set("Content-Type", "application/json");
  }

  let finalBody = options.body;
  // If no body is provided for a POST request that expects JSON, send an empty object
  if (
    ["POST", "PUT", "PATCH"].includes(method) &&
    !finalBody &&
    headers.get("Content-Type") === "application/json"
  ) {
    finalBody = JSON.stringify({});
  }

  let response: Response;
  try {
    response = await fetch(targetUrl, {
      ...options,
      credentials: options.credentials || "include",
      body: finalBody,
      headers,
    });
  } catch (networkErr: unknown) {
    const unreachableMessage =
      "PropertyStack servers are temporarily unreachable. Please check your internet connection or try again in a moment.";
    if (!options.silent && options.method && options.method !== "GET") {
      toast.error(unreachableMessage);
    }
    throw new ApiError(
      unreachableMessage,
      0,
      "NETWORK_UNREACHABLE",
      networkErr instanceof Error ? networkErr.message : String(networkErr),
    );
  }

  if (!response.ok) {
    const isUpstreamGatewayOutage =
      response.status === 502 ||
      response.status === 503 ||
      response.status === 504;
    let errorMessage = isUpstreamGatewayOutage
      ? "PropertyStack service is temporarily unavailable. Our team has been notified—please try again shortly."
      : "Request could not be completed. Please try again.";
    let errorCode: string | undefined = isUpstreamGatewayOutage
      ? "SERVICE_UNAVAILABLE"
      : undefined;
    let errorDetails = undefined;

    try {
      const errorData = await response.json();

      // Handle new standard format: { error: { message, code, details } }
      if (errorData.error && typeof errorData.error === "object") {
        errorMessage = errorData.error.message || errorMessage;
        errorCode = errorData.error.code;
        errorDetails = errorData.error.details;
      }
      // Handle legacy format: { error: "message" }
      else if (typeof errorData.error === "string") {
        errorMessage = errorData.error;
        if (typeof errorData.code === "string") {
          errorCode = errorData.code;
        }
      }
      // Fallback or some other shape
      else if (errorData.message) {
        errorMessage = errorData.message;
      }
    } catch {
      // Not JSON or empty body
    }

    if (errorCode === "ADMIN_KEY_REQUIRED") {
      supabase.auth.signOut().then(() => {
        if (typeof window !== "undefined") {
          window.location.href = "/admin/login";
        }
      });
    }

    // Trigger automatic toast for mutations unless silent is requested
    if (!options.silent && options.method && options.method !== "GET") {
      toast.error(errorMessage);
    }

    throw new ApiError(errorMessage, response.status, errorCode, errorDetails);
  }

  const contentType = response.headers.get("content-type");
  if (contentType?.includes("application/json")) {
    return await response.json();
  }
  return await response.text();
}

/**
 * Performs a direct browser PUT upload to a Supabase Storage signed URL,
 * automatically reporting quota/outage failures (402, 413, 507, 5xx, or network failure)
 * to the API so the founder receives an immediate external-service alert.
 */
export async function uploadToSignedStorageUrl(
  signedUrl: string,
  body: Blob | File,
  contentType: string,
): Promise<void> {
  let uploadRes: Response;
  try {
    uploadRes = await fetch(signedUrl, {
      method: "PUT",
      headers: { "Content-Type": contentType },
      body,
    });
  } catch (networkErr: unknown) {
    void apiFetch(`${API_BASE_URL}/api/uploads/report-failure`, {
      method: "POST",
      silent: true,
      body: JSON.stringify({
        statusCode: 0,
        operation: "upload",
        reason:
          networkErr instanceof Error
            ? networkErr.message.slice(0, 300)
            : "Storage network error",
      }),
    }).catch(() => {});
    throw new Error(
      "File storage is temporarily unreachable. Please check your connection and try again shortly.",
    );
  }

  if (!uploadRes.ok) {
    void apiFetch(`${API_BASE_URL}/api/uploads/report-failure`, {
      method: "POST",
      silent: true,
      body: JSON.stringify({
        statusCode: uploadRes.status,
        operation: "upload",
        reason: `Supabase Storage PUT returned HTTP ${uploadRes.status}`,
      }),
    }).catch(() => {});

    if (uploadRes.status === 413) {
      throw new Error(
        "This file exceeds the maximum allowed upload size. Please choose a smaller file.",
      );
    }
    if (
      uploadRes.status === 402 ||
      uploadRes.status === 507 ||
      uploadRes.status >= 500
    ) {
      throw new Error(
        "File storage is temporarily unavailable right now. Our team has been notified—please try again shortly.",
      );
    }
    throw new Error(
      "We could not upload your file right now. Please try again shortly.",
    );
  }
}
