import { Prisma } from "@prisma/client";
import { prisma } from "../lib/database";
import { clearWorkspaceCache } from "../lib/cache";
import { ensureLeaseExpirySchema } from "../lib/lease-expiry-schema";
import { sendEmail } from "../lib/mailer";
import { calendarDaysRemaining, startOfUtcDay } from "../lib/lease-dates";

export type LeaseExpiryMilestone =
  | "90D"
  | "60D"
  | "30D"
  | "14D"
  | "7D"
  | "1D"
  | "EXPIRED";

export interface RealtimeEmitter {
  to: (room: string) => { emit: (event: string, payload?: unknown) => void };
}

export interface ReconcileLeaseExpiriesSummary {
  expiredTransitioned: number;
  leasesEvaluated: number;
  remindersCreated: number;
  emailsSent: number;
  byMilestone: Record<LeaseExpiryMilestone, number>;
}

const WORKSPACE_RECONCILE_TTL_MS = 60_000;
const lastWorkspaceReconcileAt = new Map<string, number>();

const CRITICAL_EMAIL_MILESTONES = new Set<LeaseExpiryMilestone>([
  "30D",
  "7D",
  "1D",
  "EXPIRED",
]);

export function resolveExpiryMilestone(
  daysRemaining: number,
): LeaseExpiryMilestone | null {
  if (daysRemaining < 0) return "EXPIRED";
  if (daysRemaining <= 1) return "1D";
  if (daysRemaining <= 7) return "7D";
  if (daysRemaining <= 14) return "14D";
  if (daysRemaining <= 30) return "30D";
  if (daysRemaining <= 60) return "60D";
  if (daysRemaining <= 90) return "90D";
  return null;
}

/**
 * Transitions past-due ACTIVE leases in a workspace to EXPIRED (holdover)
 * while keeping the associated unit OCCUPIED until End Tenancy is recorded.
 * Throttled per workspace so hot GET endpoints remain fast.
 */
export async function reconcileWorkspaceExpiredLeases(
  workspaceId: string,
  io?: RealtimeEmitter,
  options?: { force?: boolean },
): Promise<number> {
  const nowMs = Date.now();
  const lastRun = lastWorkspaceReconcileAt.get(workspaceId) ?? 0;
  if (!options?.force && nowMs - lastRun < WORKSPACE_RECONCILE_TTL_MS) {
    return 0;
  }
  lastWorkspaceReconcileAt.set(workspaceId, nowMs);

  await ensureLeaseExpirySchema();
  const todayUtc = startOfUtcDay(new Date(nowMs));

  const result = await prisma.lease.updateMany({
    where: {
      status: "ACTIVE",
      endDate: { not: null, lt: todayUtc },
      tenant: { workspaceId, deletedAt: null },
      property: { deletedAt: null },
    },
    data: {
      status: "EXPIRED",
    },
  });

  if (result.count > 0) {
    clearWorkspaceCache(workspaceId);
    io?.to(`workspace:${workspaceId}`).emit("LEASE_UPDATED", {
      workspaceId,
      expiredTransitioned: result.count,
      message: `${result.count} lease(s) transitioned to expired holdover.`,
    });
  }

  return result.count;
}

interface RecipientInfo {
  userId: string;
  email: string | null;
  name: string | null;
  role: "TENANT" | "PROPERTY_MANAGER" | "LANDLORD";
}

