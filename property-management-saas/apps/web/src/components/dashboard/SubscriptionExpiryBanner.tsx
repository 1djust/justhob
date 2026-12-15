"use client";

import * as React from "react";
import { AlertTriangle, Clock, ShieldCheck, ArrowRight, X } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { apiFetch, API_BASE_URL } from "@/lib/api";

const WARNING_7D_MS = 7 * 24 * 60 * 60 * 1000;
const WARNING_1D_MS = 24 * 60 * 60 * 1000;
const PENDING_RECEIPT_GRACE_MS = 48 * 60 * 60 * 1000;

interface UpgradeRequestSummary {
  id: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  requestedPlan: string;
}

export interface SubscriptionExpiryBannerProps {
  workspaceId: string;
  workspaceName?: string;
  plan?: string;
  subscriptionExpiresAt?: string | null;
  canManageBilling: boolean;
  onOpenBilling: () => void;
}

type BannerStage =
  | { kind: "HIDDEN" }
  | {
      kind: "PENDING_REVIEW";
      isGracePeriod: boolean;
      cycleAnchor: string;
      formattedExpiry: string;
    }
  | {
      kind: "EXPIRING_1D";
      hoursRemaining: number;
      cycleAnchor: string;
      formattedExpiry: string;
    }
  | {
      kind: "EXPIRING_7D";
      daysRemaining: number;
      cycleAnchor: string;
      formattedExpiry: string;
    };

export function evaluateDashboardExpiryBannerStage(params: {
  plan?: string;
  subscriptionExpiresAt?: string | null;
  hasPendingUpgradeRequest: boolean;
  nowMs?: number;
}): BannerStage {
  const normalizedPlan = (params.plan ?? "FREE").toUpperCase();
  if (
    (normalizedPlan !== "PRO" && normalizedPlan !== "ENTERPRISE") ||
    !params.subscriptionExpiresAt
  ) {
    return { kind: "HIDDEN" };
  }

  const expiryDate = new Date(params.subscriptionExpiresAt);
  const expiryMs = expiryDate.getTime();
  if (Number.isNaN(expiryMs)) {
    return { kind: "HIDDEN" };
  }

  const nowMs = params.nowMs ?? Date.now();
  const remainingMs = expiryMs - nowMs;
  const cycleAnchor = expiryDate.toISOString().slice(0, 10);
  const formattedExpiry = expiryDate.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });

  if (remainingMs <= 0) {
    const elapsedPastMs = nowMs - expiryMs;
    if (
      params.hasPendingUpgradeRequest &&
      elapsedPastMs < PENDING_RECEIPT_GRACE_MS
    ) {
      return {
        kind: "PENDING_REVIEW",
        isGracePeriod: true,
        cycleAnchor,
        formattedExpiry,
      };
    }
    return { kind: "HIDDEN" };
  }

  if (remainingMs > WARNING_7D_MS) {
    return { kind: "HIDDEN" };
  }

  if (params.hasPendingUpgradeRequest) {
    return {
      kind: "PENDING_REVIEW",
      isGracePeriod: false,
      cycleAnchor,
      formattedExpiry,
    };
  }

  if (remainingMs <= WARNING_1D_MS) {
    const hoursRemaining = Math.max(
      1,
      Math.ceil(remainingMs / (60 * 60 * 1000)),
    );
    return {
      kind: "EXPIRING_1D",
      hoursRemaining,
      cycleAnchor,
      formattedExpiry,
    };
  }

  const daysRemaining = Math.max(
    2,
    Math.ceil(remainingMs / (24 * 60 * 60 * 1000)),
  );
  return {
    kind: "EXPIRING_7D",
    daysRemaining,
    cycleAnchor,
    formattedExpiry,
  };
}

function buildDailySnoozeKey(
  workspaceId: string,
  cycleAnchor: string,
  nowMs: number,
): string {
  const todayIso = new Date(nowMs).toISOString().slice(0, 10);
  return `ps_sub_expiry_snooze_${workspaceId}_${cycleAnchor}_${todayIso}`;
}

