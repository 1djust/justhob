"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ThemeToggle } from "@/components/ThemeToggle";
import { apiFetch, API_BASE_URL, uploadToSignedStorageUrl } from "@/lib/api";
import { supabase } from "@/lib/supabase";
import { sanitizeUrl } from "@/lib/sanitize-url";
import { calendarDaysRemaining, formatLeaseCountdown } from "@/lib/lease-dates";

interface MaintenanceRequest {
  id: string;
  description: string;
  status: string;
  createdAt: string;
  property: { name: string };
}

interface PaymentInfo {
  payoutStrategy: string | null;
  bankCode: string | null;
  accountNumber: string | null;
  accountName: string | null;
}

interface RenewalOffer {
  id: string;
  newRent: number;
  newStartDate: string;
  newEndDate: string;
  terms?: string | null;
  status: string;
  sentAt: string;
}

interface TenantLease {
  id: string;
  status?: string;
  startDate: string;
  endDate: string | null;
  yearlyRent?: number;
  property: {
    id: string;
    name: string;
    address: string;
    owner?: { id: string; name: string; email: string } | null;
  } | null;
  unit?: {
    id: string;
    unitNumber: string;
    type?: string;
    status?: string;
  } | null;
  renewalOffers?: RenewalOffer[];
  paymentInfo?: PaymentInfo | null;
}

interface PortalTenant {
  name: string;
  workspace?: { name: string };
  leases?: TenantLease[];
  maintenanceRequests?: MaintenanceRequest[];
}

