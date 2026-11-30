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

import { Prisma } from "@prisma/client";

const WorkspaceParams = Type.Object({ workspaceId: Type.String() });
const LeaseIdParams = Type.Object({
  workspaceId: Type.String(),
  id: Type.String(),
});

const UpdateLeaseBody = Type.Object({
  startDate: Type.Optional(Type.String()),
  endDate: Type.Optional(Type.String()),
  yearlyRent: Type.Optional(Type.Number()),
  status: Type.Optional(Type.String()),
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

      const dataToUpdate: any = {};
      if (startDate !== undefined) dataToUpdate.startDate = new Date(startDate);
      if (endDate !== undefined)
        dataToUpdate.endDate = endDate ? new Date(endDate) : null;
      if (yearlyRent !== undefined) dataToUpdate.yearlyRent = yearlyRent;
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
}
