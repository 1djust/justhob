import { FastifyInstance } from "fastify";
import { prisma } from "../lib/database";
import {
  authenticate,
  verifyWorkspaceAccess,
  requireManager,
  requireManagement,
} from "../lib/middleware";
import { sendEmail } from "../lib/mailer";
import { costGuard } from "../lib/cost-guard";
import { logAction } from "../lib/audit";
import { Type, Static } from "@sinclair/typebox";
import { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { Prisma, MaintenanceStatus, MaintenancePriority } from "@prisma/client";
import { maintenanceCache, clearWorkspaceCache, CACHE_TTL } from "../lib/cache";
import {
  resolveEffectiveWorkspacePlan,
  type RealtimeEmitter,
} from "../services/subscription-lifecycle";

const WorkspaceParams = Type.Object({ workspaceId: Type.String() });
const MaintenanceQuery = Type.Object({ status: Type.Optional(Type.String()) });
const MaintenanceParams = Type.Object({
  workspaceId: Type.String(),
  id: Type.String(),
});
const MessageBody = Type.Object({ content: Type.String() });
const UpdateStatusBody = Type.Object({
  status: Type.Optional(Type.Enum(MaintenanceStatus)),
  priority: Type.Optional(Type.Enum(MaintenancePriority)),
  vendor: Type.Optional(Type.String()),
});

export default async function maintenanceRoutes(fastify: FastifyInstance) {
  const server = fastify.withTypeProvider<TypeBoxTypeProvider>();
  server.addHook("preHandler", authenticate);
  server.addHook("preHandler", verifyWorkspaceAccess);

  // List all maintenance requests for a workspace (Management only)
  server.get<{
    Params: Static<typeof WorkspaceParams>;
    Querystring: Static<typeof MaintenanceQuery> & {
      page?: string;
      limit?: string;
    };
  }>(
    "/",
    {
      preHandler: requireManagement,
      schema: { params: WorkspaceParams },
    },
    async (request, reply) => {
      const { workspaceId } = request.params;
      const { status, page = "1", limit = "20" } = request.query || {};
      const pageNum = Math.max(1, parseInt(page as string, 10) || 1);
      const limitNum = Math.max(
        1,
        Math.min(100, parseInt(limit as string, 10) || 20),
      );
      const skip = (pageNum - 1) * limitNum;

      const userId = request.userId!;
      const userRole = request.userRole!;
      const cacheKey = `${userId}:${workspaceId}:${status || "ALL"}:${pageNum}:${limitNum}`;
      const now = Date.now();
      const cached = maintenanceCache.get(cacheKey);
      if (cached && cached.expiresAt > now) {
        return reply.send(cached.response);
      }

      const whereClause: Prisma.MaintenanceRequestWhereInput = {
        workspaceId,
        ...(status ? { status: status as MaintenanceStatus } : {}),
      };

      if (userRole === "LANDLORD") {
        whereClause.property = { ownerId: userId };
      }

      const [requests, total] = await Promise.all([
        prisma.maintenanceRequest.findMany({
          where: whereClause,
          include: {
            tenant: { select: { id: true, name: true, phone: true } },
            property: { select: { id: true, name: true, address: true } },
          },
          orderBy: { createdAt: "desc" },
          skip,
          take: limitNum,
        }),
        prisma.maintenanceRequest.count({ where: whereClause }),
      ]);

      const responseBody = {
        requests,
        pagination: {
          total,
          page: pageNum,
          pageSize: limitNum,
          totalPages: Math.ceil(total / limitNum),
        },
      };

      maintenanceCache.set(cacheKey, {
        response: responseBody,
        expiresAt: Date.now() + CACHE_TTL,
      });

      return reply.send(responseBody);
    },
  );

  // Get maintenance request conversation history
  server.get<{ Params: Static<typeof MaintenanceParams> }>(
    "/:id/messages",
    {
      schema: { params: MaintenanceParams },
    },
    async (request, reply) => {
      const { workspaceId, id } = request.params;

      const ticketWhere: Prisma.MaintenanceRequestWhereInput = {
        id,
        workspaceId,
      };
      if (request.userRole === "LANDLORD") {
        ticketWhere.property = { ownerId: request.userId! };
      } else if (request.userRole === "TENANT") {
        const tenantUser = await prisma.user.findUnique({
          where: { id: request.userId! },
          select: { email: true },
        });
        ticketWhere.tenant = {
          OR: [
            { id: request.userId! },
            ...(tenantUser?.email ? [{ email: tenantUser.email }] : []),
          ],
        };
      }

      const ticket = await prisma.maintenanceRequest.findFirst({
        where: ticketWhere,
      });
      if (!ticket) {
        return reply
          .status(404)
          .send({ error: "Maintenance request not found" });
      }

      const messages = await prisma.maintenanceMessage.findMany({
        where: { requestId: id, workspaceId },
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

  // Send a message in a maintenance request
  server.post<{
    Params: Static<typeof MaintenanceParams>;
    Body: Static<typeof MessageBody>;
  }>(
    "/:id/messages",
    {
      schema: { params: MaintenanceParams, body: MessageBody },
    },
    async (request, reply) => {
      const { workspaceId, id } = request.params;
      const { content } = request.body;
      const userId = request.userId!;

      const ticketWhere: Prisma.MaintenanceRequestWhereInput = {
        id,
        workspaceId,
      };
      if (request.userRole === "LANDLORD") {
        ticketWhere.property = { ownerId: userId };
      } else if (request.userRole === "TENANT") {
        const tenantUser = await prisma.user.findUnique({
          where: { id: userId },
          select: { email: true },
        });
        ticketWhere.tenant = {
          OR: [
            { id: userId },
            ...(tenantUser?.email ? [{ email: tenantUser.email }] : []),
          ],
        };
      }

      const ticket = await prisma.maintenanceRequest.findFirst({
        where: ticketWhere,
      });
      if (!ticket) {
        return reply
          .status(404)
          .send({ error: "Maintenance request not found" });
      }

      const message = await prisma.maintenanceMessage.create({
        data: {
          content,
          requestId: id,
          workspaceId,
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
      (fastify as unknown as { io?: import("socket.io").Server }).io
        ?.to(`maintenance:${id}`)
        .emit("maintenance-message", message);

      // Notify management members in the workspace (never leak ticket messages to other tenants)
      (fastify as unknown as { io?: import("socket.io").Server }).io
        ?.to(`workspace-mgmt:${workspaceId}`)
        .emit("maintenance-notification", {
          requestId: id,
          message: content,
        });

      clearWorkspaceCache(workspaceId);

      return reply.status(201).send({ message });
    },
  );

  // Update maintenance request status
  server.put<{
    Params: Static<typeof MaintenanceParams>;
    Body: Static<typeof UpdateStatusBody>;
  }>(
    "/:id",
    {
      preHandler: [requireManagement, costGuard("maintenance.update")],
      schema: { params: MaintenanceParams, body: UpdateStatusBody },
    },
    async (request, reply) => {
      const { workspaceId, id } = request.params;
      const { status, priority, vendor } = request.body;

      try {
        const ticketWhere: Prisma.MaintenanceRequestWhereInput = {
          id,
          workspaceId,
        };
        if (request.userRole === "LANDLORD") {
          ticketWhere.property = { ownerId: request.userId! };
        }

        const oldRequest = await prisma.maintenanceRequest.findFirst({
          where: ticketWhere,
          include: {
            tenant: { select: { email: true, name: true } },
            workspace: {
              select: { id: true, plan: true, subscriptionExpiresAt: true },
            },
          },
        });

        if (!oldRequest) {
          return reply
            .status(404)
            .send({ error: "Maintenance request not found" });
        }

        const maintenanceRequest = await prisma.maintenanceRequest.update({
          where: { maintenance_workspace_id: { id, workspaceId } },
          data: {
            ...(status ? { status } : {}),
            ...(priority ? { priority } : {}),
            ...(vendor !== undefined ? { vendor } : {}),
          },
        });

        // Log SYSTEM message for hybrid timeline if status changed
        let emailWarning: string | undefined;
        if (status && oldRequest && oldRequest.status !== status) {
          const systemMessage = await prisma.maintenanceMessage.create({
            data: {
              content: `Status updated to ${status.replace("_", " ")}`,
              type: "SYSTEM",
              requestId: id,
              workspaceId,
            },
          });

          // Broadcast the system message
          (fastify as unknown as { io?: import("socket.io").Server }).io
            ?.to(`maintenance:${id}`)
            .emit("maintenance-message", systemMessage);

          // Notify tenant via email ONLY for active PRO/ENTERPRISE subscriptions
          const socketServer = (
            fastify as FastifyInstance & { io?: RealtimeEmitter }
          ).io;
          const effectivePlan = await resolveEffectiveWorkspacePlan(
            oldRequest.workspace,
            { io: socketServer },
          );
          const isPro = effectivePlan !== "FREE";
          if (oldRequest.tenant.email && isPro) {
            try {
              await sendEmail(
                oldRequest.tenant.email,
                "Maintenance Request Update - PropertyStack",
                `Hi ${oldRequest.tenant.name},\n\nThe status of your maintenance request "${maintenanceRequest.description.substring(0, 50)}..." has been updated to: ${status.replace("_", " ")}.`,
              );
            } catch (mailErr: unknown) {
              request.log.warn(
                { err: mailErr },
                "[Maintenance] Status saved, but tenant email notification failed",
              );
              emailWarning =
                "Ticket status updated, but email notification to the tenant is temporarily delayed.";
            }
          }
        }

        // Broadcast status change to management members only (avoid cross-tenant ticket leaks)
        (fastify as unknown as { io?: import("socket.io").Server }).io
          ?.to(`workspace-mgmt:${workspaceId}`)
          .emit("MAINTENANCE_UPDATED", maintenanceRequest);

        await logAction({
          userId: request.userId!,
          action: "UPDATE_MAINTENANCE",
          entityType: "MAINTENANCE",
          entityId: id,
          details: `Updated maintenance ticket status/settings to ${status || "same"} (Priority: ${priority || "same"}).`,
          workspaceId,
          req: request,
        });

        clearWorkspaceCache(workspaceId);

        return reply.send({
          request: maintenanceRequest,
          ...(emailWarning ? { warning: emailWarning } : {}),
        });
      } catch (e) {
        return reply
          .status(404)
          .send({ error: "Maintenance request not found" });
      }
    },
  );

  // AI Maintenance Triage (Prompt-injection hardened)
  server.post<{
    Params: Static<typeof MaintenanceParams>;
  }>(
    "/:id/ai-triage",
    {
      preHandler: [requireManagement, costGuard("ai.triage")],
      schema: { params: MaintenanceParams },
    },
    async (request, reply) => {
      const { workspaceId, id } = request.params;

      const ticketWhere: Prisma.MaintenanceRequestWhereInput = {
        id,
        workspaceId,
      };
      if (request.userRole === "LANDLORD") {
        ticketWhere.property = { ownerId: request.userId! };
      }

      const ticket = await prisma.maintenanceRequest.findFirst({
        where: ticketWhere,
        include: {
          property: { select: { name: true } },
        },
      });

      if (!ticket) {
        return reply
          .status(404)
          .send({ error: "Maintenance request not found" });
      }

      try {
        const { AiMaintenanceTriageService } = await import(
          "../services/ai-maintenance-triage"
        );
        const triageResult =
          await AiMaintenanceTriageService.triageMaintenanceTicket(
            ticket.description,
            { propertyName: ticket.property.name },
          );

        return reply.send({ triage: triageResult });
      } catch (err: unknown) {
        const rawMessage = err instanceof Error ? err.message : "";
        if (rawMessage.startsWith("SECURITY_VIOLATION")) {
          request.log.warn({ err }, "[AiTriage] Content safety policy violation");
          return reply.status(400).send({
            error: "Security Violation",
            code: "PROMPT_INJECTION_DETECTED",
            message: "Request blocked by content safety policy.",
          });
        }
        request.log.error({ err }, "[AiTriage] Unexpected failure");
        return reply.status(500).send({
          error:
            "Unable to process maintenance triage right now. Please try again later.",
        });
      }
    },
  );
}