export function SubscriptionExpiryBanner({
  workspaceId,
  workspaceName,
  plan,
  subscriptionExpiresAt,
  canManageBilling,
  onOpenBilling,
}: SubscriptionExpiryBannerProps): React.JSX.Element | null {
  const [nowMs, setNowMs] = React.useState<number>(() => Date.now());

  React.useEffect(() => {
    const intervalId = window.setInterval(() => {
      setNowMs(Date.now());
    }, 60_000);
    return () => window.clearInterval(intervalId);
  }, []);

  const [snoozedKey, setSnoozedKey] = React.useState<string | null>(() => {
    if (typeof window === "undefined" || !subscriptionExpiresAt) return null;
    const anchor = subscriptionExpiresAt.slice(0, 10);
    const key = buildDailySnoozeKey(workspaceId, anchor, Date.now());
    try {
      return window.localStorage.getItem(key) === "1" ? key : null;
    } catch {
      return null;
    }
  });

  const normalizedPlan = (plan ?? "FREE").toUpperCase();
  const isPaidWithExpiry =
    canManageBilling &&
    (normalizedPlan === "PRO" || normalizedPlan === "ENTERPRISE") &&
    Boolean(subscriptionExpiresAt);

  const isWithinWindow = React.useMemo(() => {
    if (!isPaidWithExpiry || !subscriptionExpiresAt) return false;
    const expiryMs = new Date(subscriptionExpiresAt).getTime();
    if (Number.isNaN(expiryMs)) return false;
    const diff = expiryMs - nowMs;
    return diff <= WARNING_7D_MS && diff > -PENDING_RECEIPT_GRACE_MS;
  }, [isPaidWithExpiry, subscriptionExpiresAt, nowMs]);

  const { data: upgradeRequests = [], isPending: isLoadingRequests } = useQuery<
    UpgradeRequestSummary[]
  >({
    queryKey: ["upgrade-requests", workspaceId],
    queryFn: async () => {
      const res = await apiFetch(
        `${API_BASE_URL}/api/workspaces/${workspaceId}/upgrade-requests`,
        { credentials: "include", silent: true },
      );
      return (res.upgradeRequests || []) as UpgradeRequestSummary[];
    },
    enabled: Boolean(workspaceId) && isWithinWindow,
    retry: 1,
  });

  if (!canManageBilling || !isWithinWindow || isLoadingRequests) {
    return null;
  }

  const hasPendingUpgradeRequest = upgradeRequests.some(
    (r) => r.status === "PENDING",
  );

  const stage = evaluateDashboardExpiryBannerStage({
    plan: normalizedPlan,
    subscriptionExpiresAt,
    hasPendingUpgradeRequest,
    nowMs,
  });

  if (stage.kind === "HIDDEN") {
    return null;
  }

  const activeSnoozeKey = buildDailySnoozeKey(
    workspaceId,
    stage.cycleAnchor,
    nowMs,
  );
  const isSnoozedToday =
    stage.kind === "EXPIRING_7D" &&
    (snoozedKey === activeSnoozeKey ||
      (typeof window !== "undefined" &&
        (() => {
          try {
            return window.localStorage.getItem(activeSnoozeKey) === "1";
          } catch {
            return false;
          }
        })()));

  if (isSnoozedToday) {
    return null;
  }

  const wsLabel = workspaceName ? `"${workspaceName}"` : "your workspace";

  if (stage.kind === "PENDING_REVIEW") {
    return (
      <div
        role="status"
        className="rounded-2xl border border-[#0066FF]/25 bg-[#EFF6FF]/85 dark:bg-[#0D1829] px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm"
      >
        <div className="flex items-start gap-3.5 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-[#0066FF]/15 text-[#0066FF] dark:text-[#60A5FA] flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-[#0A192F] dark:text-white">
              {stage.isGracePeriod
                ? "48-Hour Verification Grace Active — Renewal Under Review"
                : "Renewal Receipt Under Verification"}
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 leading-relaxed">
              Your uploaded renewal receipt for {wsLabel} is awaiting Super
              Admin verification. Your <strong>{normalizedPlan}</strong>{" "}
              features remain active without interruption.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onOpenBilling}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#0066FF] hover:bg-[#0052CC] text-white text-xs font-bold shadow-sm transition-colors shrink-0 cursor-pointer"
        >
          View Billing
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  if (stage.kind === "EXPIRING_1D") {
    const hrs = stage.hoursRemaining;
    return (
      <div
        role="alert"
        className="rounded-2xl border border-rose-300 dark:border-rose-800/70 bg-rose-50/90 dark:bg-rose-950/35 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm"
      >
        <div className="flex items-start gap-3.5 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-extrabold text-rose-950 dark:text-rose-100">
                {normalizedPlan} Subscription Expires Within {hrs}{" "}
                {hrs === 1 ? "Hour" : "Hours"}
              </h3>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-400/30">
                Final Reminder
              </span>
            </div>
            <p className="text-xs text-rose-900/85 dark:text-rose-200/85 mt-1 leading-relaxed">
              Your <strong>{normalizedPlan}</strong> plan for {wsLabel} expires
              on <strong>{stage.formattedExpiry}</strong>. Upload your renewal
              receipt now to enjoy uninterrupted {normalizedPlan} access
              (including a 48-hour verification grace window).
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onOpenBilling}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-sm transition-colors shrink-0 cursor-pointer"
        >
          Renew Now
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  const days = stage.daysRemaining;
  return (
    <div
      role="status"
      className="rounded-2xl border border-amber-300/90 dark:border-amber-700/60 bg-amber-50/90 dark:bg-amber-950/30 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm"
    >
      <div className="flex items-start gap-3.5 min-w-0">
        <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0">
          <Clock className="w-5 h-5" />
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-extrabold text-amber-950 dark:text-amber-100">
              {normalizedPlan} Subscription Expiring in {days} Days
            </h3>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-400/35">
              Save 10% Yearly
            </span>
          </div>
          <p className="text-xs text-amber-900/85 dark:text-amber-200/85 mt-1 leading-relaxed">
            Your <strong>{normalizedPlan}</strong> subscription for {wsLabel}{" "}
            ends on <strong>{stage.formattedExpiry}</strong>. Renew early with
            zero lost days — new Monthly or Yearly validity stacks directly onto
            your current expiry date.
          </p>
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
        <button
          type="button"
          onClick={onOpenBilling}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#0A192F] hover:bg-[#13294B] dark:bg-[#0066FF] dark:hover:bg-[#0052CC] text-white text-xs font-bold shadow-sm transition-colors cursor-pointer"
        >
          Renew Subscription
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => {
            try {
              window.localStorage.setItem(activeSnoozeKey, "1");
            } catch {
              // Ignore storage quota errors
            }
            setSnoozedKey(activeSnoozeKey);
          }}
          aria-label="Remind me tomorrow"
          title="Remind me tomorrow"
          className="p-2 rounded-xl text-amber-800/70 hover:text-amber-950 hover:bg-amber-200/50 dark:text-amber-300/70 dark:hover:text-amber-100 dark:hover:bg-amber-900/40 transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