function buildMilestoneMessage(params: {
  role: RecipientInfo["role"];
  milestone: LeaseExpiryMilestone;
  daysRemaining: number;
  tenantName: string;
  propertyLabel: string;
}): { title: string; message: string; type: string } {
  const { role, milestone, daysRemaining, tenantName, propertyLabel } = params;
  const isExpired = milestone === "EXPIRED";

  if (isExpired) {
    const overdueDays = Math.abs(daysRemaining);
    const agoText =
      overdueDays === 1 ? "1 day ago" : `${overdueDays} days ago`;
    if (role === "TENANT") {
      return {
        title: "Lease Expired",
        message: `Your lease for ${propertyLabel} expired ${agoText}. Please contact your property manager regarding renewal or move-out arrangements.`,
        type: "LEASE_EXPIRED",
      };
    }
    if (role === "LANDLORD") {
      return {
        title: "Tenant Lease Expired (Holdover)",
        message: `${tenantName}'s lease at ${propertyLabel} expired ${agoText}. The unit remains occupied in holdover status pending renewal approval or move-out.`,
        type: "LEASE_EXPIRED",
      };
    }
    return {
      title: "Tenant Lease Expired (Holdover)",
      message: `${tenantName}'s lease at ${propertyLabel} expired ${agoText}. The unit remains occupied until End Tenancy is recorded. Send a renewal offer or schedule move-out.`,
      type: "LEASE_EXPIRED",
    };
  }

  const timeText =
    daysRemaining === 0
      ? "today"
      : daysRemaining === 1
        ? "in 1 day"
        : `in ${daysRemaining} days`;

  if (role === "TENANT") {
    return {
      title: daysRemaining === 0 ? "Lease Expires Today" : "Lease Expiring Soon",
      message: `Your lease for ${propertyLabel} expires ${timeText}. Please coordinate with your property manager regarding renewal.`,
      type: "LEASE_EXPIRING",
    };
  }
  if (role === "LANDLORD") {
    return {
      title:
        daysRemaining === 0
          ? "Tenant Lease Expires Today"
          : "Tenant Lease Expiring Soon",
      message: `${tenantName}'s lease at ${propertyLabel} expires ${timeText}. Open Lease Renewals to track the renewal status.`,
      type: "TENANT_LEASE_EXPIRING",
    };
  }
  return {
    title:
      daysRemaining === 0
        ? "Tenant Lease Expires Today"
        : "Tenant Lease Expiring Soon",
    message: `${tenantName}'s lease at ${propertyLabel} expires ${timeText}. Consider sending a renewal offer or planning move-out.`,
    type: "TENANT_LEASE_EXPIRING",
  };
}

/**
 * Canonical lease expiry reconciliation and idempotent milestone reminders.
 * Safe to run repeatedly from cron or HTTP webhook.
 */
