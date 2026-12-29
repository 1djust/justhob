import { FastifyInstance } from "fastify";
import { prisma } from "../lib/database";
import {
  authenticate,
  verifyWorkspaceAccess,
  requireManager,
  requireManagement,
} from "../lib/middleware";
import { logAction } from "../lib/audit";
import {
  parsePositiveMoney,
  parseValidDate,
} from "../lib/validation";
import { Prisma, PaymentStatus } from "@prisma/client";
import { generateReceiptPDF } from "../lib/pdf";
import { sendEmail } from "../lib/mailer";
import { costGuard } from "../lib/cost-guard";
import { Type, Static } from "@sinclair/typebox";
import { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { paymentsCache, clearWorkspaceCache, CACHE_TTL } from "../lib/cache";
import {
  resolveEffectiveWorkspacePlan,
  type RealtimeEmitter,
} from "../services/subscription-lifecycle";

const WorkspaceParams = Type.Object({ workspaceId: Type.String() });
const WorkspaceQuery = Type.Object({
  status: Type.Optional(Type.String()),
  page: Type.Optional(Type.String()),
  limit: Type.Optional(Type.String()),
});
const RecordPaymentBody = Type.Object({
  leaseId: Type.String(),
  amount: Type.Union([Type.String(), Type.Number()]),
  dueDate: Type.String(),
  paidDate: Type.Optional(Type.String()),
  status: Type.Optional(Type.Enum(PaymentStatus)),
  note: Type.Optional(Type.String()),
});

const PayPaymentBody = Type.Object({
  approvedAmountPaid: Type.Optional(Type.Number()),
});
const PaymentIdParams = Type.Object({
  workspaceId: Type.String(),
  id: Type.String(),
});
const LeaseIdParams = Type.Object({
  workspaceId: Type.String(),
  leaseId: Type.String(),
});
const PartialPayBody = Type.Object({
  amountPaid: Type.Union([Type.String(), Type.Number()]),
  balancePromise: Type.Optional(Type.String()),
  balanceNote: Type.Optional(Type.String()),
});
const ReviewPaymentBody = Type.Object({
  status: Type.Optional(Type.String()),
  rejectionReason: Type.Optional(Type.String()),
  approvedAmountPaid: Type.Optional(Type.Number()),
});

function isTxContentionError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = typeof (err as { code?: unknown }).code === "string" ? (err as { code: string }).code : "";
  const msg = typeof (err as { message?: unknown }).message === "string" ? (err as { message: string }).message : "";
  return (
    code === "P2028" ||
    code === "P2034" ||
    code === "40P01" ||
    code === "55P03" ||
    msg.includes("Transaction already closed") ||
    msg.includes("write conflict") ||
    msg.includes("deadlock detected") ||
    msg.includes("could not obtain lock") ||
    msg.includes("expired transaction")
  );
}

const TX_OPTIONS = { timeout: 15000, maxWait: 10000 } as const;

