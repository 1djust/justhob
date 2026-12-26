import type {
  FastifyBaseLogger,
  FastifyInstance,
  FastifyPluginCallback,
} from "fastify";
import fp from "fastify-plugin";
import {
  extractErrorDetails,
  recordServerError,
  resolveRequestUser,
  sanitizeFullUrl,
} from "../lib/error-reporter";

const PROCESS_HANDLERS_INSTALLED = Symbol.for(
  "propertystack.processErrorHandlersInstalled",
);

function extractCapturedErrorFromLogArgs(args: unknown[]): unknown {
  const first = args[0];
  if (first instanceof Error) return first;
  if (first && typeof first === "object") {
    const obj = first as Record<string, unknown>;
    if (obj.err !== undefined) return obj.err;
    if (obj.error !== undefined) return obj.error;
  }
  return undefined;
}

function extractMessageFromPayload(payload: unknown): string | null {
  if (!payload) return null;
  try {
    const parsed =
      typeof payload === "string"
        ? (JSON.parse(payload) as Record<string, unknown>)
        : typeof payload === "object"
          ? (payload as Record<string, unknown>)
          : null;
    if (!parsed) return null;
    if (typeof parsed.error === "string" && parsed.error.trim()) {
      return parsed.error.trim();
    }
    if (parsed.error && typeof parsed.error === "object") {
      const errObj = parsed.error as Record<string, unknown>;
      if (typeof errObj.message === "string" && errObj.message.trim()) {
        return errObj.message.trim();
      }
    }
    if (typeof parsed.message === "string" && parsed.message.trim()) {
      return parsed.message.trim();
    }
  } catch {
    // Non-JSON payload
  }
  return null;
}

/**
 * Installs idempotent process-level listeners so uncaught background promises
 * or fatal exceptions are persisted with stack traces before exit.
 */
export function installProcessErrorHandlers(logger?: FastifyBaseLogger): void {
  const globalSymbols = globalThis as unknown as Record<symbol, boolean>;
  if (globalSymbols[PROCESS_HANDLERS_INSTALLED]) {
    return;
  }
  globalSymbols[PROCESS_HANDLERS_INSTALLED] = true;

  process.on("unhandledRejection", (reason: unknown) => {
    const details = extractErrorDetails(
      reason,
      "Unhandled Promise Rejection in API process",
    );
    void recordServerError({
      level: "error",
      source: "api",
      message: details.message,
      stack: details.stack,
      url: "process://unhandledRejection",
      method: "INTERNAL",
      statusCode: 500,
      errorName: details.errorName ?? "UnhandledRejection",
      errorCode: details.errorCode,
      user: null,
    }).catch((err: unknown) => {
      logger?.error({ err }, "[ErrorLogger] Failed to save unhandledRejection");
    });
  });

  process.on("uncaughtExceptionMonitor", (error: Error, origin: string) => {
    const details = extractErrorDetails(error, "Uncaught Exception in API");
    void recordServerError({
      level: "error",
      source: "api",
      message: details.message,
      stack: details.stack,
      url: `process://${origin || "uncaughtException"}`,
      method: "INTERNAL",
      statusCode: 500,
      errorName: details.errorName ?? "UncaughtException",
      errorCode: details.errorCode,
      user: null,
    }).catch((err: unknown) => {
      logger?.error({ err }, "[ErrorLogger] Failed to save uncaughtException");
    });
  });
}

/**
 * Custom Error Logger Plugin for Fastify.
 *
 * Saves every 5xx server error (both thrown exceptions and caught 5xx replies)
 * with its sanitized full URL, authenticated user identity, and stack trace,
 * plus slow response (>3000ms) warnings to the ErrorLog table.
 */
const errorLoggerPlugin: FastifyPluginCallback = (
  fastify: FastifyInstance,
  _opts: Record<string, unknown>,
  done: (err?: Error) => void,
) => {
  // Capture error objects passed to request.log.error(...) inside route try/catch blocks
  fastify.addHook("onRequest", async (request) => {
    const originalLogError = request.log.error.bind(request.log);
    request.log.error = ((...args: Parameters<typeof originalLogError>) => {
      const candidate = extractCapturedErrorFromLogArgs(args);
      if (candidate !== undefined && request._capturedError === undefined) {
        request._capturedError = candidate;
      }
      return originalLogError(...args);
    }) as typeof request.log.error;
  });

  // Capture thrown errors even if Fastify routes them through onError
  fastify.addHook("onError", async (request, _reply, error) => {
    if (request._capturedError === undefined) {
      request._capturedError = error;
    }
  });

  // Persist every 5xx server error once with full URL, user, and stack trace
  fastify.addHook("onSend", async (request, reply, payload) => {
    const statusCode = reply.statusCode;
    if (statusCode < 500 || request._serverErrorLogged) {
      return payload;
    }

    const rawUrl = request.raw.url || request.url || "/";
    // Avoid recursive logging on log ingestion or intentional 503 readiness health probes
    if (
      rawUrl.startsWith("/api/public/logs") ||
      rawUrl === "/health" ||
      rawUrl.startsWith("/health?") ||
      rawUrl.startsWith("/health/ready")
    ) {
      return payload;
    }

    request._serverErrorLogged = true;

    try {
      const safeUrl = sanitizeFullUrl(rawUrl);
      const fallbackMsg =
        extractMessageFromPayload(payload) ||
        `HTTP ${statusCode} Server Error on ${request.method} ${safeUrl}`;
      const details = extractErrorDetails(request._capturedError, fallbackMsg);
      const user = await resolveRequestUser(request);
      const paramsRecord =
        request.params && typeof request.params === "object"
          ? (request.params as Record<string, unknown>)
          : undefined;
      const workspaceId =
        typeof paramsRecord?.workspaceId === "string"
          ? paramsRecord.workspaceId
          : null;

      const skipEmailAlert = Boolean(
        request._capturedError &&
          typeof request._capturedError === "object" &&
          (request._capturedError as { skipGenericCrashAlert?: boolean })
            .skipGenericCrashAlert === true,
      );

      const errorId = await recordServerError({
        level: "error",
        source: "api",
        message: details.message,
        stack: details.stack,
        url: rawUrl,
        method: request.method,
        statusCode,
        requestId: String(request.id),
        errorName: details.errorName,
        errorCode: details.errorCode,
        user,
        workspaceId,
        ip: request.ip,
        params: request.params,
        query: request.query,
        headers: {
          "user-agent": request.headers["user-agent"],
          "content-type": request.headers["content-type"],
          referer: request.headers.referer,
        },
        skipEmailAlert,
      });

      if (errorId) {
        fastify.log.info({ errorId, statusCode }, "Saved server error to database");
      }
    } catch (ingestError: unknown) {
      fastify.log.warn(
        { err: ingestError },
        "[ErrorLogger] Server error persistence failed",
      );
    }

    return payload;
  });

  // Track slow responses (>3s)
  fastify.addHook("onResponse", async (request, reply) => {
    const responseTime = reply.elapsedTime;
    if (responseTime > 3000) {
      try {
        const user = await resolveRequestUser(request);
        await recordServerError({
          level: "warn",
          source: "api",
          message: `Slow API response: ${Math.round(responseTime)}ms`,
          url: request.raw.url || request.url,
          method: request.method,
          statusCode: reply.statusCode,
          requestId: String(request.id),
          user,
          ip: request.ip,
          extraContext: {
            responseTimeMs: Math.round(responseTime),
          },
        });
      } catch (dbError: unknown) {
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