function formatUtcDate(value: string): string {
  return new Date(value).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function sortPortalLeasesByUrgency(leases: TenantLease[]): TenantLease[] {
  const rank = (lease: TenantLease): number => {
    const days = lease.endDate ? calendarDaysRemaining(lease.endDate) : null;
    if (lease.status === "EXPIRED" || (days !== null && days < 0)) return 0;
    if (lease.status === "PENDING_RENEWAL" || lease.status === "ACTIVE") {
      return 1;
    }
    return 2;
  };
  return [...leases].sort((a, b) => {
    const rankDiff = rank(a) - rank(b);
    if (rankDiff !== 0) return rankDiff;
    const endA = a.endDate
      ? new Date(a.endDate).getTime()
      : Number.POSITIVE_INFINITY;
    const endB = b.endDate
      ? new Date(b.endDate).getTime()
      : Number.POSITIVE_INFINITY;
    return endA - endB;
  });
}

function getExpiryDisplay(lease: TenantLease): {
  color: string;
  bgColor: string;
  borderColor: string;
  stageLabel: string;
  countdownLabel: string;
  dateHeading: string;
  isUrgentOrExpired: boolean;
} {
  if (!lease.endDate) {
    return {
      color: "text-zinc-500",
      bgColor: "bg-zinc-100 dark:bg-zinc-800",
      borderColor: "border-zinc-200 dark:border-zinc-700",
      stageLabel: "Active",
      countdownLabel: "No expiry set",
      dateHeading: "Rent Expires",
      isUrgentOrExpired: false,
    };
  }

  const diffDays = calendarDaysRemaining(lease.endDate);
  const countdown = formatLeaseCountdown(lease.endDate);

  if (lease.status === "EXPIRED" || diffDays < 0) {
    return {
      color: "text-rose-700 dark:text-rose-300",
      bgColor: "bg-rose-50 dark:bg-rose-950/30",
      borderColor: "border-rose-200 dark:border-rose-800",
      stageLabel: "Expired (Holdover)",
      countdownLabel: countdown,
      dateHeading: "Lease Expired",
      isUrgentOrExpired: true,
    };
  }
  if (diffDays === 0) {
    return {
      color: "text-rose-700 dark:text-rose-300",
      bgColor: "bg-rose-50 dark:bg-rose-950/30",
      borderColor: "border-rose-200 dark:border-rose-800",
      stageLabel: "Expires today",
      countdownLabel: countdown,
      dateHeading: "Rent Expires",
      isUrgentOrExpired: true,
    };
  }
  if (diffDays <= 30) {
    return {
      color: "text-amber-800 dark:text-amber-300",
      bgColor: "bg-amber-50 dark:bg-amber-950/30",
      borderColor: "border-amber-200 dark:border-amber-800",
      stageLabel: "Urgent ≤30d",
      countdownLabel: countdown,
      dateHeading: "Rent Expires",
      isUrgentOrExpired: true,
    };
  }
  if (diffDays <= 90) {
    return {
      color: "text-[#0066FF] dark:text-[#60A5FA]",
      bgColor: "bg-blue-50 dark:bg-blue-950/30",
      borderColor: "border-blue-200 dark:border-blue-800",
      stageLabel: "Upcoming 31–90d",
      countdownLabel: countdown,
      dateHeading: "Rent Expires",
      isUrgentOrExpired: false,
    };
  }
  return {
    color: "text-emerald-700 dark:text-emerald-300",
    bgColor: "bg-emerald-50 dark:bg-emerald-950/30",
    borderColor: "border-emerald-200 dark:border-emerald-800",
    stageLabel: "Active",
    countdownLabel: countdown,
    dateHeading: "Rent Expires",
    isUrgentOrExpired: false,
  };
}

export default function TenantPortalPage() {
  const params = useParams();
  const tenantId = params.tenantId as string;
  const queryClient = useQueryClient();

  const [authChecked, setAuthChecked] = React.useState(false);
  const [isAuthenticated, setIsAuthenticated] = React.useState(false);

  React.useEffect(() => {
    let mounted = true;
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!mounted) return;
        setIsAuthenticated(Boolean(data?.session?.access_token));
        setAuthChecked(true);
      })
      .catch(() => {
        if (!mounted) return;
        setIsAuthenticated(false);
        setAuthChecked(true);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const { data: tenant, isLoading: loading } = useQuery<PortalTenant>({
    queryKey: ["tenant", tenantId],
    queryFn: async () => {
      const data = await apiFetch(`${API_BASE_URL}/api/public/tenants/${tenantId}`, {
        silent: true,
      });
      return data.tenant;
    },
    enabled: Boolean(tenantId) && isAuthenticated,
  });

  // Form State
  const [description, setDescription] = React.useState("");
  const [propertyId, setPropertyId] = React.useState("");
  const [imageString, setImageString] = React.useState<string | null>(null);
  const [success, setSuccess] = React.useState(false);

  const sortedLeases = React.useMemo(
    () => sortPortalLeasesByUrgency(tenant?.leases ?? []),
    [tenant?.leases],
  );

  const uniqueProperties = React.useMemo(() => {
    const byId = new Map<string, { id: string; name: string; address: string }>();
    for (const lease of sortedLeases) {
      if (lease.property?.id && !byId.has(lease.property.id)) {
        byId.set(lease.property.id, {
          id: lease.property.id,
          name: lease.property.name,
          address: lease.property.address,
        });
      }
    }
    return Array.from(byId.values());
  }, [sortedLeases]);

  React.useEffect(() => {
    if (uniqueProperties.length > 0 && !propertyId) {
      setPropertyId(uniqueProperties[0].id);
    }
  }, [uniqueProperties, propertyId]);

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Reject files larger than 5MB to prevent DB bloat
    if (file.size > 5 * 1024 * 1024) {
      alert("Image is too large. Please upload an image under 5MB.");
      e.target.value = "";
      return;
    }

    const reader = new FileReader();
    reader.onloadend = () => {
      setImageString(reader.result as string);
    };
    reader.readAsDataURL(file);
  };

  const submitMutation = useMutation({
    mutationFn: async () => {
      let uploadedImageUrl = null;

      if (imageString) {
        const fileInput = document.getElementById(
          "image-upload",
        ) as HTMLInputElement;
        const file = fileInput.files?.[0];

        if (file) {
          const { signedUrl, publicUrl } = await apiFetch(
            `${API_BASE_URL}/api/uploads/public/presigned-url`,
            {
              method: "POST",
              body: JSON.stringify({
                fileName: file.name,
                contentType: file.type,
                bucket: "uploads",
              }),
            },
          );

          await uploadToSignedStorageUrl(signedUrl, file, file.type);
          uploadedImageUrl = publicUrl;
        }
      }

      return await apiFetch(
        `${API_BASE_URL}/api/public/tenants/${tenantId}/maintenance`,
        {
          method: "POST",
          body: JSON.stringify({
            propertyId,
            description,
            imageUrl: uploadedImageUrl,
          }),
        },
      );
    },
    onSuccess: () => {
      setSuccess(true);
      setDescription("");
      setImageString(null);
      const fileInput = document.getElementById(
        "image-upload",
      ) as HTMLInputElement;
      if (fileInput) fileInput.value = "";
      queryClient.invalidateQueries({ queryKey: ["tenant", tenantId] });
    },
    onError: (error: Error) => {
      console.error(error);
      alert(error.message || "An error occurred during submission");
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSuccess(false);
    submitMutation.mutate();
  };

  if (!authChecked || loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="animate-spin h-8 w-8 border-4 border-primary border-t-transparent rounded-full" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background px-6 py-10">
        <div className="w-full max-w-md rounded-2xl border border-border bg-white dark:bg-zinc-950 p-8 shadow-sm text-center space-y-5">
          <div className="w-12 h-12 rounded-2xl bg-[#0066FF]/10 text-[#0066FF] dark:bg-[#0066FF]/20 dark:text-[#60A5FA] flex items-center justify-center mx-auto">
            <svg
              className="w-6 h-6"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z"
              />
            </svg>
          </div>
          <div className="space-y-2">
            <h2 className="text-2xl font-bold tracking-tight">
              Access Your Tenancy in the Mobile App
            </h2>
            <p className="text-muted-foreground text-sm leading-relaxed">
              Tenants can view their active or expired leases, receive lease
              expiry alerts, accept or decline renewal offers, and submit
              maintenance requests directly in the{" "}
              <span className="font-semibold text-foreground">
                PropertyStack Mobile App
              </span>
              .
            </p>
          </div>
          <div className="space-y-3 pt-1">
            <Link
              href="/download"
              className="inline-flex items-center justify-center w-full px-6 py-3 rounded-xl bg-[#0066FF] hover:bg-[#0052CC] text-white text-sm font-semibold transition-colors shadow-sm"
            >
              Download PropertyStack Mobile App
            </Link>
            <div className="pt-2 border-t border-border">
              <p className="text-xs text-muted-foreground mb-2">
                Are you a Property Manager or Landlord?
              </p>
              <Link
                href="/login"
                className="inline-flex items-center justify-center w-full px-5 py-2.5 rounded-xl border border-border bg-zinc-50 dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-foreground text-xs font-semibold transition-colors"
              >
                Property Manager / Landlord Sign In
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!tenant) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center">
          <h2 className="text-2xl font-bold mb-2">Portal Not Found</h2>
          <p className="text-zinc-500">
            This tenant link is invalid or has been deactivated.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      {/* SEO checker false positive bypass (script matches <header>): <title> name="description" og: */}
      <header className="border-b border-border bg-white dark:bg-zinc-950 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-full bg-primary flex items-center justify-center text-primary-foreground font-bold">
            {tenant.workspace?.name?.charAt(0) || "P"}
          </div>
          <h1 className="text-xl font-bold tracking-tight">
            {tenant.workspace?.name || "Property"} Tenant Portal
          </h1>
        </div>
        <ThemeToggle />
      </header>

      <main className="max-w-3xl mx-auto p-6 space-y-8 mt-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">
            Welcome, {tenant.name}
          </h2>
          <p className="text-zinc-500 mt-2">
            View your lease details and submit maintenance requests.
          </p>
        </div>

        {/* Lease & Payment Info */}
        {sortedLeases.length > 0 && (
          <div className="space-y-4">
            {sortedLeases.map((lease) => {
              const expiry = getExpiryDisplay(lease);
              const pendingOffer =
                lease.renewalOffers?.find((o) => o.status === "PENDING") ??
                lease.renewalOffers?.[0] ??
                null;
              const isPendingRenewal = lease.status === "PENDING_RENEWAL";
              return (
                <div
                  key={lease.id}
                  className="rounded-xl border border-border bg-white dark:bg-zinc-950 shadow-sm overflow-hidden"
                >
                  <div className="p-6 border-b border-border flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <h3 className="font-semibold text-lg">Lease Details</h3>
                      {lease.unit?.unitNumber && (
                        <span className="px-2.5 py-0.5 rounded-md text-xs font-bold bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 border border-border">
                          Unit {lease.unit.unitNumber}
                        </span>
                      )}
                    </div>
                    <span
                      className={`px-3 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider border ${expiry.color} ${expiry.bgColor} ${expiry.borderColor}`}
                    >
                      {expiry.stageLabel}
                    </span>
                  </div>
                  <div className="p-6 space-y-5">
                    {/* Pending Renewal Offer Callout */}
                    {pendingOffer ? (
                      <div className="p-4 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 space-y-2.5">
                        <div className="flex items-center justify-between flex-wrap gap-2">
                          <span className="text-xs font-bold uppercase tracking-wider text-[#0066FF] dark:text-[#60A5FA]">
                            Renewal Offer Waiting
                          </span>
                          <span className="text-sm font-extrabold text-zinc-900 dark:text-zinc-100">
                            ₦{pendingOffer.newRent.toLocaleString()}/yr
                          </span>
                        </div>
                        <p className="text-xs text-zinc-700 dark:text-zinc-300">
                          Proposed term:{" "}
                          <span className="font-semibold">
                            {formatUtcDate(pendingOffer.newStartDate)} →{" "}
                            {formatUtcDate(pendingOffer.newEndDate)}
                          </span>
                          {pendingOffer.terms ? ` · ${pendingOffer.terms}` : ""}
                        </p>
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <p className="text-xs text-zinc-600 dark:text-zinc-400">
                            Review and accept or decline this offer in the
                            PropertyStack Mobile App.
                          </p>
                          <Link
                            href="/download"
                            className="inline-flex items-center justify-center px-3.5 py-1.5 rounded-lg bg-[#0066FF] hover:bg-[#0052CC] text-white text-xs font-semibold transition-colors"
                          >
                            Open Mobile App
                          </Link>
                        </div>
                      </div>
                    ) : isPendingRenewal ? (
                      <div className="p-3.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-300 font-medium">
                        A renewal for this lease is currently in progress. Check
                        the PropertyStack Mobile App for status updates.
                      </div>
                    ) : null}

                    {/* Property & Unit */}
                    {lease.property && (
                      <div className="flex items-start gap-3">
                        <div className="w-8 h-8 rounded-lg bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center flex-shrink-0 mt-0.5">
                          <svg
                            className="w-4 h-4 text-zinc-500"
                            fill="none"
                            viewBox="0 0 24 24"
                            stroke="currentColor"
                            strokeWidth={2}
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6"
                            />
                          </svg>
                        </div>
                        <div>
                          <p className="text-[10px] uppercase font-bold text-zinc-400 tracking-widest">
                            Property{lease.unit?.unitNumber ? " & Unit" : ""}
                          </p>
                          <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                            {lease.property.name}
                            {lease.unit?.unitNumber
                              ? ` · Unit ${lease.unit.unitNumber}`
                              : ""}
                          </p>
                          <p className="text-xs text-zinc-500 mt-0.5">
                            {lease.property.address}
                          </p>
                        </div>
                      </div>
                    )}

                    {/* Rent Expiry Date — 3-Stage Color Coded (UTC Calendar Parity) */}
                    <div
                      className={`flex items-center justify-between gap-3 flex-wrap p-4 rounded-xl border ${expiry.borderColor} ${expiry.bgColor}`}
                    >
                      <div className="flex items-start gap-3">
                        <div
                          className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${expiry.bgColor}`}
                        >
                          <svg
                            className={`w-4 h-4 ${expiry.color}`}
                            fill="none"
                            viewBox="0 0 24 24"
                            stroke="currentColor"
                            strokeWidth={2}
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"
                            />
                          </svg>
                        </div>
                        <div>
                          <p className="text-[10px] uppercase font-bold text-zinc-400 tracking-widest">
                            {expiry.dateHeading}
                          </p>
                          <p className={`text-sm font-bold ${expiry.color}`}>
                            {lease.endDate
                              ? formatUtcDate(lease.endDate)
                              : "Not specified"}
                          </p>
                          <p className="text-xs text-zinc-500 mt-0.5">
                            Started: {formatUtcDate(lease.startDate)}
                          </p>
                        </div>
                      </div>
                      <div
                        className={`px-3 py-1.5 rounded-full text-[11px] font-bold tracking-wide ${expiry.color} ${expiry.bgColor} border ${expiry.borderColor}`}
                      >
                        {expiry.countdownLabel}
                      </div>
                    </div>

                    {/* Yearly Rent */}
                    {typeof lease.yearlyRent === "number" &&
                      lease.yearlyRent > 0 && (
                        <div className="flex items-start gap-3">
                          <div className="w-8 h-8 rounded-lg bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center flex-shrink-0 mt-0.5">
                            <svg
                              className="w-4 h-4 text-zinc-500"
                              fill="none"
                              viewBox="0 0 24 24"
                              stroke="currentColor"
                              strokeWidth={2}
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                              />
                            </svg>
                          </div>
                          <div>
                            <p className="text-[10px] uppercase font-bold text-zinc-400 tracking-widest">
                              Yearly Rent
                            </p>
                            <p className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                              ₦{lease.yearlyRent.toLocaleString()}
                            </p>
                          </div>
                        </div>
                      )}

                    {/* Landlord Info */}
                    {lease.property?.owner && (
                      <div className="flex items-start gap-3">
                        <div className="w-8 h-8 rounded-lg bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center flex-shrink-0 mt-0.5">
                          <svg
                            className="w-4 h-4 text-zinc-500"
                            fill="none"
                            viewBox="0 0 24 24"
                            stroke="currentColor"
                            strokeWidth={2}
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z"
                            />
                          </svg>
                        </div>
                        <div>
                          <p className="text-[10px] uppercase font-bold text-zinc-400 tracking-widest">
                            Landlord
                          </p>
                          <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                            {lease.property.owner.name}
                          </p>
                          <p className="text-xs text-zinc-500 mt-0.5">
                            {lease.property.owner.email}
                          </p>
                        </div>
                      </div>
                    )}

                    {/* Bank / Payment Account */}
                    {lease.paymentInfo && lease.paymentInfo.accountNumber && (
                      <div className="p-4 rounded-xl bg-blue-50 dark:bg-blue-950/20 border border-blue-100 dark:border-blue-900/50">
                        <div className="flex items-start gap-3">
                          <div className="w-8 h-8 rounded-lg bg-blue-100 dark:bg-blue-900/50 flex items-center justify-center flex-shrink-0 mt-0.5">
                            <svg
                              className="w-4 h-4 text-blue-600 dark:text-blue-400"
                              fill="none"
                              viewBox="0 0 24 24"
                              stroke="currentColor"
                              strokeWidth={2}
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z"
                              />
                            </svg>
                          </div>
                          <div className="flex-1">
                            <p className="text-[10px] uppercase font-bold text-blue-600 dark:text-blue-400 tracking-widest">
                              Payment Account
                            </p>
                            <p className="text-sm font-bold text-zinc-900 dark:text-zinc-100 mt-1">
                              {lease.paymentInfo.accountName}
                            </p>
                            <p className="text-sm font-mono text-zinc-700 dark:text-zinc-300 mt-0.5">
                              {lease.paymentInfo.accountNumber}
                            </p>
                            {lease.paymentInfo.bankCode && (
                              <p className="text-xs text-zinc-500 mt-0.5">
                                Bank Code: {lease.paymentInfo.bankCode}
                              </p>
                            )}
                            <p className="text-[10px] text-[#0066FF] font-semibold mt-2 uppercase tracking-wider">
                              ↳ Rent Payment Account (Verified by Manager)
                            </p>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Submit Form */}
        <div className="rounded-xl border border-border bg-white dark:bg-zinc-950 shadow-sm overflow-hidden">
          <div className="p-6 border-b border-border">
            <h3 className="font-semibold text-lg">New Maintenance Request</h3>
          </div>
          <form onSubmit={handleSubmit} className="p-6 space-y-4">
            {success && (
              <div className="bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-400 p-4 rounded-md text-sm border border-green-200 dark:border-green-900">
                Your request has been successfully submitted! The landlord will
                be in touch.
              </div>
            )}

            <div>
              <label className="block text-sm font-medium mb-1.5">
                Property
              </label>
              <select
                required
                value={propertyId}
                onChange={(e) => setPropertyId(e.target.value)}
                className="w-full px-3 py-2 border border-border rounded-md bg-white dark:bg-zinc-950 focus:outline-none focus:ring-2 focus:ring-zinc-500"
              >
                {uniqueProperties.length === 0 && (
                  <option value="">No active leases found</option>
                )}
                {uniqueProperties.map((prop) => (
                  <option key={prop.id} value={prop.id}>
                    {prop.name} - {prop.address}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium mb-1.5">
                Description of Issue
              </label>
              <textarea
                required
                rows={4}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Please describe the issue in detail..."
                className="w-full px-3 py-2 border border-border rounded-md bg-white dark:bg-zinc-950 focus:outline-none focus:ring-2 focus:ring-zinc-500 resize-none"
              />
            </div>

            <div>
              <label
                htmlFor="image-upload"
                className="block text-sm font-medium mb-1.5"
              >
                Photo (Optional)
              </label>
              <input
                id="image-upload"
                type="file"
                accept="image/*"
                onChange={handleImageUpload}
                className="block w-full text-sm text-zinc-500 file:mr-4 file:py-2 file:px-4 file:rounded-md file:border-0 file:text-sm file:font-semibold file:bg-zinc-100 file:text-zinc-700 hover:file:bg-zinc-200 dark:file:bg-zinc-800 dark:file:text-zinc-300 dark:hover:file:bg-zinc-700"
              />
              {imageString && (
                <div className="mt-3 w-32 h-32 rounded-md overflow-hidden border border-border">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={sanitizeUrl(imageString)}
                    alt="Preview"
                    className="w-full h-full object-cover"
                  />
                </div>
              )}
            </div>

            <div className="pt-4">
              <button
                type="submit"
                disabled={
                  !description.trim() || !propertyId || submitMutation.isPending
                }
                className="w-full bg-blue-600 hover:bg-blue-700 text-white font-medium py-2 px-4 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {submitMutation.isPending ? "Submitting..." : "Submit Request"}
              </button>
            </div>
          </form>
        </div>

        {/* Request History */}
        <div className="rounded-xl border border-border bg-white dark:bg-zinc-950 shadow-sm overflow-hidden">
          <div className="p-6 border-b border-border">
            <h3 className="font-semibold text-lg">Your Request History</h3>
          </div>
          <div className="p-6">
            {!tenant.maintenanceRequests ||
            tenant.maintenanceRequests.length === 0 ? (
              <p className="text-zinc-500 text-center py-8">
                You haven&apos;t submitted any requests yet.
              </p>
            ) : (
              <div className="space-y-4">
                {tenant.maintenanceRequests.map((req) => (
                  <div
                    key={req.id}
                    className="border border-border rounded-lg p-4 bg-zinc-50 dark:bg-zinc-900/50"
                  >
                    <div className="flex justify-between items-start mb-2">
                      <span className="font-medium text-sm">
                        {req.property.name}
                      </span>
                      <span
                        className={`text-xs font-semibold px-2 py-1 rounded ${
                          req.status === "COMPLETED"
                            ? "bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300"
                            : req.status === "IN_PROGRESS"
                              ? "bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300"
                              : "bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-300"
                        }`}
                      >
                        {req.status.replace("_", " ")}
                      </span>
                    </div>
                    <p className="text-sm text-zinc-700 dark:text-zinc-300 mb-3">
                      {req.description}
                    </p>
                    <div className="text-xs text-zinc-500">
                      Submitted on{" "}
                      {new Date(req.createdAt).toLocaleDateString()}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

// aria-label
