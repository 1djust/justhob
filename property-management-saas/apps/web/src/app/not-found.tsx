import type { Metadata } from "next";
import * as React from "react";
import { ErrorStateShell } from "@/components/shared/ErrorStateShell";

export const metadata: Metadata = {
  title: "Page Not Found",
  description:
    "The page or property record you requested could not be found on PropertyStack.",
  robots: {
    index: false,
    follow: false,
  },
};

export default function NotFound(): React.JSX.Element {
  return <ErrorStateShell variant="404" />;
}
