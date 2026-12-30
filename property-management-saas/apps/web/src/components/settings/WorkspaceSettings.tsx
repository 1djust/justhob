"use client";

import * as React from "react";
import Link from "next/link";
import {
  Check,
  CheckCircle2,
  ArrowLeft,
  ArrowRight,
  Info,
  Clock,
  AlertCircle,
  UploadCloud,
  Copy,
  Crown,
  Sparkles,
  Eye,
  EyeOff,
  Lock,
  Mail,
  X,
} from "lucide-react";
import { apiFetch, API_BASE_URL } from "@/lib/api";
import { Button } from "../shared/Button";
import { openSignedAsset } from "@/lib/signed-asset";
import { toast } from "sonner";
import { sanitizeUrl } from "@/lib/sanitize-url";
import {
  REALTIME_DOM_EVENT,
  type RealtimeDomEventDetail,
} from "@/components/providers/RealtimeProvider";
import {
  buildDashboardHref,
  isPlainLeftClick,
} from "@/lib/console-navigation";
import { useQueryClient } from "@tanstack/react-query";

interface WorkspaceData {
  id: string;
  name: string;
  plan: string;
  bankCode?: string | null;
  accountNumber?: string | null;
  accountName?: string | null;
  subscriptionExpiresAt?: string | null;
  requireLandlordRenewalApproval?: boolean;
}

interface WorkspaceMemberData {
  id: string;
  workspaceId: string;
  workspace?: WorkspaceData;
  bankCode?: string | null;
  accountNumber?: string | null;
  accountName?: string | null;
}

type BillingCycleOption = "MONTHLY" | "YEARLY";
type PaidPlanKey = "PRO" | "ENTERPRISE";

