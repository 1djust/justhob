import { prisma } from "../lib/database";
import { clearWorkspaceCache, deleteMeCacheForUser, meCache } from "../lib/cache";
import { escapeHtml, renderEmailLayout } from "../lib/email-template";
import { sendEmail } from "../lib/mailer";

export type WorkspacePlanTier = "FREE" | "PRO" | "ENTERPRISE";
export type PaidWorkspacePlanTier = "PRO" | "ENTERPRISE";

export type SubscriptionNotificationType =
  | "SUBSCRIPTION_EXPIRING_7D"
  | "SUBSCRIPTION_EXPIRING_1D"
  | "SUBSCRIPTION_EXPIRED";

export const PENDING_RECEIPT_GRACE_MS = 48 * 60 * 60 * 1000;
export const WARNING_7D_MS = 7 * 24 * 60 * 60 * 1000;
export const WARNING_1D_MS = 24 * 60 * 60 * 1000;

export interface RealtimeEmitter {
  to: (room: string) => {
    emit: (event: string, payload: unknown) => void;
  };
}

export interface SubscriptionManagerRecipient {
  userId: string;
  email: string;
  name: string | null;
}

export interface EvaluatedWorkspaceSnapshot {
  id: string;
  name: string;
  plan: WorkspacePlanTier;
  subscriptionExpiresAt: Date | null;
  hasPendingUpgradeRequest: boolean;
  managers: SubscriptionManagerRecipient[];
}

export type SubscriptionStageDecision =
  | { stage: "ACTIVE" }
  | {
      stage: "EXPIRING_7D";
      daysRemaining: number;
      cycleAnchor: string;
      expiresAt: Date;
    }
  | {
      stage: "EXPIRING_1D";
      hoursRemaining: number;
      cycleAnchor: string;
      expiresAt: Date;
    }
  | {
      stage: "GRACE_PENDING_REVIEW";
      graceEndsAt: Date;
      cycleAnchor: string;
      expiresAt: Date;
    }
  | {
      stage: "EXPIRED_DOWNGRADE";
      expiredPlan: PaidWorkspacePlanTier;
      cycleAnchor: string;
      expiresAt: Date;
    };

export interface SubscriptionReconcileSummary {
  checkedCount: number;
  warned7dCount: number;
  warned1dCount: number;
  graceHeldCount: number;
  downgradedCount: number;
  downgradedWorkspaceIds: string[];
}

export interface SubscriptionLifecycleStore {
  listPaidWorkspacesWithExpiry: () => Promise<EvaluatedWorkspaceSnapshot[]>;
  getWorkspaceSnapshot: (
    workspaceId: string,
  ) => Promise<EvaluatedWorkspaceSnapshot | null>;
  atomicDowngradeToFree: (
    workspaceId: string,
    expectedPlan: PaidWorkspacePlanTier,
  ) => Promise<boolean>;
  hasNotificationForCycle: (params: {
    userId: string;
    type: SubscriptionNotificationType;
    workspaceId: string;
    cycleAnchor: string;
  }) => Promise<boolean>;
  createInAppNotification: (params: {
    userId: string;
    title: string;
    message: string;
    type: SubscriptionNotificationType;
  }) => Promise<{
    id: string;
    userId: string;
    title: string;
    message: string;
    type: string;
    isRead: boolean;
    createdAt: Date;
  }>;
  sendTransactionalEmail: (params: {
    to: string;
    subject: string;
    plainText: string;
    html: string;
  }) => Promise<void>;
  invalidateCaches: (workspaceId: string, managerUserIds: string[]) => void;
}

export interface ReconcileOptions {
  now?: Date;
  dryRun?: boolean;
  io?: RealtimeEmitter;
  store?: SubscriptionLifecycleStore;
}

/**
 * Adds calendar months while clamping end-of-month dates safely in UTC
 * (e.g. Jan 31 + 1 month -> Feb 28/29 instead of overflowing into March).
 */
