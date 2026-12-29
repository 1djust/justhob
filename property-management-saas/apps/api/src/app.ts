import "dotenv/config";
import crypto from "node:crypto";
import Fastify from "fastify";
import cors from "@fastify/cors";
import cookie from "@fastify/cookie";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { AppError } from "./lib/errors";
import {
  markExternalServiceHealthy,
  reportExternalServiceIssue,
} from "./lib/external-service-alerts";
import { prisma } from "./lib/database";
import errorLoggerPlugin from "./plugins/error-logger";
import securityFirewallPlugin from "./plugins/security-firewall";
import csrfProtectionPlugin from "./plugins/csrf-protection";
import publicLogRoutes from "./routes/public-logs";
import { SecurityService } from "./services/security";

import authRoutes from "./routes/auth";
import workspaceRoutes from "./routes/workspaces";
import propertiesRoutes from "./routes/properties";
import timelineRoutes from "./routes/timeline";
import tenantRoutes from "./routes/tenants";
import paymentRoutes from "./routes/payments";
import maintenanceRoutes from "./routes/maintenance";
import publicRoutes from "./routes/public";
import tenantProfileRoutes from "./routes/tenant-profile";
import webhookRoutes from "./routes/webhooks";
import ownerRoutes from "./routes/owners";
import bankChangeRequestRoutes from "./routes/bank-change-requests";
import notificationRoutes from "./routes/notifications";
import bankVerificationRoutes from "./routes/bank-verification";
import leaseRoutes from "./routes/leases";
import exportRoutes from "./routes/exports";
import leaseRenewalRoutes from "./routes/lease-renewals";
import adminRoutes from "./routes/admin";
import superAdminRoutes from "./routes/super-admin";
import uploadRoutes from "./routes/upload";
import cronRoutes from "./routes/cron";
import socketPlugin from "./plugins/socket";
import { setupOverdueChecker } from "./cron/overdue-checker";
import { setupLeaseExpiryReminder } from "./cron/lease-expiry-reminder";
import { setupIntegrityChecker } from "./cron/integrity-checker";
import { setupDataRetention } from "./cron/data-retention";
import { setupRegistrationReminder } from "./cron/registration-reminder";
import { setupSubscriptionExpiryChecker } from "./cron/subscription-expiry-checker";

interface FastifyErrorWithMeta extends Error {
  statusCode?: number;
  status?: number;
  code?: string;
  details?: Record<string, unknown> | unknown;
}