export default async function paymentRoutes(fastify: FastifyInstance) {
  const server = fastify.withTypeProvider<TypeBoxTypeProvider>();
  server.addHook("preHandler", authenticate);
  server.addHook("preHandler", verifyWorkspaceAccess);

  // Short-TTL idempotency store to prevent duplicate invoices from rapid double/triple clicks
  const recentInvoiceKeys = new Map<string, number>();
  const INVOICE_DEDUPE_TTL_MS = 10_000;
  function pruneInvoiceKeys() {
    const cutoff = Date.now() - INVOICE_DEDUPE_TTL_MS;
    for (const [k, ts] of recentInvoiceKeys.entries()) {
      if (ts < cutoff) recentInvoiceKeys.delete(k);
    }
  }

  // List all payments for a workspace (across all leases - Management only)
  server.get<{
    Params: Static<typeof WorkspaceParams>;
    Querystring: Static<typeof WorkspaceQuery>;
  }>(
    "/",
    {
      preHandler: requireManagement,
      schema: { params: WorkspaceParams, querystring: WorkspaceQuery },
    },
    async (request, reply) => {
      const { workspaceId } = request.params;
      const { status, page = "1", limit = "20" } = request.query;

      const pageNum = Math.max(1, parseInt(page, 10) || 1);
      const limitNum = Math.max(1, Math.min(100, parseInt(limit, 10) || 20));
      const skip = (pageNum - 1) * limitNum;

      const userId = request.userId!;
      const userRole = request.userRole!;
      const cacheKey = `${userId}:${workspaceId}:${status || "ALL"}:${pageNum}:${limitNum}`;
      const now = Date.now();
      const cached = paymentsCache.get(cacheKey);
      if (cached && cached.expiresAt > now) {
        return reply.send(cached.response);
      }

      const whereClause: Prisma.PaymentWhereInput = {
        ...(status
          ? { status: status as import("@prisma/client").PaymentStatus }
          : {}),
      };

      if (userRole === "LANDLORD") {
        whereClause.lease = { property: { workspaceId, ownerId: userId } };
      } else {
        whereClause.OR = [
          { workspaceId },
          { lease: { tenant: { workspaceId } } },
        ];
      }

      const [payments, total] = await Promise.all([
        prisma.payment.findMany({
          where: whereClause,
          include: {
            lease: {
              include: {
                tenant: { select: { id: true, name: true } },
                property: { select: { id: true, name: true } },
              },
            },
            transactions: { orderBy: { paidDate: "desc" } },
          },
          orderBy: { dueDate: "desc" },
          skip,
          take: limitNum,
        }),
        prisma.payment.count({ where: whereClause }),
      ]);

      const responseBody = {
        payments,
        pagination: {
          total,
          page: pageNum,
          pageSize: limitNum,
          totalPages: Math.ceil(total / limitNum),
        },
      };

      paymentsCache.set(cacheKey, {
        response: responseBody,
        expiresAt: Date.now() + CACHE_TTL,
      });

      return reply.send(responseBody);
    },
  );

  // Record a payment for a specific lease
  server.post<{
    Params: Static<typeof WorkspaceParams>;
    Body: Static<typeof RecordPaymentBody>;
  }>(
    "/",
    {
      preHandler: requireManager,
      schema: { params: WorkspaceParams, body: RecordPaymentBody },
    },
    async (request, reply) => {
      const { workspaceId } = request.params;
      const { leaseId, amount, dueDate, paidDate, status, note } = request.body;

      if (!leaseId || amount === undefined || amount === null || !dueDate) {
        return reply
          .status(400)
          .send({ error: "Lease ID, amount, and due date are required" });
      }

      const parsedAmount = parsePositiveMoney(amount);
      if (!parsedAmount.ok) {
        return reply.status(400).send({ error: parsedAmount.error });
      }
      const parsedDueDate = parseValidDate(dueDate);
      if (!parsedDueDate) {
        return reply.status(400).send({ error: "Invalid due date" });
      }
      let parsedPaidDate: Date | null = null;
      if (paidDate !== undefined && paidDate !== null && String(paidDate).trim() !== "") {
        parsedPaidDate = parseValidDate(paidDate);
        if (!parsedPaidDate) {
          return reply.status(400).send({ error: "Invalid paid date" });
        }
      }

      const idempotencyHeader = request.headers["idempotency-key"];
      const dedupeKey =
        typeof idempotencyHeader === "string" && idempotencyHeader.trim()
          ? `hdr:${workspaceId}:${idempotencyHeader.trim()}`
          : `${workspaceId}:${leaseId}:${parsedAmount.value}:${parsedDueDate.toISOString()}:${(note || "").trim()}`;
      pruneInvoiceKeys();
      if (recentInvoiceKeys.has(dedupeKey)) {
        return reply.status(409).send({
          error:
            "Duplicate invoice submission detected. Please wait a moment before trying again.",
        });
      }
      recentInvoiceKeys.set(dedupeKey, Date.now());

      // Verify lease belongs to this workspace (and landlord if caller is landlord)
      const leaseWhere: Prisma.LeaseWhereInput = {
        id: leaseId,
        tenant: { workspaceId },
      };
      if (request.userRole === "LANDLORD") {
        leaseWhere.property = { ownerId: request.userId! };
      }
      const lease = await prisma.lease.findFirst({
        where: leaseWhere,
      });
      if (!lease)
        return reply
          .status(404)
          .send({ error: "Lease not found in this workspace" });

      try {
        const workspace = await prisma.workspace.findUnique({
          where: { id: workspaceId },
        });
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
              message:
                "Free plan limit reached: Maximum 5 invoices per month. Please upgrade your plan.",
            };
          }
        }

        const initialStatus = status || "PENDING";
        const numericAmount = parsedAmount.value;
        const generatedReceiptId =
          initialStatus === "PAID"
            ? `RCPT-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`
            : undefined;
        const result = await prisma.payment.create({
          data: {
            leaseId,
            workspaceId,
            amount: numericAmount,
            amountPaid: initialStatus === "PAID" ? numericAmount : 0,
            dueDate: parsedDueDate,
            paidDate:
              initialStatus === "PAID"
                ? parsedPaidDate ?? new Date()
                : null,
            status: initialStatus,
            receiptId: generatedReceiptId,
            note,
            ...(initialStatus === "PAID"
              ? {
                  transactions: {
                    create: {
                      amount: numericAmount,
                      status: "COMPLETED",
                      note: "Recorded as paid on invoice creation",
                    },
                  },
                }
              : {}),
          },
          include: {
            lease: {
              include: {
                tenant: { select: { id: true, name: true } },
                property: { select: { id: true, name: true } },
              },
            },
          },
        });

        await logAction({
          userId: request.userId!,
          action: "CREATE_INVOICE",
          entityType: "PAYMENT",
          entityId: result.id,
          details: `Generated invoice of ₦${result.amount.toLocaleString()} for tenant "${result.lease.tenant.name}" in property "${result.lease.property.name}".`,
          workspaceId,
          req: request,
        });

        clearWorkspaceCache(workspaceId);

        return reply.status(201).send({ payment: result });
      } catch (err: unknown) {
        recentInvoiceKeys.delete(dedupeKey);
        const errorObj = err as { statusCode?: number };
        if (errorObj.statusCode === 402) throw err;
        throw err;
      }
    },
  );

  // Mark payment as paid
  server.put<{
    Params: Static<typeof PaymentIdParams>;
    Body: Static<typeof PayPaymentBody>;
  }>(
    "/:id/pay",
    {
      preHandler: requireManager,
      schema: { params: PaymentIdParams, body: PayPaymentBody },
    },
    async (request, reply) => {
      const { workspaceId, id } = request.params;
      const { approvedAmountPaid } = request.body || {};

      try {
        const txOutcome = await prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM "Payment" WHERE id = ${id} AND "workspaceId" = ${workspaceId} FOR UPDATE`;

          const paymentWhere: Prisma.PaymentWhereInput = {
            id,
            workspaceId,
          };
          if (request.userRole === "LANDLORD") {
            paymentWhere.lease = { property: { ownerId: request.userId! } };
          }
          const existingPayment = await tx.payment.findFirst({
            where: paymentWhere,
          });

          if (!existingPayment) {
            return { kind: "not_found" as const };
          }

          if (existingPayment.status === "PAID") {
            return { kind: "already_paid" as const };
          }

          const remainingBalance = Math.max(
            0,
            Math.round((existingPayment.amount - (existingPayment.amountPaid || 0)) * 100) / 100,
          );
          if (approvedAmountPaid !== undefined) {
            if (
              !Number.isFinite(approvedAmountPaid) ||
              approvedAmountPaid <= 0 ||
              approvedAmountPaid > remainingBalance + 0.005
            ) {
              return {
                kind: "bad_amount" as const,
                message: `Approved amount must be greater than 0 and cannot exceed the remaining balance (₦${remainingBalance.toLocaleString()}).`,
              };
            }
          }

          const amountReceived =
            approvedAmountPaid !== undefined
              ? Math.round(approvedAmountPaid * 100) / 100
              : remainingBalance;
          const newTotalAmountPaid =
            Math.round(((existingPayment.amountPaid || 0) + amountReceived) * 100) / 100;

          const isPartial = newTotalAmountPaid < existingPayment.amount - 0.005;
          const newStatus = isPartial ? "PARTIALLY_PAID" : "PAID";
          const receiptId =
            !isPartial
              ? existingPayment.receiptId ||
                `RCPT-${Date.now()}-${id.substring(0, 4)}`.toUpperCase()
              : existingPayment.receiptId;

          const updated = await tx.payment.update({
            where: { payment_workspace_id: { id, workspaceId } },
            data: {
              status: newStatus,
              paidDate: !isPartial ? new Date() : existingPayment.paidDate,
              receiptId,
              amountPaid: isPartial ? newTotalAmountPaid : existingPayment.amount,
              dueDate:
                isPartial && existingPayment.balancePromise
                  ? existingPayment.balancePromise
                  : existingPayment.dueDate,
              transactions: {
                create: {
                  amount: amountReceived,
                  status: "COMPLETED",
                  note: isPartial
                    ? "Partial payment approved manually"
                    : "Payment marked as settled manually",
                  receiptId: !isPartial ? receiptId : undefined,
                },
              },
            },
          });

          return {
            kind: "ok" as const,
            payment: updated,
            isPartial,
            newStatus,
            amountReceived,
          };
        }, TX_OPTIONS);

        if (txOutcome.kind === "not_found") {
          return reply.status(404).send({ error: "Payment not found" });
        }
        if (txOutcome.kind === "already_paid") {
          return reply
            .status(400)
            .send({ error: "This payment has already been settled." });
        }
        if (txOutcome.kind === "bad_amount") {
          return reply.status(400).send({ error: txOutcome.message });
        }

        const { payment, isPartial, newStatus, amountReceived } = txOutcome;

        // Emit real-time update to all members in the workspace room
        fastify.io
          .to(`workspace:${workspaceId}`)
          .emit("PAYMENT_UPDATED", {
            paymentId: id,
            status: newStatus,
            message: isPartial
              ? "A partial payment has been approved."
              : "A payment has been marked as settled.",
          });

        await logAction({
          userId: request.userId!,
          action: "APPROVE_PAYMENT",
          entityType: "PAYMENT",
          entityId: id,
          details: `Approved payment of ₦${amountReceived.toLocaleString()} for invoice ID "${id}" (New status: ${newStatus}).`,
          workspaceId,
          req: request,
        });

        clearWorkspaceCache(workspaceId);

        return reply.send({ payment });
      } catch (e) {
        if (isTxContentionError(e)) {
          return reply
            .status(409)
            .send({ error: "Payment is currently being processed by another request. Please try again." });
        }
        const code = e && typeof e === "object" && "code" in e ? String((e as { code?: unknown }).code) : "";
        if (code === "P2025") {
          return reply.status(404).send({ error: "Payment not found" });
        }
        throw e;
      }
    },
  );

  // Get payment history for a specific lease (Management only)
  server.get<{ Params: Static<typeof LeaseIdParams> }>(
    "/lease/:leaseId",
    {
      preHandler: requireManagement,
      schema: { params: LeaseIdParams },
    },
    async (request, reply) => {
      const { workspaceId, leaseId } = request.params;
      const userRole = request.userRole!;
      const userId = request.userId!;

      const leaseWhere: Prisma.LeaseWhereInput = {
        tenant: { workspaceId },
      };
      if (userRole === "LANDLORD") {
        leaseWhere.property = { ownerId: userId };
      }

      const payments = await prisma.payment.findMany({
        where: { leaseId, lease: leaseWhere }, // Security: Prevent cross-workspace and cross-landlord IDOR
        include: { transactions: { orderBy: { paidDate: "desc" } } },
        orderBy: { dueDate: "desc" },
      });

      return reply.send({ payments });
    },
  );

  // Get overdue summary for a workspace
  server.get<{ Params: Static<typeof WorkspaceParams> }>(
    "/overdue-summary",
    {
      preHandler: requireManager,
      schema: { params: WorkspaceParams },
    },
    async (request, reply) => {
      const { workspaceId } = request.params;
      const now = new Date();

      const overduePayments = await prisma.payment.findMany({
        where: {
          workspaceId,
          status: { in: ["OVERDUE", "PARTIALLY_PAID"] },
        },
      });

      const summary = {
        totalOverdueCount: overduePayments.length,
        totalOverdueAmount: 0,
        brackets: {
          "0-30": { count: 0, amount: 0 },
          "30-60": { count: 0, amount: 0 },
          "60-90": { count: 0, amount: 0 },
          "90+": { count: 0, amount: 0 },
        },
      };

      overduePayments.forEach((payment) => {
        // Determine what constitutes an overdue payment. If not overdue yet but partially paid, should it count?
        // Since we query OVERDUE and PARTIALLY_PAID, let's include if dueDate < now.
        if (payment.dueDate > now && payment.status === "PARTIALLY_PAID")
          return;

        const remainingAmount = payment.amount - (payment.amountPaid || 0);
        summary.totalOverdueAmount += remainingAmount;

        const daysOverdue = Math.floor(
          (now.getTime() - payment.dueDate.getTime()) / (1000 * 60 * 60 * 24),
        );

        if (daysOverdue <= 30) {
          summary.brackets["0-30"].count++;
          summary.brackets["0-30"].amount += remainingAmount;
        } else if (daysOverdue <= 60) {
          summary.brackets["30-60"].count++;
          summary.brackets["30-60"].amount += remainingAmount;
        } else if (daysOverdue <= 90) {
          summary.brackets["60-90"].count++;
          summary.brackets["60-90"].amount += remainingAmount;
        } else {
          summary.brackets["90+"].count++;
          summary.brackets["90+"].amount += remainingAmount;
        }
      });

      return reply.send({ summary });
    },
  );

  // Record a partial payment
  server.post<{
    Params: Static<typeof PaymentIdParams>;
    Body: Static<typeof PartialPayBody>;
  }>(
    "/:id/partial-pay",
    {
      preHandler: requireManager,
      schema: { params: PaymentIdParams, body: PartialPayBody },
    },
    async (request, reply) => {
      const { workspaceId, id } = request.params;
      const { amountPaid, balancePromise, balanceNote } = request.body;

      const parsedAmount = parsePositiveMoney(amountPaid);
      if (!parsedAmount.ok) {
        return reply.status(400).send({ error: parsedAmount.error });
      }
      let parsedPromise: Date | null = null;
      if (
        balancePromise !== undefined &&
        balancePromise !== null &&
        String(balancePromise).trim() !== ""
      ) {
        parsedPromise = parseValidDate(balancePromise);
        if (!parsedPromise) {
          return reply
            .status(400)
            .send({ error: "Invalid balance promise date" });
        }
      }

      const amountValue = parsedAmount.value;

      let txResult;
      try {
        txResult = await prisma.$transaction(async (tx) => {
          // Row-level lock prevents concurrent partial-pay lost updates and overpayments
          await tx.$queryRaw`SELECT id FROM "Payment" WHERE id = ${id} AND "workspaceId" = ${workspaceId} FOR UPDATE`;

          const paymentWhere: Prisma.PaymentWhereInput = {
            id,
            workspaceId,
          };
          if (request.userRole === "LANDLORD") {
            paymentWhere.lease = { property: { ownerId: request.userId! } };
          }
          const payment = await tx.payment.findFirst({
            where: paymentWhere,
            include: { lease: { include: { tenant: true } } },
          });

          if (!payment) {
            return { kind: "not_found" as const };
          }

          if (payment.status === "PAID") {
            return { kind: "already_paid" as const };
          }

          const currentPaid = payment.amountPaid || 0;
          const remaining =
            Math.round((payment.amount - currentPaid) * 100) / 100;
          if (remaining <= 0) {
            return { kind: "already_paid" as const };
          }

          if (amountValue > remaining + 0.005) {
            return {
              kind: "overpay" as const,
              message: `Partial payment cannot exceed the remaining balance (₦${remaining.toLocaleString()}).`,
            };
          }

          const newAmountPaid =
            Math.round((currentPaid + amountValue) * 100) / 100;
          const fullyPaid = newAmountPaid >= payment.amount - 0.005;
          const receiptId = fullyPaid
            ? payment.receiptId ||
              `RCPT-${Date.now()}-${id.substring(0, 4)}`.toUpperCase()
            : payment.receiptId;

          const updated = await tx.payment.update({
            where: { payment_workspace_id: { id, workspaceId } },
            data: {
              status: fullyPaid ? "PAID" : "PARTIALLY_PAID",
              amountPaid: fullyPaid ? payment.amount : newAmountPaid,
              paidDate: fullyPaid ? new Date() : payment.paidDate,
              receiptId,
              ...(!fullyPaid
                ? {
                    balancePromise: parsedPromise,
                    balanceNote,
                  }
                : {}),
              transactions: {
                create: {
                  amount: amountValue,
                  status: "COMPLETED",
                  note: fullyPaid
                    ? "Final partial payment recorded manually"
                    : "Partial payment recorded manually",
                  receiptId: fullyPaid ? receiptId : undefined,
                },
              },
            },
          });

          return { kind: "ok" as const, payment: updated, fullyPaid };
        }, TX_OPTIONS);
      } catch (e) {
        if (isTxContentionError(e)) {
          return reply
            .status(409)
            .send({ error: "Payment is currently being processed by another request. Please try again." });
        }
        throw e;
      }

      if (txResult.kind === "not_found") {
        return reply.status(404).send({ error: "Payment not found" });
      }
      if (txResult.kind === "already_paid") {
        return reply
          .status(400)
          .send({ error: "This payment has already been settled." });
      }
      if (txResult.kind === "overpay") {
        return reply.status(400).send({ error: txResult.message });
      }

      if (txResult.fullyPaid) {
        fastify.io
          .to(`workspace:${workspaceId}`)
          .emit("PAYMENT_UPDATED", {
            paymentId: id,
            status: "PAID",
            message: `Final partial payment of ₦${amountValue} was recorded.`,
          });
        clearWorkspaceCache(workspaceId);
        return reply.send({ payment: txResult.payment, fullyPaid: true });
      }

      fastify.io
        .to(`workspace:${workspaceId}`)
        .emit("PAYMENT_UPDATED", {
          paymentId: id,
          status: "PARTIALLY_PAID",
          message: `A partial payment of ₦${amountValue} was recorded.`,
        });

      clearWorkspaceCache(workspaceId);
      return reply.send({ payment: txResult.payment, fullyPaid: false });
    },
  );

  // Review a submitted proof of payment (Manager only)
  server.patch<{
    Params: Static<typeof PaymentIdParams>;
    Body: Static<typeof ReviewPaymentBody>;
  }>(
    "/:id/review",
    {
      preHandler: [requireManager, costGuard("payment.review")],
      schema: { params: PaymentIdParams, body: ReviewPaymentBody },
    },
    async (request, reply) => {
      const { workspaceId, id } = request.params;
      const { status, rejectionReason, approvedAmountPaid } = request.body; // status expected: 'PAID' or 'REJECTED'

      if (status !== "PAID" && status !== "REJECTED") {
        return reply
          .status(400)
          .send({ error: "Status must be PAID or REJECTED" });
      }

      const paymentWhere: Prisma.PaymentWhereInput = {
        id,
        workspaceId,
      };
      if (request.userRole === "LANDLORD") {
        paymentWhere.lease = { property: { ownerId: request.userId! } };
      }

      const payment = await prisma.payment.findFirst({
        where: paymentWhere,
        include: {
          lease: {
            include: {
              tenant: { select: { id: true, email: true } },
              property: { select: { ownerId: true } },
            },
          },
          workspace: {
            select: { id: true, plan: true, subscriptionExpiresAt: true },
          },
        },
      });

      if (!payment)
        return reply.status(404).send({ error: "Payment not found" });

      const tenantEmail = payment?.lease?.tenant?.email;
      const tenantUser = tenantEmail
        ? await prisma.user.findUnique({ where: { email: tenantEmail } })
        : null;

      const socketServer = (
        fastify as FastifyInstance & { io?: RealtimeEmitter }
      ).io;
      const effectivePlan = await resolveEffectiveWorkspacePlan(
        payment.workspace,
        { io: socketServer },
      );
      const isPro = effectivePlan !== "FREE";

      // Check settlement guard BEFORE deleting PENDING transactions or mutating state
      if (payment.status === "PAID") {
        return reply
          .status(400)
          .send({ error: "This payment has already been settled." });
      }

      if (status === "REJECTED" && !rejectionReason) {
        return reply
          .status(400)
          .send({ error: "Rejection reason is required" });
      }

      // Clear any PENDING transactions for this payment so we don't duplicate them
      await prisma.paymentTransaction.deleteMany({
        where: { paymentId: id, status: "PENDING" },
      });

      let updatedPayment;
      let emailWarning: string | undefined;

      if (status === "PAID") {
        const remainingBalance = Math.max(
          0,
          Math.round((payment.amount - (payment.amountPaid || 0)) * 100) / 100,
        );
        if (approvedAmountPaid !== undefined) {
          if (
            !Number.isFinite(approvedAmountPaid) ||
            approvedAmountPaid <= 0 ||
            approvedAmountPaid > remainingBalance + 0.005
          ) {
            return reply.status(400).send({
              error: `Approved amount must be greater than 0 and cannot exceed the remaining balance (₦${remainingBalance.toLocaleString()}).`,
            });
          }
        }

        const receiptId =
          `RCPT-${Date.now()}-${id.substring(0, 4)}`.toUpperCase();

        // Handle true partial approval
        const amountReceived =
          approvedAmountPaid !== undefined
            ? Math.round(approvedAmountPaid * 100) / 100
            : remainingBalance;
        const newTotalAmountPaid =
          Math.round(((payment.amountPaid || 0) + amountReceived) * 100) / 100;

        const isPartial = newTotalAmountPaid < payment.amount - 0.005;
        const newStatus = isPartial ? "PARTIALLY_PAID" : "PAID";

        updatedPayment = await prisma.payment.update({
          where: { payment_workspace_id: { id, workspaceId } },
          data: {
            status: newStatus,
            paidDate: !isPartial ? new Date() : payment.paidDate,
            receiptId,
            amountPaid: isPartial ? newTotalAmountPaid : payment.amount,
            dueDate:
              isPartial && payment.balancePromise
                ? payment.balancePromise
                : payment.dueDate,
            transactions: {
              create: {
                amount: amountReceived,
                status: "COMPLETED",
                note: isPartial
                  ? "Proof of partial payment approved"
                  : "Proof of payment approved",
                receiptId,
                proofUrl: payment.proofUrl,
              },
            },
          },
        });

        if (tenantUser) {
          await prisma.notification.create({
            data: {
              userId: tenantUser.id,
              title: isPartial
                ? "Partial Payment Approved"
                : "Payment Approved",
              message: `Your payment of ₦${amountReceived.toLocaleString()} has been approved. Receipt ID: ${receiptId}`,
              type: "PAYMENT_APPROVED",
            },
          });

          // Trigger email notification ONLY for PRO/ENTERPRISE — never fail committed review on email limit
          if (isPro && tenantEmail) {
            try {
              await sendEmail(
                tenantEmail,
                isPartial
                  ? "Partial Payment Approved - PropertyStack"
                  : "Payment Approved - PropertyStack",
                `Your payment of ₦${amountReceived.toLocaleString()} has been approved. Your Receipt ID is ${receiptId}. You can download your official receipt from the tenant portal.`,
              );
            } catch (mailErr: unknown) {
              request.log.warn(
                { err: mailErr },
                "[PaymentReview] Approved, but email notification failed",
              );
              emailWarning =
                "Payment approved, but email notification is temporarily delayed.";
            }
          }
        }
      } else {
        // REJECTED
        const isOverdue = payment.dueDate < new Date();
        updatedPayment = await prisma.payment.update({
          where: { payment_workspace_id: { id, workspaceId } },
          data: {
            status: isOverdue ? "OVERDUE" : "PENDING",
            rejectionReason,
            proofUrl: null,
          },
        });

        if (tenantUser) {
          await prisma.notification.create({
            data: {
              userId: tenantUser.id,
              title: "Payment Proof Rejected",
              message: `Your submitted proof of payment was rejected. Reason: ${rejectionReason}`,
              type: "PAYMENT_REJECTED",
            },
          });

          // Trigger email notification ONLY for PRO/ENTERPRISE — never fail committed review on email limit
          if (isPro && tenantEmail) {
            try {
              await sendEmail(
                tenantEmail,
                "Payment Proof Rejected - PropertyStack",
                `Your submitted proof of payment for your rent has been rejected. \n\nReason: ${rejectionReason}\n\nPlease review the feedback and upload a valid proof of payment from the portal.`,
              );
            } catch (mailErr: unknown) {
              request.log.warn(
                { err: mailErr },
                "[PaymentReview] Rejected, but email notification failed",
              );
              emailWarning =
                "Payment rejected, but email notification is temporarily delayed.";
            }
          }
        }
      }

      // Emit real-time update to all members in the workspace room (Manager, Tenant, Landlord)
      fastify.io
        .to(`workspace:${workspaceId}`)
        .emit("PAYMENT_UPDATED", {
          paymentId: id,
          status: updatedPayment.status,
          message:
            status === "PAID" ? "Payment approved" : "Payment proof rejected",
        });

      if (status === "PAID") {
        const amountReceived =
          approvedAmountPaid !== undefined
            ? approvedAmountPaid
            : payment.amount - (payment.amountPaid || 0);

        await logAction({
          userId: request.userId!,
          action: "APPROVE_PAYMENT",
          entityType: "PAYMENT",
          entityId: id,
          details: `Approved proof of payment of ₦${amountReceived.toLocaleString()} for invoice ID "${id}".`,
          workspaceId,
          req: request,
        });
      } else {
        await logAction({
          userId: request.userId!,
          action: "REJECT_PAYMENT",
          entityType: "PAYMENT",
          entityId: id,
          details: `Rejected proof of payment for invoice ID "${id}". Reason: "${rejectionReason}".`,
          workspaceId,
          req: request,
        });
      }

      clearWorkspaceCache(workspaceId);

      return reply.send({
        payment: updatedPayment,
        ...(emailWarning ? { warning: emailWarning } : {}),
      });
    },
  );

  // Download PDF Receipt
  server.get<{ Params: Static<typeof PaymentIdParams> }>(
    "/:id/receipt",
    {
      schema: { params: PaymentIdParams },
    },
    async (request, reply) => {
      const { workspaceId, id } = request.params;

      const paymentWhere: Prisma.PaymentWhereInput = {
        id,
        workspaceId,
      };
      if (request.userRole === "LANDLORD") {
        paymentWhere.lease = { property: { ownerId: request.userId! } };
      } else if (request.userRole === "TENANT") {
        // Security: Scope tenant receipt access strictly to their own leases
        const tenantUser = await prisma.user.findUnique({
          where: { id: request.userId! },
          select: { email: true },
        });
        paymentWhere.lease = {
          tenant: {
            OR: [
              { id: request.userId! },
              ...(tenantUser?.email ? [{ email: tenantUser.email }] : []),
            ],
          },
        };
      }

      const payment = await prisma.payment.findFirst({
        where: paymentWhere,
        include: {
          lease: {
            include: {
              tenant: true,
              property: true,
            },
          },
          workspace: true,
        },
      });

      if (!payment || !payment.receiptId || !payment.paidDate) {
        return reply
          .status(404)
          .send({ error: "Receipt not found or payment not settled" });
      }

      const safeReceiptId = payment.receiptId.replace(/[^a-zA-Z0-9_-]/g, "");
      reply.hijack();
      reply.raw.statusCode = 200;
      reply.raw.setHeader("Content-Type", "application/pdf");
      reply.raw.setHeader(
        "Content-Disposition",
        `attachment; filename="receipt-${safeReceiptId}.pdf"`,
      );

      generateReceiptPDF(
        {
          receiptId: payment.receiptId,
          amount: payment.amount,
          paidDate: payment.paidDate,
          tenantName: payment.lease.tenant.name,
          propertyName: payment.lease.property.name,
          workspaceName: payment.workspace?.name || "PropertyStack Workspace",
          note: payment.note || undefined,
        },
        reply.raw as NodeJS.WritableStream,
      );

      return;
    },
  );

  // Send reminder for a specific payment
  server.post<{ Params: Static<typeof PaymentIdParams> }>(
    "/:id/remind",
    {
      preHandler: [requireManager, costGuard("payment.remind")],
      schema: { params: PaymentIdParams },
    },
    async (request, reply) => {
      const { workspaceId, id } = request.params;
      const paymentWhere: Prisma.PaymentWhereInput = {
        id,
        workspaceId,
      };
      if (request.userRole === "LANDLORD") {
        paymentWhere.lease = { property: { ownerId: request.userId! } };
      }

      const payment = await prisma.payment.findFirst({
        where: paymentWhere,
        include: {
          lease: {
            include: {
              tenant: true,
              property: true,
            },
          },
        },
      });

      if (!payment) {
        return reply.status(404).send({ error: "Payment not found" });
      }

      const tenant = payment.lease.tenant;
      if (!tenant.email) {
        return reply
          .status(400)
          .send({ error: "Tenant has no registered email address" });
      }

      await sendEmail(
        tenant.email,
        `Rent Payment Reminder - ${payment.lease.property.name}`,
        `Dear ${tenant.name},\n\nThis is a friendly reminder that your rent payment of ₦${payment.amount.toLocaleString()} for ${payment.lease.property.name} is due on ${new Date(payment.dueDate).toLocaleDateString()}.\n\nPlease log in to the tenant portal to view and complete your payment.\n\nBest regards,\nProperty Management Team`,
      );

      // Create a database notification for the tenant
      await prisma.notification.create({
        data: {
          userId: tenant.id,
          title: "Rent Payment Reminder",
          message: `Your payment of ₦${payment.amount.toLocaleString()} is due on ${new Date(payment.dueDate).toLocaleDateString()}.`,
          type: "PAYMENT_REMINDER",
        },
      });

      return reply.send({ success: true });
    },
  );
}
