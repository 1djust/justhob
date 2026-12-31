"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { apiFetch, API_BASE_URL } from "@/lib/api";
import { PropertiesList } from "@/components/properties/PropertiesList";
import { TenantsList } from "@/components/tenants/TenantsList";
import { LeaseExpiryPipeline } from "@/components/tenants/LeaseExpiryPipeline";
import { PaymentsList } from "@/components/payments/PaymentsList";
import { MaintenanceList } from "@/components/maintenance/MaintenanceList";
import { DashboardStats } from "@/components/dashboard/DashboardStats";
import { SubscriptionExpiryBanner } from "@/components/dashboard/SubscriptionExpiryBanner";
import { OverdueTenantsWidget } from "@/components/dashboard/OverdueTenantsWidget";
import { WorkspaceSettings } from "@/components/settings/WorkspaceSettings";
import { OwnerManagement } from "@/components/owners/OwnerManagement";
import { Sidebar } from "@/components/dashboard/Sidebar";
import { OccupancyTimeline } from "@/components/occupancy/OccupancyTimeline";
import { IdleTimeoutProvider } from "@/components/auth/IdleTimeoutProvider";
import { ShieldCheck, Landmark, Copy, Check } from "lucide-react";
import { resolveBankName } from "@/lib/nigerian-banks";
import { BankChangeRequestBanner } from "@/components/payments/BankChangeRequestBanner";
import { ManagerOnboardingWizard } from "@/components/onboarding/ManagerOnboardingWizard";
import { isMobileOnboardingSource } from "@/lib/register-draft-store";
import {
  useRealtime,
  REALTIME_DOM_EVENT,
  type RealtimeDomEventDetail,
} from "@/components/providers/RealtimeProvider";
import {
  buildDashboardHref,
  isPrimaryDashboardView,
  parseDashboardLocation,
  pushConsolePath,
  replaceConsolePath,
  useBrowserLocation,
  type DashboardSettingsTab,
  type PrimaryDashboardView,
} from "@/lib/console-navigation";

interface Workspace {
  id: string;
  name: string;
  plan: string;
  subscriptionExpiresAt?: string | null;
  bankCode?: string | null;
  accountNumber?: string | null;
  accountName?: string | null;
}

interface WorkspaceMember {
  workspace: Workspace;
  role: string;
  bankCode?: string | null;
  accountNumber?: string | null;
  accountName?: string | null;
}

interface User {
  id: string;
  email: string;
  name?: string;
  address?: string | null;
  occupation?: string | null;
  role: string;
  globalRole?: string;
  workspaces?: WorkspaceMember[];
  mustChangePassword?: boolean;
}

