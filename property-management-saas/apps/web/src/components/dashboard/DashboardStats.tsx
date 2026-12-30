"use client";

import * as React from "react";
import {
  Building2,
  Users,
  Wallet,
  Wrench,
  ShieldCheck,
  AlertCircle,
  Clock,
  Calendar,
} from "lucide-react";
import { RevenueChart } from "./RevenueChart";
import { apiFetch, API_BASE_URL } from "@/lib/api";
import { useRealtime } from "@/components/providers/RealtimeProvider";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { PrimaryDashboardView } from "@/lib/console-navigation";

interface DashboardStatsProps {
  workspaceId: string;
  userName?: string;
  plan?: string;
  canManageBilling?: boolean;
  onNavigate?: (view: PrimaryDashboardView) => void;
}

interface StatsData {
  stats: {
    totalProperties: number;
    totalTenants: number;
    rentCollected: number;
    pendingMaintenance: number;
    overduePaymentsCount?: number;
    expiringLeasesCount?: number;
    expiredLeasesCount?: number;
    expiringSoonCount?: number;
    pendingLandlordRenewalsCount?: number;
  };
  chartData: { name: string; revenue: number }[];
}

export function DashboardStats({
  workspaceId,
  userName,
  plan,
  canManageBilling = true,
  onNavigate,
}: DashboardStatsProps) {
  const queryClient = useQueryClient();
  const { socket, joinWorkspace } = useRealtime();

  const isPro = plan === "PRO" || plan === "ENTERPRISE";

  const { data: stats, isLoading: loading } = useQuery<StatsData>({
    queryKey: ["workspace-stats", workspaceId],
    queryFn: async () => {
      const data = await apiFetch(
        `${API_BASE_URL}/api/workspaces/${workspaceId}/stats`,
        {
          credentials: "include",
        },
      );
      return data as StatsData;
    },
    enabled: !!workspaceId,
    refetchOnWindowFocus: true,
  });

  const periodLabel = React.useMemo(() => {
    const end = new Date();
    const start = new Date(end.getFullYear(), end.getMonth() - 5, 1);
    const fmt = (d: Date) =>
      d.toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
    return `${fmt(start)} - ${fmt(end)}`;
  }, []);

  React.useEffect(() => {
    if (workspaceId) {
      joinWorkspace(workspaceId);
    }
  }, [workspaceId, joinWorkspace]);

  // Real-time listener
  React.useEffect(() => {
    if (socket && workspaceId) {
      const handleUpdate = () => {
        console.log("[Realtime] Stats update triggered");
        queryClient.invalidateQueries({
          queryKey: ["workspace-stats", workspaceId],
        });
      };

      socket.on("PAYMENT_UPDATED", handleUpdate);
      socket.on("PAYMENT_SUBMITTED", handleUpdate);
      socket.on("MAINTENANCE_CREATED", handleUpdate);
      socket.on("PROPERTY_CREATED", handleUpdate);
      socket.on("PROPERTY_DELETED", handleUpdate);
      socket.on("TENANT_CREATED", handleUpdate);
      socket.on("TENANT_DELETED", handleUpdate);
      socket.on("LEASE_UPDATED", handleUpdate);
      socket.on("LEASE_RENEWED", handleUpdate);
      socket.on("LEASE_RENEWAL_REJECTED", handleUpdate);
      socket.on("LEASE_RENEWAL_APPROVAL_NEEDED", handleUpdate);
      socket.on("LEASE_RENEWAL_LANDLORD_APPROVED", handleUpdate);
      socket.on("LEASE_RENEWAL_LANDLORD_REJECTED", handleUpdate);

      return () => {
        socket.off("PAYMENT_UPDATED", handleUpdate);
        socket.off("PAYMENT_SUBMITTED", handleUpdate);
        socket.off("MAINTENANCE_CREATED", handleUpdate);
        socket.off("PROPERTY_CREATED", handleUpdate);
        socket.off("PROPERTY_DELETED", handleUpdate);
        socket.off("TENANT_CREATED", handleUpdate);
        socket.off("TENANT_DELETED", handleUpdate);
        socket.off("LEASE_UPDATED", handleUpdate);
        socket.off("LEASE_RENEWED", handleUpdate);
        socket.off("LEASE_RENEWAL_REJECTED", handleUpdate);
        socket.off("LEASE_RENEWAL_APPROVAL_NEEDED", handleUpdate);
        socket.off("LEASE_RENEWAL_LANDLORD_APPROVED", handleUpdate);
        socket.off("LEASE_RENEWAL_LANDLORD_REJECTED", handleUpdate);
      };
    }
  }, [socket, workspaceId, queryClient]);

  if (loading) {
    return (
      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-4 animate-pulse">
        {[...Array(4)].map((_, i) => (
          <div
            key={i}
            className="h-32 rounded-[2rem] bg-secondary dark:bg-card border border-border"
          />
        ))}
      </div>
    );
  }

  if (!stats?.stats) return null;

  const { totalProperties, totalTenants, rentCollected, pendingMaintenance } =
    stats.stats;

  const statCards = [
    {
      title: "Total Properties",
      value: totalProperties,
      icon: Building2,
      color: "text-primary",
      bg: "bg-blue-500/10",
      trend: totalProperties === 1 ? "Portfolio property" : "Active portfolio",
    },
    {
      title: "Total Tenants",
      value: totalTenants,
      icon: Users,
      color: "text-teal-500",
      bg: "bg-teal-500/10",
      trend: "Active leases",
    },
    {
      title: "Rent Collected",
      value:
        rentCollected === 0 ? "₦0.00" : `₦${rentCollected.toLocaleString()}`,
      icon: Wallet,
      color: "text-emerald-500",
      bg: "bg-emerald-500/10",
      trend: "Last 6 months",
    },
    {
      title: "Pending Fixes",
      value: pendingMaintenance,
      icon: Wrench,
      color: "text-amber-500",
      bg: "bg-amber-500/10",
      trend: pendingMaintenance > 0 ? "Needs attention" : "All clear",
      urgent: pendingMaintenance > 0,
    },
    {
      title: "Overdue Payments",
      value: stats.stats.overduePaymentsCount || 0,
      icon: AlertCircle,
      color: "text-red-500",
      bg: "bg-red-500/10",
      trend: "Action needed",
      urgent: (stats.stats.overduePaymentsCount || 0) > 0,
      targetView: "payments" as PrimaryDashboardView,
    },
    {
      title: "Expiring & Expired Leases",
      value: stats.stats.expiringLeasesCount || 0,
      icon: Clock,
      color: "text-orange-500",
      bg: "bg-orange-500/10",
      trend:
        (stats.stats.expiredLeasesCount || 0) > 0
          ? `${stats.stats.expiredLeasesCount} holdover, ${stats.stats.expiringSoonCount || 0} in 90d`
          : "Next 90 days",
      urgent: (stats.stats.expiringLeasesCount || 0) > 0,
      targetView: "renewals" as PrimaryDashboardView,
    },
    ...((stats.stats.pendingLandlordRenewalsCount || 0) > 0
      ? [
          {
            title: "Renewal Approvals",
            value: stats.stats.pendingLandlordRenewalsCount || 0,
            icon: ShieldCheck,
            color: "text-[#0066FF]",
            bg: "bg-blue-500/10",
            trend: "Awaiting landlord review",
            urgent: true,
            targetView: "renewals" as PrimaryDashboardView,
          },
        ]
      : []),
  ];

  const top4Cards = statCards.slice(0, 4);
  const secondaryCards = statCards.slice(4);

  return (
    <div
      className="flex flex-col w-full space-y-6"
      aria-label="Dashboard Stats Form"
    >
      {/* Hero Banner (Contains Cards) — Slate architectural fallback guarantees contrast if Unsplash CDN is unreachable */}
      <div className="relative rounded-3xl overflow-hidden shadow-sm bg-slate-900">
        {/* Realistic houses background image with local hero fallback */}
        <div className="absolute inset-0 bg-[url('/images/assets/hero-bg.png')] bg-cover bg-center opacity-50" />
        <div className="absolute inset-0 bg-[url('https://images.unsplash.com/photo-1600596542815-ffad4c1539a9?ixlib=rb-4.0.3&auto=format&fit=crop&w=2075&q=80')] bg-cover bg-center" />

        {/* Subtle overlay to ensure white text readability without making it too dark */}
        <div className="absolute inset-0 bg-black/20" />
        <div className="absolute inset-0 bg-gradient-to-r from-slate-900/60 via-slate-900/20 to-transparent" />

        {/* Content Container */}
        <div className="relative z-10 p-6 sm:p-8">
          {/* Top Row: Welcome Text & Date Picker */}
          <div className="flex flex-col sm:flex-row sm:justify-between sm:items-start gap-4 mb-8">
            <div>
              <h2 className="text-[32px] font-bold text-white mb-1 tracking-tight">
                Welcome back, {userName}!
              </h2>
              <p className="text-white/90 text-[15px] font-medium">
                Here&apos;s your property summary for today.
              </p>
            </div>
            <div className="bg-white dark:bg-zinc-900/90 dark:backdrop-blur-md text-slate-700 dark:text-zinc-200 px-4 py-2.5 rounded-lg text-[13px] font-semibold flex items-center shadow-sm border border-white/20 dark:border-zinc-700/50">
              <Calendar className="w-4 h-4 mr-2 text-slate-500 dark:text-zinc-400" />
              {periodLabel}
            </div>
          </div>

          {/* 4 Stat Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {top4Cards.map((card, i) => {
              // Exact trend color logic
              const isNeutral =
                card.trend === "Active" || card.title.includes("Properties");
              const isNegative =
                card.urgent || card.trend.toLowerCase().includes("overdue");

              let trendColorClass = "text-[#10b981]"; // Emerald green for positive
              if (isNegative) trendColorClass = "text-red-500";
              else if (isNeutral)
                trendColorClass = "text-indigo-500 dark:text-indigo-400";

              // Clean up title (e.g. "Total Properties" instead of "TOTAL PROPERTIES")
              const cleanTitle = card.title
                .split(" ")
                .map(
                  (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(),
                )
                .join(" ");

              // Fallback trend subtext if trend doesn't have a space
              const trendParts = card.trend.split(" ");
              const trendValue = trendParts[0];
              const trendSubtext = trendParts.slice(1).join(" ") || "This Week";

              return (
                <div
                  key={i}
                  className="relative rounded-2xl bg-white dark:bg-zinc-900/80 dark:backdrop-blur-md p-6 shadow-md dark:shadow-[0_8px_30px_rgb(0,0,0,0.4)] flex flex-col justify-between min-h-[150px] overflow-hidden border border-transparent dark:border-zinc-800"
                >
                  {/* Wavy background decoration mimicking reference */}
                  <div className="absolute right-0 top-0 bottom-0 w-2/3 overflow-hidden pointer-events-none rounded-r-2xl">
                    <div className="absolute right-[-20%] top-[10%] w-[120%] h-[150%] border-[16px] border-indigo-50/60 dark:border-indigo-500/10 rounded-[100%] transform -rotate-12 blur-[0.5px]" />
                    <div className="absolute right-[-45%] top-[-10%] w-[120%] h-[150%] border-[16px] border-teal-50/50 dark:border-teal-500/10 rounded-[100%] transform -rotate-12 blur-[0.5px]" />
                  </div>

                  <div className="relative z-10 flex flex-col h-full">
                    <p className="text-[15px] font-medium text-slate-800 dark:text-zinc-300 mb-1">
                      {cleanTitle}
                    </p>

                    <div className="flex items-center gap-1.5 mb-6">
                      <span
                        className={`text-[12px] font-semibold ${trendColorClass}`}
                      >
                        {card.trend}
                      </span>
                    </div>

                    <div className="flex items-end justify-between mt-auto">
                      <h4 className="text-[32px] leading-none font-bold text-[#0f172a] dark:text-white tracking-tight">
                        {card.value}
                      </h4>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Middle Section: Charts & Urgent Actions */}
      <div className="grid grid-cols-1 lg:grid-cols-[2fr_1fr] gap-6 mt-6">
        {/* Revenue Updates */}
        <div className="rounded-2xl border border-zinc-100 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-6 sm:p-8 shadow-[0_8px_30px_rgb(0,0,0,0.04)] relative overflow-hidden">
          <div className="flex justify-between items-center mb-8 relative z-10">
            <div>
              <h3 className="text-xl font-bold tracking-tight text-foreground">
                Revenue Updates
              </h3>
              <p className="text-xs font-semibold text-muted-foreground mt-1">
                Last 6 Months
              </p>
            </div>
            <div className="px-3 py-1 bg-zinc-100 dark:bg-zinc-800 rounded-md text-xs font-semibold text-zinc-600 dark:text-zinc-300">
              Monthly
            </div>
          </div>

          <div className="h-[280px] w-full relative z-10">
            {!isPro && (
              <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-white/60 dark:bg-[#0D1829]/85 backdrop-blur-sm rounded-2xl border border-slate-200 dark:border-slate-800 shadow-lg animate-in zoom-in-95 duration-300 px-6">
                <div className="w-12 h-12 bg-[#EFF6FF] dark:bg-[#0066FF]/15 rounded-xl flex items-center justify-center mb-4 border border-[#BFDBFE] dark:border-[#3B82F6]/30">
                  <ShieldCheck className="w-6 h-6 text-[#0066FF] dark:text-[#60A5FA]" />
                </div>
                <h4 className="text-lg font-bold text-[#0A192F] dark:text-slate-50 mb-1.5">
                  Advanced Analytics
                </h4>
                {canManageBilling ? (
                  <>
                    <p className="text-slate-600 dark:text-slate-400 text-center max-w-[280px] text-sm font-medium mb-5">
                      Upgrade to{" "}
                      <span className="text-[#0066FF] dark:text-[#60A5FA] font-bold">
                        PRO
                      </span>{" "}
                      to unlock detailed charts.
                    </p>
                    <button
                      type="button"
                      onClick={() => (window.location.href = "/#pricing")}
                      className="bg-[#0A192F] hover:bg-[#112240] dark:bg-[#0066FF] dark:hover:bg-[#1A75FF] text-white px-5 py-2.5 rounded-lg text-sm font-semibold transition-colors cursor-pointer"
                    >
                      Upgrade to Pro
                    </button>
                  </>
                ) : (
                  <p className="text-slate-600 dark:text-slate-400 text-center max-w-[300px] text-sm font-medium">
                    Available on Pro workspaces. Contact your property manager
                    to enable revenue analytics.
                  </p>
                )}
              </div>
            )}
            <div
              className={
                !isPro ? "opacity-20 grayscale pointer-events-none" : "h-full"
              }
            >
              <RevenueChart data={stats.chartData} />
            </div>
          </div>
        </div>

        {/* Secondary Widgets (Urgent Actions) */}
        <div className="rounded-2xl border border-zinc-100 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-6 sm:p-8 shadow-[0_8px_30px_rgb(0,0,0,0.04)]">
          <h3 className="text-xl font-bold tracking-tight text-foreground mb-6">
            Action Needed
          </h3>
          <div className="space-y-4">
            {secondaryCards.map((card, i) => {
              const targetView =
                "targetView" in card
                  ? (card as { targetView?: PrimaryDashboardView }).targetView
                  : undefined;
              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => {
                    if (targetView && onNavigate) onNavigate(targetView);
                  }}
                  className={`w-full text-left flex justify-between items-center p-5 rounded-2xl border border-zinc-100 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/30 hover:bg-zinc-100 dark:hover:bg-zinc-900/60 transition-colors ${
                    targetView && onNavigate ? "cursor-pointer" : "cursor-default"
                  }`}
                >
                  <div className="flex items-center gap-4">
                    <div className={`p-3 rounded-xl ${card.bg} ${card.color}`}>
                      <card.icon className="w-6 h-6" />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-foreground">
                        {card.title}
                      </p>
                      <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mt-1">
                        {card.trend}
                      </p>
                    </div>
                  </div>
                  <div className="text-2xl font-bold text-foreground">
                    {card.value}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
