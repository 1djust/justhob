import { FastifyInstance } from "fastify";
import { runAllReminders } from "../cron/registration-reminder";
import { broadcastMobileUpdate } from "../cron/broadcast-mobile-update";
import {
  reconcileWorkspaceSubscriptions,
  type RealtimeEmitter,
} from "../services/subscription-lifecycle";
import { reconcileLeaseExpiries } from "../services/lease-expiry-lifecycle";
import { costGuard } from "../lib/cost-guard";
import { timingSafeEqual } from "crypto";

function isTimingSafeBearerMatch(authHeader: string, secret: string): boolean {
  const expectedAuth = `Bearer ${secret}`;
  const authBuffer = Buffer.from(authHeader);
  const expectedBuffer = Buffer.from(expectedAuth);
  return (
    authBuffer.length === expectedBuffer.length &&
    timingSafeEqual(authBuffer, expectedBuffer)
  );
}

const ALLOWED_APK_HOSTS = new Set([
  "propertystack.vercel.app",
  "justhob.vercel.app",
  "github.com",
  "objects.githubusercontent.com",
]);

function isSafeApkUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    return ALLOWED_APK_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export default async function cronRoutes(fastify: FastifyInstance) {
  // Automated Cron Hook (e.g. for Vercel Cron, GitHub Actions, or Cron-Job.org)
  // Security: Fail closed in ALL environments when CRON_SECRET is missing or mismatched
  fastify.route({
    method: ["GET", "POST"],
    url: "/reminders",
    preHandler: costGuard("cron.webhook"),
    schema: {},
    handler: async (request, reply) => {
      const cronSecret = (process.env.CRON_SECRET || "").trim();

      if (!cronSecret) {
        fastify.log.error("[CRON/REMINDERS] CRON_SECRET is not configured");
        return reply
          .status(503)
          .send({ error: "Cron authentication is not configured" });
      }

      const authHeader = String(request.headers["authorization"] || "");
      if (!isTimingSafeBearerMatch(authHeader, cronSecret)) {
        fastify.log.warn(
          { ip: request.ip },
          "[CRON/REMINDERS] Unauthorized access attempt to /api/cron/reminders",
        );
        return reply.status(401).send({ error: "Unauthorized" });
      }

      // Parse query and body options (supports ?dryRun=true, ?force=true, etc.)
      const query = (request.query as Record<string, unknown>) || {};
      const body = (request.body as Record<string, unknown>) || {};

      const parseBool = (val: unknown): boolean | undefined => {
        if (typeof val === "boolean") return val;
        if (typeof val === "string") return val.toLowerCase() === "true" || val === "1";
        return undefined;
      };

      const parseNum = (val: unknown): number | undefined => {
        if (typeof val === "number") return val;
        if (typeof val === "string") {
          const parsed = Number(val);
          return isNaN(parsed) ? undefined : parsed;
        }
        return undefined;
      };

      const dryRun = parseBool(body.dryRun ?? query.dryRun) ?? false;
      const force = parseBool(body.force ?? query.force) ?? false;
      const maxAgeDays = parseNum(body.maxAgeDays ?? query.maxAgeDays);
      const minStage1Hours = parseNum(body.minStage1Hours ?? query.minStage1Hours);
      const minStage2Hours = parseNum(body.minStage2Hours ?? query.minStage2Hours);

      fastify.log.info(
        `[CRON/REMINDERS] Automated reminder execution triggered via /api/cron/reminders (dryRun=${dryRun}, force=${force})`,
      );

      try {
        const results = await runAllReminders({
          dryRun,
          force,
          ...(maxAgeDays !== undefined && { maxAgeDays }),
          ...(minStage1Hours !== undefined && { minStage1Hours }),
          ...(minStage2Hours !== undefined && { minStage2Hours }),
          logger: {
            info: (msg) => fastify.log.info(msg),
            warn: (msg) => fastify.log.warn(msg),
            error: (msg, ...args) => {
              if (args.length > 0) fastify.log.error({ err: args[0] }, msg);
              else fastify.log.error(msg);
            },
          },
        });

        return reply.send({
          success: true,
          message: "Automated reminders completed.",
          results,
        });
      } catch (err) {
        fastify.log.error(
          { err },
          "[CRON/REMINDERS] Unhandled error executing reminders via webhook",
        );
        return reply.status(500).send({
          success: false,
          error: "Failed to execute scheduled reminders",
        });
      }
    },
  });

  // Mobile App Update Announcement Endpoint (POST only, fail-closed secret auth)
  fastify.route({
    method: "POST",
    url: "/broadcast-mobile-update",
    preHandler: costGuard("cron.webhook"),
    handler: async (request, reply) => {
      const cronSecret = (process.env.CRON_SECRET || "").trim();
      const adminKey = (process.env.ADMIN_SECURITY_KEY || "").trim();

      if (!cronSecret && !adminKey) {
        fastify.log.error(
          "[CRON/BROADCAST] Neither CRON_SECRET nor ADMIN_SECURITY_KEY is configured",
        );
        return reply
          .status(503)
          .send({ error: "Broadcast authentication is not configured" });
      }

      const authHeader = String(request.headers["authorization"] || "");
      const isAuthorized =
        (Boolean(cronSecret) && isTimingSafeBearerMatch(authHeader, cronSecret)) ||
        (Boolean(adminKey) && isTimingSafeBearerMatch(authHeader, adminKey));

      if (!isAuthorized) {
        return reply.status(401).send({ error: "Unauthorized" });
      }

      const body = (request.body as Record<string, unknown>) || {};

      const dryRun = body.dryRun === true;
      const version = (body.version as string) || "0.3.5";
      const buildNumber = Number(body.buildNumber) || 23;
      const title = body.title as string | undefined;
      const customMessage = body.customMessage as string | undefined;
      const targetEmail = body.targetEmail as string | undefined;
      const apkUrl = body.apkUrl as string | undefined;
      const highlights = Array.isArray(body.highlights)
        ? (body.highlights as string[])
        : undefined;

      if (apkUrl && !isSafeApkUrl(apkUrl)) {
        return reply.status(400).send({
          error: "apkUrl must be an HTTPS URL on an allowlisted release host",
        });
      }

      fastify.log.info(
        `[CRON/BROADCAST] Triggered broadcast mobile update (dryRun=${dryRun}, v${version}+${buildNumber}, target=${targetEmail || "all"})`,
      );

      try {
        const results = await broadcastMobileUpdate({
          dryRun,
          version,
          buildNumber,
          title,
          highlights,
          customMessage,
          targetEmail,
          apkUrl,
          logger: {
            info: (msg) => fastify.log.info(msg),
            warn: (msg) => fastify.log.warn(msg),
            error: (msg, ...args) => {
              if (args.length > 0) fastify.log.error({ err: args[0] }, msg);
              else fastify.log.error(msg);
            },
          },
        });

        return reply.send({
          success: true,
          message: `Broadcast completed for v${version}+${buildNumber}`,
          results,
        });
      } catch (err) {
        fastify.log.error(
          { err },
          "[CRON/BROADCAST] Error executing broadcast mobile update",
        );
        return reply.status(500).send({
          success: false,
          error: "Failed to broadcast mobile update",
        });
      }
    },
  });

  // Automated Subscription Expiry & Pre-Expiry Reminder Webhook (fail-closed auth)
  fastify.route({
    method: ["GET", "POST"],
    url: "/subscriptions",
    preHandler: costGuard("cron.webhook"),
    schema: {},
    handler: async (request, reply) => {
      const cronSecret = (process.env.CRON_SECRET || "").trim();
      const adminKey = (process.env.ADMIN_SECURITY_KEY || "").trim();

      if (!cronSecret && !adminKey) {
        fastify.log.error(
          "[CRON/SUBSCRIPTIONS] Neither CRON_SECRET nor ADMIN_SECURITY_KEY is configured",
        );
        return reply
          .status(503)
          .send({ error: "Cron authentication is not configured" });
      }

      const authHeader = String(request.headers["authorization"] || "");
      const isAuthorized =
        (Boolean(cronSecret) && isTimingSafeBearerMatch(authHeader, cronSecret)) ||
        (Boolean(adminKey) && isTimingSafeBearerMatch(authHeader, adminKey));

      if (!isAuthorized) {
        return reply.status(401).send({ error: "Unauthorized" });
      }

      const query = (request.query as Record<string, unknown>) || {};
      const body = (request.body as Record<string, unknown>) || {};
      const rawDry = body.dryRun ?? query.dryRun;
      const dryRun =
        rawDry === true ||
        (typeof rawDry === "string" &&
          (rawDry.toLowerCase() === "true" || rawDry === "1"));

      try {
        const socketServer = (
          fastify as FastifyInstance & { io?: RealtimeEmitter }
        ).io;
        const summary = await reconcileWorkspaceSubscriptions({
          dryRun,
          io: socketServer,
        });

        return reply.send({
          success: true,
          dryRun,
          summary,
        });
      } catch (err: unknown) {
        fastify.log.error(
          { err },
          "[CRON/SUBSCRIPTIONS] Failed executing subscription expiry reconciliation",
        );
        return reply.status(500).send({
          success: false,
          error: "Failed to reconcile subscription expirations",
        });
      }
    },
  });

  // Automated Lease Expiry Transition & Milestone Reminder Webhook (fail-closed auth)
  fastify.route({
    method: ["GET", "POST"],
    url: "/lease-expiry",
    preHandler: costGuard("cron.webhook"),
    schema: {},
    handler: async (request, reply) => {
      const cronSecret = (process.env.CRON_SECRET || "").trim();
      const adminKey = (process.env.ADMIN_SECURITY_KEY || "").trim();

      if (!cronSecret && !adminKey) {
        fastify.log.error(
          "[CRON/LEASE-EXPIRY] Neither CRON_SECRET nor ADMIN_SECURITY_KEY is configured",
        );
        return reply
          .status(503)
          .send({ error: "Cron authentication is not configured" });
      }

      const authHeader = String(request.headers["authorization"] || "");
      const isAuthorized =
        (Boolean(cronSecret) && isTimingSafeBearerMatch(authHeader, cronSecret)) ||
        (Boolean(adminKey) && isTimingSafeBearerMatch(authHeader, adminKey));

      if (!isAuthorized) {
        return reply.status(401).send({ error: "Unauthorized" });
      }

      const query = (request.query as Record<string, unknown>) || {};
      const body = (request.body as Record<string, unknown>) || {};
      const rawDry = body.dryRun ?? query.dryRun;
      const dryRun =
        rawDry === true ||
        (typeof rawDry === "string" &&
          (rawDry.toLowerCase() === "true" || rawDry === "1"));

      try {
        const socketServer = (
          fastify as FastifyInstance & { io?: RealtimeEmitter }
        ).io;
        const summary = await reconcileLeaseExpiries({
          dryRun,
          io: socketServer,
        });

        return reply.send({
          success: true,
          dryRun,
          summary,
        });
      } catch (err: unknown) {
        fastify.log.error(
          { err },
          "[CRON/LEASE-EXPIRY] Failed executing lease expiry reconciliation",
        );
        return reply.status(500).send({
          success: false,
          error: "Failed to reconcile lease expirations",
        });
      }
    },
  });
}
