import type { FastifyInstance } from "fastify";
import { prisma } from "../lib/database";
import { Type, Static } from "@sinclair/typebox";
import { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";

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

function sanitizeControlChars(input: string): string {
  // Strip ASCII control characters (except newline/tab) to prevent log forging
  return input.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "").trim();
}

/**
 * Public Log Ingestion Routes.
 *
 * Allows the Web frontend and Mobile app to report client errors to the database
 * with origin checks, control-char sanitization, and a daily anonymous write cap.
 */
export default async function publicLogRoutes(fastify: FastifyInstance) {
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

        // Payload validation to prevent database exhaustion (DoS)
        if (message.length > 2000) {
          return reply.status(400).send({ error: "Message too long" });
        }
        if (stack && stack.length > 5000) {
          return reply.status(400).send({ error: "Stack trace too long" });
        }

        // Security: Limit context object size to prevent database storage exhaustion
        const contextStr = context ? JSON.stringify(context) : null;
        if (contextStr && contextStr.length > 5000) {
          return reply.status(400).send({ error: "Context object too large" });
        }

        const cleanMessage = sanitizeControlChars(message);
        if (!cleanMessage) {
          return reply.status(400).send({ error: "Message is empty" });
        }
        const cleanStack = stack ? sanitizeControlChars(stack) : undefined;

        const log = await prisma.errorLog.create({
          data: {
            level: level || "error",
            message: cleanMessage,
            stack: cleanStack,
            source,
            context: {
              ...(context || {}),
              ip: request.ip,
              userAgent: request.headers["user-agent"],
            } as import("@prisma/client").Prisma.InputJsonValue,
          },
        });

        return reply.status(201).send({ success: true, id: log.id });
      } catch (error) {
        fastify.log.error({ err: error }, "Log ingestion failed");
        return reply.status(500).send({ error: "Failed to save log" });
      }
    },
  );
}
