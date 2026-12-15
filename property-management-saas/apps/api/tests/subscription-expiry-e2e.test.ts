import { describe, it, expect, beforeAll, afterAll } from "vitest";
import dns from "dns/promises";

// Resolve DB hostname to IPv4 BEFORE importing app/prisma (with OS dns.lookup fallback)
const DB_HOST = "aws-1-eu-north-1.pooler.supabase.com";
try {
  let ips: string[] = [];
  try {
    ips = await dns.resolve4(DB_HOST);
  } catch {
    const lookedUp = await dns.lookup(DB_HOST, { family: 4, all: true });
    ips = lookedUp.map((r) => r.address);
  }
  if (ips.length > 0) {
    const preferredIp = ips.includes("51.21.189.77") ? "51.21.189.77" : ips[0];
    if (process.env.DATABASE_URL) {
      process.env.DATABASE_URL = process.env.DATABASE_URL.replace(
        DB_HOST,
        preferredIp,
      );
    }
    if (process.env.DIRECT_URL) {
      process.env.DIRECT_URL = process.env.DIRECT_URL.replace(
        DB_HOST,
        preferredIp,
      );
    }
  }
} catch {
  // Ignore DNS fallback error and preserve existing DATABASE_URL
}

const { app } = await import("../src/app");
const { prisma } = await import("../src/lib/database");
const { authCache } = await import("../src/lib/middleware");
const { addMonthsClamped } = await import(
  "../src/services/subscription-lifecycle"
);

