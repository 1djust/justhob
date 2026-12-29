import { FastifyInstance } from "fastify";
import { prisma } from "../lib/database";
import {
  authenticate,
  verifyWorkspaceAccess,
  requireManager,
  requireManagement,
} from "../lib/middleware";
import { Type, Static } from "@sinclair/typebox";
import { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";

import { Prisma, LeaseStatus } from "@prisma/client";
import { logAction } from "../lib/audit";
import { clearWorkspaceCache } from "../lib/cache";
import { costGuard } from "../lib/cost-guard";
import { parsePositiveMoney, parseValidDate } from "../lib/validation";

const WorkspaceParams = Type.Object({ workspaceId: Type.String() });
const LeaseIdParams = Type.Object({
  workspaceId: Type.String(),
  id: Type.String(),
});

const UpdateLeaseBody = Type.Object({
  startDate: Type.Optional(Type.String()),
  endDate: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  yearlyRent: Type.Optional(Type.Number()),
  status: Type.Optional(Type.Enum(LeaseStatus)),
});

const LandlordSignBody = Type.Object({
  signatureUrl: Type.String(),
});

export default async function leaseRoutes(fastify: FastifyInstance) {
  const server = fastify.withTypeProvider<TypeBoxTypeProvider>();
  server.addHook("preHandler", authenticate);
  server.addHook("preHandler", verifyWorkspaceAccess);

  // List all leases in a workspace (Management only)
  server.get<{ Params: Static<typeof WorkspaceParams> }>(
    "/",
    {
      preHandler: requireManagement,
      schema: { params: WorkspaceParams },
    },
    async (request, reply) => {
      const { workspaceId } = request.params;
      const userRole = request.userRole!;
      const userId = request.userId!;

      const whereClause: Prisma.LeaseWhereInput = {
        property: {
          workspaceId,
          ...(userRole === "LANDLORD" ? { ownerId: userId } : {}),
        },
      };

      const leases = await prisma.lease.findMany({
        where: whereClause,
        include: {
          tenant: { select: { id: true, name: true } },
          property: { select: { id: true, name: true } },
          unit: { select: { id: true, unitNumber: true } },
        },
        orderBy: { createdAt: "desc" },
      });

      return reply.send({ leases });
    },
  );

  // Update lease (Requires Manager role)
  server.patch<{
    Params: Static<typeof LeaseIdParams>;
    Body: Static<typeof UpdateLeaseBody>;
  }>(
    "/:id",
    {
      preHandler: requireManager,
      schema: { params: LeaseIdParams, body: UpdateLeaseBody },
    },
    async (request, reply) => {
      const { workspaceId, id } = request.params;
      const { startDate, endDate, yearlyRent, status } = request.body;

      // Ensure the lease belongs to the workspace
      const existingLease = await prisma.lease.findFirst({
        where: { id, property: { workspaceId } },
      });

      if (!existingLease) {
        return reply
          .status(404)
          .send({ error: "Lease not found in this workspace" });
      }

      const dataToUpdate: Prisma.LeaseUpdateInput = {};
      let nextStart = existingLease.startDate;
      let nextEnd = existingLease.endDate;

      if (startDate !== undefined) {
        const parsedStart = parseValidDate(startDate);
        if (!parsedStart) {
          return reply.status(400).send({ error: "Invalid start date" });
        }
        nextStart = parsedStart;
        dataToUpdate.startDate = parsedStart;
      }
      if (endDate !== undefined) {
        if (endDate === null || endDate === "") {
          nextEnd = null;
          dataToUpdate.endDate = null;
        } else {
          const parsedEnd = parseValidDate(endDate);
          if (!parsedEnd) {
            return reply.status(400).send({ error: "Invalid end date" });
          }
          nextEnd = parsedEnd;
          dataToUpdate.endDate = parsedEnd;
        }
      }
      if (nextEnd && nextEnd.getTime() <= nextStart.getTime()) {
        return reply
          .status(400)
          .send({ error: "End date must be after start date" });
      }
      if (yearlyRent !== undefined) {
        const parsedRent = parsePositiveMoney(yearlyRent);
        if (!parsedRent.ok) {
          return reply.status(400).send({ error: parsedRent.error.replace("Amount", "Yearly rent") });
        }
        dataToUpdate.yearlyRent = parsedRent.value;
      }
      if (status !== undefined) dataToUpdate.status = status;

      const lease = await prisma.lease.update({
        where: { id },
        data: dataToUpdate,
      });

      fastify.io
        .to(`workspace:${workspaceId}`)
        .emit("LEASE_UPDATED", {
          leaseId: id,
          message: "Lease status changed",
        });

      return reply.send({ lease });
    },
  );

  // Landlord signs a lease awaiting landlord signature, then forwards it to the Tenant
  server.post<{
    Params: Static<typeof LeaseIdParams>;
    Body: Static<typeof LandlordSignBody>;
  }>(
    "/:id/landlord-sign",
    {
      preHandler: [requireManagement, costGuard("lease.workflow")], // Security: Prevent tenants from forging landlord signatures
      schema: { params: LeaseIdParams, body: LandlordSignBody },
    },
    async (request, reply) => {
      const { workspaceId, id } = request.params;
      const userId = request.userId!;
      const trimmedSignature = request.body.signatureUrl.trim();

      if (
        !trimmedSignature ||
        !/^(https?:\/\/|data:(application\/pdf|image\/))/i.test(trimmedSignature)
      ) {
        return reply.status(400).send({
          error: "Signed agreement must be a valid PDF or image upload URL",
        });
      }

      const existingLease = await prisma.lease.findFirst({
        where: {
          id,
          property: {
            workspaceId,
            ...(request.userRole === "LANDLORD" ? { ownerId: userId } : {}),
          },
        },
        include: {
          tenant: true,
          property: { select: { id: true, name: true, ownerId: true } },
          unit: { select: { id: true, unitNumber: true } },
        },
      });

      if (!existingLease) {
        return reply
          .status(404)
          .send({ error: "Lease not found or you are not the assigned landlord" });
      }

      if (existingLease.status !== "PENDING_LANDLORD_SIGNATURE") {
        return reply.status(400).send({
          error: "This lease is not currently awaiting landlord signature",
        });
      }

      const guard = await prisma.lease.updateMany({
        where: { id, status: "PENDING_LANDLORD_SIGNATURE" },
        data: {
          landlordSignatureUrl: trimmedSignature,
          legalDocUrl: trimmedSignature,
          landlordSignedAt: new Date(),
          status: "LANDLORD_SIGNED",
        },
      });

      if (guard.count === 0) {
        return reply.status(400).send({
          error: "This lease has already been signed by the landlord",
        });
      }

      const updatedLease = await prisma.lease.findUniqueOrThrow({ where: { id } });

      // Notify Property Managers that Landlord has signed and sent it back to them to forward to Tenant
      (async () => {
        try {
          const managers = await prisma.workspaceMember.findMany({
            where: { workspaceId, role: "PROPERTY_MANAGER" },
            include: { user: { select: { id: true, name: true, email: true } } },
          });
          const landlordUser = await prisma.user.findUnique({
            where: { id: userId },
            select: { name: true },
          });
          const landlordName = landlordUser?.name || "The Landlord";
          const { sendEmail } = await import("../lib/mailer");

          for (const m of managers) {
            const notif = await prisma.notification.create({
              data: {
                userId: m.userId,
                type: "LANDLORD_SIGNED_LEASE",
                title: "Landlord Signed Lease — Ready to Send to Tenant",
                message: `${landlordName} has signed the lease agreement for ${existingLease.tenant.name} (${existingLease.property.name}). Open Tenants to send it to the tenant.`,
              },
            });
            fastify.io.to(`user:${m.userId}`).emit("NOTIFICATION_CREATED", notif);

            if (m.user.email) {
              await sendEmail(
                m.user.email,
                `Landlord Signed Lease for ${existingLease.tenant.name} - Ready to Send to Tenant`,
                `Hello ${m.user.name || "Manager"},\n\n` +
                  `${landlordName} has signed the lease agreement for ${existingLease.tenant.name} (${existingLease.property.name}) and sent it back to you.\n\n` +
                  `Please open PropertyStack and click "Send to Tenant" so the tenant can review and sign it.`,
              );
            }
          }
        } catch (err) {
          fastify.log.error(err, `[LandlordSign] Failed to notify managers for lease ${id}`);
        }
      })();

      fastify.io.to(`workspace:${workspaceId}`).emit("LEASE_UPDATED", {
        leaseId: id,
        message: "Landlord signed lease and returned it to manager",
      });

      await logAction({
        userId,
        action: "LANDLORD_SIGN_LEASE",
        entityType: "LEASE",
        entityId: id,
        details: `Landlord signed lease agreement for tenant "${existingLease.tenant.name}" and returned it to manager.`,
        workspaceId,
        req: request,
      });

      clearWorkspaceCache(workspaceId);
      return reply.send({ success: true, lease: updatedLease });
    },
  );
}
