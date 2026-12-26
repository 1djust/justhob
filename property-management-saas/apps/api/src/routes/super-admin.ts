import { FastifyInstance } from "fastify";
import { prisma } from "../lib/database";
import { Prisma, Role } from "@prisma/client";
import {
  authenticate,
  requireSuperAdmin,
  invalidateAuthCacheForUser,
} from "../lib/middleware";
import { supabaseAdmin } from "../lib/supabase";
import { logAction } from "../lib/audit";
import {
  clearWorkspaceCache,
  deleteMeCacheForUser,
  meCache,
} from "../lib/cache";
import {
  clearUpgradeRequestDismissed,
  ensureUpgradeRequestBillingColumns,
} from "../lib/upgrade-schema";
import { isDesignatedTestWorkspace } from "../lib/test-workspace-guard";
import {
  addMonthsClamped,
  calculateApprovedSubscriptionExpiry,
  reconcileSingleWorkspaceSubscription,
  reconcileWorkspaceSubscriptions,
  type RealtimeEmitter,
} from "../services/subscription-lifecycle";
import { fetchAllowedSupabaseAsset } from "../lib/url-security";
import { broadcastMobileUpdate, DEFAULT_HIGHLIGHTS } from "../cron/broadcast-mobile-update";
import { sendEmail } from "../lib/mailer";
import { costGuard, getSpendUsage } from "../lib/cost-guard";
import {
  clearExternalServiceAlerts,
  getExternalServiceAlertsSnapshotWithHistory,
  sendTestExternalServiceAlert,
} from "../lib/external-service-alerts";
import { renderEmailLayout, escapeHtml } from "../lib/email-template";
import {
  AppError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../lib/errors";
import { Type, Static } from "@sinclair/typebox";
import { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";

// --- Request Schemas ---
const ApproveWorkspaceBody = Type.Object({
  plan: Type.Union([
    Type.Literal("FREE"),
    Type.Literal("PRO"),
    Type.Literal("ENTERPRISE"),
  ]),
  durationMonths: Type.Optional(
    Type.Union([Type.Literal(1), Type.Literal(12)]),
  ),
});

const SimulateSubscriptionBody = Type.Object({
  action: Type.Union([
    Type.Literal("WARN_7D"),
    Type.Literal("WARN_1D"),
    Type.Literal("EXPIRE_NOW"),
    Type.Literal("SET_CUSTOM"),
  ]),
  plan: Type.Optional(
    Type.Union([
      Type.Literal("FREE"),
      Type.Literal("PRO"),
      Type.Literal("ENTERPRISE"),
    ]),
  ),
  expiresAt: Type.Optional(Type.String({ maxLength: 64 })),
});

const DeactivateWorkspaceBody = Type.Object({
  reason: Type.Optional(Type.String({ maxLength: 500 })),
});

const ToggleUserAccessBody = Type.Object({
  isActive: Type.Boolean(),
});

const UpgradeRequestsQuery = Type.Object({
  page: Type.Optional(Type.Number({ minimum: 1 })),
  limit: Type.Optional(Type.Number({ minimum: 1, maximum: 100 })),
  status: Type.Optional(
    Type.Union([
      Type.Literal("PENDING"),
      Type.Literal("APPROVED"),
      Type.Literal("REJECTED"),
    ]),
  ),
});

const RejectUpgradeBody = Type.Object({
  reason: Type.String({ minLength: 1, maxLength: 500 }),
});

const ApproveUpgradeBody = Type.Object({
  durationMonths: Type.Optional(
    Type.Union([Type.Literal(1), Type.Literal(12)]),
  ),
});

const VerifyLegalLeaseBody = Type.Object({
  status: Type.Union([Type.Literal("VERIFIED"), Type.Literal("REJECTED")]),
  reason: Type.Optional(Type.String({ maxLength: 500 })),
});

const UploadLegalDraftBody = Type.Object({
  legalDocUrl: Type.String({ minLength: 1 }),
});

const LegalLeaseRequestsQuery = Type.Object({
  page: Type.Optional(Type.Number({ minimum: 1 })),
  limit: Type.Optional(Type.Number({ minimum: 1, maximum: 100 })),
  status: Type.Optional(
    Type.Union([
      Type.Literal("PENDING"),
      Type.Literal("VERIFIED"),
      Type.Literal("DELIVERED"),
      Type.Literal("REJECTED"),
      Type.Literal("CANCELLED"),
    ]),
  ),
});

// Security: All string inputs are bounded to prevent ReDoS and DB performance attacks
const PaginationQuery = Type.Object({
  page: Type.Optional(Type.Number({ minimum: 1 })),
  limit: Type.Optional(Type.Number({ minimum: 1, maximum: 100 })),
  search: Type.Optional(Type.String({ maxLength: 200 })),
  showTestUsers: Type.Optional(Type.Boolean()),
});

const UsersQuery = Type.Object({
  page: Type.Optional(Type.Number({ minimum: 1 })),
  limit: Type.Optional(Type.Number({ minimum: 1, maximum: 100 })),
  search: Type.Optional(Type.String({ maxLength: 200 })),
  userType: Type.Optional(
    Type.Union([
      Type.Literal("real"),
      Type.Literal("test"),
      Type.Literal("all"),
    ]),
  ),
  role: Type.Optional(Type.String({ maxLength: 50 })),
  showTestUsers: Type.Optional(Type.Boolean()),
});

// Security: status and plan filters restricted to known enum values only
const VALID_WORKSPACE_STATUSES = [
  "ACTIVE",
  "PENDING",
  "INACTIVE",
  "REJECTED",
] as const;
const VALID_PLANS = ["FREE", "PRO", "ENTERPRISE"] as const;
const VALID_PAYMENT_STATUSES = [
  "PENDING",
  "PAID",
  "OVERDUE",
  "UNDER_REVIEW",
  "PARTIALLY_PAID",
] as const;
const VALID_LOG_LEVELS = ["error", "warn", "info"] as const;
const VALID_LOG_SOURCES = [
  "server",
  "api",
  "web-server",
  "web",
  "mobile",
] as const;

const WorkspaceFilterQuery = Type.Object({
  page: Type.Optional(Type.Number({ minimum: 1 })),
  limit: Type.Optional(Type.Number({ minimum: 1, maximum: 100 })),
  search: Type.Optional(Type.String({ maxLength: 200 })),
  status: Type.Optional(
    Type.Union(VALID_WORKSPACE_STATUSES.map((s) => Type.Literal(s))),
  ),
  plan: Type.Optional(Type.Union(VALID_PLANS.map((s) => Type.Literal(s)))),
  showTestWorkspaces: Type.Optional(Type.Boolean()),
});

const ErrorLogQuery = Type.Object({
  page: Type.Optional(Type.Number({ minimum: 1 })),
  limit: Type.Optional(Type.Number({ minimum: 1, maximum: 100 })),
  level: Type.Optional(
    Type.Union(VALID_LOG_LEVELS.map((s) => Type.Literal(s))),
  ),
  source: Type.Optional(
    Type.Union(VALID_LOG_SOURCES.map((s) => Type.Literal(s))),
  ),
  search: Type.Optional(Type.String({ maxLength: 200 })),
});

const PaymentsQuery = Type.Object({
  page: Type.Optional(Type.Number({ minimum: 1 })),
  limit: Type.Optional(Type.Number({ minimum: 1, maximum: 100 })),
  status: Type.Optional(
    Type.Union(VALID_PAYMENT_STATUSES.map((s) => Type.Literal(s))),
  ),
});

const AuditLogsQuery = Type.Object({
  page: Type.Optional(Type.Number({ minimum: 1 })),
  limit: Type.Optional(Type.Number({ minimum: 1, maximum: 100 })),
  workspaceId: Type.Optional(Type.String()),
  actorId: Type.Optional(Type.String()),
  action: Type.Optional(Type.String()),
  search: Type.Optional(Type.String({ maxLength: 200 })),
});

export default async function superAdminRoutes(
  fastify: FastifyInstance,
): Promise<void> {
  const server = fastify.withTypeProvider<TypeBoxTypeProvider>();

  // Security: All routes require authentication + SUPER_ADMIN role
  server.addHook("preHandler", authenticate);
  server.addHook("preHandler", requireSuperAdmin);

  function emitWorkspaceRealtimeSync(
    workspaceId: string,
    extraEvents: ReadonlyArray<
      "UPGRADE_REQUEST_UPDATED" | "LEGAL_LEASE_UPDATED"
    > = [],
  ): void {
    const socketServer = (
      fastify as FastifyInstance & { io?: RealtimeEmitter }
    ).io;
    if (!socketServer) return;
    const payload = { workspaceId, updatedAt: new Date().toISOString() };
    socketServer.to(`workspace:${workspaceId}`).emit("WORKSPACE_UPDATED", payload);
    socketServer.to("super-admin").emit("WORKSPACE_UPDATED", payload);
    for (const evt of extraEvents) {
      socketServer.to(`workspace:${workspaceId}`).emit(evt, payload);
      socketServer.to("super-admin").emit(evt, payload);
    }
  }

  server.get("/spend/today", { schema: {} }, async () => {
    return await getSpendUsage();
  });

  server.get("/service-alerts", { schema: {} }, async () => {
    return await getExternalServiceAlertsSnapshotWithHistory();
  });

  server.post(
    "/service-alerts/test",
    { preHandler: costGuard("admin.bulk"), schema: {} },
    async (request) => {
      const result = await sendTestExternalServiceAlert();
      await logAction({
        userId: request.userId!,
        action: "TEST_EXTERNAL_SERVICE_ALERT",
        entityType: "SYSTEM",
        entityId: "render-api",
        details: `Triggered test alert from Super Admin (webhook: ${result.webhook.delivered ? "ok" : "skipped/failed"}, email: ${result.email.delivered ? "ok" : "skipped/failed"}).`,
        req: request,
      });
      return result;
    },
  );

  server.delete("/service-alerts", { schema: {} }, async () => {
    clearExternalServiceAlerts();
    return { success: true };
  });

  // =====================================================================
  // GET /stats — Platform-wide aggregated metrics
  // =====================================================================
  server.get("/stats", { schema: {} }, async () => {
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const endOfMonth = new Date(
      now.getFullYear(),
      now.getMonth() + 1,
      0,
      23,
      59,
      59,
      999,
    );
    const startOfYear = new Date(now.getFullYear(), 0, 1);

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const endOfToday = new Date();
    endOfToday.setHours(23, 59, 59, 999);

    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
    sevenDaysAgo.setHours(0, 0, 0, 0);

    // Batch 1: Basic dashboard counts & aggregates (16 queries)
    const [
      totalUsers,
      activeUsers,
      totalWorkspaces,
      activeWorkspaces,
      pendingWorkspaces,
      inactiveWorkspaces,
      totalProperties,
      totalUnits,
      totalTenants,
      totalLeases,
      activeLeases,
      totalRevenue,
      pendingPayments,
      overduePayments,
      recentUsers,
      recentErrors,
    ] = await Promise.all([
      prisma.user.count(),
      prisma.user.count({ where: { isActive: true } }),
      prisma.workspace.count(),
      prisma.workspace.count({ where: { status: "ACTIVE" } }),
      prisma.workspace.count({ where: { status: "PENDING" } }),
      prisma.workspace.count({ where: { status: "INACTIVE" } }),
      prisma.property.count({ where: { deletedAt: null } }),
      prisma.unit.count(),
      prisma.tenant.count({ where: { deletedAt: null } }),
      prisma.lease.count(),
      prisma.lease.count({ where: { status: "ACTIVE" } }),
      prisma.payment.aggregate({
        where: { status: "PAID" },
        _sum: { amount: true },
      }),
      prisma.payment.count({ where: { status: "PENDING" } }),
      prisma.payment.count({ where: { status: "OVERDUE" } }),
      prisma.user.findMany({
        take: 5,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          createdAt: true,
        },
      }),
      prisma.errorLog.count(),
    ]);

    const inactiveUsers = totalUsers - activeUsers;

    // Batch 2: Advanced target, charts YTD data and sparkline lists (8 queries to prevent pool exhaustion)
    const [
      monthlyTargetPayments,
      recentOverduePaymentsList,
      recentWorkspacesList,
      recentPropertiesList,
      recentLeasesList,
      recentErrorsList,
      paidPaymentsInYear,
      usersInYear,
    ] = await Promise.all([
      prisma.payment.findMany({
        where: {
          dueDate: {
            gte: startOfMonth,
            lte: endOfMonth,
          },
        },
        select: { amount: true },
      }),
      prisma.payment.findMany({
        where: { status: "OVERDUE", updatedAt: { gte: sevenDaysAgo } },
        select: { updatedAt: true },
      }),
      prisma.workspace.findMany({
        where: { createdAt: { gte: sevenDaysAgo } },
        select: { createdAt: true },
      }),
      prisma.property.findMany({
        where: { createdAt: { gte: sevenDaysAgo }, deletedAt: null },
        select: { createdAt: true },
      }),
      prisma.lease.findMany({
        where: { createdAt: { gte: sevenDaysAgo } },
        select: { createdAt: true },
      }),
      prisma.errorLog.findMany({
        where: { createdAt: { gte: sevenDaysAgo } },
        select: { createdAt: true },
      }),
      prisma.payment.findMany({
        where: { status: "PAID", paidDate: { gte: startOfYear } },
        select: { paidDate: true, amount: true },
      }),
      prisma.user.findMany({
        where: { createdAt: { gte: startOfYear } },
        select: { createdAt: true, isActive: true, updatedAt: true },
      }),
    ]);

    // Calculate monthly target and collected metrics
    const monthlyTarget = monthlyTargetPayments.reduce(
      (sum, p) => sum + p.amount,
      0,
    );

    // In-memory filters to reduce query count and prevent database pool timeouts
    const monthlyCollectedPayments = paidPaymentsInYear.filter(
      (p) =>
        p.paidDate && p.paidDate >= startOfMonth && p.paidDate <= endOfMonth,
    );
    const todayPayments = paidPaymentsInYear.filter(
      (p) =>
        p.paidDate && p.paidDate >= startOfToday && p.paidDate <= endOfToday,
    );
    const recentPaidPaymentsList = paidPaymentsInYear.filter(
      (p) => p.paidDate && p.paidDate >= sevenDaysAgo,
    );
    const recentUsersList = usersInYear.filter(
      (u) => u.createdAt >= sevenDaysAgo,
    );
    const recentBannedUsersList = usersInYear.filter(
      (u) => !u.isActive && u.updatedAt >= sevenDaysAgo,
    );

    const monthlyRevenueCollected = monthlyCollectedPayments.reduce(
      (sum, p) => sum + p.amount,
      0,
    );
    const todayRevenue = todayPayments.reduce((sum, p) => sum + p.amount, 0);

    // Helper to bucket dates into 7 days (index 0 is 6 days ago, index 6 is today)
    const getDailyBuckets = (dates: Date[], values?: number[]) => {
      const buckets = Array(7).fill(0);
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      dates.forEach((date, i) => {
        if (!date) return;
        const d = new Date(date);
        d.setHours(0, 0, 0, 0);
        const diffTime = today.getTime() - d.getTime();
        const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));
        if (diffDays >= 0 && diffDays < 7) {
          const index = 6 - diffDays;
          buckets[index] += values ? values[i] : 1;
        }
      });
      return buckets;
    };

    const trends = {
      users: getDailyBuckets(recentUsersList.map((u) => u.createdAt)),
      workspaces: getDailyBuckets(recentWorkspacesList.map((w) => w.createdAt)),
      properties: getDailyBuckets(recentPropertiesList.map((p) => p.createdAt)),
      leases: getDailyBuckets(recentLeasesList.map((l) => l.createdAt)),
      revenue: getDailyBuckets(
        recentPaidPaymentsList
          .filter((p) => p.paidDate !== null)
          .map((p) => p.paidDate as Date),
        recentPaidPaymentsList
          .filter((p) => p.paidDate !== null)
          .map((p) => p.amount),
      ),
      overdue: getDailyBuckets(
        recentOverduePaymentsList.map((p) => p.updatedAt),
      ),
      banned: getDailyBuckets(recentBannedUsersList.map((u) => u.updatedAt)),
      errors: getDailyBuckets(recentErrorsList.map((e) => e.createdAt)),
    };

    // Monthly aggregation
    const MONTH_NAMES = [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
    ];

    const monthlyRevenueArr = Array(12).fill(0);
    paidPaymentsInYear.forEach((p) => {
      if (p.paidDate) {
        const month = p.paidDate.getMonth();
        monthlyRevenueArr[month] += p.amount;
      }
    });
    const monthlyRevenueData = MONTH_NAMES.map((name, index) => ({
      month: name,
      revenue: monthlyRevenueArr[index],
    }));

    const monthlySignups = Array(12).fill(0);
    usersInYear.forEach((u) => {
      const month = u.createdAt.getMonth();
      monthlySignups[month]++;
    });
    const monthlySignupsData = MONTH_NAMES.map((name, index) => ({
      month: name,
      count: monthlySignups[index],
    }));

    return {
      stats: {
        totalUsers,
        activeUsers,
        inactiveUsers,
        totalWorkspaces,
        activeWorkspaces,
        pendingWorkspaces,
        inactiveWorkspaces,
        totalProperties,
        totalUnits,
        totalTenants,
        totalLeases,
        activeLeases,
        totalRevenue: totalRevenue._sum.amount || 0,
        pendingPayments,
        overduePayments,
        recentErrors,
        monthlyTarget,
        monthlyRevenueCollected,
        todayRevenue,
        trends,
        monthlyRevenue: monthlyRevenueData,
        monthlySignups: monthlySignupsData,
      },
      recentUsers,
    };
  });

  // =====================================================================
  // GET /workspaces — Full workspace audit with owners
  // =====================================================================
  server.get<{ Querystring: Static<typeof WorkspaceFilterQuery> }>(
    "/workspaces",
    {
      schema: { querystring: WorkspaceFilterQuery },
    },
    async (request) => {
      const { page = 1, limit = 20, search, status, plan, showTestWorkspaces = false } = request.query;
      const skip = (page - 1) * limit;

      const where: Prisma.WorkspaceWhereInput = {};
      const andFilters: Prisma.WorkspaceWhereInput[] = [];

      if (!showTestWorkspaces) {
        andFilters.push(
          {
            NOT: [
              { name: { startsWith: "[TEST]", mode: "insensitive" } },
              { name: { contains: "Test Workspace", mode: "insensitive" } },
              { name: { contains: "Workspace Plan", mode: "insensitive" } },
              { name: { contains: "Security Workspace", mode: "insensitive" } },
            ],
          },
          {
            members: {
              some: {
                user: {
                  NOT: [
                    { email: { contains: "e2e-", mode: "insensitive" } },
                    { email: { contains: "e2e_", mode: "insensitive" } },
                    { email: { contains: "test-", mode: "insensitive" } },
                    { email: { endsWith: "@test.com", mode: "insensitive" } },
                    { email: { endsWith: "@security.com", mode: "insensitive" } },
                    { email: { endsWith: "@test-gatekeeper.com", mode: "insensitive" } },
                    { email: { endsWith: "@limits.com", mode: "insensitive" } },
                    { email: { endsWith: "@e2enotif.com", mode: "insensitive" } },
                    { email: { endsWith: "@testpropertystack.com", mode: "insensitive" } },
                    { email: { endsWith: "@audittest.com", mode: "insensitive" } },
                    { email: { endsWith: "@logstest.com", mode: "insensitive" } },
                    { email: { endsWith: "@legaltest.com", mode: "insensitive" } },
                    { email: { endsWith: "@preparmy.com", mode: "insensitive" } },
                    { email: { endsWith: "@example.com", mode: "insensitive" } },
                    { email: { endsWith: ".local", mode: "insensitive" } },
                  ],
                },
              },
            },
          },
        );
      }

      if (search) {
        andFilters.push({
          OR: [
            { name: { contains: search, mode: "insensitive" } },
            {
              members: {
                some: {
                  user: { email: { contains: search, mode: "insensitive" } },
                },
              },
            },
          ]
        });
      }

      if (status) where.status = status;
      if (plan) where.plan = plan;

      if (andFilters.length > 0) {
        where.AND = andFilters;
      }

      const [workspaces, total] = await Promise.all([
        prisma.workspace.findMany({
          where,
          skip,
          take: limit,
          orderBy: { createdAt: "desc" },
          include: {
            members: {
              include: {
                user: {
                  select: {
                    id: true,
                    email: true,
                    name: true,
                    role: true,
                    isActive: true,
                  },
                },
              },
            },
            _count: {
              select: {
                properties: true,
                tenants: true,
                units: true,
                payments: true,
              },
            },
          },
        }),
        prisma.workspace.count({ where }),
      ]);

      const enrichedWorkspaces = workspaces.map((ws) => ({
        ...ws,
        isTestWorkspace: isDesignatedTestWorkspace({
          workspaceName: ws.name,
          memberEmails: ws.members
            .filter((m) => m.role === "PROPERTY_MANAGER")
            .map((m) => m.user.email),
        }),
      }));

      return {
        workspaces: enrichedWorkspaces,
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      };
    },
  );

  // =====================================================================
  // POST /workspaces/:id/approve — Approve workspace payment
  // =====================================================================
  server.post<{
    Params: { id: string };
    Body: Static<typeof ApproveWorkspaceBody>;
  }>(
    "/workspaces/:id/approve",
    {
      schema: { body: ApproveWorkspaceBody },
    },
    async (request) => {
      const { id } = request.params;
      const { plan, durationMonths = 12 } = request.body;

      const workspace = await prisma.workspace.findUnique({
        where: { id },
        include: {
          members: {
            where: { role: "PROPERTY_MANAGER" },
            select: { userId: true },
          },
        },
      });
      if (!workspace) throw new NotFoundError("Workspace not found");

      const expiresAt =
        plan === "FREE"
          ? null
          : calculateApprovedSubscriptionExpiry({
            currentPlan: workspace.plan,
            requestedPlan: plan,
            currentExpiresAt: workspace.subscriptionExpiresAt,
            durationMonths,
          });

      const updated = await prisma.workspace.update({
        where: { id },
        data: {
          status: "ACTIVE",
          plan,
          subscriptionExpiresAt: expiresAt,
        },
      });

      clearWorkspaceCache(id);
      for (const m of workspace.members) {
        deleteMeCacheForUser(m.userId);
      }
      meCache.clear();
      emitWorkspaceRealtimeSync(id);

      await logAction({
        userId: request.userId!,
        action: "MANAGE_WORKSPACE_PLAN",
        entityType: "WORKSPACE",
        entityId: id,
        details:
          plan === "FREE"
            ? `Super Admin set workspace "${workspace.name}" (${id}) to FREE plan`
            : `Super Admin activated ${plan} (${durationMonths}m) for workspace "${workspace.name}" until ${expiresAt!.toISOString().slice(0, 10)}`,
        workspaceId: id,
        req: request,
      });

      const primaryManagerId = workspace.members[0]?.userId;
      if (primaryManagerId) {
        if (plan === "FREE") {
          await notifyManagersOfUpgradeDecision({
            workspaceId: id,
            requesterUserId: primaryManagerId,
            title: "Workspace Plan Updated to Free",
            message: `Your workspace ${workspace.name} is now on the Free Plan. All existing properties, units, tenants, and records remain safe.`,
            type: "SUBSCRIPTION_EXPIRED",
          });
        } else {
          const durationLabel =
            durationMonths === 1 ? "1 month" : "1 year (12 months)";
          await notifyManagersOfUpgradeDecision({
            workspaceId: id,
            requesterUserId: primaryManagerId,
            title: `${plan} Plan Activated`,
            message: `Your workspace ${workspace.name} is now active on the ${plan} Plan (${durationLabel}, valid until ${expiresAt!.toISOString().slice(0, 10)}).`,
            type: "UPGRADE_APPROVED",
          });
        }
      }

      return { success: true, workspace: updated };
    },
  );

  // =====================================================================
  // POST /workspaces/:id/simulate-subscription — Super Admin Lifecycle Simulator
  // =====================================================================
  server.post<{
    Params: { id: string };
    Body: Static<typeof SimulateSubscriptionBody>;
  }>(
    "/workspaces/:id/simulate-subscription",
    {
      preHandler: costGuard("admin.bulk"),
      schema: { body: SimulateSubscriptionBody },
    },
    async (request) => {
      const { id } = request.params;
      const { action, plan: requestedPlan, expiresAt: customExpiresIso } =
        request.body;

      const workspace = await prisma.workspace.findUnique({
        where: { id },
        include: {
          members: {
            where: { role: "PROPERTY_MANAGER" },
            select: {
              userId: true,
              user: { select: { email: true } },
            },
          },
          upgradeRequests: {
            where: { status: "PENDING" },
            select: { id: true },
          },
        },
      });
      if (!workspace) throw new NotFoundError("Workspace not found");

      const canSimulate = isDesignatedTestWorkspace({
        workspaceName: workspace.name,
        memberEmails: workspace.members.map((m) => m.user.email),
      });
      if (!canSimulate) {
        throw new ForbiddenError(
          "Lifecycle simulation is restricted to designated test workspaces and QA accounts only. Real customer workspaces cannot be simulated.",
        );
      }

      const socketServer = (
        fastify as FastifyInstance & { io?: RealtimeEmitter }
      ).io;
      const invalidateAll = (): void => {
        clearWorkspaceCache(id);
        for (const m of workspace.members) {
          deleteMeCacheForUser(m.userId);
        }
        meCache.clear();
      };

      if (action === "SET_CUSTOM") {
        const targetPlan = requestedPlan ?? workspace.plan;
        let parsedExpiry: Date | null = null;
        if (targetPlan !== "FREE") {
          if (customExpiresIso) {
            const candidate = new Date(customExpiresIso);
            if (Number.isNaN(candidate.getTime())) {
              throw new ValidationError("Invalid custom expiry date");
            }
            parsedExpiry = candidate;
          } else {
            parsedExpiry = addMonthsClamped(new Date(), 12);
          }
        }

        const updated = await prisma.workspace.update({
          where: { id },
          data: {
            plan: targetPlan,
            subscriptionExpiresAt: parsedExpiry,
            status: "ACTIVE",
          },
        });
        invalidateAll();
        emitWorkspaceRealtimeSync(id);

        if (request.userId) {
          await logAction({
            userId: request.userId,
            action: "SET_CUSTOM_SUBSCRIPTION",
            entityType: "WORKSPACE",
            entityId: id,
            workspaceId: id,
            details: `Set custom subscription for "${workspace.name}" to ${targetPlan} (expires=${parsedExpiry?.toISOString() ?? "none"}).`,
            req: request,
          });
        }

        return {
          success: true,
          action,
          effectivePlan: updated.plan,
          workspace: updated,
        };
      }

      const now = Date.now();
      const paidTier: "PRO" | "ENTERPRISE" =
        requestedPlan === "ENTERPRISE"
          ? "ENTERPRISE"
          : requestedPlan === "PRO"
            ? "PRO"
            : workspace.plan === "ENTERPRISE"
              ? "ENTERPRISE"
              : "PRO";

      let simulatedExpiry: Date;
      let notifTypeToReset:
        | "SUBSCRIPTION_EXPIRING_7D"
        | "SUBSCRIPTION_EXPIRING_1D"
        | "SUBSCRIPTION_EXPIRED";

      if (action === "WARN_7D") {
        simulatedExpiry = new Date(now + 5 * 24 * 60 * 60 * 1000);
        notifTypeToReset = "SUBSCRIPTION_EXPIRING_7D";
      } else if (action === "WARN_1D") {
        simulatedExpiry = new Date(now + 6 * 60 * 60 * 1000);
        notifTypeToReset = "SUBSCRIPTION_EXPIRING_1D";
      } else {
        // EXPIRE_NOW — if workspace has a PENDING upgrade receipt, offset -49h so explicit admin expiry test bypasses 48h grace
        simulatedExpiry =
          workspace.upgradeRequests.length > 0
            ? new Date(now - 49 * 60 * 60 * 1000)
            : new Date(now - 2 * 60 * 1000);
        notifTypeToReset = "SUBSCRIPTION_EXPIRED";
      }

      const cycleAnchor = simulatedExpiry.toISOString().slice(0, 10);
      const cycleTag = `[Cycle ${cycleAnchor} · ${id.slice(0, 8)}]`;

      for (const m of workspace.members) {
        await prisma.notification.deleteMany({
          where: {
            userId: m.userId,
            type: notifTypeToReset,
            message: { contains: cycleTag },
          },
        });
      }

      await prisma.workspace.update({
        where: { id },
        data: {
          plan: paidTier,
          subscriptionExpiresAt: simulatedExpiry,
          status: "ACTIVE",
        },
      });
      invalidateAll();

      const effectivePlan = await reconcileSingleWorkspaceSubscription(id, {
        io: socketServer,
      });
      invalidateAll();
      emitWorkspaceRealtimeSync(id);

      const refreshedWorkspace = await prisma.workspace.findUnique({
        where: { id },
      });

      if (request.userId) {
        await logAction({
          userId: request.userId,
          action: `SIMULATE_SUBSCRIPTION_${action}`,
          entityType: "WORKSPACE",
          entityId: id,
          workspaceId: id,
          details: `Simulated ${action} on "${workspace.name}" (startingTier=${paidTier}, effectivePlan=${effectivePlan}).`,
          req: request,
        });
      }

      return {
        success: true,
        action,
        effectivePlan,
        workspace: refreshedWorkspace,
      };
    },
  );

  // =====================================================================
  // POST /subscriptions/run-check — Manually trigger global expiry sweep
  // =====================================================================
  server.post(
    "/subscriptions/run-check",
    {
      preHandler: costGuard("admin.bulk"),
      schema: {},
    },
    async (request) => {
      const socketServer = (
        fastify as FastifyInstance & { io?: RealtimeEmitter }
      ).io;
      const summary = await reconcileWorkspaceSubscriptions({
        io: socketServer,
      });

      if (request.userId) {
        await logAction({
          userId: request.userId,
          action: "RUN_SUBSCRIPTION_EXPIRY_SWEEP",
          entityType: "SYSTEM",
          details: `Manually executed global subscription sweep: checked=${summary.checkedCount}, warned7d=${summary.warned7dCount}, warned1d=${summary.warned1dCount}, graceHeld=${summary.graceHeldCount}, downgraded=${summary.downgradedCount}.`,
          req: request,
        });
      }

      return { success: true, summary };
    },
  );

  // =====================================================================
  // POST /workspaces/:id/deactivate — Deactivate expired workspace
  // =====================================================================
  server.post<{
    Params: { id: string };
    Body: Static<typeof DeactivateWorkspaceBody>;
  }>(
    "/workspaces/:id/deactivate",
    {
      schema: { body: DeactivateWorkspaceBody },
    },
    async (request) => {
      const { id } = request.params;

      const workspace = await prisma.workspace.findUnique({ where: { id } });
      if (!workspace) throw new NotFoundError("Workspace not found");

      const updated = await prisma.workspace.update({
        where: { id },
        data: { status: "INACTIVE" },
      });
      clearWorkspaceCache(id);
      emitWorkspaceRealtimeSync(id);

      return { success: true, workspace: updated };
    },
  );

  // =====================================================================
  // POST /workspaces/:id/reject — Reject a workspace
  // =====================================================================
  server.post<{ Params: { id: string } }>(
    "/workspaces/:id/reject",
    {
      schema: {},
    },
    async (request) => {
      const { id } = request.params;

      const workspace = await prisma.workspace.findUnique({ where: { id } });
      if (!workspace) throw new NotFoundError("Workspace not found");

      const updated = await prisma.workspace.update({
        where: { id },
        data: { status: "REJECTED" },
      });
      clearWorkspaceCache(id);
      emitWorkspaceRealtimeSync(id);

      return { success: true, workspace: updated };
    },
  );

  // =====================================================================
  // GET /users — Full user audit list
  // =====================================================================
  server.get<{ Querystring: Static<typeof UsersQuery> }>(
    "/users",
    {
      schema: { querystring: UsersQuery },
    },
    async (request) => {
      const {
        page = 1,
        limit = 20,
        search,
        userType = "real",
        role,
        showTestUsers,
      } = request.query;
      const skip = (page - 1) * limit;

      const testEmailConditions: Prisma.UserWhereInput[] = [
        { email: { contains: "e2e-", mode: "insensitive" } },
        { email: { contains: "test-", mode: "insensitive" } },
        { email: { contains: "-test", mode: "insensitive" } },
        { email: { contains: "test_", mode: "insensitive" } },
        { email: { contains: "_test", mode: "insensitive" } },
        { email: { endsWith: "@security.com" } },
        { email: { endsWith: "@limits.com" } },
        { email: { endsWith: "@test.com" } },
        { email: { endsWith: "@test-gatekeeper.com" } },
        { email: { endsWith: "@audittest.com" } },
        { email: { endsWith: "@logstest.com" } },
        { email: { endsWith: "@legaltest.com" } },
        { email: { endsWith: "@preparmy.com" } },
        { email: { endsWith: "@example.com" } },
        { email: { endsWith: "@justhob.com" } },
        { id: { startsWith: "admin-shield" } },
        { id: { startsWith: "sec-user" } },
        { id: { startsWith: "test-" } },
      ];

      const where: Prisma.UserWhereInput = {};
      if (role && role !== "ALL") {
        where.role = role as Role;
      }

      const andFilters: Prisma.UserWhereInput[] = [];

      // Determine active filter type (respect legacy showTestUsers if provided)
      let activeType = userType;
      if (showTestUsers !== undefined) {
        activeType = showTestUsers ? "all" : "real";
      }

      if (activeType === "real") {
        andFilters.push({
          NOT: testEmailConditions,
        });
      } else if (activeType === "test") {
        andFilters.push({
          OR: testEmailConditions,
        });
      }

      if (search) {
        andFilters.push({
          OR: [
            { email: { contains: search, mode: "insensitive" } },
            { name: { contains: search, mode: "insensitive" } },
          ],
        });
      }

      if (andFilters.length > 0) {
        where.AND = andFilters;
      }

      const roleFilter: Prisma.UserWhereInput = role && role !== "ALL" ? { role: role as Role } : {};

      const [users, total, realCount, testCount, allCount] = await Promise.all([
        prisma.user.findMany({
          where,
          skip,
          take: limit,
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            email: true,
            name: true,
            role: true,
            isActive: true,
            createdAt: true,
            updatedAt: true,
            workspaces: {
              include: {
                workspace: {
                  select: {
                    id: true,
                    name: true,
                    plan: true,
                    status: true,
                    subscriptionExpiresAt: true,
                  },
                },
              },
            },
          },
        }),
        prisma.user.count({ where }),
        prisma.user.count({
          where: {
            ...roleFilter,
            NOT: testEmailConditions,
          },
        }),
        prisma.user.count({
          where: {
            ...roleFilter,
            OR: testEmailConditions,
          },
        }),
        prisma.user.count({
          where: roleFilter,
        }),
      ]);

      return {
        users,
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        counts: {
          real: realCount,
          test: testCount,
          all: allCount,
        },
      };
    },
  );

  // =====================================================================
  // POST /users/purge-test-users — Purge synthetic test accounts safely
  // =====================================================================
  server.post(
    "/users/purge-test-users",
    { schema: {} },
    async (request) => {
      const testEmailConditions: Prisma.UserWhereInput[] = [
        { email: { contains: "e2e-", mode: "insensitive" } },
        { email: { contains: "test-", mode: "insensitive" } },
        { email: { contains: "-test", mode: "insensitive" } },
        { email: { contains: "test_", mode: "insensitive" } },
        { email: { contains: "_test", mode: "insensitive" } },
        { email: { endsWith: "@security.com" } },
        { email: { endsWith: "@limits.com" } },
        { email: { endsWith: "@test.com" } },
        { email: { endsWith: "@test-gatekeeper.com" } },
        { email: { endsWith: "@audittest.com" } },
        { email: { endsWith: "@logstest.com" } },
        { email: { endsWith: "@legaltest.com" } },
        { email: { endsWith: "@preparmy.com" } },
        { email: { endsWith: "@example.com" } },
        { email: { endsWith: "@justhob.com" } },
        { id: { startsWith: "admin-shield" } },
        { id: { startsWith: "sec-user" } },
        { id: { startsWith: "test-" } },
      ];

      const requesterRecord = request.userId
        ? await prisma.user.findUnique({
          where: { id: request.userId },
          select: { email: true },
        })
        : null;
      const requesterEmail = requesterRecord?.email;
      const notFilters: Prisma.UserWhereInput[] = [
        { email: { endsWith: "@gmail.com" } },
        { role: "SUPER_ADMIN" },
      ];
      if (requesterEmail) {
        notFilters.push({ email: requesterEmail });
      }
      if (request.userId) {
        notFilters.push({ id: request.userId });
      }

      // CRITICAL SAFETY CHECK: NEVER purge real admin accounts or @gmail.com accounts
      const candidateTestUsers = await prisma.user.findMany({
        where: {
          OR: testEmailConditions,
          NOT: notFilters,
        },
        select: { id: true, email: true },
      });

      const userIds = candidateTestUsers.map((u) => u.id);

      if (userIds.length === 0) {
        return { success: true, count: 0, message: "No test accounts found to purge." };
      }

      // 1. Clean up database foreign keys in transaction
      await prisma.$transaction([
        prisma.workspaceMember.deleteMany({ where: { userId: { in: userIds } } }),
        prisma.notification.deleteMany({ where: { userId: { in: userIds } } }),
        prisma.upgradeRequest.deleteMany({ where: { userId: { in: userIds } } }),
        prisma.property.updateMany({ where: { ownerId: { in: userIds } }, data: { ownerId: null } }),
        prisma.user.deleteMany({ where: { id: { in: userIds } } }),
      ]);

      // 2. Best-effort Supabase Auth user deletion
      Promise.allSettled(
        userIds.map((uid) => supabaseAdmin.auth.admin.deleteUser(uid)),
      ).catch((err) => {
        request.log.warn({ err }, "Background Supabase Auth test accounts cleanup warning");
      });

      return {
        success: true,
        count: userIds.length,
        message: `Successfully purged ${userIds.length} test accounts.`,
      };
    },
  );

  // =====================================================================
  // GET /users/:id/hierarchy — Get Landlords and Tenants hierarchy for a manager
  // =====================================================================
  server.get<{ Params: { id: string } }>(
    "/users/:id/hierarchy",
    { schema: {} },
    async (request) => {
      const { id } = request.params;

      const manager = await prisma.user.findUnique({
        where: { id },
        include: {
          workspaces: {
            where: { role: "PROPERTY_MANAGER" },
            select: { workspaceId: true },
          },
        },
      });

      if (!manager) {
        throw new NotFoundError("Manager user not found");
      }

      const workspaceIds = manager.workspaces.map((w) => w.workspaceId);

      // 1. Fetch all landlords in these workspaces
      const landlordMembers = await prisma.workspaceMember.findMany({
        where: {
          workspaceId: { in: workspaceIds },
          role: "LANDLORD",
        },
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              createdAt: true,
            },
          },
        },
      });

      // 2. Fetch all properties owned by these landlords in these workspaces
      const properties = await prisma.property.findMany({
        where: {
          workspaceId: { in: workspaceIds },
          ownerId: { in: landlordMembers.map((lm) => lm.userId) },
          deletedAt: null,
        },
        include: {
          leases: {
            where: { status: "ACTIVE" },
            include: {
              tenant: {
                select: {
                  id: true,
                  name: true,
                  email: true,
                  phone: true,
                },
              },
            },
          },
        },
      });

      // 3. Construct the response hierarchy: Landlord -> Tenants
      const hierarchy = landlordMembers.map((lm) => {
        const landlordUser = lm.user;
        const landlordProperties = properties.filter(
          (p) => p.ownerId === landlordUser.id,
        );

        // Extract unique tenants across all properties owned by this landlord
        const tenantMap = new Map<string, any>();
        for (const prop of landlordProperties) {
          for (const lease of prop.leases) {
            if (lease.tenant) {
              tenantMap.set(lease.tenant.id, {
                id: lease.tenant.id,
                name: lease.tenant.name,
                email: lease.tenant.email,
                phone: lease.tenant.phone,
                propertyName: prop.name,
                unitNumber: lease.unitId,
              });
            }
          }
        }

        return {
          landlord: {
            id: landlordUser.id,
            name: landlordUser.name,
            email: landlordUser.email,
            createdAt: landlordUser.createdAt,
          },
          propertiesCount: landlordProperties.length,
          tenants: Array.from(tenantMap.values()),
        };
      });

      return { hierarchy };
    },
  );

  // =====================================================================
  // GET /users/:id/profile — Get full profile details for any user role
  // =====================================================================
  server.get<{ Params: { id: string } }>(
    "/users/:id/profile",
    { schema: {} },
    async (request) => {
      const { id } = request.params;

      let user = await prisma.user.findUnique({
        where: { id },
        include: {
          workspaces: {
            include: {
              workspace: true,
            },
          },
          propertiesOwned: true,
        },
      });

      let tenantRecord = null;
      if (!user) {
        tenantRecord = await prisma.tenant.findUnique({
          where: { id },
          include: {
            workspace: true,
            leases: {
              include: {
                property: true,
                unit: true,
                payments: {
                  orderBy: { dueDate: "desc" },
                },
              },
            },
            maintenanceRequests: {
              orderBy: { createdAt: "desc" },
            },
          },
        });

        if (tenantRecord && tenantRecord.email) {
          user = await prisma.user.findUnique({
            where: { email: tenantRecord.email },
            include: {
              workspaces: {
                include: {
                  workspace: true,
                },
              },
              propertiesOwned: true,
            },
          });
        }
      } else {
        tenantRecord = await prisma.tenant.findFirst({
          where: { email: user.email },
          include: {
            workspace: true,
            leases: {
              include: {
                property: true,
                unit: true,
                payments: {
                  orderBy: { dueDate: "desc" },
                },
              },
            },
            maintenanceRequests: {
              orderBy: { createdAt: "desc" },
            },
          },
        });
      }

      if (!user && !tenantRecord) {
        throw new NotFoundError("Profile not found");
      }

      return {
        user: user
          ? {
            id: user.id,
            name: user.name,
            email: user.email,
            role: user.role,
            isActive: user.isActive,
            createdAt: user.createdAt,
            updatedAt: user.updatedAt,
          }
          : {
            id: tenantRecord!.id,
            name: tenantRecord!.name,
            email: tenantRecord!.email || "No email",
            role: "TENANT",
            isActive: true,
            createdAt: tenantRecord!.createdAt,
            updatedAt: tenantRecord!.updatedAt,
          },
        workspaces: user
          ? user.workspaces.map((w) => ({
            workspaceId: w.workspaceId,
            name: w.workspace.name,
            role: w.role,
            plan: w.workspace.plan,
          }))
          : [
            {
              workspaceId: tenantRecord!.workspaceId,
              name: tenantRecord!.workspace?.name || "Unknown Workspace",
              role: "TENANT",
              plan: tenantRecord!.workspace?.plan || "FREE",
            },
          ],
        propertiesOwned: user
          ? user.propertiesOwned.map((p) => ({
            id: p.id,
            name: p.name,
            address: p.address,
          }))
          : [],
        tenantDetails: tenantRecord
          ? {
            id: tenantRecord.id,
            workspace: tenantRecord.workspace,
            leases: tenantRecord.leases.map((l) => ({
              id: l.id,
              property: l.property.name,
              unit: l.unit?.unitNumber || "None",
              startDate: l.startDate,
              endDate: l.endDate,
              yearlyRent: l.yearlyRent,
              status: l.status,
              payments: l.payments,
            })),
            maintenanceRequests: tenantRecord.maintenanceRequests,
          }
          : null,
      };
    },
  );

  // =====================================================================
  // POST /users/:id/toggle-access — Ban / Unban a user globally
  // =====================================================================
  server.post<{
    Params: { id: string };
    Body: Static<typeof ToggleUserAccessBody>;
  }>(
    "/users/:id/toggle-access",
    {
      schema: { body: ToggleUserAccessBody },
    },
    async (request) => {
      const { id } = request.params;
      const { isActive } = request.body;

      // Security: Prevent self-deactivation
      if (id === request.userId) {
        throw new ForbiddenError("Cannot deactivate your own account");
      }

      const user = await prisma.user.findUnique({ where: { id } });
      if (!user) throw new NotFoundError("User not found");

      // Security: Prevent banning other Super Admins (privilege escalation protection)
      if (user.role === "SUPER_ADMIN") {
        throw new ForbiddenError(
          "Cannot modify access for another Super Admin",
        );
      }

      const updated = await prisma.user.update({
        where: { id },
        data: { isActive },
      });

      // If deactivating, also disable in Supabase so they can't get new tokens
      if (!isActive) {
        await supabaseAdmin.auth.admin.updateUserById(id, {
          ban_duration: "876000h", // ~100 years = permanent ban
          user_metadata: { banned: true },
        });
      } else {
        await supabaseAdmin.auth.admin.updateUserById(id, {
          ban_duration: "none", // Remove ban
          user_metadata: { banned: false },
        });
      }

      // Immediately evict cached auth/profile entries so revocation takes effect instantly
      invalidateAuthCacheForUser(id);
      deleteMeCacheForUser(id);

      return {
        success: true,
        user: {
          id: updated.id,
          email: updated.email,
          isActive: updated.isActive,
        },
      };
    },
  );

  // =====================================================================
  // GET /errors — System error log viewer (URL, User, Stack Trace, Search)
  // =====================================================================
  server.get<{ Querystring: Static<typeof ErrorLogQuery> }>(
    "/errors",
    {
      schema: { querystring: ErrorLogQuery },
    },
    async (request) => {
      const { page = 1, limit = 50, level, source, search } = request.query;
      const skip = (page - 1) * limit;

      const where: Prisma.ErrorLogWhereInput = {};
      if (level) where.level = level;
      if (source === "server") {
        where.source = { in: ["api", "web-server"] };
      } else if (source) {
        where.source = source;
      }

      const trimmedSearch = search?.trim();
      if (trimmedSearch) {
        try {
          const likePattern = `%${trimmedSearch}%`;
          const matchedRows = await prisma.$queryRaw<Array<{ id: string }>>(
            Prisma.sql`
              SELECT "id"
              FROM "ErrorLog"
              WHERE "message" ILIKE ${likePattern}
                 OR COALESCE("stack", '') ILIKE ${likePattern}
                 OR "source" ILIKE ${likePattern}
                 OR COALESCE("context"::text, '') ILIKE ${likePattern}
              ORDER BY "createdAt" DESC
              LIMIT 500
            `,
          );
          where.id = { in: matchedRows.map((r) => r.id) };
        } catch {
          where.OR = [
            { message: { contains: trimmedSearch, mode: "insensitive" } },
            { stack: { contains: trimmedSearch, mode: "insensitive" } },
            { source: { contains: trimmedSearch, mode: "insensitive" } },
          ];
        }
      }

      const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

      const [errors, total, serverErrors24h, recent24hLogs] = await Promise.all(
        [
          prisma.errorLog.findMany({
            where,
            skip,
            take: limit,
            orderBy: { createdAt: "desc" },
            select: {
              id: true,
              level: true,
              message: true,
              stack: true,
              source: true,
              createdAt: true,
              context: true,
            },
          }),
          prisma.errorLog.count({ where }),
          prisma.errorLog.count({
            where: {
              level: "error",
              source: { in: ["api", "web-server"] },
              createdAt: { gte: twentyFourHoursAgo },
            },
          }),
          prisma.errorLog.findMany({
            where: {
              level: "error",
              createdAt: { gte: twentyFourHoursAgo },
            },
            take: 250,
            orderBy: { createdAt: "desc" },
            select: { context: true, source: true },
          }),
        ],
      );

      // Security: Sanitize error messages, stack traces, AND context to remove potential secrets
      const SECRET_REPLACEMENTS: ReadonlyArray<{
        pattern: RegExp;
        replacement: string;
      }> = [
        {
          pattern: /Bearer\s+[A-Za-z0-9\-._~+/]+=*/g,
          replacement: "Bearer [REDACTED]",
        },
        {
          pattern:
            /([A-Za-z0-9_-]*(?:password|api[_-]?key|secret|token|authorization|security[_-]?key))(["'\s:=]+)(?!\[REDACTED\])([^\s,&}"']+)/gi,
          replacement: "$1$2[REDACTED]",
        },
        {
          pattern: /postgres(?:ql)?:\/\/[^\s"']+/gi,
          replacement: "[REDACTED]",
        },
        {
          pattern: /mongodb(?:\+srv)?:\/\/[^\s"']+/gi,
          replacement: "[REDACTED]",
        },
        {
          pattern:
            /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}(?:\.[A-Za-z0-9_-]+)?/g,
          replacement: "[REDACTED]",
        },
      ];

      const sanitizeString = (str: string): string => {
        let result = str;
        for (const { pattern, replacement } of SECRET_REPLACEMENTS) {
          result = result.replace(pattern, replacement);
        }
        return result;
      };

      const sanitizeContext = (ctx: unknown): unknown => {
        if (typeof ctx === "string") return sanitizeString(ctx);
        if (Array.isArray(ctx)) return ctx.map(sanitizeContext);
        if (ctx && typeof ctx === "object") {
          const result: Record<string, unknown> = {};
          for (const [key, value] of Object.entries(ctx)) {
            if (
              /(?:password|secret|token|key|authorization|credential|otp|cookie)/i.test(
                key,
              )
            ) {
              result[key] = "[REDACTED]";
            } else {
              result[key] = sanitizeContext(value);
            }
          }
          return result;
        }
        return ctx;
      };

      interface ExtractedErrorUser {
        id: string;
        email: string | null;
        name: string | null;
        role: string | null;
      }

      const extractRawUser = (ctx: unknown): ExtractedErrorUser | null => {
        if (!ctx || typeof ctx !== "object") return null;
        const obj = ctx as Record<string, unknown>;
        if (obj.user && typeof obj.user === "object") {
          const u = obj.user as Record<string, unknown>;
          if (typeof u.id === "string" && u.id.trim()) {
            return {
              id: u.id,
              email: typeof u.email === "string" ? u.email : null,
              name: typeof u.name === "string" ? u.name : null,
              role: typeof u.role === "string" ? u.role : null,
            };
          }
        }
        if (typeof obj.userId === "string" && obj.userId.trim()) {
          return {
            id: obj.userId,
            email: typeof obj.userEmail === "string" ? obj.userEmail : null,
            name: typeof obj.userName === "string" ? obj.userName : null,
            role: typeof obj.userRole === "string" ? obj.userRole : null,
          };
        }
        return null;
      };

      // Batch-enrich any user IDs that were recorded without email/name
      const userIdsToEnrich = new Set<string>();
      for (const err of errors) {
        const rawUser = extractRawUser(err.context);
        if (rawUser && (!rawUser.email || !rawUser.name)) {
          userIdsToEnrich.add(rawUser.id);
        }
      }

      const enrichedUsersMap = new Map<string, ExtractedErrorUser>();
      if (userIdsToEnrich.size > 0) {
        const dbUsers = await prisma.user.findMany({
          where: { id: { in: Array.from(userIdsToEnrich) } },
          select: { id: true, email: true, name: true, role: true },
        });
        for (const u of dbUsers) {
          enrichedUsersMap.set(u.id, {
            id: u.id,
            email: u.email,
            name: u.name,
            role: u.role,
          });
        }
      }

      const affectedUserIds24h = new Set<string>();
      let clientErrors24h = 0;
      for (const row of recent24hLogs) {
        if (row.source === "web" || row.source === "mobile") {
          clientErrors24h += 1;
        }
        const u = extractRawUser(row.context);
        if (u?.id) affectedUserIds24h.add(u.id);
      }

      const sanitizedErrors = errors.map((err) => {
        const cleanContext = sanitizeContext(err.context);
        const ctxRecord =
          cleanContext && typeof cleanContext === "object"
            ? (cleanContext as Record<string, unknown>)
            : null;
        const rawUser = extractRawUser(err.context);
        const dbEnriched = rawUser ? enrichedUsersMap.get(rawUser.id) : null;
        const finalUser: ExtractedErrorUser | null = rawUser
          ? {
              id: rawUser.id,
              email: rawUser.email ?? dbEnriched?.email ?? null,
              name: rawUser.name ?? dbEnriched?.name ?? null,
              role: rawUser.role ?? dbEnriched?.role ?? null,
            }
          : null;

        return {
          ...err,
          message: sanitizeString(err.message),
          stack: typeof err.stack === "string" ? sanitizeString(err.stack) : null,
          url:
            typeof ctxRecord?.url === "string"
              ? sanitizeString(ctxRecord.url)
              : null,
          method:
            typeof ctxRecord?.method === "string" ? ctxRecord.method : null,
          statusCode:
            typeof ctxRecord?.statusCode === "number"
              ? ctxRecord.statusCode
              : null,
          requestId:
            typeof ctxRecord?.requestId === "string"
              ? ctxRecord.requestId
              : null,
          user: finalUser,
          context: cleanContext,
        };
      });

      return {
        errors: sanitizedErrors,
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        summary: {
          totalMatching: total,
          serverErrors24h,
          clientErrors24h,
          affectedUsers24h: affectedUserIds24h.size,
        },
      };
    },
  );

  // =====================================================================
  // DELETE /errors/:id — Dismiss / remove a single error log entry
  // =====================================================================
  server.delete<{ Params: { id: string } }>(
    "/errors/:id",
    { schema: {} },
    async (request) => {
      const { id } = request.params;
      const existing = await prisma.errorLog.findUnique({
        where: { id },
        select: { id: true, level: true, source: true },
      });
      if (!existing) {
        throw new NotFoundError("Error log entry not found");
      }

      await prisma.errorLog.delete({ where: { id } });

      if (request.userId) {
        await logAction({
          userId: request.userId,
          action: "DELETE_ERROR_LOG",
          entityType: "ERROR_LOG",
          entityId: id,
          details: `Super Admin deleted ${existing.level} log entry (${id}) from source "${existing.source}".`,
          req: request,
        });
      }

      return { success: true, id };
    },
  );

  // =====================================================================
  // GET /payments — Global payment feed across all workspaces
  // =====================================================================
  server.get<{ Querystring: Static<typeof PaymentsQuery> }>(
    "/payments",
    {
      schema: { querystring: PaymentsQuery },
    },
    async (request) => {
      await ensureUpgradeRequestBillingColumns();
      const { page = 1, limit = 20, status } = request.query;
      const skip = (page - 1) * limit;

      const where: Record<string, unknown> = {};
      if (status) where.status = status;

      const [payments, total] = await Promise.all([
        prisma.payment.findMany({
          where,
          skip,
          take: limit,
          orderBy: { createdAt: "desc" },
          include: {
            lease: {
              include: {
                tenant: { select: { id: true, name: true, email: true } },
                property: { select: { id: true, name: true, address: true } },
              },
            },
            workspace: { select: { id: true, name: true } },
          },
        }),
        prisma.payment.count({ where }),
      ]);

      return {
        payments,
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      };
    },
  );

  // =====================================================================
  // GET /upgrade-requests — List manual upgrade requests
  // =====================================================================
  server.get<{ Querystring: Static<typeof UpgradeRequestsQuery> }>(
    "/upgrade-requests",
    {
      schema: { querystring: UpgradeRequestsQuery },
    },
    async (request) => {
      await ensureUpgradeRequestBillingColumns();
      const { page = 1, limit = 20, status } = request.query;
      const skip = (page - 1) * limit;

      const where: Record<string, unknown> = {};
      if (status) where.status = status;

      const [requests, total] = await Promise.all([
        prisma.upgradeRequest.findMany({
          where,
          skip,
          take: limit,
          orderBy: { createdAt: "desc" },
          include: {
            workspace: {
              select: {
                id: true,
                name: true,
                plan: true,
              },
            },
            user: {
              select: {
                id: true,
                email: true,
                name: true,
              },
            },
          },
        }),
        prisma.upgradeRequest.count({ where }),
      ]);

      return {
        requests,
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      };
    },
  );

  async function notifyManagersOfUpgradeDecision(params: {
    workspaceId: string;
    requesterUserId: string;
    title: string;
    message: string;
    type: "UPGRADE_APPROVED" | "UPGRADE_REJECTED" | "SUBSCRIPTION_EXPIRED";
  }): Promise<void> {
    const managers = await prisma.workspaceMember.findMany({
      where: {
        workspaceId: params.workspaceId,
        role: "PROPERTY_MANAGER",
      },
      select: { userId: true },
    });
    const recipientIds = Array.from(
      new Set([params.requesterUserId, ...managers.map((m) => m.userId)]),
    );
    const socketServer = (
      fastify as FastifyInstance & {
        io?: {
          to: (room: string) => {
            emit: (event: string, payload: unknown) => void;
          };
        };
      }
    ).io;

    await Promise.all(
      recipientIds.map(async (recipientId) => {
        try {
          const notification = await prisma.notification.create({
            data: {
              userId: recipientId,
              title: params.title,
              message: params.message,
              type: params.type,
            },
          });
          socketServer
            ?.to(`user:${recipientId}`)
            .emit("NOTIFICATION_CREATED", notification);
        } catch (notifErr: unknown) {
          fastify.log.warn(
            { err: notifErr, recipientId },
            "[UpgradeDecisionNotification] Failed to dispatch in-app notification",
          );
        }
      }),
    );
  }

  // =====================================================================
  // POST /upgrade-requests/:id/approve — Approve manual upgrade request
  // =====================================================================
  server.post<{
    Params: { id: string };
    Body: Static<typeof ApproveUpgradeBody>;
  }>(
    "/upgrade-requests/:id/approve",
    {
      preHandler: costGuard("admin.review"),
      schema: { body: ApproveUpgradeBody },
    },
    async (request) => {
      await ensureUpgradeRequestBillingColumns();
      const { id } = request.params;
      const { durationMonths } = request.body;

      const upgradeRequest = await prisma.upgradeRequest.findUnique({
        where: { id },
        include: {
          workspace: {
            select: {
              name: true,
              plan: true,
              subscriptionExpiresAt: true,
            },
          },
        },
      });

      if (!upgradeRequest) throw new NotFoundError("Upgrade request not found");
      if (upgradeRequest.status !== "PENDING") {
        throw new ValidationError("Upgrade request is already processed");
      }

      const defaultDurationMonths =
        upgradeRequest.billingCycle === "MONTHLY" ? 1 : 12;
      const effectiveDurationMonths = durationMonths ?? defaultDurationMonths;

      const expiresAt = calculateApprovedSubscriptionExpiry({
        currentPlan: upgradeRequest.workspace?.plan ?? "FREE",
        requestedPlan: upgradeRequest.requestedPlan as "PRO" | "ENTERPRISE",
        currentExpiresAt:
          upgradeRequest.workspace?.subscriptionExpiresAt ?? null,
        durationMonths: effectiveDurationMonths,
      });

      // Upgrade the workspace and request status in a transaction
      const [updatedRequest, updatedWorkspace] = await prisma.$transaction([
        prisma.upgradeRequest.update({
          where: { id },
          data: { status: "APPROVED" },
        }),
        prisma.workspace.update({
          where: { id: upgradeRequest.workspaceId },
          data: {
            plan: upgradeRequest.requestedPlan,
            subscriptionExpiresAt: expiresAt,
            status: "ACTIVE",
          },
        }),
      ]);

      clearWorkspaceCache(upgradeRequest.workspaceId);
      deleteMeCacheForUser(upgradeRequest.userId);
      emitWorkspaceRealtimeSync(upgradeRequest.workspaceId, [
        "UPGRADE_REQUEST_UPDATED",
      ]);

      const workspaceLabel = upgradeRequest.workspace?.name
        ? ` for ${upgradeRequest.workspace.name}`
        : "";
      await notifyManagersOfUpgradeDecision({
        workspaceId: upgradeRequest.workspaceId,
        requesterUserId: upgradeRequest.userId,
        title: "Upgrade Request Approved",
        message: `Your ${upgradeRequest.requestedPlan} (${effectiveDurationMonths} ${effectiveDurationMonths === 1 ? "month" : "months"}) subscription${workspaceLabel} is now active.`,
        type: "UPGRADE_APPROVED",
      });

      return {
        success: true,
        upgradeRequest: updatedRequest,
        workspace: updatedWorkspace,
      };
    },
  );

  // =====================================================================
  // POST /upgrade-requests/:id/reject — Reject manual upgrade request
  // =====================================================================
  server.post<{
    Params: { id: string };
    Body: Static<typeof RejectUpgradeBody>;
  }>(
    "/upgrade-requests/:id/reject",
    {
      preHandler: costGuard("admin.review"),
      schema: { body: RejectUpgradeBody },
    },
    async (request) => {
      await ensureUpgradeRequestBillingColumns();
      const { id } = request.params;
      const { reason } = request.body;

      const upgradeRequest = await prisma.upgradeRequest.findUnique({
        where: { id },
        include: { workspace: { select: { name: true } } },
      });

      if (!upgradeRequest) throw new NotFoundError("Upgrade request not found");
      if (upgradeRequest.status !== "PENDING") {
        throw new ValidationError("Upgrade request is already processed");
      }

      const updatedRequest = await prisma.upgradeRequest.update({
        where: { id },
        data: {
          status: "REJECTED",
          rejectionReason: reason,
        },
      });
      await clearUpgradeRequestDismissed(id);

      const cycleLabel =
        upgradeRequest.billingCycle === "MONTHLY" ? "Monthly" : "Yearly";
      const workspaceLabel = upgradeRequest.workspace?.name
        ? ` for ${upgradeRequest.workspace.name}`
        : "";
      await notifyManagersOfUpgradeDecision({
        workspaceId: upgradeRequest.workspaceId,
        requesterUserId: upgradeRequest.userId,
        title: "Upgrade Request Declined",
        message: `Your ${upgradeRequest.requestedPlan} (${cycleLabel}) upgrade request${workspaceLabel} was declined. Reason: ${reason}`,
        type: "UPGRADE_REJECTED",
      });

      // If workspace was held in a 48h pending-receipt grace window past expiry,
      // rejecting the receipt immediately enforces downgrade to FREE.
      const socketServer = (
        fastify as FastifyInstance & { io?: RealtimeEmitter }
      ).io;
      await reconcileSingleWorkspaceSubscription(upgradeRequest.workspaceId, {
        io: socketServer,
      });
      clearWorkspaceCache(upgradeRequest.workspaceId);
      deleteMeCacheForUser(upgradeRequest.userId);
      emitWorkspaceRealtimeSync(upgradeRequest.workspaceId, [
        "UPGRADE_REQUEST_UPDATED",
      ]);

      return {
        success: true,
        upgradeRequest: updatedRequest,
      };
    },
  );

  // GET /legal-lease-requests - Get paginated legal lease requests
  server.get<{ Querystring: Static<typeof LegalLeaseRequestsQuery> }>(
    "/legal-lease-requests",
    {
      schema: { querystring: LegalLeaseRequestsQuery },
    },
    async (request) => {
      await ensureUpgradeRequestBillingColumns();
      const { page = 1, limit = 20, status } = request.query;
      const skip = (page - 1) * limit;

      const where: Prisma.LegalLeaseRequestWhereInput = {};
      if (status) where.status = status;

      const [requests, total] = await Promise.all([
        prisma.legalLeaseRequest.findMany({
          where,
          skip,
          take: limit,
          include: {
            workspace: { select: { id: true, name: true } },
            tenant: { select: { id: true, name: true, email: true } },
            requestedBy: { select: { id: true, name: true, email: true } },
            lease: {
              select: {
                id: true,
                startDate: true,
                endDate: true,
                yearlyRent: true,
                status: true,
                legalDocUrl: true,
                executedDocUrl: true,
                signatureUrl: true,
                landlordSignatureUrl: true,
                landlordSignedAt: true,
                tenantSignedAt: true,
                managerSignature: true,
                property: { select: { id: true, name: true, address: true } },
                unit: { select: { id: true, unitNumber: true, type: true } },
              },
            },
          },
          orderBy: { createdAt: "desc" },
        }),
        prisma.legalLeaseRequest.count({ where }),
      ]);

      return {
        success: true,
        requests,
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      };
    },
  );

  // POST /legal-lease-requests/:id/verify - Verify a legal lease request
  server.post<{
    Params: { id: string };
    Body: Static<typeof VerifyLegalLeaseBody>;
  }>(
    "/legal-lease-requests/:id/verify",
    {
      preHandler: costGuard("admin.review"),
      schema: { body: VerifyLegalLeaseBody },
    },
    async (request) => {
      const { id } = request.params;
      const { status, reason } = request.body;
      const trimmedReason = reason?.trim() || null;

      if (status === "REJECTED" && !trimmedReason) {
        throw new ValidationError("Rejection reason is required");
      }

      const legalRequest = await prisma.legalLeaseRequest.findUnique({
        where: { id },
        include: {
          lease: true,
          workspace: true,
          requestedBy: { select: { id: true, name: true, email: true } },
        },
      });

      if (!legalRequest)
        throw new NotFoundError("Legal lease request not found");

      const newLeaseStatus =
        status === "VERIFIED" ? "PENDING_LEGAL_UPLOAD" : "REJECTED";

      const updatedRequest = await prisma.$transaction(async (tx) => {
        const guard = await tx.legalLeaseRequest.updateMany({
          where: { id, status: "PENDING" },
          data: {
            status,
            rejectionReason: status === "REJECTED" ? trimmedReason : null,
          },
        });
        if (guard.count === 0) {
          throw new ValidationError(
            "Legal lease request has already been processed",
          );
        }

        await tx.lease.update({
          where: { id: legalRequest.leaseId },
          data: {
            status: newLeaseStatus,
            rejectionReason: status === "REJECTED" ? trimmedReason : null,
          },
        });

        return tx.legalLeaseRequest.findUniqueOrThrow({ where: { id } });
      });

      clearWorkspaceCache(legalRequest.workspaceId);

      fastify.io
        .to(`workspace:${legalRequest.workspaceId}`)
        .emit("LEASE_UPDATED", {
          leaseId: legalRequest.leaseId,
          message: "Lease status changed",
        });

      await logAction({
        userId: request.userId!,
        action:
          status === "VERIFIED"
            ? "VERIFY_LEGAL_LEASE_REQUEST"
            : "REJECT_LEGAL_LEASE_REQUEST",
        entityType: "LEGAL_LEASE_REQUEST",
        entityId: id,
        details:
          status === "VERIFIED"
            ? `Verified legal drafting fee of ₦${legalRequest.feeAmount.toLocaleString()} for tenant "${legalRequest.tenantName}".`
            : `Rejected legal drafting request for tenant "${legalRequest.tenantName}". Reason: ${trimmedReason}`,
        workspaceId: legalRequest.workspaceId,
        req: request,
      });

      // Notify the exact manager who submitted the request (falling back to workspace manager for legacy rows)
      let recipient = legalRequest.requestedBy;
      if (!recipient?.email) {
        const managerMember = await prisma.workspaceMember.findFirst({
          where: {
            workspaceId: legalRequest.workspaceId,
            role: "PROPERTY_MANAGER",
          },
          include: { user: { select: { id: true, name: true, email: true } } },
        });
        recipient = managerMember?.user ?? null;
      }

      if (recipient?.email) {
        try {
          const { sendEmail } = await import("../lib/mailer");
          if (status === "VERIFIED") {
            await sendEmail(
              recipient.email,
              "Legal Lease Payment Verified - Drafting in Progress",
              `Hello ${recipient.name || "Manager"},\n\n` +
              `Your payment for the legal lease agreement of tenant "${legalRequest.tenantName}" has been verified.\n\n` +
              `Our legal team is now drafting the official tenancy agreement and will upload it directly to PropertyStack within 48 hours.\n` +
              `Once uploaded, the agreement will automatically be sent to the tenant for review and digital signature.\n\n` +
              `Best regards,\nPropertyStack Support Team`,
            );
          } else {
            await sendEmail(
              recipient.email,
              "Legal Lease Payment Verification Rejected",
              `Hello ${recipient.name || "Manager"},\n\n` +
              `Your request for a legal lease agreement of tenant "${legalRequest.tenantName}" was rejected.\n` +
              (trimmedReason ? `Reason provided: "${trimmedReason}"\n\n` : "") +
              `Please check that your uploaded proof of payment image matches the transaction or contact support for help.\n\n` +
              `Best regards,\nPropertyStack Support Team`,
            );
          }
        } catch (emailErr) {
          request.log.error(
            { err: emailErr },
            "[VerifyLegalLeaseEmailError]",
          );
        }
      }

      return {
        success: true,
        legalLeaseRequest: updatedRequest,
      };
    },
  );

  // POST /legal-lease-requests/:id/upload-document - Legal team uploads the drafted agreement in-app
  server.post<{
    Params: { id: string };
    Body: Static<typeof UploadLegalDraftBody>;
  }>(
    "/legal-lease-requests/:id/upload-document",
    {
      preHandler: costGuard("admin.review"),
      schema: { body: UploadLegalDraftBody },
    },
    async (request) => {
      const { id } = request.params;
      const trimmedDocUrl = request.body.legalDocUrl.trim();

      if (
        !trimmedDocUrl ||
        !/^(https?:\/\/|data:(application\/pdf|image\/))/i.test(trimmedDocUrl)
      ) {
        throw new ValidationError(
          "Legal document must be a valid PDF or image upload URL",
        );
      }

      const legalRequest = await prisma.legalLeaseRequest.findUnique({
        where: { id },
        include: {
          workspace: { select: { id: true, name: true } },
          requestedBy: { select: { id: true, name: true, email: true } },
          lease: {
            include: {
              tenant: true,
              property: { select: { id: true, name: true } },
              unit: { select: { id: true, unitNumber: true } },
            },
          },
        },
      });

      if (!legalRequest) {
        throw new NotFoundError("Legal lease request not found");
      }

      const { updatedRequest, updatedLease } = await prisma.$transaction(
        async (tx) => {
          const reqGuard = await tx.legalLeaseRequest.updateMany({
            where: { id, status: "VERIFIED" },
            data: { status: "DELIVERED" },
          });
          if (reqGuard.count === 0) {
            throw new ValidationError(
              "Legal lease request must be verified before uploading a drafted document",
            );
          }

          const leaseGuard = await tx.lease.updateMany({
            where: {
              id: legalRequest.leaseId,
              status: "PENDING_LEGAL_UPLOAD",
            },
            data: {
              legalDocUrl: trimmedDocUrl,
            },
          });
          if (leaseGuard.count === 0) {
            throw new ValidationError(
              "Lease is not awaiting a legal document upload",
            );
          }

          const [nextRequest, nextLease] = await Promise.all([
            tx.legalLeaseRequest.findUniqueOrThrow({ where: { id } }),
            tx.lease.findUniqueOrThrow({ where: { id: legalRequest.leaseId } }),
          ]);

          return { updatedRequest: nextRequest, updatedLease: nextLease };
        },
      );

      clearWorkspaceCache(legalRequest.workspaceId);

      fastify.io
        .to(`workspace:${legalRequest.workspaceId}`)
        .emit("LEASE_UPDATED", {
          leaseId: legalRequest.leaseId,
          message: "Legal lease agreement uploaded and ready for manager review",
        });

      await logAction({
        userId: request.userId!,
        action: "UPLOAD_LEGAL_LEASE_DOCUMENT",
        entityType: "LEGAL_LEASE_REQUEST",
        entityId: id,
        details: `Uploaded drafted legal lease agreement for manager review (Tenant: "${legalRequest.tenantName}", Lease ID: ${legalRequest.leaseId}).`,
        workspaceId: legalRequest.workspaceId,
        req: request,
      });

      let recipient = legalRequest.requestedBy;
      if (!recipient?.email) {
        const managerMember = await prisma.workspaceMember.findFirst({
          where: {
            workspaceId: legalRequest.workspaceId,
            role: "PROPERTY_MANAGER",
          },
          include: { user: { select: { id: true, name: true, email: true } } },
        });
        recipient = managerMember?.user ?? null;
      }

      // Notify property manager in-app and via email with the drafted agreement attached
      if (recipient?.id) {
        try {
          const notif = await prisma.notification.create({
            data: {
              userId: recipient.id,
              type: "LEGAL_DRAFT_READY",
              title: "Drafted Lease Agreement Ready for Review",
              message: `The legal team has uploaded the drafted lease agreement for ${legalRequest.tenantName} (${legalRequest.lease.property.name}). Please review and download it before sending to the tenant.`,
            },
          });
          (fastify as any).io
            ?.to(`user:${recipient.id}`)
            ?.emit("NOTIFICATION_CREATED", notif);
        } catch (notifErr) {
          request.log.warn({ err: notifErr }, "[UploadLegalDraftNotificationError]");
        }
      }

      if (recipient?.email) {
        try {
          const attachments: {
            filename: string;
            content: Buffer;
            contentType?: string;
          }[] = [];

          if (/^data:([^;]+);base64,(.+)$/i.test(trimmedDocUrl)) {
            const match = trimmedDocUrl.match(/^data:([^;]+);base64,(.+)$/i);
            if (match) {
              const mime = match[1];
              const ext = mime.includes("pdf")
                ? "pdf"
                : mime.includes("png")
                  ? "png"
                  : "jpg";
              attachments.push({
                filename: `Lease-Agreement-${legalRequest.tenantName.replace(/[^a-zA-Z0-9_-]/g, "_")}.${ext}`,
                content: Buffer.from(match[2], "base64"),
                contentType: mime,
              });
            }
          } else if (/^https?:\/\//i.test(trimmedDocUrl)) {
            // Security: Prevent SSRF by fetching attachments ONLY from our configured Supabase Storage origin
            const fetchedAsset = await fetchAllowedSupabaseAsset(trimmedDocUrl);
            if (fetchedAsset) {
              const contentType = fetchedAsset.contentType || "application/pdf";
              const urlExt = trimmedDocUrl.split("?")[0].split(".").pop()?.toLowerCase();
              const ext =
                urlExt && ["pdf", "png", "jpg", "jpeg"].includes(urlExt)
                  ? urlExt
                  : contentType.includes("png")
                    ? "png"
                    : contentType.includes("jpeg") || contentType.includes("jpg")
                      ? "jpg"
                      : "pdf";
              attachments.push({
                filename: `Lease-Agreement-${legalRequest.tenantName.replace(/[^a-zA-Z0-9_-]/g, "_")}.${ext}`,
                content: Buffer.from(fetchedAsset.bytes),
                contentType,
              });
            }
          }

          const managerDisplay = escapeHtml(recipient.name?.trim() || "Manager");
          const tenantDisplay = escapeHtml(legalRequest.tenantName);
          const propertyDisplay = escapeHtml(legalRequest.lease.property.name);
          const html = renderEmailLayout({
            title: "Drafted Lease Agreement Ready for Review",
            badge: "LEASE AGREEMENT",
            recipientEmail: recipient.email,
            preheader: `Review the drafted lease agreement for ${legalRequest.tenantName} before sending it to the tenant.`,
            bodyHtml: `
              <p>Hello ${managerDisplay},</p>
              <p>Our legal team has uploaded the drafted lease agreement for <strong>${tenantDisplay}</strong> (${propertyDisplay}).</p>
              <p>The agreement document is <strong>attached to this email</strong> and is also available in the PropertyStack app for you to review and download before clicking <strong>&ldquo;Send to Tenant&rdquo;</strong>.</p>
              ${/^https?:\/\//i.test(trimmedDocUrl)
                ? `<div style="margin:20px 0;"><a href="${escapeHtml(trimmedDocUrl)}" style="display:inline-block;padding:12px 24px;background-color:#2563EB;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:700;font-size:14px;">Download Drafted Agreement</a></div>`
                : ""
              }
              <p>Please log in to PropertyStack to review the document and send it to the tenant when ready.</p>
            `,
          });

          await sendEmail(
            recipient.email,
            "Drafted Lease Agreement Ready for Review - Action Required",
            `Hello ${recipient.name || "Manager"},\n\n` +
            `Our legal team has uploaded the drafted lease agreement for tenant "${legalRequest.tenantName}" (${legalRequest.lease.property.name}).\n\n` +
            `The document is attached to this email and is also available in PropertyStack to review and download before you click "Send to Tenant".\n\n` +
            `Best regards,\nPropertyStack Legal & Support Team`,
            html,
            attachments,
          );
        } catch (emailErr) {
          request.log.error(
            { err: emailErr },
            "[UploadLegalDraftManagerEmailError]",
          );
        }
      }

      return {
        success: true,
        legalLeaseRequest: updatedRequest,
        lease: updatedLease,
      };
    },
  );

  // =====================================================================
  // GET /audit-logs — Retrieve platform-wide manager audit logs
  // =====================================================================
  server.get<{ Querystring: Static<typeof AuditLogsQuery> }>(
    "/audit-logs",
    {
      schema: { querystring: AuditLogsQuery },
    },
    async (request, reply) => {
      const {
        workspaceId,
        actorId,
        action,
        search,
        limit = 50,
        page = 1,
      } = request.query || {};

      const skip = (page - 1) * limit;

      const where = {
        ...(workspaceId ? { workspaceId } : {}),
        ...(actorId ? { actorId } : {}),
        ...(action ? { action } : {}),
        ...(search
          ? {
            OR: [
              {
                actorName: { contains: search, mode: "insensitive" as const },
              },
              {
                actorEmail: {
                  contains: search,
                  mode: "insensitive" as const,
                },
              },
              { details: { contains: search, mode: "insensitive" as const } },
            ],
          }
          : {}),
      };

      const [logs, totalCount] = await Promise.all([
        prisma.auditLog.findMany({
          where,
          orderBy: { createdAt: "desc" },
          take: limit,
          skip,
        }),
        prisma.auditLog.count({ where }),
      ]);

      return reply.send({
        logs,
        pagination: {
          totalCount,
          totalPages: Math.ceil(totalCount / limit),
          page,
          limit,
        },
      });
    },
  );

  // --- Mobile App Release Broadcast Center ---
  fastify.get(
    "/mobile-releases/info",
    {
      preHandler: [authenticate, requireSuperAdmin],
    },
    async (request, reply) => {
      const activeUsersCount = await prisma.user.count({
        where: { isActive: true },
      });

      return reply.send({
        success: true,
        activeUsersCount,
        defaultHighlights: DEFAULT_HIGHLIGHTS,
        currentVersion: "0.3.11",
        currentBuildNumber: 29,
        downloadUrl:
          "https://propertystack.vercel.app/downloads/propertystack-tenant.apk",
        versionJsonUrl:
          "https://propertystack.vercel.app/downloads/version.json",
      });
    },
  );

  fastify.post(
    "/mobile-releases/broadcast",
    {
      preHandler: [authenticate, requireSuperAdmin, costGuard("admin.bulk")],
    },
    async (request, reply) => {
      const body = (request.body as Record<string, unknown>) || {};
      const dryRun = body.dryRun === true;
      const version = (body.version as string) || "0.3.11";
      const buildNumber = Number(body.buildNumber) || 29;
      const title = body.title as string | undefined;
      const customMessage = body.customMessage as string | undefined;
      const targetEmail = body.targetEmail as string | undefined;
      const apkUrl = body.apkUrl as string | undefined;
      const highlights = Array.isArray(body.highlights)
        ? (body.highlights as string[])
        : undefined;

      fastify.log.info(
        `[SUPER_ADMIN/BROADCAST] Super Admin triggered mobile release broadcast (v${version}+${buildNumber}, target=${targetEmail || "all"}, dryRun=${dryRun})`,
      );

      try {
        const results = await broadcastMobileUpdate({
          dryRun,
          version,
          buildNumber,
          title,
          highlights,
          customMessage,
          targetEmail,
          apkUrl,
          logger: {
            info: (msg) => fastify.log.info(msg),
            warn: (msg) => fastify.log.warn(msg),
            error: (msg, ...args) => {
              if (args.length > 0) fastify.log.error({ err: args[0] }, msg);
              else fastify.log.error(msg);
            },
          },
        });

        if (request.userId) {
          await logAction({
            userId: request.userId,
            action: "BROADCAST_MOBILE_RELEASE",
            entityType: "MOBILE_RELEASE",
            details: `Dispatched Mobile Release v${version}+${buildNumber} announcement to ${results.sent} active users (dryRun=${dryRun}, target=${targetEmail || "all"})`,
            req: request,
          });
        }

        return reply.send({
          success: true,
          message: `Broadcast completed for v${version}+${buildNumber}`,
          results,
        });
      } catch (err) {
        fastify.log.error(
          { err },
          "[SUPER_ADMIN/BROADCAST] Failed to broadcast update",
        );
        return reply.status(500).send({
          success: false,
          error: "Failed to broadcast mobile release",
        });
      }
    },
  );

  // POST /notify-incomplete-profiles - Notify existing managers/landlords missing address or occupation
  server.post(
    "/notify-incomplete-profiles",
    {
      preHandler: costGuard("admin.bulk"),
    },
    async (request, reply) => {
    const incompleteUsers = await prisma.user.findMany({
      where: {
        isActive: true,
        role: { in: [Role.PROPERTY_MANAGER, Role.LANDLORD] },
        OR: [
          { address: null },
          { address: "" },
          { occupation: null },
          { occupation: "" },
        ],
      },
      select: { id: true, email: true, name: true, role: true },
    });

    const frontendUrl =
      process.env.PUBLIC_FRONTEND_URL ||
      (process.env.FRONTEND_URL && !process.env.FRONTEND_URL.includes("localhost")
        ? process.env.FRONTEND_URL
        : "https://propertystack.vercel.app");

    let notifiedCount = 0;

    for (const u of incompleteUsers) {
      try {
        const notif = await prisma.notification.create({
          data: {
            userId: u.id,
            type: "PROFILE_UPDATE_REQUIRED",
            title: "Action Required: Update Your Legal Profile",
            message:
              "Please add your current house address and occupation so lease agreements can be auto-populated.",
          },
        });
        (fastify as any).io
          ?.to(`user:${u.id}`)
          ?.emit("NOTIFICATION_CREATED", notif);
      } catch (err) {
        fastify.log.warn({ err, userId: u.id }, "Failed to create notification");
      }

      if (u.email) {
        try {
          const displayName = escapeHtml(u.name?.trim() || "there");
          const actionUrl = `${frontendUrl}/link?action=dashboard`;
          const html = renderEmailLayout({
            title: "Complete Your PropertyStack Legal Profile",
            badge: "PROFILE UPDATE",
            recipientEmail: u.email,
            preheader:
              "Please add your current house address and occupation so lease agreements auto-populate.",
            bodyHtml: `
              <p>Hello ${displayName},</p>
              <p>To ensure all tenancy agreements and legal documents are accurate and auto-populated without re-typing, we now require your <strong>current house address</strong> and <strong>occupation</strong> on your PropertyStack profile.</p>
              <p>Please sign in to complete this one-time update:</p>
              <div style="margin:24px 0;">
                <a href="${escapeHtml(actionUrl)}" style="display:inline-block;padding:12px 24px;background-color:#2563EB;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:700;font-size:14px;">Update My Profile</a>
              </div>
            `,
          });
          await sendEmail(
            u.email,
            "Action Required: Update Your PropertyStack Legal Profile",
            `Hello ${u.name?.trim() || "there"}, please sign in to PropertyStack (${actionUrl}) to add your current house address and occupation for lease agreements.`,
            html,
          );
          notifiedCount++;
        } catch (err) {
          fastify.log.warn({ err, email: u.email }, "Failed to send profile reminder email");
        }
      }
    }

    if (request.userId) {
      await logAction({
        userId: request.userId,
        action: "NOTIFY_INCOMPLETE_PROFILES",
        entityType: "USER",
        details: `Sent profile update reminder (address & occupation) to ${notifiedCount} of ${incompleteUsers.length} incomplete manager/landlord profiles.`,
        req: request,
      });
    }

    return reply.send({
      success: true,
      totalFound: incompleteUsers.length,
      notifiedCount,
      message: `Notified ${notifiedCount} user(s) with incomplete profiles.`,
    });
  });
}
