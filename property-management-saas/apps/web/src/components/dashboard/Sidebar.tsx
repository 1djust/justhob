"use client";

import * as React from "react";
import Link from "next/link";
import {
  LayoutDashboard,
  Building2,
  Users,
  UserCheck,
  CreditCard,
  Wrench,
  Settings,
  LogOut,
  ChevronLeft,
  ChevronRight,
  Menu,
  X,
  Bell,
  FileCheck,
  CheckCircle2,
  AlertCircle,
  ShieldAlert,
  CalendarRange,
  CalendarClock,
} from "lucide-react";
import { ThemeToggle } from "@/components/ThemeToggle";
import { apiFetch, API_BASE_URL } from "@/lib/api";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { useRealtime } from "@/components/providers/RealtimeProvider";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  buildDashboardHref,
  isPlainLeftClick,
  type PrimaryDashboardView,
} from "@/lib/console-navigation";

/**
 * Utility function to merge tailwind classes
 */
function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

type DashboardView =
  | "dashboard"
  | "properties"
  | "tenants"
  | "renewals"
  | "owners"
  | "payments"
  | "occupancy"
  | "maintenance"
  | "settings"
  | "admin"
  | "admin-overview"
  | "admin-users"
  | "admin-workspaces"
  | "admin-upgrades"
  | "admin-errors"
  | "admin-payments"
  | "admin-security"
  | "admin-legal-leases"
  | "admin-audit-trail";

interface SidebarProps {
  activeView: string;
  onViewChange: (view: DashboardView) => void;
  onOpenBilling?: () => void;
  onSubscriptionEvent?: () => void;
  isPropertyManager: boolean;
  userEmail?: string;
  plan?: string;
  onLogout: () => void;
  workspaceId?: string | null;
  isSuperAdmin?: boolean;
  userRole?: string;
  currentSearch?: string;
  onCollapseChange?: (collapsed: boolean) => void;
}

interface Notification {
  id: string;
  title: string;
  message: string;
  type: string;
  isRead: boolean;
  createdAt: string;
}

