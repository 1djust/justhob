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
import {
  MemorySpendStore,
  resetRateLimitsForTesting,
  setSpendStoreForTesting,
} from "../src/lib/cost-guard";
import {
  recordServerError,
  reportCronFailure,
  resetErrorAlertThrottleForTesting,
} from "../src/lib/error-reporter";
import {
  classifyUpstreamFailure,
  clearExternalServiceAlerts,
  getExternalServiceAlertsSnapshot,
  getExternalServiceAlertsSnapshotWithHistory,
  inspectSupabaseAuthFailure,
  reportExternalServiceIssue,
} from "../src/lib/external-service-alerts";
import * as mailer from "../src/lib/mailer";
import { authCache, tokenHash } from "../src/lib/middleware";
import * as supabaseModule from "../src/lib/supabase";
import { AiMaintenanceTriageService } from "../src/services/ai-maintenance-triage";
import { SecurityService } from "../src/services/security";

const ENV_KEYS = [
  "ENABLE_SERVICE_ALERTS_IN_TEST",
  "ENABLE_SERVICE_ALERT_DB_IN_TEST",
  "ALERT_WEBHOOK_URL",
  "ALERT_TELEGRAM_CHAT_ID",
  "ADMIN_EMAIL",
  "OPENAI_API_KEY",
  "PAYSTACK_SECRET_KEY",
  "SUPABASE_URL",
  "COOKIE_SECRET",
  "NODE_ENV",
] as const;

