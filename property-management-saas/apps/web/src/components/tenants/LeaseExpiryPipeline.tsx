"use client";

import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  Clock,
  AlertTriangle,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
  LogOut,
  Send,
} from "lucide-react";
import { apiFetch, API_BASE_URL } from "@/lib/api";
import { useRealtime } from "@/components/providers/RealtimeProvider";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { formatLeaseCountdown } from "@/lib/lease-dates";

interface RenewalOfferItem {
  id: string;
  leaseId: string;
  newRent: number;
  newStartDate: string;
  newEndDate: string;
  terms: string | null;
  status: string;
  sentAt: string;
  respondedAt: string | null;
  landlordApprovedAt: string | null;
  landlordRejectionReason: string | null;
}

interface ExpiryLeaseItem {
  leaseId: string;
  leaseStatus: string;
  startDate: string;
  endDate: string;
  yearlyRent: number;
  daysRemaining: number;
  isExpired?: boolean;
  stage:
    | "AWAITING_LANDLORD_APPROVAL"
    | "AWAITING_TENANT_RESPONSE"
    | "DECLINED"
    | "EXPIRED_HOLDOVER"
    | "URGENT_30D"
    | "UPCOMING_90D"
    | "HEALTHY";
  tenant: {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
  };
  property: {
    id: string;
    name: string;
    address: string;
    ownerId: string | null;
    owner: { id: string; name: string | null; email: string } | null;
  };
  unit: { id: string; unitNumber: string; status: string } | null;
  latestOffer: RenewalOfferItem | null;
  canRenew: boolean;
  canEndTenancy: boolean;
  canLandlordReview: boolean;
}

interface ExpiryPipelineResponse {
  workspaceSettings: {
    requireLandlordRenewalApproval: boolean;
  };
  summary: {
    expiredHoldover: number;
    urgent30Days: number;
    upcoming90Days: number;
    awaitingLandlordApproval: number;
    awaitingTenantResponse: number;
    declined: number;
    totalActionable: number;
  };
  items: ExpiryLeaseItem[];
}

interface LeaseExpiryPipelineProps {
  workspaceId: string;
  userRole?: string;
  currentUserId?: string;
}

type StageFilter =
  | "ALL"
  | "EXPIRED_HOLDOVER"
  | "URGENT_30D"
  | "UPCOMING_90D"
  | "AWAITING_LANDLORD_APPROVAL"
  | "AWAITING_TENANT_RESPONSE"
  | "DECLINED";

