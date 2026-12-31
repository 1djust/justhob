import { AdminLoginForm } from "@/components/auth/AdminLoginForm";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Admin Access - PropertyStack",
  robots: {
    index: false,
    follow: false,
  },
};

export default function AdminLoginPage() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-6">
      <AdminLoginForm />
    </div>
  );
}
