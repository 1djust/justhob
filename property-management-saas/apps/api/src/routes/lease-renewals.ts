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
import { clearWorkspaceCache } from "../lib/cache";
import { ensureLeaseExpirySchema } from "../lib/lease-expiry-schema";
import {
  calendarDaysRemaining,
  resolveRestoredLeaseStatus,
} from "../lib/lease-dates";
import { sendEmail } from "../lib/mailer";
import { escapeHtml } from "../lib/email-template";
import {
  reconcileWorkspaceExpiredLeases,
  type RealtimeEmitter,
} from "../services/lease-expiry-lifecycle";

function getPublicFrontendUrl(): string {
  const raw = (
    process.env.FRONTEND_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    "https://propertystack.vercel.app"
  )
    .trim()
    .replace(/\/$/, "");
  return raw || "https://propertystack.vercel.app";
}

function buildManagementRenewalEmail(params: {
  recipientName: string;
  bodyLines: string[];
  ctaLabel: string;
}): { text: string; html: string } {
  const renewalsUrl = `${getPublicFrontendUrl()}/link?view=renewals`;
  const safeName = escapeHtml(params.recipientName);
  const safeUrl = escapeHtml(renewalsUrl);
  const safeCta = escapeHtml(params.ctaLabel);
  const htmlParagraphs = params.bodyLines
    .map(
      (line) =>
        `<p style="margin: 0 0 16px 0; font-size: 15px; line-height: 1.6; color: #334155;">${escapeHtml(line)}</p>`,
    )
    .join("");

  return {
    text:
      `Hello ${params.recipientName},\n\n` +
      `${params.bodyLines.join("\n\n")}\n\n` +
      `${params.ctaLabel}: ${renewalsUrl}`,
    html:
      `<p style="margin: 0 0 16px 0; font-size: 15px; line-height: 1.6; color: #334155;">Hello ${safeName},</p>` +
      htmlParagraphs +
      `<p style="margin: 0 0 20px 0; text-align: center;">` +
      `<a href="${safeUrl}" style="display: inline-block; background-color: #0066FF; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 12px 24px; border-radius: 8px;">${safeCta}</a>` +
      `</p>` +
      `<p style="margin: 0; font-size: 13px; line-height: 1.5; color: #64748b;">Or copy this link into your browser: <a href="${safeUrl}" style="color: #0066FF; text-decoration: underline;">${safeUrl}</a></p>`,
  };
}

function buildTenantRenewalOfferEmail(params: {
  tenantName: string;
  propertyLabel: string;
  newRent: number;
}): { text: string; html: string } {
  const downloadUrl = `${getPublicFrontendUrl()}/download`;
  const formattedRent = `₦${params.newRent.toLocaleString()}`;
  const safeName = escapeHtml(params.tenantName);
  const safeProperty = escapeHtml(params.propertyLabel);
  const safeRent = escapeHtml(formattedRent);
  const safeUrl = escapeHtml(downloadUrl);

  return {
    text:
      `Hello ${params.tenantName},\n\n` +
      `You have received a lease renewal offer for ${params.propertyLabel} at ${formattedRent} per year.\n\n` +
      `Open the PropertyStack mobile app to review the terms and accept or decline this renewal offer.\n` +
      `Need the mobile app? Download it here: ${downloadUrl}`,
    html:
      `<p style="margin: 0 0 16px 0; font-size: 15px; line-height: 1.6; color: #334155;">Hello ${safeName},</p>` +
      `<p style="margin: 0 0 16px 0; font-size: 15px; line-height: 1.6; color: #334155;">You have received a lease renewal offer for <strong>${safeProperty}</strong> at <strong>${safeRent}</strong> per year.</p>` +
      `<p style="margin: 0 0 20px 0; font-size: 15px; line-height: 1.6; color: #334155;">Open the <strong>PropertyStack mobile app</strong> to review the offer details and accept or decline directly from your home screen.</p>` +
      `<p style="margin: 0 0 20px 0; text-align: center;">` +
      `<a href="${safeUrl}" style="display: inline-block; background-color: #0066FF; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 12px 24px; border-radius: 8px;">Get the PropertyStack Mobile App</a>` +
      `</p>` +
      `<p style="margin: 0; font-size: 13px; line-height: 1.5; color: #64748b;">Need the app? Visit <a href="${safeUrl}" style="color: #0066FF; text-decoration: underline;">${safeUrl}</a> on your phone.</p>`,
  };
}