describe("End-to-End Subscription Durations, Expiry, Grace, and Data Safety", () => {
  let workspaceId: string;
  let managerId: string;
  let superAdminId: string;

  const managerToken = `token-e2e-sub-mgr-${Date.now()}`;
  const adminToken = `token-e2e-sub-admin-${Date.now()}`;

  beforeAll(async () => {
    const ws = await prisma.workspace.create({
      data: {
        name: `[TEST] Sub Expiry E2E ${Date.now()}`,
        plan: "FREE",
      },
    });
    workspaceId = ws.id;

    managerId = crypto.randomUUID();
    await prisma.user.create({
      data: {
        id: managerId,
        email: `e2e_sub_mgr_${Date.now()}@test.propertystack.local`,
        name: "E2E Subscription Manager",
        role: "PROPERTY_MANAGER",
      },
    });
    await prisma.workspaceMember.create({
      data: {
        userId: managerId,
        workspaceId,
        role: "PROPERTY_MANAGER",
      },
    });

    superAdminId = crypto.randomUUID();
    await prisma.user.create({
      data: {
        id: superAdminId,
        email: `e2e_sub_admin_${Date.now()}@test.propertystack.local`,
        name: "E2E Super Admin",
        role: "SUPER_ADMIN",
      },
    });

    authCache.set(managerToken, {
      userId: managerId,
      globalUserRole: "PROPERTY_MANAGER",
      isAAL2: false,
      expiresAt: Date.now() + 60 * 60 * 1000,
    });

    authCache.set(adminToken, {
      userId: superAdminId,
      globalUserRole: "SUPER_ADMIN",
      isAAL2: true,
      isAdminVerified: true,
      expiresAt: Date.now() + 60 * 60 * 1000,
    });
  }, 60_000);

  afterAll(async () => {
    authCache.delete(managerToken);
    authCache.delete(adminToken);

    const userIds = [managerId, superAdminId].filter(
      (id): id is string => Boolean(id),
    );
    if (userIds.length > 0) {
      await prisma.notification.deleteMany({
        where: { userId: { in: userIds } },
      });
    }
    if (workspaceId) {
      await prisma.auditLog.deleteMany({ where: { workspaceId } });
      await prisma.upgradeRequest.deleteMany({ where: { workspaceId } });
      await prisma.unit.deleteMany({ where: { workspaceId } });
      await prisma.property.deleteMany({ where: { workspaceId } });
      await prisma.workspaceMember.deleteMany({ where: { workspaceId } });
      await prisma.workspace.deleteMany({ where: { id: workspaceId } });
    }
    if (userIds.length > 0) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds } },
      });
    }
  }, 60_000);

  it("Monthly (1m) and Yearly (12m) approvals set accurate expiries, stack early same-tier renewals, and reject non-standard durations", async () => {
    // 1. Manager submits a 1-Month (MONTHLY) PRO upgrade request
    const createMonthlyRes = await app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/upgrade-requests`,
      headers: { authorization: `Bearer ${managerToken}` },
      payload: {
        requestedPlan: "PRO",
        billingCycle: "MONTHLY",
        proofUrl: "https://example.com/receipts/pro-monthly.png",
      },
    });
    expect(createMonthlyRes.statusCode).toBe(201);
    const monthlyReq = createMonthlyRes.json().upgradeRequest as {
      id: string;
      billingCycle: string;
      amount: number;
    };
    expect(monthlyReq.billingCycle).toBe("MONTHLY");
    expect(monthlyReq.amount).toBe(5000);

    // 2. Super Admin approves with default duration -> 1 calendar month
    const beforeMonthlyApprove = new Date();
    const approveMonthlyRes = await app.inject({
      method: "POST",
      url: `/api/super-admin/upgrade-requests/${monthlyReq.id}/approve`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {},
    });
    expect(approveMonthlyRes.statusCode).toBe(200);
    const afterMonthlyExpiry = new Date(
      approveMonthlyRes.json().workspace.subscriptionExpiresAt as string,
    );
    const expected1MonthMin = addMonthsClamped(beforeMonthlyApprove, 1);
    expect(
      Math.abs(afterMonthlyExpiry.getTime() - expected1MonthMin.getTime()),
    ).toBeLessThan(30_000);

    // 3. Manager submits an early same-tier 1-Year (YEARLY · Save 10%) PRO renewal
    const createYearlyRes = await app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/upgrade-requests`,
      headers: { authorization: `Bearer ${managerToken}` },
      payload: {
        requestedPlan: "PRO",
        billingCycle: "YEARLY",
        proofUrl: "https://example.com/receipts/pro-yearly.png",
      },
    });
    expect(createYearlyRes.statusCode).toBe(201);
    const yearlyReq = createYearlyRes.json().upgradeRequest as {
      id: string;
      billingCycle: string;
      amount: number;
    };
    expect(yearlyReq.billingCycle).toBe("YEARLY");
    expect(yearlyReq.amount).toBe(54000);

    // 4. Super Admin approves -> stacks +12 months onto the existing 1-month expiry (13 months total)
    const approveYearlyRes = await app.inject({
      method: "POST",
      url: `/api/super-admin/upgrade-requests/${yearlyReq.id}/approve`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {},
    });
    expect(approveYearlyRes.statusCode).toBe(200);
    const stackedExpiry = new Date(
      approveYearlyRes.json().workspace.subscriptionExpiresAt as string,
    );
    const expectedStacked = addMonthsClamped(afterMonthlyExpiry, 12);
    expect(stackedExpiry.toISOString()).toBe(expectedStacked.toISOString());

    // 5. Non-standard duration (e.g. 6 months) is rejected by schema validation (400)
    const invalidDurationRes = await app.inject({
      method: "POST",
      url: `/api/super-admin/workspaces/${workspaceId}/approve`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        plan: "ENTERPRISE",
        durationMonths: 6,
      },
    });
    expect(invalidDurationRes.statusCode).toBe(400);

    // 6. Super Admin manually grants a Yearly (12 months) ENTERPRISE subscription via Manage Plan
    const beforeYearlyGrant = new Date();
    const grantYearlyEntRes = await app.inject({
      method: "POST",
      url: `/api/super-admin/workspaces/${workspaceId}/approve`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        plan: "ENTERPRISE",
        durationMonths: 12,
      },
    });
    expect(grantYearlyEntRes.statusCode).toBe(200);
    expect(grantYearlyEntRes.json().workspace.plan).toBe("ENTERPRISE");
    const yearlyEntExpiry = new Date(
      grantYearlyEntRes.json().workspace.subscriptionExpiresAt as string,
    );
    const expected1YearEnt = addMonthsClamped(beforeYearlyGrant, 12);
    expect(
      Math.abs(yearlyEntExpiry.getTime() - expected1YearEnt.getTime()),
    ).toBeLessThan(30_000);
  }, 120_000);

  it("after subscription expires: preserves 100% of existing portfolio data while immediately re-locking paid creation & exports", async () => {
    // 1. While active on ENTERPRISE, create 2 properties (> Free limit of 1) and verify CSV export works
    for (let i = 1; i <= 2; i++) {
      const propRes = await app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/properties`,
        headers: { authorization: `Bearer ${managerToken}` },
        payload: {
          name: `Enterprise Portfolio Property ${i}`,
          address: `${i}00 Victoria Island, Lagos`,
          units: [{ unitNumber: `U${i}`, type: "MINI_FLAT" }],
        },
      });
      expect(propRes.statusCode).toBe(201);
    }

    const activeExportRes = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/export/tenants`,
      headers: { authorization: `Bearer ${managerToken}` },
    });
    expect(activeExportRes.statusCode).toBe(200);

    // 2. Backdate subscriptionExpiresAt by 5 minutes (simulating natural expiration before cron runs)
    await prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        subscriptionExpiresAt: new Date(Date.now() - 5 * 60 * 1000),
      },
    });

    // 3. Even before hourly cron runs, attempting Enterprise CSV export immediately downgrades & returns 402
    const expiredExportRes = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/export/tenants`,
      headers: { authorization: `Bearer ${managerToken}` },
    });
    expect(expiredExportRes.statusCode).toBe(402);

    // 4. GET /api/workspaces reflects FREE plan with null expiry
    const wsRes = await app.inject({
      method: "GET",
      url: "/api/workspaces",
      headers: { authorization: `Bearer ${managerToken}` },
    });
    expect(wsRes.statusCode).toBe(200);
    const wsMember = (
      wsRes.json().workspaces as Array<{
        workspaceId: string;
        workspace: { plan: string; subscriptionExpiresAt: string | null };
      }>
    ).find((w) => w.workspaceId === workspaceId);
    expect(wsMember?.workspace.plan).toBe("FREE");
    expect(wsMember?.workspace.subscriptionExpiresAt).toBeNull();

    // 5. EXISTING DATA SAFETY: Both existing properties remain intact and accessible
    const listPropsRes = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/properties`,
      headers: { authorization: `Bearer ${managerToken}` },
    });
    expect(listPropsRes.statusCode).toBe(200);
    const existingProps = listPropsRes.json().properties as Array<{
      id: string;
      name: string;
    }>;
    expect(existingProps.length).toBe(2);

    // 6. FREE QUOTA RE-LOCKING: Creating a 3rd property is blocked with 402
    const thirdPropRes = await app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/properties`,
      headers: { authorization: `Bearer ${managerToken}` },
      payload: {
        name: "Blocked Post-Expiry Property 3",
        address: "300 Ikoyi Crescent, Lagos",
        units: [{ unitNumber: "U3", type: "MINI_FLAT" }],
      },
    });
    expect(thirdPropRes.statusCode).toBe(402);

    // 7. Manager received SUBSCRIPTION_EXPIRED in-app notification
    const notifsRes = await app.inject({
      method: "GET",
      url: "/api/notifications",
      headers: { authorization: `Bearer ${managerToken}` },
    });
    expect(notifsRes.statusCode).toBe(200);
    const notifs = notifsRes.json().notifications as Array<{ type: string }>;
    expect(notifs.some((n) => n.type === "SUBSCRIPTION_EXPIRED")).toBe(true);
  }, 120_000);

  it("delivers deduplicated 7-day and 24-hour pre-expiry warnings via Super Admin lifecycle simulator", async () => {
    // 1. Super Admin simulates 7-Day Warning
    const warn7dRes = await app.inject({
      method: "POST",
      url: `/api/super-admin/workspaces/${workspaceId}/simulate-subscription`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { action: "WARN_7D", plan: "PRO" },
    });
    expect(warn7dRes.statusCode).toBe(200);
    expect(warn7dRes.json().action).toBe("WARN_7D");
    expect(warn7dRes.json().effectivePlan).toBe("PRO");

    // Re-running global check sends 0 duplicate warnings for the same cycle
    const rerunRes = await app.inject({
      method: "POST",
      url: "/api/super-admin/subscriptions/run-check",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {},
    });
    expect(rerunRes.statusCode).toBe(200);
    expect(rerunRes.json().summary.warned7dCount).toBe(0);

    // 2. Super Admin simulates 24-Hour Warning
    const warn1dRes = await app.inject({
      method: "POST",
      url: `/api/super-admin/workspaces/${workspaceId}/simulate-subscription`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { action: "WARN_1D", plan: "PRO" },
    });
    expect(warn1dRes.statusCode).toBe(200);
    expect(warn1dRes.json().action).toBe("WARN_1D");
    expect(warn1dRes.json().effectivePlan).toBe("PRO");

    const warnNotifsRes = await app.inject({
      method: "GET",
      url: "/api/notifications",
      headers: { authorization: `Bearer ${managerToken}` },
    });
    expect(warnNotifsRes.statusCode).toBe(200);
    const warnTypes = new Set(
      (warnNotifsRes.json().notifications as Array<{ type: string }>).map(
        (n) => n.type,
      ),
    );
    expect(warnTypes.has("SUBSCRIPTION_EXPIRING_7D")).toBe(true);
    expect(warnTypes.has("SUBSCRIPTION_EXPIRING_1D")).toBe(true);
  }, 150_000);

  it("enforces 48h pending-receipt grace, immediately downgrades on receipt rejection, and persists banner dismissal", async () => {
    // 1. Manager uploads a renewal receipt, then expiry passes by 2 hours (< 48h grace window)
    const pendingRenewalRes = await app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/upgrade-requests`,
      headers: { authorization: `Bearer ${managerToken}` },
      payload: {
        requestedPlan: "PRO",
        billingCycle: "MONTHLY",
        proofUrl: "https://example.com/receipts/pro-grace-renewal.png",
      },
    });
    expect(pendingRenewalRes.statusCode).toBe(201);
    const pendingReqId = pendingRenewalRes.json().upgradeRequest.id as string;

    await prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        plan: "PRO",
        subscriptionExpiresAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
      },
    });

    // 2. During 48h pending-receipt grace, PRO stays active and creating Property #3 succeeds
    const gracePropRes = await app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/properties`,
      headers: { authorization: `Bearer ${managerToken}` },
      payload: {
        name: "Grace Window Protected Property 3",
        address: "45 Lekki Phase 1, Lagos",
        units: [{ unitNumber: "G1", type: "MINI_FLAT" }],
      },
    });
    expect(gracePropRes.statusCode).toBe(201);

    // 3. Super Admin REJECTS the receipt during grace -> immediate downgrade to FREE + notifications
    const rejectRes = await app.inject({
      method: "POST",
      url: `/api/super-admin/upgrade-requests/${pendingReqId}/reject`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { reason: "Transfer reference could not be verified" },
    });
    expect(rejectRes.statusCode).toBe(200);

    const wsAfterReject = await prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { plan: true, subscriptionExpiresAt: true },
    });
    expect(wsAfterReject?.plan).toBe("FREE");
    expect(wsAfterReject?.subscriptionExpiresAt).toBeNull();

    // 4. Creating Property #4 is immediately blocked with 402
    const postRejectPropRes = await app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/properties`,
      headers: { authorization: `Bearer ${managerToken}` },
      payload: {
        name: "Blocked After Reject Property 4",
        address: "88 Ajah Expressway, Lagos",
        units: [{ unitNumber: "B4", type: "MINI_FLAT" }],
      },
    });
    expect(postRejectPropRes.statusCode).toBe(402);

    // 5. Manager dismisses the declined upgrade banner and dismissal persists
    const dismissRes = await app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}/upgrade-requests/${pendingReqId}/dismiss`,
      headers: { authorization: `Bearer ${managerToken}` },
    });
    expect(dismissRes.statusCode).toBe(200);
    expect(dismissRes.json().upgradeRequest.dismissedAt).toBeTruthy();

    const fetchReqsRes = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/upgrade-requests`,
      headers: { authorization: `Bearer ${managerToken}` },
    });
    expect(fetchReqsRes.statusCode).toBe(200);
    const dismissedItem = (
      fetchReqsRes.json().upgradeRequests as Array<{
        id: string;
        dismissedAt: string | null;
      }>
    ).find((r) => r.id === pendingReqId);
    expect(dismissedItem?.dismissedAt).not.toBeNull();

    // 6. Verify manager received both UPGRADE_REJECTED and SUBSCRIPTION_EXPIRED notifications
    const finalNotifsRes = await app.inject({
      method: "GET",
      url: "/api/notifications",
      headers: { authorization: `Bearer ${managerToken}` },
    });
    expect(finalNotifsRes.statusCode).toBe(200);
    const finalTypes = new Set(
      (finalNotifsRes.json().notifications as Array<{ type: string }>).map(
        (n) => n.type,
      ),
    );
    expect(finalTypes.has("UPGRADE_REJECTED")).toBe(true);
    expect(finalTypes.has("SUBSCRIPTION_EXPIRED")).toBe(true);
  }, 180_000);

  it("returns 403 Forbidden if Super Admin attempts lifecycle simulation on a real customer workspace", async () => {
    const realCustomerId = crypto.randomUUID();
    const realWs = await prisma.workspace.create({
      data: {
        name: "Lekki Prime Realty Ltd",
        plan: "PRO",
        subscriptionExpiresAt: addMonthsClamped(new Date(), 12),
      },
    });

    try {
      await prisma.user.create({
        data: {
          id: realCustomerId,
          email: `adeyemi.realty.${Date.now()}@lekkiprime.ng`,
          name: "Adeyemi Babatunde",
          role: "PROPERTY_MANAGER",
        },
      });
      await prisma.workspaceMember.create({
        data: {
          userId: realCustomerId,
          workspaceId: realWs.id,
          role: "PROPERTY_MANAGER",
        },
      });

      const simBlockedRes = await app.inject({
        method: "POST",
        url: `/api/super-admin/workspaces/${realWs.id}/simulate-subscription`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { action: "EXPIRE_NOW", plan: "PRO" },
      });
      expect(simBlockedRes.statusCode).toBe(403);

      // Verify customer's PRO plan was NOT modified
      const unchangedWs = await prisma.workspace.findUnique({
        where: { id: realWs.id },
        select: { plan: true, subscriptionExpiresAt: true },
      });
      expect(unchangedWs?.plan).toBe("PRO");
      expect(unchangedWs?.subscriptionExpiresAt).not.toBeNull();
    } finally {
      await prisma.workspaceMember.deleteMany({ where: { workspaceId: realWs.id } });
      await prisma.workspace.deleteMany({ where: { id: realWs.id } });
      await prisma.user.deleteMany({ where: { id: realCustomerId } });
    }
  }, 60_000);
});
