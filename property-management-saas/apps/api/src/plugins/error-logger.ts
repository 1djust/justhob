import type { FastifyInstance, FastifyPluginCallback } from "fastify";
import fp from "fastify-plugin";
import { prisma } from "../lib/database";

const SENSITIVE_KEY_PATTERN =
  /(?:password|secret|token|key|authorization|credential|code)/i;

function sanitizeQueryOrParams(val: unknown): unknown {
  if (!val || typeof val !== "object") return val;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    out[k] = SENSITIVE_KEY_PATTERN.test(k) ? "[REDACTED]" : v;
  }
  return out;
}

/**
 * Custom Error Logger Plugin for Fastify.
 *
 * Saves unhandled errors and slow response warnings to the ErrorLog table in Supabase.
 * Wrapped with fastify-plugin so hooks apply globally across all registered route scopes.
 */
const errorLoggerPlugin: FastifyPluginCallback = (
  fastify: FastifyInstance,
  _opts: Record<string, unknown>,
  done: (err?: Error) => void,
) => {
  // Hook: Capture every error that Fastify encounters
  fastify.addHook("onError", async (request, _reply, error) => {
    try {
      const safePath = (request.url || "").split("?")[0];
      const context = {
        url: safePath,
        method: request.method,
        ip: request.ip,
        params: sanitizeQueryOrParams(request.params),
        query: sanitizeQueryOrParams(request.query),
        headers: {
          "user-agent": request.headers["user-agent"],
          "content-type": request.headers["content-type"],
        },
      };

      const log = await prisma.errorLog.create({
        data: {
          level: "error",
          message: error.message || "Unknown API Error",
          stack: error.stack,
          source: "api",
          context: context as import("@prisma/client").Prisma.InputJsonValue,
        },
      });

      fastify.log.info({ errorId: log.id }, "Saved error to database");
    } catch (ingestError) {
      fastify.log.error({ err: ingestError }, "Log ingestion failed");
      // Intentionally swallow ingestion error so we do not crash onError handler
    }
  });

  // Hook: Track slow responses (>3s)
  fastify.addHook("onResponse", async (request, reply) => {
    const responseTime = reply.elapsedTime;
    if (responseTime > 3000) {
      try {
        await prisma.errorLog.create({
          data: {
            level: "warn",
            message: `Slow API response: ${Math.round(responseTime)}ms`,
            source: "api",
            context: {
              url: request.url,
              method: request.method,
              responseTimeMs: Math.round(responseTime),
              statusCode: reply.statusCode,
            } as import("@prisma/client").Prisma.InputJsonValue,
          },
        });
      } catch (dbError) {
        fastify.log.warn(
          { err: dbError },
          "Failed to save performance warning to database",
        );
      }
    }
  });

  done();
};

export default fp(errorLoggerPlugin, {
  name: "error-logger",
});
