import { FastifyInstance } from "fastify";
import { prisma } from "../lib/database";
import { Prisma } from "@prisma/client";
import { Type, Static } from "@sinclair/typebox";
import { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { authenticate } from "../lib/middleware";
import { isSafeAssetUri } from "../lib/url-security";
import { ensureLeaseExpirySchema } from "../lib/lease-expiry-schema";
import { sortLeasesByUrgency } from "../lib/lease-dates";
import {
  reconcileWorkspaceIfPastDue,
  type RealtimeEmitter,
} from "../services/subscription-lifecycle";

const TenantParams = Type.Object({ tenantId: Type.String() });
const MaintenanceBody = Type.Object({
  propertyId: Type.Optional(Type.String()),
  description: Type.Optional(Type.String()),
  imageUrl: Type.Optional(Type.String()),
});

export default async function publicRoutes(fastify: FastifyInstance) {
  const server = fastify.withTypeProvider<TypeBoxTypeProvider>();

  // Get tenant public profile (for the portal)
  server.get<{ Params: Static<typeof TenantParams> }>(
    "/tenants/:tenantId",
    {
      preHandler: authenticate, // Security: Enforce authentication to prevent scraping
      schema: { params: TenantParams },
    },
    async (request, reply) => {
      const { tenantId } = request.params;

      await ensureLeaseExpirySchema();

      const tenant = await prisma.tenant.findUnique({
        where: { id: tenantId, deletedAt: null },
        include: {
          leases: {
            where: {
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
          },
          workspace: {
            select: {
              name: true,
              id: true,
              members: {
                where: {
                  userId: request.userId,
                  role: { in: ["PROPERTY_MANAGER", "LANDLORD"] },
                },
              },
            },
          },
          maintenanceRequests: {
            orderBy: { createdAt: "desc" },
            include: { property: { select: { id: true, name: true } } },
          },
        },
      });

      if (!tenant) {
        return reply
          .status(404)
          .send({ error: "Tenant not found or has been deactivated" });
      }

      // Security Check: User must either be the tenant themselves (by ID or email) OR a member of the workspace OR a super admin
      const requestUser = await prisma.user.findUnique({
        where: { id: request.userId! },
        select: { email: true },
      });
      const isSelf =
        tenant.id === request.userId ||
        Boolean(
          requestUser?.email &&
            tenant.email &&
            requestUser.email.trim().toLowerCase() ===
              tenant.email.trim().toLowerCase(),
        );
      const isWorkspaceMember =
        tenant.workspace?.members && tenant.workspace.members.length > 0;

      if (
        !isSelf &&
        !isWorkspaceMember &&
        request.globalUserRole !== "SUPER_ADMIN"
      ) {
        return reply
          .status(403)
          .send({ error: "Unauthorized to view this tenant profile" });
      }

      // Security: Strip sensitive data from public response — no PII, no bank details
      const sortedLeases = sortLeasesByUrgency(tenant.leases || []);
      const sanitizedLeases = sortedLeases.map((lease) => ({
        id: lease.id,
        status: lease.status,
        startDate: lease.startDate,
        endDate: lease.endDate,
        property: lease.property
          ? {
              id: lease.property.id,
              name: lease.property.name,
              address: lease.property.address,
            }
          : null,
        unit: lease.unit
          ? {
              id: lease.unit.id,
              unitNumber: lease.unit.unitNumber,
              type: lease.unit.type,
              status: lease.unit.status,
            }
          : null,
        renewalOffers: (lease.renewalOffers || []).map((offer) => ({
          id: offer.id,
          leaseId: offer.leaseId,
          newRent: offer.newRent,
          newStartDate: offer.newStartDate,
          newEndDate: offer.newEndDate,
          terms: offer.terms,
          status: offer.status,
          sentAt: offer.sentAt,
        })),
        // Bank details intentionally excluded from public endpoint
      }));

      return reply.send({
        tenant: {
          id: tenant.id,
          name: tenant.name,
          // email and phone intentionally excluded from public endpoint
          workspace: tenant.workspace
            ? { name: tenant.workspace.name, id: tenant.workspace.id }
            : null,
          leases: sanitizedLeases,
          // maintenanceRequests intentionally excluded from public endpoint
        },
      });
    },
  );

  // Submit a new maintenance request from the tenant portal
  server.post<{
    Params: Static<typeof TenantParams>;
    Body: Static<typeof MaintenanceBody>;
  }>(
    "/tenants/:tenantId/maintenance",
    {
      preHandler: authenticate, // Security: Require authentication to prevent IDOR/spam
      schema: { params: TenantParams, body: MaintenanceBody },
    },
    async (request, reply) => {
      const { tenantId } = request.params;
      const { propertyId, description, imageUrl } = request.body;

      if (!propertyId || !description) {
        return reply
          .status(400)
          .send({ error: "Property ID and description are required" });
      }

      if (description.length > 2000) {
        return reply.status(400).send({ error: "Description is too long" });
      }

      if (imageUrl && !isSafeAssetUri(imageUrl)) {
        return reply
          .status(400)
          .send({ error: "Image must be a valid HTTP(S) or image URL" });
      }

      // Verify tenant exists
      const tenant = await prisma.tenant.findUnique({
        where: { id: tenantId, deletedAt: null },
      });

      if (!tenant) {
        return reply.status(404).send({ error: "Tenant not found" });
      }

      // Security: Verify the requester is either this tenant (by email/ID) or workspace management (never another tenant)
      const requestUser = await prisma.user.findUnique({
        where: { id: request.userId! },
        select: { email: true },
      });
      const isSelf =
        tenant.id === request.userId ||
        Boolean(
          requestUser?.email &&
            tenant.email &&
            requestUser.email.trim().toLowerCase() ===
              tenant.email.trim().toLowerCase(),
        );
      const isWorkspaceManagement = await prisma.workspaceMember.findFirst({
        where: {
          userId: request.userId!,
          workspaceId: tenant.workspaceId,
          role: { in: ["PROPERTY_MANAGER", "LANDLORD"] },
        },
      });

      if (!isSelf && !isWorkspaceManagement) {
        return reply
          .status(403)
          .send({ error: "You are not authorized to submit requests for this tenant" });
      }

      // Determine the workspace
      const workspaceId = tenant.workspaceId;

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
          if (workspace?.plan === "FREE") {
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
              tenantId,
              propertyId,
              workspaceId,
              description,
              imageUrl,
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

      return reply.status(201).send({ request: maintenanceRequest });
    },
  );
}
