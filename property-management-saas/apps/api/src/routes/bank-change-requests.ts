import { FastifyInstance } from "fastify";
import { Type, Static } from "@sinclair/typebox";
import { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { prisma } from "../lib/database";
import { authenticate } from "../lib/middleware";
import { logAction } from "../lib/audit";
import { clearWorkspaceCache, meCache } from "../lib/cache";
import { sendEmail } from "../lib/mailer";
import { costGuard } from "../lib/cost-guard";
import { renderEmailLayout, escapeHtml } from "../lib/email-template";

const WorkspaceParams = Type.Object({ workspaceId: Type.String() });
const RequestParams = Type.Object({
  workspaceId: Type.String(),
  requestId: Type.String(),
});
const RejectBody = Type.Object({
  rejectionReason: Type.Optional(Type.String({ maxLength: 500 })),
});

export default async function bankChangeRequestRoutes(
  fastify: FastifyInstance,
) {
  const server = fastify.withTypeProvider<TypeBoxTypeProvider>();
  server.addHook("preHandler", authenticate);

  // List bank account change requests (Landlord sees their own; Manager/SuperAdmin sees workspace requests)
  server.get<{ Params: Static<typeof WorkspaceParams> }>(
    "/",
    { schema: { params: WorkspaceParams } },
    async (request, reply) => {
      const userId = request.userId!;
      const { workspaceId } = request.params;

      const member = await prisma.workspaceMember.findUnique({
        where: { userId_workspaceId: { userId, workspaceId } },
      });

      const isSuperAdmin = request.globalUserRole === "SUPER_ADMIN";
      if (!member && !isSuperAdmin) {
        return reply.status(403).send({ error: "Forbidden" });
      }

      if (member?.role === "TENANT") {
        return reply
          .status(403)
          .send({ error: "Tenants cannot access bank change requests" });
      }

      const requests = await prisma.bankAccountChangeRequest.findMany({
        where: {
          workspaceId,
          ...(member?.role === "LANDLORD" ? { landlordId: userId } : {}),
        },
        include: {
          landlord: { select: { id: true, name: true, email: true } },
          requestedBy: { select: { id: true, name: true, email: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 50,
      });

      return reply.send({ requests });
    },
  );

  // Approve a pending bank account change request (Assigned Landlord ONLY)
  server.post<{ Params: Static<typeof RequestParams> }>(
    "/:requestId/approve",
    {
      preHandler: costGuard("owner.write"),
      schema: { params: RequestParams },
    },
    async (request, reply) => {
      const userId = request.userId!;
      const { workspaceId, requestId } = request.params;

      const changeRequest = await prisma.bankAccountChangeRequest.findFirst({
        where: { id: requestId, workspaceId },
        include: {
          landlord: { select: { id: true, name: true, email: true } },
          requestedBy: { select: { id: true, name: true, email: true } },
          workspace: { select: { id: true, name: true } },
        },
      });

      if (!changeRequest) {
        return reply
          .status(404)
          .send({ error: "Bank account change request not found" });
      }

      if (changeRequest.landlordId !== userId) {
        return reply.status(403).send({
          error:
            "Only the assigned landlord can approve this bank account change request.",
        });
      }

      if (changeRequest.status !== "PENDING") {
        return reply
          .status(400)
          .send({ error: "This request has already been processed." });
      }

      // Atomic claim inside transaction prevents concurrent double-approval / cancel race conditions
      const updatedRequest = await prisma.$transaction(async (tx) => {
        const claim = await tx.bankAccountChangeRequest.updateMany({
          where: { id: changeRequest.id, status: "PENDING" },
          data: {
            status: "APPROVED",
            respondedAt: new Date(),
          },
        });
        if (claim.count === 0) {
          return null;
        }

        const reqRecord = await tx.bankAccountChangeRequest.findUniqueOrThrow({
          where: { id: changeRequest.id },
          include: {
            landlord: { select: { id: true, name: true, email: true } },
            requestedBy: { select: { id: true, name: true, email: true } },
          },
        });

        await tx.workspaceMember.update({
          where: {
            userId_workspaceId: {
              userId: changeRequest.landlordId,
              workspaceId,
            },
          },
          data: {
            bankCode: changeRequest.proposedBankCode,
            accountNumber: changeRequest.proposedAccountNumber,
            accountName: changeRequest.proposedAccountName,
          },
        });

        return reqRecord;
      });

      if (!updatedRequest) {
        return reply
          .status(400)
          .send({ error: "This request has already been processed." });
      }

      clearWorkspaceCache(workspaceId);
      meCache.clear();

      const landlordName =
        changeRequest.landlord?.name?.trim() ||
        changeRequest.landlord?.email ||
        "Landlord";

      await prisma.notification.create({
        data: {
          userId: changeRequest.requestedById,
          type: "BANK_CHANGE_APPROVED",
          title: "Bank Account Change Approved",
          message: `${landlordName} approved the bank account change to ${changeRequest.proposedAccountNumber} (${changeRequest.proposedAccountName}). Tenants now see the updated account.`,
        },
      });

      const io = (fastify as any).io;
      if (io) {
        io.to(`user:${changeRequest.requestedById}`).emit(
          "BANK_CHANGE_RESOLVED",
          {
            requestId: changeRequest.id,
            status: "APPROVED",
            workspaceId,
          },
        );
        io.to(`user:${changeRequest.requestedById}`).emit(
          "NOTIFICATION_CREATED",
          {
            type: "BANK_CHANGE_APPROVED",
          },
        );
        io.to(`workspace-mgmt:${workspaceId}`).emit("OWNER_UPDATED", {
          ownerId: changeRequest.landlordId,
          workspaceId,
        });
      }

      if (changeRequest.requestedBy?.email) {
        const workspaceName =
          changeRequest.workspace?.name || "your workspace";
        const bodyHtml = `
          <h2 style="margin: 0 0 12px 0; color: #0A192F; font-size: 20px; font-weight: 700;">
            Bank Account Change Approved
          </h2>
          <p style="margin: 0 0 16px 0; font-size: 15px; line-height: 1.6; color: #334155;">
            <strong>${escapeHtml(landlordName)}</strong> has approved your request to change the rent payment bank account in <strong>${escapeHtml(workspaceName)}</strong>.
          </p>
          <div style="background-color: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 8px; padding: 14px 16px; margin: 0 0 16px 0;">
            <p style="margin: 0; font-size: 14px; color: #065f46;">
              <strong>New Active Account:</strong> ${escapeHtml(changeRequest.proposedAccountNumber)} · ${escapeHtml(changeRequest.proposedAccountName)} (Bank code: ${escapeHtml(changeRequest.proposedBankCode)})
            </p>
          </div>
          <p style="margin: 0; font-size: 13px; color: #64748b;">
            Tenants assigned to this landlord&apos;s properties will now see this updated account.
          </p>
        `;

        const html = renderEmailLayout({
          title: "Bank Account Change Approved",
          badge: "BANK CHANGE APPROVED",
          bodyHtml,
          recipientEmail: changeRequest.requestedBy.email,
          preheader: `${landlordName} approved the bank account update in ${workspaceName}.`,
        });

        sendEmail(
          changeRequest.requestedBy.email,
          `Bank Account Change Approved — ${workspaceName}`,
          `${landlordName} approved your bank account change request in ${workspaceName}. Active account is now ${changeRequest.proposedAccountNumber} (${changeRequest.proposedAccountName}).`,
          html,
        ).catch((err) => {
          request.log.error(
            { err },
            "[ApproveBankChange] Failed to send email to manager",
          );
        });
      }

      await logAction({
        userId,
        action: "APPROVE_BANK_ACCOUNT_CHANGE",
        entityType: "BANK_ACCOUNT_CHANGE_REQUEST",
        entityId: changeRequest.id,
        details: `Landlord ${landlordName} approved bank account change to ${changeRequest.proposedAccountNumber} (${changeRequest.proposedAccountName}).`,
        workspaceId,
        req: request,
      });

      return reply.send({ success: true, request: updatedRequest });
    },
  );

  // Reject a pending bank account change request (Assigned Landlord ONLY)
  server.post<{
    Params: Static<typeof RequestParams>;
    Body: Static<typeof RejectBody>;
  }>(
    "/:requestId/reject",
    {
      preHandler: costGuard("owner.write"),
      schema: { params: RequestParams, body: RejectBody },
    },
    async (request, reply) => {
      const userId = request.userId!;
      const { workspaceId, requestId } = request.params;
      const { rejectionReason } = request.body || {};

      const changeRequest = await prisma.bankAccountChangeRequest.findFirst({
        where: { id: requestId, workspaceId },
        include: {
          landlord: { select: { id: true, name: true, email: true } },
          requestedBy: { select: { id: true, name: true, email: true } },
          workspace: { select: { id: true, name: true } },
        },
      });

      if (!changeRequest) {
        return reply
          .status(404)
          .send({ error: "Bank account change request not found" });
      }

      if (changeRequest.landlordId !== userId) {
        return reply.status(403).send({
          error:
            "Only the assigned landlord can reject this bank account change request.",
        });
      }

      if (changeRequest.status !== "PENDING") {
        return reply
          .status(400)
          .send({ error: "This request has already been processed." });
      }

      const trimmedReason = rejectionReason?.trim() || null;

      const rejectClaim = await prisma.bankAccountChangeRequest.updateMany({
        where: { id: changeRequest.id, status: "PENDING" },
        data: {
          status: "REJECTED",
          rejectionReason: trimmedReason,
          respondedAt: new Date(),
        },
      });
      if (rejectClaim.count === 0) {
        return reply
          .status(400)
          .send({ error: "This request has already been processed." });
      }

      const updatedRequest = await prisma.bankAccountChangeRequest.findUniqueOrThrow({
        where: { id: changeRequest.id },
        include: {
          landlord: { select: { id: true, name: true, email: true } },
          requestedBy: { select: { id: true, name: true, email: true } },
        },
      });

      const landlordName =
        changeRequest.landlord?.name?.trim() ||
        changeRequest.landlord?.email ||
        "Landlord";
      const reasonSuffix = trimmedReason ? ` Reason: ${trimmedReason}` : "";

      await prisma.notification.create({
        data: {
          userId: changeRequest.requestedById,
          type: "BANK_CHANGE_REJECTED",
          title: "Bank Account Change Rejected",
          message: `${landlordName} rejected your request to change the rent payment bank account.${reasonSuffix}`,
        },
      });

      const io = (fastify as any).io;
      if (io) {
        io.to(`user:${changeRequest.requestedById}`).emit(
          "BANK_CHANGE_RESOLVED",
          {
            requestId: changeRequest.id,
            status: "REJECTED",
            workspaceId,
          },
        );
        io.to(`user:${changeRequest.requestedById}`).emit(
          "NOTIFICATION_CREATED",
          {
            type: "BANK_CHANGE_REJECTED",
          },
        );
        io.to(`workspace-mgmt:${workspaceId}`).emit("OWNER_UPDATED", {
          ownerId: changeRequest.landlordId,
          workspaceId,
        });
      }

      if (changeRequest.requestedBy?.email) {
        const workspaceName =
          changeRequest.workspace?.name || "your workspace";
        const bodyHtml = `
          <h2 style="margin: 0 0 12px 0; color: #0A192F; font-size: 20px; font-weight: 700;">
            Bank Account Change Rejected
          </h2>
          <p style="margin: 0 0 16px 0; font-size: 15px; line-height: 1.6; color: #334155;">
            <strong>${escapeHtml(landlordName)}</strong> declined your request to update the rent payment bank account in <strong>${escapeHtml(workspaceName)}</strong>.
          </p>
          ${
            trimmedReason
              ? `<div style="background-color: #fef2f2; border: 1px solid #fecaca; border-radius: 8px; padding: 14px 16px; margin: 0 0 16px 0;"><p style="margin: 0; font-size: 14px; color: #991b1b;"><strong>Reason:</strong> ${escapeHtml(trimmedReason)}</p></div>`
              : ""
          }
          <p style="margin: 0; font-size: 13px; color: #64748b;">
            The landlord&apos;s previous bank account remains active for tenants.
          </p>
        `;

        const html = renderEmailLayout({
          title: "Bank Account Change Rejected",
          badge: "BANK CHANGE REJECTED",
          bodyHtml,
          recipientEmail: changeRequest.requestedBy.email,
          preheader: `${landlordName} rejected the bank account change in ${workspaceName}.`,
        });

        sendEmail(
          changeRequest.requestedBy.email,
          `Bank Account Change Rejected — ${workspaceName}`,
          `${landlordName} rejected your request to change the rent payment bank account in ${workspaceName}.${reasonSuffix}\n\nThe existing bank account remains active.`,
          html,
        ).catch((err) => {
          request.log.error(
            { err },
            "[RejectBankChange] Failed to send email to manager",
          );
        });
      }

      await logAction({
        userId,
        action: "REJECT_BANK_ACCOUNT_CHANGE",
        entityType: "BANK_ACCOUNT_CHANGE_REQUEST",
        entityId: changeRequest.id,
        details: `Landlord ${landlordName} rejected bank account change to ${changeRequest.proposedAccountNumber}.${reasonSuffix}`,
        workspaceId,
        req: request,
      });

      return reply.send({ success: true, request: updatedRequest });
    },
  );

  // Cancel a pending bank account change request (Property Manager ONLY)
  server.post<{ Params: Static<typeof RequestParams> }>(
    "/:requestId/cancel",
    { schema: { params: RequestParams } },
    async (request, reply) => {
      const userId = request.userId!;
      const { workspaceId, requestId } = request.params;

      const member = await prisma.workspaceMember.findUnique({
        where: { userId_workspaceId: { userId, workspaceId } },
      });
      if (!member || member.role !== "PROPERTY_MANAGER") {
        return reply
          .status(403)
          .send({ error: "Only Property Managers can cancel change requests" });
      }

      const changeRequest = await prisma.bankAccountChangeRequest.findFirst({
        where: { id: requestId, workspaceId },
      });
      if (!changeRequest) {
        return reply
          .status(404)
          .send({ error: "Bank account change request not found" });
      }
      if (changeRequest.status !== "PENDING") {
        return reply
          .status(400)
          .send({ error: "Only pending requests can be cancelled" });
      }

      const cancelClaim = await prisma.bankAccountChangeRequest.updateMany({
        where: { id: changeRequest.id, status: "PENDING" },
        data: { status: "CANCELLED", respondedAt: new Date() },
      });
      if (cancelClaim.count === 0) {
        return reply
          .status(400)
          .send({ error: "Only pending requests can be cancelled" });
      }

      await logAction({
        userId,
        action: "CANCEL_BANK_ACCOUNT_CHANGE",
        entityType: "BANK_ACCOUNT_CHANGE_REQUEST",
        entityId: changeRequest.id,
        details: `Manager cancelled pending bank account change request to ${changeRequest.proposedAccountNumber}.`,
        workspaceId,
        req: request,
      });

      const io = (fastify as any).io;
      if (io) {
        io.to(`user:${changeRequest.landlordId}`).emit(
          "BANK_CHANGE_RESOLVED",
          {
            requestId: changeRequest.id,
            status: "CANCELLED",
            workspaceId,
          },
        );
        io.to(`workspace-mgmt:${workspaceId}`).emit("OWNER_UPDATED", {
          ownerId: changeRequest.landlordId,
          workspaceId,
        });
      }

      return reply.send({ success: true });
    },
  );
}
