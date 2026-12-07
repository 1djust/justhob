import type { Metadata } from "next";
import { LegalDocumentLayout } from "@/components/legal/LegalDocumentLayout";
import { PRIVACY_DOCUMENT } from "@/lib/legal-content";

export const metadata: Metadata = {
  title: "Privacy Policy - PropertyStack",
  description:
    "Privacy Policy and Nigeria Data Protection Act (NDPA) 2023 notice for PropertyStack, operated by Djust Technologies Ltd.",
};

interface PrivacyPageProps {
  searchParams: Promise<{ from?: string | string[] }>;
}

export default async function PrivacyPage({
  searchParams,
}: PrivacyPageProps): Promise<React.JSX.Element> {
  const resolvedParams = await searchParams;
  const fromParam = Array.isArray(resolvedParams.from)
    ? resolvedParams.from[0]
    : resolvedParams.from;

  return (
    <LegalDocumentLayout
      document={PRIVACY_DOCUMENT}
      fromRegister={fromParam === "register"}
    />
  );
}