describe("External Service Outage & Credit Exhaustion UX + Multi-Channel Admin Alerting", () => {
  const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> =
    {};
  const managerToken = "ext-alerts-manager-jwt";
  const managerUserId = "ext-alerts-mgr-001";
  const superAdminToken = "ext-alerts-super-admin-jwt";
  const superAdminId = "ext-alerts-super-admin-999";
  const workspaceId = "ext-alerts-ws-001";
  let testApp: ReturnType<typeof buildApp>;

  beforeAll(async () => {
    process.env.COOKIE_SECRET =
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    process.env.SUPABASE_URL = "https://example-project.supabase.co";

    authCache.set(tokenHash(managerToken), {
      userId: managerUserId,
      globalUserRole: "PROPERTY_MANAGER",
      isAAL2: false,
      expiresAt: Date.now() + 60 * 60 * 1000,
    });

    authCache.set(tokenHash(superAdminToken), {
      userId: superAdminId,
      globalUserRole: "SUPER_ADMIN",
      isAAL2: true,
      isAdminVerified: true,
      expiresAt: Date.now() + 60 * 60 * 1000,
    });

    vi.spyOn(prisma.workspaceMember, "findUnique").mockResolvedValue({
      id: "wm-ext-1",
      userId: managerUserId,
      workspaceId,
      role: "PROPERTY_MANAGER",
    } as never);

    vi.spyOn(prisma.workspaceMember, "findFirst").mockResolvedValue(null);
    vi.spyOn(prisma.user, "findUnique").mockResolvedValue({
      id: superAdminId,
      name: "Root Admin",
      email: "propertystackapp@gmail.com",
      role: "SUPER_ADMIN",
    } as never);
    vi.spyOn(prisma.auditLog, "create").mockResolvedValue({
      id: "audit-ext-test-1",
    } as never);
    vi.spyOn(SecurityService, "logEvent").mockResolvedValue(undefined);
    vi.spyOn(SecurityService, "isAccountOrIpLockedOut").mockReturnValue({
      isLocked: false,
    });

    testApp = buildApp();
    await testApp.ready();
  });

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      savedEnv[key] = process.env[key];
    }
    delete process.env.ENABLE_SERVICE_ALERTS_IN_TEST;
    delete process.env.ENABLE_SERVICE_ALERT_DB_IN_TEST;
    delete process.env.ALERT_WEBHOOK_URL;
    delete process.env.ALERT_TELEGRAM_CHAT_ID;
    process.env.ADMIN_EMAIL = "propertystackapp@gmail.com";
    process.env.SUPABASE_URL = "https://example-project.supabase.co";

    clearExternalServiceAlerts();
    resetErrorAlertThrottleForTesting();
    resetRateLimitsForTesting();
    setSpendStoreForTesting(new MemorySpendStore());

    // Keep auth & workspace mocks intact while resetting transient spies per test
    vi.spyOn(prisma.workspaceMember, "findUnique").mockResolvedValue({
      id: "wm-ext-1",
      userId: managerUserId,
      workspaceId,
      role: "PROPERTY_MANAGER",
    } as never);
    vi.spyOn(prisma.workspaceMember, "findFirst").mockResolvedValue(null);
    vi.spyOn(prisma.user, "findUnique").mockResolvedValue({
      id: superAdminId,
      name: "Root Admin",
      email: "propertystackapp@gmail.com",
      role: "SUPER_ADMIN",
    } as never);
    vi.spyOn(prisma.auditLog, "create").mockResolvedValue({
      id: "audit-ext-test-1",
    } as never);
    vi.spyOn(SecurityService, "logEvent").mockResolvedValue(undefined);
    vi.spyOn(SecurityService, "isAccountOrIpLockedOut").mockReturnValue({
      isLocked: false,
    });
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      const prev = savedEnv[key];
      if (prev === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = prev;
      }
    }
    clearExternalServiceAlerts();
    resetErrorAlertThrottleForTesting();
    resetRateLimitsForTesting();
    setSpendStoreForTesting(null);
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await testApp.close();
  });

  it("classifies credit/quota exhaustion, auth/config errors, outages, and Supabase Auth rejections accurately", () => {
    // OUT_OF_CREDIT classifications
    expect(classifyUpstreamFailure(402, "Payment required")).toBe("OUT_OF_CREDIT");
    expect(classifyUpstreamFailure(429, "Rate limited")).toBe("OUT_OF_CREDIT");
    expect(classifyUpstreamFailure(400, "insufficient_quota")).toBe("OUT_OF_CREDIT");
    expect(classifyUpstreamFailure(400, "not_enough_credits in Brevo")).toBe("OUT_OF_CREDIT");
    expect(classifyUpstreamFailure(null, "550 5.4.5 Daily user sending limit exceeded")).toBe("OUT_OF_CREDIT");

    // AUTH_OR_CONFIG_ERROR classifications
    expect(classifyUpstreamFailure(401, "Invalid API key")).toBe("AUTH_OR_CONFIG_ERROR");
    expect(classifyUpstreamFailure(403, "Forbidden")).toBe("AUTH_OR_CONFIG_ERROR");
    expect(classifyUpstreamFailure(null, "535 5.7.8 Username and Password not accepted")).toBe("AUTH_OR_CONFIG_ERROR");

    // SERVICE_DOWN classifications
    expect(classifyUpstreamFailure(503, "Service Unavailable")).toBe("SERVICE_DOWN");
    expect(classifyUpstreamFailure(null, "connect ETIMEDOUT 1.2.3.4:443")).toBe("SERVICE_DOWN");

    // Supabase Auth inspection: normal wrong password vs upstream outage
    const wrongCreds = inspectSupabaseAuthFailure({
      name: "AuthApiError",
      message: "Invalid login credentials",
      status: 400,
    });
    expect(wrongCreds.isUpstreamIssue).toBe(false);

    const authOutage = inspectSupabaseAuthFailure({
      name: "AuthRetryableFetchError",
      message: "fetch failed",
      status: 503,
    });
    expect(authOutage.isUpstreamIssue).toBe(true);
    expect(authOutage.reason).toBe("SERVICE_DOWN");
  });

  it("dispatches Slack webhook and admin email once per cooldown, and skips email recursion for email_all", async () => {
    // Arrange
    process.env.ENABLE_SERVICE_ALERTS_IN_TEST = "true";
    process.env.ALERT_WEBHOOK_URL = "https://hooks.slack.com/services/T00/B00/XXX";

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("ok", { status: 200 }),
    );
    const sendEmailSpy = vi
      .spyOn(mailer, "sendEmail")
      .mockResolvedValue({ messageId: "alert-1", provider: "mock" });

    // Act 1: First OpenAI credit exhaustion triggers both Slack webhook and admin email
    const first = await reportExternalServiceIssue({
      service: "openai",
      reason: "OUT_OF_CREDIT",
      upstreamStatus: 429,
      diagnosticMessage: "You exceeded your current quota.",
      fallbackUsed: true,
    });

    // Act 2: Immediate duplicate is deduplicated inside the 10-minute cooldown
    const second = await reportExternalServiceIssue({
      service: "openai",
      reason: "OUT_OF_CREDIT",
      upstreamStatus: 429,
      diagnosticMessage: "You exceeded your current quota.",
      fallbackUsed: true,
    });

    // Act 3: Total email failure (email_all) dispatches Slack webhook ONLY (no email recursion)
    const emailAllResult = await reportExternalServiceIssue({
      service: "email_all",
      reason: "SERVICE_DOWN",
      diagnosticMessage: "All email transports failed.",
      fallbackUsed: false,
    });

    // Assert
    expect(first.alerted).toBe(true);
    expect(second.alerted).toBe(false);
    expect(second.incident.occurrences).toBe(2);
    expect(emailAllResult.alerted).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(sendEmailSpy).toHaveBeenCalledTimes(1);
    expect(sendEmailSpy.mock.calls[0]?.[0]).toBe("propertystackapp@gmail.com");
  });

  it("still dispatches admin email and records supabase_postgres alert when prisma.errorLog.create fails", async () => {
    // Arrange
    vi.spyOn(prisma.errorLog, "create").mockRejectedValueOnce(
      new Error("Can't reach database server"),
    );
    const sendEmailSpy = vi
      .spyOn(mailer, "sendEmail")
      .mockResolvedValue({ messageId: "db-down-alert", provider: "mock" });

    // Act
    await expect(
      recordServerError({
        source: "api",
        level: "error",
        message: "Can't reach database server",
        url: "/api/workspaces",
        method: "GET",
        statusCode: 500,
      }),
    ).rejects.toThrow("Can't reach database server");

    // Assert
    await vi.waitFor(() => {
      expect(sendEmailSpy).toHaveBeenCalledTimes(1);
      const snapshot = getExternalServiceAlertsSnapshot();
      expect(
        snapshot.incidents.some((inc) => inc.service === "supabase_postgres"),
      ).toBe(true);
    });
    expect(sendEmailSpy.mock.calls[0]?.[0]).toBe("propertystackapp@gmail.com");
  });

  it("returns 503 AUTH_SERVICE_UNAVAILABLE without recording a failed login lockout strike during a Supabase Auth outage", async () => {
    // Arrange
    process.env.NODE_ENV = "production";
    vi.spyOn(supabaseModule, "createSupabaseAuthClient").mockReturnValue({
      auth: {
        signInWithPassword: vi.fn().mockResolvedValue({
          data: { user: null, session: null },
          error: {
            name: "AuthRetryableFetchError",
            message: "fetch failed",
            status: 503,
          },
        }),
      },
    } as unknown as ReturnType<typeof supabaseModule.createSupabaseAuthClient>);
    const recordFailedLoginSpy = vi
      .spyOn(SecurityService, "recordFailedLogin")
      .mockResolvedValue({ isLocked: false, attemptsRemaining: 4 });
    vi.spyOn(prisma.errorLog, "create").mockResolvedValue({
      id: "err-auth-503",
    } as never);

    // Act
    const res = await testApp.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: {
        email: "manager@example.com",
        password: "ValidPassword123!",
        client: "web",
      },
    });

    // Assert
    expect(res.statusCode).toBe(503);
    const body = res.json() as { error: { code: string; message: string } };
    expect(body.error.code).toBe("AUTH_SERVICE_UNAVAILABLE");
    expect(body.error.message).toContain("Your account has not been locked");
    expect(recordFailedLoginSpy).not.toHaveBeenCalled();

    await vi.waitFor(() => {
      const snapshot = getExternalServiceAlertsSnapshot();
      expect(
        snapshot.incidents.some(
          (inc) =>
            inc.service === "supabase_auth" && inc.reason === "SERVICE_DOWN",
        ),
      ).toBe(true);
    });
  });

  it("falls back to deterministic triage with degradedNotice and logs an openai OUT_OF_CREDIT incident on HTTP 429 quota errors", async () => {
    // Arrange
    process.env.OPENAI_API_KEY = "sk-test-key";
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            code: "insufficient_quota",
            message:
              "You exceeded your current quota, please check your plan and billing details.",
          },
        }),
        { status: 429, headers: { "Content-Type": "application/json" } },
      ),
    );

    // Act
    const result = await AiMaintenanceTriageService.triageMaintenanceTicket(
      "Water pipe burst flooding kitchen",
      { propertyName: "Lekki Gardens" },
    );

    // Assert
    expect(result.category).toBe("PLUMBING");
    expect(result.suggestedPriority).toBe("HIGH");
    expect(result.isFallback).toBe(true);
    expect(result.degradedNotice).toBeTruthy();

    await vi.waitFor(() => {
      const snapshot = getExternalServiceAlertsSnapshot();
      expect(
        snapshot.incidents.some(
          (inc) =>
            inc.service === "openai" && inc.reason === "OUT_OF_CREDIT",
        ),
      ).toBe(true);
    });
  });

  it("distinguishes invalid bank digits (422) from Paystack outage/quota failures (429/503) on /bank/resolve", async () => {
    // Arrange
    process.env.PAYSTACK_SECRET_KEY = "sk_live_test_key";
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    // Act 1: Paystack 422 (normal user typo)
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ status: false, message: "Could not resolve account name" }), {
        status: 422,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const invalidRes = await testApp.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/bank/resolve`,
      headers: {
        authorization: `Bearer ${managerToken}`,
        "x-client-type": "mobile",
      },
      payload: { accountNumber: "0123456789", bankCode: "058" },
    });

    // Assert 1
    expect(invalidRes.statusCode).toBe(200);
    const invalidJson = invalidRes.json() as {
      verified: boolean;
      serviceUnavailable?: boolean;
      message: string;
    };
    expect(invalidJson.verified).toBe(false);
    expect(invalidJson.serviceUnavailable).toBeUndefined();
    expect(invalidJson.message).toContain("Could not verify that account number");
    expect(
      getExternalServiceAlertsSnapshot().incidents.filter(
        (i) => i.service === "paystack",
      ),
    ).toHaveLength(0);

    // Act 2: Paystack 503 outage
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ message: "Service unavailable" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const outageRes = await testApp.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/bank/resolve`,
      headers: {
        authorization: `Bearer ${managerToken}`,
        "x-client-type": "mobile",
      },
      payload: { accountNumber: "0123456789", bankCode: "058" },
    });

    // Assert 2
    expect(outageRes.statusCode).toBe(200);
    const outageJson = outageRes.json() as {
      verified: boolean;
      serviceUnavailable?: boolean;
      message: string;
    };
    expect(outageJson.verified).toBe(false);
    expect(outageJson.serviceUnavailable).toBe(true);
    expect(outageJson.message).toContain(
      "Automatic bank account verification is temporarily unavailable",
    );

    await vi.waitFor(() => {
      expect(
        getExternalServiceAlertsSnapshot().incidents.some(
          (i) => i.service === "paystack" && i.reason === "SERVICE_DOWN",
        ),
      ).toBe(true);
    });
  });

  it("distinguishes missing storage objects (404) from storage outages (503) and records client direct PUT 507 quota errors", async () => {
    // Arrange
    const validAssetUrl =
      "https://example-project.supabase.co/storage/v1/object/public/uploads/public/other/sample.pdf";
    const createSignedUrlMock = vi.fn();
    vi.spyOn(supabaseModule.supabaseAdmin.storage, "from").mockReturnValue({
      createSignedUrl: createSignedUrlMock,
    } as unknown as ReturnType<typeof supabaseModule.supabaseAdmin.storage.from>);

    // Act 1: 404 Object not found — no service alert
    createSignedUrlMock.mockResolvedValueOnce({
      data: null,
      error: { message: "Object not found", status: 404 },
    });
    const notFoundRes = await testApp.inject({
      method: "GET",
      url: `/api/uploads/signed-url?url=${encodeURIComponent(validAssetUrl)}`,
      headers: { authorization: `Bearer ${managerToken}` },
    });

    // Assert 1
    expect(notFoundRes.statusCode).toBe(404);
    expect(
      getExternalServiceAlertsSnapshot().incidents.filter(
        (i) => i.service === "supabase_storage",
      ),
    ).toHaveLength(0);

    // Act 2: Storage 500 -> returns 503 STORAGE_UNAVAILABLE & records alert
    createSignedUrlMock.mockResolvedValueOnce({
      data: null,
      error: { message: "Internal storage error", status: 500 },
    });
    const outageRes = await testApp.inject({
      method: "GET",
      url: `/api/uploads/signed-url?url=${encodeURIComponent(validAssetUrl)}`,
      headers: { authorization: `Bearer ${managerToken}` },
    });

    // Assert 2
    expect(outageRes.statusCode).toBe(503);
    expect(outageRes.json().error.code).toBe("STORAGE_UNAVAILABLE");

    await vi.waitFor(() => {
      expect(
        getExternalServiceAlertsSnapshot().incidents.some(
          (i) =>
            i.service === "supabase_storage" && i.reason === "SERVICE_DOWN",
        ),
      ).toBe(true);
    });

    // Act 3: Client reports direct PUT 507 Insufficient Storage
    const reportRes = await testApp.inject({
      method: "POST",
      url: "/api/uploads/report-failure",
      headers: {
        authorization: `Bearer ${managerToken}`,
        "x-client-type": "mobile",
      },
      payload: {
        statusCode: 507,
        operation: "upload",
        reason: "Insufficient Storage",
      },
    });

    // Assert 3
    expect(reportRes.statusCode).toBe(200);
    expect(
      getExternalServiceAlertsSnapshot().incidents.some(
        (i) =>
          i.service === "supabase_storage" && i.reason === "OUT_OF_CREDIT",
      ),
    ).toBe(true);
  });

  it("exposes masked Telegram channel status on GET /api/super-admin/service-alerts without leaking bot tokens or chat IDs", async () => {
    // Arrange
    process.env.ALERT_WEBHOOK_URL =
      "https://api.telegram.org/bot998877:SecretBotTokenXYZ?chat_id=-100123456";

    // Act
    const res = await testApp.inject({
      method: "GET",
      url: "/api/super-admin/service-alerts",
      headers: {
        authorization: `Bearer ${superAdminToken}`,
      },
    });

    // Assert
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      channels: {
        webhook: {
          configured: boolean;
          platform: string;
          telegramChatIdConfigured: boolean;
          maskedTarget: string | null;
        };
      };
    };
    expect(body.channels.webhook.configured).toBe(true);
    expect(body.channels.webhook.platform).toBe("telegram");
    expect(body.channels.webhook.telegramChatIdConfigured).toBe(true);
    expect(body.channels.webhook.maskedTarget).toBe(
      "api.telegram.org (Telegram Bot)",
    );
    expect(res.body).not.toContain("SecretBotTokenXYZ");
    expect(res.body).not.toContain("-100123456");
  });

  it("verifies Telegram (auto-appending /sendMessage) and email on POST /api/super-admin/service-alerts/test without polluting live outage counters", async () => {
    // Arrange
    process.env.ENABLE_SERVICE_ALERTS_IN_TEST = "true";
    process.env.ALERT_WEBHOOK_URL =
      "https://api.telegram.org/bot998877:SecretBotTokenXYZ";
    process.env.ALERT_TELEGRAM_CHAT_ID = "77665544";

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    const sendEmailSpy = vi
      .spyOn(mailer, "sendEmail")
      .mockResolvedValueOnce({ messageId: "test-alert-msg-1", provider: "mock" });

    // Act
    const res = await testApp.inject({
      method: "POST",
      url: "/api/super-admin/service-alerts/test",
      headers: {
        authorization: `Bearer ${superAdminToken}`,
        "x-client-type": "mobile",
      },
    });

    // Assert
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      node: string;
      webhook: { delivered: boolean; platform: string; detail: string };
      email: { delivered: boolean; target: string; detail: string };
    };
    expect(body.node).toBe("render-api");
    expect(body.webhook.delivered).toBe(true);
    expect(body.webhook.platform).toBe("telegram");
    expect(body.email.delivered).toBe(true);
    expect(res.body).not.toContain("SecretBotTokenXYZ");

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchSpy.mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(calledUrl).toBe(
      "https://api.telegram.org/bot998877:SecretBotTokenXYZ/sendMessage",
    );
    const sentPayload = JSON.parse(String(calledInit.body)) as {
      chat_id?: string;
      text?: string;
    };
    expect(sentPayload.chat_id).toBe("77665544");
    expect(sentPayload.text).toContain("[TEST ALERT]");

    expect(sendEmailSpy).toHaveBeenCalledTimes(1);
    expect(sendEmailSpy.mock.calls[0]?.[0]).toBe("propertystackapp@gmail.com");

    // Must NOT pollute live outage counters
    const snapshot = getExternalServiceAlertsSnapshot();
    expect(snapshot.incidents).toHaveLength(0);
    expect(snapshot.hasActiveIssues).toBe(false);
  });

  it("buzzes Telegram AND Admin Email on 500 server crashes and survives email failure via Telegram", async () => {
    // Arrange
    process.env.ENABLE_SERVICE_ALERTS_IN_TEST = "true";
    process.env.ALERT_WEBHOOK_URL =
      "https://api.telegram.org/bot554433:CrashTestToken";
    process.env.ALERT_TELEGRAM_CHAT_ID = "11223344";

    const createSpy = vi.spyOn(prisma.errorLog, "create").mockResolvedValue({
      id: "crash-log-1",
    } as never);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const sendEmailSpy = vi
      .spyOn(mailer, "sendEmail")
      .mockRejectedValueOnce(new Error("SMTP down"));

    // Act
    await recordServerError({
      source: "api",
      level: "error",
      method: "POST",
      url: "/api/workspaces/ws-1/leases",
      statusCode: 500,
      message: "Unexpected PDF stream failure",
      stack: "Error: Unexpected PDF stream failure\n    at leases.ts:88:4",
    });

    // Assert
    await vi.waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(sendEmailSpy).toHaveBeenCalledTimes(1);
    });
    expect(createSpy).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchSpy.mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(calledUrl).toBe(
      "https://api.telegram.org/bot554433:CrashTestToken/sendMessage",
    );
    const body = JSON.parse(String(calledInit.body)) as {
      chat_id?: string;
      text?: string;
    };
    expect(body.chat_id).toBe("11223344");
    expect(body.text).toContain("[SERVER CRASH]");
    expect(body.text).toContain("POST /api/workspaces/ws-1/leases");
  });

  it("records background cron failures via reportCronFailure with CRON method and cron:// URL", async () => {
    // Arrange
    process.env.ENABLE_SERVICE_ALERTS_IN_TEST = "true";
    process.env.ALERT_WEBHOOK_URL =
      "https://api.telegram.org/bot554433:CronTestToken?chat_id=99887766";

    const createSpy = vi.spyOn(prisma.errorLog, "create").mockResolvedValue({
      id: "cron-err-1",
    } as never);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    const sendEmailSpy = vi
      .spyOn(mailer, "sendEmail")
      .mockResolvedValueOnce({ messageId: "cron-alert-1", provider: "mock" });

    // Act
    await reportCronFailure("overdue-checker", new Error("Query timeout"));

    // Assert
    expect(createSpy).toHaveBeenCalledTimes(1);
    const createArg = createSpy.mock.calls[0]?.[0] as {
      data: {
        level: string;
        source: string;
        message: string;
        context: Record<string, unknown>;
      };
    };
    expect(createArg.data.level).toBe("error");
    expect(createArg.data.source).toBe("api");
    expect(createArg.data.message).toBe("[CRON:overdue-checker] Query timeout");
    expect(createArg.data.context.method).toBe("CRON");
    expect(createArg.data.context.url).toBe("cron://overdue-checker");

    await vi.waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(sendEmailSpy).toHaveBeenCalledTimes(1);
    });
  });

  it("persists external service incidents to ErrorLog and hydrates them after cold restart", async () => {
    // Arrange
    process.env.ENABLE_SERVICE_ALERT_DB_IN_TEST = "true";
    const createSpy = vi.spyOn(prisma.errorLog, "create").mockResolvedValue({
      id: "ext-db-row-1",
    } as never);

    // Act 1: Report OpenAI quota exhaustion
    await reportExternalServiceIssue({
      service: "openai",
      reason: "OUT_OF_CREDIT",
      upstreamStatus: 429,
      diagnosticMessage: "Credit balance is zero.",
      fallbackUsed: true,
    });

    // Assert 1: Persisted to ErrorLog with [External Service: ...] prefix
    await vi.waitFor(() => {
      expect(createSpy).toHaveBeenCalledTimes(1);
    });
    const saved = createSpy.mock.calls[0]?.[0] as {
      data: {
        level: string;
        message: string;
        context: Record<string, unknown>;
      };
    };
    expect(saved.data.level).toBe("warn");
    expect(saved.data.message).toContain("[External Service: OpenAI API");
    expect(saved.data.context.method).toBe("UPSTREAM");
    expect(saved.data.context.service).toBe("openai");

    // Act 2: Simulate container restart and hydrate from DB
    clearExternalServiceAlerts();
    vi.spyOn(prisma.errorLog, "findMany").mockResolvedValueOnce([
      {
        id: "ext-db-row-1",
        message:
          "[External Service: OpenAI API (AI Maintenance Triage)] OUT_OF_CREDIT — Credit balance is zero.",
        createdAt: new Date("2026-12-26T12:00:00.000Z"),
        context: saved.data.context,
      },
    ] as never);

    const hydrated = await getExternalServiceAlertsSnapshotWithHistory();

    // Assert 2
    expect(hydrated.hasActiveIssues).toBe(true);
    expect(hydrated.incidents).toHaveLength(1);
    expect(hydrated.incidents[0]?.service).toBe("openai");
    expect(hydrated.incidents[0]?.reason).toBe("OUT_OF_CREDIT");
    expect(hydrated.incidents[0]?.diagnosticMessage).toBe(
      "Credit balance is zero.",
    );
  });
});
