import { FastifyInstance } from "fastify";
import { prisma } from "../lib/database";
import {
  authenticate,
  verifyWorkspaceAccess,
  requireManagement,
} from "../lib/middleware";
import { Type, Static } from "@sinclair/typebox";
import { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";

const WorkspaceParams = Type.Object({ workspaceId: Type.String() });

export default async function timelineRoutes(fastify: FastifyInstance) {
  const server = fastify.withTypeProvider<TypeBoxTypeProvider>();

  // Apply auth and workspace access middleware to all routes in this plugin
  server.addHook("preHandler", authenticate);
  server.addHook("preHandler", verifyWorkspaceAccess);

  // Get hierarchical timeline data: Properties -> Units -> Leases
  server.get<{
    Params: Static<typeof WorkspaceParams>;
    Querystring: { year?: string };
  }>(
    "/",
    {
      preHandler: requireManagement,
      schema: { params: WorkspaceParams },
    },
    async (request, reply) => {
      const { workspaceId } = request.params;
      const { year } = request.query || {};
      const userRole = request.userRole!;
      const userId = request.userId!;

      const rawYear = year !== undefined ? String(year).trim() : String(new Date().getFullYear());
      if (!/^\d{4}$/.test(rawYear)) {
        return reply.status(400).send({ error: "Invalid year parameter" });
      }
      const targetYear = parseInt(rawYear, 10);
      if (Number.isNaN(targetYear) || targetYear < 1970 || targetYear > 2100) {
        return reply.status(400).send({ error: "Year must be between 1970 and 2100" });
      }
      const startOfYear = new Date(targetYear, 0, 1);
      const endOfYear = new Date(targetYear, 11, 31, 23, 59, 59);

      // Security (M-3): Landlords should only see their own properties on the timeline
      const propertyWhereClause: import("@prisma/client").Prisma.PropertyWhereInput = {
        workspaceId,
        deletedAt: null,
      };
      if (userRole === "LANDLORD") {
        propertyWhereClause.ownerId = userId;
      }

      // Fetch all properties for the workspace, including units, and active leases for the year
      const properties = await prisma.property.findMany({
        where: propertyWhereClause,
        include: {
          units: {
            include: {
              leases: {
                where: {
                  // Only include leases that overlap with the target year
                  // They start before end of year AND (end after start of year OR have no end date)
                  startDate: { lte: endOfYear },
                  OR: [{ endDate: { gte: startOfYear } }, { endDate: null }],
                  AND: [
                    {
                      OR: [
                        { status: { in: ["ACTIVE", "PENDING_RENEWAL"] } },
                        {
                          status: "EXPIRED",
                          renewedToLeaseId: null,
                          unit: { status: "OCCUPIED" },
                        },
                      ],
                    },
                  ],
                },
                include: {
                  tenant: {
                    select: { id: true, name: true, email: true, phone: true },
                  },
                },
                orderBy: { startDate: "asc" },
              },
            },
            orderBy: { unitNumber: "asc" },
          },
        },
        orderBy: { name: "asc" },
      });

      return reply.send({ properties, year: targetYear });
    },
  );
}