export default function DashboardPage(): React.JSX.Element {
  const params = useParams<{ view?: string[] }>();
  const serverFallbackHref = React.useMemo(() => {
    const segs = Array.isArray(params?.view) ? params.view : [];
    return segs.length > 0 ? `/dashboard/${segs.join("/")}` : "/dashboard";
  }, [params]);

  const browserLocation = useBrowserLocation(serverFallbackHref);
  const currentSearch = React.useMemo(() => {
    const qIdx = browserLocation.indexOf("?");
    return qIdx >= 0 ? browserLocation.slice(qIdx) : "";
  }, [browserLocation]);

  const parsedLocation = React.useMemo(
    () => parseDashboardLocation(browserLocation),
    [browserLocation],
  );

  const [user, setUser] = React.useState<User | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [authUnavailable, setAuthUnavailable] = React.useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = React.useState(false);
  const [profileAddress, setProfileAddress] = React.useState("");
  const [profileOccupation, setProfileOccupation] = React.useState("");
  const [savingProfile, setSavingProfile] = React.useState(false);
  const [profileError, setProfileError] = React.useState<string | null>(null);
  const [copiedDashboardAccount, setCopiedDashboardAccount] =
    React.useState(false);
  const isMobileHandoff = React.useSyncExternalStore(
    () => () => {},
    isMobileOnboardingSource,
    () => false,
  );
  const router = useRouter();
  const { joinWorkspace, isConnected } = useRealtime();

  const refreshUser = React.useCallback(async () => {
    try {
      const data = await apiFetch(`${API_BASE_URL}/api/auth/me`);
      if (data.user) {
        setUser(data.user);
      }
    } catch {
      // ignore transient refresh failure
    }
  }, []);

  const [selectedWorkspaceId, setSelectedWorkspaceId] = React.useState<
    string | null
  >(null);
  const [properties, setProperties] = React.useState<
    { id: string; name: string }[]
  >([]);
  const [leases, setLeases] = React.useState<{ id: string }[]>([]);

  const activeRole = user?.workspaces?.find(
    (w) => w.workspace.id === selectedWorkspaceId,
  )?.role;
  const isPropertyManager =
    activeRole === "PROPERTY_MANAGER" || activeRole === "LANDLORD";
  const canManageBilling = activeRole === "PROPERTY_MANAGER";

  const isRoleRestrictedView =
    activeRole === "LANDLORD" &&
    (parsedLocation.view === "owners" || parsedLocation.view === "settings");

  const activeView: PrimaryDashboardView = isRoleRestrictedView
    ? "dashboard"
    : parsedLocation.view;
  const settingsTab: DashboardSettingsTab = isRoleRestrictedView
    ? "general"
    : parsedLocation.settingsTab;

  const navigateDashboard = React.useCallback(
    (
      nextView: PrimaryDashboardView,
      nextSettingsTab: DashboardSettingsTab = "general",
    ) => {
      const targetHref = buildDashboardHref(
        nextView,
        nextSettingsTab,
        currentSearch,
      );
      pushConsolePath(targetHref);
    },
    [currentSearch],
  );

  // Normalize legacy query links (/dashboard?view=properties), invalid segments, or role-restricted paths without remounting
  React.useEffect(() => {
    if (loading) return;
    const expectedHref = isRoleRestrictedView
      ? buildDashboardHref("dashboard", "general", currentSearch)
      : parsedLocation.canonicalHref;
    if (browserLocation !== expectedHref) {
      replaceConsolePath(expectedHref);
    }
  }, [
    loading,
    isRoleRestrictedView,
    parsedLocation.canonicalHref,
    browserLocation,
    currentSearch,
  ]);

  const loadAuthMe = React.useCallback(async () => {
    setAuthUnavailable(false);
    for (let attempt = 0; attempt <= 1; attempt++) {
      try {
        const data = await apiFetch(`${API_BASE_URL}/api/auth/me`);
        if (
          data.user?.mustChangePassword &&
          data.user?.role !== "PROPERTY_MANAGER" &&
          data.user?.role !== "LANDLORD"
        ) {
          router.push("/login");
          return;
        }
        if (data.user?.globalRole === "TENANT") {
          try {
            const { supabase } = await import("@/lib/supabase");
            await supabase.auth.signOut();
          } catch (e) {
            console.error("Signout failed", e);
          }
          router.push("/login");
          return;
        }
        if (
          data.user?.globalRole === "SUPER_ADMIN" ||
          data.user?.role === "SUPER_ADMIN"
        ) {
          router.replace("/super-admin");
          return;
        }

        setUser(data.user);
        if (data.user?.workspaces?.length > 0) {
          const priority: Record<string, number> = {
            PROPERTY_MANAGER: 1,
            LANDLORD: 2,
            TENANT: 3,
            SUPER_ADMIN: 4,
          };
          const sortedWorkspaces = [...data.user.workspaces].sort((a, b) => {
            const pA = priority[a.role] ?? 99;
            const pB = priority[b.role] ?? 99;
            return pA - pB;
          });
          setSelectedWorkspaceId(
            (prev) => prev || sortedWorkspaces[0]?.workspace?.id || null,
          );
        }
        setLoading(false);
        return;
      } catch (err: unknown) {
        const status =
          typeof (err as { status?: unknown })?.status === "number"
            ? (err as { status: number }).status
            : 0;
        if (status === 401 || status === 403) {
          const currentLoc =
            typeof window !== "undefined"
              ? `${window.location.pathname}${window.location.search}`
              : "/dashboard";
          if (currentLoc !== "/dashboard" && currentLoc.startsWith("/dashboard")) {
            router.push(`/login?next=${encodeURIComponent(currentLoc)}`);
          } else {
            router.push("/login");
          }
          return;
        }
        if (attempt < 1) {
          await new Promise<void>((resolve) => setTimeout(resolve, 1200));
          continue;
        }
        setAuthUnavailable(true);
        setLoading(false);
      }
    }
  }, [router]);

  React.useEffect(() => {
    void loadAuthMe();
  }, [loadAuthMe]);

  const reloadWorkspaceEntities = React.useCallback(
    (wsId: string, scope: "all" | "properties" | "leases" = "all") => {
      if (scope === "all" || scope === "properties") {
        apiFetch(`${API_BASE_URL}/api/workspaces/${wsId}/properties`)
          .then((data) => setProperties(data.properties || []))
          .catch((e) => console.error("Failed to preload properties:", e));
      }
      if (scope === "all" || scope === "leases") {
        apiFetch(`${API_BASE_URL}/api/workspaces/${wsId}/leases`)
          .then((data) => setLeases(data.leases || []))
          .catch((e) => console.error("Failed to preload leases:", e));
      }
    },
    [],
  );

  // Join workspace socket room whenever workspace or socket connection changes
  React.useEffect(() => {
    if (selectedWorkspaceId) {
      joinWorkspace(selectedWorkspaceId);
    }
  }, [selectedWorkspaceId, isConnected, joinWorkspace]);

  // Preload properties & leases only when workspace changes (not on socket reconnect flips)
  React.useEffect(() => {
    if (selectedWorkspaceId) {
      reloadWorkspaceEntities(selectedWorkspaceId, "all");
    }
  }, [selectedWorkspaceId, reloadWorkspaceEntities]);

  React.useEffect(() => {
    const pendingScopes = new Set<"properties" | "leases">();
    let entityTimer: ReturnType<typeof setTimeout> | null = null;
    let userRefreshTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleEntityReload = (
      wsId: string,
      scope: "properties" | "leases",
    ) => {
      pendingScopes.add(scope);
      if (entityTimer !== null) return;
      entityTimer = setTimeout(() => {
        entityTimer = null;
        const needProps = pendingScopes.has("properties");
        const needLeases = pendingScopes.has("leases");
        pendingScopes.clear();
        if (needProps && needLeases) {
          reloadWorkspaceEntities(wsId, "all");
        } else if (needProps) {
          reloadWorkspaceEntities(wsId, "properties");
        } else if (needLeases) {
          reloadWorkspaceEntities(wsId, "leases");
        }
      }, 300);
    };

    const scheduleUserRefresh = () => {
      if (userRefreshTimer !== null) return;
      userRefreshTimer = setTimeout(() => {
        userRefreshTimer = null;
        void refreshUser();
      }, 300);
    };

    const handleRealtimeEvent = (evt: Event) => {
      const detail = (evt as CustomEvent<RealtimeDomEventDetail>).detail;
      if (!detail) return;

      const notifType = String(detail.data?.type ?? "");
      const isPlanOrAccountEvent =
        detail.type === "WORKSPACE_UPDATED" ||
        detail.type === "UPGRADE_REQUEST_UPDATED" ||
        detail.type === "OWNER_UPDATED" ||
        detail.type === "BANK_CHANGE_RESOLVED" ||
        detail.type === "RECONNECTED" ||
        detail.type === "TAB_VISIBLE" ||
        (detail.type === "NOTIFICATION_CREATED" &&
          (notifType.startsWith("UPGRADE_") ||
            notifType.startsWith("SUBSCRIPTION_")));

      if (isPlanOrAccountEvent) {
        scheduleUserRefresh();
      }

      if (!selectedWorkspaceId) return;

      if (
        detail.type === "PROPERTY_CREATED" ||
        detail.type === "PROPERTY_UPDATED" ||
        detail.type === "PROPERTY_DELETED" ||
        detail.type === "RECONNECTED" ||
        detail.type === "TAB_VISIBLE"
      ) {
        scheduleEntityReload(selectedWorkspaceId, "properties");
      }

      if (
        detail.type === "LEASE_UPDATED" ||
        detail.type === "LEASE_RENEWED" ||
        detail.type === "LEASE_RENEWAL_OFFER" ||
        detail.type === "LEASE_RENEWAL_APPROVAL_NEEDED" ||
        detail.type === "LEASE_RENEWAL_LANDLORD_APPROVED" ||
        detail.type === "LEASE_RENEWAL_LANDLORD_REJECTED" ||
        detail.type === "LEASE_RENEWAL_REJECTED" ||
        detail.type === "TENANT_CREATED" ||
        detail.type === "TENANT_DELETED" ||
        detail.type === "RECONNECTED" ||
        detail.type === "TAB_VISIBLE"
      ) {
        scheduleEntityReload(selectedWorkspaceId, "leases");
      }
    };

    window.addEventListener(REALTIME_DOM_EVENT, handleRealtimeEvent);
    return () => {
      window.removeEventListener(REALTIME_DOM_EVENT, handleRealtimeEvent);
      if (entityTimer !== null) clearTimeout(entityTimer);
      if (userRefreshTimer !== null) clearTimeout(userRefreshTimer);
    };
  }, [selectedWorkspaceId, refreshUser, reloadWorkspaceEntities]);

  const handleLogout = async () => {
    await apiFetch(`${API_BASE_URL}/api/auth/logout`, { method: "POST" });
    if (typeof window !== "undefined") {
      try {
        const { supabase } = await import("@/lib/supabase");
        await supabase.auth.signOut();
      } catch (e) {
        console.error("Local signout failed", e);
      }
    }
    router.push("/login");
  };

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-background">
        <div className="relative flex flex-col items-center gap-4 animate-in fade-in duration-500">
          <img
            src="/images/assets/logo-loading.webp"
            alt="PropertyStack Loading..."
            className="w-20 h-20 object-contain"
          />
          <span className="text-muted-foreground font-bold tracking-widest uppercase text-[10px] animate-pulse">
            PropertyStack
          </span>
        </div>
      </div>
    );
  }

  const renderActiveView = (): React.ReactNode => {
    if (!selectedWorkspaceId) {
      return null;
    }

    switch (activeView) {
      case "dashboard": {
        const activeMember = user?.workspaces?.find(
          (w) => w?.workspace?.id === selectedWorkspaceId,
        );
        const activeWorkspace = activeMember?.workspace;
        const displayAccount =
          activeRole === "LANDLORD" &&
          activeMember?.bankCode &&
          activeMember?.accountNumber
            ? activeMember
            : null;

        return (
          <div className="space-y-8 animate-in fade-in slide-in-from-bottom-6 duration-700">
            <div className="flex justify-between items-end mb-4">
              <h2 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-white">
                Dashboard
              </h2>
            </div>

            {canManageBilling && (
              <SubscriptionExpiryBanner
                workspaceId={selectedWorkspaceId}
                workspaceName={activeWorkspace?.name}
                plan={activeWorkspace?.plan}
                subscriptionExpiresAt={activeWorkspace?.subscriptionExpiresAt}
                canManageBilling={canManageBilling}
                onOpenBilling={() => navigateDashboard("settings", "billing")}
              />
            )}

            <DashboardStats
              workspaceId={selectedWorkspaceId}
              userName={
                user?.name?.split(" ")[0] ||
                user?.email?.split("@")[0] ||
                "there"
              }
              plan={activeWorkspace?.plan}
              canManageBilling={canManageBilling}
              onNavigate={(view) => navigateDashboard(view, "general")}
            />

            {activeRole === "LANDLORD" && selectedWorkspaceId && (
              <BankChangeRequestBanner
                workspaceId={selectedWorkspaceId}
                onResolved={refreshUser}
              />
            )}

            {activeRole === "LANDLORD" && (
              displayAccount?.accountNumber ? (
                <div className="rounded-xl border border-[#BFDBFE] dark:border-[#3B82F6]/30 bg-[#EFF6FF]/60 dark:bg-[#0D1829] px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-start sm:items-center gap-3.5 min-w-0">
                    <div className="w-10 h-10 rounded-lg bg-[#0A192F] dark:bg-[#0066FF] text-white flex items-center justify-center shrink-0">
                      <Landmark className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold uppercase tracking-wider text-[#0052CC] dark:text-[#60A5FA]">
                          Tenant Rent Payment Account
                        </span>
                        <span className="inline-flex items-center px-2 py-0.5 rounded bg-white/80 dark:bg-[#13223D] border border-[#BFDBFE] dark:border-[#3B82F6]/30 text-[10px] font-medium text-slate-600 dark:text-slate-300">
                          Managed by Property Manager
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1">
                        <span className="text-sm font-semibold text-[#0A192F] dark:text-slate-100">
                          {resolveBankName(displayAccount.bankCode)}
                        </span>
                        <span className="inline-flex items-center gap-1.5 font-mono text-base font-bold tabular-nums text-[#0A192F] dark:text-white">
                          {displayAccount.accountNumber}
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(
                                displayAccount.accountNumber || "",
                              );
                              setCopiedDashboardAccount(true);
                              setTimeout(
                                () => setCopiedDashboardAccount(false),
                                1800,
                              );
                            }}
                            className="p-1 rounded hover:bg-[#BFDBFE]/50 dark:hover:bg-[#13223D] text-slate-500 hover:text-[#0066FF] dark:text-slate-400 dark:hover:text-[#60A5FA] transition-colors cursor-pointer"
                            aria-label="Copy tenant rent payment account number"
                            title="Copy account number"
                          >
                            {copiedDashboardAccount ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </span>
                        {displayAccount.accountName && (
                          <span className="text-sm font-medium text-slate-700 dark:text-slate-300 truncate">
                            · {displayAccount.accountName}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Account tenants transfer rent into for your properties.
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1829] px-5 py-4 flex items-center gap-3">
                  <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-[#13223D] text-slate-500 dark:text-slate-400 flex items-center justify-center shrink-0">
                    <Landmark className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-[#0A192F] dark:text-slate-50">
                      Tenant Rent Payment Account
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Your Property Manager has not configured a rent payment bank account yet.
                    </p>
                  </div>
                </div>
              )
            )}

            <OverdueTenantsWidget workspaceId={selectedWorkspaceId} />

            <div className="relative rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-8 shadow-sm">
              <div className="flex justify-between items-center mb-8">
                <div>
                  <h3 className="text-xl font-bold tracking-tight text-zinc-900 dark:text-white">
                    Active Workspaces
                  </h3>
                  <p className="text-xs font-semibold text-zinc-500 uppercase tracking-wider mt-1">
                    Manage your team and roles
                  </p>
                </div>
              </div>

              <div className="relative">
                {user?.workspaces && user.workspaces.length > 0 ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {user.workspaces.map((member) => (
                      <div
                        key={member.workspace?.id}
                        onClick={() => {
                          setSelectedWorkspaceId(member.workspace.id);
                          window.scrollTo({ top: 0, behavior: "smooth" });
                        }}
                        className={`group relative flex flex-col p-6 rounded-2xl border transition-all duration-200 cursor-pointer ${
                          selectedWorkspaceId === member.workspace?.id
                            ? "bg-zinc-900 dark:bg-zinc-800 text-white border-zinc-900 dark:border-zinc-700 shadow-md"
                            : "bg-zinc-50 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700 hover:shadow-sm"
                        }`}
                      >
                        <div className="flex justify-between items-start mb-6">
                          <div
                            className={`p-3 rounded-xl ${selectedWorkspaceId === member.workspace?.id ? "bg-white/10 text-white" : "bg-white dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 shadow-sm border border-zinc-200 dark:border-zinc-700"}`}
                          >
                            <img
                              src="/images/assets/logo.png"
                              alt="PropertyStack"
                              className="w-5 h-5 object-contain"
                            />
                          </div>
                          <div
                            className={`px-3 py-1 rounded-md text-[10px] font-bold uppercase tracking-wider ${
                              selectedWorkspaceId === member.workspace?.id
                                ? "bg-white/20 text-white"
                                : "bg-zinc-200 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300"
                            }`}
                          >
                            {member.role.replace("_", " ")}
                          </div>
                        </div>
                        <h4 className="text-lg font-bold tracking-tight mb-2">
                          {member.workspace?.name}
                        </h4>
                        <div className="mt-auto pt-4 flex items-center justify-between">
                          <span
                            className={`text-[10px] font-medium ${selectedWorkspaceId === member.workspace?.id ? "text-zinc-400" : "text-zinc-500"}`}
                          >
                            {member.role === "PROPERTY_MANAGER" ||
                            member.role === "LANDLORD"
                              ? "Full Access"
                              : "View Only"}
                          </span>
                          {selectedWorkspaceId === member.workspace?.id && (
                            <ShieldCheck className="w-4 h-4 text-emerald-400" />
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : user?.globalRole === "SUPER_ADMIN" ? (
                  <div className="text-center py-10 px-6 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white/60 dark:bg-zinc-900/60 backdrop-blur-sm max-w-lg mx-auto">
                    <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-500 flex items-center justify-center mx-auto mb-4">
                      <ShieldCheck className="w-6 h-6" />
                    </div>
                    <h3 className="text-base font-bold text-foreground mb-1">
                      Super Administrator Account
                    </h3>
                    <p className="text-xs text-muted-foreground mb-5 max-w-sm mx-auto">
                      You are authenticated with platform-wide privileges. You can create workspaces here or launch the dedicated God Mode console to oversee all tenants and telemetry.
                    </p>
                    <Link
                      href="/super-admin"
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-900 text-xs font-bold transition-all shadow-md hover:scale-[1.02]"
                    >
                      <ShieldCheck className="w-4 h-4 text-emerald-400 dark:text-emerald-600" />
                      Open Super Admin Console ↗
                    </Link>
                  </div>
                ) : (
                  <p className="text-zinc-500 text-center py-12 font-medium">
                    You are not a member of any workspaces yet.
                  </p>
                )}
              </div>
            </div>
          </div>
        );
      }
      case "properties":
        return (
          <PropertiesList
            workspaceId={selectedWorkspaceId}
            onPropertiesLoaded={setProperties}
            isPropertyManager={activeRole === "PROPERTY_MANAGER"}
            plan={
              user?.workspaces?.find(
                (w) => w?.workspace?.id === selectedWorkspaceId,
              )?.workspace?.plan
            }
            canManageBilling={canManageBilling}
          />
        );
      case "tenants":
        return isPropertyManager ? (
          <TenantsList
            workspaceId={selectedWorkspaceId}
            properties={properties}
            onLeasesLoaded={setLeases}
            managerName={user?.name}
            canRequestLegalDraft={activeRole === "PROPERTY_MANAGER"}
          />
        ) : null;
      case "renewals":
        return isPropertyManager ? (
          <LeaseExpiryPipeline
            workspaceId={selectedWorkspaceId}
            userRole={activeRole}
            currentUserId={user?.id}
          />
        ) : null;
      case "owners":
        return activeRole === "PROPERTY_MANAGER" ? (
          <OwnerManagement workspaceId={selectedWorkspaceId} />
        ) : null;
      case "payments":
        return (
          <PaymentsList
            workspaceId={selectedWorkspaceId}
            leases={leases}
            isPropertyManager={activeRole === "PROPERTY_MANAGER"}
            plan={
              user?.workspaces?.find(
                (w) => w?.workspace?.id === selectedWorkspaceId,
              )?.workspace?.plan
            }
            canManageBilling={canManageBilling}
            onManageOwners={
              activeRole === "PROPERTY_MANAGER"
                ? () => navigateDashboard("owners")
                : undefined
            }
          />
        );
      case "occupancy":
        return (
          <div className="h-[750px]">
            <OccupancyTimeline workspaceId={selectedWorkspaceId} />
          </div>
        );
      case "maintenance":
        return (
          <MaintenanceList
            workspaceId={selectedWorkspaceId}
            isPropertyManager={activeRole === "PROPERTY_MANAGER"}
          />
        );
      case "settings":
        return activeRole === "PROPERTY_MANAGER" ? (
          <WorkspaceSettings
            key={selectedWorkspaceId}
            workspaceId={selectedWorkspaceId}
            initialTab={settingsTab}
            activeTab={settingsTab}
            onTabChange={(nextTab) => navigateDashboard("settings", nextTab)}
            currentSearch={currentSearch}
            expectedPlan={
              user?.workspaces?.find(
                (w) => w?.workspace?.id === selectedWorkspaceId,
              )?.workspace?.plan
            }
            user={user}
            onUserUpdated={refreshUser}
          />
        ) : null;
      default:
        return null;
    }
  };

  if (authUnavailable) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-6">
        <div className="max-w-md w-full rounded-2xl border border-border bg-card p-6 text-center space-y-4 shadow-sm">
          <h2 className="text-lg font-bold text-foreground">
            Service temporarily unavailable
          </h2>
          <p className="text-sm text-muted-foreground">
            We could not reach the server to verify your session. Your account has not been signed out.
          </p>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              void loadAuthMe();
            }}
            className="inline-flex items-center justify-center rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 transition-colors"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (user && user.globalRole !== "SUPER_ADMIN" && !selectedWorkspaceId) {
    return (
      <IdleTimeoutProvider>
        <ManagerOnboardingWizard
          user={user}
          isMobileHandoff={isMobileHandoff}
          onCompleted={(updatedUser, newWorkspaceId) => {
            setUser(updatedUser);
            setSelectedWorkspaceId(newWorkspaceId);
          }}
          onLogout={handleLogout}
        />
      </IdleTimeoutProvider>
    );
  }

  return (
    <IdleTimeoutProvider>
      <div className="min-h-screen bg-background flex">
        <Sidebar
          activeView={activeView}
          onViewChange={(view) => {
            if (isPrimaryDashboardView(view)) {
              navigateDashboard(view, "general");
            }
          }}
          onOpenBilling={() => navigateDashboard("settings", "billing")}
          onSubscriptionEvent={refreshUser}
          isPropertyManager={isPropertyManager}
          userEmail={user?.email}
          plan={
            user?.workspaces?.find(
              (w) => w?.workspace?.id === selectedWorkspaceId,
            )?.workspace?.plan
          }
          onLogout={handleLogout}
          workspaceId={selectedWorkspaceId}
          isSuperAdmin={user?.globalRole === "SUPER_ADMIN"}
          userRole={activeRole}
          currentSearch={currentSearch}
          onCollapseChange={setSidebarCollapsed}
        />

        <main
          className={`flex-1 transition-all duration-200 min-h-screen min-w-0 ${
            sidebarCollapsed ? "lg:ml-20" : "lg:ml-64"
          }`}
        >
          <div className="max-w-7xl mx-auto p-4 md:p-6 lg:p-8 pb-24">
            {renderActiveView()}
          </div>
        </main>

        {!loading &&
          user &&
          Boolean(selectedWorkspaceId) &&
          user.globalRole !== "SUPER_ADMIN" &&
          isPropertyManager &&
          (!user.address?.trim() || !user.occupation?.trim()) && (
            <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setProfileError(null);
                  setSavingProfile(true);
                  try {
                    const res = await apiFetch(
                      `${API_BASE_URL}/api/auth/complete-profile`,
                      {
                        method: "POST",
                        body: JSON.stringify({
                          address: profileAddress.trim(),
                          occupation: profileOccupation.trim(),
                        }),
                      },
                    );
                    if (res.user) {
                      setUser(res.user);
                    }
                  } catch (err) {
                    setProfileError(
                      err instanceof Error
                        ? err.message
                        : "Failed to save profile details.",
                    );
                  } finally {
                    setSavingProfile(false);
                  }
                }}
                className="bg-card border border-border rounded-2xl shadow-2xl p-6 max-w-md w-full space-y-4"
              >
                <div>
                  <h2 className="text-lg font-bold text-foreground">
                    Complete Your Legal Profile
                  </h2>
                  <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                    Your current house address and occupation are required for
                    lease agreements so they auto-populate without re-typing.
                  </p>
                </div>

                {profileError && (
                  <p className="text-xs font-medium text-rose-600 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 rounded-xl p-2.5">
                    {profileError}
                  </p>
                )}

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-foreground block">
                    Current House Address *
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    value={profileAddress}
                    onChange={(e) => setProfileAddress(e.target.value)}
                    placeholder="e.g. 15 Admiralty Way, Lekki, Lagos"
                    className="w-full px-3.5 py-2.5 text-xs rounded-xl border border-border bg-background text-foreground focus:outline-none focus:border-primary"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-foreground block">
                    Occupation *
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    value={profileOccupation}
                    onChange={(e) => setProfileOccupation(e.target.value)}
                    placeholder="e.g. Property Manager, Business Owner"
                    className="w-full px-3.5 py-2.5 text-xs rounded-xl border border-border bg-background text-foreground focus:outline-none focus:border-primary"
                  />
                </div>

                <button
                  type="submit"
                  disabled={savingProfile}
                  className="w-full py-2.5 rounded-xl bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {savingProfile ? "Saving..." : "Save & Continue"}
                </button>
              </form>
            </div>
          )}
      </div>
    </IdleTimeoutProvider>
  );
}

// aria-label
