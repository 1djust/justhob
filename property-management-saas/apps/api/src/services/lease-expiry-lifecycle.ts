import { Prisma } from "@prisma/client";
import { prisma } from "../lib/database";
import { clearWorkspaceCache } from "../lib/cache";
import { escapeHtml } from "../lib/email-template";
import { ensureLeaseExpirySchema } from "../lib/lease-expiry-schema";
import { sendEmail } from "../lib/mailer";
import {
  addUtcDays,
  calendarDaysRemaining,
  startOfUtcDay,
} from "../lib/lease-dates";

export type LeaseExpiryMilestone =
  | "90D"
  | "60D"
  | "30D"
  | "14D"
  | "7D"
  | "1D"
  | "0D"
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

const EMAIL_MILESTONES = new Set<LeaseExpiryMilestone>([
  "90D",
  "60D",
  "30D",
  "14D",
  "7D",
  "1D",
  "0D",
  "EXPIRED",
]);

function getPublicFrontendUrl(): string {
  const raw = (
    process.env.FRONTEND_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    "https://propertystack.vercel.app"
  )
    .trim()
    .replace(/\/$/, "");
  return raw || "https://propertystack.vercel.app";
}

function isPrismaUniqueConstraintError(err: unknown): boolean {
  if (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    err.code === "P2002"
  ) {
    return true;
  }
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === "P2002"
  );
}

export function resolveExpiryMilestone(
  daysRemaining: number,
): LeaseExpiryMilestone | null {
  if (daysRemaining < 0) return "EXPIRED";
  if (daysRemaining === 0) return "0D";
  if (daysRemaining === 1) return "1D";
  if (daysRemaining <= 7) return "7D";
  if (daysRemaining <= 14) return "14D";
  if (daysRemaining <= 30) return "30D";
  if (daysRemaining <= 60) return "60D";
  if (daysRemaining <= 90) return "90D";
  return null;
}

/**
 * Transitions past-due ACTIVE and PENDING_RENEWAL leases in a workspace to EXPIRED (holdover)
 * while keeping the associated unit OCCUPIED until End Tenancy is recorded.
 * Throttled per workspace so hot GET endpoints remain fast unless `options.force` is set.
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

  await ensureLeaseExpirySchema();
  const todayUtc = startOfUtcDay(new Date(nowMs));

  const result = await prisma.lease.updateMany({
    where: {
      status: { in: ["ACTIVE", "PENDING_RENEWAL"] },
      endDate: { not: null, lt: todayUtc },
      tenant: { workspaceId, deletedAt: null },
      property: { deletedAt: null },
    },
    data: {
      status: "EXPIRED",
    },
  });

  lastWorkspaceReconcileAt.set(workspaceId, nowMs);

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
  /** Deduplication key stored in LeaseExpiryReminder.recipientUserId (User.id or synthetic "email:<lower>") */
  reminderKey: string;
  /** Real User.id if an account exists (required for Notification FK + Socket room); null for unregistered tenants */
  userId: string | null;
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

  if (milestone === "EXPIRED") {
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

  const isToday = milestone === "0D" || daysRemaining === 0;
  const isTomorrow = milestone === "1D" || daysRemaining === 1;
  const timeText = isToday
    ? "today"
    : isTomorrow
      ? "tomorrow"
      : `in ${daysRemaining} days`;

  if (role === "TENANT") {
    return {
      title: isToday
        ? "Lease Expires Today"
        : isTomorrow
          ? "Lease Expires Tomorrow"
          : "Lease Expiring Soon",
      message: `Your lease for ${propertyLabel} expires ${timeText}. Please coordinate with your property manager regarding renewal.`,
      type: "LEASE_EXPIRING",
    };
  }
  if (role === "LANDLORD") {
    return {
      title: isToday
        ? "Tenant Lease Expires Today"
        : isTomorrow
          ? "Tenant Lease Expires Tomorrow"
          : "Tenant Lease Expiring Soon",
      message: `${tenantName}'s lease at ${propertyLabel} expires ${timeText}. Open Lease Renewals to track the renewal status.`,
      type: "TENANT_LEASE_EXPIRING",
    };
  }
  return {
    title: isToday
      ? "Tenant Lease Expires Today"
      : isTomorrow
        ? "Tenant Lease Expires Tomorrow"
        : "Tenant Lease Expiring Soon",
    message: `${tenantName}'s lease at ${propertyLabel} expires ${timeText}. Consider sending a renewal offer or planning move-out.`,
    type: "TENANT_LEASE_EXPIRING",
  };
}

