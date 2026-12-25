import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { buildApp } from "../src/app";
import { prisma } from "../src/lib/database";
import { resetErrorAlertThrottleForTesting } from "../src/lib/error-reporter";
import { ValidationError } from "../src/lib/errors";
import * as mailer from "../src/lib/mailer";
import { authCache, tokenHash } from "../src/lib/middleware";
import { SecurityService } from "../src/services/security";

describe("Server Error Logging (URL, User, Stack Trace), Admin Viewer API & Uptime Readiness", () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalCookieSecret = process.env.COOKIE_SECRET;
  const originalCronSecret = process.env.CRON_SECRET;

  const managerToken = "test-manager-jwt-token";
  const adminToken = "test-super-admin-jwt-token";
  const managerUserId = "mgr-user-uuid-101";
  const adminUserId = "super-admin-uuid-909";

  let testApp: ReturnType<typeof buildApp>;
  let createErrorLogSpy: ReturnType<typeof vi.spyOn>;
  let sendEmailSpy: ReturnType<typeof vi.spyOn>;

  beforeAll(async () => {
    process.env.COOKIE_SECRET =
      "f0e1d2c3b4a5968778695a4b3c2d1e0ff0e1d2c3b4a5968778695a4b3c2d1e0f";
    process.env.CRON_SECRET = "shared-server-log-cron-secret-32chars";

    vi.spyOn(SecurityService, "logEvent").mockResolvedValue(undefined);
    vi.spyOn(prisma.auditLog, "create").mockResolvedValue({
      id: "audit-1",
      actorId: adminUserId,
      actorName: "Root Admin",
      actorEmail: "root@propertystack.com",
      action: "DELETE_ERROR_LOG",
      entityType: "ERROR_LOG",
      entityId: "err-1",
      details: "deleted",
      workspaceId: null,
      ipAddress: "127.0.0.1",
      createdAt: new Date(),
    });

    vi.spyOn(prisma.user, "findUnique").mockImplementation((async (args: {
      where: { id?: string };
    }) => {
      if (args.where.id === managerUserId) {
        return {
          id: managerUserId,
          email: "ada.manager@propertystack.com",
          name: "Ada Manager",
          role: "PROPERTY_MANAGER",
          isActive: true,
        };
      }
      if (args.where.id === adminUserId) {
        return {
          id: adminUserId,
          email: "root@propertystack.com",
          name: "Root Admin",
          role: "SUPER_ADMIN",
          isActive: true,
        };
      }
      return null;
    }) as unknown as typeof prisma.user.findUnique);

    authCache.set(tokenHash(managerToken), {
      userId: managerUserId,
      globalUserRole: "PROPERTY_MANAGER",
      isAAL2: false,
      expiresAt: Date.now() + 60 * 60 * 1000,
    });

    authCache.set(tokenHash(adminToken), {
      userId: adminUserId,
      globalUserRole: "SUPER_ADMIN",
      isAAL2: true,
      isAdminVerified: true,
      expiresAt: Date.now() + 60 * 60 * 1000,
    });

    sendEmailSpy = vi
      .spyOn(mailer, "sendEmail")
      .mockResolvedValue({ messageId: "mock-alert-msg-id", provider: "mock" });

    createErrorLogSpy = vi
      .spyOn(prisma.errorLog, "create")
      .mockResolvedValue({
        id: "created-err-log-1",
        level: "error",
        message: "mock",
        stack: "Error: mock",
        context: {},
        source: "api",
        createdAt: new Date(),
      } as never);

    testApp = buildApp();

    // 1. Thrown 500 server error probe
    testApp.get("/__probe/server-throw", async () => {
      throw new Error(
        "Lease PDF generation crashed on postgres://admin:LeakSecret99@10.0.0.8:5432/prod",
      );
    });

    // 2. Caught 500 route reply probe (simulates route try/catch returning reply.status(500))
    testApp.post("/__probe/server-caught-500", async (request, reply) => {
      try {
        throw new TypeError("Cannot read properties of undefined (reading 'yearlyRent')");
      } catch (err: unknown) {
        request.log.error({ err }, "Caught billing calculation failure");
        return reply.status(500).send({ error: "Failed to calculate rent ledger" });
      }
    });

    // 3. Client 400 validation error probe (should NOT be saved as a server error)
    testApp.get("/__probe/client-400", async () => {
      throw new ValidationError("Invalid filter value");
    });

    await testApp.ready();
  });

  beforeEach(() => {
    createErrorLogSpy.mockClear();
    sendEmailSpy.mockClear();
    resetErrorAlertThrottleForTesting();
  });

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
  });

  afterAll(async () => {
    process.env.NODE_ENV = originalNodeEnv;
    if (originalCookieSecret === undefined) {
      delete process.env.COOKIE_SECRET;
    } else {
      process.env.COOKIE_SECRET = originalCookieSecret;
    }
    if (originalCronSecret === undefined) {
      delete process.env.CRON_SECRET;
    } else {
      process.env.CRON_SECRET = originalCronSecret;
    }
    authCache.delete(tokenHash(managerToken));
    authCache.delete(tokenHash(adminToken));
    vi.restoreAllMocks();
    await testApp.close();
  });

  it("saves thrown 500 server errors with sanitized full URL, authenticated user, and scrubbed stack trace", async () => {
    // Arrange
    process.env.NODE_ENV = "production";

    // Act
    const res = await testApp.inject({
      method: "GET",
      url: "/__probe/server-throw?workspaceId=ws-42&resetToken=SensitiveUrlSecret",
      headers: {
        authorization: `Bearer ${managerToken}`,
      },
    });

    // Assert
    expect(res.statusCode).toBe(500);
    expect(createErrorLogSpy).toHaveBeenCalledTimes(1);

    const createArg = createErrorLogSpy.mock.calls[0][0] as {
      data: {
        level: string;
        source: string;
        message: string;
        stack: string;
        context: Record<string, unknown>;
      };
    };

    expect(createArg.data.level).toBe("error");
    expect(createArg.data.source).toBe("api");
    expect(createArg.data.message).toContain("Lease PDF generation crashed");
    expect(createArg.data.message).not.toContain("LeakSecret99");
    expect(createArg.data.message).toContain("[REDACTED]");

    expect(createArg.data.stack).toContain("server-error-logging.test.ts");
    expect(createArg.data.stack).not.toContain("LeakSecret99");

    expect(createArg.data.context.url).toBe(
      "/__probe/server-throw?workspaceId=ws-42&resetToken=[REDACTED]",
    );
    expect(createArg.data.context.method).toBe("GET");
    expect(createArg.data.context.statusCode).toBe(500);
    expect(createArg.data.context.user).toEqual({
      id: managerUserId,
      email: "ada.manager@propertystack.com",
      name: "Ada Manager",
      role: "PROPERTY_MANAGER",
    });
  });

  it("saves caught 500 route responses (try/catch reply.status(500)) with original stack trace, URL, and user", async () => {
    // Arrange
    process.env.NODE_ENV = "production";

    // Act
    const res = await testApp.inject({
      method: "POST",
      url: "/__probe/server-caught-500?month=2026-12",
      headers: {
        authorization: `Bearer ${managerToken}`,
      },
      payload: { leaseId: "lease-77" },
    });

    // Assert
    expect(res.statusCode).toBe(500);
    expect(createErrorLogSpy).toHaveBeenCalledTimes(1);

    const createArg = createErrorLogSpy.mock.calls[0][0] as {
      data: {
        message: string;
        stack: string;
        context: Record<string, unknown>;
      };
    };

    expect(createArg.data.message).toContain("yearlyRent");
    expect(createArg.data.stack).toContain("TypeError");
    expect(createArg.data.context.url).toBe(
      "/__probe/server-caught-500?month=2026-12",
    );
    expect(createArg.data.context.method).toBe("POST");
    expect(createArg.data.context.statusCode).toBe(500);
    expect(createArg.data.context.user).toEqual({
      id: managerUserId,
      email: "ada.manager@propertystack.com",
      name: "Ada Manager",
      role: "PROPERTY_MANAGER",
    });
  });

  it("does not record 4xx client validation errors as server errors", async () => {
    // Act
    const res = await testApp.inject({
      method: "GET",
      url: "/__probe/client-400",
    });

    // Assert
    expect(res.statusCode).toBe(400);
    expect(createErrorLogSpy).not.toHaveBeenCalled();
  });

  it("enforces x-server-log-secret on POST /api/public/logs/server and attributes forwarded Next.js user token", async () => {
    // Arrange
    process.env.NODE_ENV = "production";

    // Act 1: Missing secret must fail closed with 401
    const unauthorizedRes = await testApp.inject({
      method: "POST",
      url: "/api/public/logs/server",
      payload: {
        message: "SSR failure",
        url: "https://propertystack.vercel.app/dashboard/properties",
      },
    });

    // Assert 1
    expect(unauthorizedRes.statusCode).toBe(401);
    expect(createErrorLogSpy).not.toHaveBeenCalled();

    // Act 2: Authenticated Next.js server instrumentation report
    const validRes = await testApp.inject({
      method: "POST",
      url: "/api/public/logs/server",
      headers: {
        "x-server-log-secret": "shared-server-log-cron-secret-32chars",
      },
      payload: {
        level: "error",
        message: "RSC render failure in PropertiesView",
        stack:
          "Error: RSC render failure\n    at PropertiesView ([up]/src/app/dashboard/page.tsx:44:11)",
        url: "https://propertystack.vercel.app/dashboard/properties?tab=units&token=RawJwt123",
        method: "GET",
        statusCode: 500,
        forwardedAuthToken: managerToken,
        context: {
          routerKind: "App Router",
          routePath: "/dashboard/[[...view]]",
          routeType: "render",
        },
      },
    });

    // Assert 2
    expect(validRes.statusCode).toBe(201);
    expect(createErrorLogSpy).toHaveBeenCalledTimes(1);

    const saved = createErrorLogSpy.mock.calls[0][0] as {
      data: {
        source: string;
        stack: string;
        context: Record<string, unknown>;
      };
    };
    expect(saved.data.source).toBe("web-server");
    expect(saved.data.stack).toContain("PropertiesView");
    expect(saved.data.context.url).toBe(
      "https://propertystack.vercel.app/dashboard/properties?tab=units&token=[REDACTED]",
    );
    expect(saved.data.context.user).toEqual({
      id: managerUserId,
      email: "ada.manager@propertystack.com",
      name: "Ada Manager",
      role: "PROPERTY_MANAGER",
    });
  });

  it("returns sanitized stack traces, URLs, and batch-enriched users on GET /api/super-admin/errors", async () => {
    // Arrange
    vi.spyOn(prisma.errorLog, "findMany").mockResolvedValueOnce([
      {
        id: "err-row-1",
        level: "error",
        source: "api",
        message: "Unhandled crash",
        stack:
          "Error: Unhandled crash on postgres://postgres:DbSecretPass@db.internal:5432/app\n    at handler (/app/src/routes/leases.ts:102:9)",
        createdAt: new Date("2026-12-23T19:00:00.000Z"),
        context: {
          url: "/api/workspaces/ws-1/leases?status=ACTIVE",
          method: "POST",
          statusCode: 500,
          requestId: "req-abc-123",
          user: {
            id: managerUserId,
            email: null,
            name: null,
            role: "PROPERTY_MANAGER",
          },
        },
      },
    ] as never).mockResolvedValueOnce([] as never);

    vi.spyOn(prisma.errorLog, "count")
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(1);

    vi.spyOn(prisma.user, "findMany").mockResolvedValueOnce([
      {
        id: managerUserId,
        email: "ada.manager@propertystack.com",
        name: "Ada Manager",
        role: "PROPERTY_MANAGER",
      },
    ] as never);

    // Act
    const res = await testApp.inject({
      method: "GET",
      url: "/api/super-admin/errors?source=server&limit=10",
      headers: {
        authorization: `Bearer ${adminToken}`,
      },
    });

    // Assert
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.errors).toHaveLength(1);
    const item = body.errors[0];
    expect(item.url).toBe("/api/workspaces/ws-1/leases?status=ACTIVE");
    expect(item.method).toBe("POST");
    expect(item.statusCode).toBe(500);
    expect(item.stack).toContain("leases.ts:102:9");
    expect(item.stack).not.toContain("DbSecretPass");
    expect(item.stack).toContain("[REDACTED]");
    expect(item.user).toEqual({
      id: managerUserId,
      email: "ada.manager@propertystack.com",
      name: "Ada Manager",
      role: "PROPERTY_MANAGER",
    });
    expect(body.summary.serverErrors24h).toBe(1);
  });

  it("verifies database connectivity on GET /health/ready and returns 503 without leaking secrets when DB is down", async () => {
    // Arrange 1: Healthy DB
    const queryRawSpy = vi
      .spyOn(prisma, "$queryRaw")
      .mockResolvedValueOnce([{ "?column?": 1 }] as never);

    // Act 1
    const healthyRes = await testApp.inject({
      method: "GET",
      url: "/health/ready",
    });

    // Assert 1
    expect(healthyRes.statusCode).toBe(200);
    const healthyJson = healthyRes.json();
    expect(healthyJson.status).toBe("ok");
    expect(healthyJson.checks).toEqual({ api: "up", database: "up" });
    expect(typeof healthyJson.latencyMs).toBe("number");

    // Arrange 2: Unreachable DB throwing connection string details
    queryRawSpy.mockRejectedValueOnce(
      new Error(
        "Can't reach database server at postgres://postgres:SuperSecret@10.0.2.5:5432/prod",
      ),
    );

    // Act 2
    const degradedRes = await testApp.inject({
      method: "GET",
      url: "/health/ready",
    });

    // Assert 2
    expect(degradedRes.statusCode).toBe(503);
    expect(degradedRes.body).not.toContain("SuperSecret");
    expect(degradedRes.body).not.toContain("10.0.2.5");
    expect(degradedRes.json()).toMatchObject({
      status: "degraded",
      checks: { api: "up", database: "down" },
    });
  });

  it("permits cross-origin DELETE preflight from propertystack.vercel.app for Super Admin error dismissal", async () => {
    process.env.NODE_ENV = "production";

    const preflightRes = await testApp.inject({
      method: "OPTIONS",
      url: "/api/super-admin/errors/err-row-1",
      headers: {
        origin: "https://propertystack.vercel.app",
        "access-control-request-method": "DELETE",
        "access-control-request-headers": "authorization,x-csrf-token,x-requested-with",
      },
    });

    expect(preflightRes.statusCode).toBe(204);
    expect(preflightRes.headers["access-control-allow-origin"]).toBe(
      "https://propertystack.vercel.app",
    );
    expect(
      String(preflightRes.headers["access-control-allow-methods"]),
    ).toContain("DELETE");
  });

  it("emails propertystackapp@gmail.com on 5xx server errors with URL, user, and scrubbed stack, throttles duplicates, and never emails on public client logs", async () => {
    const savedAdminEmail = process.env.ADMIN_EMAIL;
    process.env.ADMIN_EMAIL = "propertystackapp@gmail.com";
    process.env.NODE_ENV = "production";

    try {
      // 1. First 500 server crash triggers email alert to propertystackapp@gmail.com
      const firstCrash = await testApp.inject({
        method: "GET",
        url: "/__probe/server-throw?workspaceId=ws-42&resetToken=SensitiveUrlSecret",
        headers: {
          authorization: `Bearer ${managerToken}`,
        },
      });
      expect(firstCrash.statusCode).toBe(500);

      await vi.waitFor(() => {
        expect(sendEmailSpy).toHaveBeenCalledTimes(1);
      });

      const [to, subject, plainText, html, , options] =
        sendEmailSpy.mock.calls[0] as [
          string,
          string,
          string,
          string,
          unknown,
          { category?: string },
        ];
      expect(to).toBe("propertystackapp@gmail.com");
      expect(subject).toContain("Fastify API Server 500 on GET /__probe/server-throw");
      expect(plainText).toContain(
        "/__probe/server-throw?workspaceId=ws-42&resetToken=[REDACTED]",
      );
      expect(plainText).toContain("Ada Manager (ada.manager@propertystack.com)");
      expect(plainText).not.toContain("LeakSecret99");
      expect(plainText).not.toContain("SensitiveUrlSecret");
      expect(html).toContain("SERVER ERROR ALERT");
      expect(html).toContain("Open Error Flight Recorder");
      expect(html).not.toContain("LeakSecret99");
      expect(options).toEqual({ category: "security_alert" });

      // 2. Identical crash immediately after is deduplicated within 5-minute cooldown
      const duplicateCrash = await testApp.inject({
        method: "GET",
        url: "/__probe/server-throw?workspaceId=ws-99&resetToken=AnotherSecret",
        headers: {
          authorization: `Bearer ${managerToken}`,
        },
      });
      expect(duplicateCrash.statusCode).toBe(500);
      expect(createErrorLogSpy).toHaveBeenCalledTimes(2);
      expect(sendEmailSpy).toHaveBeenCalledTimes(1);

      // 3. Public unauthenticated browser client log (/api/public/logs) must NEVER trigger inbox email spam
      const publicBrowserLog = await testApp.inject({
        method: "POST",
        url: "/api/public/logs",
        headers: { origin: "https://propertystack.vercel.app" },
        payload: {
          level: "error",
          source: "web",
          message: "Visitor browser error",
          stack: "Error: Visitor browser error",
        },
      });
      expect(publicBrowserLog.statusCode).toBe(201);
      expect(sendEmailSpy).toHaveBeenCalledTimes(1);
    } finally {
      if (savedAdminEmail === undefined) {
        delete process.env.ADMIN_EMAIL;
      } else {
        process.env.ADMIN_EMAIL = savedAdminEmail;
      }
    }
  });
});
