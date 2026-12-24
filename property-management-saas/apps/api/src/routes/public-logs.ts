import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { Type, Static } from "@sinclair/typebox";
import { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import {
  recordServerError,
  resolveRequestUser,
  resolveUserFromToken,
  sanitizeControlChars,
  sanitizeFullUrl,
  sanitizeLogContext,
} from "../lib/error-reporter";

const PublicLogBody = Type.Object({
  message: Type.String(),
  stack: Type.Optional(Type.String()),
  context: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  source: Type.Union([Type.Literal("web"), Type.Literal("mobile")]),
  level: Type.Optional(
    Type.Union([
      Type.Literal("error"),
      Type.Literal("warn"),
      Type.Literal("info"),
    ]),
  ),
});

const ServerLogBody = Type.Object({
  message: Type.String(),
  stack: Type.Optional(Type.String()),
  url: Type.String(),
  method: Type.Optional(Type.String()),
  statusCode: Type.Optional(Type.Integer({ minimum: 100, maximum: 599 })),
  forwardedAuthToken: Type.Optional(Type.String({ maxLength: 4096 })),
  context: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  level: Type.Optional(
    Type.Union([
      Type.Literal("error"),
      Type.Literal("warn"),
      Type.Literal("info"),
    ]),
  ),
});

const MAX_DAILY_PUBLIC_LOGS = Number(process.env.DAILY_CAP_PUBLIC_LOGS) || 500;
const ALLOWED_PROD_ORIGINS = new Set(
  ["https://propertystack.vercel.app", process.env.FRONTEND_URL]
    .filter((v): v is string => Boolean(v))
    .map((v) => v.toLowerCase().trim()),
);

let dailyLogWindow = { date: "", count: 0 };

function checkAndIncrementDailyPublicLogQuota(): boolean {
  const today = new Date().toISOString().slice(0, 10);
  if (dailyLogWindow.date !== today) {
    dailyLogWindow = { date: today, count: 0 };
  }
  if (dailyLogWindow.count >= MAX_DAILY_PUBLIC_LOGS) {
    return false;
  }
  dailyLogWindow.count += 1;
  return true;
}

function isLoopbackIp(ip: string | undefined): boolean {
  if (!ip) return false;
  return (
    ip === "127.0.0.1" ||
    ip === "::1" ||
    ip === "::ffff:127.0.0.1" ||
    ip === "localhost"
  );
}

function verifyServerLogSecret(
  providedSecret: string | undefined,
  requestIp: string | undefined,
): { allowed: boolean; statusCode?: number; error?: string } {
  const configuredSecrets = [
    process.env.SERVER_LOG_SECRET,
    process.env.CRON_SECRET,
    process.env.MAIL_RELAY_SECRET,
  ]
    .map((s) => (s || "").trim())
    .filter((s) => s.length > 0);
  const isProd = process.env.NODE_ENV === "production";

  if (configuredSecrets.length === 0) {
    if (isProd) {
      return {
        allowed: false,
        statusCode: 503,
        error: "Server log ingestion secret is not configured",
      };
    }
    if (isLoopbackIp(requestIp)) {
      return { allowed: true };
    }
    return { allowed: false, statusCode: 401, error: "Unauthorized" };
  }

  const cleanProvided = (providedSecret || "").trim();
  if (!cleanProvided) {
    return { allowed: false, statusCode: 401, error: "Unauthorized" };
  }

  const providedBuf = Buffer.from(cleanProvided);
  let matched = false;
  for (const expectedSecret of configuredSecrets) {
    const expectedBuf = Buffer.from(expectedSecret);
    if (
      providedBuf.length === expectedBuf.length &&
      timingSafeEqual(providedBuf, expectedBuf)
    ) {
      matched = true;
    }
  }

  if (!matched) {
    return { allowed: false, statusCode: 401, error: "Unauthorized" };
  }

  return { allowed: true };
}

/**
 * Public & Server-to-Server Log Ingestion Routes.
 *
 * - POST /logs: Browser & Mobile error boundary reporting with origin enforcement,
 *   daily quota cap, secret redaction, and verified user attribution.
 * - POST /logs/server: Authenticated Next.js SSR / Route Handler / Server Action
 *   error ingestion (`source: "web-server"`).
 */
export default async function publicLogRoutes(
  fastify: FastifyInstance,
): Promise<void> {
  const server = fastify.withTypeProvider<TypeBoxTypeProvider>();

  server.post<{ Body: Static<typeof PublicLogBody> }>(
    "/logs",
    {
      schema: { body: PublicLogBody },
    },
    async (request, reply) => {
      try {
        const origin = request.headers.origin;
        if (
          process.env.NODE_ENV === "production" &&
          origin &&
          !ALLOWED_PROD_ORIGINS.has(origin.toLowerCase().trim())
        ) {
          return reply.status(403).send({ error: "Origin not allowed" });
        }

        if (!checkAndIncrementDailyPublicLogQuota()) {
          return reply
            .status(429)
            .send({ error: "Daily public log quota reached" });
        }

        const { message, stack, context, source, level } = request.body;

        if (!message || !source) {
          return reply
            .status(400)
            .send({ error: "Message and source are required" });
        }

        if (message.length > 2000) {
          return reply.status(400).send({ error: "Message too long" });
        }
        if (stack && stack.length > 5000) {
          return reply.status(400).send({ error: "Stack trace too long" });
        }

        const contextStr = context ? JSON.stringify(context) : null;
        if (contextStr && contextStr.length > 5000) {
          return reply.status(400).send({ error: "Context object too large" });
        }

        const cleanMessage = sanitizeControlChars(message);
        if (!cleanMessage) {
          return reply.status(400).send({ error: "Message is empty" });
        }
        const cleanStack = stack ? sanitizeControlChars(stack) : undefined;

        const safeIncomingContext =
          context && typeof context === "object"
            ? { ...(sanitizeLogContext(context) as Record<string, unknown>) }
            : {};
        // Security: Never trust unverified client-supplied user attribution
        delete safeIncomingContext.user;

        const rawUrl =
          typeof safeIncomingContext.url === "string"
            ? safeIncomingContext.url
            : request.headers.referer || undefined;
        delete safeIncomingContext.url;

        const verifiedUser = await resolveRequestUser(request);

        const logId = await recordServerError({
          level: level || "error",
          message: cleanMessage,
          stack: cleanStack,
          source,
          url: rawUrl ? sanitizeFullUrl(rawUrl) : undefined,
          user: verifiedUser,
          ip: request.ip,
          headers: {
            "user-agent": request.headers["user-agent"],
          },
          extraContext: {
            ...safeIncomingContext,
            userAgent: request.headers["user-agent"],
          },
        });

        return reply.status(201).send({ success: true, id: logId });
      } catch (error: unknown) {
        fastify.log.error({ err: error }, "Log ingestion failed");
        return reply.status(500).send({ error: "Failed to save log" });
      }
    },
  );

  server.post<{ Body: Static<typeof ServerLogBody> }>(
    "/logs/server",
    {
      schema: { body: ServerLogBody },
      config: { rateLimit: { max: 60, timeWindow: "1 minute" } },
    },
    async (request, reply) => {
      const providedSecret =
        typeof request.headers["x-server-log-secret"] === "string"
          ? request.headers["x-server-log-secret"]
          : undefined;
      const authResult = verifyServerLogSecret(providedSecret, request.ip);
      if (!authResult.allowed) {
        return reply
          .status(authResult.statusCode || 401)
          .send({ error: authResult.error || "Unauthorized" });
      }

      try {
        const {
          message,
          stack,
          url,
          method,
          statusCode,
          forwardedAuthToken,
          context,
          level,
        } = request.body;

        if (message.length > 3000) {
          return reply.status(400).send({ error: "Message too long" });
        }
        if (stack && stack.length > 12_000) {
          return reply.status(400).send({ error: "Stack trace too long" });
        }
        const contextStr = context ? JSON.stringify(context) : null;
        if (contextStr && contextStr.length > 8_000) {
          return reply.status(400).send({ error: "Context object too large" });
        }

        const cleanMessage = sanitizeControlChars(message);
        if (!cleanMessage) {
          return reply.status(400).send({ error: "Message is empty" });
        }

        const resolvedUser = forwardedAuthToken
          ? await resolveUserFromToken(forwardedAuthToken)
          : await resolveRequestUser(request);

        const safeExtra =
          context && typeof context === "object"
            ? { ...(sanitizeLogContext(context) as Record<string, unknown>) }
            : {};
        delete safeExtra.user;

        const logId = await recordServerError({
          level: level || "error",
          source: "web-server",
          message: cleanMessage,
          stack: stack ? sanitizeControlChars(stack) : undefined,
          url: sanitizeFullUrl(url),
          method: method || "GET",
          statusCode: statusCode ?? 500,
          user: resolvedUser,
          ip:
            typeof safeExtra.clientIp === "string"
              ? safeExtra.clientIp
              : request.ip,
          extraContext: safeExtra,
        });

        return reply.status(201).send({ success: true, id: logId });
      } catch (error: unknown) {
        fastify.log.error({ err: error }, "Server log ingestion failed");
        return reply.status(500).send({ error: "Failed to save server log" });
      }
    },
  );
}