export async function reconcileLeaseExpiries(options?: {
  workspaceId?: string;
  dryRun?: boolean;
  referenceDate?: Date;
  io?: RealtimeEmitter;
}): Promise<ReconcileLeaseExpiriesSummary> {
  await ensureLeaseExpirySchema();

  const dryRun = Boolean(options?.dryRun);
  const referenceDate = options?.referenceDate ?? new Date();
  const todayUtc = startOfUtcDay(referenceDate);
  const ninetyDaysOut = new Date(todayUtc.getTime() + 90 * 86_400_000);
  const workspaceFilter = options?.workspaceId
    ? { workspaceId: options.workspaceId }
    : {};

  const summary: ReconcileLeaseExpiriesSummary = {
    expiredTransitioned: 0,
    leasesEvaluated: 0,
    remindersCreated: 0,
    emailsSent: 0,
    byMilestone: {
      "90D": 0,
      "60D": 0,
      "30D": 0,
      "14D": 0,
      "7D": 0,
      "1D": 0,
      EXPIRED: 0,
    },
  };

  // 1. Transition past-due ACTIVE leases to EXPIRED (holdover). Never mark Unit VACANT.
  const pastDueWhere: Prisma.LeaseWhereInput = {
    status: "ACTIVE",
    endDate: { not: null, lt: todayUtc },
    tenant: { ...workspaceFilter, deletedAt: null },
    property: { deletedAt: null },
  };

  if (dryRun) {
    summary.expiredTransitioned = await prisma.lease.count({
      where: pastDueWhere,
    });
  } else {
    const pastDueLeases = await prisma.lease.findMany({
      where: pastDueWhere,
      select: { id: true, tenant: { select: { workspaceId: true } } },
    });

    if (pastDueLeases.length > 0) {
      await prisma.lease.updateMany({
        where: { id: { in: pastDueLeases.map((l) => l.id) } },
        data: { status: "EXPIRED" },
      });
      summary.expiredTransitioned = pastDueLeases.length;

      const touchedWorkspaces = new Set(
        pastDueLeases.map((l) => l.tenant.workspaceId),
      );
      for (const wsId of touchedWorkspaces) {
        lastWorkspaceReconcileAt.set(wsId, Date.now());
        clearWorkspaceCache(wsId);
        options?.io?.to(`workspace:${wsId}`).emit("LEASE_UPDATED", {
          workspaceId: wsId,
          message: "Past-due lease(s) transitioned to expired holdover.",
        });
      }
    }
  }

  // 2. Fetch all current ACTIVE and holdover EXPIRED leases within 90 days (or already expired)
  const leases = await prisma.lease.findMany({
    where: {
      endDate: { not: null, lte: ninetyDaysOut },
      tenant: { ...workspaceFilter, deletedAt: null },
      property: { deletedAt: null },
      OR: [
        { status: "ACTIVE" },
        {
          status: "EXPIRED",
          renewedToLeaseId: null,
          OR: [{ unitId: null }, { unit: { status: { not: "VACANT" } } }],
        },
      ],
    },
    include: {
      tenant: {
        select: { id: true, name: true, email: true, workspaceId: true },
      },
      property: {
        select: {
          id: true,
          name: true,
          ownerId: true,
          owner: { select: { id: true, name: true, email: true } },
        },
      },
      unit: { select: { id: true, unitNumber: true, status: true } },
    },
  });

  summary.leasesEvaluated = leases.length;

  // Cache managers per workspace to avoid N+1 lookups
  const managersByWorkspace = new Map<string, RecipientInfo[]>();

  for (const lease of leases) {
    if (!lease.endDate) continue;

    const daysRemaining = calendarDaysRemaining(lease.endDate, referenceDate);
    const milestone = resolveExpiryMilestone(daysRemaining);
    if (!milestone) continue;

    summary.byMilestone[milestone] += 1;

    const workspaceId = lease.tenant.workspaceId;
    let managers = managersByWorkspace.get(workspaceId);
    if (!managers) {
      const members = await prisma.workspaceMember.findMany({
        where: { workspaceId, role: "PROPERTY_MANAGER" },
        include: { user: { select: { id: true, name: true, email: true } } },
      });
      managers = members.map((m) => ({
        userId: m.userId,
        email: m.user.email,
        name: m.user.name,
        role: "PROPERTY_MANAGER",
      }));
      managersByWorkspace.set(workspaceId, managers);
    }

    const recipients: RecipientInfo[] = [];
    const seenUserIds = new Set<string>();

    const pushRecipient = (recipient: RecipientInfo): void => {
      if (!recipient.userId || seenUserIds.has(recipient.userId)) return;
      seenUserIds.add(recipient.userId);
      recipients.push(recipient);
    };

    // Tenant recipient
    if (lease.tenant.email) {
      const tenantUser = await prisma.user.findUnique({
        where: { email: lease.tenant.email },
        select: { id: true, name: true, email: true },
      });
      if (tenantUser) {
        pushRecipient({
          userId: tenantUser.id,
          email: tenantUser.email,
          name: tenantUser.name,
          role: "TENANT",
        });
      }
    }

    // Assigned landlord recipient
    if (lease.property.owner) {
      pushRecipient({
        userId: lease.property.owner.id,
        email: lease.property.owner.email,
        name: lease.property.owner.name,
        role: "LANDLORD",
      });
    }

    // Workspace manager recipients
    for (const manager of managers) {
      pushRecipient(manager);
    }

    const propertyLabel = lease.unit
      ? `${lease.property.name} (Unit ${lease.unit.unitNumber})`
      : lease.property.name;

    for (const recipient of recipients) {
      const existing = await prisma.leaseExpiryReminder.findUnique({
        where: {
          leaseId_milestone_recipientUserId: {
            leaseId: lease.id,
            milestone,
            recipientUserId: recipient.userId,
          },
        },
      });
      if (existing) continue;

      if (dryRun) {
        summary.remindersCreated += 1;
        continue;
      }

      const content = buildMilestoneMessage({
        role: recipient.role,
        milestone,
        daysRemaining,
        tenantName: lease.tenant.name,
        propertyLabel,
      });

      await prisma.leaseExpiryReminder.create({
        data: {
          leaseId: lease.id,
          milestone,
          recipientUserId: recipient.userId,
        },
      });

      const notification = await prisma.notification.create({
        data: {
          userId: recipient.userId,
          title: content.title,
          message: content.message,
          type: content.type,
        },
      });

      options?.io
        ?.to(`user:${recipient.userId}`)
        .emit("NOTIFICATION_CREATED", notification);

      summary.remindersCreated += 1;

      if (recipient.email && CRITICAL_EMAIL_MILESTONES.has(milestone)) {
        try {
          await sendEmail(
            recipient.email,
            `${content.title} - ${propertyLabel}`,
            `Hello ${recipient.name || "there"},\n\n${content.message}\n\nPlease log in to PropertyStack for details.`,
          );
          summary.emailsSent += 1;
        } catch (emailErr) {
          console.warn(
            `[LeaseExpiryLifecycle] Non-fatal email failure for lease ${lease.id} (${recipient.email}):`,
            emailErr,
          );
        }
      }
    }
  }

  return summary;
}
