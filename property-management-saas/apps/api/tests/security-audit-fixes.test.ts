import { describe, it, expect, beforeAll, afterAll } from "vitest";
import dns from "dns/promises";
import crypto from "crypto";

// Resolve DB hostname to IPv4 BEFORE importing app/prisma
const DB_HOST = "aws-1-eu-north-1.pooler.supabase.com";
try {
  const ips = await dns.resolve4(DB_HOST);
  const isPoolerPort = process.env.DATABASE_URL?.includes(":6543");
  const dbIp = isPoolerPort
    ? ips?.includes("51.21.18.29")
      ? "51.21.18.29"
      : ips?.[0] || "51.21.18.29"
    : ips?.includes("51.21.189.77")
      ? "51.21.189.77"
      : ips && ips.length > 1
        ? ips[1]
        : "51.21.189.77";
  const directIp = ips?.includes("51.21.189.77")
    ? "51.21.189.77"
    : ips?.[0] || "51.21.189.77";

  if (process.env.DATABASE_URL) {
    process.env.DATABASE_URL = process.env.DATABASE_URL.replace(DB_HOST, dbIp);
  }
  if (process.env.DIRECT_URL) {
    process.env.DIRECT_URL = process.env.DIRECT_URL.replace(DB_HOST, directIp);
  }
} catch {
  // Fall through to default env URL
}

const { app } = await import("../src/app");
const { prisma } = await import("../src/lib/database");
const { authCache, verifiedAdminTokens, tokenHash } = await import(
  "../src/lib/middleware"
);
const { isAllowedSupabaseAssetUrl } = await import("../src/lib/url-security");

