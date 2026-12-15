import { FastifyInstance, FastifyPluginAsync } from "fastify";
import fp from "fastify-plugin";
import { Server, Socket } from "socket.io";
import { supabaseAdmin } from "../lib/supabase";
import { prisma } from "../lib/database";

const socketPlugin: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  const isProd = process.env.NODE_ENV === "production";
  const allowedOrigins = [
    "https://justhob.vercel.app",
    "https://propertystack.vercel.app",
    process.env.FRONTEND_URL,
  ].filter(Boolean) as string[];

  const io = new Server(fastify.server, {
    cors: {
      origin: (origin, cb) => {
        if (!origin) return cb(null, true);
        if (!isProd) {
          const lower = origin.toLowerCase();
          if (
            lower.startsWith("http://localhost:") ||
            lower === "http://localhost" ||
            lower.startsWith("http://127.0.0.1:") ||
            lower === "http://127.0.0.1" ||
            lower.startsWith("http://192.168.") ||
            lower.startsWith("http://10.")
          ) {
            return cb(null, true);
          }
        }
        if (allowedOrigins.includes(origin)) {
          return cb(null, true);
        }
        return cb(new Error("Origin not allowed by Socket.IO CORS"), false);
      },
      methods: ["GET", "POST"],
      credentials: true,
    },
  });

  fastify.decorate("io", io);
  fastify.addHook("onClose", (_instance, done) => {
    io.close();
    done();
  });

  io.on("connection", async (socket: Socket) => {
      // Authenticate socket connection
      const token = socket.handshake.auth.token;

      if (!token) {
        console.log("[Socket] Disconnected: Missing token");
        socket.disconnect();
        return;
      }

      const { data, error } = await supabaseAdmin.auth.getUser(token);
      if (error || !data.user) {
        console.log("[Socket] Disconnected: Invalid token");
        socket.disconnect();
        return;
      }

      const userId = data.user.id;
      const userEmail = data.user.email;

      // Security: Reject deactivated/banned accounts on WebSocket handshake
      const dbUser = await prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          isActive: true,
          email: true,
          role: true,
          workspaces: {
            select: {
              workspaceId: true,
              role: true,
            },
          },
        },
      });
      if (!dbUser || dbUser.isActive === false) {
        console.warn(`[Socket] Disconnected deactivated or missing user: ${userId}`);
        socket.disconnect();
        return;
      }

      console.log(
        `[Socket] User connected: ${userId} - Socket: ${socket.id}`,
      );

      // Join user-specific rooms for direct notifications
      socket.join(`user:${userId}`);
      if (userEmail) {
        socket.join(`user:${userEmail}`);
        console.log(`[Socket] ${userId} joined email-based room`);
      }
      if (dbUser.role === "SUPER_ADMIN") {
        socket.join("super-admin");
      }
      for (const wm of dbUser.workspaces) {
        socket.join(`workspace:${wm.workspaceId}`);
        if (wm.role === "PROPERTY_MANAGER" || wm.role === "LANDLORD") {
          socket.join(`workspace-mgmt:${wm.workspaceId}`);
        }
      }
      console.log(`[Socket] ${userId} joined personal room user:${userId}`);

      // Allow users to join workspace-specific rooms
      socket.on("join-workspace", async (workspaceId: string) => {
        try {
          if (!workspaceId || typeof workspaceId !== "string") return;

          // Verify workspace membership (Manager/Landlord/Tenant)
          let isAuthorized = false;
          let isManagement = false;

          const membership = await prisma.workspaceMember.findFirst({
            where: { workspaceId, userId: userId },
          });

          if (membership) {
            isAuthorized = true;
            isManagement =
              membership.role === "PROPERTY_MANAGER" ||
              membership.role === "LANDLORD";
          } else {
            // Check if user is a tenant in this workspace
            const emailForLookup = dbUser.email || userEmail;
            if (emailForLookup) {
              const tenant = await prisma.tenant.findFirst({
                where: { workspaceId, email: emailForLookup, deletedAt: null },
              });
              if (tenant) {
                isAuthorized = true;
                console.log(
                  `[Socket] ${userId} authorized as tenant for workspace:${workspaceId}`,
                );
              }
            }
          }

          if (!isAuthorized) {
            console.warn(
              `[Socket] Forbidden: ${userId} tried to join workspace:${workspaceId} (Unauthorized)`,
            );
            socket.emit("error", {
              message: "Forbidden: You are not a member of this workspace",
            });
            return;
          }

          socket.join(`workspace:${workspaceId}`);
          if (isManagement) {
            socket.join(`workspace-mgmt:${workspaceId}`);
          }
          console.log(
            `[Socket] Auth Success: ${userId} joined room workspace:${workspaceId}`,
          );
          socket.emit("joined-workspace", { workspaceId });
        } catch (error) {
          console.error("[Socket] Error in join-workspace:", error);
          socket.emit("error", {
            message: "Internal server error during room join",
          });
        }
      });

      socket.on("leave-workspace", (workspaceId: string) => {
        socket.leave(`workspace:${workspaceId}`);
        socket.leave(`workspace-mgmt:${workspaceId}`);
      });

      // Join a specific maintenance request room for chat
      socket.on(
        "join-maintenance",
        async ({
          workspaceId,
          requestId,
        }: {
          workspaceId: string;
          requestId: string;
        }) => {
          try {
            if (!workspaceId || !requestId) return;

            // 1. Fetch ticket with property owner and tenant info for strict per-ticket authorization
            const maintenanceRequest =
              await prisma.maintenanceRequest.findFirst({
                where: { id: requestId, workspaceId },
                include: {
                  property: { select: { ownerId: true } },
                  tenant: { select: { id: true, email: true } },
                },
              });

            if (!maintenanceRequest) {
              socket.emit("error", {
                message:
                  "Forbidden: Maintenance ticket not found in this workspace",
              });
              return;
            }

            // 2. Verify caller is the workspace manager, owning landlord, or the ticket's own tenant
            let isAuthorized = false;
            const membership = await prisma.workspaceMember.findFirst({
              where: { workspaceId, userId },
            });

            if (membership?.role === "PROPERTY_MANAGER") {
              isAuthorized = true;
            } else if (membership?.role === "LANDLORD") {
              isAuthorized = maintenanceRequest.property?.ownerId === userId;
            }

            if (!isAuthorized) {
              const emailForLookup = dbUser.email || userEmail;
              const isOwnTicket =
                maintenanceRequest.tenantId === userId ||
                Boolean(
                  emailForLookup &&
                    maintenanceRequest.tenant?.email &&
                    maintenanceRequest.tenant.email.toLowerCase() ===
                      emailForLookup.toLowerCase(),
                );
              if (isOwnTicket) {
                isAuthorized = true;
              }
            }

            if (!isAuthorized) {
              socket.emit("error", {
                message: "Forbidden: You are not authorized for this maintenance ticket",
              });
              return;
            }

            socket.join(`maintenance:${requestId}`);
            console.log(
              `[Socket] User ${userId} joined room maintenance:${requestId}`,
            );
          } catch (error) {
            console.error("[Socket] Error in join-maintenance:", error);
          }
        },
      );

      socket.on("leave-maintenance", (requestId: string) => {
        socket.leave(`maintenance:${requestId}`);
      });

      socket.on("disconnect", () => {
        console.log(`[Socket] User disconnected: ${userId}`);
      });
    });
};

export default fp(socketPlugin, { name: "socket-io" });
