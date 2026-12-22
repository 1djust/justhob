import fs from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app";
import { prisma } from "../src/lib/database";
import { authCache, tokenHash } from "../src/lib/middleware";
import { SecurityService } from "../src/services/security";

describe("Security Survey Remediation Suite", () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const testToken = `sec-survey-tok-${Date.now()}`;
  let testApp: ReturnType<typeof buildApp>;

  beforeAll(async () => {
    vi.spyOn(prisma.errorLog, "create").mockResolvedValue({
      id: "survey-log-id",
      level: "error",
      message: "mock",
      stack: null,
      context: null,
      source: "web",
      resolved: false,
      createdAt: new Date(),
    });
    vi.spyOn(SecurityService, "logEvent").mockResolvedValue(undefined);
    vi.spyOn(SecurityService, "notifySuperAdmins").mockResolvedValue(undefined);

    authCache.set(tokenHash(testToken), {
      userId: "survey-user-1",
      globalUserRole: "PROPERTY_MANAGER",
      isAAL2: false,
      expiresAt: Date.now() + 60 * 60 * 1000,
    });

    testApp = buildApp();
    await testApp.ready();
  });

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
  });

  afterAll(async () => {
    process.env.NODE_ENV = originalNodeEnv;
    authCache.delete(tokenHash(testToken));
    vi.restoreAllMocks();
    await testApp.close();
  });

  it("#3: blocks untrusted Origin on POST /api/public/logs in production and sanitizes control chars", async () => {
    process.env.NODE_ENV = "production";

    const blockedRes = await testApp.inject({
      method: "POST",
      url: "/api/public/logs",
      headers: { origin: "https://evil.example.com" },
      payload: { source: "web", message: "forged log" },
    });
    expect(blockedRes.statusCode).toBe(403);

    const allowedRes = await testApp.inject({
      method: "POST",
      url: "/api/public/logs",
      headers: { origin: "https://propertystack.vercel.app" },
      payload: { source: "web", message: "clean\x00log\x07entry" },
    });
    expect(allowedRes.statusCode).toBe(201);
  });

  it("#6: rejects mismatched file extension and MIME type on /api/uploads/presigned-url", async () => {
    const res = await testApp.inject({
      method: "POST",
      url: "/api/uploads/presigned-url",
      headers: { authorization: `Bearer ${testToken}` },
      payload: {
        fileName: "lease.jpg",
        contentType: "application/pdf",
      },
    });
    expect(res.statusCode).toBe(400);
  });

  it("#10: prevents targeted global email lockout DoS across different IPs", async () => {
    const victimEmail = `victim-dos-${Date.now()}@example.com`;
    const attackerIp = "203.0.113.44";
    const legitIp = "198.51.100.77";

    for (let i = 0; i < 5; i++) {
      await SecurityService.recordFailedLogin(victimEmail, attackerIp, "bad pass");
    }

    expect(SecurityService.isAccountOrIpLockedOut(victimEmail, attackerIp).isLocked).toBe(true);
    expect(SecurityService.isAccountOrIpLockedOut(victimEmail, legitIp).isLocked).toBe(false);

    SecurityService.recordSuccessfulLogin(victimEmail, attackerIp);
  });

  it("#1, #4, #12, #13, #15: verifies source-level hardening locks", () => {
    const apiRoot = path.resolve(__dirname, "..");
    const webRoot = path.resolve(__dirname, "../../web");
    const repoRoot = path.resolve(__dirname, "../../../..");

    const mailRelay = fs.readFileSync(
      path.join(webRoot, "src/app/api/mail/relay/route.ts"),
      "utf8",
    );
    expect(mailRelay).not.toContain("process.env.ADMIN_SECURITY_KEY");
    expect(mailRelay).not.toContain("process.env.CRON_SECRET");
    expect(mailRelay).toContain("process.env.MAIL_RELAY_SECRET");

    const mailer = fs.readFileSync(path.join(apiRoot, "src/lib/mailer.ts"), "utf8");
    expect(mailer).not.toContain("process.env.ADMIN_SECURITY_KEY");
    expect(mailer).not.toContain("justhob.vercel.app");

    const remita = fs.readFileSync(
      path.join(apiRoot, "src/services/remita.ts"),
      "utf8",
    );
    expect(remita).not.toContain("2547916");
    expect(remita).not.toContain("4430731");
    expect(remita).not.toContain("remitademo.net");

    const auth = fs.readFileSync(path.join(apiRoot, "src/routes/auth.ts"), "utf8");
    expect(auth).not.toContain("if (!isEmailConfirmed && isMobileClient)");
    expect(auth).not.toContain("REGISTRATION_NOT_FOUND");
    expect(auth).not.toContain("EMAIL_ALREADY_VERIFIED");

    const webhooks = fs.readFileSync(
      path.join(apiRoot, "src/routes/webhooks.ts"),
      "utf8",
    );
    expect(webhooks).not.toContain("{ id: reference }");
    expect(webhooks).not.toContain("payload: body,");

    const nextConfig = fs.readFileSync(path.join(webRoot, "next.config.ts"), "utf8");
    expect(nextConfig).toContain('source: "/admin/:path*"');
    expect(nextConfig).toContain('source: "/super-admin/:path*"');
    expect(nextConfig).toContain("noindex, nofollow, noarchive");

    const fixTenants = fs.readFileSync(
      path.join(repoRoot, "property-management-saas/scripts/test-seeds/fix-tenants.js"),
      "utf8",
    );
    expect(fixTenants).not.toMatch(/eyJhbGciOi/);

    const testNotifFix = fs.readFileSync(
      path.join(repoRoot, "property-management-saas/scripts/test-seeds/test-notif-fix.ts"),
      "utf8",
    );
    expect(testNotifFix).not.toMatch(/eyJhbGciOi/);
    expect(testNotifFix).not.toMatch(/postgresql:\/\//);

    expect(
      fs.existsSync(path.join(repoRoot, "property-management-saas/get_token.ts")),
    ).toBe(false);
    expect(
      fs.existsSync(path.join(repoRoot, "property-management-saas/verify_creds.ts")),
    ).toBe(false);
    expect(
      fs.existsSync(path.join(repoRoot, "property-management-saas/.gitignore")),
    ).toBe(true);
  });
});
