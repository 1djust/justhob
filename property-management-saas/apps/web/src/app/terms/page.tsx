import type { Metadata } from "next";
import { LegalDocumentLayout } from "@/components/legal/LegalDocumentLayout";
import { TERMS_DOCUMENT } from "@/lib/legal-content";

export const metadata: Metadata = {
  title: "Terms & Conditions - PropertyStack",
  description:
    "Terms and Conditions of Service governing PropertyStack, operated by Djust Technologies Ltd.",
};

interface TermsPageProps {
  searchParams: Promise<{ from?: string | string[] }>;
}

export default async function TermsPage({
  searchParams,
}: TermsPageProps): Promise<React.JSX.Element> {
  const resolvedParams = await searchParams;
  const fromParam = Array.isArray(resolvedParams.from)
    ? resolvedParams.from[0]
    : resolvedParams.from;

  return (
    <LegalDocumentLayout
      document={TERMS_DOCUMENT}
      fromRegister={fromParam === "register"}
    />
  );
}
