"use client";

import * as React from "react";
import { ErrorStateShell } from "@/components/shared/ErrorStateShell";

export function ServerFaultPageView(): React.JSX.Element {
  const handleReload = (): void => {
    if (typeof window !== "undefined") {
      window.location.reload();
    }
  };

  return <ErrorStateShell variant="500" onRetry={handleReload} />;
}
