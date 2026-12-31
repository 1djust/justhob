"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, useSearchParams, useRouter } from "next/navigation";
import { toast } from "sonner";
import { ThemeToggle } from "@/components/ThemeToggle";
import { apiFetch, API_BASE_URL } from "@/lib/api";
import { useSignedAssetUrl } from "@/lib/signed-asset";
import { calendarDaysRemaining, formatLeaseCountdown } from "@/lib/lease-dates";
import { TenantSettingsModal } from "@/components/tenants/TenantSettingsModal";
import {
  Building2,
  CalendarClock,
  CreditCard,
  Plus,
  Send,
  CheckCircle2,
  AlertCircle,
  Clock,
  ChevronDown,
  ArrowLeft,
  ArrowUpRight,
  Mail,
  Phone,
  Check,
  Activity,
  Wrench,
  X,
} from "lucide-react";

interface Payment {
  id: string;
  amount: number;
  dueDate: string;
  paidDate?: string | null;
  status: "PENDING" | "PAID" | "OVERDUE" | "UNDER_REVIEW" | "PARTIALLY_PAID";
  note?: string | null;
  amountPaid?: number | null;
  rejectionReason?: string | null;
}

interface RenewalOffer {
  id: string;
  leaseId: string;
  newRent: number;
  newStartDate: string;
  newEndDate: string;
  terms: string | null;
  status: string;
  sentAt: string;
  respondedAt?: string | null;
  landlordApprovedAt?: string | null;
  landlordRejectionReason?: string | null;
}

interface MaintenanceRequest {
  id: string;
  description: string;
  status: string;
  priority: string;
  createdAt: string;
  property?: { id: string; name: string } | null;
}

interface Lease {
  id: string;
  status: string;
  startDate: string;
  endDate?: string | null;
  yearlyRent: number;
  renewedToLeaseId?: string | null;
  property?: {
    id: string;
    name: string;
    address: string;
    ownerId?: string | null;
  };
  unit?: { id: string; unitNumber: string; type: string; status?: string };
  payments?: Payment[];
  renewalOffers?: RenewalOffer[];
}

interface Tenant {
  id: string;
  name: string;
  email: string;
  phone: string;
  createdAt: string;
  passportPhotoUrl?: string | null;
  status?: string;
  accountStatus?: string;
  allowPartialPayments?: boolean | null;
  workspace?: {
    requireLandlordRenewalApproval?: boolean;
    allowPartialPayments?: boolean;
  };
  leases?: Lease[];
  maintenanceRequests?: MaintenanceRequest[];
}

interface AuthMeWorkspaceMember {
  workspace?: { id: string; name?: string };
  role?: string;
}

interface AuthMeResponse {
  user?: {
    id?: string;
    role?: string;
    workspaceId?: string;
    workspaces?: AuthMeWorkspaceMember[];
  };
}

function isHoldoverLease(lease: Lease): boolean {
  return (
    lease.status === "EXPIRED" &&
    !lease.renewedToLeaseId &&
    lease.unit?.status !== "VACANT"
  );
}

function getLeaseUrgencyRank(lease: Lease): number {
  const days = lease.endDate ? calendarDaysRemaining(lease.endDate) : null;
  if (
    isHoldoverLease(lease) ||
    ((lease.status === "ACTIVE" || lease.status === "PENDING_RENEWAL") &&
      days !== null &&
      days < 0)
  ) {
    return 0;
  }
  if (lease.status === "ACTIVE" || lease.status === "PENDING_RENEWAL") {
    return 1;
  }
  if (
    lease.status === "PENDING_SIGNATURE" ||
    lease.status === "PENDING_LANDLORD_SIGNATURE" ||
    lease.status === "LANDLORD_SIGNED" ||
    lease.status === "PENDING_LEGAL_UPLOAD" ||
    lease.status === "PENDING_LEGAL_VERIFICATION"
  ) {
    return 2;
  }
  return 3;
}

function sortLeasesByUrgency(leases: Lease[] | undefined): Lease[] {
  if (!leases || leases.length === 0) return [];
  return [...leases].sort((a, b) => {
    const rankDiff = getLeaseUrgencyRank(a) - getLeaseUrgencyRank(b);
    if (rankDiff !== 0) return rankDiff;
    const endA = a.endDate
      ? new Date(a.endDate).getTime()
      : Number.POSITIVE_INFINITY;
    const endB = b.endDate
      ? new Date(b.endDate).getTime()
      : Number.POSITIVE_INFINITY;
    // Historical leases (rank 3): show most recent first; active/holdover: soonest/oldest first
    if (getLeaseUrgencyRank(a) === 3) {
      return endB - endA;
    }
    return endA - endB;
  });
}

