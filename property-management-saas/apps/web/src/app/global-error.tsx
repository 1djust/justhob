"use client";

import * as React from "react";
import { Plus_Jakarta_Sans, JetBrains_Mono } from "next/font/google";
import { ErrorStateShell } from "@/components/shared/ErrorStateShell";
import { ThemeProvider } from "@/components/ThemeProvider";
import { logger } from "@/lib/logger";
import "./globals.css";

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

/**
 * Root-Layout Crash 500 Fallback (`global-error.tsx`).
 *
 * Replaces RootLayout if an uncaught exception occurs in the root boundary.
 * Renders zero error strings, stack traces, digests, or settings to visitors.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}): React.JSX.Element {
  React.useEffect(() => {
    logger
      .error("Global Root Layout Error", error, {
        digest: error.digest,
      })
      .catch(() => {
        // Silently ignore telemetry transport failures
      });
  }, [error]);

  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <title>Service Interrupted | PropertyStack</title>
        <meta name="robots" content="noindex, nofollow" />
      </head>
      <body
        className={`${plusJakarta.variable} ${jetbrainsMono.variable} font-sans min-h-screen bg-background text-foreground antialiased`}
        suppressHydrationWarning
      >
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:px-4 focus:py-2.5 focus:min-h-11 focus:bg-primary focus:text-primary-foreground focus:font-semibold"
        >
          Skip to main content
        </a>
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
          <ErrorStateShell variant="500" onRetry={reset} />
        </ThemeProvider>
      </body>
    </html>
  );
}
