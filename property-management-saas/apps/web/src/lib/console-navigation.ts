"use client";

import * as React from "react";

export const PRIMARY_DASHBOARD_VIEWS = [
  "dashboard",
  "properties",
  "tenants",
  "renewals",
  "owners",
  "payments",
  "occupancy",
  "maintenance",
  "settings",
] as const;

export type PrimaryDashboardView = (typeof PRIMARY_DASHBOARD_VIEWS)[number];

export const DASHBOARD_SETTINGS_TABS = [
  "general",
  "profile",
  "security",
  "billing",
] as const;

export type DashboardSettingsTab = (typeof DASHBOARD_SETTINGS_TABS)[number];

export const SUPER_ADMIN_TABS = [
  "overview",
  "workspaces",
  "users",
  "mobile-releases",
  "upgrades",
  "errors",
  "payments",
  "security",
  "legal-leases",
  "audit-trail",
] as const;

export type SuperAdminTab = (typeof SUPER_ADMIN_TABS)[number];

const CONSOLE_NAV_EVENT = "propertystack:console-nav";

export function isPrimaryDashboardView(
  value: string | null | undefined,
): value is PrimaryDashboardView {
  if (!value) return false;
  return (PRIMARY_DASHBOARD_VIEWS as readonly string[]).includes(value);
}

export function isDashboardSettingsTab(
  value: string | null | undefined,
): value is DashboardSettingsTab {
  if (!value) return false;
  return (DASHBOARD_SETTINGS_TABS as readonly string[]).includes(value);
}

export function isSuperAdminTab(
  value: string | null | undefined,
): value is SuperAdminTab {
  if (!value) return false;
  return (SUPER_ADMIN_TABS as readonly string[]).includes(value);
}

export function isPlainLeftClick(
  event: React.MouseEvent<HTMLAnchorElement>,
): boolean {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey &&
    !event.defaultPrevented
  );
}

export function buildDashboardHref(
  view: PrimaryDashboardView,
  settingsTab: DashboardSettingsTab = "general",
  currentSearch: string = "",
): string {
  let basePath = "/dashboard";
  if (view === "settings") {
    basePath =
      settingsTab === "general"
        ? "/dashboard/settings"
        : `/dashboard/settings/${settingsTab}`;
  } else if (view !== "dashboard") {
    basePath = `/dashboard/${view}`;
  }

  if (currentSearch) {
    const rawQuery = currentSearch.startsWith("?")
      ? currentSearch.slice(1)
      : currentSearch;
    const params = new URLSearchParams(rawQuery);
    if (params.get("source") === "mobile") {
      return `${basePath}?source=mobile`;
    }
  }

  return basePath;
}

export interface ParsedDashboardLocation {
  view: PrimaryDashboardView;
  settingsTab: DashboardSettingsTab;
  canonicalHref: string;
}

export function parseDashboardLocation(
  locationStr: string,
): ParsedDashboardLocation {
  const parsed = new URL(
    locationStr.startsWith("/") ? locationStr : `/${locationStr}`,
    "https://propertystack.local",
  );
  const rawSegments = parsed.pathname
    .replace(/^\/dashboard\/?/, "")
    .split("/")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  const queryView = (
    parsed.searchParams.get("view") ||
    parsed.searchParams.get("tab") ||
    ""
  )
    .trim()
    .toLowerCase();
  const querySubTab = (
    parsed.searchParams.get("subtab") ||
    parsed.searchParams.get("section") ||
    parsed.searchParams.get("tab") ||
    ""
  )
    .trim()
    .toLowerCase();

  if (rawSegments.length === 0) {
    if (isDashboardSettingsTab(queryView) && queryView !== "general") {
      return {
        view: "settings",
        settingsTab: queryView,
        canonicalHref: buildDashboardHref("settings", queryView, parsed.search),
      };
    }

    if (isPrimaryDashboardView(queryView)) {
      const resolvedSubTab =
        queryView === "settings" && isDashboardSettingsTab(querySubTab)
          ? querySubTab
          : "general";
      return {
        view: queryView,
        settingsTab: resolvedSubTab,
        canonicalHref: buildDashboardHref(
          queryView,
          resolvedSubTab,
          parsed.search,
        ),
      };
    }

    return {
      view: "dashboard",
      settingsTab: "general",
      canonicalHref: buildDashboardHref("dashboard", "general", parsed.search),
    };
  }

  if (rawSegments[0] === "settings") {
    const candidateSub = rawSegments[1] || querySubTab || "general";
    const resolvedSubTab: DashboardSettingsTab = isDashboardSettingsTab(
      candidateSub,
    )
      ? candidateSub
      : "general";
    return {
      view: "settings",
      settingsTab: resolvedSubTab,
      canonicalHref: buildDashboardHref(
        "settings",
        resolvedSubTab,
        parsed.search,
      ),
    };
  }

  if (rawSegments.length === 1 && isPrimaryDashboardView(rawSegments[0])) {
    const resolvedView = rawSegments[0];
    return {
      view: resolvedView,
      settingsTab: "general",
      canonicalHref: buildDashboardHref(resolvedView, "general", parsed.search),
    };
  }

  return {
    view: "dashboard",
    settingsTab: "general",
    canonicalHref: buildDashboardHref("dashboard", "general", parsed.search),
  };
}