function formatUtcDate(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function TenantAvatar({
  url,
  name,
}: {
  url?: string | null;
  name: string;
}): React.JSX.Element {
  const resolved = useSignedAssetUrl(url || "");
  if (url && resolved) {
    return (
      <img
        src={resolved}
        alt={name}
        className="w-14 h-14 rounded-2xl object-cover border border-border shadow-sm shrink-0"
      />
    );
  }
  const initial = (name || "T").trim().charAt(0).toUpperCase() || "T";
  return (
    <div className="w-14 h-14 rounded-2xl bg-[#0066FF]/10 text-[#0066FF] dark:bg-[#0066FF]/20 dark:text-[#60A5FA] border border-[#0066FF]/20 flex items-center justify-center text-xl font-bold shrink-0">
      {initial}
    </div>
  );
}

export default function TenantProfilePage(): React.JSX.Element {
  const params = useParams();
  const searchParams = useSearchParams();
  const router = useRouter();
  const tenantId = params.id as string;
  const queryWorkspaceId = searchParams.get("workspaceId");

  const [tenant, setTenant] = React.useState<Tenant | null>(null);
  const [effectiveWorkspaceId, setEffectiveWorkspaceId] = React.useState<
    string | null
  >(null);
  const [currentUserId, setCurrentUserId] = React.useState<string | null>(null);
  const [userRole, setUserRole] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [editing, setEditing] = React.useState(false);
  const [showPaymentSettings, setShowPaymentSettings] = React.useState(false);
  const [formData, setFormData] = React.useState({
    name: "",
    email: "",
    phone: "",
  });

  // Record Payment Modal State
  const [showRecordPaymentModal, setShowRecordPaymentModal] =
    React.useState(false);
  const [recordPaymentFormData, setRecordPaymentFormData] = React.useState({
    leaseId: "",
    amount: "",
    dueDate: new Date().toISOString().split("T")[0],
    paidDate: new Date().toISOString().split("T")[0],
    status: "PAID",
    note: "",
  });
  const [recordPaymentError, setRecordPaymentError] = React.useState<
    string | null
  >(null);
  const [submittingPayment, setSubmittingPayment] = React.useState(false);

  // Landlord Renewal Review State
  const [reviewingOffer, setReviewingOffer] = React.useState(false);
  const [showDeclineModal, setShowDeclineModal] = React.useState(false);
  const [declineReason, setDeclineReason] = React.useState("");

  // Send Reminder State
  const [sendingReminderId, setSendingReminderId] = React.useState<
    string | null
  >(null);
  const [reminderSuccessId, setReminderSuccessId] = React.useState<
    string | null
  >(null);

  // Pagination limit for payments
  const [paymentsLimit, setPaymentsLimit] = React.useState(10);
  const [selectedLeaseId, setSelectedLeaseId] = React.useState<string | null>(
    null,
  );

  const isManager = userRole === "PROPERTY_MANAGER";

  const fetchTenant = React.useCallback(async () => {
    if (!tenantId) {
      setLoading(false);
      return;
    }

    let resolvedWorkspaceId: string | null = null;
    try {
      const me = (await apiFetch(`${API_BASE_URL}/api/auth/me`, {
        credentials: "include",
      })) as AuthMeResponse;
      const user = me?.user;
      if (!user) {
        router.push("/login");
        return;
      }
      setCurrentUserId(user.id ?? null);

      const workspaces = user.workspaces ?? [];
      const matchingMember = queryWorkspaceId
        ? workspaces.find((w) => w.workspace?.id === queryWorkspaceId)
        : undefined;
      const priority: Record<string, number> = {
        PROPERTY_MANAGER: 1,
        LANDLORD: 2,
        TENANT: 3,
        SUPER_ADMIN: 4,
      };
      const sortedWorkspaces = [...workspaces].sort(
        (a, b) => (priority[a.role ?? ""] ?? 99) - (priority[b.role ?? ""] ?? 99),
      );
      const selectedMember = matchingMember ?? sortedWorkspaces[0];

      resolvedWorkspaceId =
        selectedMember?.workspace?.id ??
        queryWorkspaceId ??
        user.workspaceId ??
        null;
      setEffectiveWorkspaceId(resolvedWorkspaceId);
      setUserRole(selectedMember?.role ?? user.role ?? null);
    } catch {
      router.push("/login");
      return;
    }

    if (!resolvedWorkspaceId) {
      router.push("/dashboard/tenants");
      return;
    }

    try {
      const data = (await apiFetch(
        `${API_BASE_URL}/api/workspaces/${resolvedWorkspaceId}/tenants/${tenantId}`,
        {
          credentials: "include",
        },
      )) as { tenant: Tenant };
      setTenant(data.tenant);
      setFormData({
        name: data.tenant.name || "",
        email: data.tenant.email || "",
        phone: data.tenant.phone || "",
      });
      setLoading(false);
    } catch {
      router.push("/dashboard/tenants");
    }
  }, [queryWorkspaceId, tenantId, router]);

  React.useEffect(() => {
    void fetchTenant();
  }, [fetchTenant]);

  const sortedLeases = React.useMemo(
    () => sortLeasesByUrgency(tenant?.leases),
    [tenant?.leases],
  );

  const actionableLeases = React.useMemo(
    () => sortedLeases.filter((l) => getLeaseUrgencyRank(l) <= 1),
    [sortedLeases],
  );

  const primaryLease = React.useMemo(() => {
    if (selectedLeaseId) {
      const match = sortedLeases.find((l) => l.id === selectedLeaseId);
      if (match) return match;
    }
    return sortedLeases[0] ?? null;
  }, [sortedLeases, selectedLeaseId]);

  React.useEffect(() => {
    if (primaryLease) {
      setRecordPaymentFormData((prev) => ({
        ...prev,
        leaseId: primaryLease.id,
        amount: primaryLease.yearlyRent ? String(primaryLease.yearlyRent) : "",
      }));
    }
  }, [primaryLease]);

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveWorkspaceId || !isManager) return;
    try {
      await apiFetch(
        `${API_BASE_URL}/api/workspaces/${effectiveWorkspaceId}/tenants/${tenantId}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(formData),
          credentials: "include",
        },
      );
      if (tenant) {
        setTenant({ ...tenant, ...formData });
      }
      setEditing(false);
      toast.success("Tenant details updated");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to update tenant",
      );
    }
  };

  const handleRecordPaymentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveWorkspaceId || !isManager) return;
    setSubmittingPayment(true);
    setRecordPaymentError(null);
    try {
      await apiFetch(
        `${API_BASE_URL}/api/workspaces/${effectiveWorkspaceId}/payments`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            leaseId: recordPaymentFormData.leaseId,
            amount: Number(recordPaymentFormData.amount),
            dueDate: new Date(recordPaymentFormData.dueDate).toISOString(),
            paidDate:
              recordPaymentFormData.status === "PAID"
                ? new Date(recordPaymentFormData.paidDate).toISOString()
                : null,
            status: recordPaymentFormData.status,
            note: recordPaymentFormData.note,
          }),
          credentials: "include",
        },
      );
      setShowRecordPaymentModal(false);
      toast.success("Payment recorded");
      void fetchTenant();
    } catch (err) {
      console.error(err);
      const errorMessage =
        err instanceof Error ? err.message : "Failed to record payment.";
      setRecordPaymentError(errorMessage);
    } finally {
      setSubmittingPayment(false);
    }
  };

  const handleSendReminder = async (paymentId: string) => {
    if (!effectiveWorkspaceId || !isManager) return;
    setSendingReminderId(paymentId);
    setReminderSuccessId(null);
    try {
      await apiFetch(
        `${API_BASE_URL}/api/workspaces/${effectiveWorkspaceId}/payments/${paymentId}/remind`,
        {
          method: "POST",
          credentials: "include",
        },
      );
      setReminderSuccessId(paymentId);
      setTimeout(() => setReminderSuccessId(null), 3000);
    } catch (err) {
      console.error(err);
      toast.error(
        "Failed to send reminder. Please verify the tenant has a registered email.",
      );
    } finally {
      setSendingReminderId(null);
    }
  };

  const handleLandlordReview = async (
    leaseId: string,
    offerId: string,
    approve: boolean,
    reason?: string,
  ) => {
    if (!effectiveWorkspaceId) return;
    setReviewingOffer(true);
    try {
      await apiFetch(
        `${API_BASE_URL}/api/workspaces/${effectiveWorkspaceId}/leases/${leaseId}/renewal-offer/${offerId}/landlord-review`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ approve, reason }),
          credentials: "include",
        },
      );
      toast.success(
        approve
          ? "Renewal approved and forwarded to the tenant."
          : "Renewal proposal declined and manager notified.",
      );
      setShowDeclineModal(false);
      setDeclineReason("");
      void fetchTenant();
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to review renewal proposal",
      );
    } finally {
      setReviewingOffer(false);
    }
  };

  const allPayments = React.useMemo(() => {
    if (!tenant?.leases) return [];
    return tenant.leases
      .flatMap((l) =>
        (l.payments || []).map((p) => ({
          ...p,
          lease: l,
        })),
      )
      .sort(
        (a, b) => new Date(b.dueDate).getTime() - new Date(a.dueDate).getTime(),
      );
  }, [tenant]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="animate-spin h-8 w-8 border-4 border-primary border-t-transparent rounded-full" />
      </div>
    );
  }

  const copyPortalLink = () => {
    const url = `${window.location.origin}/t/${tenantId}`;
    void navigator.clipboard.writeText(url);
    toast.success("Public Portal Link copied to clipboard!");
  };

  const copyMobileAppLink = () => {
    const url = `${window.location.origin}/download`;
    void navigator.clipboard.writeText(url);
    toast.success("Mobile App Download Link copied to clipboard!");
  };

  const isHoldoverExpired = Boolean(
    primaryLease &&
      primaryLease.status === "EXPIRED" &&
      !primaryLease.renewedToLeaseId &&
      primaryLease.unit?.status !== "VACANT",
  );
  const latestOffer = primaryLease?.renewalOffers?.[0] ?? null;
  const canLandlordReview = Boolean(
    latestOffer &&
      latestOffer.status === "PENDING_LANDLORD_APPROVAL" &&
      primaryLease?.property?.ownerId &&
      currentUserId &&
      primaryLease.property.ownerId === currentUserId,
  );
  const daysRemaining = primaryLease?.endDate
    ? calendarDaysRemaining(primaryLease.endDate)
    : null;
  const visiblePayments = allPayments.slice(0, paymentsLimit);
  const hasMorePayments = allPayments.length > paymentsLimit;
  const maintenanceRequests = tenant?.maintenanceRequests ?? [];

  const leaseBadgeClass = (status: string, holdover: boolean) => {
    if (holdover) {
      return "bg-rose-100 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300";
    }
    switch (status) {
      case "ACTIVE":
        return "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300";
      case "PENDING_RENEWAL":
        return "bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300";
      case "EXPIRED":
        return "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300";
      default:
        return "bg-rose-100 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300";
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border bg-white dark:bg-zinc-950 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => router.push("/dashboard/tenants")}
            className="text-sm text-zinc-500 hover:text-foreground transition-colors flex items-center gap-1.5 font-medium cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" /> Tenants
          </button>
          <span className="text-zinc-300 dark:text-zinc-700">/</span>
          <h1 className="text-xl font-bold tracking-tight">Tenant Profile</h1>
        </div>
        <ThemeToggle />
      </header>

      <main className="max-w-4xl mx-auto p-6 space-y-8 mt-4">
        {/* Tenant Info Card */}
        <div className="rounded-xl border border-border bg-white dark:bg-zinc-950 shadow-sm overflow-hidden">
          <div className="p-6 border-b border-border flex items-center justify-between flex-wrap gap-4">
            <div className="flex items-center gap-4 min-w-0">
              <TenantAvatar
                url={tenant?.passportPhotoUrl}
                name={tenant?.name || "Tenant"}
              />
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-2xl font-bold truncate">
                    {tenant?.name}
                  </h2>
                  {tenant?.status && (
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider ${
                        isHoldoverExpired
                          ? "bg-rose-100 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300"
                          : tenant.status === "ACTIVE"
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
                            : "bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                      }`}
                    >
                      {isHoldoverExpired
                        ? "Expired (Holdover)"
                        : tenant.status.replaceAll("_", " ")}
                    </span>
                  )}
                </div>
                <p className="text-sm text-zinc-500 mt-1">
                  Added{" "}
                  {tenant?.createdAt
                    ? new Date(tenant.createdAt).toLocaleDateString("en-GB", {
                        day: "2-digit",
                        month: "short",
                        year: "numeric",
                        timeZone: "UTC",
                      })
                    : "—"}
                </p>
              </div>
            </div>
            {isManager && (
              <div className="flex gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => setShowPaymentSettings(true)}
                  className="text-sm font-medium px-4 py-2 rounded-md border border-border hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                >
                  Payment Settings
                </button>
                <button
                  type="button"
                  onClick={copyPortalLink}
                  className="text-sm font-medium px-4 py-2 rounded-md bg-blue-50 text-blue-700 hover:bg-blue-100 dark:bg-blue-900/30 dark:text-blue-400 dark:hover:bg-blue-900/50 transition-colors border border-blue-200 dark:border-blue-800 cursor-pointer"
                >
                  Copy Portal Link
                </button>
                <button
                  type="button"
                  onClick={copyMobileAppLink}
                  className="text-sm font-medium px-4 py-2 rounded-md border border-border hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                >
                  Copy Mobile App Link
                </button>
                <button
                  type="button"
                  onClick={() => setEditing(!editing)}
                  className="text-sm font-medium px-4 py-2 rounded-md border border-border hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                >
                  {editing ? "Cancel" : "Edit"}
                </button>
              </div>
            )}
          </div>

          {isManager &&
            showPaymentSettings &&
            tenant &&
            effectiveWorkspaceId && (
              <TenantSettingsModal
                workspaceId={effectiveWorkspaceId}
                tenant={tenant}
                onClose={() => {
                  setShowPaymentSettings(false);
                  void fetchTenant();
                }}
              />
            )}

          {isManager && editing ? (
            <form onSubmit={handleUpdate} className="p-6 space-y-4">
              <div className="grid gap-4 md:grid-cols-3">
                <div>
                  <label
                    htmlFor="edit-tenant-name"
                    className="block text-sm font-medium mb-1 text-zinc-700 dark:text-zinc-300"
                  >
                    Name
                  </label>
                  <input
                    id="edit-tenant-name"
                    required
                    value={formData.name}
                    onChange={(e) =>
                      setFormData({ ...formData, name: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-border rounded-md bg-white dark:bg-zinc-950 focus:outline-none focus:ring-2 focus:ring-zinc-500"
                  />
                </div>
                <div>
                  <label
                    htmlFor="edit-tenant-email"
                    className="block text-sm font-medium mb-1 text-zinc-700 dark:text-zinc-300"
                  >
                    Email
                  </label>
                  <input
                    id="edit-tenant-email"
                    type="email"
                    value={formData.email}
                    onChange={(e) =>
                      setFormData({ ...formData, email: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-border rounded-md bg-white dark:bg-zinc-950 focus:outline-none focus:ring-2 focus:ring-zinc-500"
                  />
                </div>
                <div>
                  <label
                    htmlFor="edit-tenant-phone"
                    className="block text-sm font-medium mb-1 text-zinc-700 dark:text-zinc-300"
                  >
                    Phone
                  </label>
                  <input
                    id="edit-tenant-phone"
                    value={formData.phone}
                    onChange={(e) =>
                      setFormData({ ...formData, phone: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-border rounded-md bg-white dark:bg-zinc-950 focus:outline-none focus:ring-2 focus:ring-zinc-500"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="bg-zinc-900 text-zinc-50 dark:bg-zinc-100 dark:text-zinc-900 px-6 py-2 rounded-md text-sm font-medium hover:opacity-90 transition-opacity cursor-pointer"
                >
                  Save Changes
                </button>
              </div>
            </form>
          ) : (
            <div className="p-6 grid gap-6 md:grid-cols-3">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center text-zinc-500">
                  <Mail className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">
                    Email
                  </p>
                  <p className="font-medium text-sm text-zinc-900 dark:text-zinc-100 truncate">
                    {tenant?.email || "—"}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center text-zinc-500">
                  <Phone className="w-4 h-4" />
                </div>
                <div>
                  <p className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">
                    Phone
                  </p>
                  <p className="font-medium text-sm text-zinc-900 dark:text-zinc-100">
                    {tenant?.phone || "—"}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center text-zinc-500">
                  <Activity className="w-4 h-4" />
                </div>
                <div>
                  <p className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">
                    Active &amp; Holdover Leases
                  </p>
                  <p className="font-medium text-sm text-zinc-900 dark:text-zinc-100">
                    {actionableLeases.length}
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Current Lease Overview Card */}
        {primaryLease ? (
          <div className="rounded-xl border border-border bg-white dark:bg-zinc-950 shadow-sm overflow-hidden border-t-2 border-t-zinc-900 dark:border-t-white">
            <div className="p-6 border-b border-border bg-zinc-50/50 dark:bg-zinc-900/10 flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2">
                <Building2 className="w-5 h-5 text-zinc-500" />
                <h3 className="font-semibold text-lg">
                  Current Lease Overview
                </h3>
              </div>
              <span
                className={`text-xs font-bold px-2.5 py-1 rounded-full uppercase tracking-wider ${leaseBadgeClass(primaryLease.status, isHoldoverExpired)}`}
              >
                {isHoldoverExpired
                  ? "Expired (Holdover)"
                  : primaryLease.status === "ACTIVE"
                    ? "Active Tenancy"
                    : primaryLease.status.replaceAll("_", " ")}
              </span>
            </div>
            {actionableLeases.length > 1 && (
              <div className="px-6 py-3 border-b border-border bg-zinc-50/30 dark:bg-zinc-900/20 flex items-center gap-2 flex-wrap">
                <span className="text-[11px] font-semibold text-zinc-500 mr-1">
                  Leases (most urgent first):
                </span>
                {actionableLeases.map((leaseOption) => {
                  const isSelected = leaseOption.id === primaryLease.id;
                  const optionHoldover = isHoldoverLease(leaseOption);
                  const optionDays = leaseOption.endDate
                    ? calendarDaysRemaining(leaseOption.endDate)
                    : null;
                  const unitLabel = leaseOption.unit?.unitNumber
                    ? `Unit ${leaseOption.unit.unitNumber}`
                    : leaseOption.property?.name || "Lease";
                  return (
                    <button
                      key={leaseOption.id}
                      type="button"
                      onClick={() => setSelectedLeaseId(leaseOption.id)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                        isSelected
                          ? "border-[#0066FF] bg-blue-50 text-[#0066FF] dark:bg-blue-950/30 dark:text-[#60A5FA]"
                          : "border-border bg-white dark:bg-zinc-950 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                      }`}
                    >
                      <span>{unitLabel}</span>
                      {optionHoldover ||
                      (optionDays !== null && optionDays < 0) ? (
                        <span className="text-[10px] font-bold text-rose-600 dark:text-rose-400">
                          Holdover
                        </span>
                      ) : leaseOption.endDate ? (
                        <span
                          className={`text-[10px] font-bold ${
                            optionDays !== null && optionDays <= 30
                              ? "text-rose-600 dark:text-rose-400"
                              : optionDays !== null && optionDays <= 90
                                ? "text-amber-600 dark:text-amber-400"
                                : "text-zinc-400"
                          }`}
                        >
                          {formatLeaseCountdown(leaseOption.endDate)}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            )}
            <div className="p-6 grid gap-6 md:grid-cols-4">
              <div>
                <p className="text-[10px] font-bold text-zinc-400 dark:text-zinc-500 uppercase tracking-wider mb-1">
                  Property & Address
                </p>
                <p className="font-semibold text-zinc-900 dark:text-white">
                  {primaryLease.property?.name || "—"}
                </p>
                <p className="text-xs text-zinc-500 mt-0.5">
                  {primaryLease.property?.address || "—"}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold text-zinc-400 dark:text-zinc-500 uppercase tracking-wider mb-1">
                  Unit details
                </p>
                <p className="font-semibold text-zinc-900 dark:text-white">
                  {primaryLease.unit
                    ? `Unit ${primaryLease.unit.unitNumber}`
                    : "—"}
                </p>
                <p className="text-xs text-zinc-500 mt-0.5">
                  {primaryLease.unit?.type
                    ? `${primaryLease.unit.type}${primaryLease.unit.status ? ` · ${primaryLease.unit.status}` : ""}`
                    : primaryLease.unit?.status || "—"}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold text-zinc-400 dark:text-zinc-500 uppercase tracking-wider mb-1">
                  Rent Amount
                </p>
                <p className="text-xl font-extrabold text-zinc-900 dark:text-white tracking-tight flex items-center gap-0.5">
                  ₦{primaryLease.yearlyRent?.toLocaleString() || "0"}
                </p>
                <p className="text-[10px] text-zinc-500 mt-0.5 font-medium uppercase tracking-wider">
                  per year
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold text-zinc-400 dark:text-zinc-500 uppercase tracking-wider mb-1">
                  Lease Duration
                </p>
                <p className="text-xs font-semibold text-zinc-900 dark:text-white">
                  {formatUtcDate(primaryLease.startDate)} →{" "}
                  {primaryLease.endDate
                    ? formatUtcDate(primaryLease.endDate)
                    : "Ongoing"}
                </p>
                <p className="text-[10px] text-zinc-500 mt-1">
                  {primaryLease.endDate
                    ? `${Math.max(1, Math.ceil((new Date(primaryLease.endDate).getTime() - new Date(primaryLease.startDate).getTime()) / (1000 * 60 * 60 * 24 * 30)))} months total`
                    : "Open-ended"}
                </p>
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/10 p-8 flex flex-col items-center justify-center text-center">
            <Building2 className="w-10 h-10 text-zinc-300 dark:text-zinc-700 mb-3" />
            <h4 className="font-semibold text-zinc-800 dark:text-zinc-200">
              No Active Lease
            </h4>
            <p className="text-sm text-zinc-500 max-w-sm mt-1">
              This tenant currently does not have an active lease assignment in
              this workspace.
            </p>
          </div>
        )}

        {/* Lease Expiry & Renewal Status Card */}
        {primaryLease && (
          <div className="rounded-xl border border-border bg-white dark:bg-zinc-950 shadow-sm overflow-hidden">
            <div className="p-6 border-b border-border bg-zinc-50/50 dark:bg-zinc-900/10 flex items-center justify-between flex-wrap gap-3">
              <div className="flex items-center gap-2">
                <CalendarClock className="w-5 h-5 text-[#0066FF]" />
                <h3 className="font-semibold text-lg">
                  Lease Expiry &amp; Renewal Status
                </h3>
              </div>
              {isManager && (
                <Link
                  href="/dashboard/renewals"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0066FF] hover:underline"
                >
                  Open Renewals Pipeline
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </Link>
              )}
            </div>
            <div className="p-6 space-y-5">
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="p-4 rounded-xl bg-zinc-50 dark:bg-zinc-900/40 border border-border">
                  <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">
                    End Date (UTC)
                  </p>
                  <p className="text-sm font-bold text-foreground mt-1">
                    {primaryLease.endDate
                      ? formatUtcDate(primaryLease.endDate)
                      : "Ongoing"}
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-zinc-50 dark:bg-zinc-900/40 border border-border">
                  <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">
                    Countdown
                  </p>
                  <p
                    className={`text-sm font-bold mt-1 ${
                      daysRemaining === null
                        ? "text-foreground"
                        : daysRemaining < 0 || daysRemaining <= 30
                          ? "text-rose-600 dark:text-rose-400"
                          : daysRemaining <= 90
                            ? "text-amber-600 dark:text-amber-400"
                            : "text-emerald-600 dark:text-emerald-400"
                    }`}
                  >
                    {primaryLease.endDate
                      ? formatLeaseCountdown(primaryLease.endDate)
                      : "No expiry set"}
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-zinc-50 dark:bg-zinc-900/40 border border-border">
                  <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">
                    Renewal Policy
                  </p>
                  <p className="text-sm font-bold text-foreground mt-1">
                    {tenant?.workspace?.requireLandlordRenewalApproval === false
                      ? "Direct to Tenant"
                      : "Landlord Approval Required"}
                  </p>
                </div>
              </div>

              {isHoldoverExpired && (
                <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900/40 text-xs font-semibold text-rose-700 dark:text-rose-300 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  This lease has passed its end date while the unit remains
                  occupied (Holdover). Renew or end tenancy from the Renewals
                  Pipeline.
                </div>
              )}

              {latestOffer ? (
                <div className="p-4 rounded-xl bg-blue-50/50 dark:bg-blue-950/20 border border-blue-200/70 dark:border-blue-900/50 space-y-3">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-[#0066FF] dark:text-[#60A5FA]">
                      Latest Renewal Offer ·{" "}
                      {latestOffer.status.replaceAll("_", " ")}
                    </span>
                    <span className="text-sm font-extrabold text-foreground">
                      ₦{latestOffer.newRent.toLocaleString()}/yr
                    </span>
                  </div>
                  <p className="text-xs text-zinc-600 dark:text-zinc-300">
                    Proposed period: {formatUtcDate(latestOffer.newStartDate)} →{" "}
                    {formatUtcDate(latestOffer.newEndDate)}
                  </p>
                  {latestOffer.terms && (
                    <p className="text-xs text-foreground/80">
                      {latestOffer.terms}
                    </p>
                  )}
                  {latestOffer.status === "LANDLORD_REJECTED" &&
                    latestOffer.landlordRejectionReason && (
                      <p className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                        Landlord declined: {latestOffer.landlordRejectionReason}
                      </p>
                    )}

                  {canLandlordReview && (
                    <div className="flex gap-2 pt-2">
                      <button
                        type="button"
                        disabled={reviewingOffer}
                        onClick={() =>
                          void handleLandlordReview(
                            primaryLease.id,
                            latestOffer.id,
                            true,
                          )
                        }
                        className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> Approve &amp;
                        Send to Tenant
                      </button>
                      <button
                        type="button"
                        disabled={reviewingOffer}
                        onClick={() => {
                          setDeclineReason("");
                          setShowDeclineModal(true);
                        }}
                        className="px-4 py-2.5 rounded-xl border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-xs font-bold transition-colors cursor-pointer"
                      >
                        Decline
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-xs text-zinc-500">
                  No renewal offers have been proposed for this lease yet.
                </p>
              )}
            </div>
          </div>
        )}

        {/* Payment History */}
        <div className="rounded-xl border border-border bg-white dark:bg-zinc-950 shadow-sm overflow-hidden">
          <div className="p-6 border-b border-border bg-zinc-50/50 dark:bg-zinc-900/10 flex items-center justify-between flex-wrap gap-4">
            <div className="flex items-center gap-2">
              <CreditCard className="w-5 h-5 text-zinc-500" />
              <h3 className="font-semibold text-lg">Payment History</h3>
            </div>
            {isManager && primaryLease && (
              <button
                type="button"
                onClick={() => {
                  setRecordPaymentFormData({
                    leaseId: primaryLease.id,
                    amount: primaryLease.yearlyRent
                      ? String(primaryLease.yearlyRent)
                      : "",
                    dueDate: new Date().toISOString().split("T")[0],
                    paidDate: new Date().toISOString().split("T")[0],
                    status: "PAID",
                    note: "",
                  });
                  setShowRecordPaymentModal(true);
                }}
                className="text-xs font-bold px-3.5 py-2 bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200 rounded-lg flex items-center gap-1.5 transition-all shadow-sm active:scale-95 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Record Offline Payment
              </button>
            )}
          </div>
          <div className="p-6">
            {allPayments.length > 0 ? (
              <div className="space-y-4">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="text-[10px] uppercase font-bold text-zinc-400 tracking-wider border-b border-border">
                      <tr>
                        <th className="pb-3 font-bold">Due Date</th>
                        <th className="pb-3 font-bold">Amount Due</th>
                        <th className="pb-3 font-bold">Status</th>
                        <th className="pb-3 font-bold">Paid Date</th>
                        <th className="pb-3 font-bold">Amount Paid</th>
                        <th className="pb-3 font-bold">Note / Rejection</th>
                        {isManager && (
                          <th className="pb-3 font-bold text-right">Actions</th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/50">
                      {visiblePayments.map((p) => {
                        const statusColors: Record<Payment["status"], string> =
                          {
                            PAID: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300",
                            PENDING:
                              "bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300",
                            OVERDUE:
                              "bg-rose-100 text-rose-800 dark:bg-rose-950/40 dark:text-rose-300",
                            PARTIALLY_PAID:
                              "bg-blue-100 text-blue-800 dark:bg-blue-950/40 dark:text-blue-300",
                            UNDER_REVIEW:
                              "bg-cyan-100 text-cyan-800 dark:bg-cyan-950/40 dark:text-cyan-300",
                          };

                        return (
                          <tr
                            key={p.id}
                            className="hover:bg-zinc-50/50 dark:hover:bg-zinc-900/10 transition-colors"
                          >
                            <td className="py-4 text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                              {formatUtcDate(p.dueDate)}
                            </td>
                            <td className="py-4 text-xs font-bold text-zinc-950 dark:text-white">
                              ₦{p.amount.toLocaleString()}
                            </td>
                            <td className="py-4">
                              <span
                                className={`inline-flex items-center text-[10px] font-bold px-2 py-0.5 rounded uppercase tracking-wider ${statusColors[p.status] || ""}`}
                              >
                                {p.status.replaceAll("_", " ")}
                              </span>
                            </td>
                            <td className="py-4 text-xs text-zinc-500">
                              {p.paidDate ? formatUtcDate(p.paidDate) : "—"}
                            </td>
                            <td className="py-4 text-xs font-semibold text-zinc-950 dark:text-white">
                              {p.amountPaid !== null &&
                              p.amountPaid !== undefined
                                ? `₦${p.amountPaid.toLocaleString()}`
                                : p.status === "PAID"
                                  ? `₦${p.amount.toLocaleString()}`
                                  : "—"}
                            </td>
                            <td className="py-4 text-xs text-zinc-500 max-w-xs truncate">
                              {p.note || p.rejectionReason || "—"}
                            </td>
                            {isManager && (
                              <td className="py-4 text-right">
                                {p.status !== "PAID" && tenant?.email && (
                                  <button
                                    type="button"
                                    disabled={sendingReminderId === p.id}
                                    onClick={() => void handleSendReminder(p.id)}
                                    className="inline-flex items-center gap-1 text-[11px] font-bold text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white transition-colors border border-border px-2 py-1 rounded-md hover:bg-zinc-50 dark:hover:bg-zinc-900 active:scale-95 disabled:opacity-50 cursor-pointer"
                                  >
                                    {sendingReminderId === p.id ? (
                                      <>
                                        <Clock className="w-3 h-3 animate-spin" />{" "}
                                        Reminding...
                                      </>
                                    ) : reminderSuccessId === p.id ? (
                                      <>
                                        <Check className="w-3 h-3 text-emerald-500" />{" "}
                                        Sent!
                                      </>
                                    ) : (
                                      <>
                                        <Send className="w-3 h-3" /> Remind
                                      </>
                                    )}
                                  </button>
                                )}
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {hasMorePayments && (
                  <div className="flex justify-center pt-4 border-t border-border">
                    <button
                      type="button"
                      onClick={() => setPaymentsLimit((prev) => prev + 10)}
                      className="text-xs font-semibold text-zinc-500 hover:text-zinc-800 dark:hover:text-white flex items-center gap-1 transition-colors cursor-pointer"
                    >
                      <ChevronDown className="w-4 h-4 animate-bounce" /> Show
                      More Payments
                    </button>
                  </div>
                )}
                {!hasMorePayments && allPayments.length > 10 && (
                  <div className="flex justify-center pt-4 border-t border-border">
                    <button
                      type="button"
                      onClick={() => setPaymentsLimit(10)}
                      className="text-xs font-semibold text-zinc-500 hover:text-zinc-800 dark:hover:text-white flex items-center gap-1 transition-colors cursor-pointer"
                    >
                      Show Less
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-zinc-500 text-center py-8">
                No payment history recorded for this tenant.
              </p>
            )}
          </div>
        </div>

        {/* Recent Maintenance Requests */}
        <div className="rounded-xl border border-border bg-white dark:bg-zinc-950 shadow-sm overflow-hidden">
          <div className="p-6 border-b border-border bg-zinc-50/50 dark:bg-zinc-900/10 flex items-center gap-2">
            <Wrench className="w-5 h-5 text-zinc-500" />
            <h3 className="font-semibold text-lg">
              Recent Maintenance Requests
            </h3>
          </div>
          <div className="p-6">
            {maintenanceRequests.length > 0 ? (
              <div className="space-y-3">
                {maintenanceRequests.map((req) => (
                  <div
                    key={req.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-zinc-50 dark:bg-zinc-900/30 border border-border p-4 rounded-lg"
                  >
                    <div className="space-y-1 min-w-0">
                      <p className="text-sm font-medium text-foreground">
                        {req.description}
                      </p>
                      <p className="text-xs text-zinc-500">
                        {req.property?.name || "Property"} ·{" "}
                        {formatUtcDate(req.createdAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded uppercase tracking-wider bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                        {req.priority}
                      </span>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded uppercase tracking-wider bg-sky-100 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300">
                        {req.status.replaceAll("_", " ")}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-zinc-500 text-center py-6">
                No maintenance requests submitted by this tenant.
              </p>
            )}
          </div>
        </div>

        {/* Lease History */}
        <div className="rounded-xl border border-border bg-white dark:bg-zinc-950 shadow-sm overflow-hidden">
          <div className="p-6 border-b border-border bg-zinc-50/50 dark:bg-zinc-900/10">
            <h3 className="font-semibold text-lg">Lease History</h3>
          </div>
          <div className="p-6">
            {sortedLeases.length > 0 ? (
              <div className="space-y-3">
                {sortedLeases.map((lease) => {
                  const holdover = isHoldoverLease(lease);
                  const leaseDays = lease.endDate
                    ? calendarDaysRemaining(lease.endDate)
                    : null;
                  return (
                    <div
                      key={lease.id}
                      className="flex items-center justify-between bg-zinc-50 dark:bg-zinc-900/30 border border-border p-4 rounded-lg hover:border-zinc-300 dark:hover:border-zinc-700 transition-colors gap-3"
                    >
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-semibold text-zinc-900 dark:text-white">
                            {lease.property?.name}
                          </p>
                          {lease.unit && (
                            <span className="text-[10px] font-bold bg-zinc-200/60 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 px-2 py-0.5 rounded">
                              Unit {lease.unit.unitNumber}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-zinc-500 mt-1">
                          {lease.property?.address}
                        </p>
                        {lease.yearlyRent > 0 && (
                          <p className="text-xs text-zinc-700 dark:text-zinc-400 mt-2 font-medium">
                            Rent:{" "}
                            <span className="font-semibold text-zinc-900 dark:text-white">
                              ₦{lease.yearlyRent.toLocaleString()}
                            </span>{" "}
                            / year
                          </p>
                        )}
                      </div>
                      <div className="text-right shrink-0">
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase tracking-wider ${leaseBadgeClass(lease.status, holdover)}`}
                        >
                          {holdover
                            ? "Expired (Holdover)"
                            : lease.status.replaceAll("_", " ")}
                        </span>
                        <p className="text-xs text-zinc-500 mt-2">
                          {formatUtcDate(lease.startDate)} →{" "}
                          {lease.endDate
                            ? formatUtcDate(lease.endDate)
                            : "Ongoing"}
                        </p>
                        {lease.endDate &&
                          (holdover ||
                            lease.status === "ACTIVE" ||
                            lease.status === "PENDING_RENEWAL") && (
                            <p
                              className={`text-[11px] font-semibold mt-1 ${
                                leaseDays !== null &&
                                (leaseDays < 0 || leaseDays <= 30)
                                  ? "text-rose-600 dark:text-rose-400"
                                  : leaseDays !== null && leaseDays <= 90
                                    ? "text-amber-600 dark:text-amber-400"
                                    : "text-zinc-500 dark:text-zinc-400"
                              }`}
                            >
                              {formatLeaseCountdown(lease.endDate)}
                            </p>
                          )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-zinc-500 text-center py-8">
                No leases found for this tenant.
              </p>
            )}
          </div>
        </div>
      </main>

      {/* Landlord Decline Reason Modal */}
      {showDeclineModal && primaryLease && latestOffer && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-lg font-bold text-foreground">
                  Decline Renewal Proposal
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Provide a brief reason so your property manager can revise the
                  terms for {tenant?.name}.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowDeclineModal(false)}
                className="p-1 text-muted-foreground hover:text-foreground cursor-pointer"
                aria-label="Close decline modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <textarea
              rows={3}
              value={declineReason}
              onChange={(e) => setDeclineReason(e.target.value)}
              placeholder="e.g. Please propose ₦1,500,000 yearly rent."
              className="w-full px-3 py-2 text-sm rounded-xl border border-border bg-background text-foreground"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setShowDeclineModal(false)}
                className="flex-1 py-2.5 rounded-xl border border-border text-xs font-bold text-foreground cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={reviewingOffer}
                onClick={() =>
                  void handleLandlordReview(
                    primaryLease.id,
                    latestOffer.id,
                    false,
                    declineReason.trim() || undefined,
                  )
                }
                className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                Confirm Decline
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Record Offline Payment Modal */}
      {isManager && showRecordPaymentModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="w-full max-w-md bg-white dark:bg-zinc-950 border border-border rounded-2xl shadow-xl overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="p-6 border-b border-border flex items-center justify-between">
              <h3 className="font-bold text-lg text-zinc-900 dark:text-white">
                Record Offline Payment
              </h3>
              <button
                type="button"
                onClick={() => setShowRecordPaymentModal(false)}
                className="text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 cursor-pointer"
                aria-label="Close record payment modal"
              >
                ✕
              </button>
            </div>
            <form
              onSubmit={handleRecordPaymentSubmit}
              className="p-6 space-y-4"
            >
              {recordPaymentError && (
                <div className="p-3.5 bg-rose-50 text-rose-800 dark:bg-rose-950/20 dark:text-rose-300 rounded-xl text-xs flex items-center gap-2 border border-rose-200 dark:border-rose-900/40">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{recordPaymentError}</span>
                </div>
              )}

              <div className="space-y-1">
                <label
                  htmlFor="payment-lease"
                  className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest"
                >
                  Select Lease
                </label>
                <select
                  id="payment-lease"
                  required
                  value={recordPaymentFormData.leaseId}
                  onChange={(e) => {
                    const l = tenant?.leases?.find(
                      (x) => x.id === e.target.value,
                    );
                    setRecordPaymentFormData((prev) => ({
                      ...prev,
                      leaseId: e.target.value,
                      amount: l?.yearlyRent
                        ? String(l.yearlyRent)
                        : prev.amount,
                    }));
                  }}
                  className="w-full px-3 py-2.5 border border-border rounded-lg bg-white dark:bg-zinc-950 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-900/20"
                >
                  {tenant?.leases?.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.property?.name}{" "}
                      {l.unit ? `(Unit ${l.unit.unitNumber})` : ""} - {l.status}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="payment-amount"
                  className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest"
                >
                  Amount (₦)
                </label>
                <input
                  id="payment-amount"
                  type="number"
                  step="0.01"
                  required
                  value={recordPaymentFormData.amount}
                  onChange={(e) =>
                    setRecordPaymentFormData({
                      ...recordPaymentFormData,
                      amount: e.target.value,
                    })
                  }
                  className="w-full px-3 py-2.5 border border-border rounded-lg bg-white dark:bg-zinc-950 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-900/20"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label
                    htmlFor="payment-due-date"
                    className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest"
                  >
                    Due Date
                  </label>
                  <input
                    id="payment-due-date"
                    type="date"
                    required
                    value={recordPaymentFormData.dueDate}
                    onChange={(e) =>
                      setRecordPaymentFormData({
                        ...recordPaymentFormData,
                        dueDate: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2.5 border border-border rounded-lg bg-white dark:bg-zinc-950 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-900/20"
                  />
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor="payment-status"
                    className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest"
                  >
                    Status
                  </label>
                  <select
                    id="payment-status"
                    value={recordPaymentFormData.status}
                    onChange={(e) =>
                      setRecordPaymentFormData({
                        ...recordPaymentFormData,
                        status: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2.5 border border-border rounded-lg bg-white dark:bg-zinc-950 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-900/20"
                  >
                    <option value="PAID">Paid</option>
                    <option value="PENDING">Pending (Invoice)</option>
                    <option value="OVERDUE">Overdue</option>
                  </select>
                </div>
              </div>

              {recordPaymentFormData.status === "PAID" && (
                <div className="space-y-1">
                  <label
                    htmlFor="payment-paid-date"
                    className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest"
                  >
                    Payment Date
                  </label>
                  <input
                    id="payment-paid-date"
                    type="date"
                    required
                    value={recordPaymentFormData.paidDate}
                    onChange={(e) =>
                      setRecordPaymentFormData({
                        ...recordPaymentFormData,
                        paidDate: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2.5 border border-border rounded-lg bg-white dark:bg-zinc-950 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-900/20"
                  />
                </div>
              )}

              <div className="space-y-1">
                <label
                  htmlFor="payment-note"
                  className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest"
                >
                  Memo / Note
                </label>
                <textarea
                  id="payment-note"
                  value={recordPaymentFormData.note}
                  onChange={(e) =>
                    setRecordPaymentFormData({
                      ...recordPaymentFormData,
                      note: e.target.value,
                    })
                  }
                  placeholder="Record payment details (e.g. Bank transfer, Check number)"
                  className="w-full px-3 py-2 border border-border rounded-lg bg-white dark:bg-zinc-950 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-900/20 h-20"
                />
              </div>

              <div className="flex justify-end gap-3 pt-4 border-t border-border">
                <button
                  type="button"
                  onClick={() => setShowRecordPaymentModal(false)}
                  className="text-xs font-semibold px-4 py-2 border border-border hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingPayment}
                  className="text-xs font-bold px-4 py-2 bg-zinc-900 text-zinc-50 hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200 rounded-lg disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {submittingPayment ? "Recording..." : "Record Payment"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
