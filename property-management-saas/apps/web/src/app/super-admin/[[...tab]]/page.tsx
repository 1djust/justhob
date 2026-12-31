"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { apiFetch, API_BASE_URL } from "@/lib/api";
import { AdminDashboard, type AdminTab } from "@/components/admin/AdminDashboard";
import {
  ShieldCheck,
  ShieldAlert,
  Activity,
  Users,
  Building2,
  TrendingUp,
  AlertOctagon,
  DollarSign,
  FileCheck,
  History,
  LogOut,
  Lock,
  Smartphone,
} from "lucide-react";
import { toast } from "sonner";
import { ThemeToggle } from "@/components/ThemeToggle";
import { IdleTimeoutProvider } from "@/components/auth/IdleTimeoutProvider";
import {
  buildSuperAdminHref,
  isPlainLeftClick,
  isSuperAdminTab,
  parseSuperAdminLocation,
  pushConsolePath,
  replaceConsolePath,
  useBrowserLocation,
  type SuperAdminTab,
} from "@/lib/console-navigation";

interface AdminUser {
  id: string;
  email: string;
  name?: string;
  role: string;
  globalRole?: string;
}

const TABS: Array<{
  id: AdminTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "overview", label: "Overview", icon: Activity },
  { id: "workspaces", label: "Workspaces", icon: Building2 },
  { id: "users", label: "Users Management", icon: Users },
  { id: "mobile-releases", label: "Mobile Releases", icon: Smartphone },
  { id: "upgrades", label: "Upgrade Requests", icon: TrendingUp },
  { id: "errors", label: "System Logs", icon: AlertOctagon },
  { id: "payments", label: "Payments", icon: DollarSign },
  { id: "security", label: "Security & MFA", icon: Lock },
  { id: "legal-leases", label: "Legal Leases", icon: FileCheck },
  { id: "audit-trail", label: "Manager Audit Trail", icon: History },
];

