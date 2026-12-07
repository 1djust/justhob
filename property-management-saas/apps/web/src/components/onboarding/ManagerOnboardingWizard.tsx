"use client";

import * as React from "react";
import Image from "next/image";
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  CreditCard,
  Home,
  Landmark,
  LogOut,
  Phone,
  ShieldCheck,
  UserCheck,
  Briefcase,
  AlertCircle,
} from "lucide-react";
import { ThemeToggle } from "@/components/ThemeToggle";
import { apiFetch, API_BASE_URL } from "@/lib/api";
import { NIGERIAN_BANKS, resolveBankName } from "@/lib/nigerian-banks";
import {
  buildMobileAppReturnUrl,
  setMobileOnboardingSource,
} from "@/lib/register-draft-store";
import { toast } from "sonner";

export interface OnboardingWorkspace {
  id: string;
  name: string;
  plan: string;
  bankCode?: string | null;
  accountNumber?: string | null;
  accountName?: string | null;
}

export interface OnboardingWorkspaceMember {
  workspace: OnboardingWorkspace;
  role: string;
  bankCode?: string | null;
  accountNumber?: string | null;
  accountName?: string | null;
}

export interface OnboardingUser {
  id: string;
  email: string;
  name?: string;
  address?: string | null;
  occupation?: string | null;
  role: string;
  globalRole?: string;
  workspaceId?: string | null;
  isOnboarded?: boolean;
  workspaces?: OnboardingWorkspaceMember[];
  mustChangePassword?: boolean;
}

interface OnboardManagerResponse {
  success: boolean;
  message?: string;
  workspaceId?: string;
  user?: OnboardingUser;
}

export interface ManagerOnboardingWizardProps {
  user: OnboardingUser | null;
  isMobileHandoff?: boolean;
  onCompleted: (updatedUser: OnboardingUser, workspaceId: string) => void;
  onLogout: () => Promise<void> | void;
}

const SORTED_BANKS = [...NIGERIAN_BANKS].sort((a, b) =>
  a.name.localeCompare(b.name),
);