function buildMilestoneEmailBody(params: {
  role: RecipientInfo["role"];
  recipientName: string | null;
  message: string;
}): { text: string; html: string } {
  const { role, recipientName, message } = params;
  const frontendUrl = getPublicFrontendUrl();
  const greetingName = recipientName?.trim() || "there";
  const safeGreeting = escapeHtml(greetingName);
  const safeMessage = escapeHtml(message);

  if (role === "TENANT") {
    const downloadUrl = `${frontendUrl}/download`;
    const safeDownloadUrl = escapeHtml(downloadUrl);
    return {
      text:
        `Hello ${greetingName},\n\n` +
        `${message}\n\n` +
        `Open the PropertyStack mobile app to view your lease details and respond to any renewal offers.\n` +
        `Need the mobile app? Download it here: ${downloadUrl}`,
      html:
        `<p style="margin: 0 0 16px 0; font-size: 15px; line-height: 1.6; color: #334155;">Hello ${safeGreeting},</p>` +
        `<p style="margin: 0 0 16px 0; font-size: 15px; line-height: 1.6; color: #334155;">${safeMessage}</p>` +
        `<p style="margin: 0 0 20px 0; font-size: 15px; line-height: 1.6; color: #334155;">Open the <strong>PropertyStack mobile app</strong> to check your lease status and respond to any renewal offers from your property manager.</p>` +
        `<p style="margin: 0 0 20px 0; text-align: center;">` +
        `<a href="${safeDownloadUrl}" style="display: inline-block; background-color: #0066FF; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 12px 24px; border-radius: 8px;">Get the PropertyStack Mobile App</a>` +
        `</p>` +
        `<p style="margin: 0; font-size: 13px; line-height: 1.5; color: #64748b;">Need the app? Visit <a href="${safeDownloadUrl}" style="color: #0066FF; text-decoration: underline;">${safeDownloadUrl}</a> on your phone.</p>`,
    };
  }

  const renewalsUrl = `${frontendUrl}/link?view=renewals`;
  const safeRenewalsUrl = escapeHtml(renewalsUrl);
  return {
    text:
      `Hello ${greetingName},\n\n` +
      `${message}\n\n` +
      `Open Lease Renewals in PropertyStack: ${renewalsUrl}`,
    html:
      `<p style="margin: 0 0 16px 0; font-size: 15px; line-height: 1.6; color: #334155;">Hello ${safeGreeting},</p>` +
      `<p style="margin: 0 0 20px 0; font-size: 15px; line-height: 1.6; color: #334155;">${safeMessage}</p>` +
      `<p style="margin: 0 0 20px 0; text-align: center;">` +
      `<a href="${safeRenewalsUrl}" style="display: inline-block; background-color: #0066FF; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 12px 24px; border-radius: 8px;">Open Lease Renewals</a>` +
      `</p>` +
      `<p style="margin: 0; font-size: 13px; line-height: 1.5; color: #64748b;">Or copy this link into your browser: <a href="${safeRenewalsUrl}" style="color: #0066FF; text-decoration: underline;">${safeRenewalsUrl}</a></p>`,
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
  // Exclusive upper bound (< startOfUtcDay(today + 91d)) includes non-midnight timestamps on Day 90
  const ninetyOneDaysOut = addUtcDays(todayUtc, 91);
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
      "0D": 0,
      EXPIRED: 0,
    },
  };

  // 1. Transition past-due ACTIVE and PENDING_RENEWAL leases to EXPIRED (holdover). Never mark Unit VACANT.
  const pastDueWhere: Prisma.LeaseWhereInput = {
    status: { in: ["ACTIVE", "PENDING_RENEWAL"] },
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

  // 2. Fetch all ACTIVE, PENDING_RENEWAL, and holdover EXPIRED leases within 90 days (or already expired)
  const leases = await prisma.lease.findMany({
    where: {
      endDate: { not: null, lt: ninetyOneDaysOut },
      tenant: { ...workspaceFilter, deletedAt: null },
      property: { deletedAt: null },
      OR: [
        { status: { in: ["ACTIVE", "PENDING_RENEWAL"] } },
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
        reminderKey: m.userId,
        userId: m.userId,
        email: m.user.email,
        name: m.user.name,
        role: "PROPERTY_MANAGER",
      }));
      managersByWorkspace.set(workspaceId, managers);
    }

    const recipients: RecipientInfo[] = [];
    const seenKeys = new Set<string>();

    const pushRecipient = (recipient: RecipientInfo): void => {
      if (!recipient.reminderKey || seenKeys.has(recipient.reminderKey)) return;
      seenKeys.add(recipient.reminderKey);
      recipients.push(recipient);
    };

    // Tenant recipient: match by tenant ID or case-insensitive email; fall back to email-only for unregistered tenants
    const normalizedTenantEmail = lease.tenant.email?.trim() || null;
    const tenantUser = await prisma.user.findFirst({
      where: {
        OR: [
          { id: lease.tenant.id },
          ...(normalizedTenantEmail
            ? [
                {
                  email: {
                    equals: normalizedTenantEmail,
                    mode: "insensitive" as const,
                  },
                },
              ]
            : []),
        ],
      },
      select: { id: true, name: true, email: true },
    });

    if (tenantUser) {
      pushRecipient({
        reminderKey: tenantUser.id,
        userId: tenantUser.id,
        email: tenantUser.email || normalizedTenantEmail,
        name: tenantUser.name || lease.tenant.name,
        role: "TENANT",
      });
    } else if (normalizedTenantEmail) {
      pushRecipient({
        reminderKey: `email:${normalizedTenantEmail.toLowerCase()}`,
        userId: null,
        email: normalizedTenantEmail,
        name: lease.tenant.name,
        role: "TENANT",
      });
    }

    // Assigned landlord recipient
    if (lease.property.owner) {
      pushRecipient({
        reminderKey: lease.property.owner.id,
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
            recipientUserId: recipient.reminderKey,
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

      const shouldSendEmail = Boolean(
        recipient.email && EMAIL_MILESTONES.has(milestone),
      );
      let emailDelivered = false;

      if (shouldSendEmail && recipient.email) {
        const emailBody = buildMilestoneEmailBody({
          role: recipient.role,
          recipientName: recipient.name,
          message: content.message,
        });
        try {
          await sendEmail(
            recipient.email,
            `${content.title} - ${propertyLabel}`,
            emailBody.text,
            emailBody.html,
          );
          emailDelivered = true;
          summary.emailsSent += 1;
        } catch (emailErr) {
          console.warn(
            `[LeaseExpiryLifecycle] Non-fatal email failure for lease ${lease.id} milestone ${milestone} (${recipient.email}); deferring reminder dedupe for retry:`,
            emailErr,
          );
        }
      }

      // Only record dedupe row when email succeeded (or wasn't required) so transient SMTP failures can retry cleanly
      if (!shouldSendEmail || emailDelivered) {
        try {
          await prisma.leaseExpiryReminder.create({
            data: {
              leaseId: lease.id,
              milestone,
              recipientUserId: recipient.reminderKey,
            },
          });
          summary.remindersCreated += 1;
        } catch (createErr) {
          if (isPrismaUniqueConstraintError(createErr)) {
            console.info(
              `[LeaseExpiryLifecycle] Concurrent reminder already recorded for lease ${lease.id} milestone ${milestone} (${recipient.reminderKey}); skipping.`,
            );
            continue;
          }
          throw createErr;
        }
      }

      // Create in-app notification for registered users (guard against duplicate alerts across SMTP retries)
      if (recipient.userId) {
        const existingNotification =
          typeof prisma.notification.findFirst === "function"
            ? await prisma.notification.findFirst({
                where: {
                  userId: recipient.userId,
                  type: content.type,
                  title: content.title,
                  message: { contains: propertyLabel },
                  createdAt: { gte: new Date(Date.now() - 86_400_000) },
                },
              })
            : null;

        if (!existingNotification) {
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
        }
      }
    }
  }

  return summary;
}