export function buildSuperAdminHref(tab: SuperAdminTab): string {
  return tab === "overview" ? "/super-admin" : `/super-admin/${tab}`;
}

export interface ParsedSuperAdminLocation {
  tab: SuperAdminTab;
  canonicalHref: string;
}

export function parseSuperAdminLocation(
  locationStr: string,
): ParsedSuperAdminLocation {
  const parsed = new URL(
    locationStr.startsWith("/") ? locationStr : `/${locationStr}`,
    "https://propertystack.local",
  );
  const rawSegments = parsed.pathname
    .replace(/^\/super-admin\/?/, "")
    .split("/")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  const queryTab = (
    parsed.searchParams.get("tab") ||
    parsed.searchParams.get("view") ||
    ""
  )
    .trim()
    .toLowerCase();

  if (rawSegments.length === 0) {
    if (isSuperAdminTab(queryTab)) {
      return {
        tab: queryTab,
        canonicalHref: buildSuperAdminHref(queryTab),
      };
    }
    return {
      tab: "overview",
      canonicalHref: "/super-admin",
    };
  }

  if (rawSegments.length === 1 && isSuperAdminTab(rawSegments[0])) {
    return {
      tab: rawSegments[0],
      canonicalHref: buildSuperAdminHref(rawSegments[0]),
    };
  }

  return {
    tab: "overview",
    canonicalHref: "/super-admin",
  };
}

export function pushConsolePath(nextHref: string): void {
  if (typeof window === "undefined") return;
  const current = `${window.location.pathname}${window.location.search}`;
  if (current === nextHref) return;
  window.history.pushState(window.history.state, "", nextHref);
  window.dispatchEvent(new Event(CONSOLE_NAV_EVENT));
}

export function replaceConsolePath(nextHref: string): void {
  if (typeof window === "undefined") return;
  const current = `${window.location.pathname}${window.location.search}`;
  if (current === nextHref) return;
  window.history.replaceState(window.history.state, "", nextHref);
  window.dispatchEvent(new Event(CONSOLE_NAV_EVENT));
}

function subscribeBrowserLocation(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }
  window.addEventListener("popstate", onStoreChange);
  window.addEventListener(CONSOLE_NAV_EVENT, onStoreChange);
  return () => {
    window.removeEventListener("popstate", onStoreChange);
    window.removeEventListener(CONSOLE_NAV_EVENT, onStoreChange);
  };
}

export function useBrowserLocation(serverFallbackHref: string): string {
  return React.useSyncExternalStore(
    subscribeBrowserLocation,
    () => `${window.location.pathname}${window.location.search}`,
    () => serverFallbackHref,
  );
}

/**
 * Validates an internal post-login redirect target so open-redirects are impossible.
 */
export function sanitizeInternalDashboardRedirect(
  candidate: string | null | undefined,
): string | null {
  if (!candidate) return null;
  const trimmed = candidate.trim();
  if (
    !trimmed.startsWith("/dashboard") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\") ||
    trimmed.includes("://")
  ) {
    return null;
  }
  return trimmed;
}
