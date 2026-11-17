import { AuthLayout } from "@/components/auth/AuthLayout";
import { GetStartedGateway } from "@/components/auth/GetStartedGateway";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Get Started - PropertyStack",
  description: "Sign in to your account or create a new one.",
};

export default function GetStartedPage() {
  return (
    <AuthLayout
      title="Welcome back."
      subtitle="Choose how you'd like to continue."
    >
      <GetStartedGateway />
    </AuthLayout>
  );
}