export function ManagerOnboardingWizard({
  user,
  isMobileHandoff = false,
  onCompleted,
  onLogout,
}: ManagerOnboardingWizardProps): React.JSX.Element {
  const [workspaceName, setWorkspaceName] = React.useState("");
  const [address, setAddress] = React.useState(user?.address ?? "");
  const [occupation, setOccupation] = React.useState(user?.occupation ?? "");
  const [phone, setPhone] = React.useState("");
  const [bankCode, setBankCode] = React.useState("");
  const [accountNumber, setAccountNumber] = React.useState("");
  const [accountName, setAccountName] = React.useState("");

  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [isSigningOut, setIsSigningOut] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [mobileReturnEmail, setMobileReturnEmail] = React.useState<
    string | null
  >(null);

  const hasValidWorkspaceName = workspaceName.trim().length >= 2;
  const hasValidAddress = address.trim().length >= 3;
  const hasValidOccupation = occupation.trim().length >= 2;
  const isPortfolioComplete =
    hasValidWorkspaceName && hasValidAddress && hasValidOccupation;

  const trimmedAccountNumber = accountNumber.trim();
  const hasPartialAccountNumber =
    trimmedAccountNumber.length > 0 && trimmedAccountNumber.length !== 10;
  const isPayoutConfigured =
    bankCode.trim().length > 0 &&
    trimmedAccountNumber.length === 10 &&
    accountName.trim().length >= 2;

  const displayName =
    user?.name?.trim() || user?.email?.split("@")[0] || "Manager";

  const handleAccountNumberChange = (
    event: React.ChangeEvent<HTMLInputElement>,
  ): void => {
    const digitsOnly = event.target.value.replace(/\D/g, "").slice(0, 10);
    setAccountNumber(digitsOnly);
  };

  const handleSignOutClick = async (): Promise<void> => {
    if (isSubmitting || isSigningOut) return;
    setIsSigningOut(true);
    try {
      if (isMobileHandoff) {
        setMobileOnboardingSource(false);
        await apiFetch(`${API_BASE_URL}/api/auth/logout`, {
          method: "POST",
          silent: true,
        }).catch(() => null);
        try {
          const { supabase } = await import("@/lib/supabase");
          await supabase.auth.signOut();
        } catch {
          // Ignore signout error
        }
        window.location.href = buildMobileAppReturnUrl({ email: user?.email });
        return;
      }
      await onLogout();
    } finally {
      setIsSigningOut(false);
    }
  };

  const handleSubmit = async (
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    setErrorMessage(null);

    if (!hasValidWorkspaceName) {
      setErrorMessage("Please enter a portfolio or company name (at least 2 characters).");
      return;
    }
    if (!hasValidAddress) {
      setErrorMessage("Please enter your current house address (at least 3 characters).");
      return;
    }
    if (!hasValidOccupation) {
      setErrorMessage("Please enter your occupation (at least 2 characters).");
      return;
    }
    if (hasPartialAccountNumber) {
      setErrorMessage(
        "Account number must be a 10-digit NUBAN or left blank to configure later.",
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const payload: Record<string, string> = {
        workspaceName: workspaceName.trim(),
        address: address.trim(),
        occupation: occupation.trim(),
      };

      if (phone.trim()) {
        payload.phone = phone.trim();
      }
      if (bankCode.trim()) {
        payload.bankCode = bankCode.trim();
      }
      if (trimmedAccountNumber) {
        payload.accountNumber = trimmedAccountNumber;
      }
      if (accountName.trim()) {
        payload.accountName = accountName.trim();
      }

      const response = (await apiFetch(
        `${API_BASE_URL}/api/auth/onboard-manager`,
        {
          method: "POST",
          silent: true,
          body: JSON.stringify(payload),
        },
      )) as OnboardManagerResponse;

      const resolvedWorkspaceId =
        response.workspaceId ||
        response.user?.workspaceId ||
        response.user?.workspaces?.[0]?.workspace?.id;

      if (!response.user || !resolvedWorkspaceId) {
        throw new Error(
          "Workspace was created, but session hydration was incomplete. Please refresh the page.",
        );
      }

      if (isMobileHandoff) {
        const completedEmail = response.user.email || user?.email || "";
        setMobileOnboardingSource(false);

        // Clean up temporary in-app browser web session before handing back to native mobile app
        await apiFetch(`${API_BASE_URL}/api/auth/logout`, {
          method: "POST",
          silent: true,
        }).catch(() => null);
        try {
          const { supabase } = await import("@/lib/supabase");
          await supabase.auth.signOut();
        } catch {
          // Ignore local signout failure
        }

        setMobileReturnEmail(completedEmail);
        setIsSubmitting(false);

        const returnDeepLink = buildMobileAppReturnUrl({
          email: completedEmail,
          onboarded: true,
        });
        window.location.assign(returnDeepLink);
        return;
      }

      toast.success("Workspace setup complete! Welcome to PropertyStack.");
      onCompleted(response.user, resolvedWorkspaceId);
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : "Failed to complete workspace onboarding. Please try again.";
      setErrorMessage(message);
      setIsSubmitting(false);
    }
  };

  if (mobileReturnEmail !== null) {
    const returnDeepLink = buildMobileAppReturnUrl({
      email: mobileReturnEmail,
      onboarded: true,
    });

    return (
      <div className="min-h-screen bg-background text-foreground flex flex-col items-center justify-center px-4 py-12">
        <div className="max-w-md w-full border border-border bg-card p-8 space-y-6 text-center animate-in fade-in slide-in-from-bottom-3 duration-500">
          <div className="w-14 h-14 mx-auto bg-emerald-600 text-white flex items-center justify-center">
            <CheckCircle2 className="w-7 h-7" />
          </div>

          <div className="space-y-2">
            <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-emerald-600 dark:text-emerald-400">
              PORTFOLIO PROVISIONED
            </span>
            <h1 className="text-2xl font-extrabold tracking-tight text-foreground">
              Workspace Setup Complete
            </h1>
            <p className="text-sm text-muted-foreground leading-relaxed">
              Your portfolio{" "}
              <strong className="text-foreground">
                {workspaceName.trim()}
              </strong>{" "}
              is ready. Tap below if PropertyStack did not open automatically.
            </p>
          </div>

          <a
            href={returnDeepLink}
            className="group w-full h-12 px-6 bg-primary text-primary-foreground font-bold text-sm tracking-wide flex items-center justify-center gap-2.5 hover:opacity-95 rounded-none shadow-sm"
          >
            <span>Return to PropertyStack App</span>
            <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
          </a>

          <p className="text-[11px] text-muted-foreground">
            Sign in on the mobile app with{" "}
            <span className="font-semibold text-foreground">
              {mobileReturnEmail}
            </span>{" "}
            to access your dashboard.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      {/* Top Architectural Ledger Header */}
      <header className="sticky top-0 z-30 border-b border-border bg-card/95">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Image
              src="/images/assets/logo.png"
              alt="PropertyStack"
              width={28}
              height={28}
              className="w-7 h-7 object-contain"
            />
            <div className="flex items-baseline gap-2.5">
              <span className="font-extrabold text-base tracking-tight text-foreground">
                PropertyStack
              </span>
              <span className="hidden sm:inline-block font-mono text-[10px] uppercase tracking-widest text-muted-foreground border-l border-border pl-2.5">
                Portfolio Provisioning
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <ThemeToggle />
            <button
              type="button"
              onClick={handleSignOutClick}
              disabled={isSubmitting || isSigningOut}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground border border-border bg-background hover:bg-secondary rounded-none transition-colors disabled:opacity-50 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>
                {isSigningOut
                  ? "Returning..."
                  : isMobileHandoff
                    ? "Return to App"
                    : "Sign Out"}
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Asymmetric Dossier Grid */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
        <div className="mb-8 sm:mb-10 animate-in fade-in slide-in-from-bottom-2 duration-500">
          <div className="inline-flex items-center gap-2 px-3 py-1 border border-brand-cobalt/30 bg-brand-cobalt/10 text-brand-cobalt text-[11px] font-mono font-bold uppercase tracking-widest">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>STEP 2: WORKSPACE SETUP</span>
          </div>

          <h1 className="mt-4 text-3xl sm:text-4xl font-extrabold tracking-tight text-foreground">
            Set Up Your Portfolio
          </h1>
          <p className="mt-2.5 max-w-2xl text-sm sm:text-base text-muted-foreground leading-relaxed">
            Welcome, <span className="font-semibold text-foreground">{displayName}</span>!
            Create your workspace portfolio to start adding properties, inviting
            landlords and tenants, and managing leases.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Primary Dossier Form Stream (8 cols) */}
          <form
            onSubmit={handleSubmit}
            noValidate
            className="lg:col-span-8 space-y-6 animate-in fade-in slide-in-from-bottom-3 duration-500"
          >
            {errorMessage && (
              <div
                role="alert"
                className="p-4 border-l-4 border-destructive bg-destructive/10 text-destructive flex items-start gap-3 text-sm"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <p className="font-semibold leading-snug">{errorMessage}</p>
              </div>
            )}

            {/* Section 01: Company / Portfolio Details */}
            <section className="border border-border bg-card p-6 sm:p-8 space-y-6">
              <div className="flex items-start justify-between gap-4 pb-5 border-b border-border">
                <div className="flex items-center gap-3.5">
                  <div className="w-10 h-10 bg-primary text-primary-foreground flex items-center justify-center shrink-0">
                    <Building2 className="w-5 h-5" />
                  </div>
                  <div>
                    <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-brand-cobalt">
                      SECTION 01 · REQUIRED
                    </span>
                    <h2 className="text-lg font-bold tracking-tight text-foreground">
                      Company / Portfolio Details
                    </h2>
                  </div>
                </div>
                {isPortfolioComplete && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-500/10 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 font-mono text-[10px] font-bold uppercase tracking-wider">
                    <CheckCircle2 className="w-3 h-3" />
                    Ready
                  </span>
                )}
              </div>

              <div className="space-y-5">
                {/* Workspace Name */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="onboard-workspace-name"
                    className="block text-xs font-bold uppercase tracking-wider text-foreground"
                  >
                    Workspace Name <span className="text-destructive">*</span>
                  </label>
                  <div className="relative">
                    <Building2 className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="onboard-workspace-name"
                      type="text"
                      required
                      minLength={2}
                      maxLength={120}
                      value={workspaceName}
                      onChange={(e) => setWorkspaceName(e.target.value)}
                      disabled={isSubmitting}
                      placeholder="e.g. Sunrise Real Estate, Apex Properties"
                      className="w-full h-11 pl-10 pr-3.5 border border-input bg-background text-sm text-foreground placeholder:text-muted-foreground rounded-none transition-colors disabled:opacity-50"
                    />
                  </div>
                </div>

                {/* Current House Address */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="onboard-address"
                    className="block text-xs font-bold uppercase tracking-wider text-foreground"
                  >
                    Current House Address <span className="text-destructive">*</span>
                  </label>
                  <div className="relative">
                    <Home className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="onboard-address"
                      type="text"
                      required
                      minLength={3}
                      maxLength={240}
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      disabled={isSubmitting}
                      placeholder="e.g. 15 Admiralty Way, Lekki, Lagos"
                      className="w-full h-11 pl-10 pr-3.5 border border-input bg-background text-sm text-foreground placeholder:text-muted-foreground rounded-none transition-colors disabled:opacity-50"
                    />
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Required for tenancy &amp; management execution blocks so your
                    lease agreements auto-populate without re-typing.
                  </p>
                </div>

                {/* Occupation & Phone in responsive pair */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="onboard-occupation"
                      className="block text-xs font-bold uppercase tracking-wider text-foreground"
                    >
                      Occupation <span className="text-destructive">*</span>
                    </label>
                    <div className="relative">
                      <Briefcase className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="onboard-occupation"
                        type="text"
                        required
                        minLength={2}
                        maxLength={120}
                        value={occupation}
                        onChange={(e) => setOccupation(e.target.value)}
                        disabled={isSubmitting}
                        placeholder="e.g. Property Manager, Estate Surveyor"
                        className="w-full h-11 pl-10 pr-3.5 border border-input bg-background text-sm text-foreground placeholder:text-muted-foreground rounded-none transition-colors disabled:opacity-50"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="onboard-phone"
                      className="block text-xs font-bold uppercase tracking-wider text-foreground"
                    >
                      Contact Phone Number{" "}
                      <span className="text-muted-foreground font-normal normal-case">
                        (Optional)
                      </span>
                    </label>
                    <div className="relative">
                      <Phone className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="onboard-phone"
                        type="tel"
                        maxLength={30}
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        disabled={isSubmitting}
                        placeholder="e.g. +234 801 234 5678"
                        className="w-full h-11 pl-10 pr-3.5 border border-input bg-background text-sm text-foreground placeholder:text-muted-foreground rounded-none transition-colors disabled:opacity-50"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* Section 02: Rent Payout Account (Optional) */}
            <section className="border border-border bg-card p-6 sm:p-8 space-y-6">
              <div className="flex items-start justify-between gap-4 pb-5 border-b border-border">
                <div className="flex items-center gap-3.5">
                  <div className="w-10 h-10 bg-emerald-600 text-white flex items-center justify-center shrink-0">
                    <Landmark className="w-5 h-5" />
                  </div>
                  <div>
                    <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-emerald-600 dark:text-emerald-400">
                      SECTION 02 · OPTIONAL
                    </span>
                    <h2 className="text-lg font-bold tracking-tight text-foreground">
                      Rent Payout Account
                    </h2>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Where tenant payments are deposited (can be configured or
                      edited later in Settings)
                    </p>
                  </div>
                </div>
                {isPayoutConfigured && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-500/10 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 font-mono text-[10px] font-bold uppercase tracking-wider">
                    <CheckCircle2 className="w-3 h-3" />
                    Configured
                  </span>
                )}
              </div>

              <div className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  {/* Bank Name */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="onboard-bank-code"
                      className="block text-xs font-bold uppercase tracking-wider text-foreground"
                    >
                      Bank Name{" "}
                      <span className="text-muted-foreground font-normal normal-case">
                        (Optional)
                      </span>
                    </label>
                    <select
                      id="onboard-bank-code"
                      value={bankCode}
                      onChange={(e) => setBankCode(e.target.value)}
                      disabled={isSubmitting}
                      className="w-full h-11 px-3.5 border border-input bg-background text-sm text-foreground rounded-none transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <option value="">Select Nigerian bank...</option>
                      {SORTED_BANKS.map((bank) => (
                        <option key={bank.code} value={bank.code}>
                          {bank.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Account Number */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="onboard-account-number"
                      className="block text-xs font-bold uppercase tracking-wider text-foreground"
                    >
                      Account Number{" "}
                      <span className="text-muted-foreground font-normal normal-case">
                        (Optional)
                      </span>
                    </label>
                    <div className="relative">
                      <CreditCard className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="onboard-account-number"
                        type="text"
                        inputMode="numeric"
                        maxLength={10}
                        value={accountNumber}
                        onChange={handleAccountNumberChange}
                        disabled={isSubmitting}
                        placeholder="10-digit NUBAN account number"
                        className="w-full h-11 pl-10 pr-3.5 border border-input bg-background text-sm font-mono tracking-wider text-foreground placeholder:font-sans placeholder:tracking-normal placeholder:text-muted-foreground rounded-none transition-colors disabled:opacity-50"
                      />
                    </div>
                    {hasPartialAccountNumber && (
                      <p className="text-[11px] text-amber-600 dark:text-amber-400 font-medium">
                        Enter all 10 NUBAN digits ({trimmedAccountNumber.length}/10).
                      </p>
                    )}
                  </div>
                </div>

                {/* Account Name */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="onboard-account-name"
                    className="block text-xs font-bold uppercase tracking-wider text-foreground"
                  >
                    Account Name{" "}
                    <span className="text-muted-foreground font-normal normal-case">
                      (Optional)
                    </span>
                  </label>
                  <div className="relative">
                    <UserCheck className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="onboard-account-name"
                      type="text"
                      maxLength={140}
                      value={accountName}
                      onChange={(e) => setAccountName(e.target.value)}
                      disabled={isSubmitting}
                      placeholder="Name registered on bank account"
                      className="w-full h-11 pl-10 pr-3.5 border border-input bg-background text-sm text-foreground placeholder:text-muted-foreground rounded-none transition-colors disabled:opacity-50"
                    />
                  </div>
                </div>
              </div>
            </section>

            {/* Primary Action Bar */}
            <div className="pt-2">
              <button
                type="submit"
                disabled={isSubmitting}
                className="group w-full h-13 px-6 bg-primary text-primary-foreground font-bold text-sm tracking-wide flex items-center justify-center gap-2.5 hover:opacity-95 active:scale-[0.995] disabled:opacity-50 rounded-none cursor-pointer shadow-sm"
              >
                {isSubmitting ? (
                  <span>Setting Up Your Portfolio...</span>
                ) : (
                  <>
                    <span>
                      {isMobileHandoff
                        ? "Complete Setup & Return to Mobile App"
                        : "Complete Setup & Launch Dashboard"}
                    </span>
                    <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                  </>
                )}
              </button>
            </div>
          </form>

          {/* Sticky Architectural Readiness Ledger Rail (4 cols) */}
          <aside className="lg:col-span-4 lg:sticky lg:top-24 space-y-5">
            <div className="border border-border bg-card p-6 space-y-5">
              <div className="pb-4 border-b border-border">
                <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                  PROVISIONING LEDGER
                </span>
                <h3 className="mt-1 text-base font-bold text-foreground">
                  Setup Readiness
                </h3>
              </div>

              <ul className="space-y-4 text-xs">
                <li className="flex items-start gap-3">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold text-foreground">
                      01 · Account &amp; Email Verified
                    </p>
                    <p className="text-muted-foreground mt-0.5 break-all">
                      {user?.email}
                    </p>
                  </div>
                </li>

                <li className="flex items-start gap-3">
                  <CheckCircle2
                    className={`w-4 h-4 shrink-0 mt-0.5 ${
                      isPortfolioComplete
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-muted-foreground/40"
                    }`}
                  />
                  <div>
                    <p className="font-bold text-foreground">
                      02 · Portfolio &amp; Legal Identity
                    </p>
                    <p className="text-muted-foreground mt-0.5">
                      {hasValidWorkspaceName
                        ? workspaceName.trim()
                        : "Workspace name, residential address & occupation"}
                    </p>
                  </div>
                </li>

                <li className="flex items-start gap-3">
                  <CheckCircle2
                    className={`w-4 h-4 shrink-0 mt-0.5 ${
                      isPayoutConfigured
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-muted-foreground/40"
                    }`}
                  />
                  <div>
                    <p className="font-bold text-foreground">
                      03 · Settlement Bank{" "}
                      <span className="text-muted-foreground font-normal">
                        (Optional)
                      </span>
                    </p>
                    <p className="text-muted-foreground mt-0.5">
                      {bankCode
                        ? `${resolveBankName(bankCode)}${
                            trimmedAccountNumber
                              ? ` · ${trimmedAccountNumber}`
                              : ""
                          }`
                        : "Can be added now or later in Payout Settings"}
                    </p>
                  </div>
                </li>
              </ul>

              <div className="pt-4 border-t border-border text-[11px] text-muted-foreground leading-relaxed">
                Your workspace works identically across Web and Mobile—once
                completed here, signing into the PropertyStack mobile app opens
                your portfolio directly.
              </div>
            </div>
          </aside>
        </div>
      </main>
    </div>
  );
}