describe("OWASP Security Audit Regression Suite", () => {
  let workspaceId: string;
  let foreignWorkspaceId: string;
  let propertyId: string;
  let unitId: string;
  let managerId: string;
  let foreignLandlordId: string;
  let tenantAId: string;
  let tenantBId: string;
  let superAdminId: string;
  let tenantALeaseId: string;
  let pendingPaymentId: string;
  let paystackTestRef: string;

  const managerToken = `sec-audit-mgr-${Date.now()}`;
  const tenantAToken = `sec-audit-tA-${Date.now()}`;
  const tenantBToken = `sec-audit-tB-${Date.now()}`;
  const unverifiedAdminToken = `sec-audit-admin-${Date.now()}`;

  const originalAdminKey = process.env.ADMIN_SECURITY_KEY;
  const originalCronSecret = process.env.CRON_SECRET;
  const originalPaystackSecret = process.env.PAYSTACK_SECRET_KEY;
  const originalSupabaseUrl = process.env.SUPABASE_URL;

  beforeAll(async () => {
    const suffix = Date.now();

    const [ws, foreignWs] = await Promise.all([
      prisma.workspace.create({
        data: { name: `SecAudit WS ${suffix}`, plan: "PRO" },
      }),
      prisma.workspace.create({
        data: { name: `SecAudit Foreign WS ${suffix}`, plan: "PRO" },
      }),
    ]);
    workspaceId = ws.id;
    foreignWorkspaceId = foreignWs.id;

    managerId = crypto.randomUUID();
    foreignLandlordId = crypto.randomUUID();
    tenantAId = crypto.randomUUID();
    tenantBId = crypto.randomUUID();
    superAdminId = crypto.randomUUID();

    const tenantAEmail = `sec_tA_${suffix}@security.com`;
    const tenantBEmail = `sec_tB_${suffix}@security.com`;

    await prisma.user.createMany({
      data: [
        {
          id: managerId,
          email: `sec_mgr_${suffix}@security.com`,
          name: "Audit Manager",
          role: "PROPERTY_MANAGER",
        },
        {
          id: foreignLandlordId,
          email: `sec_foreign_ll_${suffix}@security.com`,
          name: "Foreign Landlord",
          role: "LANDLORD",
        },
        {
          id: tenantAId,
          email: tenantAEmail,
          name: "Audit Tenant A",
          role: "TENANT",
        },
        {
          id: tenantBId,
          email: tenantBEmail,
          name: "Audit Tenant B",
          role: "TENANT",
        },
        {
          id: superAdminId,
          email: `sec_admin_${suffix}@security.com`,
          name: "Audit SuperAdmin",
          role: "SUPER_ADMIN",
        },
      ],
    });

    await prisma.workspaceMember.createMany({
      data: [
        { workspaceId, userId: managerId, role: "PROPERTY_MANAGER" },
        { workspaceId: foreignWorkspaceId, userId: foreignLandlordId, role: "LANDLORD" },
        { workspaceId, userId: tenantAId, role: "TENANT" },
        { workspaceId, userId: tenantBId, role: "TENANT" },
      ],
    });

    const prop = await prisma.property.create({
      data: {
        name: "Audit Residence",
        address: "10 Security Street",
        workspaceId,
      },
    });
    propertyId = prop.id;

    const unit = await prisma.unit.create({
      data: {
        unitNumber: "S-1",
        type: "MINI_FLAT",
        propertyId,
        workspaceId,
      },
    });
    unitId = unit.id;

    await prisma.tenant.createMany({
      data: [
        {
          id: tenantAId,
          name: "Audit Tenant A",
          email: tenantAEmail,
          workspaceId,
        },
        {
          id: tenantBId,
          name: "Audit Tenant B",
          email: tenantBEmail,
          workspaceId,
        },
      ],
    });

    const lease = await prisma.lease.create({
      data: {
        tenantId: tenantAId,
        propertyId,
        unitId,
        yearlyRent: 500000,
        startDate: new Date(),
        endDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
        status: "PENDING_SIGNATURE",
      },
    });
    tenantALeaseId = lease.id;

    paystackTestRef = `sec_ps_ref_${suffix}`;
    const payment = await prisma.payment.create({
      data: {
        workspaceId,
        leaseId: tenantALeaseId,
        amount: 500000,
        dueDate: new Date(),
        status: "PENDING",
        transactionId: paystackTestRef,
      },
    });
    pendingPaymentId = payment.id;

    const expiry = Date.now() + 60 * 60 * 1000;
    authCache.set(tokenHash(managerToken), {
      userId: managerId,
      globalUserRole: "PROPERTY_MANAGER",
      isAAL2: false,
      expiresAt: expiry,
    });
    authCache.set(tokenHash(tenantAToken), {
      userId: tenantAId,
      globalUserRole: "TENANT",
      isAAL2: false,
      expiresAt: expiry,
    });
    authCache.set(tokenHash(tenantBToken), {
      userId: tenantBId,
      globalUserRole: "TENANT",
      isAAL2: false,
      expiresAt: expiry,
    });
    authCache.set(tokenHash(unverifiedAdminToken), {
      userId: superAdminId,
      globalUserRole: "SUPER_ADMIN",
      isAAL2: true,
      isAdminVerified: false,
      expiresAt: expiry,
    });
  });

  afterAll(async () => {
    process.env.ADMIN_SECURITY_KEY = originalAdminKey;
    process.env.CRON_SECRET = originalCronSecret;
    process.env.PAYSTACK_SECRET_KEY = originalPaystackSecret;
    process.env.SUPABASE_URL = originalSupabaseUrl;

    for (const tok of [
      managerToken,
      tenantAToken,
      tenantBToken,
      unverifiedAdminToken,
    ]) {
      authCache.delete(tokenHash(tok));
      verifiedAdminTokens.delete(tokenHash(tok));
    }

    if (pendingPaymentId) {
      await prisma.paymentTransaction.deleteMany({
        where: { paymentId: pendingPaymentId },
      });
      await prisma.payment.deleteMany({ where: { id: pendingPaymentId } });
    }
    if (tenantALeaseId) {
      await prisma.lease.deleteMany({ where: { id: tenantALeaseId } });
    }
    if (unitId) {
      await prisma.unit.deleteMany({ where: { id: unitId } });
    }
    if (propertyId) {
      await prisma.property.deleteMany({ where: { id: propertyId } });
    }
    const tIds = [tenantAId, tenantBId].filter((id): id is string => Boolean(id));
    if (tIds.length > 0) {
      await prisma.tenant.deleteMany({
        where: { id: { in: tIds } },
      });
    }
    const wsIds = [workspaceId, foreignWorkspaceId].filter(
      (id): id is string => Boolean(id),
    );
    if (wsIds.length > 0) {
      await prisma.workspaceMember.deleteMany({
        where: { workspaceId: { in: wsIds } },
      });
      await prisma.workspace.deleteMany({
        where: { id: { in: wsIds } },
      });
    }
    const uIds = [
      managerId,
      foreignLandlordId,
      tenantAId,
      tenantBId,
      superAdminId,
    ].filter((id): id is string => Boolean(id));
    if (uIds.length > 0) {
      await prisma.user.deleteMany({
        where: { id: { in: uIds } },
      });
    }
  });

  describe("1. Admin Security Key & Query-String Bypass Hardening", () => {
    it("blocks query-string bypass (?x=/verify) on admin endpoints with 401 ADMIN_KEY_REQUIRED", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/api/admin/stats?bypass=/verify",
        headers: { authorization: `Bearer ${unverifiedAdminToken}` },
      });

      expect(res.statusCode).toBe(401);
      expect(res.json().code).toBe("ADMIN_KEY_REQUIRED");
    });

    it("fails closed (503) on /api/admin/verify when ADMIN_SECURITY_KEY is unset", async () => {
      delete process.env.ADMIN_SECURITY_KEY;
      const res = await app.inject({
        method: "POST",
        url: "/api/admin/verify",
        headers: { authorization: `Bearer ${unverifiedAdminToken}` },
        payload: { securityKey: "JH-SAFE-2026-X" },
      });

      expect(res.statusCode).toBe(503);
      expect(res.json().code).toBe("ADMIN_KEY_NOT_CONFIGURED");
    });

    it("rejects legacy hardcoded admin keys when ADMIN_SECURITY_KEY is set", async () => {
      process.env.ADMIN_SECURITY_KEY = "strict-runtime-secret-key-for-tests";

      for (const legacyKey of [
        "JH-SAFE-2026-X",
        "JH-SAFE-2025-X",
        "8d5e1b2f7a9c3d4e0f8b7a6c5d4e2f1a",
      ]) {
        const res = await app.inject({
          method: "POST",
          url: "/api/admin/verify",
          headers: { authorization: `Bearer ${unverifiedAdminToken}` },
          payload: { securityKey: legacyKey },
        });
        expect(res.statusCode).toBe(401);
      }
    });
  });

  describe("2. Broken Access Control & Cross-Tenant IDOR Prevention", () => {
    it("blocks TENANT role from listing workspace tenants, leases, payments, properties, timeline, and stats", async () => {
      const endpoints = [
        `/api/workspaces/${workspaceId}/tenants`,
        `/api/workspaces/${workspaceId}/tenants/${tenantAId}`,
        `/api/workspaces/${workspaceId}/leases`,
        `/api/workspaces/${workspaceId}/payments`,
        `/api/workspaces/${workspaceId}/properties`,
        `/api/workspaces/${workspaceId}/timeline`,
        `/api/workspaces/${workspaceId}/stats`,
        `/api/workspaces/${workspaceId}/upgrade-requests`,
      ];

      for (const url of endpoints) {
        const res = await app.inject({
          method: "GET",
          url,
          headers: { authorization: `Bearer ${tenantBToken}` },
        });
        expect(res.statusCode, `Expected 403 for TENANT on GET ${url}`).toBe(403);
      }
    });

    it("blocks TENANT from modifying or landlord-signing a lease", async () => {
      const updateRes = await app.inject({
        method: "PATCH",
        url: `/api/workspaces/${workspaceId}/leases/${tenantALeaseId}`,
        headers: { authorization: `Bearer ${tenantBToken}` },
        payload: { yearlyRent: 1 },
      });
      expect(updateRes.statusCode).toBe(403);

      const signRes = await app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/leases/${tenantALeaseId}/landlord-sign`,
        headers: { authorization: `Bearer ${tenantBToken}` },
        payload: { signatureUrl: "Forged Landlord" },
      });
      expect([403, 404]).toContain(signRes.statusCode);
    });

    it("blocks Tenant B from approving or rejecting Tenant A's lease", async () => {
      const approveRes = await app.inject({
        method: "POST",
        url: `/api/tenant/leases/${tenantALeaseId}/approve`,
        headers: { authorization: `Bearer ${tenantBToken}` },
        payload: { signatureUrl: "Attacker B" },
      });
      expect(approveRes.statusCode).toBe(404);

      const rejectRes = await app.inject({
        method: "POST",
        url: `/api/tenant/leases/${tenantALeaseId}/reject`,
        headers: { authorization: `Bearer ${tenantBToken}` },
        payload: { reason: "Cross-tenant sabotage" },
      });
      expect(rejectRes.statusCode).toBe(404);
    });

    it("blocks Tenant B from reading or submitting maintenance on Tenant A via /api/public/tenants/:id", async () => {
      const getRes = await app.inject({
        method: "GET",
        url: `/api/public/tenants/${tenantAId}`,
        headers: { authorization: `Bearer ${tenantBToken}` },
      });
      expect(getRes.statusCode).toBe(403);

      const postRes = await app.inject({
        method: "POST",
        url: `/api/public/tenants/${tenantAId}/maintenance`,
        headers: { authorization: `Bearer ${tenantBToken}` },
        payload: { propertyId, description: "Impersonated ticket" },
      });
      expect(postRes.statusCode).toBe(403);
    });

    it("blocks TENANT from creating a new workspace to escalate into PROPERTY_MANAGER", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/api/workspaces",
        headers: { authorization: `Bearer ${tenantBToken}` },
        payload: { name: "Unauthorized Workspace" },
      });
      expect(res.statusCode).toBe(403);
    });

    it("blocks manager from assigning a foreign workspace user as property ownerId", async () => {
      const res = await app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/properties`,
        headers: { authorization: `Bearer ${managerToken}` },
        payload: {
          name: "Foreign Owner Attempt",
          address: "99 Cross-Tenant Ave",
          ownerId: foreignLandlordId,
        },
      });
      expect(res.statusCode).toBe(400);
    });
  });

  describe("3. Paystack Webhook Amount & Currency Integrity", () => {
    it("rejects Paystack underpayment even with a valid HMAC signature", async () => {
      const secret = "sk_test_audit_secret_999";
      process.env.PAYSTACK_SECRET_KEY = secret;

      const payload = {
        event: "charge.success",
        data: {
          reference: paystackTestRef,
          amount: 10000, // ₦100 instead of ₦500,000
          currency: "NGN",
          status: "success",
          channel: "card",
        },
      };
      const rawBody = JSON.stringify(payload);
      const sig = crypto
        .createHmac("sha512", secret)
        .update(rawBody)
        .digest("hex");

      const res = await app.inject({
        method: "POST",
        url: "/api/public/webhooks/paystack",
        headers: { "x-paystack-signature": sig },
        payload,
      });

      expect(res.statusCode).toBe(400);

      const paymentAfter = await prisma.payment.findUnique({
        where: { id: pendingPaymentId },
      });
      expect(paymentAfter?.status).toBe("PENDING");
    });

    it("rejects unsupported Paystack currency (e.g. USD)", async () => {
      const secret = "sk_test_audit_secret_999";
      process.env.PAYSTACK_SECRET_KEY = secret;

      const payload = {
        event: "charge.success",
        data: {
          reference: paystackTestRef,
          amount: 50000000,
          currency: "USD",
          status: "success",
        },
      };
      const sig = crypto
        .createHmac("sha512", secret)
        .update(JSON.stringify(payload))
        .digest("hex");

      const res = await app.inject({
        method: "POST",
        url: "/api/public/webhooks/paystack",
        headers: { "x-paystack-signature": sig },
        payload,
      });

      expect(res.statusCode).toBe(400);
    });
  });

  describe("4. Fail-Closed Cron, Enumeration Hardening & SSRF Allowlist", () => {
    it("fails closed on /api/cron/reminders when CRON_SECRET is missing or wrong", async () => {
      delete process.env.CRON_SECRET;
      const missingRes = await app.inject({
        method: "GET",
        url: "/api/cron/reminders",
      });
      expect(missingRes.statusCode).toBe(503);

      process.env.CRON_SECRET = "strict-cron-secret-123";
      const wrongRes = await app.inject({
        method: "GET",
        url: "/api/cron/reminders",
        headers: { authorization: "Bearer wrong-secret" },
      });
      expect(wrongRes.statusCode).toBe(401);
    });

    it("does not leak matchPercent or user existence on /api/auth/check-name and /check-email-similarity", async () => {
      const nameRes = await app.inject({
        method: "POST",
        url: "/api/auth/check-name",
        payload: { name: "Audit Manager" },
      });
      expect(nameRes.statusCode).toBe(200);
      expect(nameRes.json()).toEqual({ available: true, message: "Verified." });

      const emailRes = await app.inject({
        method: "POST",
        url: "/api/auth/check-email-similarity",
        payload: { email: `sec_mgr_fake@security.com` },
      });
      expect(emailRes.statusCode).toBe(200);
      expect(emailRes.json()).toEqual({ available: true, message: "Verified." });
    });

    it("enforces strict Supabase Storage origin allowlist for SSRF protection", () => {
      process.env.SUPABASE_URL = "https://myproj123.supabase.co";

      expect(
        isAllowedSupabaseAssetUrl(
          "https://myproj123.supabase.co/storage/v1/object/public/uploads/lease.pdf",
        ),
      ).toBe(true);

      // Block AWS/GCP metadata, loopback, HTTP, foreign Supabase projects, path traversal
      expect(
        isAllowedSupabaseAssetUrl("http://169.254.169.254/latest/meta-data/"),
      ).toBe(false);
      expect(
        isAllowedSupabaseAssetUrl(
          "https://attacker.supabase.co/storage/v1/object/public/uploads/evil.pdf",
        ),
      ).toBe(false);
      expect(
        isAllowedSupabaseAssetUrl(
          "https://myproj123.supabase.co/storage/v1/object/public/uploads/../../auth/v1/admin",
        ),
      ).toBe(false);
      expect(
        isAllowedSupabaseAssetUrl(
          "http://myproj123.supabase.co/storage/v1/object/public/uploads/lease.pdf",
        ),
      ).toBe(false);
    });
  });
});