export function addMonthsClamped(baseDate: Date, months: number): Date {
  const year = baseDate.getUTCFullYear();
  const monthIndex = baseDate.getUTCMonth() + months;
  const targetYear = year + Math.floor(monthIndex / 12);
  const normalizedMonth = ((monthIndex % 12) + 12) % 12;

  const lastDayOfTargetMonth = new Date(
    Date.UTC(targetYear, normalizedMonth + 1, 0),
  ).getUTCDate();
  const clampedDay = Math.min(baseDate.getUTCDate(), lastDayOfTargetMonth);

  return new Date(
    Date.UTC(
      targetYear,
      normalizedMonth,
      clampedDay,
      baseDate.getUTCHours(),
      baseDate.getUTCMinutes(),
      baseDate.getUTCSeconds(),
      baseDate.getUTCMilliseconds(),
    ),
  );
}

/**
 * Calculates the new subscription expiration timestamp upon Super Admin approval.
 * - Same-tier early renewal (`PRO -> PRO` or `ENTERPRISE -> ENTERPRISE`) stacks onto `currentExpiresAt`.
 * - Tier upgrades (`FREE -> *`, `PRO -> ENTERPRISE`) or post-expiry renewals start from `now`.
 */
export function calculateApprovedSubscriptionExpiry(params: {
  currentPlan: WorkspacePlanTier;
  requestedPlan: PaidWorkspacePlanTier;
  currentExpiresAt: Date | null;
  durationMonths: number;
  now?: Date;
}): Date {
  const now = params.now ?? new Date();
  const isSameTierActiveRenewal =
    params.currentPlan === params.requestedPlan &&
    params.currentExpiresAt !== null &&
    params.currentExpiresAt.getTime() > now.getTime();

  const anchorDate = isSameTierActiveRenewal ? params.currentExpiresAt! : now;
  return addMonthsClamped(anchorDate, params.durationMonths);
}

export function formatCycleAnchor(expiresAt: Date): string {
  return expiresAt.toISOString().slice(0, 10);
}

/**
 * Pure policy evaluation for a workspace's subscription lifecycle stage.
 */
export function evaluateSubscriptionStage(params: {
  plan: WorkspacePlanTier;
  subscriptionExpiresAt: Date | null;
  hasPendingUpgradeRequest: boolean;
  now?: Date;
}): SubscriptionStageDecision {
  const { plan, subscriptionExpiresAt, hasPendingUpgradeRequest } = params;
  if (plan === "FREE" || subscriptionExpiresAt === null) {
    return { stage: "ACTIVE" };
  }

  const nowMs = (params.now ?? new Date()).getTime();
  const expiryMs = subscriptionExpiresAt.getTime();
  const remainingMs = expiryMs - nowMs;
  const cycleAnchor = formatCycleAnchor(subscriptionExpiresAt);

  if (remainingMs <= 0) {
    const elapsedPastExpiryMs = nowMs - expiryMs;
    if (
      hasPendingUpgradeRequest &&
      elapsedPastExpiryMs < PENDING_RECEIPT_GRACE_MS
    ) {
      return {
        stage: "GRACE_PENDING_REVIEW",
        graceEndsAt: new Date(expiryMs + PENDING_RECEIPT_GRACE_MS),
        cycleAnchor,
        expiresAt: subscriptionExpiresAt,
      };
    }

    return {
      stage: "EXPIRED_DOWNGRADE",
      expiredPlan: plan,
      cycleAnchor,
      expiresAt: subscriptionExpiresAt,
    };
  }

  if (remainingMs <= WARNING_1D_MS) {
    const hoursRemaining = Math.max(
      1,
      Math.ceil(remainingMs / (60 * 60 * 1000)),
    );
    return {
      stage: "EXPIRING_1D",
      hoursRemaining,
      cycleAnchor,
      expiresAt: subscriptionExpiresAt,
    };
  }

  if (remainingMs <= WARNING_7D_MS) {
    const daysRemaining = Math.max(
      2,
      Math.ceil(remainingMs / (24 * 60 * 60 * 1000)),
    );
    return {
      stage: "EXPIRING_7D",
      daysRemaining,
      cycleAnchor,
      expiresAt: subscriptionExpiresAt,
    };
  }

  return { stage: "ACTIVE" };
}

function buildCycleReferenceTag(workspaceId: string, cycleAnchor: string): string {
  return `[Cycle ${cycleAnchor} · ${workspaceId.slice(0, 8)}]`;
}

