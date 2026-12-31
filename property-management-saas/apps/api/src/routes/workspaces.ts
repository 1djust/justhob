import { FastifyInstance } from "fastify";
import { prisma } from "../lib/database";
import { authenticate } from "../lib/middleware";
import { Type, Static } from "@sinclair/typebox";
import { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { statsCache, clearWorkspaceCache, meCache, CACHE_TTL } from "../lib/cache";
import {
  ensureUpgradeRequestBillingColumns,
  getDismissedUpgradeRequestMap,
  markUpgradeRequestDismissed,
  resolveSubscriptionAmountNgn,
  type BillingCycle,
} from "../lib/upgrade-schema";
import {
  resolveEffectiveWorkspacePlan,
  type RealtimeEmitter,
} from "../services/subscription-lifecycle";
import { reconcileWorkspaceExpiredLeases } from "../services/lease-expiry-lifecycle";
import { ensureLeaseExpirySchema } from "../lib/lease-expiry-schema";
import { addUtcDays, startOfUtcDay } from "../lib/lease-dates";
import { WelcomeService } from "../services/welcome-service";
import { costGuard } from "../lib/cost-guard";

const CreateWorkspaceBody = Type.Object({ name: Type.String() });
const UpdateWorkspaceParams = Type.Object({ id: Type.String() });
const UpdateWorkspaceBody = Type.Object({
  name: Type.Optional(Type.String()),
  bankCode: Type.Optional(Type.String()),
  accountNumber: Type.Optional(Type.String()),
  accountName: Type.Optional(Type.String()),
  allowPartialPayments: Type.Optional(Type.Boolean()),
  requireLandlordRenewalApproval: Type.Optional(Type.Boolean()),
});
const WorkspaceIdParams = Type.Object({ workspaceId: Type.String() });
const DismissUpgradeRequestParams = Type.Object({
  workspaceId: Type.String(),
  requestId: Type.String(),
});
const UpgradeRequestBody = Type.Object({
  requestedPlan: Type.Union([Type.Literal("PRO"), Type.Literal("ENTERPRISE")]),
  billingCycle: Type.Optional(
    Type.Union([Type.Literal("MONTHLY"), Type.Literal("YEARLY")]),
  ),
  proofUrl: Type.String(),
});

export default async function workspaceRoutes(fastify: FastifyInstance) {
  const server = fastify.withTypeProvider<TypeBoxTypeProvider>();
  server.addHook("preHandler", authenticate);

  // Get all workspaces for the current user
  server.get("/", async (request, reply) => {
    const userId = request.userId!;
    const rawWorkspaces = await prisma.workspaceMember.findMany({
      where: { userId },
      include: { workspace: true },
    });
    const socketServer = (
      fastify as FastifyInstance & { io?: RealtimeEmitter }
    ).io;
    const workspaces = await Promise.all(
      rawWorkspaces.map(async (wm) => {
        const effectivePlan = await resolveEffectiveWorkspacePlan(
          wm.workspace,
          { io: socketServer },
        );
        if (effectivePlan !== wm.workspace.plan) {
          return {
            ...wm,
            workspace: {
              ...wm.workspace,
              plan: effectivePlan,
              subscriptionExpiresAt:
                effectivePlan === "FREE"
                  ? null
                  : wm.workspace.subscriptionExpiresAt,
            },
          };
        }
        return wm;
      }),
    );
    return reply.send({ workspaces });
  });

  // Create a new workspace (Current user becomes PROPERTY_MANAGER)
  server.post<{ Body: Static<typeof CreateWorkspaceBody> }>(
    "/",
    {
      preHandler: costGuard("workspace.create"),
      schema: { body: CreateWorkspaceBody },
    },
    async (request, reply) => {
      const userId = request.userId!;
      const { name } = request.body;

      // Security: Block tenants and landlords from self-escalating into workspace owners
      if (
        request.globalUserRole === "TENANT" ||
        request.globalUserRole === "LANDLORD"
      ) {
        return reply.status(403).send({
          error: "Only property managers can create workspaces",
        });
      }

      const trimmedName = name.trim();
      if (!trimmedName || trimmedName.length > 120) {
        return reply
          .status(400)
          .send({ error: "Workspace name must be between 1 and 120 characters" });
      }

      const ownedWorkspaceCount = await prisma.workspaceMember.count({
        where: { userId, role: "PROPERTY_MANAGER" },
      });
      if (ownedWorkspaceCount >= 5) {
        return reply.status(403).send({
          error: "Maximum workspace limit (5) reached for this account.",
        });
      }

      // Ensure the default "Monthly" rent mapping doesn't conflict during workspace creation
      const workspace = await prisma.workspace.create({
        data: {
          name: trimmedName,
          members: {
            create: {
              userId,
              role: "PROPERTY_MANAGER",
            },
          },
        },
      });

      // Dispatch friendly welcome notification & onboarding email
      WelcomeService.sendWelcomeOnboarding({
        userId,
        workspaceName: workspace.name,
        io: (fastify as any).io,
      }).catch((welcomeErr) => {
        console.error("[CreateWorkspace] Failed to dispatch welcome message:", welcomeErr);
      });

      return reply.status(201).send({ workspace });
    },
  );

  // Update a workspace (e.g. Bank Payout Details)
  server.patch<{
    Params: Static<typeof UpdateWorkspaceParams>;
    Body: Static<typeof UpdateWorkspaceBody>;
  }>(
    "/:id",
    {
      schema: { params: UpdateWorkspaceParams, body: UpdateWorkspaceBody },
    },
    async (request, reply) => {
      const userId = request.userId!;
      const { id } = request.params;
      const {
        name,
        bankCode,
        accountNumber,
        accountName,
        allowPartialPayments,
        requireLandlordRenewalApproval,
      } = request.body;

      const membership = await prisma.workspaceMember.findFirst({
        where: { workspaceId: id, userId, role: "PROPERTY_MANAGER" },
      });

      if (!membership)
        return reply
          .status(403)
          .send({ error: "Only owners can update workspace settings" });

      if (
        bankCode !== undefined ||
        accountNumber !== undefined ||
        accountName !== undefined
      ) {
        return reply.status(403).send({
          error:
            "Rent collection bank accounts are managed per-Landlord only. Workspace bank accounts are not allowed.",
        });
      }

      let trimmedWorkspaceName: string | undefined;
      if (name !== undefined) {
        trimmedWorkspaceName = name.trim();
        if (!trimmedWorkspaceName || trimmedWorkspaceName.length > 120) {
          return reply.status(400).send({
            error: "Workspace name must be between 1 and 120 characters.",
          });
        }
      }

      await ensureLeaseExpirySchema();

      const workspace = await prisma.workspace.update({
        where: { id },
        data: {
          ...(trimmedWorkspaceName !== undefined ? { name: trimmedWorkspaceName } : {}),
          ...(allowPartialPayments !== undefined ? { allowPartialPayments } : {}),
          ...(requireLandlordRenewalApproval !== undefined
            ? { requireLandlordRenewalApproval }
            : {}),
        },
      });

      // If the master partial payments toggle was changed, reset all individual tenant overrides
      // so they fall back to inheriting this new global workspace setting
      if (allowPartialPayments !== undefined) {
        await prisma.tenant.updateMany({
          where: { workspaceId: id },
          data: { allowPartialPayments: null },
        });
      }

      clearWorkspaceCache(id);
      meCache.clear();
      const socketServer = (
        fastify as FastifyInstance & { io?: RealtimeEmitter }
      ).io;
      socketServer?.to(`workspace:${id}`).emit("WORKSPACE_UPDATED", {
        workspaceId: id,
        name: workspace.name,
      });
      socketServer?.to("super-admin").emit("WORKSPACE_UPDATED", {
        workspaceId: id,
        name: workspace.name,
      });

      return reply.send({ workspace });
    },
  );

  // Join a workspace (requires being pre-added by a manager)
  // Security: Open join was removed — users must be invited by a workspace admin
  server.post<{ Params: Static<typeof WorkspaceIdParams> }>(
    "/:workspaceId/join",
    {
      schema: { params: WorkspaceIdParams },
    },
    async (request, reply) => {
      const userId = request.userId!;
      const { workspaceId } = request.params;

      const workspace = await prisma.workspace.findUnique({
        where: { id: workspaceId },
      });
      if (!workspace)
        return reply.status(404).send({ error: "Workspace not found" });

      // Security: Check if the user was pre-added as a member by a workspace admin
      // (e.g., when a manager creates a tenant, a WorkspaceMember record is created)
      const existingMember = await prisma.workspaceMember.findUnique({
        where: { userId_workspaceId: { userId, workspaceId } },
      });

      if (!existingMember) {
        return reply.status(403).send({
          error:
            "You have not been invited to this workspace. Please ask the workspace administrator to add you.",
        });
      }

      // User was already pre-added — just confirm
      return reply.status(200).send({ member: existingMember });
    },
  );

  // Get workspace stats
  server.get<{ Params: Static<typeof WorkspaceIdParams> }>(
    "/:workspaceId/stats",
    {
      schema: { params: WorkspaceIdParams },
    },
    async (request, reply) => {
      const userId = request.userId!;
      const { workspaceId } = request.params;

      const cacheKey = `${userId}:${workspaceId}`;
      const nowTime = Date.now();
      const cached = statsCache.get(cacheKey);
      if (cached && cached.expiresAt > nowTime) {
        return reply.send(cached.response);
      }

      const member = await prisma.workspaceMember.findUnique({
        where: { userId_workspaceId: { userId, workspaceId } },
      });
      if (!member || member.role === "TENANT") {
        return reply.status(403).send({ error: "Forbidden" });
      }

      let propertyWhere: import("@prisma/client").Prisma.PropertyWhereInput = {
        workspaceId,
        deletedAt: null,
      };
      if (member.role === "LANDLORD") {
        propertyWhere.ownerId = userId;
      }

      let tenantWhere: import("@prisma/client").Prisma.TenantWhereInput = {
        workspaceId,
        deletedAt: null,
      };
      if (member.role === "LANDLORD") {
        // Find tenants that have leases in this landlord's properties
        tenantWhere.leases = { some: { property: { ownerId: userId } } };
      }

      let maintenanceWhere: import("@prisma/client").Prisma.MaintenanceRequestWhereInput =
        { workspaceId, status: "PENDING" };
      if (member.role === "LANDLORD") {
        maintenanceWhere.property = { ownerId: userId };
      }

      let paymentWhere: import("@prisma/client").Prisma.PaymentWhereInput = {
        status: { in: ["PAID", "PARTIALLY_PAID"] },
        lease: { property: { workspaceId } },
      };
      if (member.role === "LANDLORD") {
        paymentWhere.lease = { property: { workspaceId, ownerId: userId } };
      }

      let underReviewWhere: import("@prisma/client").Prisma.PaymentWhereInput =
        { workspaceId, status: "UNDER_REVIEW" };
      if (member.role === "LANDLORD") {
        underReviewWhere.lease = { property: { ownerId: userId } };
      }

      let overdueWhere: import("@prisma/client").Prisma.PaymentWhereInput = {
        workspaceId,
        status: { in: ["OVERDUE", "PARTIALLY_PAID"] },
      };
      if (member.role === "LANDLORD") {
        overdueWhere.lease = { property: { ownerId: userId } };
      }

      const socketServer = (
        fastify as FastifyInstance & { io?: RealtimeEmitter }
      ).io;
      await reconcileWorkspaceExpiredLeases(workspaceId, socketServer);

      const now = new Date();
      const todayUtc = startOfUtcDay(now);
      const ninetyOneDaysFromNow = addUtcDays(todayUtc, 91);

      const expiringSoonWhere: import("@prisma/client").Prisma.LeaseWhereInput =
      {
        status: { in: ["ACTIVE", "PENDING_RENEWAL"] },
        endDate: { gte: todayUtc, lt: ninetyOneDaysFromNow },
        tenant: { workspaceId, deletedAt: null },
        property: { deletedAt: null },
      };
      const expiredHoldoverWhere: import("@prisma/client").Prisma.LeaseWhereInput =
      {
        status: "EXPIRED",
        renewedToLeaseId: null,
        tenant: { workspaceId, deletedAt: null },
        property: { deletedAt: null },
        OR: [{ unitId: null }, { unit: { status: { not: "VACANT" } } }],
      };
      const pendingLandlordRenewalsWhere: import("@prisma/client").Prisma.LeaseRenewalOfferWhereInput =
      {
        status: "PENDING_LANDLORD_APPROVAL",
        lease: {
          tenant: { workspaceId, deletedAt: null },
          property: {
            deletedAt: null,
            ...(member.role === "LANDLORD" ? { ownerId: userId } : {}),
          },
        },
      };
      if (member.role === "LANDLORD") {
        expiringSoonWhere.property = { ownerId: userId, deletedAt: null };
        expiredHoldoverWhere.property = { ownerId: userId, deletedAt: null };
      }

      const [
        totalProperties,
        totalTenants,
        pendingMaintenance,
        paidPayments,
        underReviewPayments,
        overduePaymentsCount,
        expiringSoonCount,
        expiredLeasesCount,
        pendingLandlordRenewalsCount,
      ] = await Promise.all([
        prisma.property.count({ where: propertyWhere }),
        prisma.tenant.count({ where: tenantWhere }),
        prisma.maintenanceRequest.count({ where: maintenanceWhere }),
        prisma.payment.findMany({
          where: paymentWhere,
          select: {
            amount: true,
            amountPaid: true,
            status: true,
            paidDate: true,
            updatedAt: true,
          },
        }),
        prisma.payment.count({ where: underReviewWhere }),
        prisma.payment.count({ where: overdueWhere }),
        prisma.lease.count({ where: expiringSoonWhere }),
        prisma.lease.count({ where: expiredHoldoverWhere }),
        prisma.leaseRenewalOffer.count({ where: pendingLandlordRenewalsWhere }),
      ]);

      const expiringLeasesCount = expiringSoonCount + expiredLeasesCount;

      const rentCollected = paidPayments.reduce((sum: number, p) => {
        if (p.status === "PAID") {
          return sum + (p.amountPaid && p.amountPaid > 0 ? p.amountPaid : p.amount);
        }
        return sum + (p.amountPaid || 0);
      }, 0);

      // Revenue chart data: last 6 calendar months in strict chronological order (oldest -> newest)
      const monthBuckets: Array<{ key: string; name: string; revenue: number }> = [];
      const bucketMap = new Map<string, { key: string; name: string; revenue: number }>();
      for (let i = 5; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        const name = d.toLocaleString("en-US", { month: "short" });
        const bucket = { key, name, revenue: 0 };
        monthBuckets.push(bucket);
        bucketMap.set(key, bucket);
      }

      paidPayments.forEach((p) => {
        const refDate = p.paidDate ? new Date(p.paidDate) : p.status === "PARTIALLY_PAID" ? new Date(p.updatedAt) : null;
        if (refDate) {
          const key = `${refDate.getFullYear()}-${String(refDate.getMonth() + 1).padStart(2, "0")}`;
          const bucket = bucketMap.get(key);
          if (bucket) {
            const collected =
              p.status === "PAID"
                ? p.amountPaid && p.amountPaid > 0
                  ? p.amountPaid
                  : p.amount
                : p.amountPaid || 0;
            bucket.revenue += collected;
          }
        }
      });

      const chartData = monthBuckets.map(({ name, revenue }) => ({
        name,
        revenue,
      }));

      const responseBody = {
        stats: {
          totalProperties,
          totalTenants,
          rentCollected,
          pendingMaintenance,
          underReviewPayments,
          overduePaymentsCount,
          expiringLeasesCount,
          expiredLeasesCount,
          expiringSoonCount,
          pendingLandlordRenewalsCount,
        },
        chartData,
      };

      // Save stats to cache for 5 seconds
      statsCache.set(cacheKey, {
        response: responseBody,
        expiresAt: Date.now() + CACHE_TTL,
      });

      return reply.send(responseBody);
    },
  );

  // Submit manual workspace plan upgrade request
  server.post<{
    Params: Static<typeof WorkspaceIdParams>;
    Body: Static<typeof UpgradeRequestBody>;
  }>(
    "/:workspaceId/upgrade-requests",
    {
      schema: {
        params: WorkspaceIdParams,
        body: UpgradeRequestBody,
      },
    },
    async (request, reply) => {
      const userId = request.userId!;
      const { workspaceId } = request.params;
      const { requestedPlan, billingCycle, proofUrl } = request.body;
      const cycle: BillingCycle = billingCycle === "MONTHLY" ? "MONTHLY" : "YEARLY";
      const expectedAmount = resolveSubscriptionAmountNgn(requestedPlan, cycle);

      await ensureUpgradeRequestBillingColumns();

      // Security: Check workspace membership + role = PROPERTY_MANAGER
      const membership = await prisma.workspaceMember.findFirst({
        where: {
          workspaceId,
          userId,
          role: "PROPERTY_MANAGER",
        },
      });

      if (!membership) {
        return reply.status(403).send({
          error: "Only workspace managers can request subscription upgrades.",
        });
      }

      if (!/^(https?:\/\/|data:(application\/pdf|image\/))/i.test(proofUrl.trim())) {
        return reply.status(400).send({
          error: "Proof of payment must be a valid HTTP(S) or image/PDF URL",
        });
      }

      // Check if there is already a PENDING upgrade request
      const existingPending = await prisma.upgradeRequest.findFirst({
        where: {
          workspaceId,
          status: "PENDING",
        },
      });

      if (existingPending) {
        return reply.status(400).send({
          error:
            "You already have a pending upgrade request. Please wait for the admin to verify it.",
        });
      }

      const upgradeRequest = await prisma.upgradeRequest.create({
        data: {
          workspaceId,
          userId,
          requestedPlan,
          billingCycle: cycle,
          amount: expectedAmount,
          proofUrl,
          status: "PENDING",
        },
      });

      const socketServer = (
        fastify as FastifyInstance & { io?: RealtimeEmitter }
      ).io;
      socketServer
        ?.to(`workspace:${workspaceId}`)
        .emit("UPGRADE_REQUEST_UPDATED", {
          workspaceId,
          requestId: upgradeRequest.id,
        });
      socketServer?.to("super-admin").emit("UPGRADE_REQUEST_UPDATED", {
        workspaceId,
        requestId: upgradeRequest.id,
      });

      return reply.status(201).send({ upgradeRequest });
    },
  );

  // Fetch upgrade request logs/status for a workspace
  server.get<{
    Params: Static<typeof WorkspaceIdParams>;
  }>(
    "/:workspaceId/upgrade-requests",
    {
      schema: {
        params: WorkspaceIdParams,
      },
    },
    async (request, reply) => {
      const userId = request.userId!;
      const { workspaceId } = request.params;

      // Security: Only property managers can view workspace billing upgrade requests
      const membership = await prisma.workspaceMember.findFirst({
        where: {
          workspaceId,
          userId,
          role: "PROPERTY_MANAGER",
        },
      });

      if (!membership) {
        return reply.status(403).send({
          error: "Unauthorized access to workspace information.",
        });
      }

      await ensureUpgradeRequestBillingColumns();

      const [rawRequests, dismissedMap] = await Promise.all([
        prisma.upgradeRequest.findMany({
          where: { workspaceId },
          orderBy: { createdAt: "desc" },
        }),
        getDismissedUpgradeRequestMap(workspaceId),
      ]);

      const upgradeRequests = rawRequests.map((req) => ({
        ...req,
        dismissedAt: dismissedMap.get(req.id) ?? null,
      }));

      return reply.send({ upgradeRequests });
    },
  );

  // Dismiss a declined upgrade request banner across Web & Mobile
  server.patch<{
    Params: Static<typeof DismissUpgradeRequestParams>;
  }>(
    "/:workspaceId/upgrade-requests/:requestId/dismiss",
    {
      schema: {
        params: DismissUpgradeRequestParams,
      },
    },
    async (request, reply) => {
      const userId = request.userId!;
      const { workspaceId, requestId } = request.params;

      const membership = await prisma.workspaceMember.findFirst({
        where: {
          workspaceId,
          userId,
          role: "PROPERTY_MANAGER",
        },
      });

      if (!membership) {
        return reply.status(403).send({
          error: "Only workspace managers can dismiss upgrade notices.",
        });
      }

      await ensureUpgradeRequestBillingColumns();

      const target = await prisma.upgradeRequest.findFirst({
        where: { id: requestId, workspaceId },
      });

      if (!target) {
        return reply.status(404).send({
          error: "Upgrade request not found.",
        });
      }

      const dismissedAt = await markUpgradeRequestDismissed(requestId);
      const socketServer = (
        fastify as FastifyInstance & { io?: RealtimeEmitter }
      ).io;
      socketServer
        ?.to(`workspace:${workspaceId}`)
        .emit("UPGRADE_REQUEST_UPDATED", {
          workspaceId,
          requestId,
          dismissedAt,
        });

      return reply.send({
        success: true,
        upgradeRequest: { ...target, dismissedAt },
      });
    },
  );
}
