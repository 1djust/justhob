"use client";

import * as React from "react";
import { ErrorStateShell } from "@/components/shared/ErrorStateShell";
import { logger } from "@/lib/logger";

/**
 * Route-level 500 Error Boundary for Next.js App Router.
 *
 * Silently reports runtime errors to backend telemetry while rendering
 * a zero-leak PropertyStack recovery interface (no stack traces, messages,
 * digests, or settings reach the visitor).
 */
export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}): React.JSX.Element {
  React.useEffect(() => {
    logger
      .error("Client-side Application Error", error, {
        digest: error.digest,
      })
      .catch(() => {
        // Silently ignore telemetry transport failures
      });
  }, [error]);

  return <ErrorStateShell variant="500" onRetry={reset} />;
}