function getPublicDashboardBillingUrl(): string {
  const base =
    process.env.FRONTEND_URL &&
    !process.env.FRONTEND_URL.includes("localhost") &&
    !process.env.FRONTEND_URL.includes("127.0.0.1")
      ? process.env.FRONTEND_URL.replace(/\/$/, "")
      : "https://propertystack.vercel.app";
  return `${base}/dashboard`;
}

function buildSubscriptionAlertCopy(params: {
  workspaceName: string;
  workspaceId: string;
  plan: PaidWorkspacePlanTier;
  decision:
    | Extract<SubscriptionStageDecision, { stage: "EXPIRING_7D" }>
    | Extract<SubscriptionStageDecision, { stage: "EXPIRING_1D" }>
    | Extract<SubscriptionStageDecision, { stage: "EXPIRED_DOWNGRADE" }>;
}): {
  type: SubscriptionNotificationType;
  title: string;
  inAppMessage: string;
  emailSubject: string;
  emailPlainText: string;
  emailHtmlBody: string;
} {
  const billingUrl = getPublicDashboardBillingUrl();
  const safeWs = escapeHtml(params.workspaceName);
  const tag = buildCycleReferenceTag(
    params.workspaceId,
    params.decision.cycleAnchor,
  );

  if (params.decision.stage === "EXPIRING_7D") {
    const days = params.decision.daysRemaining;
    const title = `Subscription Expiring in ${days} Days`;
    const inAppMessage = `Your ${params.plan} subscription for ${params.workspaceName} expires on ${params.decision.cycleAnchor} (${days} days left). Renew early in Billing & Subscriptions — new validity stacks onto your current expiry date. ${tag}`;
    const emailSubject = `Your PropertyStack ${params.plan} Subscription Expires in ${days} Days`;
    const emailPlainText =
      `Hello,\n\n` +
      `Your ${params.plan} subscription for "${params.workspaceName}" will expire on ${params.decision.cycleAnchor} (${days} days remaining).\n\n` +
      `When you renew early, your new Monthly or Yearly cycle (Save 10% annually) stacks directly onto your current expiry date so you never lose a single paid day.\n\n` +
      `Manage Billing & Subscriptions: ${billingUrl}`;
    const emailHtmlBody = `
      <h2 style="margin: 0 0 12px 0; font-size: 20px; font-weight: 700; color: #0A192F;">Your ${escapeHtml(params.plan)} Plan Expires in ${days} Days</h2>
      <p style="margin: 0 0 16px 0; font-size: 15px; line-height: 1.6; color: #334155;">
        Your <strong>${escapeHtml(params.plan)}</strong> subscription for <strong>${safeWs}</strong> is scheduled to expire on <strong>${escapeHtml(params.decision.cycleAnchor)}</strong>.
      </p>
      <div style="background-color: #FFFBEB; border: 1px solid #FCD34D; border-radius: 10px; padding: 16px; margin-bottom: 20px;">
        <p style="margin: 0; font-size: 14px; line-height: 1.5; color: #78350F; font-weight: 600;">
          Renew early with zero lost days: your new Monthly or Yearly cycle (Save 10% annually) extends directly from your current expiry date.
        </p>
      </div>
      <p style="margin: 0;">
        <a href="${billingUrl}" style="display: inline-block; background-color: #0066FF; color: #ffffff; font-weight: 700; font-size: 14px; text-decoration: none; padding: 12px 22px; border-radius: 8px;">Renew Subscription</a>
      </p>
    `;

    return {
      type: "SUBSCRIPTION_EXPIRING_7D",
      title,
      inAppMessage,
      emailSubject,
      emailPlainText,
      emailHtmlBody,
    };
  }

  if (params.decision.stage === "EXPIRING_1D") {
    const hrs = params.decision.hoursRemaining;
    const title = "Subscription Expires Within 24 Hours";
    const inAppMessage = `Your ${params.plan} subscription for ${params.workspaceName} expires within ${hrs} ${hrs === 1 ? "hour" : "hours"} (${params.decision.cycleAnchor}). Upload your renewal receipt in Billing & Subscriptions to keep ${params.plan} perks active without interruption. ${tag}`;
    const emailSubject = `Final Reminder: Your PropertyStack ${params.plan} Plan Expires Tomorrow`;
    const emailPlainText =
      `Hello,\n\n` +
      `Your ${params.plan} subscription for "${params.workspaceName}" expires within ${hrs} ${hrs === 1 ? "hour" : "hours"} (${params.decision.cycleAnchor}).\n\n` +
      `Even while our team verifies your uploaded renewal receipt, you receive a 48-hour verification grace window so your workflow stays uninterrupted.\n\n` +
      `Renew now in Billing & Subscriptions: ${billingUrl}`;
    const emailHtmlBody = `
      <h2 style="margin: 0 0 12px 0; font-size: 20px; font-weight: 700; color: #0A192F;">Final Reminder: ${escapeHtml(params.plan)} Plan Expires Within 24 Hours</h2>
      <p style="margin: 0 0 16px 0; font-size: 15px; line-height: 1.6; color: #334155;">
        Your <strong>${escapeHtml(params.plan)}</strong> subscription for <strong>${safeWs}</strong> expires on <strong>${escapeHtml(params.decision.cycleAnchor)}</strong>.
      </p>
      <p style="margin: 0 0 20px 0; font-size: 14px; line-height: 1.6; color: #475569;">
        Submit your renewal transfer receipt today to enjoy uninterrupted access — including a 48-hour verification grace window while Super Admin reviews your receipt.
      </p>
      <p style="margin: 0;">
        <a href="${billingUrl}" style="display: inline-block; background-color: #0066FF; color: #ffffff; font-weight: 700; font-size: 14px; text-decoration: none; padding: 12px 22px; border-radius: 8px;">Open Billing &amp; Subscriptions</a>
      </p>
    `;

    return {
      type: "SUBSCRIPTION_EXPIRING_1D",
      title,
      inAppMessage,
      emailSubject,
      emailPlainText,
      emailHtmlBody,
    };
  }

  const expiredPlan = params.decision.expiredPlan;
  const title = "Subscription Expired — Moved to Free Plan";
  const inAppMessage = `Your ${expiredPlan} subscription for ${params.workspaceName} expired on ${params.decision.cycleAnchor} and your workspace is now on the Free Plan. All existing properties, tenants, and records remain safe. Renew anytime in Billing & Subscriptions to restore ${expiredPlan} capacity. ${tag}`;
  const emailSubject = `Your PropertyStack ${expiredPlan} Subscription Has Expired`;
  const emailPlainText =
    `Hello,\n\n` +
    `Your ${expiredPlan} subscription for "${params.workspaceName}" expired on ${params.decision.cycleAnchor}, and your workspace has transitioned to the Free Plan.\n\n` +
    `Your Data Is Safe: None of your existing properties, units, tenants, leases, or payment records were deleted. Free-tier creation limits and export restrictions now apply until you renew.\n\n` +
    `Reactivate ${expiredPlan} anytime: ${billingUrl}`;
  const emailHtmlBody = `
    <h2 style="margin: 0 0 12px 0; font-size: 20px; font-weight: 700; color: #0A192F;">Your ${escapeHtml(expiredPlan)} Subscription Has Expired</h2>
    <p style="margin: 0 0 16px 0; font-size: 15px; line-height: 1.6; color: #334155;">
      Your <strong>${escapeHtml(expiredPlan)}</strong> subscription for <strong>${safeWs}</strong> ended on <strong>${escapeHtml(params.decision.cycleAnchor)}</strong>, and your workspace is now on the <strong>Free Plan</strong>.
    </p>
    <div style="background-color: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 10px; padding: 16px; margin-bottom: 20px;">
      <p style="margin: 0; font-size: 14px; line-height: 1.55; color: #334155;">
        <strong>Your portfolio data is 100% intact:</strong> All existing properties, units, tenants, and payment ledgers remain accessible. Free-tier creation quotas apply until you renew.
      </p>
    </div>
    <p style="margin: 0;">
      <a href="${billingUrl}" style="display: inline-block; background-color: #0066FF; color: #ffffff; font-weight: 700; font-size: 14px; text-decoration: none; padding: 12px 22px; border-radius: 8px;">Reactivate Subscription</a>
    </p>
  `;

  return {
    type: "SUBSCRIPTION_EXPIRED",
    title,
    inAppMessage,
    emailSubject,
    emailPlainText,
    emailHtmlBody,
  };
}

