import type { Metadata } from "next";
import * as React from "react";
import { ServerFaultPageView } from "@/components/shared/ServerFaultPageView";

export const metadata: Metadata = {
  title: "Service Interrupted",
  description:
    "An unexpected server issue interrupted this request on PropertyStack.",
  robots: {
    index: false,
    follow: false,
  },
};

export default function ServerErrorPage(): React.JSX.Element {
  return <ServerFaultPageView />;
}