export default function SuperAdminPage(): React.JSX.Element {
  const router = useRouter();
  const params = useParams<{ tab?: string[] }>();
  const serverFallbackHref = React.useMemo(() => {
    const segs = Array.isArray(params?.tab) ? params.tab : [];
    return segs.length > 0 ? `/super-admin/${segs.join("/")}` : "/super-admin";
  }, [params]);

  const browserLocation = useBrowserLocation(serverFallbackHref);
  const parsedLocation = React.useMemo(
    () => parseSuperAdminLocation(browserLocation),
    [browserLocation],
  );
  const activeTab: AdminTab = parsedLocation.tab;

  const [user, setUser] = React.useState<AdminUser | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [showLogoutConfirm, setShowLogoutConfirm] = React.useState(false);
  const [isLoggingOut, setIsLoggingOut] = React.useState(false);

  const handleTabChange = React.useCallback((nextTab: AdminTab) => {
    const safeTab: SuperAdminTab = isSuperAdminTab(nextTab)
      ? nextTab
      : "overview";
    pushConsolePath(buildSuperAdminHref(safeTab));
  }, []);

  React.useEffect(() => {
    if (loading) return;
    if (browserLocation !== parsedLocation.canonicalHref) {
      replaceConsolePath(parsedLocation.canonicalHref);
    }
  }, [loading, browserLocation, parsedLocation.canonicalHref]);

  React.useEffect(() => {
    let isMounted = true;

    apiFetch(`${API_BASE_URL}/api/auth/me`)
      .then((data) => {
        if (!isMounted) return;
        if (!data?.user) {
          router.push("/admin/login");
          return;
        }

        if (
          data.user.globalRole !== "SUPER_ADMIN" &&
          data.user.role !== "SUPER_ADMIN"
        ) {
          toast.error("Access denied. Super Admin privileges required.");
          router.push("/dashboard");
          return;
        }

        setUser(data.user);
        setLoading(false);
      })
      .catch((err) => {
        if (!isMounted) return;
        console.error("Super Admin auth check failed:", err);
        router.push("/admin/login");
      });

    return () => {
      isMounted = false;
    };
  }, [router]);

  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && showLogoutConfirm && !isLoggingOut) {
        setShowLogoutConfirm(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [showLogoutConfirm, isLoggingOut]);

  const handleLogout = async () => {
    setIsLoggingOut(true);
    try {
      await apiFetch(`${API_BASE_URL}/api/auth/logout`, { method: "POST" });
      const { supabase } = await import("@/lib/supabase");
      await supabase.auth.signOut();
    } catch (err) {
      console.error("Logout error:", err);
    } finally {
      router.push("/admin/login");
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#060B19] flex flex-col items-center justify-center text-slate-400">
        <div className="w-12 h-12 rounded-full border-2 border-[#0066FF]/20 border-t-[#0066FF] animate-spin mb-4" />
        <p className="text-sm font-mono tracking-wider uppercase">
          Authenticating Super Admin Session...
        </p>
      </div>
    );
  }

  return (
    <IdleTimeoutProvider redirectTo="/admin/login">
      <div className="min-h-screen bg-background text-foreground flex flex-col transition-colors duration-200">
      {/* Top God-Mode Command Bar */}
      <header className="h-16 border-b border-slate-200 dark:border-slate-800/90 bg-white/95 dark:bg-[#081021]/95 backdrop-blur-md px-6 flex items-center justify-between sticky top-0 z-50 transition-colors duration-200">
        <Link
          href="/super-admin"
          prefetch={false}
          onClick={(e) => {
            if (isPlainLeftClick(e)) {
              e.preventDefault();
              handleTabChange("overview");
            }
          }}
          className="flex items-center gap-3 cursor-pointer"
        >
          <div className="w-9 h-9 rounded-xl bg-[#EFF6FF] dark:bg-[#0066FF]/15 border border-[#BFDBFE] dark:border-[#3B82F6]/30 flex items-center justify-center text-[#0066FF] dark:text-[#60A5FA]">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-extrabold tracking-tight text-[#0A192F] dark:text-slate-50 text-base">
                PropertyStack
              </span>
              <span className="px-2 py-0.5 text-[9px] font-mono font-black uppercase tracking-wider rounded-md bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/25">
                GOD MODE
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              Super Administrator Control Center
            </p>
          </div>
        </Link>

        {/* Global telemetry & Admin Profile */}
        <div className="flex items-center gap-3 md:gap-4">
          <div className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100/80 dark:bg-[#0D1829] border border-slate-200 dark:border-slate-800 text-xs">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span className="text-muted-foreground font-mono font-medium">
              System: Operational
            </span>
          </div>

          <div className="text-right hidden sm:block">
            <div className="text-xs font-bold text-foreground">
              {user?.name || "Super Admin"}
            </div>
            <div className="text-[11px] text-muted-foreground font-mono">
              {user?.email}
            </div>
          </div>

          <div className="pl-1 border-l border-border/60 flex items-center gap-2">
            <ThemeToggle />

            <button
              onClick={() => setShowLogoutConfirm(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/10 dark:hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-500/20 text-xs font-bold transition-all cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Workspace Layout */}
      <div className="flex-1 flex">
        {/* Navigation Sidebar */}
        <aside
          aria-label="Super Admin Navigation"
          className="hidden md:flex flex-col justify-between fixed top-16 bottom-0 left-0 z-40 w-64 border-r border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#081021] p-4 overflow-hidden transition-colors duration-200"
        >
          <nav className="flex-1 min-h-0 overflow-y-auto space-y-1 pr-1">
            <div className="px-3 pb-2 text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Platform Governance
            </div>
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              const tabHref = buildSuperAdminHref(tab.id as SuperAdminTab);
              return (
                <Link
                  key={tab.id}
                  href={tabHref}
                  prefetch={false}
                  aria-current={isActive ? "page" : undefined}
                  onClick={(e) => {
                    if (isPlainLeftClick(e)) {
                      e.preventDefault();
                      handleTabChange(tab.id);
                    }
                  }}
                  className={`group relative w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                    isActive
                      ? "bg-[#EFF6FF] dark:bg-[#0066FF]/15 text-[#0A192F] dark:text-white ring-1 ring-[#BFDBFE]/80 dark:ring-[#3B82F6]/30"
                      : "text-slate-600 dark:text-slate-400 hover:text-[#0A192F] dark:hover:text-slate-100 hover:bg-slate-100/80 dark:hover:bg-[#13223D]/70"
                  }`}
                >
                  {isActive && (
                    <span className="absolute left-0 top-1.5 bottom-1.5 w-[2.5px] rounded-r bg-[#0066FF] dark:bg-[#3B82F6]" />
                  )}
                  <Icon
                    className={`w-4 h-4 transition-colors ${isActive ? "text-[#0066FF] dark:text-[#60A5FA]" : "text-slate-500 dark:text-slate-400 group-hover:text-[#0A192F] dark:group-hover:text-slate-200"}`}
                  />
                  <span>{tab.label}</span>
                </Link>
              );
            })}
          </nav>

          <div className="shrink-0 mt-4 p-3.5 rounded-2xl bg-slate-50/90 dark:bg-[#0D1829] border border-slate-200/90 dark:border-slate-800 text-[11px] text-muted-foreground space-y-1.5">
            <div className="flex justify-between">
              <span>Security Level:</span>
              <span className="text-[#0066FF] dark:text-[#60A5FA] font-mono font-bold">
                Tier-4 Root
              </span>
            </div>
            <div className="flex justify-between">
              <span>API Gateway:</span>
              <span className="text-[#0A192F] dark:text-slate-100 font-mono font-medium">
                Render Prod
              </span>
            </div>
          </div>
        </aside>

        {/* Content Area */}
        <main className="flex-1 min-w-0 md:ml-64 p-4 md:p-6 lg:p-8 bg-background transition-colors duration-200">
          <div className="max-w-7xl mx-auto space-y-6">
            {/* Mobile Tab Pills */}
            <div className="md:hidden flex gap-2 overflow-x-auto pb-2 scrollbar-none">
              {TABS.map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id;
                const tabHref = buildSuperAdminHref(tab.id as SuperAdminTab);
                return (
                  <Link
                    key={tab.id}
                    href={tabHref}
                    prefetch={false}
                    aria-current={isActive ? "page" : undefined}
                    onClick={(e) => {
                      if (isPlainLeftClick(e)) {
                        e.preventDefault();
                        handleTabChange(tab.id);
                      }
                    }}
                    className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs whitespace-nowrap font-semibold transition-all cursor-pointer ${
                      isActive
                        ? "bg-[#EFF6FF] dark:bg-[#0066FF]/15 text-[#0A192F] dark:text-white border border-[#BFDBFE] dark:border-[#3B82F6]/35"
                        : "bg-card text-slate-600 dark:text-slate-400 border border-border"
                    }`}
                  >
                    <Icon
                      className={`w-3.5 h-3.5 ${isActive ? "text-[#0066FF] dark:text-[#60A5FA]" : ""}`}
                    />
                    <span>{tab.label}</span>
                  </Link>
                );
              })}
            </div>

            {/* Embedded Live Admin Dashboard */}
            <AdminDashboard
              activeTab={activeTab}
              setActiveTab={handleTabChange}
            />
          </div>
        </main>
      </div>

      {/* Logout Confirmation Modal */}
      {showLogoutConfirm && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 sm:p-6 animate-in fade-in duration-150">
          <div
            className="absolute inset-0 bg-[#060B19]/65 backdrop-blur-sm transition-opacity"
            onClick={() => !isLoggingOut && setShowLogoutConfirm(false)}
          />
          <div className="relative w-full max-w-sm rounded-3xl bg-card border border-border shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
            {/* Modal Header */}
            <div className="flex flex-col items-center justify-center pt-8 pb-3 text-center px-6">
              <div className="w-16 h-16 rounded-2xl bg-rose-500/10 border border-rose-500/25 flex items-center justify-center mb-4 text-rose-600 dark:text-rose-400">
                <ShieldAlert className="w-8 h-8" />
              </div>
              <h3 className="font-extrabold text-foreground text-xl tracking-tight">
                End Admin Session?
              </h3>
              <span className="mt-1 px-2.5 py-0.5 text-[10px] font-mono font-bold uppercase tracking-wider rounded-md bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20">
                Revoke Elevated Privileges
              </span>
            </div>

            {/* Modal Body */}
            <div className="px-6 pb-6 text-center">
              <p className="text-muted-foreground text-sm leading-relaxed">
                Are you sure you want to sign out of the God Mode Console? You
                will be returned to the Admin Gateway and will need your Master
                Security Key to re-authenticate.
              </p>
            </div>

            {/* Modal Action Buttons */}
            <div className="p-4 bg-muted/40 border-t border-border flex gap-3">
              <button
                disabled={isLoggingOut}
                onClick={() => setShowLogoutConfirm(false)}
                className="flex-1 py-2.5 rounded-xl bg-card hover:bg-muted text-foreground border border-border font-bold text-sm shadow-sm transition-all disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                disabled={isLoggingOut}
                onClick={handleLogout}
                className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-sm shadow-sm active:scale-[0.98] transition-all flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {isLoggingOut ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    <span>Signing out...</span>
                  </>
                ) : (
                  <>
                    <LogOut className="w-4 h-4" />
                    <span>Sign Out</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
      </div>
    </IdleTimeoutProvider>
  );
}