export function createPrismaSubscriptionStore(): SubscriptionLifecycleStore {
  const mapWorkspaceRow = (ws: {
    id: string;
    name: string;
    plan: WorkspacePlanTier;
    subscriptionExpiresAt: Date | null;
    upgradeRequests: Array<{ id: string }>;
    members: Array<{
      userId: string;
      user: { email: string; name: string | null };
    }>;
  }): EvaluatedWorkspaceSnapshot => ({
    id: ws.id,
    name: ws.name,
    plan: ws.plan,
    subscriptionExpiresAt: ws.subscriptionExpiresAt,
    hasPendingUpgradeRequest: ws.upgradeRequests.length > 0,
    managers: ws.members.map((m) => ({
      userId: m.userId,
      email: m.user.email,
      name: m.user.name,
    })),
  });

  return {
    async listPaidWorkspacesWithExpiry(): Promise<EvaluatedWorkspaceSnapshot[]> {
      const rows = await prisma.workspace.findMany({
        where: {
          plan: { not: "FREE" },
          subscriptionExpiresAt: { not: null },
        },
        select: {
          id: true,
          name: true,
          plan: true,
          subscriptionExpiresAt: true,
          upgradeRequests: {
            where: { status: "PENDING" },
            select: { id: true },
            take: 1,
          },
          members: {
            where: { role: "PROPERTY_MANAGER" },
            select: {
              userId: true,
              user: { select: { email: true, name: true } },
            },
          },
        },
      });
      return rows.map(mapWorkspaceRow);
    },

    async getWorkspaceSnapshot(
      workspaceId: string,
    ): Promise<EvaluatedWorkspaceSnapshot | null> {
      const row = await prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: {
          id: true,
          name: true,
          plan: true,
          subscriptionExpiresAt: true,
          upgradeRequests: {
            where: { status: "PENDING" },
            select: { id: true },
            take: 1,
          },
          members: {
            where: { role: "PROPERTY_MANAGER" },
            select: {
              userId: true,
              user: { select: { email: true, name: true } },
            },
          },
        },
      });
      return row ? mapWorkspaceRow(row) : null;
    },

    async atomicDowngradeToFree(
      workspaceId: string,
      expectedPlan: PaidWorkspacePlanTier,
    ): Promise<boolean> {
      const res = await prisma.workspace.updateMany({
        where: { id: workspaceId, plan: expectedPlan },
        data: {
          plan: "FREE",
          subscriptionExpiresAt: null,
        },
      });
      return res.count > 0;
    },

    async hasNotificationForCycle(params): Promise<boolean> {
      const tag = buildCycleReferenceTag(
        params.workspaceId,
        params.cycleAnchor,
      );
      const existing = await prisma.notification.findFirst({
        where: {
          userId: params.userId,
          type: params.type,
          message: { contains: tag },
        },
        select: { id: true },
      });
      return existing !== null;
    },

    async createInAppNotification(params) {
      return prisma.notification.create({
        data: {
          userId: params.userId,
          title: params.title,
          message: params.message,
          type: params.type,
        },
      });
    },

    async sendTransactionalEmail(params): Promise<void> {
      await sendEmail(
        params.to,
        params.subject,
        params.plainText,
        params.html,
      );
    },

    invalidateCaches(workspaceId: string, managerUserIds: string[]): void {
      clearWorkspaceCache(workspaceId);
      for (const userId of managerUserIds) {
        deleteMeCacheForUser(userId);
      }
      meCache.clear();
    },
  };
}

