"use client";

import * as React from "react";
import Image from "next/image";
import Link from "next/link";
import { motion, useReducedMotion } from "framer-motion";
import { RefreshCw } from "lucide-react";
import { ThemeToggle } from "@/components/ThemeToggle";
import {
  NotFoundIllustration,
  ServerErrorIllustration,
} from "@/components/shared/ErrorIllustrations";

export interface ErrorStateShellProps {
  variant: "404" | "500";
  onRetry?: () => void;
}

function RecoveryAnchor({
  href,
  shouldHardReload,
  className,
  children,
}: {
  href: string;
  shouldHardReload: boolean;
  className: string;
  children: React.ReactNode;
}): React.JSX.Element {
  if (shouldHardReload) {
    // Full document navigation guarantees clean recovery when an error boundary
    // trips on the target pathname itself (e.g. "/") or inside global-error.tsx.
    return (
      <a href={href} className={className}>
        {children}
      </a>
    );
  }

  return (
    <Link href={href} className={className}>
      {children}
    </Link>
  );
}

/**
 * Clean, illustrated 404 & 500 error shell styled in PropertyStack's brand tokens.
 *
 * Intentionally accepts zero dynamic error strings, stack traces, digests,
 * or server settings so internal details can never reach a visitor's DOM.
 */
export function ErrorStateShell({
  variant,
  onRetry,
}: ErrorStateShellProps): React.JSX.Element {
  const shouldReduceMotion = useReducedMotion();
  const [isRetrying, setIsRetrying] = React.useState(false);
  const retryTimerRef = React.useRef<number | null>(null);

  const isNotFound = variant === "404";
  const shouldHardReload = !isNotFound;

  React.useEffect(() => {
    return () => {
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
      }
    };
  }, []);

  const handleRetry = (): void => {
    if (!onRetry) return;
    setIsRetrying(true);
    try {
      onRetry();
    } finally {
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
      }
      retryTimerRef.current = window.setTimeout(() => {
        setIsRetrying(false);
      }, 450);
    }
  };

  const stageMotion = shouldReduceMotion
    ? {}
    : {
        initial: { opacity: 0, y: 14 },
        animate: { opacity: 1, y: 0 },
        transition: { duration: 0.45, ease: [0.22, 1, 0.36, 1] as const },
      };

  return (
    <div className="relative min-h-screen w-full flex flex-col overflow-hidden bg-white dark:bg-background text-foreground font-sans selection:bg-brand-cobalt/20">
      {/* Clean Top Navigation Header */}
      <header className="relative z-20 w-full border-b border-slate-100 dark:border-border bg-white/95 dark:bg-card/90">
        <div className="max-w-6xl mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-6 sm:gap-10">
            <RecoveryAnchor
              href="/"
              shouldHardReload={shouldHardReload}
              className="inline-flex items-center gap-2.5 min-h-11 px-1 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md"
            >
              <Image
                src="/images/assets/logo.png"
                alt="PropertyStack Logo"
                width={30}
                height={30}
                className="h-7 w-7 object-contain transition-transform duration-150 motion-reduce:transition-none group-hover:scale-105"
              />
              <span className="font-bold text-base tracking-tight text-foreground">
                PropertyStack
              </span>
            </RecoveryAnchor>

            <nav
              aria-label="Primary recovery navigation"
              className="hidden md:flex items-center gap-1.5 text-sm font-medium"
            >
              <RecoveryAnchor
                href="/"
                shouldHardReload={shouldHardReload}
                className="inline-flex items-center min-h-10 px-3.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary/80 transition-colors motion-reduce:transition-none"
              >
                Home
              </RecoveryAnchor>
              <RecoveryAnchor
                href="/dashboard"
                shouldHardReload={shouldHardReload}
                className="inline-flex items-center min-h-10 px-3.5 rounded-md bg-secondary text-foreground font-semibold hover:bg-secondary/80 transition-colors motion-reduce:transition-none"
              >
                Dashboard
              </RecoveryAnchor>
              <RecoveryAnchor
                href="/download"
                shouldHardReload={shouldHardReload}
                className="inline-flex items-center min-h-10 px-3.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary/80 transition-colors motion-reduce:transition-none"
              >
                Mobile App
              </RecoveryAnchor>
              <RecoveryAnchor
                href="/login"
                shouldHardReload={shouldHardReload}
                className="inline-flex items-center min-h-10 px-3.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary/80 transition-colors motion-reduce:transition-none"
              >
                Sign In
              </RecoveryAnchor>
            </nav>
          </div>

          <div className="flex items-center gap-2">
            <ThemeToggle />
          </div>
        </div>
      </header>

      {/* Main Centered Illustrated Canvas */}
      <main
        id="main-content"
        className="relative z-10 flex-1 flex flex-col items-center justify-center px-4 sm:px-6 py-10 sm:py-14"
      >
        <motion.section
          {...stageMotion}
          aria-labelledby="error-page-heading"
          className="w-full max-w-3xl mx-auto flex flex-col items-center text-center"
        >
          {isNotFound ? (
            <>
              <NotFoundIllustration />

              <h1
                id="error-page-heading"
                className="-mt-3 sm:-mt-5 text-lg sm:text-xl font-semibold text-foreground max-w-sm leading-snug"
              >
                Oops!! This page seems to be on vacation. Try again later!
              </h1>

              <div className="mt-7">
                <RecoveryAnchor
                  href="/"
                  shouldHardReload={false}
                  className="inline-flex items-center justify-center min-h-12 px-8 rounded-lg bg-brand-cobalt hover:opacity-95 text-white font-bold text-xs sm:text-sm uppercase tracking-wider shadow-md hover:-translate-y-0.5 active:translate-y-0 transition-transform motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                >
                  Back to Home
                </RecoveryAnchor>
              </div>
            </>
          ) : (
            <div
              role="status"
              aria-live="polite"
              className="w-full flex flex-col items-center"
            >
              <ServerErrorIllustration />

              <h1
                id="error-page-heading"
                className="mt-1 text-2xl sm:text-4xl font-bold tracking-tight text-slate-600 dark:text-slate-200"
              >
                Internal Server Error
              </h1>

              <p className="mt-3 text-sm sm:text-base text-muted-foreground max-w-md leading-relaxed">
                The server has been deserted for a while.
                <br />
                Please be patient or try again later.
              </p>

              <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
                <RecoveryAnchor
                  href="/"
                  shouldHardReload={true}
                  className="inline-flex items-center justify-center min-h-11 px-9 rounded-sm bg-brand-cobalt hover:opacity-95 text-white font-semibold text-xs sm:text-sm uppercase tracking-wider shadow-sm hover:-translate-y-0.5 active:translate-y-0 transition-transform motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                >
                  Home
                </RecoveryAnchor>

                {onRetry ? (
                  <button
                    type="button"
                    onClick={handleRetry}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        event.currentTarget.blur();
                      }
                    }}
                    disabled={isRetrying}
                    className="inline-flex items-center justify-center gap-2 min-h-11 px-6 rounded-sm border border-border bg-card text-foreground hover:bg-secondary font-semibold text-xs sm:text-sm uppercase tracking-wider cursor-pointer disabled:opacity-60 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                  >
                    <RefreshCw
                      aria-hidden="true"
                      className={`h-3.5 w-3.5 shrink-0 ${
                        isRetrying ? "animate-spin" : ""
                      }`}
                    />
                    <span>{isRetrying ? "Retrying..." : "Try Again"}</span>
                  </button>
                ) : null}
              </div>
            </div>
          )}
        </motion.section>
      </main>
    </div>
  );
}