function toInputDate(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function isExpiredHoldoverItem(item: ExpiryLeaseItem): boolean {
  return (
    item.stage === "EXPIRED_HOLDOVER" ||
    Boolean(item.isExpired) ||
    item.leaseStatus === "EXPIRED" ||
    item.daysRemaining < 0
  );
}

export function LeaseExpiryPipeline({
  workspaceId,
  userRole,
  currentUserId,
}: LeaseExpiryPipelineProps): React.JSX.Element {
  const queryClient = useQueryClient();
  const { joinWorkspace, scheduleInvalidation } = useRealtime();
  const isManager = userRole === "PROPERTY_MANAGER";

  const [stageFilter, setStageFilter] = React.useState<StageFilter>("ALL");
  const [searchQuery, setSearchQuery] = React.useState("");
  const [activeRenewItem, setActiveRenewItem] =
    React.useState<ExpiryLeaseItem | null>(null);
  const [newRent, setNewRent] = React.useState("");
  const [newStartDate, setNewStartDate] = React.useState("");
  const [newEndDate, setNewEndDate] = React.useState("");
  const [terms, setTerms] = React.useState("");
  const [decliningItem, setDecliningItem] =
    React.useState<ExpiryLeaseItem | null>(null);
  const [declineReason, setDeclineReason] = React.useState("");
  const [endingTenancyItem, setEndingTenancyItem] =
    React.useState<ExpiryLeaseItem | null>(null);

  React.useEffect(() => {
    if (workspaceId) joinWorkspace(workspaceId);
  }, [workspaceId, joinWorkspace]);

  const { data, isLoading, isError } = useQuery<ExpiryPipelineResponse>({
    queryKey: ["expiry-pipeline", workspaceId],
    queryFn: async () => {
      const res = await apiFetch(
        `${API_BASE_URL}/api/workspaces/${workspaceId}/leases/expiry-pipeline`,
        { credentials: "include" },
      );
      return res as ExpiryPipelineResponse;
    },
    enabled: Boolean(workspaceId),
  });

  // Realtime query invalidations are coalesced centrally by RealtimeProvider.
  const invalidateAll = () => {
    scheduleInvalidation([
      "expiry-pipeline",
      "workspace-stats",
      "dashboard-stats",
      "tenants",
    ]);
  };

  const refreshImmediately = () => {
    void queryClient.invalidateQueries({
      queryKey: ["expiry-pipeline", workspaceId],
    });
    void queryClient.invalidateQueries({
      queryKey: ["workspace-stats", workspaceId],
    });
  };

  const toggleApprovalMutation = useMutation({
    mutationFn: async (nextVal: boolean) => {
      await apiFetch(`${API_BASE_URL}/api/workspaces/${workspaceId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requireLandlordRenewalApproval: nextVal }),
        credentials: "include",
      });
      return nextVal;
    },
    onSuccess: (nextVal) => {
      invalidateAll();
      toast.success(
        nextVal
          ? "Landlord approval is now required before renewal offers reach tenants."
          : "Full mandate enabled: renewal offers go directly to tenants.",
      );
    },
    onError: (err: Error) => {
      toast.error(err.message || "Failed to update approval setting");
    },
  });

  const sendRenewalMutation = useMutation({
    mutationFn: async () => {
      if (!activeRenewItem) return null;
      return apiFetch(
        `${API_BASE_URL}/api/workspaces/${workspaceId}/leases/${activeRenewItem.leaseId}/renewal-offer`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            newRent: Number(newRent),
            newStartDate,
            newEndDate,
            terms: terms.trim() || undefined,
          }),
          credentials: "include",
        },
      );
    },
    onSuccess: (res) => {
      invalidateAll();
      const awaiting = Boolean(
        (res as { awaitingLandlordApproval?: boolean } | null)
          ?.awaitingLandlordApproval,
      );
      toast.success(
        awaiting
          ? "Proposal sent to landlord for approval before reaching the tenant."
          : "Renewal offer sent directly to tenant.",
      );
      setActiveRenewItem(null);
      setTerms("");
    },
    onError: (err: Error) => {
      toast.error(err.message || "Failed to send renewal proposal");
    },
  });

  const landlordReviewMutation = useMutation({
    mutationFn: async (params: {
      leaseId: string;
      offerId: string;
      approve: boolean;
      reason?: string;
    }) => {
      await apiFetch(
        `${API_BASE_URL}/api/workspaces/${workspaceId}/leases/${params.leaseId}/renewal-offer/${params.offerId}/landlord-review`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            approve: params.approve,
            reason: params.reason,
          }),
          credentials: "include",
        },
      );
      return params.approve;
    },
    onSuccess: (approved) => {
      invalidateAll();
      toast.success(
        approved
          ? "Renewal approved and forwarded to the tenant."
          : "Renewal proposal declined and manager notified.",
      );
      setDecliningItem(null);
      setDeclineReason("");
    },
    onError: (err: Error) => {
      toast.error(err.message || "Failed to review renewal proposal");
    },
  });

  const endTenancyMutation = useMutation({
    mutationFn: async (item: ExpiryLeaseItem) => {
      await apiFetch(
        `${API_BASE_URL}/api/workspaces/${workspaceId}/tenants/${item.tenant.id}/end-tenancy`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            leaseId: item.leaseId,
            reason: "NON_RENEWAL",
            note: "Holdover non-renewal move-out recorded from Lease Expiries & Renewals pipeline",
          }),
          credentials: "include",
        },
      );
    },
    onSuccess: () => {
      setEndingTenancyItem(null);
      invalidateAll();
      toast.success("Holdover tenancy ended and unit marked vacant.");
    },
    onError: (err: Error) => {
      toast.error(err.message || "Failed to end tenancy");
    },
  });

  const openRenewModal = (item: ExpiryLeaseItem) => {
    const end = new Date(item.endDate);
    const start = new Date(
      Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate() + 1),
    );
    const nextEnd = new Date(
      Date.UTC(start.getUTCFullYear() + 1, start.getUTCMonth(), start.getUTCDate() - 1),
    );
    setActiveRenewItem(item);
    setNewRent(String(Math.round(item.yearlyRent || 0)));
    setNewStartDate(toInputDate(start));
    setNewEndDate(toInputDate(nextEnd));
    setTerms("");
  };

  const requireApproval =
    data?.workspaceSettings?.requireLandlordRenewalApproval ?? true;
  const needsLandlordApprovalForItem = (item: ExpiryLeaseItem) =>
    requireApproval &&
    Boolean(item.property.ownerId) &&
    item.property.ownerId !== currentUserId;
  const summary = data?.summary ?? {
    expiredHoldover: 0,
    urgent30Days: 0,
    upcoming90Days: 0,
    awaitingLandlordApproval: 0,
    awaitingTenantResponse: 0,
    declined: 0,
    totalActionable: 0,
  };

  const filteredItems = React.useMemo(() => {
    const items = data?.items ?? [];
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (stageFilter === "EXPIRED_HOLDOVER") {
        if (!isExpiredHoldoverItem(item)) return false;
      } else if (stageFilter !== "ALL" && item.stage !== stageFilter) {
        return false;
      }
      if (!q) return true;
      return (
        item.tenant.name.toLowerCase().includes(q) ||
        item.property.name.toLowerCase().includes(q) ||
        (item.unit?.unitNumber || "").toLowerCase().includes(q)
      );
    });
  }, [data?.items, stageFilter, searchQuery]);

  const stageBadge = (stage: ExpiryLeaseItem["stage"]) => {
    switch (stage) {
      case "EXPIRED_HOLDOVER":
        return {
          label: "Expired (Holdover)",
          className:
            "bg-rose-100 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300",
        };
      case "URGENT_30D":
        return {
          label: "Urgent ≤30d",
          className:
            "bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300",
        };
      case "AWAITING_LANDLORD_APPROVAL":
        return {
          label: "Awaiting Landlord",
          className:
            "bg-blue-100 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300",
        };
      case "AWAITING_TENANT_RESPONSE":
        return {
          label: "Sent to Tenant",
          className:
            "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300",
        };
      case "DECLINED":
        return {
          label: "Declined",
          className:
            "bg-rose-100 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300",
        };
      case "UPCOMING_90D":
        return {
          label: "Upcoming 31–90d",
          className:
            "bg-sky-100 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300",
        };
      case "HEALTHY":
      default:
        return {
          label: "Healthy",
          className:
            "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300",
        };
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-20 rounded-2xl bg-secondary border border-border" />
        <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
          {[...Array(6)].map((_, i) => (
            <div
              key={i}
              className="h-24 rounded-2xl bg-secondary border border-border"
            />
          ))}
        </div>
        <div className="h-64 rounded-2xl bg-secondary border border-border" />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="p-8 rounded-2xl border border-rose-200 bg-rose-50/50 dark:bg-rose-950/20 dark:border-rose-900/40 text-center">
        <AlertTriangle className="w-8 h-8 text-rose-600 mx-auto mb-2" />
        <p className="text-sm font-bold text-foreground">
          Failed to load lease expiry pipeline.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2.5">
            <CalendarClock className="w-6 h-6 text-[#0066FF]" />
            Lease Expiries &amp; Renewals
          </h2>
          <p className="text-sm text-muted-foreground mt-1">
            {isManager
              ? "Track expired holdover tenants, manage upcoming renewals, and route proposals through landlord approval."
              : "Monitor expiring leases across your properties and approve or decline proposed renewal terms."}
          </p>
        </div>

        <button
          type="button"
          onClick={() => refreshImmediately()}
          className="inline-flex items-center gap-2 self-start px-3.5 py-2 rounded-xl border border-border bg-card text-xs font-semibold text-foreground hover:bg-secondary transition-colors cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      </div>

      {/* Manager Approval Bypass Toggle */}
      {isManager && (
        <div className="p-4 rounded-2xl border border-border bg-card flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-xl bg-blue-500/10 text-[#0066FF]">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <p className="text-sm font-bold text-foreground">
                Require Landlord Approval on Renewal Proposals
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">
                {requireApproval
                  ? "Enabled: Proposed rent and dates must be approved by the property landlord before the tenant receives the offer."
                  : "Bypassed (Full Mandate): Renewal offers are sent directly to tenants without waiting for landlord approval."}
              </p>
            </div>
          </div>
          <label className="inline-flex items-center cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={requireApproval}
              disabled={toggleApprovalMutation.isPending}
              onChange={(e) => toggleApprovalMutation.mutate(e.target.checked)}
              className="sr-only peer"
            />
            <div className="relative w-11 h-6 bg-zinc-200 dark:bg-zinc-700 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:start-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#0066FF]" />
          </label>
        </div>
      )}

      {/* Summary KPI Grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          {
            label: "Expired Holdover",
            value: summary.expiredHoldover,
            filter: "EXPIRED_HOLDOVER" as StageFilter,
            accent: "text-rose-600 dark:text-rose-400",
          },
          {
            label: "Urgent (≤30d)",
            value: summary.urgent30Days,
            filter: "URGENT_30D" as StageFilter,
            accent: "text-amber-600 dark:text-amber-400",
          },
          {
            label: "Upcoming (31–90d)",
            value: summary.upcoming90Days,
            filter: "UPCOMING_90D" as StageFilter,
            accent: "text-sky-600 dark:text-sky-400",
          },
          {
            label: "Awaiting Landlord",
            value: summary.awaitingLandlordApproval,
            filter: "AWAITING_LANDLORD_APPROVAL" as StageFilter,
            accent: "text-[#0066FF] dark:text-[#60A5FA]",
          },
          {
            label: "Sent to Tenant",
            value: summary.awaitingTenantResponse,
            filter: "AWAITING_TENANT_RESPONSE" as StageFilter,
            accent: "text-emerald-600 dark:text-emerald-400",
          },
          {
            label: "Declined",
            value: summary.declined,
            filter: "DECLINED" as StageFilter,
            accent: "text-rose-600 dark:text-rose-400",
          },
        ].map((kpi) => (
          <button
            key={kpi.label}
            type="button"
            onClick={() =>
              setStageFilter((prev) =>
                prev === kpi.filter ? "ALL" : kpi.filter,
              )
            }
            className={`text-left p-4 rounded-2xl border transition-all cursor-pointer ${
              stageFilter === kpi.filter
                ? "border-[#0066FF] bg-blue-50/50 dark:bg-blue-950/20"
                : "border-border bg-card hover:border-slate-300 dark:hover:border-slate-700"
            }`}
          >
            <p className="text-[11px] font-semibold text-muted-foreground">
              {kpi.label}
            </p>
            <p className={`text-2xl font-extrabold mt-1 ${kpi.accent}`}>
              {kpi.value}
            </p>
          </button>
        ))}
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search tenant, property, or unit..."
            className="w-full pl-9 pr-3 py-2 text-sm rounded-xl border border-border bg-card text-foreground focus:outline-none focus:border-[#0066FF]"
          />
        </div>
        {stageFilter !== "ALL" && (
          <button
            type="button"
            onClick={() => setStageFilter("ALL")}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0066FF] hover:underline cursor-pointer"
          >
            <X className="w-3.5 h-3.5" /> Clear stage filter
          </button>
        )}
      </div>

      {/* Pipeline Cards */}
      {filteredItems.length === 0 ? (
        <div className="p-12 rounded-2xl border border-border bg-card text-center">
          <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto mb-3" />
          <h3 className="text-base font-bold text-foreground">All caught up</h3>
          <p className="text-sm text-muted-foreground mt-1">
            No leases match the selected stage filter right now.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {filteredItems.map((item) => {
            const badge = stageBadge(item.stage);
            const propLabel = item.unit
              ? `${item.property.name} · Unit ${item.unit.unitNumber}`
              : item.property.name;
            const endLabel = new Date(item.endDate).toLocaleDateString(
              "en-GB",
              {
                day: "2-digit",
                month: "short",
                year: "numeric",
                timeZone: "UTC",
              },
            );

            return (
              <div
                key={item.leaseId}
                className="p-5 rounded-2xl border border-border bg-card flex flex-col gap-4 shadow-sm"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <Link
                      href={`/dashboard/tenants/${item.tenant.id}?workspaceId=${workspaceId}`}
                      className="inline-flex items-center gap-1 text-base font-bold text-foreground hover:text-[#0066FF] hover:underline transition-colors"
                    >
                      {item.tenant.name}
                      <ArrowUpRight className="w-3.5 h-3.5 opacity-60 shrink-0" />
                    </Link>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {propLabel}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap justify-end">
                    {isExpiredHoldoverItem(item) &&
                      item.stage !== "EXPIRED_HOLDOVER" && (
                        <span className="px-2 py-1 rounded-lg text-[10px] font-bold whitespace-nowrap bg-rose-100 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                          Holdover
                        </span>
                      )}
                    <span
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap ${badge.className}`}
                    >
                      {badge.label}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="p-3 rounded-xl bg-secondary/60 border border-border">
                    <p className="text-muted-foreground font-medium">
                      Lease Ends
                    </p>
                    <p className="font-bold text-foreground mt-0.5">
                      {endLabel}
                    </p>
                    <p
                      className={`font-semibold mt-0.5 ${
                        item.daysRemaining < 0 || item.daysRemaining <= 30
                          ? "text-rose-600 dark:text-rose-400"
                          : "text-amber-600 dark:text-amber-400"
                      }`}
                    >
                      {formatLeaseCountdown(item.endDate)}
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-secondary/60 border border-border">
                    <p className="text-muted-foreground font-medium">
                      Current Rent
                    </p>
                    <p className="font-bold text-foreground mt-0.5">
                      ₦{item.yearlyRent.toLocaleString()}/yr
                    </p>
                    <p className="text-muted-foreground font-medium mt-0.5">
                      Unit: {item.unit?.status || "OCCUPIED"}
                    </p>
                  </div>
                </div>

                {item.latestOffer && (
                  <div className="p-3.5 rounded-xl bg-blue-50/50 dark:bg-blue-950/20 border border-blue-200/70 dark:border-blue-900/50 text-xs space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-bold uppercase tracking-wider text-[10px] text-[#0066FF] dark:text-[#60A5FA]">
                        Latest Proposal ({item.latestOffer.status.replaceAll("_", " ")})
                      </span>
                      <span className="font-extrabold text-foreground">
                        ₦{item.latestOffer.newRent.toLocaleString()}/yr
                      </span>
                    </div>
                    <p className="text-muted-foreground">
                      {new Date(
                        item.latestOffer.newStartDate,
                      ).toLocaleDateString("en-GB", { timeZone: "UTC" })}{" "}
                      →{" "}
                      {new Date(item.latestOffer.newEndDate).toLocaleDateString(
                        "en-GB",
                        { timeZone: "UTC" },
                      )}
                    </p>
                    {item.latestOffer.terms && (
                      <p className="text-foreground/80">
                        {item.latestOffer.terms}
                      </p>
                    )}
                    {item.latestOffer.status === "LANDLORD_REJECTED" &&
                      item.latestOffer.landlordRejectionReason && (
                        <p className="font-semibold text-rose-600 dark:text-rose-400">
                          Landlord declined:{" "}
                          {item.latestOffer.landlordRejectionReason}
                        </p>
                      )}
                  </div>
                )}

                {item.canLandlordReview && item.latestOffer && (
                  <div className="flex gap-2 mt-auto pt-1">
                    <button
                      type="button"
                      disabled={landlordReviewMutation.isPending}
                      onClick={() =>
                        landlordReviewMutation.mutate({
                          leaseId: item.leaseId,
                          offerId: item.latestOffer!.id,
                          approve: true,
                        })
                      }
                      className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> Approve &amp; Send to Tenant
                    </button>
                    <button
                      type="button"
                      disabled={landlordReviewMutation.isPending}
                      onClick={() => {
                        setDecliningItem(item);
                        setDeclineReason("");
                      }}
                      className="px-4 py-2.5 rounded-xl border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-xs font-bold transition-colors cursor-pointer"
                    >
                      Decline
                    </button>
                  </div>
                )}

                {isManager &&
                  (item.canRenew ||
                    (item.canEndTenancy && isExpiredHoldoverItem(item))) && (
                    <div className="flex gap-2 mt-auto pt-1">
                      {item.canRenew && (
                        <button
                          type="button"
                          onClick={() => openRenewModal(item)}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[#0066FF] hover:bg-[#0052CC] text-white text-xs font-bold transition-colors cursor-pointer"
                        >
                          <Send className="w-3.5 h-3.5" />
                          {item.stage === "DECLINED"
                            ? "Revise & Resend"
                            : "Send Renewal Offer"}
                        </button>
                      )}
                      {item.canEndTenancy && isExpiredHoldoverItem(item) && (
                          <button
                            type="button"
                            disabled={endTenancyMutation.isPending}
                            onClick={() => setEndingTenancyItem(item)}
                            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-xs font-bold transition-colors cursor-pointer"
                          >
                            <LogOut className="w-3.5 h-3.5" /> End Tenancy
                          </button>
                        )}
                    </div>
                  )}

                {item.stage === "AWAITING_TENANT_RESPONSE" && (
                  <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5 mt-auto">
                    <Clock className="w-3.5 h-3.5" /> Waiting for tenant
                    response
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Manager Renewal Proposal Modal */}
      {activeRenewItem && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendRenewalMutation.mutate();
            }}
            className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-lg font-bold text-foreground">
                  Propose Lease Renewal
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {activeRenewItem.tenant.name} ·{" "}
                  {activeRenewItem.property.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveRenewItem(null)}
                className="p-1 text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-xl border border-blue-200 dark:border-blue-900/50 bg-blue-50/70 dark:bg-blue-950/20 text-xs text-foreground">
              {needsLandlordApprovalForItem(activeRenewItem)
                ? "This proposal will be sent to the property landlord for approval before the tenant receives it."
                : "This offer will be sent directly to the tenant."}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-foreground">
                Proposed Yearly Rent (₦)
              </label>
              <input
                type="number"
                required
                min={1}
                value={newRent}
                onChange={(e) => setNewRent(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-border bg-background text-foreground"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-foreground">
                  Start Date
                </label>
                <input
                  type="date"
                  required
                  value={newStartDate}
                  onChange={(e) => setNewStartDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-border bg-background text-foreground"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-foreground">
                  End Date
                </label>
                <input
                  type="date"
                  required
                  value={newEndDate}
                  onChange={(e) => setNewEndDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-border bg-background text-foreground"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-foreground">
                Terms / Notes (Optional)
              </label>
              <textarea
                rows={3}
                value={terms}
                onChange={(e) => setTerms(e.target.value)}
                placeholder="Any updated rent conditions or notes..."
                className="w-full px-3 py-2 text-sm rounded-xl border border-border bg-background text-foreground"
              />
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setActiveRenewItem(null)}
                className="flex-1 py-2.5 rounded-xl border border-border text-xs font-bold text-foreground hover:bg-secondary cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={sendRenewalMutation.isPending}
                className="flex-1 py-2.5 rounded-xl bg-[#0066FF] hover:bg-[#0052CC] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {sendRenewalMutation.isPending
                  ? "Submitting..."
                  : needsLandlordApprovalForItem(activeRenewItem)
                    ? "Send for Approval"
                    : "Send Offer"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* End Holdover Tenancy Confirmation Modal */}
      {endingTenancyItem && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-lg font-bold text-foreground">
                  End Holdover Tenancy
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {endingTenancyItem.tenant.name} ·{" "}
                  {endingTenancyItem.property.name}
                  {endingTenancyItem.unit
                    ? ` · Unit ${endingTenancyItem.unit.unitNumber}`
                    : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEndingTenancyItem(null)}
                aria-label="Close modal"
                className="p-1 text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-sm text-muted-foreground leading-relaxed">
              Record move-out and mark unit vacant due to non-renewal of this
              expired holdover lease. Any open renewal proposals for this lease
              will be cancelled.
            </p>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                disabled={endTenancyMutation.isPending}
                onClick={() => setEndingTenancyItem(null)}
                className="flex-1 py-2.5 rounded-xl border border-border text-xs font-bold text-foreground hover:bg-secondary cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={endTenancyMutation.isPending}
                onClick={() => endTenancyMutation.mutate(endingTenancyItem)}
                className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {endTenancyMutation.isPending
                  ? "Ending..."
                  : "End Holdover Tenancy"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Landlord Decline Reason Modal */}
      {decliningItem && decliningItem.latestOffer && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-xl space-y-4">
            <h3 className="text-lg font-bold text-foreground">
              Decline Renewal Proposal
            </h3>
            <p className="text-xs text-muted-foreground">
              Provide a brief reason so your property manager can revise the
              terms for {decliningItem.tenant.name}.
            </p>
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
                onClick={() => setDecliningItem(null)}
                className="flex-1 py-2.5 rounded-xl border border-border text-xs font-bold text-foreground cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={landlordReviewMutation.isPending}
                onClick={() =>
                  landlordReviewMutation.mutate({
                    leaseId: decliningItem.leaseId,
                    offerId: decliningItem.latestOffer!.id,
                    approve: false,
                    reason: declineReason.trim() || undefined,
                  })
                }
                className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                Confirm Decline
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