interface UpgradeRequestData {
  id: string;
  workspaceId: string;
  userId: string;
  proofUrl: string;
  requestedPlan: string;
  billingCycle?: BillingCycleOption | string | null;
  amount?: number | null;
  status: "PENDING" | "APPROVED" | "REJECTED";
  rejectionReason?: string | null;
  dismissedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

interface BillingPlanOption {
  key: PaidPlanKey;
  title: string;
  tagline: string;
  popular?: boolean;
  monthlyPrice: number;
  yearlyPrice: number;
  yearlyOriginalPrice: number;
  yearlyMonthlyEquivalent: number;
  features: string[];
}

const BILLING_PLANS: readonly BillingPlanOption[] = [
  {
    key: "PRO",
    title: "Pro",
    tagline: "For growing managers handling multiple properties",
    popular: true,
    monthlyPrice: 5000,
    yearlyPrice: 54000,
    yearlyOriginalPrice: 60000,
    yearlyMonthlyEquivalent: 4500,
    features: [
      "Up to 10 Properties & 50 Units",
      "Up to 50 Tenants & 3 Landlords",
      "Unlimited Invoices & Maintenance Tickets",
      "Automated Email Notifications",
      "Revenue Charts & Portfolio Analytics",
    ],
  },
  {
    key: "ENTERPRISE",
    title: "Enterprise",
    tagline: "For property companies and large estate portfolios",
    monthlyPrice: 10000,
    yearlyPrice: 108000,
    yearlyOriginalPrice: 120000,
    yearlyMonthlyEquivalent: 9000,
    features: [
      "Unlimited Properties, Units & Tenants",
      "Unlimited Landlords & Co-Owners",
      "Unlimited Invoices & Maintenance Tickets",
      "Full CSV & PDF Financial Data Export",
      "Revenue Analytics & Priority Support",
    ],
  },
] as const;

function formatNaira(amount: number): string {
  return `₦${amount.toLocaleString("en-NG")}`;
}

export type WorkspaceSettingsTab =
  | "general"
  | "profile"
  | "security"
  | "billing";

export interface SettingsUserSummary {
  id: string;
  email: string;
  name?: string | null;
  address?: string | null;
  occupation?: string | null;
}

export function WorkspaceSettings({
  workspaceId,
  initialTab = "general",
  activeTab: controlledTab,
  onTabChange,
  currentSearch = "",
  expectedPlan,
  user,
  onUserUpdated,
}: {
  workspaceId: string;
  initialTab?: WorkspaceSettingsTab;
  activeTab?: WorkspaceSettingsTab;
  onTabChange?: (tab: WorkspaceSettingsTab) => void;
  currentSearch?: string;
  expectedPlan?: string;
  user?: SettingsUserSummary | null;
  onUserUpdated?: () => Promise<void> | void;
}): React.JSX.Element {
  const queryClient = useQueryClient();
  const [internalTab, setInternalTab] =
    React.useState<WorkspaceSettingsTab>(initialTab);
  const activeTab = controlledTab ?? internalTab;
  const selectTab = React.useCallback(
    (nextTab: WorkspaceSettingsTab) => {
      if (controlledTab === undefined) {
        setInternalTab(nextTab);
      }
      onTabChange?.(nextTab);
    },
    [controlledTab, onTabChange],
  );

  // General Settings State
  const [workspaceName, setWorkspaceName] = React.useState("");
  const [requireLandlordRenewalApproval, setRequireLandlordRenewalApproval] =
    React.useState(true);
  const [generalLoading, setGeneralLoading] = React.useState(false);
  const [generalSuccess, setGeneralSuccess] = React.useState(false);

  // Personal Profile State
  const userSyncKey = `${user?.id ?? ""}|${user?.name ?? ""}|${user?.address ?? ""}|${user?.occupation ?? ""}`;
  const [prevUserSyncKey, setPrevUserSyncKey] = React.useState(userSyncKey);
  const [fullName, setFullName] = React.useState(user?.name ?? "");
  const [address, setAddress] = React.useState(user?.address ?? "");
  const [occupation, setOccupation] = React.useState(user?.occupation ?? "");
  const [profileLoading, setProfileLoading] = React.useState(false);
  const [profileSuccess, setProfileSuccess] = React.useState(false);

  if (prevUserSyncKey !== userSyncKey) {
    setPrevUserSyncKey(userSyncKey);
    setFullName(user?.name ?? "");
    setAddress(user?.address ?? "");
    setOccupation(user?.occupation ?? "");
  }

  // Account & Security (Change Password) State
  const [currentPassword, setCurrentPassword] = React.useState("");
  const [newPassword, setNewPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");
  const [showCurrentPassword, setShowCurrentPassword] = React.useState(false);
  const [showNewPassword, setShowNewPassword] = React.useState(false);
  const [passwordLoading, setPasswordLoading] = React.useState(false);
  const [passwordSuccess, setPasswordSuccess] = React.useState(false);

  // Billing / Subscription State
  const [currentPlan, setCurrentPlan] = React.useState("FREE");
  const [hasLoadedWorkspacePlan, setHasLoadedWorkspacePlan] =
    React.useState(false);
  const [subscriptionExpiresAt, setSubscriptionExpiresAt] = React.useState<
    string | null
  >(null);
  const [upgradeRequests, setUpgradeRequests] = React.useState<
    UpgradeRequestData[]
  >([]);
  const [billingCycle, setBillingCycle] =
    React.useState<BillingCycleOption>("YEARLY");
  const [selectedUpgradePlan, setSelectedUpgradePlan] =
    React.useState<PaidPlanKey>("PRO");
  const [billingStep, setBillingStep] = React.useState<"select" | "checkout">(
    "select",
  );
  const [proofUrl, setProofUrl] = React.useState("");
  const [uploadingProof, setUploadingProof] = React.useState(false);
  const [submittingUpgrade, setSubmittingUpgrade] = React.useState(false);
  const [copiedAccount, setCopiedAccount] = React.useState(false);

  const PLATFORM_BANK_DETAILS = {
    bankName: "Zenith Bank",
    accountNumber: "1229088194",
    accountName: "PropertyStack Technologies Ltd",
  };

  const fetchUpgradeRequests = React.useCallback(() => {
    apiFetch(`${API_BASE_URL}/api/workspaces/${workspaceId}/upgrade-requests`, {
      credentials: "include",
    })
      .then((data) => {
        setUpgradeRequests(
          (data.upgradeRequests || []) as UpgradeRequestData[],
        );
      })
      .catch((err) => console.error("Failed to fetch upgrade requests:", err));
  }, [workspaceId]);

  const fetchWorkspaceDetails = React.useCallback(() => {
    apiFetch(`${API_BASE_URL}/api/workspaces`, { credentials: "include" })
      .then((data) => {
        const ws = (data.workspaces as WorkspaceMemberData[] | undefined)?.find(
          (w: WorkspaceMemberData) =>
            w.workspaceId === workspaceId || w.workspace?.id === workspaceId,
        );
        if (ws) {
          const targetWs = ws.workspace;
          const resolvedPlan = targetWs?.plan || "FREE";
          setWorkspaceName(targetWs?.name || "");
          setRequireLandlordRenewalApproval(
            targetWs?.requireLandlordRenewalApproval !== false,
          );
          setCurrentPlan(resolvedPlan);
          setSubscriptionExpiresAt(targetWs?.subscriptionExpiresAt || null);
          setHasLoadedWorkspacePlan(true);
          if (resolvedPlan === "PRO" || resolvedPlan === "ENTERPRISE") {
            setSelectedUpgradePlan("ENTERPRISE");
          }
        }
      })
      .catch((err) => console.error("Failed to fetch workspace details:", err));
  }, [workspaceId]);

  // Load existing workspace & billing data
  React.useEffect(() => {
    fetchWorkspaceDetails();
    fetchUpgradeRequests();
  }, [fetchWorkspaceDetails, fetchUpgradeRequests]);

  // Live Socket.IO updates: refresh workspace plan, expiry, and upgrade requests without page reload
  React.useEffect(() => {
    const handleRealtimeEvent = (evt: Event) => {
      const detail = (evt as CustomEvent<RealtimeDomEventDetail>).detail;
      if (!detail) return;

      const notifType = String(detail.data?.type ?? "");
      const isBillingNotification =
        detail.type === "NOTIFICATION_CREATED" &&
        (notifType.startsWith("UPGRADE_") ||
          notifType.startsWith("SUBSCRIPTION_"));

      if (
        detail.type === "WORKSPACE_UPDATED" ||
        detail.type === "UPGRADE_REQUEST_UPDATED" ||
        detail.type === "RECONNECTED" ||
        detail.type === "TAB_VISIBLE" ||
        isBillingNotification
      ) {
        fetchWorkspaceDetails();
        fetchUpgradeRequests();
        void onUserUpdated?.();
        if (notifType === "UPGRADE_APPROVED") {
          setBillingStep("select");
          setProofUrl("");
        }
      }
    };

    window.addEventListener(REALTIME_DOM_EVENT, handleRealtimeEvent);
    return () => {
      window.removeEventListener(REALTIME_DOM_EVENT, handleRealtimeEvent);
    };
  }, [fetchWorkspaceDetails, fetchUpgradeRequests, onUserUpdated]);

  React.useEffect(() => {
    if (
      hasLoadedWorkspacePlan &&
      expectedPlan &&
      expectedPlan !== currentPlan
    ) {
      void onUserUpdated?.();
    }
  }, [hasLoadedWorkspacePlan, expectedPlan, currentPlan, onUserUpdated]);

  const handleGeneralSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspaceName.trim()) return;
    setGeneralLoading(true);
    setGeneralSuccess(false);
    try {
      await apiFetch(`${API_BASE_URL}/api/workspaces/${workspaceId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: workspaceName.trim(),
          requireLandlordRenewalApproval,
        }),
        credentials: "include",
      });
      setGeneralSuccess(true);
      setTimeout(() => setGeneralSuccess(false), 3000);
      toast.success("Workspace settings saved");
      queryClient.invalidateQueries({
        queryKey: ["expiry-pipeline", workspaceId],
      });
      queryClient.invalidateQueries({
        queryKey: ["workspace-stats", workspaceId],
      });
      fetchWorkspaceDetails();
      await onUserUpdated?.();
    } catch (e) {
      console.error(e);
      toast.error("Failed to update workspace settings");
    } finally {
      setGeneralLoading(false);
    }
  };

  const handleProfileSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!fullName.trim()) {
      toast.error("Full name cannot be empty");
      return;
    }
    if (address.trim().length > 0 && address.trim().length < 3) {
      toast.error("House address must be at least 3 characters");
      return;
    }
    if (occupation.trim().length > 0 && occupation.trim().length < 2) {
      toast.error("Occupation must be at least 2 characters");
      return;
    }

    setProfileLoading(true);
    setProfileSuccess(false);
    try {
      await apiFetch(`${API_BASE_URL}/api/auth/profile`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: fullName.trim(),
          ...(address.trim().length >= 3 && { address: address.trim() }),
          ...(occupation.trim().length >= 2 && {
            occupation: occupation.trim(),
          }),
        }),
        credentials: "include",
      });
      setProfileSuccess(true);
      setTimeout(() => setProfileSuccess(false), 3000);
      toast.success("Personal profile updated successfully");
      await onUserUpdated?.();
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Failed to update personal profile";
      toast.error(msg);
    } finally {
      setProfileLoading(false);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!currentPassword) {
      toast.error("Please enter your current password");
      return;
    }
    if (newPassword.length < 8) {
      toast.error("New password must be at least 8 characters");
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error("New passwords do not match");
      return;
    }

    setPasswordLoading(true);
    setPasswordSuccess(false);
    try {
      await apiFetch(`${API_BASE_URL}/api/auth/change-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword,
          newPassword,
        }),
        credentials: "include",
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordSuccess(true);
      setTimeout(() => setPasswordSuccess(false), 3000);
      toast.success("Password updated successfully");
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Failed to update password";
      toast.error(msg);
    } finally {
      setPasswordLoading(false);
    }
  };

  const handleProofUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadingProof(true);
    try {
      const { signedUrl, publicUrl } = await apiFetch(
        `${API_BASE_URL}/api/uploads/presigned-url`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fileName: file.name, contentType: file.type }),
          credentials: "include",
        },
      );

      await fetch(signedUrl, {
        method: "PUT",
        headers: { "Content-Type": file.type },
        body: file,
      });

      setProofUrl(publicUrl);
      toast.success("Payment proof uploaded successfully");
    } catch (error) {
      console.error("Upload failed", error);
      toast.error("Failed to upload proof document");
    } finally {
      setUploadingProof(false);
    }
  };

  const handleRequestUpgrade = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!proofUrl) {
      toast.error("Please upload your proof of payment first");
      return;
    }

    setSubmittingUpgrade(true);
    try {
      await apiFetch(
        `${API_BASE_URL}/api/workspaces/${workspaceId}/upgrade-requests`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            requestedPlan: selectedUpgradePlan,
            billingCycle,
            proofUrl,
          }),
          credentials: "include",
        },
      );

      toast.success("Upgrade request submitted for verification");
      setProofUrl("");
      setBillingStep("select");
      fetchUpgradeRequests();
    } catch (err: unknown) {
      console.error(err);
      const errMsg =
        (err as Error).message || "Failed to submit upgrade request";
      toast.error(errMsg);
    } finally {
      setSubmittingUpgrade(false);
    }
  };

  const copyToClipboard = () => {
    navigator.clipboard.writeText(PLATFORM_BANK_DETAILS.accountNumber);
    setCopiedAccount(true);
    toast.success("Account number copied");
    setTimeout(() => setCopiedAccount(false), 2000);
  };

  const handleDismissRejectedRequest = async (
    requestId: string,
  ): Promise<void> => {
    const nowIso = new Date().toISOString();
    setUpgradeRequests((prev) =>
      prev.map((item) =>
        item.id === requestId ? { ...item, dismissedAt: nowIso } : item,
      ),
    );
    try {
      await apiFetch(
        `${API_BASE_URL}/api/workspaces/${workspaceId}/upgrade-requests/${requestId}/dismiss`,
        {
          method: "PATCH",
          credentials: "include",
        },
      );
      toast.success("Declined upgrade notice dismissed");
    } catch (err: unknown) {
      console.error("Failed to dismiss declined upgrade banner:", err);
      toast.error("Failed to dismiss notice. Please try again.");
      fetchUpgradeRequests();
    }
  };

  const pendingRequest = upgradeRequests.find((r) => r.status === "PENDING");
  const latestRequest = upgradeRequests[0];
  const rejectedRequest =
    latestRequest?.status === "REJECTED" && !latestRequest.dismissedAt
      ? latestRequest
      : undefined;

  return (
    <div className="animate-in fade-in slide-in-from-bottom-4 duration-700 mt-10">
      <div className="max-w-3xl">
        {/* Navigation Tabs */}
        <div className="flex overflow-x-auto border-b border-zinc-200 dark:border-zinc-800 mb-8">
          <Link
            href={buildDashboardHref("settings", "general", currentSearch)}
            prefetch={false}
            aria-current={activeTab === "general" ? "page" : undefined}
            onClick={(e) => {
              if (isPlainLeftClick(e)) {
                e.preventDefault();
                selectTab("general");
              }
            }}
            className={`pb-4 px-5 text-sm font-bold whitespace-nowrap transition-all border-b-2 ${
              activeTab === "general"
                ? "border-primary text-zinc-900 dark:text-white"
                : "border-transparent text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
            }`}
          >
            General Settings
          </Link>
          <Link
            href={buildDashboardHref("settings", "profile", currentSearch)}
            prefetch={false}
            aria-current={activeTab === "profile" ? "page" : undefined}
            onClick={(e) => {
              if (isPlainLeftClick(e)) {
                e.preventDefault();
                selectTab("profile");
              }
            }}
            className={`pb-4 px-5 text-sm font-bold whitespace-nowrap transition-all border-b-2 ${
              activeTab === "profile"
                ? "border-primary text-zinc-900 dark:text-white"
                : "border-transparent text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
            }`}
          >
            Personal Profile
          </Link>
          <Link
            href={buildDashboardHref("settings", "security", currentSearch)}
            prefetch={false}
            aria-current={activeTab === "security" ? "page" : undefined}
            onClick={(e) => {
              if (isPlainLeftClick(e)) {
                e.preventDefault();
                selectTab("security");
              }
            }}
            className={`pb-4 px-5 text-sm font-bold whitespace-nowrap transition-all border-b-2 ${
              activeTab === "security"
                ? "border-primary text-zinc-900 dark:text-white"
                : "border-transparent text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
            }`}
          >
            Account &amp; Security
          </Link>
          <Link
            href={buildDashboardHref("settings", "billing", currentSearch)}
            prefetch={false}
            aria-current={activeTab === "billing" ? "page" : undefined}
            onClick={(e) => {
              if (isPlainLeftClick(e)) {
                e.preventDefault();
                selectTab("billing");
              }
            }}
            className={`pb-4 px-5 text-sm font-bold whitespace-nowrap transition-all border-b-2 ${
              activeTab === "billing"
                ? "border-primary text-zinc-900 dark:text-white"
                : "border-transparent text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
            }`}
          >
            Billing &amp; Subscriptions
          </Link>
        </div>

        {activeTab === "general" && (
          <div>
            <div className="mb-10">
              <h3 className="text-3xl font-bold tracking-tight bg-gradient-to-r from-zinc-900 to-zinc-500 dark:from-zinc-50 dark:to-zinc-400 bg-clip-text text-transparent">
                General Settings
              </h3>
              <p className="text-sm text-zinc-500 mt-2 font-medium">
                Manage your workspace identity and profile.
              </p>
            </div>

            <div className="relative group">
              <div className="absolute -inset-1 bg-gradient-to-r from-zinc-100 to-zinc-50 dark:from-zinc-900 dark:to-zinc-950 rounded-[3rem] blur-xl opacity-25 group-hover:opacity-50 transition duration-1000 group-hover:duration-200"></div>

              <form
                onSubmit={handleGeneralSubmit}
                className="relative p-10 border border-zinc-200 dark:border-zinc-800 rounded-[2.5rem] bg-white dark:bg-zinc-950 shadow-sm space-y-10"
              >
                <div className="space-y-2">
                  <label className="text-[10px] font-black text-zinc-400 uppercase tracking-widest ml-1">
                    Workspace Name
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Enter workspace name"
                    value={workspaceName}
                    onChange={(e) => setWorkspaceName(e.target.value)}
                    className="w-full px-5 py-4 border border-zinc-200 dark:border-zinc-800 rounded-2xl bg-zinc-50/50 dark:bg-zinc-900/30 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-100 transition-all font-bold placeholder:font-normal text-foreground"
                  />
                </div>

                <div className="flex items-start justify-between gap-6 p-5 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/30">
                  <div className="space-y-1">
                    <p className="text-sm font-bold text-foreground">
                      Require Landlord Approval for Lease Renewals
                    </p>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      When enabled, proposed renewal rent and terms are routed
                      to the assigned landlord for approval before the tenant
                      receives the offer. Disable only if your agency holds a
                      full renewal mandate.
                    </p>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer shrink-0 mt-0.5">
                    <input
                      type="checkbox"
                      checked={requireLandlordRenewalApproval}
                      onChange={(e) =>
                        setRequireLandlordRenewalApproval(e.target.checked)
                      }
                      className="sr-only peer"
                    />
                    <div className="w-11 h-6 bg-zinc-200 peer-focus:outline-none rounded-full peer dark:bg-zinc-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#0066FF]" />
                  </label>
                </div>

                <div className="flex items-center justify-between pt-4">
                  <div className="flex items-center gap-2">
                    {generalSuccess && (
                      <div className="animate-in fade-in slide-in-from-left-2 flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-50 text-emerald-600 border border-emerald-100 dark:bg-emerald-950/20 dark:text-emerald-400 dark:border-emerald-900/50 text-[10px] font-black uppercase tracking-widest">
                        <CheckCircle2 className="w-3 h-3" /> Saved successfully
                      </div>
                    )}
                  </div>

                  <Button
                    type="submit"
                    disabled={generalLoading || !workspaceName.trim()}
                    isLoading={generalLoading}
                    variant="primary"
                    size="lg"
                    className="group flex items-center gap-3 text-xs font-black uppercase tracking-[0.2em]"
                  >
                    {generalLoading ? (
                      "Saving..."
                    ) : (
                      <>
                        Save Changes
                        <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                      </>
                    )}
                  </Button>
                </div>
              </form>
            </div>
          </div>
        )}

        {activeTab === "profile" && (
          <div>
            <div className="mb-10">
              <h3 className="text-3xl font-bold tracking-tight bg-gradient-to-r from-zinc-900 to-zinc-500 dark:from-zinc-50 dark:to-zinc-400 bg-clip-text text-transparent">
                Personal Profile
              </h3>
              <p className="text-sm text-zinc-500 mt-2 font-medium">
                Manage your personal account details used on lease agreements and
                official communications.
              </p>
            </div>

            <form
              onSubmit={handleProfileSubmit}
              className="relative p-10 border border-zinc-200 dark:border-zinc-800 rounded-[2.5rem] bg-white dark:bg-zinc-950 shadow-sm space-y-7"
            >
              <div className="space-y-2">
                <label className="text-[10px] font-black text-zinc-400 uppercase tracking-widest ml-1">
                  Verified Email Address
                </label>
                <div className="flex items-center justify-between px-5 py-4 border border-zinc-200 dark:border-zinc-800 rounded-2xl bg-zinc-50 dark:bg-zinc-900/50">
                  <div className="flex items-center gap-3 min-w-0">
                    <Mail className="w-4 h-4 text-zinc-400 shrink-0" />
                    <span className="text-sm font-bold text-foreground truncate">
                      {user?.email || "—"}
                    </span>
                  </div>
                  <span className="px-2.5 py-1 rounded-md text-[10px] font-bold uppercase tracking-wider bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-400 dark:border-emerald-800/60">
                    Verified
                  </span>
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-[10px] font-black text-zinc-400 uppercase tracking-widest ml-1">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="Enter your full legal name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full px-5 py-4 border border-zinc-200 dark:border-zinc-800 rounded-2xl bg-zinc-50/50 dark:bg-zinc-900/30 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-100 transition-all font-bold placeholder:font-normal text-foreground"
                />
              </div>

              <div className="grid gap-6 md:grid-cols-2">
                <div className="space-y-2">
                  <label className="text-[10px] font-black text-zinc-400 uppercase tracking-widest ml-1">
                    Current House Address
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 15 Admiralty Way, Lekki, Lagos"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    className="w-full px-5 py-4 border border-zinc-200 dark:border-zinc-800 rounded-2xl bg-zinc-50/50 dark:bg-zinc-900/30 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-100 transition-all font-bold placeholder:font-normal text-foreground"
                  />
                </div>

                <div className="space-y-2">
                  <label className="text-[10px] font-black text-zinc-400 uppercase tracking-widest ml-1">
                    Occupation
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Property Manager, Estate Surveyor"
                    value={occupation}
                    onChange={(e) => setOccupation(e.target.value)}
                    className="w-full px-5 py-4 border border-zinc-200 dark:border-zinc-800 rounded-2xl bg-zinc-50/50 dark:bg-zinc-900/30 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-100 transition-all font-bold placeholder:font-normal text-foreground"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-3">
                <div>
                  {profileSuccess && (
                    <div className="animate-in fade-in flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-50 text-emerald-600 border border-emerald-100 dark:bg-emerald-950/20 dark:text-emerald-400 dark:border-emerald-900/50 text-[10px] font-black uppercase tracking-widest">
                      <CheckCircle2 className="w-3 h-3" /> Profile saved
                    </div>
                  )}
                </div>

                <Button
                  type="submit"
                  disabled={profileLoading || !fullName.trim()}
                  isLoading={profileLoading}
                  variant="primary"
                  size="lg"
                  className="group flex items-center gap-3 text-xs font-black uppercase tracking-[0.2em]"
                >
                  {profileLoading ? (
                    "Saving..."
                  ) : (
                    <>
                      Save Personal Details
                      <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                    </>
                  )}
                </Button>
              </div>
            </form>
          </div>
        )}

        {activeTab === "security" && (
          <div>
            <div className="mb-10">
              <h3 className="text-3xl font-bold tracking-tight bg-gradient-to-r from-zinc-900 to-zinc-500 dark:from-zinc-50 dark:to-zinc-400 bg-clip-text text-transparent">
                Account &amp; Security
              </h3>
              <p className="text-sm text-zinc-500 mt-2 font-medium">
                Update your PropertyStack login password. This syncs across Web
                and Mobile.
              </p>
            </div>

            <form
              onSubmit={handlePasswordSubmit}
              className="relative p-10 border border-zinc-200 dark:border-zinc-800 rounded-[2.5rem] bg-white dark:bg-zinc-950 shadow-sm space-y-7"
            >
              <div className="space-y-2">
                <label className="text-[10px] font-black text-zinc-400 uppercase tracking-widest ml-1">
                  Current Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-zinc-400 absolute left-5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type={showCurrentPassword ? "text" : "password"}
                    required
                    placeholder="Enter your current password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="w-full pl-12 pr-12 py-4 border border-zinc-200 dark:border-zinc-800 rounded-2xl bg-zinc-50/50 dark:bg-zinc-900/30 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-100 transition-all font-bold placeholder:font-normal text-foreground"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrentPassword((v) => !v)}
                    aria-label={
                      showCurrentPassword
                        ? "Hide current password"
                        : "Show current password"
                    }
                    className="absolute right-4 top-1/2 -translate-y-1/2 p-1 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 cursor-pointer"
                  >
                    {showCurrentPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <div className="grid gap-6 md:grid-cols-2">
                <div className="space-y-2">
                  <label className="text-[10px] font-black text-zinc-400 uppercase tracking-widest ml-1">
                    New Password
                  </label>
                  <div className="relative">
                    <input
                      type={showNewPassword ? "text" : "password"}
                      required
                      minLength={8}
                      placeholder="Min 8 chars, upper/lower/digit/symbol"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="w-full pl-5 pr-12 py-4 border border-zinc-200 dark:border-zinc-800 rounded-2xl bg-zinc-50/50 dark:bg-zinc-900/30 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-100 transition-all font-bold placeholder:font-normal text-foreground"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword((v) => !v)}
                      aria-label={
                        showNewPassword
                          ? "Hide new password"
                          : "Show new password"
                      }
                      className="absolute right-4 top-1/2 -translate-y-1/2 p-1 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 cursor-pointer"
                    >
                      {showNewPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="text-[10px] font-black text-zinc-400 uppercase tracking-widest ml-1">
                    Confirm New Password
                  </label>
                  <input
                    type={showNewPassword ? "text" : "password"}
                    required
                    minLength={8}
                    placeholder="Re-enter new password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full px-5 py-4 border border-zinc-200 dark:border-zinc-800 rounded-2xl bg-zinc-50/50 dark:bg-zinc-900/30 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-100 transition-all font-bold placeholder:font-normal text-foreground"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-3">
                <div>
                  {passwordSuccess && (
                    <div className="animate-in fade-in flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-50 text-emerald-600 border border-emerald-100 dark:bg-emerald-950/20 dark:text-emerald-400 dark:border-emerald-900/50 text-[10px] font-black uppercase tracking-widest">
                      <CheckCircle2 className="w-3 h-3" /> Password updated
                    </div>
                  )}
                </div>

                <Button
                  type="submit"
                  disabled={
                    passwordLoading ||
                    !currentPassword ||
                    newPassword.length < 8 ||
                    !confirmPassword
                  }
                  isLoading={passwordLoading}
                  variant="primary"
                  size="lg"
                  className="group flex items-center gap-3 text-xs font-black uppercase tracking-[0.2em]"
                >
                  {passwordLoading ? (
                    "Updating..."
                  ) : (
                    <>
                      Update Password
                      <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                    </>
                  )}
                </Button>
              </div>
            </form>
          </div>
        )}

        {activeTab === "billing" && (
          <div className="space-y-8">
            <div className="mb-6">
              <h3 className="text-3xl font-bold tracking-tight bg-gradient-to-r from-zinc-900 to-zinc-500 dark:from-zinc-50 dark:to-zinc-400 bg-clip-text text-transparent">
                Billing & Subscription
              </h3>
              <p className="text-sm text-zinc-500 mt-2 font-medium">
                Scale your property portfolio with transparent Monthly or Yearly
                billing (save 10% annually).
              </p>
            </div>

            {/* Warm Champagne-Gold Upgrade Callout for FREE Workspaces */}
            {currentPlan === "FREE" && !pendingRequest && (
              <div className="p-6 rounded-2xl border border-amber-300/80 dark:border-amber-700/50 bg-gradient-to-br from-amber-50 via-amber-50/90 to-yellow-50/70 dark:from-amber-950/35 dark:via-amber-950/20 dark:to-zinc-950 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
                <div className="flex items-start gap-4">
                  <div className="w-12 h-12 rounded-2xl bg-amber-400/20 dark:bg-amber-500/15 border border-amber-400/40 flex items-center justify-center shrink-0 text-amber-700 dark:text-amber-300">
                    <Crown className="w-6 h-6" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <h4 className="text-lg font-extrabold text-amber-950 dark:text-amber-100 tracking-tight">
                        Upgrade Your Workspace
                      </h4>
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-900/10 dark:bg-amber-400/15 text-amber-900 dark:text-amber-200">
                        Currently on Free Plan
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm font-medium text-amber-900/80 dark:text-amber-200/80 mt-1 leading-relaxed">
                      More properties. More power. Subscribe now to unlock
                      multi-property portfolios, automated email alerts, and
                      revenue analytics.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Active Paid Plan Status Card (PRO / ENTERPRISE) */}
            {currentPlan !== "FREE" && (
              <div className="p-7 border border-zinc-200 dark:border-zinc-800 rounded-3xl bg-white dark:bg-zinc-950 flex flex-col sm:flex-row justify-between sm:items-center gap-4 shadow-sm">
                <div className="space-y-1.5">
                  <p className="text-[10px] font-black text-zinc-400 uppercase tracking-widest">
                    Active Workspace Subscription
                  </p>
                  <div className="flex items-center gap-3">
                    <h4 className="text-2xl font-black text-foreground tracking-tight uppercase">
                      {currentPlan} PLAN
                    </h4>
                    <span className="px-2.5 py-0.5 rounded-lg text-[10px] font-black tracking-widest bg-[#0066FF] text-white uppercase shadow-sm flex items-center gap-1">
                      <Sparkles className="w-3 h-3" /> ACTIVE
                    </span>
                  </div>
                  {subscriptionExpiresAt && (
                    <p className="text-xs font-bold text-zinc-500 dark:text-zinc-400">
                      Valid through{" "}
                      {new Date(subscriptionExpiresAt).toLocaleDateString()}
                    </p>
                  )}
                </div>
                {currentPlan === "ENTERPRISE" && (
                  <span className="px-3.5 py-1.5 rounded-xl bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20 text-xs font-bold">
                    Top Tier · Unlimited Portfolio Unlocked
                  </span>
                )}
              </div>
            )}

            {/* Upgrade pending banner */}
            {pendingRequest && (
              <div className="p-6 border border-amber-200 dark:border-amber-900/50 bg-amber-50/50 dark:bg-amber-950/10 rounded-2xl flex items-start gap-4 animate-in fade-in slide-in-from-top-4 duration-300">
                <div className="p-2 bg-amber-100 dark:bg-amber-950 rounded-xl text-amber-600 dark:text-amber-400">
                  <Clock className="w-5 h-5 animate-pulse" />
                </div>
                <div className="flex-1 min-w-0">
                  <h4 className="text-sm font-bold text-amber-800 dark:text-amber-400">
                    Upgrade Verification Pending
                  </h4>
                  <p className="text-xs font-medium text-amber-700 dark:text-amber-400/90 mt-1">
                    Your request to upgrade to{" "}
                    <strong className="uppercase">
                      {pendingRequest.requestedPlan}
                    </strong>{" "}
                    (
                    {pendingRequest.billingCycle === "MONTHLY"
                      ? "Monthly Billing"
                      : "Yearly Billing"}
                    {typeof pendingRequest.amount === "number"
                      ? ` · ${formatNaira(pendingRequest.amount)}`
                      : ""}
                    ) is under review. Our team will verify your payment receipt
                    shortly.
                  </p>
                  <p className="text-[10px] text-amber-500 mt-2 font-semibold">
                    Submitted:{" "}
                    {new Date(pendingRequest.createdAt).toLocaleDateString()}
                  </p>
                </div>
              </div>
            )}

            {/* Upgrade rejected banner */}
            {rejectedRequest && !pendingRequest && (
              <div className="p-6 border border-rose-200 dark:border-rose-900/50 bg-rose-50/50 dark:bg-rose-950/10 rounded-2xl flex items-start gap-4 animate-in fade-in slide-in-from-top-4 duration-300">
                <div className="p-2 bg-rose-100 dark:bg-rose-950 rounded-xl text-rose-600 dark:text-rose-400">
                  <AlertCircle className="w-5 h-5" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-start justify-between gap-3">
                    <h4 className="text-sm font-bold text-rose-800 dark:text-rose-400">
                      Upgrade Request Declined
                    </h4>
                    <button
                      type="button"
                      onClick={() =>
                        void handleDismissRejectedRequest(rejectedRequest.id)
                      }
                      aria-label="Dismiss declined upgrade banner"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/60 transition-colors cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Dismiss</span>
                    </button>
                  </div>
                  <p className="text-xs font-medium text-rose-600 dark:text-rose-500 mt-1">
                    Your previous request to upgrade to{" "}
                    <strong className="uppercase">
                      {rejectedRequest.requestedPlan}
                    </strong>{" "}
                    was declined.
                  </p>
                  <div className="p-3 bg-white dark:bg-zinc-900/50 rounded-xl mt-3 border border-rose-100 dark:border-rose-900/30">
                    <p className="text-xs font-bold text-rose-700 dark:text-rose-400">
                      Reason:{" "}
                      {rejectedRequest.rejectionReason ||
                        "No explanation provided"}
                    </p>
                  </div>
                  <p className="text-xs font-medium text-rose-600 dark:text-rose-500 mt-3">
                    Select a plan below and upload an updated payment receipt to
                    resubmit.
                  </p>
                </div>
              </div>
            )}

            {/* 2-Step Plan Selection & Bank Transfer Checkout (Upgrades + Early Renewals) */}
            {!pendingRequest && (
              <>
                {billingStep === "select" ? (
                  <div className="space-y-6 animate-in fade-in duration-300">
                    {/* Header + Monthly / Yearly (Save 10%) Toggle */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div>
                        <h4 className="text-xl font-extrabold text-zinc-900 dark:text-white tracking-tight">
                          {currentPlan === "FREE" ? "Choose Your " : "Renew or Upgrade "}
                          <span className="text-[#0066FF]">Plan</span>
                        </h4>
                        <p className="text-xs text-zinc-500 dark:text-zinc-400 font-medium mt-0.5">
                          {currentPlan === "FREE"
                            ? "Switch between flexible monthly billing or save 10% with annual billing."
                            : "Renewing your current tier early stacks new validity directly onto your expiry date."}
                        </p>
                      </div>

                      <div
                        role="tablist"
                        aria-label="Billing interval"
                        className="inline-flex p-1.5 rounded-2xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 self-start sm:self-auto"
                      >
                        <button
                          type="button"
                          onClick={() => setBillingCycle("MONTHLY")}
                          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                            billingCycle === "MONTHLY"
                              ? "bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-sm"
                              : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
                          }`}
                        >
                          Monthly Billing
                        </button>
                        <button
                          type="button"
                          onClick={() => setBillingCycle("YEARLY")}
                          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                            billingCycle === "YEARLY"
                              ? "bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-sm"
                              : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
                          }`}
                        >
                          <span>Yearly Billing</span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25">
                            Save 10%
                          </span>
                        </button>
                      </div>
                    </div>

                    {/* Pro & Enterprise Plan Cards */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      {BILLING_PLANS.map((plan) => {
                        const isCurrentTier = currentPlan === plan.key;
                        const isLowerTier =
                          currentPlan === "ENTERPRISE" && plan.key === "PRO";
                        const isSelected = selectedUpgradePlan === plan.key;
                        const isYearly = billingCycle === "YEARLY";
                        const activePrice = isYearly
                          ? plan.yearlyPrice
                          : plan.monthlyPrice;
                        const isPro = plan.key === "PRO";

                        return (
                          <div
                            key={plan.key}
                            onClick={() => {
                              if (!isLowerTier) {
                                setSelectedUpgradePlan(plan.key);
                              }
                            }}
                            className={`rounded-3xl border-2 transition-all overflow-hidden flex flex-col ${
                              isLowerTier
                                ? "border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 opacity-65 cursor-not-allowed"
                                : isSelected
                                  ? "border-[#0066FF] bg-white dark:bg-zinc-950 shadow-xl shadow-[#0066FF]/10 cursor-pointer"
                                  : "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 hover:border-zinc-300 dark:hover:border-zinc-700 cursor-pointer"
                            }`}
                          >
                            {/* Top Styled Header Band (inspired by reference, styled in Brand Cobalt & Brand Navy) */}
                            <div
                              className={`px-6 py-4 flex items-center justify-between ${
                                isSelected
                                  ? isPro
                                    ? "bg-[#0066FF] text-white"
                                    : "bg-[#0A192F] text-white"
                                  : "bg-zinc-100 dark:bg-zinc-900 text-zinc-900 dark:text-white"
                              }`}
                            >
                              <div>
                                <span className="text-base font-extrabold tracking-tight">
                                  {plan.title}{" "}
                                  {isYearly ? "Annually" : "Monthly"}
                                </span>
                                <p
                                  className={`text-[11px] font-medium mt-0.5 ${
                                    isSelected
                                      ? "text-white/80"
                                      : "text-zinc-500 dark:text-zinc-400"
                                  }`}
                                >
                                  {plan.tagline}
                                </p>
                              </div>
                              {isCurrentTier ? (
                                <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-zinc-900/10 dark:bg-white/10">
                                  Current Plan
                                </span>
                              ) : plan.popular ? (
                                <span
                                  className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider ${
                                    isSelected
                                      ? "bg-white/20 text-white"
                                      : "bg-[#0066FF]/10 text-[#0066FF]"
                                  }`}
                                >
                                  Most Popular
                                </span>
                              ) : (
                                <span
                                  className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider ${
                                    isSelected
                                      ? "bg-white/15 text-white"
                                      : "bg-zinc-200/80 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300"
                                  }`}
                                >
                                  Unlimited
                                </span>
                              )}
                            </div>

                            <div className="p-6 flex-1 flex flex-col">
                              {/* Price + Strikethrough + Save 10% Pill */}
                              <div className="pb-5 border-b border-zinc-100 dark:border-zinc-800/80">
                                <div className="flex items-baseline gap-2.5 flex-wrap">
                                  <span className="text-3xl font-black tracking-tight text-zinc-900 dark:text-white">
                                    {formatNaira(activePrice)}
                                  </span>
                                  <span className="text-xs font-bold text-zinc-500">
                                    /{isYearly ? "yr" : "mo"}
                                  </span>
                                  {isYearly && (
                                    <>
                                      <span className="text-base font-bold text-zinc-400 line-through">
                                        {formatNaira(plan.yearlyOriginalPrice)}
                                      </span>
                                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25">
                                        10% OFF
                                      </span>
                                    </>
                                  )}
                                </div>
                                <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 mt-1.5 min-h-[18px]">
                                  {isYearly
                                    ? `${formatNaira(plan.yearlyMonthlyEquivalent)}/mo equivalent — Save ${formatNaira(plan.yearlyOriginalPrice - plan.yearlyPrice)}/yr`
                                    : "Billed monthly · Switch to yearly anytime for 10% off"}
                                </p>
                              </div>

                              {/* Feature Checkmarks */}
                              <ul className="space-y-3 py-5 flex-1">
                                {plan.features.map((feature) => (
                                  <li
                                    key={feature}
                                    className="flex items-start gap-2.5 text-xs font-semibold text-zinc-700 dark:text-zinc-300"
                                  >
                                    <Check className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                                    <span>{feature}</span>
                                  </li>
                                ))}
                              </ul>

                              {!isLowerTier && (
                                <div
                                  className={`mt-2 py-2.5 px-4 rounded-xl text-center text-xs font-extrabold transition-colors ${
                                    isSelected
                                      ? "bg-[#0066FF]/10 text-[#0066FF]"
                                      : "bg-zinc-100 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400"
                                  }`}
                                >
                                  {isCurrentTier
                                    ? isSelected
                                      ? "Selected for Early Renewal"
                                      : "Select to Renew Early"
                                    : isSelected
                                      ? "Selected Plan"
                                      : "Select Plan"}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Primary Continue CTA */}
                    {(() => {
                      const chosenPlan =
                        BILLING_PLANS.find(
                          (p) => p.key === selectedUpgradePlan,
                        ) ?? BILLING_PLANS[0];
                      const chosenAmount =
                        billingCycle === "YEARLY"
                          ? chosenPlan.yearlyPrice
                          : chosenPlan.monthlyPrice;
                      const isRenewal = currentPlan === chosenPlan.key;
                      return (
                        <Button
                          type="button"
                          onClick={() => setBillingStep("checkout")}
                          disabled={
                            currentPlan === "ENTERPRISE" &&
                            chosenPlan.key === "PRO"
                          }
                          variant="primary"
                          size="lg"
                          className="w-full py-4 text-xs font-black uppercase tracking-widest bg-[#0066FF] hover:bg-[#0052CC] text-white shadow-lg shadow-[#0066FF]/20 flex items-center justify-center gap-2"
                        >
                          <span>
                            {isRenewal ? "Renew" : "Continue with"}{" "}
                            {chosenPlan.title} ·{" "}
                            {billingCycle === "YEARLY" ? "Yearly" : "Monthly"} (
                            {formatNaira(chosenAmount)})
                          </span>
                          <ArrowRight className="w-4 h-4" />
                        </Button>
                      );
                    })()}
                  </div>
                ) : (
                  /* STEP 2: Bank Transfer & Receipt Upload */
                  (() => {
                    const chosenPlan =
                      BILLING_PLANS.find(
                        (p) => p.key === selectedUpgradePlan,
                      ) ?? BILLING_PLANS[0];
                    const chosenAmount =
                      billingCycle === "YEARLY"
                        ? chosenPlan.yearlyPrice
                        : chosenPlan.monthlyPrice;

                    return (
                      <div className="space-y-6 animate-in fade-in duration-300">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800">
                          <button
                            type="button"
                            onClick={() => setBillingStep("select")}
                            className="inline-flex items-center gap-2 text-xs font-extrabold text-zinc-600 dark:text-zinc-300 hover:text-[#0066FF] transition-colors cursor-pointer self-start"
                          >
                            <ArrowLeft className="w-4 h-4" />
                            Change Plan or Billing Cycle
                          </button>
                          <div className="flex items-center gap-2.5 flex-wrap">
                            <span className="px-2.5 py-1 rounded-lg text-[11px] font-black uppercase bg-[#0066FF]/10 text-[#0066FF]">
                              {chosenPlan.title} ·{" "}
                              {billingCycle === "YEARLY"
                                ? "Yearly (Save 10%)"
                                : "Monthly"}
                            </span>
                            <span className="text-sm font-black text-zinc-900 dark:text-white">
                              Amount Due: {formatNaira(chosenAmount)}
                            </span>
                          </div>
                        </div>

                        <div className="grid gap-8 md:grid-cols-5">
                          {/* Manual Bank details */}
                          <div className="md:col-span-2 space-y-4">
                            <h4 className="text-xs font-black uppercase text-zinc-400 tracking-wider">
                              1. Transfer Subscription Fee
                            </h4>
                            <div className="p-6 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/30 space-y-4 relative overflow-hidden">
                              <div className="pb-3 border-b border-zinc-200/70 dark:border-zinc-800">
                                <span className="text-[9px] font-black text-zinc-400 uppercase tracking-wider block">
                                  Exact Amount to Transfer
                                </span>
                                <strong className="text-xl font-black text-[#0066FF] block mt-0.5">
                                  {formatNaira(chosenAmount)}
                                </strong>
                              </div>
                              <div>
                                <span className="text-[9px] font-black text-zinc-400 uppercase tracking-wider block">
                                  Financial Institution
                                </span>
                                <strong className="text-sm font-bold text-foreground block mt-0.5">
                                  {PLATFORM_BANK_DETAILS.bankName}
                                </strong>
                              </div>
                              <div>
                                <span className="text-[9px] font-black text-zinc-400 uppercase tracking-wider block">
                                  Account Number
                                </span>
                                <div className="flex items-center justify-between gap-2 mt-0.5">
                                  <strong className="text-base font-black text-[#0066FF] tracking-widest block">
                                    {PLATFORM_BANK_DETAILS.accountNumber}
                                  </strong>
                                  <button
                                    type="button"
                                    onClick={copyToClipboard}
                                    className="p-1.5 hover:bg-zinc-200 dark:hover:bg-zinc-800 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 rounded-lg transition-colors cursor-pointer"
                                    title="Copy account number"
                                  >
                                    {copiedAccount ? (
                                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                                    ) : (
                                      <Copy className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                </div>
                              </div>
                              <div>
                                <span className="text-[9px] font-black text-zinc-400 uppercase tracking-wider block">
                                  Beneficiary Name
                                </span>
                                <strong className="text-xs font-bold text-foreground block mt-0.5">
                                  {PLATFORM_BANK_DETAILS.accountName}
                                </strong>
                              </div>
                            </div>

                            <div className="p-4 rounded-xl bg-zinc-100 dark:bg-zinc-900 text-[11px] font-medium text-zinc-500 leading-relaxed border border-zinc-200/50 dark:border-zinc-800/50">
                              <Info className="w-3.5 h-3.5 inline mr-1 text-zinc-400 -translate-y-0.5" />
                              Transfer {formatNaira(chosenAmount)} to the
                              PropertyStack account above, then upload your
                              transfer receipt to activate your{" "}
                              {billingCycle === "YEARLY"
                                ? "12-month"
                                : "1-month"}{" "}
                              {chosenPlan.title} subscription.
                            </div>
                          </div>

                          {/* Upload proof form */}
                          <form
                            onSubmit={handleRequestUpgrade}
                            className="md:col-span-3 p-8 border border-zinc-200 dark:border-zinc-800 rounded-[2rem] bg-white dark:bg-zinc-950 space-y-6"
                          >
                            <h4 className="text-xs font-black uppercase text-zinc-400 tracking-wider">
                              2. Upload Payment Receipt
                            </h4>

                            <div className="space-y-2">
                              <label className="text-[10px] font-black text-zinc-400 uppercase tracking-widest">
                                Proof of Payment (Image / PDF)
                              </label>
                              <div className="relative border-2 border-dashed border-zinc-200 dark:border-zinc-800 rounded-2xl p-6 bg-zinc-50/50 dark:bg-zinc-900/20 text-center hover:bg-zinc-100/50 dark:hover:bg-zinc-900/40 transition-colors group">
                                <input
                                  type="file"
                                  accept="image/*,application/pdf"
                                  onChange={handleProofUpload}
                                  disabled={uploadingProof || submittingUpgrade}
                                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
                                />
                                {uploadingProof ? (
                                  <div className="flex flex-col items-center gap-2 py-4">
                                    <div className="w-6 h-6 border-2 border-[#0066FF]/30 border-t-[#0066FF] rounded-full animate-spin" />
                                    <p className="text-xs font-semibold text-zinc-500">
                                      Uploading proof...
                                    </p>
                                  </div>
                                ) : proofUrl ? (
                                  <div className="flex flex-col items-center gap-2">
                                    <div className="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-950/50 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
                                      <CheckCircle2 className="w-5 h-5" />
                                    </div>
                                    <p className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                                      Proof Attached Successfully
                                    </p>
                                    <a
                                      href={sanitizeUrl(proofUrl)}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="text-[10px] text-zinc-500 underline hover:text-zinc-600 font-semibold pointer-events-auto"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        e.preventDefault();
                                        void openSignedAsset(proofUrl);
                                      }}
                                    >
                                      Preview Receipt
                                    </a>
                                  </div>
                                ) : (
                                  <div className="flex flex-col items-center gap-2 py-4">
                                    <UploadCloud className="w-8 h-8 text-zinc-400 group-hover:scale-110 transition-transform duration-200" />
                                    <p className="text-xs font-bold text-zinc-500">
                                      Click or drag payment receipt here
                                    </p>
                                    <span className="text-[10px] text-zinc-400 font-medium">
                                      JPEG, PNG, or PDF files supported
                                    </span>
                                  </div>
                                )}
                              </div>
                            </div>

                            <Button
                              type="submit"
                              disabled={
                                !proofUrl || submittingUpgrade || uploadingProof
                              }
                              isLoading={submittingUpgrade}
                              variant="primary"
                              size="lg"
                              className="w-full text-xs font-black uppercase tracking-widest bg-[#0066FF] hover:bg-[#0052CC] text-white shadow-lg shadow-[#0066FF]/20"
                            >
                              {submittingUpgrade
                                ? "Submitting Request..."
                                : `Submit ${chosenPlan.title} (${billingCycle === "YEARLY" ? "Yearly" : "Monthly"}) Request`}
                            </Button>
                          </form>
                        </div>
                      </div>
                    );
                  })()
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