async function dispatchDeduplicatedManagersAlert(params: {
  snapshot: EvaluatedWorkspaceSnapshot;
  plan: PaidWorkspacePlanTier;
  decision:
    | Extract<SubscriptionStageDecision, { stage: "EXPIRING_7D" }>
    | Extract<SubscriptionStageDecision, { stage: "EXPIRING_1D" }>
    | Extract<SubscriptionStageDecision, { stage: "EXPIRED_DOWNGRADE" }>;
  store: SubscriptionLifecycleStore;
  io?: RealtimeEmitter;
}): Promise<boolean> {
  const copy = buildSubscriptionAlertCopy({
    workspaceName: params.snapshot.name,
    workspaceId: params.snapshot.id,
    plan: params.plan,
    decision: params.decision,
  });

  let dispatchedAny = false;
  const seenUserIds = new Set<string>();

  for (const manager of params.snapshot.managers) {
    if (seenUserIds.has(manager.userId)) continue;
    seenUserIds.add(manager.userId);

    const alreadySent = await params.store.hasNotificationForCycle({
      userId: manager.userId,
      type: copy.type,
      workspaceId: params.snapshot.id,
      cycleAnchor: params.decision.cycleAnchor,
    });
    if (alreadySent) continue;

    const notif = await params.store.createInAppNotification({
      userId: manager.userId,
      title: copy.title,
      message: copy.inAppMessage,
      type: copy.type,
    });
    dispatchedAny = true;

    params.io?.to(`user:${manager.userId}`).emit("NOTIFICATION_CREATED", notif);

    if (manager.email) {
      const formattedHtml = renderEmailLayout({
        title: copy.emailSubject,
        badge: "SUBSCRIPTION NOTICE",
        bodyHtml: copy.emailHtmlBody,
        recipientEmail: manager.email,
      });
      await params.store
        .sendTransactionalEmail({
          to: manager.email,
          subject: copy.emailSubject,
          plainText: copy.emailPlainText,
          html: formattedHtml,
        })
        .catch((emailErr: unknown) => {
          console.warn(
            `[SubscriptionLifecycle] Failed to send ${copy.type} email to ${manager.email}:`,
            emailErr,
          );
        });
    }
  }

  return dispatchedAny;
}

