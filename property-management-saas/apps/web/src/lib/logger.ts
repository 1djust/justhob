import { API_BASE_URL } from "@/lib/api";

function sanitizeClientStack(error: unknown): string | undefined {
  if (!(error instanceof Error) || typeof error.stack !== "string") {
    return undefined;
  }
  // Normalize bundler relative dot-segments (e.g. webpack-internal:///../../)
  // so legitimate client error reports never trip API path-traversal WAF rules.
  return error.stack.replace(/\.\.[\\/]/g, "[up]/").slice(0, 4500);
}

/**
 * Client-side Logger Utility.
 *
 * Reports errors and warnings to the backend API ingestion route without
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
      await fetch(`${API_BASE_URL}/api/public/logs`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          level: "error",
          message: message.slice(0, 1800),
          stack: sanitizeClientStack(error),
          source: "web",
          context: {
            ...context,
            url:
              typeof window !== "undefined"
                ? `${window.location.origin}${window.location.pathname}`
                : undefined,
          },
        }),
      });
    } catch (reportError) {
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
      await fetch(`${API_BASE_URL}/api/public/logs`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          level: "warn",
          message: message.slice(0, 1800),
          source: "web",
          context: {
            ...context,
            url:
              typeof window !== "undefined"
                ? `${window.location.origin}${window.location.pathname}`
                : undefined,
          },
        }),
      });
    } catch (reportError) {
      if (process.env.NODE_ENV === "development") {
        console.error("Failed to report warning to API:", reportError);
      }
    }
  },
};
