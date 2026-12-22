import fs from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app";
import { prisma } from "../src/lib/database";
import { ValidationError } from "../src/lib/errors";
import { SecurityService } from "../src/services/security";

describe("Production Debug Off, Stack Trace & Settings Zero-Leak Hardening", () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalCookieSecret = process.env.COOKIE_SECRET;
  let testApp: ReturnType<typeof buildApp>;

  beforeAll(async () => {
    vi.spyOn(prisma.errorLog, "create").mockResolvedValue({
      id: "mock-error-log-id",
      level: "error",
      message: "mock",
      stack: null,
      context: null,
      source: "api",
      resolved: false,
      createdAt: new Date(),
    });
    vi.spyOn(SecurityService, "logEvent").mockResolvedValue(undefined);

    process.env.COOKIE_SECRET =
      "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90";

    testApp = buildApp();

    // Register synthetic fault probes to verify production error handler masking
    testApp.get("/__probe/unhandled-500", async () => {
      const secretLeakError = new Error(
        "FATAL: postgres://admin:SuperSecretDbPass@10.0.4.12:5432/prod failed at /app/src/services/billing.ts:88:13",
      ) as Error & {
        code?: string;
        details?: Record<string, unknown>;
      };
      secretLeakError.code = "P2021";
      secretLeakError.details = {
        internalHost: "10.0.4.12",
        table: "WorkspaceSecret",
      };
      throw secretLeakError;
    });

    testApp.get("/__probe/prisma-conn", async () => {
      const prismaErr = new Error(
        "Invalid `prisma.user.findUnique()` invocation in /srv/api/dist/routes/auth.js:14:9\nCan't reach database server at `aws-1-eu-north-1.pooler.supabase.com:6543`",
      ) as Error & { code?: string };
      prismaErr.code = "P1001";
      throw prismaErr;
    });

    testApp.get("/__probe/app-validation", async () => {
      throw new ValidationError("Unit number is required", {
        field: "unitNumber",
      });
    });

    testApp.get("/__probe/library-400", async () => {
      const libErr = new Error("Bad query format") as Error & {
        statusCode?: number;
        code?: string;
        details?: Record<string, unknown>;
      };
      libErr.statusCode = 400;
      libErr.code = "FST_ERR_CTP_INVALID_CONTENT_LENGTH";
      libErr.details = { parserInternalState: "buffer_offset_42" };
      throw libErr;
    });

    await testApp.ready();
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
    vi.restoreAllMocks();
    await testApp.close();
  });

  it("fails closed at startup in production when COOKIE_SECRET is missing or default", () => {
    // Arrange
    process.env.NODE_ENV = "production";
    const saved = process.env.COOKIE_SECRET;
    process.env.COOKIE_SECRET = "super-secret-cookie-key";

    try {
      // Act & Assert
      expect(() => buildApp()).toThrow(/COOKIE_SECRET/);
    } finally {
      process.env.COOKIE_SECRET = saved;
    }
  });

  it("scrubs framework name, internal port, version, and X-Powered-By from GET /", async () => {
    // Arrange
    process.env.NODE_ENV = "production";

    // Act
    const res = await testApp.inject({
      method: "GET",
      url: "/",
    });

    // Assert
    expect(res.statusCode).toBe(200);
    expect(res.headers["x-powered-by"]).toBeUndefined();
    const bodyText = res.body;
    const json = res.json() as Record<string, unknown>;
    expect(json).toEqual({
      name: "PropertyStack API",
      status: "online",
      health: "/health",
    });
    expect(bodyText.toLowerCase()).not.toContain("fastify");
    expect(bodyText).not.toContain("3002");
    expect(json.version).toBeUndefined();
    expect(json.docs).toBeUndefined();
  });

  it("returns a non-reflective custom 404 payload on unknown API routes", async () => {
    // Arrange
    process.env.NODE_ENV = "production";

    // Act
    const res = await testApp.inject({
      method: "GET",
      url: "/api/unknown-internal-config-probe-98765",
    });

    // Assert
    expect(res.statusCode).toBe(404);
    const json = res.json();
    expect(json).toEqual({
      success: false,
      error: {
        message: "The requested resource was not found.",
        code: "NOT_FOUND",
      },
    });
    expect(res.body).not.toContain("unknown-internal-config-probe-98765");
    expect(res.body).not.toContain("Route GET:");
  });

  it("masks V8 JSON SyntaxError internals on malformed JSON payloads", async () => {
    // Arrange
    process.env.NODE_ENV = "production";

    // Act
    const res = await testApp.inject({
      method: "POST",
      url: "/api/auth/login",
      headers: { "content-type": "application/json" },
      payload: '{"email": "broken_json_payload',
    });

    // Assert
    expect(res.statusCode).toBe(400);
    const json = res.json();
    expect(json.error.code).toBe("INVALID_JSON");
    expect(json.error.message).toBe("Invalid JSON request body.");
    expect(res.body).not.toContain("Unexpected");
    expect(res.body).not.toContain("position");
    expect(json.error.stack).toBeUndefined();
  });

  it("masks stack traces, DB credentials, internal file paths, Prisma codes, and details on production 500s", async () => {
    // Arrange
    process.env.NODE_ENV = "production";

    // Act
    const res = await testApp.inject({
      method: "GET",
      url: "/__probe/unhandled-500",
    });

    // Assert
    expect(res.statusCode).toBe(500);
    const json = res.json();
    expect(json.success).toBe(false);
    expect(json.error.message).toBe(
      "An unexpected server error occurred. Please contact support if the issue persists.",
    );
    expect(json.error.code).toBe("INTERNAL_SERVER_ERROR");
    expect(json.error.details).toBeUndefined();
    expect(json.error.stack).toBeUndefined();
    expect(res.body).not.toContain("SuperSecretDbPass");
    expect(res.body).not.toContain("10.0.4.12");
    expect(res.body).not.toContain("billing.ts");
    expect(res.body).not.toContain("P2021");
    expect(res.body).not.toContain("WorkspaceSecret");
  });

  it("masks Prisma connection hostnames and invocation paths in production", async () => {
    // Arrange
    process.env.NODE_ENV = "production";

    // Act
    const res = await testApp.inject({
      method: "GET",
      url: "/__probe/prisma-conn",
    });

    // Assert
    expect(res.statusCode).toBe(500);
    const json = res.json();
    expect(json.error.code).toBe("INTERNAL_SERVER_ERROR");
    expect(json.error.message).toBe(
      "An unexpected server error occurred. Please contact support if the issue persists.",
    );
    expect(res.body).not.toContain("supabase.com");
    expect(res.body).not.toContain("P1001");
    expect(res.body).not.toContain("/srv/api");
  });

  it("normalizes Fastify FST_ERR_* codes and strips non-AppError details while preserving intentional AppError details", async () => {
    // Arrange
    process.env.NODE_ENV = "production";

    // Act
    const [appErrRes, libErrRes] = await Promise.all([
      testApp.inject({ method: "GET", url: "/__probe/app-validation" }),
      testApp.inject({ method: "GET", url: "/__probe/library-400" }),
    ]);

    // Assert intentional AppError preserves safe validation metadata
    expect(appErrRes.statusCode).toBe(400);
    expect(appErrRes.json().error.code).toBe("VALIDATION_ERROR");
    expect(appErrRes.json().error.details).toEqual({ field: "unitNumber" });

    // Assert non-AppError 400 strips FST_ERR_ prefix and raw internal details
    expect(libErrRes.statusCode).toBe(400);
    expect(libErrRes.json().error.code).toBe("BAD_REQUEST");
    expect(libErrRes.json().error.details).toBeUndefined();
    expect(libErrRes.body).not.toContain("FST_ERR_");
    expect(libErrRes.body).not.toContain("buffer_offset_42");
  });

  it("accepts sanitized client error boundary logs on POST /api/public/logs without triggering WAF strikes or leaking log contents", async () => {
    // Arrange
    process.env.NODE_ENV = "production";
    const rawBundlerStack =
      "Error: Hydration mismatch\n    at Component (webpack-internal:///../../node_modules/react-dom/cjs/react-dom.production.js:12:4)";
    const sanitizedStack = rawBundlerStack.replace(/\.\.[\\/]/g, "[up]/");

    // Act
    const res = await testApp.inject({
      method: "POST",
      url: "/api/public/logs",
      payload: {
        level: "error",
        source: "web",
        message: "Client-side Application Error",
        stack: sanitizedStack,
        context: { url: "https://propertystack.vercel.app/dashboard" },
      },
    });

    // Assert
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({
      success: true,
      id: "mock-error-log-id",
    });
  });

  it("verifies Next.js production config disables X-Powered-By and browser source maps, and error pages render zero error internals", () => {
    // Arrange
    const webRoot = path.resolve(__dirname, "../../web");
    const nextConfigSource = fs.readFileSync(
      path.join(webRoot, "next.config.ts"),
      "utf8",
    );
    const shellSource = fs.readFileSync(
      path.join(webRoot, "src/components/shared/ErrorStateShell.tsx"),
      "utf8",
    );
    const errorPageSource = fs.readFileSync(
      path.join(webRoot, "src/app/error.tsx"),
      "utf8",
    );
    const globalErrorSource = fs.readFileSync(
      path.join(webRoot, "src/app/global-error.tsx"),
      "utf8",
    );
    const notFoundSource = fs.readFileSync(
      path.join(webRoot, "src/app/not-found.tsx"),
      "utf8",
    );

    // Assert Next.js config locks
    expect(nextConfigSource).toMatch(/poweredByHeader:\s*false/);
    expect(nextConfigSource).toMatch(/productionBrowserSourceMaps:\s*false/);

    // Assert custom 404, 500, and global-500 exist and never interpolate error.stack / error.message / process.env into DOM
    expect(notFoundSource).toContain('variant="404"');
    expect(errorPageSource).toContain('variant="500"');
    expect(globalErrorSource).toContain('variant="500"');
    expect(shellSource).not.toMatch(/error\.(stack|message|digest)/);
    expect(shellSource).not.toContain("process.env");
  });
});