async function findTenantUserAccount(
  tenantId: string,
  tenantEmail: string | null | undefined,
): Promise<{ id: string; email: string; name: string | null } | null> {
  const normalizedEmail = tenantEmail?.trim() || null;
  return prisma.user.findFirst({
    where: {
      OR: [
        { id: tenantId },
        ...(normalizedEmail
          ? [{ email: { equals: normalizedEmail, mode: "insensitive" as const } }]
          : []),
      ],
    },
    select: { id: true, email: true, name: true },
  });
}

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
const LandlordReviewBody = Type.Object({
  approve: Type.Boolean(),
  reason: Type.Optional(Type.String()),
});
const ExpiryPipelineQuery = Type.Object({
  includeAll: Type.Optional(Type.String()),
});

type PipelineStage =
  | "AWAITING_LANDLORD_APPROVAL"
  | "AWAITING_TENANT_RESPONSE"
  | "DECLINED"
  | "EXPIRED_HOLDOVER"
  | "URGENT_30D"
  | "UPCOMING_90D"
  | "HEALTHY";

const MANAGER_STAGE_PRIORITY: Record<PipelineStage, number> = {
  EXPIRED_HOLDOVER: 0,
  DECLINED: 1,
  URGENT_30D: 2,
  AWAITING_LANDLORD_APPROVAL: 3,
  AWAITING_TENANT_RESPONSE: 4,
  UPCOMING_90D: 5,
  HEALTHY: 6,
};

const LANDLORD_STAGE_PRIORITY: Record<PipelineStage, number> = {
  AWAITING_LANDLORD_APPROVAL: 0,
  EXPIRED_HOLDOVER: 1,
  URGENT_30D: 2,
  DECLINED: 3,
  AWAITING_TENANT_RESPONSE: 4,
  UPCOMING_90D: 5,
  HEALTHY: 6,
};

