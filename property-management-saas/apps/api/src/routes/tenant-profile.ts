import { FastifyInstance } from "fastify";
import { prisma } from "../lib/database";
// import { RemitaService } from '../services/remita';
import { authenticate } from "../lib/middleware";
import { costGuard } from "../lib/cost-guard";
import { Prisma } from "@prisma/client";
import { Type, Static } from "@sinclair/typebox";
import { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import {
  reconcileWorkspaceIfPastDue,
  resolveEffectiveWorkspacePlan,
  type RealtimeEmitter,
} from "../services/subscription-lifecycle";
import { reconcileWorkspaceExpiredLeases } from "../services/lease-expiry-lifecycle";
import {
  resolveRestoredLeaseStatus,
  sortLeasesByUrgency,
} from "../lib/lease-dates";
import { clearWorkspaceCache } from "../lib/cache";
import {
  parsePositiveMoney,
  parseValidDate,
  isSafeImageOrPdfUri,
  isSafeImageUri,
} from "../lib/validation";

const DashboardQuery = Type.Object({ status: Type.Optional(Type.String()) });
const MaintenanceBody = Type.Object({
  propertyId: Type.Optional(Type.String()),
  description: Type.Optional(Type.String()),
  imageUrl: Type.Optional(Type.String()),
});
const PaymentBody = Type.Object({
  amount: Type.Optional(Type.Union([Type.String(), Type.Number()])),
  amountPaid: Type.Optional(Type.Union([Type.String(), Type.Number()])),
  promiseDate: Type.Optional(Type.String()),
  leaseId: Type.Optional(Type.String()),
  note: Type.Optional(Type.String()),
});
const SubmitProofParams = Type.Object({ id: Type.String() });
const SubmitProofBody = Type.Object({
  proofUrl: Type.Optional(Type.String()),
  note: Type.Optional(Type.String()),
  amountPaid: Type.Optional(Type.Union([Type.String(), Type.Number()])),
  promiseDate: Type.Optional(Type.String()),
});
const RequestPaymentPlanBody = Type.Object({
  proposal: Type.String(),
});
const MaintenanceIdParams = Type.Object({ id: Type.String() });
const MessageBody = Type.Object({ content: Type.Optional(Type.String()) });
const OfferParams = Type.Object({
  leaseId: Type.String(),
  offerId: Type.String(),
});
const OfferBody = Type.Object({ accept: Type.Boolean() });

const LeaseIdParams = Type.Object({ leaseId: Type.String() });
const ApproveLeaseBody = Type.Object({
  signatureUrl: Type.String(),
  passportPhotoUrl: Type.Optional(Type.String()),
  signedDocUrl: Type.Optional(Type.String()),
});
const RejectLeaseBody = Type.Object({ reason: Type.String() });

/**
 * Helper to resolve authenticated tenant profile by userId or user email with auto-healing.
 */
async function getAuthenticatedTenant(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return { user: null, tenant: null, workspaceId: null };

  const normalizedEmail = user.email?.trim() || null;

  // Strategy 1: Find direct Tenant record by ID or case-insensitive email
  let tenant = await prisma.tenant.findFirst({
    where: {
      OR: [
        { id: userId },
        ...(normalizedEmail
          ? [{ email: { equals: normalizedEmail, mode: "insensitive" as const } }]
          : []),
      ],
      deletedAt: null,
    },
  });

  // Strategy 2: Find via WorkspaceMember record
  let workspaceId = tenant?.workspaceId || null;

  if (!tenant) {
    const membership = await prisma.workspaceMember.findFirst({
      where: { userId, role: "TENANT" },
    });
    if (membership) {
      workspaceId = membership.workspaceId;
      tenant = await prisma.tenant.findFirst({
        where: {
          workspaceId,
          ...(normalizedEmail
            ? { email: { equals: normalizedEmail, mode: "insensitive" as const } }
            : {}),
          deletedAt: null,
        },
      });
    }
  }

  // Auto-heal missing WorkspaceMember or desynced tenant ID
  if (tenant && tenant.workspaceId) {
    workspaceId = tenant.workspaceId;

    // 1. Ensure WorkspaceMember row exists for this tenant
    const existingMember = await prisma.workspaceMember.findFirst({
      where: { userId: user.id, workspaceId },
    });

    if (!existingMember) {
      await prisma.workspaceMember.create({
        data: {
          userId: user.id,
          workspaceId,
          role: "TENANT",
        },
      }).catch(() => { });
    }

    // 2. Link tenant ID if created with temp ID (only mutate in-memory ID after DB update succeeds)
    if (
      tenant.id !== user.id &&
      normalizedEmail &&
      tenant.email &&
      tenant.email.trim().toLowerCase() === normalizedEmail.toLowerCase()
    ) {
      try {
        await prisma.tenant.update({
          where: { id: tenant.id },
          data: { id: user.id },
        });
        tenant.id = user.id;
      } catch {
        // Keep existing tenant.id if FK constraints prevent primary key migration
      }
    }
  }

  return { user, tenant, workspaceId };
}

export default async function tenantProfileRoutes(fastify: FastifyInstance) {
  const server = fastify.withTypeProvider<TypeBoxTypeProvider>();
  server.addHook("preHandler", authenticate);

  server.get("/dashboard", { schema: {} }, async (request, reply) => {
    const userId = request.userId!;

    const { user, tenant: directTenant, workspaceId } = await getAuthenticatedTenant(userId);
    if (!user) return reply.status(401).send({ error: "User not found" });
    if (!directTenant || !workspaceId) {
      return reply.status(200).send({ tenant: null }); // No tenant profile
    }

    await reconcileWorkspaceExpiredLeases(
      workspaceId,
      (fastify as FastifyInstance & { io?: RealtimeEmitter }).io,
    );

    const tenant = await prisma.tenant.findFirst({
      where: {
        id: directTenant.id,
        deletedAt: null,
      },
      include: {
        workspace: {
          select: {
            allowPartialPayments: true,
          },
        },
        leases: {
          include: {
            property: {
              select: {
                id: true,
                name: true,
                address: true,
                owner: { select: { id: true, name: true, email: true } },
              },
            },
            unit: {
              select: {
                id: true,
                unitNumber: true,
                type: true,
                status: true,
              },
            },
            renewalOffers: {
              where: { status: "PENDING" },
              orderBy: { sentAt: "desc" },
            },
          },
          where: {
            OR: [
              {
                status: {
                  in: [
                    "ACTIVE",
                    "PENDING_RENEWAL",
                    "PENDING_SIGNATURE",
                    "REJECTED",
                    "PENDING_LEGAL_UPLOAD",
                    "PENDING_LEGAL_VERIFICATION",
                  ],
                },
              },
              {
                status: "EXPIRED",
                renewedToLeaseId: null,
                OR: [{ unitId: null }, { unit: { status: { not: "VACANT" } } }],
              },
            ],
            NOT: {
              legalLeaseRequest: {
                status: "REJECTED",
              },
            },
          },
        },
        maintenanceRequests: {
          orderBy: { createdAt: "desc" },
          take: 5,
        },
      },
    });

    if (!tenant)
      return reply.status(404).send({ error: "Tenant profile not found" });

    // Resolve each lease's rent payment bank account strictly from the assigned landlord.
    // Workspace/manager bank accounts are disallowed; pending change requests are ignored
    // so tenants always see only the landlord's active approved account.
    // Sort leases by urgency: EXPIRED holdover first (oldest endDate), then ACTIVE/PENDING_RENEWAL by soonest endDate ASC
    const sortedLeases = sortLeasesByUrgency(tenant.leases || []);

    const leasesWithPaymentInfo = await Promise.all(
      sortedLeases.map(async (lease) => {
        let bankCode: string | null = null;
        let accountNumber: string | null = null;
        let accountName: string | null = null;

        if (lease.property?.owner?.id) {
          const member = await prisma.workspaceMember.findUnique({
            where: {
              userId_workspaceId: {
                userId: lease.property.owner.id,
                workspaceId,
              },
            },
            select: {
              bankCode: true,
              accountNumber: true,
              accountName: true,
            },
          });
          if (member?.bankCode && member?.accountNumber) {
            bankCode = member.bankCode;
            accountNumber = member.accountNumber;
            accountName = member.accountName;
          }
        }

        const paymentInfo =
          bankCode || accountNumber || accountName
            ? {
              payoutStrategy: "MANAGER_COLLECTS",
              bankCode,
              accountNumber,
              accountName,
            }
            : null;

        return {
          ...lease,
          paymentInfo,
        };
      }),
    );

    const globalAllow = tenant.workspace?.allowPartialPayments ?? true;
    const effectiveAllowPartialPayments =
      globalAllow || tenant.allowPartialPayments === true;

    return reply.send({
      tenant: {
        ...tenant,
        allowPartialPayments: effectiveAllowPartialPayments,
        leases: leasesWithPaymentInfo,
      },
    });
  });

  // List maintenance requests for the authenticated tenant
  server.get<{ Querystring: Static<typeof DashboardQuery> }>(
    "/maintenance",
    {
      schema: { querystring: DashboardQuery },
    },
    async (request, reply) => {
      const userId = request.userId!;
      const { user, tenant, workspaceId } = await getAuthenticatedTenant(userId);
      if (!user) return reply.status(401).send({ error: "User not found" });
      if (!tenant || !workspaceId)
        return reply.status(403).send({ error: "No tenant profile found" });

      const { status } = request.query;

      const requests = await prisma.maintenanceRequest.findMany({
        where: {
          tenantId: tenant.id,
          workspaceId,
          ...(status
            ? { status: status as import("@prisma/client").MaintenanceStatus }
            : {}),
        },
        include: {
          property: { select: { id: true, name: true, address: true } },
        },
        orderBy: { createdAt: "desc" },
      });

      return reply.send({ requests });
    },
  );

  // Create a maintenance request for the authenticated tenant
  server.post<{ Body: Static<typeof MaintenanceBody> }>(
    "/maintenance",
    {
      schema: { body: MaintenanceBody },
    },
    async (request, reply) => {
      const userId = request.userId!;
      const { user, tenant, workspaceId } = await getAuthenticatedTenant(userId);
      if (!user) return reply.status(401).send({ error: "User not found" });
      if (!tenant || !workspaceId)
        return reply.status(403).send({ error: "No tenant profile found" });

      const { propertyId, description, imageUrl } = request.body;
      const trimmedDescription = (description || "").trim();

      if (!propertyId || !trimmedDescription) {
        return reply
          .status(400)
          .send({ error: "Property ID and description are required" });
      }
      if (trimmedDescription.length > 2000) {
        return reply
          .status(400)
          .send({ error: "Description must not exceed 2000 characters" });
      }
      const trimmedImageUrl = imageUrl?.trim();
      if (trimmedImageUrl && !isSafeImageUri(trimmedImageUrl)) {
        return reply
          .status(400)
          .send({ error: "Image URL must be a valid HTTP(S) or image data URL" });
      }

      await reconcileWorkspaceIfPastDue(workspaceId, {
        io: (fastify as FastifyInstance & { io?: RealtimeEmitter }).io,
      });

      const maintenanceRequest = await prisma
        .$transaction(async (tx: Prisma.TransactionClient) => {
          // Lock the workspace record to prevent race conditions on limit checks (parameterized with Prisma.sql)
          await tx.$executeRaw(Prisma.sql`SELECT id FROM "Workspace" WHERE id = ${workspaceId} FOR UPDATE`);

          // Security: Verify the property belongs to this workspace
          const property = await tx.property.findFirst({
            where: { id: propertyId, workspaceId, deletedAt: null },
          });
          if (!property) {
            throw new Error("PROPERTY_NOT_FOUND");
          }

          const workspace = await tx.workspace.findUnique({
            where: { id: workspaceId },
          });
          const effectivePlan = await resolveEffectiveWorkspacePlan(workspace, {
            io: (fastify as FastifyInstance & { io?: RealtimeEmitter }).io,
          });
          if (effectivePlan === "FREE") {
            const activeCount = await tx.maintenanceRequest.count({
              where: {
                workspaceId,
                status: { in: ["PENDING", "IN_PROGRESS"] },
              },
            });

            if (activeCount >= 3) {
              throw new Error("LIMIT_MAINTENANCE");
            }
          }

          return await tx.maintenanceRequest.create({
            data: {
              tenantId: tenant.id,
              propertyId,
              workspaceId,
              description: trimmedDescription,
              imageUrl: trimmedImageUrl || null,
              status: "PENDING",
            },
          });
        }, { maxWait: 10000, timeout: 20000 })
        .catch((err: unknown) => {
          const errMessage = (err as Error).message;
          if (errMessage === "LIMIT_MAINTENANCE") {
            throw {
              statusCode: 402,
              message:
                "Free plan limit reached: Maximum 3 active maintenance tickets allowed. Please upgrade your plan.",
            };
          }
          if (errMessage === "PROPERTY_NOT_FOUND") {
            throw {
              statusCode: 404,
              message: "Property not found in this workspace",
            };
          }
          throw err;
        });

      // Emit real-time update to the workspace room
      fastify.io
        .to(`workspace:${workspaceId}`)
        .emit("MAINTENANCE_CREATED", {
          requestId: maintenanceRequest.id,
          propertyId,
          message: "A new maintenance request has been submitted.",
        });

      // Notify all managers in this workspace persistently
      const managers = await prisma.workspaceMember.findMany({
        where: {
          workspaceId,
          role: "PROPERTY_MANAGER",
        },
        select: { userId: true },
      });

      const notifications = managers.map((m) => ({
        userId: m.userId,
        title: "New Maintenance Request",
        message: `A new maintenance request has been submitted.`,
        type: "MAINTENANCE_CREATED",
      }));

      if (notifications.length > 0) {
        await prisma.notification.createMany({ data: notifications });
      }

      return reply.status(201).send({ request: maintenanceRequest });
    },
  );

  // List payments for the authenticated tenant
  server.get("/payments", { schema: {} }, async (request, reply) => {
    const userId = request.userId!;
    const { user, tenant, workspaceId } = await getAuthenticatedTenant(userId);
    if (!user) return reply.status(401).send({ error: "User not found" });
    if (!tenant || !workspaceId)
      return reply.status(403).send({ error: "No tenant profile found" });

    const payments = await prisma.payment.findMany({
      where: {
        lease: {
          tenantId: tenant.id,
        },
      },
      include: {
        lease: {
          include: {
            property: { select: { id: true, name: true, address: true } },
          },
        },
        transactions: {
          orderBy: { createdAt: "asc" },
        },
      },
      orderBy: { dueDate: "desc" },
    });

    return reply.send({ payments });
  });

  // Create a payment for the authenticated tenant
  server.post<{ Body: Static<typeof PaymentBody> }>(
    "/payments",
    {
      schema: { body: PaymentBody },
    },
    async (request, reply) => {
      const userId = request.userId!;
      const { user, tenant, workspaceId } = await getAuthenticatedTenant(userId);
      if (!user) return reply.status(401).send({ error: "User not found" });
      if (!tenant || !workspaceId)
        return reply.status(403).send({ error: "No tenant profile found" });

      const { amount, amountPaid, promiseDate, leaseId, note } = request.body;

      if (!leaseId || amount === undefined || amount === null) {
        return reply
          .status(400)
          .send({ error: "Lease ID and amount are required" });
      }

      const parsedAmount = parsePositiveMoney(amount);
      if (!parsedAmount.ok) {
        return reply.status(400).send({ error: parsedAmount.error });
      }

      let parsedAmountPaid: number | undefined;
      if (amountPaid !== undefined && amountPaid !== null) {
        const res = parsePositiveMoney(amountPaid);
        if (!res.ok) {
          return reply
            .status(400)
            .send({ error: res.error.replace("Amount", "Amount paid") });
        }
        if (res.value > parsedAmount.value + 0.005) {
          return reply.status(400).send({
            error: "Amount paid cannot exceed the total invoice amount",
          });
        }
        parsedAmountPaid = res.value;
      }

      let parsedPromiseDate: Date | null = null;
      if (promiseDate !== undefined && promiseDate !== null && String(promiseDate).trim() !== "") {
        parsedPromiseDate = parseValidDate(promiseDate);
        if (!parsedPromiseDate) {
          return reply.status(400).send({ error: "Invalid promise date" });
        }
      }

      // Verify lease belongs to this tenant
      const lease = await prisma.lease.findFirst({
        where: { id: leaseId, tenantId: tenant.id },
        include: {
          property: { select: { id: true, name: true } },
        },
      });

      if (!lease) return reply.status(404).send({ error: "Lease not found" });

      // Note: Bank details check removed — not needed for proof-of-payment flow.
      // Will be re-enabled when Remita gateway integration goes live.

      // Generate unique order ID
      const orderId = `RENT-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

      try {
        // Enforce limits and create payment record
        const workspace = await prisma.workspace.findUnique({
          where: { id: workspaceId },
        });

        if (parsedAmountPaid !== undefined && parsedAmountPaid < parsedAmount.value) {
          const globalAllow = workspace?.allowPartialPayments ?? true;
          const canPartial =
            globalAllow || tenant.allowPartialPayments === true;
          if (!canPartial) {
            return reply.status(403).send({
              error: "Partial payments are not enabled for this account",
            });
          }
          if (!parsedPromiseDate) {
            return reply
              .status(400)
              .send({ error: "Promise date is required for partial payments" });
          }
        }

        const effectivePlan = await resolveEffectiveWorkspacePlan(workspace, {
          io: (fastify as FastifyInstance & { io?: RealtimeEmitter }).io,
        });
        if (effectivePlan === "FREE") {
          const startOfMonth = new Date(
            new Date().getFullYear(),
            new Date().getMonth(),
            1,
          );
          const paymentCount = await prisma.payment.count({
            where: {
              workspaceId,
              createdAt: { gte: startOfMonth },
            },
          });

          if (paymentCount >= 5) {
            throw {
              statusCode: 402,
              message: "Free plan limit reached: Maximum 5 invoices per month.",
            };
          }
        }

        const payment = await prisma.payment.create({
          data: {
            leaseId,
            workspaceId,
            amount: parsedAmount.value,
            balancePromise: parsedPromiseDate,
            dueDate: new Date(),
            status: "PENDING",
            note,
            transactionId: orderId,
          },
        });

        /* 
      // Commenting out Remita integration for now
      // Call Remita to generate the RRR
      const remitaResponse = await RemitaService.generateSplitRRR({
        orderId,
        amount: payment.amount,
        payerName: user.name || 'Tenant',
        payerEmail: user.email,
        payerPhone: tenant.phone || '08000000000',
        description: note || `Rent Payment for ${lease.property.name}`,
        landlordBankCode: workspace.bankCode,
        landlordAccountNumber: workspace.accountNumber,
        platformFeePercentage: 2.0 // Configured 2% platform flat rate
      });

      // Remita Standard Checkout URL for this RRR
      const paymentUrl = `https://remitademo.net/remita/exapp/api/v1/send/api/echannelsvc/merchant/api/paymentinit/${remitaResponse.rrr}`;

      // Update the payment record with the generated RRR
      await prisma.payment.update({
        where: { id: payment.id },
        data: {
          rrr: remitaResponse.rrr,
          paymentUrl
        }
      });

      return reply.status(201).send({ paymentUrl, rrr: remitaResponse.rrr, paymentId: payment.id });
      */

        return reply.status(201).send({
          message: "Payment record created successfully",
          paymentId: payment.id,
        });
      } catch (e: unknown) {
        const errorMsg = (e as Error).message;
        request.log.error({ err: errorMsg }, "[Payment Sync Error]");
        return reply
          .status(500)
          .send({ error: "Failed to create payment record. Please try again later." });
      }
    },
  );

  // Submit proof of manual payment
  server.post<{
    Params: Static<typeof SubmitProofParams>;
    Body: Static<typeof SubmitProofBody>;
  }>(
    "/payments/:id/submit-proof",
    {
      schema: { params: SubmitProofParams, body: SubmitProofBody },
    },
    async (request, reply) => {
      const userId = request.userId!;
      const { id } = request.params;
      const { proofUrl, note, amountPaid, promiseDate } = request.body;

      const trimmedProofUrl = proofUrl?.trim() || "";
      if (!trimmedProofUrl) {
        return reply
          .status(400)
          .send({ error: "Proof image URL (or Base64 string) is required" });
      }
      if (!isSafeImageOrPdfUri(trimmedProofUrl)) {
        return reply
          .status(400)
          .send({ error: "Proof must be a valid HTTP(S) or raster image/PDF upload URL" });
      }

      let parsedProofAmount: number | undefined;
      if (amountPaid !== undefined && amountPaid !== null) {
        const res = parsePositiveMoney(amountPaid);
        if (!res.ok) {
          return reply
            .status(400)
            .send({ error: res.error.replace("Amount", "Amount paid") });
        }
        parsedProofAmount = res.value;
      }

      let parsedProofPromise: Date | null = null;
      if (promiseDate !== undefined && promiseDate !== null && String(promiseDate).trim() !== "") {
        parsedProofPromise = parseValidDate(promiseDate);
        if (!parsedProofPromise) {
          return reply.status(400).send({ error: "Invalid promise date" });
        }
      }

      const { user, tenant, workspaceId } = await getAuthenticatedTenant(userId);
      if (!user) return reply.status(401).send({ error: "User not found" });
      if (!tenant || !workspaceId)
        return reply.status(403).send({ error: "No tenant profile found" });

      try {
        const payment = await prisma.payment.findFirst({
          where: { id, lease: { tenantId: tenant.id } },
          include: {
            lease: {
              include: {
                property: { select: { workspaceId: true, name: true } },
              },
            },
          },
        });

        if (!payment)
          return reply.status(404).send({ error: "Payment not found" });

        // Security: Prevent reverting already-settled payments back to UNDER_REVIEW
        if (payment.status === "PAID") {
          return reply
            .status(400)
            .send({ error: "This payment has already been settled." });
        }

        const remainingBalance = Math.max(
          0,
          Math.round((payment.amount - (payment.amountPaid || 0)) * 100) / 100,
        );
        if (parsedProofAmount !== undefined && parsedProofAmount > remainingBalance + 0.005) {
          return reply.status(400).send({
            error: `Amount paid cannot exceed the remaining balance (₦${remainingBalance.toLocaleString()}).`,
          });
        }

        const updatedPayment = await prisma.payment.update({
          where: { id },
          data: {
            status: "UNDER_REVIEW",
            proofUrl: trimmedProofUrl,
            ...(note ? { note } : {}),
            ...(parsedProofPromise ? { balancePromise: parsedProofPromise } : {}),
          },
        });

        // Record the claimed amount as a PENDING transaction
        await prisma.paymentTransaction.create({
          data: {
            paymentId: id,
            amount:
              parsedProofAmount !== undefined
                ? parsedProofAmount
                : remainingBalance,
            status: "PENDING",
            proofUrl: trimmedProofUrl,
            note: note || "Proof of payment submitted",
          },
        });

        // Notify all managers in this workspace
        const managers = await prisma.workspaceMember.findMany({
          where: {
            workspaceId,
            role: "PROPERTY_MANAGER",
          },
          select: { userId: true },
        });

        const notifications = managers.map((m) => ({
          userId: m.userId,
          title: "Payment Proof Submitted",
          message: `Tenant has submitted proof of payment for ${payment.lease.property.name}.`,
          type: "PAYMENT_SUBMITTED",
        }));

        if (notifications.length > 0) {
          await prisma.notification.createMany({ data: notifications });
        }

        // Emit real-time update to the workspace room
        fastify.io
          .to(`workspace:${workspaceId}`)
          .emit("PAYMENT_UPDATED", {
            paymentId: id,
            status: "UNDER_REVIEW",
            message: "A tenant has submitted proof of payment.",
          });

        return reply.send({ success: true, payment: updatedPayment });
      } catch (error: unknown) {
        const errorMsg = (error as Error).message;
        request.log.error({ err: errorMsg }, "[SubmitProofError]");
        return reply
          .status(500)
          .send({ error: "Failed to submit payment proof. Please try again later." });
      }
    },
  );

  // Request Payment Plan
  server.post<{
    Params: Static<typeof SubmitProofParams>;
    Body: Static<typeof RequestPaymentPlanBody>;
  }>(
    "/payments/:id/request-payment-plan",
    {
      schema: { params: SubmitProofParams, body: RequestPaymentPlanBody },
    },
    async (request, reply) => {
      const userId = request.userId!;
      const { id } = request.params;
      const { proposal } = request.body;

      const { user, tenant, workspaceId } = await getAuthenticatedTenant(userId);
      if (!user) return reply.status(401).send({ error: "User not found" });
      if (!tenant || !workspaceId)
        return reply.status(403).send({ error: "No tenant profile found" });

      try {
        const payment = await prisma.payment.findFirst({
          where: { id, lease: { tenantId: tenant.id } },
          include: {
            lease: {
              include: {
                property: { select: { workspaceId: true, name: true } },
              },
            },
          },
        });

        if (!payment)
          return reply.status(404).send({ error: "Payment not found" });

        const updatedPayment = await prisma.payment.update({
          where: { id },
          data: {
            paymentPlanRequested: true,
            paymentPlanStatus: "PENDING",
            balanceNote: proposal,
          },
        });

        // Notify property manager
        const managers = await prisma.workspaceMember.findMany({
          where: {
            workspaceId,
            role: "PROPERTY_MANAGER",
          },
          include: { user: true },
        });
        for (const manager of managers) {
          if (manager.userId) {
            const notif = await prisma.notification.create({
              data: {
                userId: manager.userId,
                title: "Payment Plan Requested",
                message: `Tenant ${tenant.name} requested a payment plan for ${payment.lease.property.name}.`,
                type: "PAYMENT_PLAN_REQUEST",
              },
            });
            (fastify as any).io
              ?.to(`user:${manager.userId}`)
              .emit("NOTIFICATION_CREATED", notif);
          }
        }

        return reply.send({
          message: "Payment plan requested",
          payment: updatedPayment,
        });
      } catch (e: unknown) {
        request.log.error({ err: e }, "[RequestPaymentPlanError]");
        return reply
          .status(500)
          .send({ error: "Failed to request payment plan. Please try again later." });
      }
    },
  );

  // Get maintenance request conversation history for the authenticated tenant
  server.get<{ Params: Static<typeof MaintenanceIdParams> }>(
    "/maintenance/:id/messages",
    {
      schema: { params: MaintenanceIdParams },
    },
    async (request, reply) => {
      const userId = request.userId!;
      const { id } = request.params;

      const membership = await prisma.workspaceMember.findFirst({
        where: { userId, role: "TENANT" },
      });
      if (!membership)
        return reply.status(403).send({ error: "No tenant profile found" });

      // Security (C-2): Verify the maintenance request belongs to this tenant
      const { tenant } = await getAuthenticatedTenant(userId);
      const ticket = await prisma.maintenanceRequest.findFirst({
        where: { id, workspaceId: membership.workspaceId, tenantId: tenant?.id ?? userId },
      });
      if (!ticket)
        return reply.status(403).send({ error: "Not your maintenance request" });

      const messages = await prisma.maintenanceMessage.findMany({
        where: {
          requestId: id,
          workspaceId: membership.workspaceId,
        },
        include: {
          sender: {
            select: { id: true, name: true },
          },
        },
        orderBy: { createdAt: "asc" },
      });

      return reply.send({ messages });
    },
  );

  // Send a message in a maintenance request for the authenticated tenant
  server.post<{
    Params: Static<typeof MaintenanceIdParams>;
    Body: Static<typeof MessageBody>;
  }>(
    "/maintenance/:id/messages",
    {
      schema: { params: MaintenanceIdParams, body: MessageBody },
    },
    async (request, reply) => {
      const userId = request.userId!;
      const { id } = request.params;
      const { content } = request.body;

      if (!content)
        return reply.status(400).send({ error: "Message content is required" });

      const membership = await prisma.workspaceMember.findFirst({
        where: { userId, role: "TENANT" },
      });
      if (!membership)
        return reply.status(403).send({ error: "No tenant profile found" });

      // Security (C-2): Verify the maintenance request belongs to this tenant
      const { tenant } = await getAuthenticatedTenant(userId);
      const ticket = await prisma.maintenanceRequest.findFirst({
        where: { id, workspaceId: membership.workspaceId, tenantId: tenant?.id ?? userId },
      });
      if (!ticket)
        return reply.status(403).send({ error: "Not your maintenance request" });

      const message = await prisma.maintenanceMessage.create({
        data: {
          content,
          requestId: id,
          workspaceId: membership.workspaceId,
          senderId: userId,
          type: "USER",
        },
        include: {
          sender: {
            select: { id: true, name: true },
          },
        },
      });

      // Broadcast to the maintenance room
      fastify.io
        .to(`maintenance:${id}`)
        .emit("maintenance-message", message);

      // Notify workspace management for unread badges (never broadcast tenant ticket text to other tenants)
      fastify.io
        .to(`workspace-mgmt:${membership.workspaceId}`)
        .emit("maintenance-notification", {
          requestId: id,
          message: content,
        });

      return reply.status(201).send({ message });
    },
  );

  // Respond to lease renewal offer
  server.put<{
    Params: Static<typeof OfferParams>;
    Body: Static<typeof OfferBody>;
  }>(
    "/leases/:leaseId/renewal-offers/:offerId/respond",
    {
      schema: { params: OfferParams, body: OfferBody },
    },
    async (request, reply) => {
      const userId = request.userId!;
      const { leaseId, offerId } = request.params;
      const { accept } = request.body;

      // Security: Bind strictly to the authenticated tenant's own profile (prevents cross-tenant IDOR)
      const { user, tenant, workspaceId } = await getAuthenticatedTenant(userId);
      if (!user) return reply.status(401).send({ error: "User not found" });
      if (!tenant || !workspaceId)
        return reply.status(403).send({ error: "No tenant profile found" });

      const offer = await prisma.leaseRenewalOffer.findFirst({
        where: {
          id: offerId,
          leaseId,
          lease: { tenantId: tenant.id },
        },
        include: {
          lease: {
            include: {
              tenant: true,
              property: { select: { ownerId: true } },
            },
          },
        },
      });

      if (!offer) {
        return reply.status(404).send({ error: "Offer not found" });
      }

      // Atomic status transition prevents double-acceptance race conditions
      const txResult = await prisma.$transaction(async (tx) => {
        const guard = await tx.leaseRenewalOffer.updateMany({
          where: { id: offerId, leaseId, status: "PENDING" },
          data: {
            status: accept ? "ACCEPTED" : "REJECTED",
            respondedAt: new Date(),
          },
        });
        if (guard.count === 0) {
          return { ok: false as const };
        }

        const updatedOffer = await tx.leaseRenewalOffer.findUniqueOrThrow({
          where: { id: offerId },
        });

        let newLeaseId: string | null = null;
        if (accept) {
          const newLease = await tx.lease.create({
            data: {
              tenantId: offer.lease.tenantId,
              propertyId: offer.lease.propertyId,
              unitId: offer.lease.unitId,
              startDate: offer.newStartDate,
              endDate: offer.newEndDate,
              yearlyRent: offer.newRent,
              status: "ACTIVE",
            },
          });
          newLeaseId = newLease.id;

          await tx.lease.update({
            where: { id: offer.lease.id },
            data: { status: "EXPIRED", renewedToLeaseId: newLease.id },
          });

          if (offer.lease.unitId) {
            await tx.unit.update({
              where: { id: offer.lease.unitId },
              data: { status: "OCCUPIED" },
            });
          }
        } else {
          const otherPendingOffers = await tx.leaseRenewalOffer.count({
            where: {
              leaseId: offer.lease.id,
              status: { in: ["PENDING", "PENDING_LANDLORD_APPROVAL"] },
              id: { not: offerId },
            },
          });

          if (otherPendingOffers === 0) {
            await tx.lease.update({
              where: { id: offer.lease.id },
              data: { status: resolveRestoredLeaseStatus(offer.lease.endDate) },
            });
          }
        }

        return { ok: true as const, updatedOffer, newLeaseId };
      });

      if (!txResult.ok) {
        return reply
          .status(400)
          .send({ error: "Offer has already been responded to" });
      }

      const managers = await prisma.workspaceMember.findMany({
        where: { workspaceId, role: "PROPERTY_MANAGER" },
        select: { userId: true },
      });
      const recipientIds = new Set<string>(managers.map((m) => m.userId));
      if (offer.lease.property?.ownerId) {
        recipientIds.add(offer.lease.property.ownerId);
      }
      for (const recipientId of recipientIds) {
        const notif = await prisma.notification.create({
          data: {
            userId: recipientId,
            title: accept ? "Lease Renewal Accepted" : "Lease Renewal Rejected",
            message: accept
              ? `Tenant ${offer.lease.tenant.name} accepted the lease renewal offer.`
              : `Tenant ${offer.lease.tenant.name} rejected the lease renewal offer.`,
            type: accept ? "LEASE_RENEWED" : "LEASE_RENEWAL_REJECTED",
          },
        });
        fastify.io
          .to(`user:${recipientId}`)
          .emit("NOTIFICATION_CREATED", notif);
      }

      const eventName = accept ? "LEASE_RENEWED" : "LEASE_RENEWAL_REJECTED";
      const eventLeaseId = txResult.newLeaseId || offer.lease.id;
      const eventPayload = {
        leaseId: eventLeaseId,
        message: accept
          ? `Tenant ${offer.lease.tenant.name} accepted the lease renewal offer.`
          : `Tenant ${offer.lease.tenant.name} rejected the lease renewal offer.`,
      };

      // Emit renewal outcome strictly to workspace management and the acting tenant (never broadcast to other tenants)
      fastify.io.to(`workspace-mgmt:${workspaceId}`).emit(eventName, eventPayload);
      fastify.io.to(`user:${userId}`).emit(eventName, eventPayload);
      fastify.io
        .to(`workspace-mgmt:${workspaceId}`)
        .emit("LEASE_UPDATED", { leaseId: eventLeaseId });
      fastify.io
        .to(`user:${userId}`)
        .emit("LEASE_UPDATED", { leaseId: eventLeaseId });
      clearWorkspaceCache(workspaceId);

      return reply.send({ offer: txResult.updatedOffer });
    },
  );

  // Approve lease agreement
  server.post<{
    Params: Static<typeof LeaseIdParams>;
    Body: Static<typeof ApproveLeaseBody>;
  }>(
    "/leases/:leaseId/approve",
    {
      preHandler: costGuard("lease.workflow"),
      schema: { params: LeaseIdParams, body: ApproveLeaseBody },
    },
    async (request, reply) => {
      const userId = request.userId!;
      const { leaseId } = request.params;
      const { signatureUrl, passportPhotoUrl, signedDocUrl } = request.body;

      // Security: Bind strictly to the authenticated tenant's own profile BEFORE validating payload (prevents IDOR)
      const { user, tenant, workspaceId } = await getAuthenticatedTenant(userId);
      if (!user) return reply.status(401).send({ error: "User not found" });
      if (!tenant || !workspaceId)
        return reply.status(403).send({ error: "No tenant profile found" });

      const lease = await prisma.lease.findFirst({
        where: { id: leaseId, tenantId: tenant.id },
      });
      if (!lease) {
        return reply.status(404).send({ error: "Lease not found" });
      }
      if (lease.status !== "PENDING_SIGNATURE") {
        return reply.status(400).send({
          error: "This lease is not awaiting tenant signature",
        });
      }

      const isValidAssetUrl = (val: string) =>
        /^(https?:\/\/|data:(image\/(png|jpeg|jpg|webp|gif)|application\/pdf);base64,)/i.test(
          val.trim(),
        );
      const isValidSignature = (val: string) => {
        const trimmed = val.trim();
        if (!trimmed || trimmed.length > 500_000) return false;
        if (isValidAssetUrl(trimmed)) return true;
        // Allow plain typed signatures (e.g. full name) while blocking script/URI schemes and HTML
        if (
          trimmed.length <= 200 &&
          !/^\s*(javascript|vbscript|data|file|blob):/i.test(trimmed) &&
          !/[<>]/.test(trimmed)
        ) {
          return true;
        }
        return false;
      };

      if (!signatureUrl || !isValidSignature(signatureUrl)) {
        return reply.status(400).send({ error: "Valid signature is required" });
      }
      if (passportPhotoUrl && !isValidAssetUrl(passportPhotoUrl)) {
        return reply.status(400).send({ error: "Valid passport photo upload or URL is required" });
      }
      if (signedDocUrl && !isValidAssetUrl(signedDocUrl)) {
        return reply.status(400).send({ error: "Valid signed document upload or URL is required" });
      }

      const guard = await prisma.lease.updateMany({
        where: { id: leaseId, tenantId: tenant.id, status: "PENDING_SIGNATURE" },
        data: {
          status: "ACTIVE",
          signatureUrl: signatureUrl.trim(),
          tenantSignedAt: new Date(),
          rejectionReason: null,
          ...(passportPhotoUrl ? { passportPhotoUrl: passportPhotoUrl.trim() } : {}),
          ...(signedDocUrl ? { legalDocUrl: signedDocUrl.trim() } : {}),
        },
      });
      if (guard.count === 0) {
        return reply.status(400).send({
          error: "This lease has already been processed",
        });
      }

      const updatedLease = await prisma.lease.findUniqueOrThrow({ where: { id: leaseId } });

      // Generate final executed PDF (with Landlord, Witness & Tenant signatures) and email to Admin
      import("../lib/executed-lease-pdf")
        .then(({ generateAndDeliverExecutedLease }) =>
          generateAndDeliverExecutedLease(leaseId),
        )
        .catch((pdfErr) => {
          fastify.log.error(
            pdfErr,
            `[TenantSign] Failed to generate/deliver executed PDF for lease ${leaseId}`,
          );
        });

      // Update tenant profile with passport photograph so it reflects for manager & landlord
      if (passportPhotoUrl) {
        await prisma.tenant.update({
          where: { id: tenant.id },
          data: { passportPhotoUrl: passportPhotoUrl.trim() },
        });
      }

      // Update unit status to OCCUPIED if unitId exists on the lease
      if (lease.unitId) {
        await prisma.unit.update({
          where: { id: lease.unitId },
          data: { status: "OCCUPIED" },
        });
      }

      // Create notifications for managers
      const managers = await prisma.workspaceMember.findMany({
        where: {
          workspaceId,
          role: { in: ["PROPERTY_MANAGER", "LANDLORD"] },
        },
      });
      for (const m of managers) {
        await prisma.notification.create({
          data: {
            userId: m.userId,
            title: "Lease Agreement Signed",
            message: `Tenant ${tenant.name} has signed the lease agreement.`,
            type: "LEASE_RENEWED",
          },
        });
      }

      fastify.io
        .to(`workspace:${workspaceId}`)
        .emit("LEASE_UPDATED", {
          leaseId,
          message: "Lease status changed",
        });

      fastify.io
        .to(`workspace-mgmt:${workspaceId}`)
        .emit("TENANT_UPDATED", {
          tenantId: tenant.id,
          passportPhotoUrl,
          message: "Tenant uploaded passport photograph",
        });

      return reply.send({ success: true, lease: updatedLease });
    },
  );

  // Reject lease agreement
  server.post<{
    Params: Static<typeof LeaseIdParams>;
    Body: Static<typeof RejectLeaseBody>;
  }>(
    "/leases/:leaseId/reject",
    {
      schema: { params: LeaseIdParams, body: RejectLeaseBody },
    },
    async (request, reply) => {
      const userId = request.userId!;
      const { leaseId } = request.params;
      const { reason } = request.body;

      // Security: Bind strictly to the authenticated tenant's own profile (prevents cross-tenant IDOR)
      const { user, tenant, workspaceId } = await getAuthenticatedTenant(userId);
      if (!user) return reply.status(401).send({ error: "User not found" });
      if (!tenant || !workspaceId)
        return reply.status(403).send({ error: "No tenant profile found" });

      const lease = await prisma.lease.findFirst({
        where: { id: leaseId, tenantId: tenant.id },
      });
      if (!lease) {
        return reply.status(404).send({ error: "Lease not found" });
      }
      if (lease.status !== "PENDING_SIGNATURE") {
        return reply.status(400).send({
          error: "Only leases awaiting signature can be rejected",
        });
      }

      const updatedLease = await prisma.lease.update({
        where: { id: leaseId },
        data: {
          status: "REJECTED",
          rejectionReason: reason,
        },
      });

      // Create notifications for managers
      const managers = await prisma.workspaceMember.findMany({
        where: {
          workspaceId,
          role: { in: ["PROPERTY_MANAGER", "LANDLORD"] },
        },
      });
      for (const m of managers) {
        await prisma.notification.create({
          data: {
            userId: m.userId,
            title: "Lease Agreement Rejected",
            message: `Tenant ${tenant.name} has rejected the lease agreement. Reason: ${reason}`,
            type: "LEASE_RENEWAL_REJECTED",
          },
        });
      }

      fastify.io
        .to(`workspace:${workspaceId}`)
        .emit("LEASE_UPDATED", {
          leaseId,
          message: "Lease status changed",
        });

      return reply.send({ success: true, lease: updatedLease });
    },
  );
}
