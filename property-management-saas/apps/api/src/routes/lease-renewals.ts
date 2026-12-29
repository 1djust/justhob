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
import { parsePositiveMoney, parseValidDate } from "../lib/validation";

const WorkspaceParams = Type.Object({ workspaceId: Type.String() });
const RenewalOfferParams = Type.Object({
  workspaceId: Type.String(),
  id: Type.String(),
});
const RenewalOfferBody = Type.Object({
  newRent: Type.Union([Type.String(), Type.Number()]),
  newStartDate: Type.String(),
  newEndDate: Type.String(),
  terms: Type.Optional(Type.String()),
});
const RespondOfferParams = Type.Object({
  workspaceId: Type.String(),
  id: Type.String(),
  offerId: Type.String(),
});
const RespondOfferBody = Type.Object({ accept: Type.Boolean() });

export default async function leaseRenewalRoutes(fastify: FastifyInstance) {
  const server = fastify.withTypeProvider<TypeBoxTypeProvider>();
  server.addHook("preHandler", authenticate);
  server.addHook("preHandler", verifyWorkspaceAccess);

  // List all renewal offers for the workspace (Management only)
  server.get<{ Params: Static<typeof WorkspaceParams> }>(
    "/leases/renewals",
    {
      preHandler: requireManagement,
      schema: { params: WorkspaceParams },
    },
    async (request, reply) => {
      const { workspaceId } = request.params;
      const userRole = request.userRole!;
      const userId = request.userId!;

      const offers = await prisma.leaseRenewalOffer.findMany({
        where: {
          status: "PENDING",
          lease: {
            tenant: { workspaceId },
            ...(userRole === "LANDLORD"
              ? { property: { ownerId: userId } }
              : {}),
          },
        },
        include: {
          lease: {
            include: {
              tenant: { select: { id: true, name: true, email: true } },
              property: { select: { id: true, name: true, address: true } },
            },
          },
        },
        orderBy: { sentAt: "desc" },
      });

      // Map to the shape the frontend expects
      const renewals = offers.map((o) => ({
        id: o.id,
        leaseId: o.leaseId,
        proposedRent: o.newRent,
        proposedStartDate: o.newStartDate,
        proposedEndDate: o.newEndDate,
        terms: o.terms,
        status: o.status,
        sentAt: o.sentAt,
        respondedAt: o.respondedAt,
        initiatedBy: "MANAGER",
        lease: o.lease,
      }));

      return reply.send({ renewals });
    },
  );

  // Manager sends a renewal offer to a tenant
  server.post<{
    Params: Static<typeof RenewalOfferParams>;
    Body: Static<typeof RenewalOfferBody>;
  }>(
    "/leases/:id/renewal-offer",
    {
      preHandler: requireManager,
      schema: { params: RenewalOfferParams, body: RenewalOfferBody },
    },
    async (request, reply) => {
      const { workspaceId, id } = request.params;
      const { newRent, newStartDate, newEndDate, terms } = request.body;

      if (newRent === undefined || newRent === null || !newStartDate || !newEndDate) {
        return reply
          .status(400)
          .send({ error: "New rent amount and dates are required" });
      }

      const parsedRent = parsePositiveMoney(newRent);
      if (!parsedRent.ok) {
        return reply
          .status(400)
          .send({ error: parsedRent.error.replace("Amount", "New rent") });
      }
      const parsedStart = parseValidDate(newStartDate);
      const parsedEnd = parseValidDate(newEndDate);
      if (!parsedStart || !parsedEnd) {
        return reply
          .status(400)
          .send({ error: "Invalid renewal start or end date" });
      }
      if (parsedEnd.getTime() <= parsedStart.getTime()) {
        return reply
          .status(400)
          .send({ error: "Renewal end date must be after start date" });
      }

      const lease = await prisma.lease.findUnique({
        where: { id },
        include: { tenant: true },
      });

      if (!lease || lease.tenant.workspaceId !== workspaceId) {
        return reply
          .status(404)
          .send({ error: "Lease not found in this workspace" });
      }

      if (["TERMINATED", "EXPIRED", "REJECTED"].includes(lease.status)) {
        return reply.status(400).send({
          error: `Cannot send a renewal offer for a ${lease.status.toLowerCase()} lease.`,
        });
      }

      const existingPending = await prisma.leaseRenewalOffer.findFirst({
        where: { leaseId: id, status: "PENDING" },
      });

      if (existingPending) {
        return reply
          .status(400)
          .send({ error: "A renewal offer is already pending for this lease" });
      }

      const offer = await prisma.leaseRenewalOffer.create({
        data: {
          leaseId: id,
          newRent: parsedRent.value,
          newStartDate: parsedStart,
          newEndDate: parsedEnd,
          terms,
        },
      });

      await prisma.lease.update({
        where: { id },
        data: { status: "PENDING_RENEWAL" },
      });

      // Notify tenant
      const tenantUser = await prisma.user.findUnique({
        where: { email: lease.tenant.email || "" },
      });
      if (tenantUser) {
        const notification = await prisma.notification.create({
          data: {
            userId: tenantUser.id,
            title: "Lease Renewal Offer",
            message: `You have received a new lease renewal offer for ₦${offer.newRent}. Please review and respond.`,
            type: "LEASE_RENEWAL_OFFER",
          },
        });

        // Emit to user room
        request.server.io
          .to(`user:${tenantUser.id}`)
          .emit("NOTIFICATION_CREATED", notification);
      }

      // Emit real-time update to the workspace
      const room = `workspace:${workspaceId}`;
      console.log(`[LeaseRenewal] Emitting LEASE_UPDATED to room ${room}`);
      request.server.io
        .to(room)
        .emit("LEASE_UPDATED", { leaseId: id });

      // Targeted emission to the tenant if they are online
      if (tenantUser) {
        const userRoom = `user:${tenantUser.id}`;
        const emailRoom = `user:${lease.tenant.email}`;

        console.log(
          `[LeaseRenewal] Emitting LEASE_RENEWAL_OFFER to rooms: ${userRoom}, ${emailRoom}`,
        );

        request.server.io
          .to(userRoom)
          .emit("LEASE_RENEWAL_OFFER", {
            leaseId: id,
            offerId: offer.id,
            message: "You have received a new lease renewal offer.",
          });

        if (lease.tenant.email) {
          request.server.io
            .to(emailRoom)
            .emit("LEASE_RENEWAL_OFFER", {
              leaseId: id,
              offerId: offer.id,
            });
        }
      }

      return reply.status(201).send({ offer });
    },
  );

  // Tenant responds to a renewal offer
  server.put<{
    Params: Static<typeof RespondOfferParams>;
    Body: Static<typeof RespondOfferBody>;
  }>(
    "/leases/:id/renewal-offer/:offerId/respond",
    {
      schema: { params: RespondOfferParams, body: RespondOfferBody },
    },
    async (request, reply) => {
      const { workspaceId, id, offerId } = request.params;
      const { accept } = request.body;
      const userId = request.userId!;
      const userRole = request.userRole!;

      const offer = await prisma.leaseRenewalOffer.findUnique({
        where: { id: offerId },
        include: {
          lease: {
            include: {
              tenant: true,
              property: { select: { ownerId: true } },
            },
          },
        },
      });

      if (
        !offer ||
        offer.leaseId !== id ||
        offer.lease.tenant.workspaceId !== workspaceId
      ) {
        return reply.status(404).send({ error: "Offer not found" });
      }

      // Security: Enforce strict ownership for TENANT and LANDLORD roles
      if (userRole === "TENANT") {
        const user = await prisma.user.findUnique({
          where: { id: userId },
          select: { email: true },
        });

        const isAssignedTenant =
          offer.lease.tenantId === userId ||
          Boolean(user?.email && offer.lease.tenant.email === user.email);

        if (!isAssignedTenant) {
          return reply.status(403).send({
            error: "You are not authorized to respond to this renewal offer",
          });
        }
      } else if (userRole === "LANDLORD") {
        if (offer.lease.property?.ownerId !== userId) {
          return reply.status(403).send({
            error: "You are not authorized to respond to this renewal offer",
          });
        }
      }

      if (offer.status !== "PENDING") {
        return reply
          .status(400)
          .send({ error: "Offer has already been responded to" });
      }

      // Atomic transition inside a transaction prevents duplicate lease creation under concurrency
      const txResult = await prisma.$transaction(async (tx) => {
        const claim = await tx.leaseRenewalOffer.updateMany({
          where: { id: offerId, status: "PENDING" },
          data: {
            status: accept ? "ACCEPTED" : "REJECTED",
            respondedAt: new Date(),
          },
        });
        if (claim.count === 0) {
          return null;
        }

        const updatedOffer = await tx.leaseRenewalOffer.findUniqueOrThrow({
          where: { id: offerId },
        });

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

          await tx.lease.update({
            where: { id: offer.lease.id },
            data: { status: "EXPIRED" },
          });

          return { updatedOffer, newLease };
        } else {
          const otherPendingOffers = await tx.leaseRenewalOffer.count({
            where: {
              leaseId: offer.lease.id,
              status: "PENDING",
              id: { not: offerId },
            },
          });

          if (otherPendingOffers === 0) {
            await tx.lease.update({
              where: { id: offer.lease.id },
              data: { status: "ACTIVE" },
            });
          }

          return { updatedOffer, newLease: null };
        }
      });

      if (!txResult) {
        return reply
          .status(400)
          .send({ error: "Offer has already been responded to" });
      }

      const { updatedOffer, newLease } = txResult;

      if (accept && newLease) {
        // Notify managers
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
              title: "Lease Renewal Accepted",
              message: `Tenant ${offer.lease.tenant.name} accepted the lease renewal offer.`,
              type: "LEASE_RENEWED",
            },
          });
        }

        fastify.io
          .to(`workspace-mgmt:${workspaceId}`)
          .emit("LEASE_RENEWED", {
            leaseId: newLease.id,
            message: `Tenant ${offer.lease.tenant.name} accepted the lease renewal offer.`,
          });
      } else {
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
              title: "Lease Renewal Rejected",
              message: `Tenant ${offer.lease.tenant.name} rejected the lease renewal offer.`,
              type: "LEASE_RENEWAL_REJECTED",
            },
          });
        }

        fastify.io
          .to(`workspace-mgmt:${workspaceId}`)
          .emit("LEASE_RENEWAL_REJECTED", {
            leaseId: offer.lease.id,
            message: `Tenant ${offer.lease.tenant.name} rejected the lease renewal offer.`,
          });
      }

      return reply.send({ offer: updatedOffer });
    },
  );

  // Get all renewal offers for a lease
  server.get<{ Params: Static<typeof RenewalOfferParams> }>(
    "/leases/:id/renewal-offers",
    {
      schema: { params: RenewalOfferParams },
    },
    async (request, reply) => {
      const { workspaceId, id } = request.params;
      const userId = request.userId!;
      const userRole = request.userRole!;

      const lease = await prisma.lease.findUnique({
        where: { id },
        include: {
          tenant: true,
          property: { select: { ownerId: true } },
        },
      });

      if (!lease || lease.tenant.workspaceId !== workspaceId) {
        return reply
          .status(404)
          .send({ error: "Lease not found in this workspace" });
      }

      // Security: Enforce strict landlord/tenant ownership on renewal offer reads
      if (userRole === "LANDLORD" && lease.property?.ownerId !== userId) {
        return reply.status(403).send({ error: "Forbidden" });
      }
      if (userRole === "TENANT") {
        const user = await prisma.user.findUnique({
          where: { id: userId },
          select: { email: true },
        });
        const isAssignedTenant =
          lease.tenantId === userId ||
          Boolean(user?.email && lease.tenant.email === user.email);
        if (!isAssignedTenant) {
          return reply.status(403).send({ error: "Forbidden" });
        }
      }

      const offers = await prisma.leaseRenewalOffer.findMany({
        where: { leaseId: id },
        orderBy: { sentAt: "desc" },
      });

      return reply.send({ offers });
    },
  );
}