export function buildApp() {
  const fastify = Fastify({
    logger: true,
    genReqId: () => crypto.randomUUID(),
    trustProxy: (_address: string, hop: number) => hop < 1, // Trust single reverse proxy hop (0-indexed in proxy-addr) to prevent X-Forwarded-For spoofing
    bodyLimit: 10 * 1024 * 1024, // 10MB for image uploads
  }).withTypeProvider<TypeBoxTypeProvider>();

  // Gracefully handle empty JSON bodies instead of throwing FST_ERR_CTP_EMPTY_JSON_BODY
  // and retain rawBody for cryptographic webhook HMAC verification
  fastify.addContentTypeParser(
    "application/json",
    { parseAs: "string" },
    (req, body: string, done) => {
      (req as unknown as { rawBody?: string }).rawBody = body;
      if (!body || body.trim().length === 0) {
        return done(null, {});
      }
      try {
        return done(null, JSON.parse(body));
      } catch {
        const parseErr: FastifyErrorWithMeta = new Error(
          "Invalid JSON request body.",
        );
        parseErr.statusCode = 400;
        parseErr.code = "INVALID_JSON";
        return done(parseErr, undefined);
      }
    },
  );

  // Security: Restrict CORS to known frontend origins only
  // In development: dynamically allow any localhost, 127.0.0.1, or local emulator origins
  const isProd = process.env.NODE_ENV === "production";
  const allowedOrigins = [
    "https://propertystack.vercel.app",
    process.env.FRONTEND_URL,
  ].filter(Boolean) as string[];

  fastify.register(cors, {
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);

      if (!isProd) {
        try {
          const parsed = new URL(origin);
          const host = parsed.hostname.toLowerCase();
          if (
            (parsed.protocol === "http:" || parsed.protocol === "https:") &&
            (host === "localhost" ||
              host === "127.0.0.1" ||
              host === "::1" ||
              host === "[::1]" ||
              host === "10.0.2.2")
          ) {
            return cb(null, true);
          }
        } catch {
          return cb(null, false);
        }
      }

      const match = allowedOrigins.some(
        (allowed) => allowed && origin.toLowerCase() === allowed.toLowerCase()
      );

      if (match) {
        return cb(null, true);
      }

      return cb(null, false);
    },
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    credentials: true,
  });

  // PRODUCTION HARDENING: Check for mandatory secrets
  const cookieSecret = process.env.COOKIE_SECRET;

  if (isProd && (!cookieSecret || cookieSecret === "super-secret-cookie-key")) {
    throw new Error(
      "PRODUCTION ERROR: COOKIE_SECRET must be set to a secure unique value in production environments.",
    );
  }

  fastify.register(cookie, {
    // L-4 fix: Dev-only fallback is clearly scoped; production enforced above
    secret: cookieSecret || (isProd ? undefined : "dev-only-cookie-secret"),
    parseOptions: {
      secure: isProd,
      sameSite: "strict",
      httpOnly: true,
    },
  });

  // Security: Bank-Grade HTTP security headers (CSP, X-Frame-Options, HSTS, Anti-Sniffing)
  fastify.register(helmet, {
    contentSecurityPolicy: false, // Disabled — API-only server, no HTML rendering
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: { policy: "same-origin" },
    crossOriginResourcePolicy: { policy: "cross-origin" },
    dnsPrefetchControl: { allow: false },
    frameguard: { action: "deny" }, // Anti-Clickjacking: DENY iframe framing
    hidePoweredBy: true, // Strips X-Powered-By header
    hsts: {
      maxAge: 31536000, // 1 Year HSTS preload
      includeSubDomains: true,
      preload: true,
    },
    noSniff: true, // Anti-MIME Sniffing: X-Content-Type-Options: nosniff
    originAgentCluster: true,
    permittedCrossDomainPolicies: { permittedPolicies: "none" },
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    xssFilter: true, // X-XSS-Protection: 1; mode=block
  });

  // Security: Global Web Application Firewall (WAF) & Exploit Blocker
  fastify.register(securityFirewallPlugin);

  // Security: CSRF Protection on all state-changing routes & SameSite cookie enforcement
  fastify.register(csrfProtectionPlugin);

  // Security: Rate limiting — prevents brute force and DDoS
  fastify.register(rateLimit, {
    max: 100,
    timeWindow: "1 minute",
  });

  // Production monitoring — custom zero-cost logger using Supabase
  fastify.register(errorLoggerPlugin);

  // Real-time synchronization
  fastify.register(socketPlugin);

  // Initialize background cron jobs
  setupOverdueChecker(
    fastify as unknown as Parameters<typeof setupOverdueChecker>[0],
  );
  setupLeaseExpiryReminder(
    fastify as unknown as Parameters<typeof setupLeaseExpiryReminder>[0],
  );
  setupIntegrityChecker(
    fastify as unknown as Parameters<typeof setupIntegrityChecker>[0],
  );
  setupDataRetention(
    fastify as unknown as Parameters<typeof setupDataRetention>[0],
  );
  setupRegistrationReminder(
    fastify as unknown as Parameters<typeof setupRegistrationReminder>[0],
  );
  setupSubscriptionExpiryChecker(fastify);

  // Global Security & Cache-Control Hook
  fastify.addHook("onSend", async (request, reply, payload) => {
    // Defense-in-depth: Permissions-Policy header
    reply.header(
      "Permissions-Policy",
      "camera=(), microphone=(), geolocation=(), payment=()",
    );

    // Defense-in-depth: Prevent caching of sensitive authenticated endpoints
    const rawUrl = request.raw.url || request.url;
    if (
      rawUrl.startsWith("/api/workspaces") ||
      rawUrl.startsWith("/api/tenant") ||
      rawUrl.startsWith("/api/admin") ||
      rawUrl.startsWith("/api/super-admin") ||
      rawUrl.startsWith("/api/auth") ||
      rawUrl.startsWith("/api/notifications") ||
      rawUrl.startsWith("/api/uploads")
    ) {
      reply.header(
        "Cache-Control",
        "no-store, no-cache, must-revalidate, proxy-revalidate",
      );
      reply.header("Pragma", "no-cache");
      reply.header("Expires", "0");
    }

    const code = reply.statusCode;
    if (code === 401 || code === 403 || code === 429) {
      let eventType = "UNAUTHORIZED_API_ACCESS";
      if (code === 429) eventType = "RATE_LIMIT_EXCEEDED";

      SecurityService.logEvent(request.ip, eventType, {
        url: request.url,
        method: request.method,
        userAgent: request.headers["user-agent"],
      }).catch((err) => request.log.error({ err }, "[Security Hook Error]"));
    }
  });

  // Custom 404 Handler — prevents Fastify fingerprinting and raw URL reflection
  fastify.setNotFoundHandler((_request, reply) => {
    return reply.status(404).send({
      success: false,
      error: {
        message: "The requested resource was not found.",
        code: "NOT_FOUND",
      },
    });
  });

  // Global Error Handler
  fastify.setErrorHandler((error, request, reply) => {
    if (request._capturedError === undefined) {
      request._capturedError = error;
    }
    const err = error as FastifyErrorWithMeta;
    const statusCode = err.statusCode || err.status || 500;
    const isProdRuntime = process.env.NODE_ENV === "production";

    let errorMessage = err.message || "Internal Server Error";

    // Sanitize raw Prisma and database connection errors across all status codes
    let effectiveStatusCode = statusCode;
    const rawCode = typeof err.code === "string" ? err.code : "";
    const isPrismaUniqueError = rawCode === "P2002" || errorMessage.includes("Unique constraint failed");
    const isTxContentionError =
      rawCode === "P2028" ||
      rawCode === "P2034" ||
      rawCode === "40P01" ||
      rawCode === "55P03" ||
      errorMessage.includes("Transaction already closed") ||
      errorMessage.includes("write conflict") ||
      errorMessage.includes("deadlock detected") ||
      errorMessage.includes("could not obtain lock") ||
      errorMessage.includes("expired transaction");
    if (isPrismaUniqueError) {
      effectiveStatusCode = 409;
      errorMessage = "A record with this unique value already exists.";
    } else if (isTxContentionError) {
      effectiveStatusCode = 409;
      errorMessage = "This operation is currently being processed by another request. Please try again.";
    } else if (
      errorMessage.includes("Can't reach database server") ||
      errorMessage.includes("PrismaClientInitializationError") ||
      errorMessage.includes("PrismaClientKnownRequestError") ||
      errorMessage.includes("PrismaClientUnknownRequestError") ||
      errorMessage.includes("PrismaClientRustPanicError") ||
      errorMessage.includes("Invalid `prisma.") ||
      errorMessage.includes("ConnectorError")
    ) {
      errorMessage = isProdRuntime
        ? "An unexpected server error occurred. Please contact support if the issue persists."
        : "An unexpected database error occurred. Please try again later.";
    } else if (
      (errorMessage.includes("\n") && errorMessage.includes("invocation in")) ||
      errorMessage.includes("Raw query failed") ||
      errorMessage.includes("syntax error at or near")
    ) {
      errorMessage = isProdRuntime
        ? "An unexpected server error occurred. Please contact support if the issue persists."
        : "An unexpected database error occurred. Please try again later.";
    } else if (
      errorMessage.includes("must match pattern") &&
      errorMessage.includes("newPassword")
    ) {
      errorMessage =
        "Password must be at least 8 characters long and contain at least one uppercase letter, one lowercase letter, one number, and one special character.";
    } else if (
      effectiveStatusCode >= 500 &&
      isProdRuntime &&
      !(err instanceof AppError && effectiveStatusCode === 503)
    ) {
      // In production, mask all unhandled 500 errors to prevent system information disclosure
      // while allowing intentional customer-safe 503 AppError / ServiceUnavailableError notices through
      errorMessage =
        "An unexpected server error occurred. Please contact support if the issue persists.";
    }

    const isIntentional503AppError =
      err instanceof AppError && effectiveStatusCode === 503;
    const isPrismaErrorCode = /^P\d{4}$/.test(rawCode);
    let errorCode: string;
    if (isPrismaUniqueError || isTxContentionError) {
      errorCode = "CONFLICT";
    } else if (isPrismaErrorCode || (effectiveStatusCode >= 500 && isProdRuntime && !isIntentional503AppError)) {
      // Never expose Prisma (P1xxx/P2xxx), Node (ECONNREFUSED/ERR_*), or driver error codes
      errorCode = "INTERNAL_SERVER_ERROR";
    } else if (effectiveStatusCode === 429) {
      errorCode = "RATE_LIMIT_EXCEEDED";
    } else if (rawCode === "FST_ERR_VALIDATION") {
      errorCode = "VALIDATION_ERROR";
    } else if (rawCode.startsWith("FST_ERR_")) {
      errorCode = effectiveStatusCode >= 500 ? "INTERNAL_SERVER_ERROR" : "BAD_REQUEST";
    } else {
      errorCode =
        rawCode || (effectiveStatusCode >= 500 ? "INTERNAL_SERVER_ERROR" : "BAD_REQUEST");
    }

    // Only include structured details on <500 intentional AppError instances in production
    const errorDetails =
      effectiveStatusCode >= 500
        ? undefined
        : isProdRuntime
          ? err instanceof AppError
            ? err.details
            : undefined
          : err.details || undefined;

    // Log the error safely server-side
    if (statusCode === 400) {
      const sanitizedBody =
        request.body && typeof request.body === "object"
          ? { ...(request.body as Record<string, unknown>) }
          : request.body;

      if (sanitizedBody && typeof sanitizedBody === "object") {
        delete (sanitizedBody as Record<string, unknown>).password;
        delete (sanitizedBody as Record<string, unknown>).newPassword;
        delete (sanitizedBody as Record<string, unknown>).securityKey;
        delete (sanitizedBody as Record<string, unknown>).secretKey;
      }

      request.log.warn(
        {
          errMessage: err.message,
          body: sanitizedBody,
          params: request.params,
          query: request.query,
        },
        `[400 Error] ${request.method} ${request.url}`,
      );
    } else {
      request.log.error(
        {
          err: error,
          requestId: request.id,
          url: request.url,
          method: request.method,
        },
        "[Unhandled Request Error]",
      );
    }

    // Send structured response — never includes stack traces or internal settings
    return reply.status(effectiveStatusCode).send({
      success: false,
      error: {
        message: errorMessage,
        code: String(errorCode),
        ...(errorDetails !== undefined ? { details: errorDetails } : {}),
        requestId: request.id,
      },
    });
  });

  fastify.get("/", { schema: {} }, async () => {
    return {
      name: "PropertyStack API",
      status: "online",
      health: "/health",
    };
  });

  let cachedDbHealth: {
    isHealthy: boolean;
    latencyMs: number;
    checkedAt: number;
  } | null = null;
  const HEALTH_CACHE_TTL_MS = 10_000;
  const HEALTH_DB_TIMEOUT_MS = 8_000;

  async function probeDatabaseReadiness(): Promise<{
    isHealthy: boolean;
    latencyMs: number;
  }> {
    const now = Date.now();
    const isTestEnv =
      process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);
    if (
      !isTestEnv &&
      cachedDbHealth?.isHealthy &&
      now - cachedDbHealth.checkedAt < HEALTH_CACHE_TTL_MS
    ) {
      return {
        isHealthy: cachedDbHealth.isHealthy,
        latencyMs: cachedDbHealth.latencyMs,
      };
    }

    const startedAt = Date.now();
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error("DB health check timed out"));
        }, HEALTH_DB_TIMEOUT_MS);
        timer.unref?.();
        prisma.$queryRaw`SELECT 1`.then(
          () => {
            clearTimeout(timer);
            resolve();
          },
          (err: unknown) => {
            clearTimeout(timer);
            reject(err);
          },
        );
      });
      const latencyMs = Date.now() - startedAt;
      cachedDbHealth = { isHealthy: true, latencyMs, checkedAt: Date.now() };
      markExternalServiceHealthy("supabase_postgres");
      return { isHealthy: true, latencyMs };
    } catch (dbErr: unknown) {
      const latencyMs = Date.now() - startedAt;
      cachedDbHealth = null;
      void reportExternalServiceIssue({
        service: "supabase_postgres",
        rawError: dbErr,
        endpoint: "/health/ready",
      }).catch(() => {});
      return { isHealthy: false, latencyMs };
    }
  }

  fastify.get(
    "/health",
    { schema: {}, config: { rateLimit: false } },
    async (request, reply) => {
      const query = request.query as Record<string, unknown> | undefined;
      const wantsDeepCheck = query?.deep === "1" || query?.deep === "true";
      if (!wantsDeepCheck) {
        return { status: "ok" };
      }

      reply.header("Cache-Control", "no-store");
      const dbProbe = await probeDatabaseReadiness();
      if (!dbProbe.isHealthy) {
        return reply.status(503).send({
          status: "degraded",
          checks: { api: "up", database: "down" },
          timestamp: new Date().toISOString(),
        });
      }
      return {
        status: "ok",
        checks: { api: "up", database: "up" },
        latencyMs: dbProbe.latencyMs,
        timestamp: new Date().toISOString(),
      };
    },
  );

  fastify.get(
    "/health/ready",
    { schema: {}, config: { rateLimit: false } },
    async (_request, reply) => {
      reply.header("Cache-Control", "no-store");
      const dbProbe = await probeDatabaseReadiness();
      if (!dbProbe.isHealthy) {
        return reply.status(503).send({
          status: "degraded",
          checks: { api: "up", database: "down" },
          timestamp: new Date().toISOString(),
        });
      }
      return {
        status: "ok",
        checks: { api: "up", database: "up" },
        latencyMs: dbProbe.latencyMs,
        timestamp: new Date().toISOString(),
      };
    },
  );

  // Backward compatibility route for older mobile app clients (v0.1.3 and below).
  // These clients still look at onrender.com/downloads/version.json due to hardcoded logic.
  fastify.get("/downloads/version.json", { schema: {} }, async () => {
    return {
      latestVersion: "0.3.12",
      latestBuildNumber: 2030,
      isMandatory: false,
      downloadUrl:
        "https://propertystack.vercel.app/downloads/propertystack-tenant.apk",
      releaseNotes:
        "• In-app Android updates with live download progress & SHA-256 verification\n• Hardened 4-digit PIN & biometric quick-unlock flows\n• Real-time workspace sync & security improvements",
    };
  });

  // Security: Stricter rate limit for auth endpoints (brute force prevention)
  fastify.register(
    async (scope) => {
      scope.register(rateLimit, {
        max: 10,
        timeWindow: "1 minute",
        keyGenerator: (request) => request.ip,
      });
      scope.register(authRoutes);
    },
    { prefix: "/api/auth" },
  );
  fastify.register(workspaceRoutes, { prefix: "/api/workspaces" });
  fastify.register(propertiesRoutes, {
    prefix: "/api/workspaces/:workspaceId/properties",
  });
  fastify.register(timelineRoutes, {
    prefix: "/api/workspaces/:workspaceId/timeline",
  });
  fastify.register(tenantRoutes, {
    prefix: "/api/workspaces/:workspaceId/tenants",
  });
  fastify.register(paymentRoutes, {
    prefix: "/api/workspaces/:workspaceId/payments",
  });
  fastify.register(maintenanceRoutes, {
    prefix: "/api/workspaces/:workspaceId/maintenance",
  });
  fastify.register(ownerRoutes, {
    prefix: "/api/workspaces/:workspaceId/owners",
  });
  fastify.register(bankChangeRequestRoutes, {
    prefix: "/api/workspaces/:workspaceId/bank-change-requests",
  });
  fastify.register(tenantProfileRoutes, { prefix: "/api/tenant" });
  fastify.register(notificationRoutes, { prefix: "/api/notifications" });
  fastify.register(publicRoutes, { prefix: "/api/public" });
  fastify.register(webhookRoutes, { prefix: "/api/public/webhooks" });

  // Security: Extremely strict rate limit for public logs to prevent DB exhaustion
  fastify.register(
    async (scope) => {
      scope.register(rateLimit, {
        max: 5,
        timeWindow: "1 minute",
        keyGenerator: (request) => request.ip,
      });
      scope.register(publicLogRoutes);
    },
    { prefix: "/api/public" },
  );

  // Security: Bank account resolution rate limit (anti-enumeration: 15 req/min)
  fastify.register(
    async (scope) => {
      scope.register(rateLimit, {
        max: 15,
        timeWindow: "1 minute",
        keyGenerator: (request) => request.ip,
      });
      scope.register(bankVerificationRoutes);
    },
    { prefix: "/api/workspaces/:workspaceId/bank" },
  );

  fastify.register(leaseRoutes, {
    prefix: "/api/workspaces/:workspaceId/leases",
  });
  fastify.register(leaseRenewalRoutes, {
    prefix: "/api/workspaces/:workspaceId",
  });

  // Security: Document and PDF/CSV exports rate limit (DoS prevention: 10 req/min)
  fastify.register(
    async (scope) => {
      scope.register(rateLimit, {
        max: 10,
        timeWindow: "1 minute",
        keyGenerator: (request) => request.ip,
      });
      scope.register(exportRoutes);
    },
    { prefix: "/api/workspaces/:workspaceId/export" },
  );

  fastify.register(adminRoutes, { prefix: "/api/admin" });

  // Security: Stricter rate limit for super-admin routes (data exfiltration prevention)
  fastify.register(
    async (scope) => {
      scope.register(rateLimit, {
        max: 20,
        timeWindow: "1 minute",
        keyGenerator: (request) => request.ip,
      });
      scope.register(superAdminRoutes);
    },
    { prefix: "/api/super-admin" },
  );

  // Security: Uploads presigned URL generation rate limit (storage abuse prevention: 20 req/min)
  fastify.register(
    async (scope) => {
      scope.register(rateLimit, {
        max: 20,
        timeWindow: "1 minute",
        keyGenerator: (request) => request.ip,
      });
      scope.register(uploadRoutes);
    },
    { prefix: "/api/uploads" },
  );

  fastify.register(cronRoutes, { prefix: "/api/cron" });

  return fastify;
}

export const app = buildApp();
