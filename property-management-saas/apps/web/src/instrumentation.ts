import type { Instrumentation } from "next";

function getHeaderString(
  headers: NodeJS.Dict<string | string[]>,
  name: string,
): string | undefined {
  const value = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(value)) return value[0];
  return value;
}

function extractAuthTokenFromHeaders(
  headers: NodeJS.Dict<string | string[]>,
): string | undefined {
  const authHeader = getHeaderString(headers, "authorization");
  if (authHeader?.startsWith("Bearer ")) {
    return authHeader.slice(7).trim();
  }

  const cookieHeader = getHeaderString(headers, "cookie");
  if (!cookieHeader) return undefined;

  for (const part of cookieHeader.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (key === "session_token" && rawVal) {
      try {
        return decodeURIComponent(rawVal);
      } catch {
        return rawVal;
      }
    }
    if (/^sb-[a-z0-9_-]+-auth-token$/i.test(key) && rawVal) {
      try {
        const decoded = decodeURIComponent(rawVal);
        const parsed = JSON.parse(decoded) as
          | { access_token?: string }
          | [string, ...unknown[]];
        if (Array.isArray(parsed) && typeof parsed[0] === "string") {
          return parsed[0];
        }
        if (
          parsed &&
          !Array.isArray(parsed) &&
          typeof parsed.access_token === "string"
        ) {
          return parsed.access_token;
        }
      } catch {
        // Ignore malformed cookie formats
      }
    }
  }

  return undefined;
}

function sanitizeServerStack(err: unknown): string | undefined {
  if (!(err instanceof Error) || typeof err.stack !== "string") {
    return undefined;
  }
  // Normalize relative bundler dot-segments so API WAF rules never reject legitimate server stacks
  return err.stack.replace(/\.\.[\\/]/g, "[up]/").slice(0, 10_000);
}

export async function register(): Promise<void> {
  // Server error hook is active via exported onRequestError below
}

/**
 * Next.js 16 Server Error Instrumentation Hook.
 *
 * Automatically captures every unhandled error thrown in React Server Components,
 * SSR, Route Handlers, Server Actions, and Middleware with full URL, user token
 * for verified attribution, and stack trace.
 */
export const onRequestError: Instrumentation.onRequestError = async (
  err,
  request,
  context,
) => {
  try {
    const apiBaseUrl = (
      process.env.API_URL ||
      process.env.NEXT_PUBLIC_API_URL ||
      "http://localhost:3002"
    ).replace(/\/$/, "");

    const serverLogSecret = (
      process.env.SERVER_LOG_SECRET ||
      process.env.CRON_SECRET ||
      process.env.MAIL_RELAY_SECRET ||
      ""
    ).trim();

    const proto =
      getHeaderString(request.headers, "x-forwarded-proto") || "https";
    const host =
      getHeaderString(request.headers, "x-forwarded-host") ||
      getHeaderString(request.headers, "host");
    const fullUrl = host
      ? `${proto}://${host}${request.path}`
      : request.path || "/";

    const errorObj = err instanceof Error ? err : new Error(String(err));
    const digest =
      err && typeof err === "object" && "digest" in err
        ? String((err as { digest?: unknown }).digest ?? "")
        : undefined;

    const forwardedFor = getHeaderString(request.headers, "x-forwarded-for");
    const clientIp = forwardedFor
      ? forwardedFor.split(",")[0]?.trim()
      : undefined;
    const userAgent = getHeaderString(request.headers, "user-agent");
    const forwardedAuthToken = extractAuthTokenFromHeaders(request.headers);

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (serverLogSecret) {
      headers["x-server-log-secret"] = serverLogSecret;
    }

    await fetch(`${apiBaseUrl}/api/public/logs/server`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        level: "error",
        message: (errorObj.message || "Next.js Server Request Error").slice(
          0,
          2800,
        ),
        stack: sanitizeServerStack(errorObj),
        url: fullUrl.replace(/\.\.[\\/]/g, "[up]/").slice(0, 1900),
        method: request.method || "GET",
        statusCode: 500,
        ...(forwardedAuthToken ? { forwardedAuthToken } : {}),
        context: {
          routerKind: context.routerKind,
          routePath: context.routePath,
          routeType: context.routeType,
          ...(digest ? { digest } : {}),
          ...(clientIp ? { clientIp } : {}),
          ...(userAgent ? { userAgent } : {}),
        },
      }),
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    // Fail silently so telemetry issues never cascade into user requests
  }
};