async function processWorkspaceSnapshot(
  snapshot: EvaluatedWorkspaceSnapshot,
  options: {
    now: Date;
    dryRun: boolean;
    store: SubscriptionLifecycleStore;
    io?: RealtimeEmitter;
  },
  summary: SubscriptionReconcileSummary,
): Promise<WorkspacePlanTier> {
  const decision = evaluateSubscriptionStage({
    plan: snapshot.plan,
    subscriptionExpiresAt: snapshot.subscriptionExpiresAt,
    hasPendingUpgradeRequest: snapshot.hasPendingUpgradeRequest,
    now: options.now,
  });

  if (decision.stage === "ACTIVE") {
    return snapshot.plan;
  }

  if (decision.stage === "GRACE_PENDING_REVIEW") {
    summary.graceHeldCount += 1;
    return snapshot.plan;
  }

  if (decision.stage === "EXPIRING_7D") {
    if (options.dryRun) {
      summary.warned7dCount += 1;
      return snapshot.plan;
    }
    const sent = await dispatchDeduplicatedManagersAlert({
      snapshot,
      plan: snapshot.plan as PaidWorkspacePlanTier,
      decision,
      store: options.store,
      io: options.io,
    });
    if (sent) summary.warned7dCount += 1;
    return snapshot.plan;
  }

  if (decision.stage === "EXPIRING_1D") {
    if (options.dryRun) {
      summary.warned1dCount += 1;
      return snapshot.plan;
    }
    const sent = await dispatchDeduplicatedManagersAlert({
      snapshot,
      plan: snapshot.plan as PaidWorkspacePlanTier,
      decision,
      store: options.store,
      io: options.io,
    });
    if (sent) summary.warned1dCount += 1;
    return snapshot.plan;
  }

  // decision.stage === "EXPIRED_DOWNGRADE"
  if (options.dryRun) {
    summary.downgradedCount += 1;
    summary.downgradedWorkspaceIds.push(snapshot.id);
    return "FREE";
  }

  const didDowngrade = await options.store.atomicDowngradeToFree(
    snapshot.id,
    decision.expiredPlan,
  );

  if (didDowngrade) {
    summary.downgradedCount += 1;
    summary.downgradedWorkspaceIds.push(snapshot.id);
    options.store.invalidateCaches(
      snapshot.id,
      snapshot.managers.map((m) => m.userId),
    );
    options.io?.to(`workspace:${snapshot.id}`).emit("WORKSPACE_UPDATED", {
      workspaceId: snapshot.id,
      plan: "FREE",
      subscriptionExpiresAt: null,
    });
    options.io?.to("super-admin").emit("WORKSPACE_UPDATED", {
      workspaceId: snapshot.id,
      plan: "FREE",
      subscriptionExpiresAt: null,
    });
    await dispatchDeduplicatedManagersAlert({
      snapshot,
      plan: decision.expiredPlan,
      decision,
      store: options.store,
      io: options.io,
    });
  }

  return "FREE";
}