export default async function leaseRenewalRoutes(fastify: FastifyInstance) {
  const server = fastify.withTypeProvider<TypeBoxTypeProvider>();
  server.addHook("preHandler", authenticate);
  server.addHook("preHandler", verifyWorkspaceAccess);

  // Lease Expiry & Renewal Pipeline (Management only, role-scoped for Landlords)
  server.get<{
    Params: Static<typeof WorkspaceParams>;
    Querystring: Static<typeof ExpiryPipelineQuery>;
  }>(
    "/leases/expiry-pipeline",
    {
      preHandler: requireManagement,
      schema: { params: WorkspaceParams, querystring: ExpiryPipelineQuery },
    },
    async (request, reply) => {
      const { workspaceId } = request.params;
      const userRole = request.userRole!;
      const userId = request.userId!;
      const includeAll =
        String(request.query?.includeAll || "").toLowerCase() === "true";

      const socketServer = (
        fastify as FastifyInstance & { io?: RealtimeEmitter }
      ).io;
      await reconcileWorkspaceExpiredLeases(workspaceId, socketServer, {
        force: true,
      });
      await ensureLeaseExpirySchema();

      const [workspace, leases] = await Promise.all([
        prisma.workspace.findUnique({
          where: { id: workspaceId },
          select: { requireLandlordRenewalApproval: true },
        }),
        prisma.lease.findMany({
          where: {
            endDate: { not: null },
            tenant: { workspaceId, deletedAt: null },
            property: {
              deletedAt: null,
              ...(userRole === "LANDLORD" ? { ownerId: userId } : {}),
            },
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
            tenant: { select: { id: true, name: true, email: true, phone: true } },
            property: {
              select: {
                id: true,
                name: true,
                address: true,
                ownerId: true,
                owner: { select: { id: true, name: true, email: true } },
              },
            },
            unit: { select: { id: true, unitNumber: true, status: true } },
            renewalOffers: { orderBy: { sentAt: "desc" }, take: 5 },
          },
        }),
      ]);

      const now = new Date();
      const summary = {
        expiredHoldover: 0,
        urgent30Days: 0,
        upcoming90Days: 0,
        awaitingLandlordApproval: 0,
        awaitingTenantResponse: 0,
        declined: 0,
        totalActionable: 0,
      };

      const items: Array<{
        leaseId: string;
        leaseStatus: string;
        startDate: Date;
        endDate: Date;
        yearlyRent: number;
        daysRemaining: number;
        isExpired: boolean;
        stage: PipelineStage;
        tenant: { id: string; name: string; email: string | null; phone: string | null };
        property: {
          id: string;
          name: string;
          address: string;
          ownerId: string | null;
          owner: { id: string; name: string | null; email: string } | null;
        };
        unit: { id: string; unitNumber: string; status: string } | null;
        latestOffer: {
          id: string;
          leaseId: string;
          newRent: number;
          newStartDate: Date;
          newEndDate: Date;
          terms: string | null;
          status: string;
          sentAt: Date;
          respondedAt: Date | null;
          landlordApprovedAt: Date | null;
          landlordRejectionReason: string | null;
        } | null;
        canRenew: boolean;
        canEndTenancy: boolean;
        canLandlordReview: boolean;
      }> = [];

      for (const lease of leases) {
        if (!lease.endDate) continue;
        const daysRemaining = calendarDaysRemaining(lease.endDate, now);
        const isExpired = lease.status === "EXPIRED" || daysRemaining < 0;
        const latestOffer = lease.renewalOffers[0] ?? null;

        let stage: PipelineStage;
        if (latestOffer?.status === "PENDING_LANDLORD_APPROVAL") {
          stage = "AWAITING_LANDLORD_APPROVAL";
          summary.awaitingLandlordApproval += 1;
        } else if (latestOffer?.status === "PENDING") {
          stage = "AWAITING_TENANT_RESPONSE";
          summary.awaitingTenantResponse += 1;
        } else if (
          latestOffer?.status === "REJECTED" ||
          latestOffer?.status === "LANDLORD_REJECTED"
        ) {
          stage = "DECLINED";
          summary.declined += 1;
        } else if (isExpired) {
          stage = "EXPIRED_HOLDOVER";
        } else if (daysRemaining <= 30) {
          stage = "URGENT_30D";
          summary.urgent30Days += 1;
        } else if (daysRemaining <= 90) {
          stage = "UPCOMING_90D";
          summary.upcoming90Days += 1;
        } else {
          stage = "HEALTHY";
        }

        if (isExpired) {
          summary.expiredHoldover += 1;
        }

        if (stage !== "HEALTHY") {
          summary.totalActionable += 1;
        }

        if (stage === "HEALTHY" && !includeAll) continue;

        const hasOpenOffer =
          latestOffer?.status === "PENDING" ||
          latestOffer?.status === "PENDING_LANDLORD_APPROVAL";

        items.push({
          leaseId: lease.id,
          leaseStatus: lease.status,
          startDate: lease.startDate,
          endDate: lease.endDate,
          yearlyRent: lease.yearlyRent,
          daysRemaining,
          isExpired,
          stage,
          tenant: lease.tenant,
          property: lease.property,
          unit: lease.unit,
          latestOffer: latestOffer
            ? {
                id: latestOffer.id,
                leaseId: latestOffer.leaseId,
                newRent: latestOffer.newRent,
                newStartDate: latestOffer.newStartDate,
                newEndDate: latestOffer.newEndDate,
                terms: latestOffer.terms,
                status: latestOffer.status,
                sentAt: latestOffer.sentAt,
                respondedAt: latestOffer.respondedAt,
                landlordApprovedAt: latestOffer.landlordApprovedAt,
                landlordRejectionReason: latestOffer.landlordRejectionReason,
              }
            : null,
          canRenew:
            userRole === "PROPERTY_MANAGER" &&
            !hasOpenOffer &&
            (lease.status === "ACTIVE" || lease.status === "EXPIRED"),
          canEndTenancy: userRole === "PROPERTY_MANAGER" && isExpired,
          canLandlordReview:
            stage === "AWAITING_LANDLORD_APPROVAL" &&
            Boolean(lease.property.ownerId) &&
            lease.property.ownerId === userId,
        });
      }

      const priorityMap =
        userRole === "LANDLORD"
          ? LANDLORD_STAGE_PRIORITY
          : MANAGER_STAGE_PRIORITY;

      items.sort((a, b) => {
        const diff = priorityMap[a.stage] - priorityMap[b.stage];
        if (diff !== 0) return diff;
        return a.daysRemaining - b.daysRemaining;
      });

      return reply.send({
        workspaceSettings: {
          requireLandlordRenewalApproval:
            workspace?.requireLandlordRenewalApproval ?? true,
        },
        summary,
        items,
      });
    },
  );

  // List all pending renewal offers for the workspace (Management only)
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

      await ensureLeaseExpirySchema();

      const offers = await prisma.leaseRenewalOffer.findMany({
        where: {
          status: { in: ["PENDING", "PENDING_LANDLORD_APPROVAL"] },
          lease: {
            tenant: { workspaceId, deletedAt: null },
            property: {
              deletedAt: null,
              ...(userRole === "LANDLORD" ? { ownerId: userId } : {}),
            },
          },
        },
        include: {
          lease: {
            include: {
              tenant: { select: { id: true, name: true, email: true } },
              property: {
                select: {
                  id: true,
                  name: true,
                  address: true,
                  ownerId: true,
                  owner: { select: { id: true, name: true, email: true } },
                },
              },
              unit: { select: { id: true, unitNumber: true } },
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
        landlordApprovedAt: o.landlordApprovedAt,
        landlordRejectionReason: o.landlordRejectionReason,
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

      await ensureLeaseExpirySchema();

      const [lease, workspace] = await Promise.all([
        prisma.lease.findUnique({
          where: { id },
          include: {
            tenant: true,
            unit: { select: { id: true, unitNumber: true, status: true } },
            property: {
              include: {
                owner: { select: { id: true, name: true, email: true } },
              },
            },
          },
        }),
        prisma.workspace.findUnique({
          where: { id: workspaceId },
          select: { requireLandlordRenewalApproval: true },
        }),
      ]);

      if (!lease || lease.tenant.workspaceId !== workspaceId) {
        return reply
          .status(404)
          .send({ error: "Lease not found in this workspace" });
      }

      if (["TERMINATED", "REJECTED"].includes(lease.status)) {
        return reply.status(400).send({
          error: `Cannot send a renewal offer for a ${lease.status.toLowerCase()} lease.`,
        });
      }

      if (
        lease.status === "EXPIRED" &&
        (lease.renewedToLeaseId !== null || lease.unit?.status === "VACANT")
      ) {
        return reply.status(400).send({
          error:
            "Cannot renew a historical or vacated expired lease. Assign a new lease instead.",
        });
      }

      const existingPending = await prisma.leaseRenewalOffer.findFirst({
        where: {
          leaseId: id,
          status: { in: ["PENDING", "PENDING_LANDLORD_APPROVAL"] },
        },
      });

      if (existingPending) {
        return reply.status(400).send({
          error:
            existingPending.status === "PENDING_LANDLORD_APPROVAL"
              ? "A renewal offer is already awaiting landlord approval for this lease"
              : "A renewal offer is already pending for this lease",
        });
      }

      const requireApproval = workspace?.requireLandlordRenewalApproval ?? true;
      const ownerId = lease.property.ownerId;
      const needsLandlordApproval =
        requireApproval && Boolean(ownerId) && ownerId !== request.userId;

      const offer = await prisma.leaseRenewalOffer.create({
        data: {
          leaseId: id,
          newRent: parsedRent.value,
          newStartDate: parsedStart,
          newEndDate: parsedEnd,
          terms,
          status: needsLandlordApproval ? "PENDING_LANDLORD_APPROVAL" : "PENDING",
          proposedById: request.userId,
        },
      });

      await prisma.lease.update({
        where: { id },
        data: { status: "PENDING_RENEWAL" },
      });

      const propertyLabel = lease.unit
        ? `${lease.property.name} (Unit ${lease.unit.unitNumber})`
        : lease.property.name;

      if (needsLandlordApproval && ownerId) {
        // Notify assigned landlord for approval before notifying tenant
        const notification = await prisma.notification.create({
          data: {
            userId: ownerId,
            title: "Renewal Approval Needed",
            message: `A lease renewal offer of ₦${offer.newRent.toLocaleString()} for ${lease.tenant.name} (${propertyLabel}) awaits your approval before being sent to the tenant.`,
            type: "LEASE_RENEWAL_APPROVAL_NEEDED",
          },
        });

        request.server.io
          .to(`user:${ownerId}`)
          .emit("NOTIFICATION_CREATED", notification);
        request.server.io
          .to(`user:${ownerId}`)
          .emit("LEASE_RENEWAL_APPROVAL_NEEDED", {
            leaseId: id,
            offerId: offer.id,
          });
        request.server.io
          .to(`workspace-mgmt:${workspaceId}`)
          .emit("LEASE_RENEWAL_APPROVAL_NEEDED", {
            leaseId: id,
            offerId: offer.id,
          });
        request.server.io
          .to(`workspace:${workspaceId}`)
          .emit("LEASE_UPDATED", { leaseId: id });

        if (lease.property.owner?.email) {
          const landlordEmail = buildManagementRenewalEmail({
            recipientName: lease.property.owner.name || "Landlord",
            bodyLines: [
              `Your property manager has proposed a lease renewal for ${lease.tenant.name} at ${propertyLabel} with proposed yearly rent of ₦${offer.newRent.toLocaleString()}.`,
              "Please review and approve or decline this renewal offer before it is sent to the tenant.",
            ],
            ctaLabel: "Review & Approve in Lease Renewals",
          });
          sendEmail(
            lease.property.owner.email,
            `Renewal Approval Needed - ${propertyLabel}`,
            landlordEmail.text,
            landlordEmail.html,
          ).catch((err) => {
            fastify.log.warn(
              { err },
              `[LeaseRenewal] Non-fatal landlord email error for lease ${id}`,
            );
          });
        }
      } else {
        // Notify tenant directly (approval bypassed or no assigned landlord)
        const tenantUser = await findTenantUserAccount(
          lease.tenant.id,
          lease.tenant.email,
        );
        if (tenantUser) {
          const notification = await prisma.notification.create({
            data: {
              userId: tenantUser.id,
              title: "Lease Renewal Offer",
              message: `You have received a new lease renewal offer for ₦${offer.newRent.toLocaleString()}. Please review and respond.`,
              type: "LEASE_RENEWAL_OFFER",
            },
          });

          request.server.io
            .to(`user:${tenantUser.id}`)
            .emit("NOTIFICATION_CREATED", notification);
        }

        const room = `workspace:${workspaceId}`;
        request.server.io.to(room).emit("LEASE_UPDATED", { leaseId: id });

        if (tenantUser) {
          request.server.io
            .to(`user:${tenantUser.id}`)
            .emit("LEASE_RENEWAL_OFFER", {
              leaseId: id,
              offerId: offer.id,
              message: "You have received a new lease renewal offer.",
            });

          if (lease.tenant.email) {
            request.server.io
              .to(`user:${lease.tenant.email}`)
              .emit("LEASE_RENEWAL_OFFER", {
                leaseId: id,
                offerId: offer.id,
              });
          }
        }

        if (lease.tenant.email) {
          const tenantOfferEmail = buildTenantRenewalOfferEmail({
            tenantName: lease.tenant.name,
            propertyLabel,
            newRent: offer.newRent,
          });
          sendEmail(
            lease.tenant.email,
            `Lease Renewal Offer - ${propertyLabel}`,
            tenantOfferEmail.text,
            tenantOfferEmail.html,
          ).catch((err) => {
            fastify.log.warn(
              { err },
              `[LeaseRenewal] Non-fatal tenant email error for lease ${id}`,
            );
          });
        }
      }

      clearWorkspaceCache(workspaceId);
      return reply
        .status(201)
        .send({ offer, awaitingLandlordApproval: needsLandlordApproval });
    },
  );

  // Landlord approves or declines a proposed renewal offer before it goes to the tenant
  server.put<{
    Params: Static<typeof RespondOfferParams>;
    Body: Static<typeof LandlordReviewBody>;
  }>(
    "/leases/:id/renewal-offer/:offerId/landlord-review",
    {
      preHandler: requireManagement,
      schema: { params: RespondOfferParams, body: LandlordReviewBody },
    },
    async (request, reply) => {
      const { workspaceId, id, offerId } = request.params;
      const { approve, reason } = request.body;
      const userId = request.userId!;

      await ensureLeaseExpirySchema();

      const offer = await prisma.leaseRenewalOffer.findUnique({
        where: { id: offerId },
        include: {
          lease: {
            include: {
              tenant: true,
              unit: { select: { id: true, unitNumber: true } },
              property: { select: { id: true, name: true, ownerId: true } },
            },
          },
        },
      });

      if (
        !offer ||
        offer.leaseId !== id ||
        offer.lease.tenant.workspaceId !== workspaceId
      ) {
        return reply.status(404).send({ error: "Renewal offer not found" });
      }

      if (
        !offer.lease.property.ownerId ||
        offer.lease.property.ownerId !== userId
      ) {
        return reply.status(403).send({
          error:
            "Only the assigned landlord for this property can approve or decline renewal terms",
        });
      }

      if (offer.status !== "PENDING_LANDLORD_APPROVAL") {
        return reply.status(400).send({
          error: "This renewal offer is not awaiting landlord approval",
        });
      }

      const trimmedReason =
        (reason || "").trim() || "Declined by landlord";

      const txResult = await prisma.$transaction(async (tx) => {
        const claim = await tx.leaseRenewalOffer.updateMany({
          where: { id: offerId, status: "PENDING_LANDLORD_APPROVAL" },
          data: approve
            ? {
                status: "PENDING",
                landlordApprovedAt: new Date(),
                landlordApprovedById: userId,
                landlordRejectionReason: null,
              }
            : {
                status: "LANDLORD_REJECTED",
                respondedAt: new Date(),
                landlordRejectionReason: trimmedReason,
              },
        });
        if (claim.count === 0) return null;

        const updatedOffer = await tx.leaseRenewalOffer.findUniqueOrThrow({
          where: { id: offerId },
        });

        if (!approve) {
          const restoredStatus = resolveRestoredLeaseStatus(
            offer.lease.endDate,
          );
          await tx.lease.update({
            where: { id: offer.lease.id },
            data: { status: restoredStatus },
          });
        }

        return updatedOffer;
      });

      if (!txResult) {
        return reply.status(400).send({
          error: "This renewal offer has already been reviewed",
        });
      }

      const propertyLabel = offer.lease.unit
        ? `${offer.lease.property.name} (Unit ${offer.lease.unit.unitNumber})`
        : offer.lease.property.name;

      const managers = await prisma.workspaceMember.findMany({
        where: { workspaceId, role: "PROPERTY_MANAGER" },
        include: { user: { select: { id: true, name: true, email: true } } },
      });

      if (approve) {
        // Now forward offer to tenant
        const tenantUser = await findTenantUserAccount(
          offer.lease.tenant.id,
          offer.lease.tenant.email,
        );
        if (tenantUser) {
          const tenantNotif = await prisma.notification.create({
            data: {
              userId: tenantUser.id,
              title: "Lease Renewal Offer",
              message: `You have received a new lease renewal offer for ₦${txResult.newRent.toLocaleString()}. Please review and respond.`,
              type: "LEASE_RENEWAL_OFFER",
            },
          });
          fastify.io
            .to(`user:${tenantUser.id}`)
            .emit("NOTIFICATION_CREATED", tenantNotif);
          fastify.io
            .to(`user:${tenantUser.id}`)
            .emit("LEASE_RENEWAL_OFFER", {
              leaseId: id,
              offerId: txResult.id,
              message: "You have received a new lease renewal offer.",
            });
          if (offer.lease.tenant.email) {
            fastify.io
              .to(`user:${offer.lease.tenant.email}`)
              .emit("LEASE_RENEWAL_OFFER", {
                leaseId: id,
                offerId: txResult.id,
              });
          }
        }

        if (offer.lease.tenant.email) {
          const tenantOfferEmail = buildTenantRenewalOfferEmail({
            tenantName: offer.lease.tenant.name,
            propertyLabel,
            newRent: txResult.newRent,
          });
          sendEmail(
            offer.lease.tenant.email,
            `Lease Renewal Offer - ${propertyLabel}`,
            tenantOfferEmail.text,
            tenantOfferEmail.html,
          ).catch((err) => {
            fastify.log.warn(
              { err },
              `[LandlordReview] Non-fatal tenant email error for lease ${id}`,
            );
          });
        }

        for (const m of managers) {
          const notif = await prisma.notification.create({
            data: {
              userId: m.userId,
              title: "Renewal Approved by Landlord",
              message: `The landlord approved the renewal offer for ${offer.lease.tenant.name} (${propertyLabel}). It has been sent to the tenant.`,
              type: "LEASE_RENEWAL_LANDLORD_APPROVED",
            },
          });
          fastify.io
            .to(`user:${m.userId}`)
            .emit("NOTIFICATION_CREATED", notif);
        }

        fastify.io
          .to(`workspace-mgmt:${workspaceId}`)
          .emit("LEASE_RENEWAL_LANDLORD_APPROVED", {
            leaseId: id,
            offerId: txResult.id,
          });
      } else {
        for (const m of managers) {
          const notif = await prisma.notification.create({
            data: {
              userId: m.userId,
              title: "Renewal Declined by Landlord",
              message: `The landlord declined the proposed renewal for ${offer.lease.tenant.name} (${propertyLabel}): "${trimmedReason}".`,
              type: "LEASE_RENEWAL_LANDLORD_REJECTED",
            },
          });
          fastify.io
            .to(`user:${m.userId}`)
            .emit("NOTIFICATION_CREATED", notif);
          if (m.user.email) {
            const managerEmail = buildManagementRenewalEmail({
              recipientName: m.user.name || "Manager",
              bodyLines: [
                `The landlord declined the proposed lease renewal for ${offer.lease.tenant.name} at ${propertyLabel}.`,
                `Reason: ${trimmedReason}`,
                "You can revise the terms and submit a new proposal in Lease Renewals.",
              ],
              ctaLabel: "Open Lease Renewals",
            });
            sendEmail(
              m.user.email,
              `Renewal Declined by Landlord - ${propertyLabel}`,
              managerEmail.text,
              managerEmail.html,
            ).catch((err) => {
              fastify.log.warn(
                { err },
                `[LandlordReview] Non-fatal manager email error for lease ${id}`,
              );
            });
          }
        }

        fastify.io
          .to(`workspace-mgmt:${workspaceId}`)
          .emit("LEASE_RENEWAL_LANDLORD_REJECTED", {
            leaseId: id,
            offerId: txResult.id,
            reason: trimmedReason,
          });
      }

      fastify.io
        .to(`workspace:${workspaceId}`)
        .emit("LEASE_UPDATED", { leaseId: id });
      clearWorkspaceCache(workspaceId);

      return reply.send({ offer: txResult });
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

      // Security: Only the assigned TENANT may accept or reject a tenant renewal offer
      if (userRole !== "TENANT") {
        return reply.status(403).send({
          error: "Only the assigned tenant can respond to a renewal offer",
        });
      }

      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { email: true },
      });

      const isAssignedTenant =
        offer.lease.tenantId === userId ||
        Boolean(
          user?.email &&
            offer.lease.tenant.email &&
            offer.lease.tenant.email.trim().toLowerCase() ===
              user.email.trim().toLowerCase(),
        );

      if (!isAssignedTenant) {
        return reply.status(403).send({
          error: "You are not authorized to respond to this renewal offer",
        });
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
            data: { status: "EXPIRED", renewedToLeaseId: newLease.id },
          });

          if (offer.lease.unitId) {
            await tx.unit.update({
              where: { id: offer.lease.unitId },
              data: { status: "OCCUPIED" },
            });
          }

          return { updatedOffer, newLease };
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

          return { updatedOffer, newLease: null };
        }
      });

      if (!txResult) {
        return reply
          .status(400)
          .send({ error: "Offer has already been responded to" });
      }

      const { updatedOffer, newLease } = txResult;

      // Notify workspace managers and ONLY the property's assigned landlord
      const managerMembers = await prisma.workspaceMember.findMany({
        where: { workspaceId, role: "PROPERTY_MANAGER" },
        select: { userId: true },
      });
      const recipientIds = new Set<string>(managerMembers.map((m) => m.userId));
      if (offer.lease.property?.ownerId) {
        recipientIds.add(offer.lease.property.ownerId);
      }

      for (const recipientId of recipientIds) {
        const notif = await prisma.notification.create({
          data: {
            userId: recipientId,
            title:
              accept && newLease
                ? "Lease Renewal Accepted"
                : "Lease Renewal Rejected",
            message:
              accept && newLease
                ? `Tenant ${offer.lease.tenant.name} accepted the lease renewal offer.`
                : `Tenant ${offer.lease.tenant.name} rejected the lease renewal offer.`,
            type: accept && newLease ? "LEASE_RENEWED" : "LEASE_RENEWAL_REJECTED",
          },
        });
        fastify.io
          .to(`user:${recipientId}`)
          .emit("NOTIFICATION_CREATED", notif);
      }

      if (accept && newLease) {
        fastify.io
          .to(`workspace-mgmt:${workspaceId}`)
          .emit("LEASE_RENEWED", {
            leaseId: newLease.id,
            message: `Tenant ${offer.lease.tenant.name} accepted the lease renewal offer.`,
          });
      } else {
        fastify.io
          .to(`workspace-mgmt:${workspaceId}`)
          .emit("LEASE_RENEWAL_REJECTED", {
            leaseId: offer.lease.id,
            message: `Tenant ${offer.lease.tenant.name} rejected the lease renewal offer.`,
          });
      }

      fastify.io
        .to(`workspace:${workspaceId}`)
        .emit("LEASE_UPDATED", { leaseId: newLease?.id || offer.lease.id });
      clearWorkspaceCache(workspaceId);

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
          Boolean(
            user?.email &&
              lease.tenant.email &&
              lease.tenant.email.trim().toLowerCase() ===
                user.email.trim().toLowerCase(),
          );
        if (!isAssignedTenant) {
          return reply.status(403).send({ error: "Forbidden" });
        }
      }

      const offers = await prisma.leaseRenewalOffer.findMany({
        where: {
          leaseId: id,
          ...(userRole === "TENANT"
            ? { status: { in: ["PENDING", "ACCEPTED", "REJECTED"] } }
            : {}),
        },
        orderBy: { sentAt: "desc" },
      });

      const sanitizedOffers =
        userRole === "TENANT"
          ? offers.map(
              ({ landlordRejectionReason: _landlordRejectionReason, ...rest }) =>
                rest,
            )
          : offers;

      return reply.send({ offers: sanitizedOffers });
    },
  );
}
