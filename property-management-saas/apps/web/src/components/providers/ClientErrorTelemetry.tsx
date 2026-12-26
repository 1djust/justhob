"use client";

import * as React from "react";
import { logger } from "@/lib/logger";

const DEDUPE_WINDOW_MS = 60_000;
const MAX_REPORTS_PER_SESSION = 10;

function shouldIgnoreBrowserError(message: string, error: unknown): boolean {
  const lower = message.toLowerCase();
  if (lower.includes("resizeobserver loop")) {
    return true;
  }
  if (
    error instanceof Error &&
    (error.name === "AbortError" || lower.includes("the user aborted a request"))
  ) {
    return true;
  }
  return false;
}

/**
 * Global browser telemetry listener that captures uncaught runtime errors
 * (`window.error`) and unhandled promise rejections (`unhandledrejection`),
 * forwarding deduplicated, rate-capped reports (`source: "web"`) to the
 * Super Admin Flight Recorder.
 */
export function ClientErrorTelemetry(): null {
  React.useEffect(() => {
    const recentMessages = new Map<string, number>();
    let sentCount = 0;

    const reportOnce = (
      message: string,
      error: unknown,
      context: Record<string, unknown>,
    ): void => {
      const cleanMessage = message.trim().slice(0, 1800);
      if (!cleanMessage || shouldIgnoreBrowserError(cleanMessage, error)) {
        return;
      }

      const now = Date.now();
      for (const [key, timestamp] of recentMessages.entries()) {
        if (now - timestamp >= DEDUPE_WINDOW_MS) {
          recentMessages.delete(key);
        }
      }

      if (sentCount >= MAX_REPORTS_PER_SESSION) {
        return;
      }
      const prev = recentMessages.get(cleanMessage);
      if (prev !== undefined && now - prev < DEDUPE_WINDOW_MS) {
        return;
      }

      recentMessages.set(cleanMessage, now);
      sentCount += 1;
      void logger.error(cleanMessage, error, context);
    };

    const handleWindowError = (event: ErrorEvent): void => {
      const errObj =
        event.error instanceof Error
          ? event.error
          : event.message
            ? new Error(event.message)
            : undefined;
      const msg =
        event.message ||
        (errObj ? errObj.message : "Uncaught browser runtime error");

      reportOnce(msg, errObj, {
        origin: "window.onerror",
        ...(event.filename ? { filename: event.filename.slice(0, 240) } : {}),
        ...(typeof event.lineno === "number" ? { lineno: event.lineno } : {}),
        ...(typeof event.colno === "number" ? { colno: event.colno } : {}),
      });
    };

    const handleUnhandledRejection = (event: PromiseRejectionEvent): void => {
      const reason = event.reason;
      const msg =
        reason instanceof Error
          ? reason.message
          : typeof reason === "string"
            ? reason
            : "Unhandled promise rejection";

      reportOnce(msg, reason, {
        origin: "window.unhandledrejection",
      });
    };

    window.addEventListener("error", handleWindowError);
    window.addEventListener("unhandledrejection", handleUnhandledRejection);

    return () => {
      window.removeEventListener("error", handleWindowError);
      window.removeEventListener("unhandledrejection", handleUnhandledRejection);
    };
  }, []);

  return null;
}
