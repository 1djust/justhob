"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { apiFetch, API_BASE_URL } from "@/lib/api";
import { PropertiesList } from "@/components/properties/PropertiesList";
import { TenantsList } from "@/components/tenants/TenantsList";
import { PaymentsList } from "@/components/payments/PaymentsList";
import { MaintenanceList } from "@/components/maintenance/MaintenanceList";
import { DashboardStats } from "@/components/dashboard/DashboardStats";
import { OverdueTenantsWidget } from "@/components/dashboard/OverdueTenantsWidget";
import { WorkspaceSettings } from "@/components/settings/WorkspaceSettings";
import { OwnerManagement } from "@/components/owners/OwnerManagement";
import { Sidebar } from "@/components/dashboard/Sidebar";
import {
  AdminDashboard,
  type AdminTab,
} from "@/components/admin/AdminDashboard";
import { OccupancyTimeline } from "@/components/occupancy/OccupancyTimeline";
import { IdleTimeoutProvider } from "@/components/auth/IdleTimeoutProvider";
import { Plus, ShieldCheck, Landmark, Copy, Check } from "lucide-react";
import { resolveBankName } from "@/lib/nigerian-banks";
import { BankChangeRequestBanner } from "@/components/payments/BankChangeRequestBanner";

interface Workspace {
  id: string;
  name: string;
  plan: string;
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

type DashboardView =
  | "dashboard"
  | "properties"
  | "tenants"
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
  | "admin-audit-trail"
  | "admin-mobile-releases";

export default function DashboardPage() {
  const [user, setUser] = React.useState<User | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [creatingWorkspace, setCreatingWorkspace] = React.useState(false);
  const [profileAddress, setProfileAddress] = React.useState("");
  const [profileOccupation, setProfileOccupation] = React.useState("");
  const [savingProfile, setSavingProfile] = React.useState(false);
  const [profileError, setProfileError] = React.useState<string | null>(null);
  const [activeView, setActiveView] =
    React.useState<DashboardView>("dashboard");
  const [settingsInitialTab, setSettingsInitialTab] = React.useState<
    "general" | "payout" | "billing"
  >("general");
  const [copiedDashboardAccount, setCopiedDashboardAccount] =
    React.useState(false);
  const router = useRouter();

  const openPayoutSettings = React.useCallback(() => {
    setSettingsInitialTab("payout");
    setActiveView("settings");
  }, []);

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

  React.useEffect(() => {
    apiFetch(`${API_BASE_URL}/api/auth/me`)
      .then(async (data) => {
        if (
          data.user?.mustChangePassword &&
          data.user?.role !== "PROPERTY_MANAGER" &&
          data.user?.role !== "LANDLORD"
        ) {
          router.push("/login");
          return;
        }
        // Block tenant users from accessing the web dashboard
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

        // Strict Isolation: Super Admins are restricted exclusively to the God Mode console (/super-admin)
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
      })
      .catch(() => {
        router.push("/login");
      });
  }, [router]);

  React.useEffect(() => {
    if (selectedWorkspaceId) {
      // Preload properties
      apiFetch(
        `${API_BASE_URL}/api/workspaces/${selectedWorkspaceId}/properties`,
      )
        .then((data) => setProperties(data.properties || []))
        .catch((e) => console.error("Failed to preload properties:", e));

      // Preload leases
      apiFetch(`${API_BASE_URL}/api/workspaces/${selectedWorkspaceId}/leases`)
        .then((data) => setLeases(data.leases || []))
        .catch((e) => console.error("Failed to preload leases:", e));
    }
  }, [selectedWorkspaceId]);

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

  const createInitialWorkspace = async () => {
    setCreatingWorkspace(true);
    try {
      await apiFetch(`${API_BASE_URL}/api/workspaces`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "My Properties" }),
      });
      window.location.reload();
    } catch (e) {
      console.error(e);
    } finally {
      setCreatingWorkspace(false);
    }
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

  const renderActiveView = () => {
    if (activeView.startsWith("admin-") && user?.globalRole === "SUPER_ADMIN") {
      return (
        <AdminDashboard
          activeTab={activeView.replace("admin-", "") as AdminTab}
          setActiveTab={(tab) => setActiveView(`admin-${tab}` as DashboardView)}
        />
      );
    }

    if (!selectedWorkspaceId) {
      return (
        <div className="flex flex-col items-center justify-center min-h-[60vh] px-4">
          <div className="rounded-[2.5rem] border border-white/20 dark:border-zinc-800 bg-white/50 dark:bg-zinc-900/50 backdrop-blur-xl p-12 shadow-2xl text-center max-w-md w-full animate-in zoom-in-95 duration-500">
            <div className="w-20 h-20 bg-zinc-900 dark:bg-white rounded-3xl mx-auto mb-8 flex items-center justify-center shadow-2xl">
              <Plus className="w-10 h-10 text-white dark:text-zinc-950" />
            </div>
            <h3 className="text-3xl font-bold mb-4 tracking-tighter text-zinc-900 dark:text-white">
              Get Started
            </h3>
            <p className="text-zinc-600 dark:text-zinc-400 mb-10 leading-relaxed font-medium">
              You need to create a Workspace to start managing your properties
              and tenants.
            </p>
            <button
              onClick={createInitialWorkspace}
              disabled={creatingWorkspace}
              className="w-full bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 px-8 py-4 rounded-2xl text-sm font-bold hover:opacity-90 transition-all active:scale-[0.98] disabled:opacity-50 shadow-xl"
            >
              {creatingWorkspace
                ? "Creating..."
                : 'Create "My Properties" Workspace'}
            </button>
          </div>
        </div>
      );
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
            : activeWorkspace;

        return (
          <div className="space-y-8 animate-in fade-in slide-in-from-bottom-6 duration-700">
            <div className="flex justify-between items-end mb-4">
              <h2 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-white">
                Dashboard
              </h2>
            </div>

            <DashboardStats
              workspaceId={selectedWorkspaceId}
              userName={
                user?.name?.split(" ")[0] ||
                user?.email?.split("@")[0] ||
                "there"
              }
              plan={activeWorkspace?.plan}
              canManageBilling={canManageBilling}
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
            isPropertyManager={isPropertyManager}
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
      case "owners":
        return isPropertyManager ? (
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
            onConfigureBank={
              activeRole === "PROPERTY_MANAGER" ? openPayoutSettings : undefined
            }
            onManageOwners={
              activeRole === "PROPERTY_MANAGER"
                ? () => setActiveView("owners")
                : undefined
            }
          />
        );
      case "occupancy":
        return (
          <div className="h-[750px]">
            <OccupancyTimeline workspaceId={selectedWorkspaceId!} />
          </div>
        );
      case "maintenance":
        return (
          <MaintenanceList
            workspaceId={selectedWorkspaceId}
            isPropertyManager={isPropertyManager}
          />
        );
      case "settings":
        return isPropertyManager ? (
          <WorkspaceSettings
            key={`${selectedWorkspaceId}-${settingsInitialTab}`}
            workspaceId={selectedWorkspaceId}
            initialTab={settingsInitialTab}
          />
        ) : null;
      case "admin-overview":
      case "admin-users":
      case "admin-workspaces":
      case "admin-upgrades":
      case "admin-errors":
      case "admin-payments":
      case "admin-security":
      case "admin-legal-leases":
      case "admin-audit-trail":
        return user?.globalRole === "SUPER_ADMIN" ? (
          <AdminDashboard
            activeTab={activeView.replace("admin-", "") as AdminTab}
            setActiveTab={(tab) =>
              setActiveView(`admin-${tab}` as DashboardView)
            }
          />
        ) : null;
      default:
        return null;
    }
  };

  return (
    <IdleTimeoutProvider>
      <div className="min-h-screen bg-background flex">
        <Sidebar
          activeView={activeView}
          onViewChange={(view) => {
            if (view === "settings") {
              setSettingsInitialTab("general");
            }
            setActiveView(view);
          }}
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
        />

        <main className="flex-1 lg:ml-64 transition-all duration-300 min-h-screen">
          <div className="max-w-7xl mx-auto p-4 md:p-6 lg:p-8 pb-24">
            {renderActiveView()}
          </div>
        </main>

        {!loading &&
          user &&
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