/**
 * Reconciles all paid workspaces with an expiry timestamp (called by hourly cron & webhook).
 */
export async function reconcileWorkspaceSubscriptions(
  options: ReconcileOptions = {},
): Promise<SubscriptionReconcileSummary> {
  const now = options.now ?? new Date();
  const dryRun = options.dryRun ?? false;
  const store = options.store ?? createPrismaSubscriptionStore();

  const snapshots = await store.listPaidWorkspacesWithExpiry();
  const summary: SubscriptionReconcileSummary = {
    checkedCount: snapshots.length,
    warned7dCount: 0,
    warned1dCount: 0,
    graceHeldCount: 0,
    downgradedCount: 0,
    downgradedWorkspaceIds: [],
  };

  for (const snapshot of snapshots) {
    await processWorkspaceSnapshot(
      snapshot,
      { now, dryRun, store, io: options.io },
      summary,
    );
  }

  return summary;
}

/**
 * Reconciles a single workspace on-demand (e.g. after Super Admin rejects a receipt
 * during a 48h grace window, or when a past-due workspace makes an API call).
 */
export async function reconcileSingleWorkspaceSubscription(
  workspaceId: string,
  options: ReconcileOptions = {},
): Promise<WorkspacePlanTier> {
  const now = options.now ?? new Date();
  const dryRun = options.dryRun ?? false;
  const store = options.store ?? createPrismaSubscriptionStore();

  const snapshot = await store.getWorkspaceSnapshot(workspaceId);
  if (!snapshot) return "FREE";

  const summary: SubscriptionReconcileSummary = {
    checkedCount: 1,
    warned7dCount: 0,
    warned1dCount: 0,
    graceHeldCount: 0,
    downgradedCount: 0,
    downgradedWorkspaceIds: [],
  };

  return processWorkspaceSnapshot(
    snapshot,
    { now, dryRun, store, io: options.io },
    summary,
  );
}

/**
 * Zero-overhead runtime guard for route limit checks:
 * - O(1) in-memory return when `plan === "FREE"` or `subscriptionExpiresAt > now` (zero DB queries).
 * - Triggers atomic reconciliation only when `plan !== "FREE"` and `subscriptionExpiresAt <= now`.
 */
export async function resolveEffectiveWorkspacePlan(
  workspace: {
    id: string;
    plan: WorkspacePlanTier;
    subscriptionExpiresAt?: Date | null;
  } | null,
  options: ReconcileOptions = {},
): Promise<WorkspacePlanTier> {
  if (!workspace) return "FREE";
  if (workspace.plan === "FREE" || !workspace.subscriptionExpiresAt) {
    return workspace.plan;
  }

  const now = options.now ?? new Date();
  if (workspace.subscriptionExpiresAt.getTime() > now.getTime()) {
    return workspace.plan;
  }

  return reconcileSingleWorkspaceSubscription(workspace.id, options);
}

/**
 * Safe pre-transaction helper: checks if a workspace's paid plan is past due
 * and reconciles it BEFORE opening a `SELECT ... FOR UPDATE` transaction.
 */
export async function reconcileWorkspaceIfPastDue(
  workspaceId: string,
  options: ReconcileOptions = {},
): Promise<WorkspacePlanTier> {
  if (typeof prisma.workspace?.findUnique !== "function") {
    return "FREE";
  }
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { id: true, plan: true, subscriptionExpiresAt: true },
  });
  return resolveEffectiveWorkspacePlan(ws, options);
}