export function Sidebar({
  activeView,
  onViewChange,
  onOpenBilling,
  onSubscriptionEvent,
  isPropertyManager,
  userEmail,
  plan,
  onLogout,
  workspaceId,
  isSuperAdmin,
  userRole,
  currentSearch = "",
  onCollapseChange,
}: SidebarProps) {
  const [isCollapsed, setIsCollapsed] = React.useState(false);
  const toggleCollapsed = () => {
    setIsCollapsed((prev) => {
      const next = !prev;
      onCollapseChange?.(next);
      return next;
    });
  };
  const [isLogoutModalOpen, setIsLogoutModalOpen] = React.useState(false);
  const [isMobileOpen, setIsMobileOpen] = React.useState(false);
  const [showNotifications, setShowNotifications] = React.useState(false);
  const [selectedNotification, setSelectedNotification] =
    React.useState<Notification | null>(null);
  const notifRef = React.useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();

  const { data: notificationsData } = useQuery({
    queryKey: ["notifications"],
    queryFn: async () => {
      const data = await apiFetch(`${API_BASE_URL}/api/notifications`, {
        silent: true,
      } as unknown as RequestInit);
      return (data.notifications || []) as Notification[];
    },
    refetchOnWindowFocus: true,
  });
  const notifications = notificationsData || [];

  const { data: statsData } = useQuery({
    queryKey: ["workspace-stats", workspaceId],
    queryFn: async () => {
      const data = await apiFetch(
        `${API_BASE_URL}/api/workspaces/${workspaceId}/stats`,
        { silent: true } as unknown as RequestInit,
      );
      return data;
    },
    enabled: !!workspaceId,
    refetchOnWindowFocus: true,
  });
  const stats = statsData?.stats || null;

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const { socket } = useRealtime();

  React.useEffect(() => {
    if (socket) {
      const handleRealtimeNotif = () => {
        queryClient.invalidateQueries({ queryKey: ["notifications"] });
        queryClient.invalidateQueries({
          queryKey: ["workspace-stats", workspaceId],
        });
      };

      const handleNotificationCreated = (payload?: { type?: string }) => {
        handleRealtimeNotif();
        const notifType = payload?.type ?? "";
        if (
          notifType.startsWith("UPGRADE_") ||
          notifType.startsWith("SUBSCRIPTION_")
        ) {
          onSubscriptionEvent?.();
        }
      };

      socket.on("PAYMENT_SUBMITTED", handleRealtimeNotif);
      socket.on("PAYMENT_UPDATED", handleRealtimeNotif);
      socket.on("MAINTENANCE_CREATED", handleRealtimeNotif);
      socket.on("PROPERTY_CREATED", handleRealtimeNotif);
      socket.on("PROPERTY_DELETED", handleRealtimeNotif);
      socket.on("TENANT_CREATED", handleRealtimeNotif);
      socket.on("TENANT_DELETED", handleRealtimeNotif);
      socket.on("LEASE_UPDATED", handleRealtimeNotif);
      socket.on("LEASE_RENEWED", handleRealtimeNotif);
      socket.on("LEASE_RENEWAL_REJECTED", handleRealtimeNotif);
      socket.on("LEASE_RENEWAL_APPROVAL_NEEDED", handleRealtimeNotif);
      socket.on("LEASE_RENEWAL_LANDLORD_APPROVED", handleRealtimeNotif);
      socket.on("LEASE_RENEWAL_LANDLORD_REJECTED", handleRealtimeNotif);
      socket.on("NOTIFICATION_CREATED", handleNotificationCreated);
      socket.on("TENANT_OVERDUE", handleRealtimeNotif);
      socket.on("BANK_CHANGE_REQUESTED", handleRealtimeNotif);
      socket.on("BANK_CHANGE_RESOLVED", handleRealtimeNotif);

      return () => {
        socket.off("PAYMENT_SUBMITTED", handleRealtimeNotif);
        socket.off("PAYMENT_UPDATED", handleRealtimeNotif);
        socket.off("MAINTENANCE_CREATED", handleRealtimeNotif);
        socket.off("PROPERTY_CREATED", handleRealtimeNotif);
        socket.off("PROPERTY_DELETED", handleRealtimeNotif);
        socket.off("TENANT_CREATED", handleRealtimeNotif);
        socket.off("TENANT_DELETED", handleRealtimeNotif);
        socket.off("LEASE_UPDATED", handleRealtimeNotif);
        socket.off("LEASE_RENEWED", handleRealtimeNotif);
        socket.off("LEASE_RENEWAL_REJECTED", handleRealtimeNotif);
        socket.off("LEASE_RENEWAL_APPROVAL_NEEDED", handleRealtimeNotif);
        socket.off("LEASE_RENEWAL_LANDLORD_APPROVED", handleRealtimeNotif);
        socket.off("LEASE_RENEWAL_LANDLORD_REJECTED", handleRealtimeNotif);
        socket.off("NOTIFICATION_CREATED", handleNotificationCreated);
        socket.off("TENANT_OVERDUE", handleRealtimeNotif);
        socket.off("BANK_CHANGE_REQUESTED", handleRealtimeNotif);
        socket.off("BANK_CHANGE_RESOLVED", handleRealtimeNotif);
      };
    }
  }, [socket, queryClient, workspaceId, onSubscriptionEvent]);

  React.useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setShowNotifications(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const markAsReadMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiFetch(`${API_BASE_URL}/api/notifications/${id}/read`, {
        method: "PATCH",
      });
    },
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: ["notifications"] });
      const previous = queryClient.getQueryData<Notification[]>([
        "notifications",
      ]);
      queryClient.setQueryData<Notification[]>(["notifications"], (old) =>
        old?.map((n) => (n.id === id ? { ...n, isRead: true } : n)),
      );
      return { previous };
    },
    onError: (_err, _id, context) => {
      queryClient.setQueryData(["notifications"], context?.previous);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });

  const markAllReadMutation = useMutation({
    mutationFn: async () => {
      await apiFetch(`${API_BASE_URL}/api/notifications/read-all`, {
        method: "PATCH",
      });
    },
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: ["notifications"] });
      const previous = queryClient.getQueryData<Notification[]>([
        "notifications",
      ]);
      queryClient.setQueryData<Notification[]>(["notifications"], (old) =>
        old?.map((n) => ({ ...n, isRead: true })),
      );
      return { previous };
    },
    onError: (_err, _variables, context) => {
      queryClient.setQueryData(["notifications"], context?.previous);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });

  const markAsRead = (id: string) => markAsReadMutation.mutate(id);
  const markAllRead = () => markAllReadMutation.mutate();

  const getNotifIcon = (type: string) => {
    switch (type) {
      case "PAYMENT_SUBMITTED":
        return <FileCheck className="w-4 h-4 text-[#0066FF] dark:text-[#60A5FA]" />;
      case "PAYMENT_APPROVED":
        return <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />;
      case "PAYMENT_REJECTED":
        return <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400" />;
      case "MAINTENANCE_CREATED":
        return <Wrench className="w-4 h-4 text-amber-600 dark:text-amber-400" />;
      case "TENANT_LEASE_EXPIRING":
      case "LEASE_EXPIRING":
      case "LEASE_RENEWAL_APPROVAL_NEEDED":
      case "SUBSCRIPTION_EXPIRING_7D":
      case "SUBSCRIPTION_EXPIRING_1D":
        return <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400" />;
      case "PAYMENT_OVERDUE":
      case "LEASE_EXPIRED":
      case "LEASE_RENEWAL_LANDLORD_REJECTED":
      case "SUBSCRIPTION_EXPIRED":
        return <ShieldAlert className="w-4 h-4 text-rose-600 dark:text-rose-400" />;
      case "LEASE_RENEWAL_LANDLORD_APPROVED":
        return <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />;
      case "BANK_CHANGE_REQUEST":
        return <FileCheck className="w-4 h-4 text-amber-600 dark:text-amber-400" />;
      case "BANK_CHANGE_APPROVED":
      case "UPGRADE_APPROVED":
        return <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />;
      case "BANK_CHANGE_REJECTED":
      case "UPGRADE_REJECTED":
        return <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400" />;
      default:
        return <Bell className="w-4 h-4 text-slate-500 dark:text-slate-400" />;
    }
  };

  const navItems = [
    { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
    { id: "properties", label: "Properties", icon: Building2 },
    { id: "tenants", label: "Tenants", icon: Users, managerOnly: true },
    { id: "renewals", label: "Renewals & Expiries", icon: CalendarClock },
    { id: "owners", label: "Owners", icon: UserCheck, managerOnly: true },
    { id: "payments", label: "Payments", icon: CreditCard },
    { id: "occupancy", label: "Occupancy", icon: CalendarRange },
    { id: "maintenance", label: "Maintenance", icon: Wrench },
    { id: "settings", label: "Settings", icon: Settings, managerOnly: true },
  ];

  const filteredItems = navItems.filter((item) => {
    if (isSuperAdmin) return true;
    if (userRole === "LANDLORD") {
      return [
        "dashboard",
        "properties",
        "tenants",
        "renewals",
        "payments",
        "occupancy",
        "maintenance",
      ].includes(item.id);
    }
    return !item.managerOnly || isPropertyManager;
  });

  const userInitial = userEmail ? userEmail.charAt(0).toUpperCase() : "U";

  return (
    <>
      {/* Mobile Backdrop */}
      {isMobileOpen && (
        <div
          className="fixed inset-0 bg-[#060B19]/60 z-40 lg:hidden transition-opacity duration-200"
          onClick={() => setIsMobileOpen(false)}
        />
      )}

      {/* Mobile Menu Trigger */}
      <div className="lg:hidden fixed top-4 left-4 z-30">
        <button
          type="button"
          onClick={() => setIsMobileOpen(true)}
          aria-label="Open navigation menu"
          className="p-2 rounded-lg bg-white dark:bg-[#0D1829] border border-slate-200 dark:border-slate-800 shadow-sm text-[#0A192F] dark:text-slate-100 active:translate-y-px transition-colors"
        >
          <Menu className="h-5 w-5" />
        </button>
      </div>

      {/* Sidebar Container */}
      <aside
        aria-label="Sidebar Navigation"
        aria-hidden={!isMobileOpen ? undefined : undefined}
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex flex-col max-h-screen overflow-hidden bg-white dark:bg-[#081021] border-r border-slate-200 dark:border-slate-800/90 transition-all duration-200 ease-out",
          isCollapsed ? "w-20" : "w-64",
          isMobileOpen
            ? "translate-x-0 visible pointer-events-auto"
            : "-translate-x-full invisible pointer-events-none lg:translate-x-0 lg:visible lg:pointer-events-auto",
        )}
      >
        {/* Header / Brand */}
        <div className="h-14 shrink-0 flex items-center justify-between px-4 border-b border-slate-200/80 dark:border-slate-800/80">
          {!isCollapsed && (
            <Link
              href={buildDashboardHref("dashboard", "general", currentSearch)}
              prefetch={false}
              onClick={(e) => {
                if (isPlainLeftClick(e)) {
                  e.preventDefault();
                  onViewChange("dashboard");
                  if (isMobileOpen) setIsMobileOpen(false);
                }
              }}
              className="flex items-center gap-2.5 pl-1 cursor-pointer"
            >
              <img
                src="/images/assets/logo.png"
                alt="PropertyStack Logo"
                className="h-7 w-auto"
              />
              <span className="font-semibold text-base tracking-tight whitespace-nowrap text-[#0A192F] dark:text-slate-50">
                PropertyStack
              </span>
            </Link>
          )}
          <div className={cn("hidden lg:block", isCollapsed && "mx-auto")}>
            <button
              type="button"
              onClick={toggleCollapsed}
              className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-[#13223D] transition-colors text-slate-500 hover:text-[#0A192F] dark:text-slate-400 dark:hover:text-slate-100 cursor-pointer"
              title={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            >
              {isCollapsed ? (
                <ChevronRight className="h-4 w-4" />
              ) : (
                <ChevronLeft className="h-4 w-4" />
              )}
            </button>
          </div>
          <button
            type="button"
            onClick={() => setIsMobileOpen(false)}
            aria-label="Close navigation menu"
            className="lg:hidden p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-[#13223D] text-slate-500 dark:text-slate-400"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Navigation Items */}
        <nav className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-3 space-y-1 custom-scrollbar">
          {!isCollapsed && (
            <p className="px-2.5 pt-1 pb-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Operations
            </p>
          )}
          {filteredItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeView === item.id;
            const itemHref = buildDashboardHref(
              item.id as PrimaryDashboardView,
              "general",
              currentSearch,
            );

            return (
              <Link
                key={item.id}
                href={itemHref}
                prefetch={false}
                aria-current={isActive ? "page" : undefined}
                onClick={(e) => {
                  if (isPlainLeftClick(e)) {
                    e.preventDefault();
                    onViewChange(item.id as DashboardView);
                    if (isMobileOpen) setIsMobileOpen(false);
                  }
                }}
                className={cn(
                  "w-full flex items-center gap-3 px-2.5 py-2 rounded-md transition-colors duration-150 group relative cursor-pointer",
                  isCollapsed && "justify-center px-0",
                  isActive
                    ? "bg-[#EFF6FF] dark:bg-[#0066FF]/15 text-[#0A192F] dark:text-white font-medium ring-1 ring-[#BFDBFE]/80 dark:ring-[#3B82F6]/30"
                    : "text-slate-600 dark:text-slate-400 hover:text-[#0A192F] dark:hover:text-slate-100 hover:bg-slate-100/80 dark:hover:bg-[#13223D]/70",
                )}
              >
                {isActive && !isCollapsed && (
                  <span className="absolute left-0 top-1.5 bottom-1.5 w-[2.5px] rounded-r bg-[#0066FF] dark:bg-[#3B82F6]" />
                )}
                <Icon
                  className={cn(
                    "h-[18px] w-[18px] flex-shrink-0 transition-colors",
                    isActive
                      ? "text-[#0066FF] dark:text-[#60A5FA]"
                      : "text-slate-500 dark:text-slate-400 group-hover:text-[#0A192F] dark:group-hover:text-slate-200",
                  )}
                />
                {!isCollapsed && (
                  <span className="text-[13.5px] whitespace-nowrap overflow-hidden text-ellipsis">
                    {item.label}
                  </span>
                )}
                {item.id === "payments" &&
                  !isCollapsed &&
                  stats?.underReviewPayments > 0 && (
                    <span className="ml-auto bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/60 text-[11px] font-mono font-medium tabular-nums px-1.5 py-0.5 rounded min-w-[20px] text-center leading-none">
                      {stats.underReviewPayments}
                    </span>
                  )}
              </Link>
            );
          })}
        </nav>

        {/* Notification Bell Section */}
        <div
          ref={notifRef}
          className="relative shrink-0 px-3 py-2 border-t border-slate-200/80 dark:border-slate-800/80"
        >
          <button
            type="button"
            onClick={() => setShowNotifications(!showNotifications)}
            className={cn(
              "w-full flex items-center gap-3 px-2.5 py-2 rounded-md transition-colors duration-150 group relative cursor-pointer",
              isCollapsed && "justify-center px-0",
              showNotifications
                ? "bg-[#EFF6FF] dark:bg-[#0066FF]/15 text-[#0A192F] dark:text-white ring-1 ring-[#BFDBFE]/80 dark:ring-[#3B82F6]/30"
                : "text-slate-600 dark:text-slate-400 hover:text-[#0A192F] dark:hover:text-slate-100 hover:bg-slate-100/80 dark:hover:bg-[#13223D]/70",
            )}
          >
            <div className="relative">
              <Bell className="h-[18px] w-[18px] flex-shrink-0" />
              {unreadCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 bg-rose-500 text-white text-[9px] font-mono font-semibold tabular-nums min-w-[16px] h-4 px-1 rounded-full flex items-center justify-center">
                  {unreadCount > 9 ? "9+" : unreadCount}
                </span>
              )}
            </div>
            {!isCollapsed && (
              <span className="text-[13.5px] font-medium whitespace-nowrap overflow-hidden text-ellipsis">
                Notifications
              </span>
            )}
          </button>

          {/* Notification Dropdown */}
          {showNotifications && (
            <div
              className={cn(
                "absolute z-[100] bg-white dark:bg-[#0D1829] border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl overflow-hidden animate-in fade-in slide-in-from-left-2 duration-150",
                isCollapsed
                  ? "left-full ml-3 bottom-0 w-80"
                  : "left-3 right-3 bottom-full mb-2 w-80 sm:w-[calc(100%-24px)]",
              )}
            >
              <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#0A1324]">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-[#0A192F] dark:text-slate-200">
                  Notifications
                </h4>
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={markAllRead}
                    className="text-[11px] font-medium text-[#0066FF] dark:text-[#60A5FA] hover:underline cursor-pointer"
                  >
                    Mark all read
                  </button>
                )}
              </div>
              <div className="max-h-72 overflow-y-auto custom-scrollbar">
                {notifications.length === 0 ? (
                  <div className="p-6 text-center text-slate-500 dark:text-slate-400 text-xs">
                    <Bell className="w-6 h-6 mx-auto mb-2 opacity-30" />
                    No notifications yet
                  </div>
                ) : (
                  notifications.slice(0, 10).map((n) => (
                    <div
                      key={n.id}
                      onClick={() => {
                        markAsRead(n.id);
                        if (
                          n.type === "PAYMENT_SUBMITTED" ||
                          n.type === "PAYMENT_APPROVED" ||
                          n.type === "PAYMENT_REJECTED"
                        ) {
                          onViewChange("payments");
                        } else if (n.type === "MAINTENANCE_CREATED") {
                          onViewChange("maintenance");
                        } else if (
                          n.type === "LEASE_EXPIRING" ||
                          n.type === "LEASE_EXPIRED" ||
                          n.type === "TENANT_LEASE_EXPIRING" ||
                          n.type.startsWith("LEASE_RENEWAL_")
                        ) {
                          onViewChange("renewals");
                        }
                        setSelectedNotification(n);
                        setShowNotifications(false);
                      }}
                      className={cn(
                        "flex items-start gap-3 p-3 border-b border-slate-100 dark:border-slate-800/80 transition-colors cursor-pointer",
                        !n.isRead
                          ? "bg-[#EFF6FF]/70 dark:bg-[#0066FF]/10 hover:bg-[#EFF6FF] dark:hover:bg-[#0066FF]/15"
                          : "hover:bg-slate-50 dark:hover:bg-[#13223D]/50",
                      )}
                    >
                      <div className="mt-0.5 flex-shrink-0">
                        {getNotifIcon(n.type)}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p
                          className={cn(
                            "text-xs truncate",
                            !n.isRead
                              ? "font-semibold text-[#0A192F] dark:text-slate-100"
                              : "font-medium text-slate-600 dark:text-slate-400",
                          )}
                        >
                          {n.title}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                          {n.message}
                        </p>
                        <p className="text-[10px] font-mono text-slate-400 dark:text-slate-500 mt-1">
                          {new Date(n.createdAt).toLocaleString(undefined, {
                            month: "short",
                            day: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </p>
                      </div>
                      {!n.isRead && (
                        <div className="w-1.5 h-1.5 rounded-full bg-[#0066FF] dark:bg-[#60A5FA] mt-1.5 flex-shrink-0" />
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        {/* Bottom Account & Controls */}
        <div className="shrink-0 p-3 border-t border-slate-200/80 dark:border-slate-800/80 bg-slate-50/70 dark:bg-[#060B19]/60 space-y-2">
          {!isCollapsed && userEmail && (
            <div className="px-2.5 py-2 bg-white dark:bg-[#0D1829] rounded-lg border border-slate-200/90 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="w-7 h-7 rounded-md bg-[#0A192F] dark:bg-[#0066FF] text-white flex items-center justify-center text-xs font-semibold shrink-0">
                  {userInitial}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[10px] uppercase font-medium tracking-wider text-slate-400 dark:text-slate-500">
                      Account
                    </span>
                    {userRole === "LANDLORD" ? (
                      <span className="text-[10px] px-1.5 py-0.5 rounded font-mono font-semibold uppercase tracking-wide leading-none bg-slate-100 text-slate-600 border border-slate-200 dark:bg-[#13223D] dark:text-slate-300 dark:border-slate-700">
                        LANDLORD
                      </span>
                    ) : (
                      plan && (
                        <span
                          className={cn(
                            "text-[10px] px-1.5 py-0.5 rounded font-mono font-semibold uppercase tracking-wide leading-none",
                            plan === "PRO"
                              ? "bg-[#EFF6FF] text-[#0052CC] border border-[#BFDBFE] dark:bg-[#0066FF]/20 dark:text-[#60A5FA] dark:border-[#3B82F6]/40"
                              : plan === "ENTERPRISE"
                                ? "bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60"
                                : "bg-slate-100 text-slate-600 border border-slate-200 dark:bg-[#13223D] dark:text-slate-300 dark:border-slate-700",
                          )}
                        >
                          {plan}
                        </span>
                      )
                    )}
                  </div>
                  <p className="text-xs font-medium truncate text-[#0A192F] dark:text-slate-100 mt-0.5">
                    {userEmail}
                  </p>
                </div>
              </div>
            </div>
          )}

          <div className={cn("space-y-1", isCollapsed ? "flex flex-col items-center" : "")}>
            <div
              className={cn(
                "flex items-center gap-2 px-1.5 py-1 rounded-md text-slate-600 dark:text-slate-400",
                isCollapsed ? "justify-center" : "",
              )}
            >
              <ThemeToggle />
              {!isCollapsed && (
                <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Appearance
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => setIsLogoutModalOpen(true)}
              className={cn(
                "flex items-center gap-3 px-2.5 py-2 w-full text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-md transition-colors duration-150 group cursor-pointer",
                isCollapsed && "justify-center px-0",
              )}
            >
              <LogOut className="h-[18px] w-[18px] shrink-0" />
              {!isCollapsed && (
                <span className="font-medium text-[13.5px]">Sign out</span>
              )}
            </button>
          </div>
        </div>
      </aside>

      {/* Notification Details Modal */}
      {selectedNotification && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[100] flex items-center justify-center p-4 sm:p-6"
        >
          <div
            className="absolute inset-0 bg-[#060B19]/65 backdrop-blur-[2px] transition-opacity"
            onClick={() => setSelectedNotification(null)}
          />
          <div className="relative w-full max-w-md rounded-xl bg-white dark:bg-[#0D1829] border border-slate-200 dark:border-slate-800 shadow-xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#0A1324]">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-white dark:bg-[#13223D] border border-slate-200 dark:border-slate-700 flex items-center justify-center">
                  {getNotifIcon(selectedNotification.type)}
                </div>
                <div>
                  <h3 className="font-semibold text-[#0A192F] dark:text-slate-50 text-sm leading-tight">
                    Notification
                  </h3>
                  <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                    {new Date(selectedNotification.createdAt).toLocaleString(
                      undefined,
                      {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      },
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedNotification(null)}
                aria-label="Close notification"
                className="p-1.5 rounded-md hover:bg-slate-200/70 dark:hover:bg-[#13223D] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>

            <div className="p-5">
              <h4 className="text-base font-semibold text-[#0A192F] dark:text-slate-50 mb-2">
                {selectedNotification.title}
              </h4>
              <p className="text-slate-600 dark:text-slate-300 leading-relaxed text-sm whitespace-pre-wrap">
                {selectedNotification.message}
              </p>
            </div>

            <div className="px-5 py-3.5 bg-slate-50/80 dark:bg-[#0A1324] border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setSelectedNotification(null)}
                className="h-9 px-3.5 rounded-lg bg-white dark:bg-[#0D1829] text-[#0A192F] dark:text-slate-200 border border-slate-200 dark:border-slate-800 font-medium text-sm hover:bg-slate-50 dark:hover:bg-[#13223D] transition-colors cursor-pointer"
              >
                Close
              </button>
              {(selectedNotification.type === "PAYMENT_SUBMITTED" ||
                selectedNotification.type === "PAYMENT_APPROVED" ||
                selectedNotification.type === "PAYMENT_REJECTED") && (
                  <button
                    type="button"
                    onClick={() => {
                      onViewChange("payments");
                      setSelectedNotification(null);
                    }}
                    className="h-9 px-3.5 rounded-lg bg-[#0A192F] hover:bg-[#112240] dark:bg-[#0066FF] dark:hover:bg-[#1A75FF] text-white font-medium text-sm transition-colors cursor-pointer"
                  >
                    Go to Payments
                  </button>
                )}
              {selectedNotification.type === "MAINTENANCE_CREATED" && (
                <button
                  type="button"
                  onClick={() => {
                    onViewChange("maintenance");
                    setSelectedNotification(null);
                  }}
                  className="h-9 px-3.5 rounded-lg bg-[#0A192F] hover:bg-[#112240] dark:bg-[#0066FF] dark:hover:bg-[#1A75FF] text-white font-medium text-sm transition-colors cursor-pointer"
                >
                  View Maintenance
                </button>
              )}
              {(selectedNotification.type === "LEASE_EXPIRING" ||
                selectedNotification.type === "LEASE_EXPIRED" ||
                selectedNotification.type === "TENANT_LEASE_EXPIRING" ||
                selectedNotification.type.startsWith("LEASE_RENEWAL_")) && (
                <button
                  type="button"
                  onClick={() => {
                    onViewChange("renewals");
                    setSelectedNotification(null);
                  }}
                  className="h-9 px-3.5 rounded-lg bg-[#0A192F] hover:bg-[#112240] dark:bg-[#0066FF] dark:hover:bg-[#1A75FF] text-white font-medium text-sm transition-colors cursor-pointer"
                >
                  View Renewals
                </button>
              )}
              {(selectedNotification.type === "UPGRADE_REJECTED" ||
                selectedNotification.type === "UPGRADE_APPROVED" ||
                selectedNotification.type === "SUBSCRIPTION_EXPIRING_7D" ||
                selectedNotification.type === "SUBSCRIPTION_EXPIRING_1D" ||
                selectedNotification.type === "SUBSCRIPTION_EXPIRED") && (
                  <button
                    type="button"
                    onClick={() => {
                      if (onOpenBilling) {
                        onOpenBilling();
                      } else {
                        onViewChange("settings");
                      }
                      setSelectedNotification(null);
                    }}
                    className="h-9 px-3.5 rounded-lg bg-[#0A192F] hover:bg-[#112240] dark:bg-[#0066FF] dark:hover:bg-[#1A75FF] text-white font-medium text-sm transition-colors cursor-pointer"
                  >
                    View Billing & Subscriptions
                  </button>
                )}
            </div>
          </div>
        </div>
      )}

      {/* Logout Confirmation Modal */}
      {isLogoutModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[100] flex items-center justify-center p-4 sm:p-6"
        >
          <div
            className="absolute inset-0 bg-[#060B19]/65 backdrop-blur-[2px] transition-opacity"
            onClick={() => setIsLogoutModalOpen(false)}
          />
          <div className="relative w-full max-w-sm rounded-xl bg-white dark:bg-[#0D1829] border border-slate-200 dark:border-slate-800 shadow-xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="p-6 text-center">
              <div className="w-11 h-11 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200/80 dark:border-rose-900/60 flex items-center justify-center mx-auto mb-4">
                <LogOut className="w-5 h-5 text-rose-600 dark:text-rose-400" />
              </div>
              <h3 className="font-semibold text-[#0A192F] dark:text-slate-50 text-base">
                Sign Out
              </h3>
              <p className="text-slate-500 dark:text-slate-400 text-sm mt-1.5">
                Are you sure you want to sign out? You will need to log back in
                to access your dashboard.
              </p>
            </div>

            <div className="px-5 py-3.5 bg-slate-50/80 dark:bg-[#0A1324] border-t border-slate-200 dark:border-slate-800 flex gap-2.5">
              <button
                type="button"
                onClick={() => setIsLogoutModalOpen(false)}
                className="flex-1 h-9 rounded-lg bg-white dark:bg-[#0D1829] text-[#0A192F] dark:text-slate-200 border border-slate-200 dark:border-slate-800 font-medium text-sm hover:bg-slate-50 dark:hover:bg-[#13223D] transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsLogoutModalOpen(false);
                  onLogout();
                }}
                className="flex-1 h-9 rounded-lg bg-rose-600 text-white font-medium text-sm hover:bg-rose-700 transition-colors cursor-pointer"
              >
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}

      <style jsx global>{`
        .custom-scrollbar::-webkit-scrollbar {
          width: 4px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
          background: transparent;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
          background: #cbd5e1;
          border-radius: 10px;
        }
        .dark .custom-scrollbar::-webkit-scrollbar-thumb {
          background: #1e293b;
        }
      `}</style>
    </>
  );
}
