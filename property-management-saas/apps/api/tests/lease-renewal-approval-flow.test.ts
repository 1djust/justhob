import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import crypto from "node:crypto";
import dns from "dns/promises";

// Resolve DB hostname to IPv4 BEFORE importing app/prisma
const DB_HOST = "aws-1-eu-north-1.pooler.supabase.com";
if (
  process.env.DATABASE_URL?.includes(DB_HOST) ||
  process.env.DIRECT_URL?.includes(DB_HOST)
) {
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
}

// Prevent live outbound email delivery to synthetic .local addresses
vi.mock("../src/lib/mailer", () => ({
  sendEmail: vi.fn().mockResolvedValue({ id: "mock-email-id" }),
}));

const { app } = await import("../src/app");
const { prisma } = await import("../src/lib/database");
const { authCache } = await import("../src/lib/middleware");
const { clearWorkspaceCache } = await import("../src/lib/cache");
const { startOfUtcDay } = await import("../src/lib/lease-dates");

function utcDaysAgo(days: number): Date {
  const today = startOfUtcDay(new Date());
  return new Date(today.getTime() - days * 86_400_000);
}

function utcDaysFromNow(days: number): Date {
  const today = startOfUtcDay(new Date());
  return new Date(today.getTime() + days * 86_400_000);
}

describe("Lease Expiry Lifecycle & Landlord Renewal Approval Flow (Live DB)", () => {
  const runTag = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;

  let workspaceId: string;
  let managerId: string;
  let landlordId: string;
  let wrongLandlordId: string;
  let tenantAId: string; // Primary flow: holdover -> propose -> block -> approve -> accept
  let tenantBId: string; // Decline flow + End Tenancy without explicit leaseId
  let tenantCId: string; // Vacated EXPIRED lease guard

  let propertyAId: string;
  let unitA1Id: string; // Tenant A holdover -> renewed
  let unitB1Id: string; // Tenant B holdover -> declined -> end-tenancy -> vacant
  let unitC1Id: string; // Vacant unit with EXPIRED lease
  let propertyOtherId: string;
  let unitOtherId: string;

  let leaseA1Id: string;
  let leaseB1Id: string;
  let leaseC1Id: string;

  const createdLeaseIds = new Set<string>();
  const createdTenantIds: string[] = [];
  const createdUserIds: string[] = [];

  const managerToken = `tok-lr-mgr-${runTag}`;
  const landlordToken = `tok-lr-ll-${runTag}`;
  const wrongLandlordToken = `tok-lr-wrong-ll-${runTag}`;
  const tenantAToken = `tok-lr-ten-a-${runTag}`;
  const tenantBToken = `tok-lr-ten-b-${runTag}`;

  beforeAll(async () => {
    const ws = await prisma.workspace.create({
      data: {
        name: `[TEST] Lease Renewal Approval ${runTag}`,
        plan: "PRO",
        subscriptionExpiresAt: utcDaysFromNow(365),
      },
    });
    workspaceId = ws.id;

    // Default Workspace.requireLandlordRenewalApproval must be true
    expect(ws.requireLandlordRenewalApproval).toBe(true);

    managerId = crypto.randomUUID();
    landlordId = crypto.randomUUID();
    wrongLandlordId = crypto.randomUUID();
    tenantAId = crypto.randomUUID();
    tenantBId = crypto.randomUUID();
    tenantCId = crypto.randomUUID();

    const tenantAEmail = `lr_tenant_a_${runTag}@test.propertystack.local`;
    const tenantBEmail = `lr_tenant_b_${runTag}@test.propertystack.local`;
    const tenantCEmail = `lr_tenant_c_${runTag}@test.propertystack.local`;

    await prisma.user.createMany({
      data: [
        {
          id: managerId,
          email: `lr_mgr_${runTag}@test.propertystack.local`,
          name: "LR Test Manager",
          role: "PROPERTY_MANAGER",
        },
        {
          id: landlordId,
          email: `lr_landlord_${runTag}@test.propertystack.local`,
          name: "LR Assigned Landlord",
          role: "LANDLORD",
        },
        {
          id: wrongLandlordId,
          email: `lr_wrong_ll_${runTag}@test.propertystack.local`,
          name: "LR Wrong Landlord",
          role: "LANDLORD",
        },
        {
          id: tenantAId,
          email: tenantAEmail,
          name: "LR Tenant Alpha",
          role: "TENANT",
        },
        {
          id: tenantBId,
          email: tenantBEmail,
          name: "LR Tenant Beta",
          role: "TENANT",
        },
      ],
    });
    createdUserIds.push(
      managerId,
      landlordId,
      wrongLandlordId,
      tenantAId,
      tenantBId,
    );

    await prisma.workspaceMember.createMany({
      data: [
        { userId: managerId, workspaceId, role: "PROPERTY_MANAGER" },
        { userId: landlordId, workspaceId, role: "LANDLORD" },
        { userId: wrongLandlordId, workspaceId, role: "LANDLORD" },
        { userId: tenantAId, workspaceId, role: "TENANT" },
        { userId: tenantBId, workspaceId, role: "TENANT" },
      ],
    });

    const propA = await prisma.property.create({
      data: {
        name: `LR Palms ${runTag}`,
        address: "10 Ikoyi Way, Lagos",
        workspaceId,
        ownerId: landlordId,
      },
    });
    propertyAId = propA.id;

    const propOther = await prisma.property.create({
      data: {
        name: `LR Other ${runTag}`,
        address: "20 Victoria Island, Lagos",
        workspaceId,
        ownerId: wrongLandlordId,
      },
    });
    propertyOtherId = propOther.id;

    const [unitA1, unitB1, unitC1, unitOther] = await Promise.all([
      prisma.unit.create({
        data: {
          unitNumber: "A1",
          type: "ROOM_SELF_CONTAIN",
          status: "OCCUPIED",
          propertyId: propertyAId,
          workspaceId,
        },
      }),
      prisma.unit.create({
        data: {
          unitNumber: "B1",
          type: "TWO_BEDROOM_FLAT",
          status: "OCCUPIED",
          propertyId: propertyAId,
          workspaceId,
        },
      }),
      prisma.unit.create({
        data: {
          unitNumber: "C1",
          type: "MINI_FLAT",
          status: "VACANT",
          propertyId: propertyAId,
          workspaceId,
        },
      }),
      prisma.unit.create({
        data: {
          unitNumber: "O1",
          type: "THREE_BEDROOM_FLAT",
          status: "VACANT",
          propertyId: propertyOtherId,
          workspaceId,
        },
      }),
    ]);
    unitA1Id = unitA1.id;
    unitB1Id = unitB1.id;
    unitC1Id = unitC1.id;
    unitOtherId = unitOther.id;

    await prisma.tenant.createMany({
      data: [
        {
          id: tenantAId,
          name: "LR Tenant Alpha",
          email: tenantAEmail,
          workspaceId,
        },
        {
          id: tenantBId,
          name: "LR Tenant Beta",
          email: tenantBEmail,
          workspaceId,
        },
        {
          id: tenantCId,
          name: "LR Tenant Gamma",
          email: tenantCEmail,
          workspaceId,
        },
      ],
    });
    createdTenantIds.push(tenantAId, tenantBId, tenantCId);

    // Lease A1: Past-due ACTIVE lease (should auto-transition to EXPIRED holdover, Unit stays OCCUPIED)
    const leaseA1 = await prisma.lease.create({
      data: {
        tenantId: tenantAId,
        propertyId: propertyAId,
        unitId: unitA1Id,
        startDate: utcDaysAgo(370),
        endDate: utcDaysAgo(5),
        yearlyRent: 1_500_000,
        status: "ACTIVE",
      },
    });
    leaseA1Id = leaseA1.id;
    createdLeaseIds.add(leaseA1Id);

    // Lease B1: Holdover EXPIRED lease (Unit OCCUPIED)
    const leaseB1 = await prisma.lease.create({
      data: {
        tenantId: tenantBId,
        propertyId: propertyAId,
        unitId: unitB1Id,
        startDate: utcDaysAgo(380),
        endDate: utcDaysAgo(15),
        yearlyRent: 2_000_000,
        status: "EXPIRED",
      },
    });
    leaseB1Id = leaseB1.id;
    createdLeaseIds.add(leaseB1Id);

    // Lease C1: Vacated EXPIRED lease (Unit is VACANT)
    const leaseC1 = await prisma.lease.create({
      data: {
        tenantId: tenantCId,
        propertyId: propertyAId,
        unitId: unitC1Id,
        startDate: utcDaysAgo(400),
        endDate: utcDaysAgo(35),
        yearlyRent: 1_000_000,
        status: "EXPIRED",
      },
    });
    leaseC1Id = leaseC1.id;
    createdLeaseIds.add(leaseC1Id);

    // Seed 1 maintenance request on Property A for Tenant A to verify GET /tenants/:id payload & landlord scoping
    await prisma.maintenanceRequest.create({
      data: {
        description: "Test leaky kitchen faucet",
        status: "PENDING",
        priority: "HIGH",
        tenantId: tenantAId,
        propertyId: propertyAId,
        workspaceId,
      },
    });

    const expiresAt = Date.now() + 60 * 60 * 1000;
    authCache.set(managerToken, {
      userId: managerId,
      globalUserRole: "PROPERTY_MANAGER",
      isAAL2: false,
      expiresAt,
    });
    authCache.set(landlordToken, {
      userId: landlordId,
      globalUserRole: "LANDLORD",
      isAAL2: false,
      expiresAt,
    });
    authCache.set(wrongLandlordToken, {
      userId: wrongLandlordId,
      globalUserRole: "LANDLORD",
      isAAL2: false,
      expiresAt,
    });
    authCache.set(tenantAToken, {
      userId: tenantAId,
      globalUserRole: "TENANT",
      isAAL2: false,
      expiresAt,
    });
    authCache.set(tenantBToken, {
      userId: tenantBId,
      globalUserRole: "TENANT",
      isAAL2: false,
      expiresAt,
    });
  }, 60_000);

  afterAll(async () => {
    authCache.delete(managerToken);
    authCache.delete(landlordToken);
    authCache.delete(wrongLandlordToken);
    authCache.delete(tenantAToken);
    authCache.delete(tenantBToken);

    if (workspaceId) {
      clearWorkspaceCache(workspaceId);
    }

    if (createdUserIds.length > 0) {
      await prisma.notification.deleteMany({
        where: { userId: { in: createdUserIds } },
      });
    }

    const leaseIds = workspaceId
      ? (
          await prisma.lease.findMany({
            where: { tenant: { workspaceId } },
            select: { id: true },
          })
        ).map((l) => l.id)
      : Array.from(createdLeaseIds);

    if (leaseIds.length > 0) {
      await prisma.leaseExpiryReminder.deleteMany({
        where: { leaseId: { in: leaseIds } },
      });
      await prisma.leaseRenewalOffer.deleteMany({
        where: { leaseId: { in: leaseIds } },
      });
      await prisma.payment.deleteMany({
        where: { leaseId: { in: leaseIds } },
      });
      // Clear self-referencing renewedToLeaseId before deleting leases
      await prisma.lease.updateMany({
        where: { id: { in: leaseIds } },
        data: { renewedToLeaseId: null },
      });
      await prisma.lease.deleteMany({
        where: { id: { in: leaseIds } },
      });
    }

    if (workspaceId) {
      await prisma.maintenanceRequest.deleteMany({ where: { workspaceId } });
      await prisma.auditLog.deleteMany({ where: { workspaceId } });
      await prisma.unit.deleteMany({ where: { workspaceId } });
      await prisma.property.deleteMany({ where: { workspaceId } });
      await prisma.tenant.deleteMany({ where: { workspaceId } });
      await prisma.workspaceMember.deleteMany({ where: { workspaceId } });
      await prisma.workspace.deleteMany({ where: { id: workspaceId } });
    }

    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
  }, 60_000);

  it("1) Auto-transitions past-due ACTIVE lease to EXPIRED (holdover) while keeping Unit OCCUPIED, and exposes accurate read endpoints", async () => {
    const pipelineRes = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/leases/expiry-pipeline`,
      headers: { authorization: `Bearer ${managerToken}` },
    });
    expect(pipelineRes.statusCode).toBe(200);
    const pipelineBody = pipelineRes.json();

    expect(
      pipelineBody.workspaceSettings.requireLandlordRenewalApproval,
    ).toBe(true);

    // Confirm DB transition occurred and Unit A1 remained OCCUPIED
    const [dbLeaseA1, dbUnitA1] = await Promise.all([
      prisma.lease.findUnique({ where: { id: leaseA1Id } }),
      prisma.unit.findUnique({ where: { id: unitA1Id } }),
    ]);
    expect(dbLeaseA1?.status).toBe("EXPIRED");
    expect(dbUnitA1?.status).toBe("OCCUPIED");

    // Pipeline must include holdover leases A1 and B1, and EXCLUDE vacated EXPIRED lease C1
    const pipelineIds = (
      pipelineBody.items as Array<{ leaseId: string; stage: string; canRenew: boolean; canEndTenancy: boolean }>
    );
    const itemA1 = pipelineIds.find((i) => i.leaseId === leaseA1Id);
    const itemB1 = pipelineIds.find((i) => i.leaseId === leaseB1Id);
    const itemC1 = pipelineIds.find((i) => i.leaseId === leaseC1Id);
    expect(itemA1).toBeDefined();
    expect(itemA1?.stage).toBe("EXPIRED_HOLDOVER");
    expect(itemA1?.canRenew).toBe(true);
    expect(itemA1?.canEndTenancy).toBe(true);
    expect(itemB1).toBeDefined();
    expect(itemB1?.stage).toBe("EXPIRED_HOLDOVER");
    expect(itemC1).toBeUndefined();
    expect(pipelineBody.summary.expiredHoldover).toBe(2);

    // Verify GET /stats
    const statsRes = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/stats`,
      headers: { authorization: `Bearer ${managerToken}` },
    });
    expect(statsRes.statusCode).toBe(200);
    const stats = statsRes.json().stats;
    expect(stats.expiredLeasesCount).toBe(2);
    expect(stats.expiringLeasesCount).toBe(2);
    expect(stats.pendingLandlordRenewalsCount).toBe(0);

    // Verify GET /properties (holdover occupied leases included, vacated C1 excluded)
    const propsRes = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/properties`,
      headers: { authorization: `Bearer ${managerToken}` },
    });
    expect(propsRes.statusCode).toBe(200);
    const propA = (
      propsRes.json().properties as Array<{
        id: string;
        leases: Array<{ id: string; status: string }>;
      }>
    ).find((p) => p.id === propertyAId);
    expect(propA).toBeDefined();
    const propLeaseIds = new Set(propA!.leases.map((l) => l.id));
    expect(propLeaseIds.has(leaseA1Id)).toBe(true);
    expect(propLeaseIds.has(leaseB1Id)).toBe(true);
    expect(propLeaseIds.has(leaseC1Id)).toBe(false);

    // Verify GET /timeline (current year — wait: lease endDate might be in prior year if Jan 1..5, handle dynamically)
    const timelineYear = utcDaysAgo(5).getUTCFullYear();
    const timelineRes = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/timeline?year=${timelineYear}`,
      headers: { authorization: `Bearer ${managerToken}` },
    });
    expect(timelineRes.statusCode).toBe(200);
    const tlPropA = (
      timelineRes.json().properties as Array<{
        id: string;
        units: Array<{ id: string; leases: Array<{ id: string }> }>;
      }>
    ).find((p) => p.id === propertyAId);
    expect(tlPropA).toBeDefined();
    const unitA1Tl = tlPropA!.units.find((u) => u.id === unitA1Id);
    const unitC1Tl = tlPropA!.units.find((u) => u.id === unitC1Id);
    expect(unitA1Tl?.leases.some((l) => l.id === leaseA1Id)).toBe(true);
    expect(unitC1Tl?.leases.length ?? 0).toBe(0);

    // Verify GET /tenants
    const tenantsRes = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/tenants`,
      headers: { authorization: `Bearer ${managerToken}` },
    });
    expect(tenantsRes.statusCode).toBe(200);
    const tenantsList = tenantsRes.json().tenants as Array<{
      id: string;
      status: string;
      leases: Array<{ id: string; status: string; unit: { status: string } | null }>;
    }>;
    expect(tenantsList.find((t) => t.id === tenantAId)?.leases[0]?.status).toBe(
      "EXPIRED",
    );
    expect(
      tenantsList.find((t) => t.id === tenantAId)?.leases[0]?.unit?.status,
    ).toBe("OCCUPIED");
    expect(tenantsList.find((t) => t.id === tenantBId)?.leases[0]?.status).toBe(
      "EXPIRED",
    );
    expect(
      tenantsList.find((t) => t.id === tenantCId)?.leases[0]?.unit?.status,
    ).toBe("VACANT");

    // Verify GET /tenants/:id returns workspace settings, maintenanceRequests, property.ownerId, unit.status, payments, and renewalOffers
    const [tenantADetailMgr, tenantADetailLl, tenantADetailWrongLl] =
      await Promise.all([
        app.inject({
          method: "GET",
          url: `/api/workspaces/${workspaceId}/tenants/${tenantAId}`,
          headers: { authorization: `Bearer ${managerToken}` },
        }),
        app.inject({
          method: "GET",
          url: `/api/workspaces/${workspaceId}/tenants/${tenantAId}`,
          headers: { authorization: `Bearer ${landlordToken}` },
        }),
        app.inject({
          method: "GET",
          url: `/api/workspaces/${workspaceId}/tenants/${tenantAId}`,
          headers: { authorization: `Bearer ${wrongLandlordToken}` },
        }),
      ]);
    expect(tenantADetailMgr.statusCode).toBe(200);
    expect(tenantADetailLl.statusCode).toBe(200);
    expect(tenantADetailWrongLl.statusCode).toBe(404);

    for (const res of [tenantADetailMgr, tenantADetailLl]) {
      const detail = res.json().tenant as {
        workspace: {
          requireLandlordRenewalApproval: boolean;
          allowPartialPayments: boolean;
        };
        maintenanceRequests: Array<{
          id: string;
          description: string;
          status: string;
          priority: string;
          createdAt: string;
          property: { id: string; name: string };
        }>;
        leases: Array<{
          id: string;
          property: { id: string; name: string; address: string; ownerId: string | null };
          unit: { id: string; unitNumber: string; type: string; status: string } | null;
          payments: unknown[];
          renewalOffers: unknown[];
        }>;
      };
      expect(detail.workspace.requireLandlordRenewalApproval).toBe(true);
      expect(typeof detail.workspace.allowPartialPayments).toBe("boolean");
      expect(detail.maintenanceRequests).toHaveLength(1);
      expect(detail.maintenanceRequests[0].description).toBe(
        "Test leaky kitchen faucet",
      );
      expect(detail.maintenanceRequests[0].priority).toBe("HIGH");
      expect(detail.maintenanceRequests[0].property.id).toBe(propertyAId);

      const detailLeaseA = detail.leases[0];
      expect(detailLeaseA.id).toBe(leaseA1Id);
      expect(detailLeaseA.property.ownerId).toBe(landlordId);
      expect(detailLeaseA.unit?.status).toBe("OCCUPIED");
      expect(Array.isArray(detailLeaseA.payments)).toBe(true);
      expect(Array.isArray(detailLeaseA.renewalOffers)).toBe(true);
    }

    // Wrong Landlord scoping check on expiry-pipeline & stats
    const wrongLlPipeline = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/leases/expiry-pipeline`,
      headers: { authorization: `Bearer ${wrongLandlordToken}` },
    });
    expect(wrongLlPipeline.statusCode).toBe(200);
    expect(wrongLlPipeline.json().items).toHaveLength(0);

    const wrongLlStats = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/stats`,
      headers: { authorization: `Bearer ${wrongLandlordToken}` },
    });
    expect(wrongLlStats.statusCode).toBe(200);
    expect(wrongLlStats.json().stats.expiredLeasesCount).toBe(0);

    // Keep unused variable acknowledged for cleanliness
    expect(unitOtherId).toBeTruthy();
  }, 60_000);

  it("2 & 3) Enforces default landlord approval gate: blocks Tenant & wrong roles, approves -> Tenant accepts -> supersedes old lease & keeps Unit OCCUPIED", async () => {
    // 2a. Renewing a vacated EXPIRED lease must return 400
    const vacatedRenewRes = await app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/leases/${leaseC1Id}/renewal-offer`,
      headers: { authorization: `Bearer ${managerToken}` },
      payload: {
        newRent: 1_200_000,
        newStartDate: utcDaysFromNow(1).toISOString(),
        newEndDate: utcDaysFromNow(366).toISOString(),
        terms: "Should fail on vacated unit",
      },
    });
    expect(vacatedRenewRes.statusCode).toBe(400);

    // 3a. Manager proposes renewal on holdover EXPIRED lease A1 -> PENDING_LANDLORD_APPROVAL
    const proposeRes = await app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/leases/${leaseA1Id}/renewal-offer`,
      headers: { authorization: `Bearer ${managerToken}` },
      payload: {
        newRent: 1_750_000,
        newStartDate: utcDaysFromNow(1).toISOString(),
        newEndDate: utcDaysFromNow(366).toISOString(),
        terms: "12-month standard renewal",
      },
    });
    expect(proposeRes.statusCode).toBe(201);
    const proposeBody = proposeRes.json();
    expect(proposeBody.awaitingLandlordApproval).toBe(true);
    const offerAId = proposeBody.offer.id as string;
    expect(proposeBody.offer.status).toBe("PENDING_LANDLORD_APPROVAL");

    // Stats should reflect 1 pending landlord renewal for both manager & assigned landlord (0 for wrong landlord)
    const [mgrStats, llStats, wrongLlStats] = await Promise.all([
      app.inject({
        method: "GET",
        url: `/api/workspaces/${workspaceId}/stats`,
        headers: { authorization: `Bearer ${managerToken}` },
      }),
      app.inject({
        method: "GET",
        url: `/api/workspaces/${workspaceId}/stats`,
        headers: { authorization: `Bearer ${landlordToken}` },
      }),
      app.inject({
        method: "GET",
        url: `/api/workspaces/${workspaceId}/stats`,
        headers: { authorization: `Bearer ${wrongLandlordToken}` },
      }),
    ]);
    expect(mgrStats.json().stats.pendingLandlordRenewalsCount).toBe(1);
    expect(llStats.json().stats.pendingLandlordRenewalsCount).toBe(1);
    expect(wrongLlStats.json().stats.pendingLandlordRenewalsCount).toBe(0);

    // 3b. Tenant CANNOT see PENDING_LANDLORD_APPROVAL offer on /api/tenant/dashboard
    const tenantDashBefore = await app.inject({
      method: "GET",
      url: "/api/tenant/dashboard",
      headers: { authorization: `Bearer ${tenantAToken}` },
    });
    expect(tenantDashBefore.statusCode).toBe(200);
    const tenantLeasesBefore = tenantDashBefore.json().tenant.leases as Array<{
      id: string;
      renewalOffers: Array<{ id: string; status: string }>;
    }>;
    const tenantLeaseA1Before = tenantLeasesBefore.find(
      (l) => l.id === leaseA1Id,
    );
    expect(tenantLeaseA1Before).toBeDefined();
    expect(tenantLeaseA1Before!.renewalOffers).toHaveLength(0);

    // 3c. Tenant CANNOT respond to PENDING_LANDLORD_APPROVAL offer (both endpoints)
    const tenantRespondEarly1 = await app.inject({
      method: "PUT",
      url: `/api/tenant/leases/${leaseA1Id}/renewal-offers/${offerAId}/respond`,
      headers: { authorization: `Bearer ${tenantAToken}` },
      payload: { accept: true },
    });
    expect(tenantRespondEarly1.statusCode).toBe(400);

    const tenantRespondEarly2 = await app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspaceId}/leases/${leaseA1Id}/renewal-offer/${offerAId}/respond`,
      headers: { authorization: `Bearer ${tenantAToken}` },
      payload: { accept: true },
    });
    expect(tenantRespondEarly2.statusCode).toBe(400);

    // Regression #10.1: Tenant calling GET /leases/:id/renewal-offers MUST NOT see PENDING_LANDLORD_APPROVAL
    const tenantOffersBeforeApprove = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/leases/${leaseA1Id}/renewal-offers`,
      headers: { authorization: `Bearer ${tenantAToken}` },
    });
    expect(tenantOffersBeforeApprove.statusCode).toBe(200);
    expect(tenantOffersBeforeApprove.json().offers).toHaveLength(0);

    // Regression #10.3: Manager and Landlord MUST get 403 calling tenant /respond route
    const mgrRespondBlocked = await app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspaceId}/leases/${leaseA1Id}/renewal-offer/${offerAId}/respond`,
      headers: { authorization: `Bearer ${managerToken}` },
      payload: { accept: true },
    });
    expect(mgrRespondBlocked.statusCode).toBe(403);

    const llRespondBlocked = await app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspaceId}/leases/${leaseA1Id}/renewal-offer/${offerAId}/respond`,
      headers: { authorization: `Bearer ${landlordToken}` },
      payload: { accept: true },
    });
    expect(llRespondBlocked.statusCode).toBe(403);

    // 3d. Manager calling /landlord-review gets 403
    const managerReviewRes = await app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspaceId}/leases/${leaseA1Id}/renewal-offer/${offerAId}/landlord-review`,
      headers: { authorization: `Bearer ${managerToken}` },
      payload: { approve: true },
    });
    expect(managerReviewRes.statusCode).toBe(403);

    // 3e. Wrong Landlord calling /landlord-review gets 403
    const wrongLlReviewRes = await app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspaceId}/leases/${leaseA1Id}/renewal-offer/${offerAId}/landlord-review`,
      headers: { authorization: `Bearer ${wrongLandlordToken}` },
      payload: { approve: true },
    });
    expect(wrongLlReviewRes.statusCode).toBe(403);

    // Confirm assigned landlord sees canLandlordReview: true in pipeline
    const llPipeline = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/leases/expiry-pipeline`,
      headers: { authorization: `Bearer ${landlordToken}` },
    });
    expect(llPipeline.statusCode).toBe(200);
    const llItemA1 = (
      llPipeline.json().items as Array<{
        leaseId: string;
        stage: string;
        canLandlordReview: boolean;
      }>
    ).find((i) => i.leaseId === leaseA1Id);
    expect(llItemA1?.stage).toBe("AWAITING_LANDLORD_APPROVAL");
    expect(llItemA1?.canLandlordReview).toBe(true);

    // 3f. Assigned Landlord approves -> moves offer to PENDING
    const approveRes = await app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspaceId}/leases/${leaseA1Id}/renewal-offer/${offerAId}/landlord-review`,
      headers: { authorization: `Bearer ${landlordToken}` },
      payload: { approve: true },
    });
    expect(approveRes.statusCode).toBe(200);
    expect(approveRes.json().offer.status).toBe("PENDING");
    expect(approveRes.json().offer.landlordApprovedAt).toBeTruthy();

    // Now Tenant CAN see the PENDING offer on /api/tenant/dashboard
    const tenantDashAfterApprove = await app.inject({
      method: "GET",
      url: "/api/tenant/dashboard",
      headers: { authorization: `Bearer ${tenantAToken}` },
    });
    expect(tenantDashAfterApprove.statusCode).toBe(200);
    const tenantLeaseA1After = (
      tenantDashAfterApprove.json().tenant.leases as Array<{
        id: string;
        renewalOffers: Array<{ id: string; status: string }>;
      }>
    ).find((l) => l.id === leaseA1Id);
    expect(tenantLeaseA1After?.renewalOffers).toHaveLength(1);
    expect(tenantLeaseA1After?.renewalOffers[0].id).toBe(offerAId);
    expect(tenantLeaseA1After?.renewalOffers[0].status).toBe("PENDING");

    // 3g. Tenant accepts -> creates new ACTIVE lease, sets renewedToLeaseId on old lease, Unit stays OCCUPIED
    const acceptRes = await app.inject({
      method: "PUT",
      url: `/api/tenant/leases/${leaseA1Id}/renewal-offers/${offerAId}/respond`,
      headers: { authorization: `Bearer ${tenantAToken}` },
      payload: { accept: true },
    });
    expect(acceptRes.statusCode).toBe(200);
    expect(acceptRes.json().offer.status).toBe("ACCEPTED");

    // Regression #10.1: Tenant calling GET /leases/:id/renewal-offers sees ACCEPTED offer without landlordRejectionReason
    const tenantOffersAfterAccept = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/leases/${leaseA1Id}/renewal-offers`,
      headers: { authorization: `Bearer ${tenantAToken}` },
    });
    expect(tenantOffersAfterAccept.statusCode).toBe(200);
    const acceptedOffers = tenantOffersAfterAccept.json().offers as Array<
      Record<string, unknown>
    >;
    expect(acceptedOffers).toHaveLength(1);
    expect(acceptedOffers[0].status).toBe("ACCEPTED");
    expect("landlordRejectionReason" in acceptedOffers[0]).toBe(false);

    const [oldLease, unitA1] = await Promise.all([
      prisma.lease.findUnique({ where: { id: leaseA1Id } }),
      prisma.unit.findUnique({ where: { id: unitA1Id } }),
    ]);
    expect(oldLease?.status).toBe("EXPIRED");
    expect(oldLease?.renewedToLeaseId).toBeTruthy();
    const newLeaseId = oldLease!.renewedToLeaseId!;
    createdLeaseIds.add(newLeaseId);

    const newLease = await prisma.lease.findUnique({
      where: { id: newLeaseId },
    });
    expect(newLease?.status).toBe("ACTIVE");
    expect(newLease?.yearlyRent).toBe(1_750_000);
    expect(unitA1?.status).toBe("OCCUPIED");

    // 2b. Renewing the superseded EXPIRED lease (renewedToLeaseId != null) must return 400
    const supersededRenewRes = await app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/leases/${leaseA1Id}/renewal-offer`,
      headers: { authorization: `Bearer ${managerToken}` },
      payload: {
        newRent: 1_900_000,
        newStartDate: utcDaysFromNow(1).toISOString(),
        newEndDate: utcDaysFromNow(366).toISOString(),
      },
    });
    expect(supersededRenewRes.statusCode).toBe(400);

    // Superseded lease must be excluded from tenant dashboard and expiry-pipeline
    const [dashAfterRenew, pipelineAfterRenew] = await Promise.all([
      app.inject({
        method: "GET",
        url: "/api/tenant/dashboard",
        headers: { authorization: `Bearer ${tenantAToken}` },
      }),
      app.inject({
        method: "GET",
        url: `/api/workspaces/${workspaceId}/leases/expiry-pipeline`,
        headers: { authorization: `Bearer ${managerToken}` },
      }),
    ]);
    const dashLeaseIds = new Set(
      (dashAfterRenew.json().tenant.leases as Array<{ id: string }>).map(
        (l) => l.id,
      ),
    );
    expect(dashLeaseIds.has(newLeaseId)).toBe(true);
    expect(dashLeaseIds.has(leaseA1Id)).toBe(false);

    const pipelineAfterIds = new Set(
      (pipelineAfterRenew.json().items as Array<{ leaseId: string }>).map(
        (i) => i.leaseId,
      ),
    );
    expect(pipelineAfterIds.has(leaseA1Id)).toBe(false);
  }, 180_000);

  it("4) Landlord declining a proposal on a holdover EXPIRED lease sets LANDLORD_REJECTED with reason and restores lease to EXPIRED (not ACTIVE)", async () => {
    const proposeBRes = await app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/leases/${leaseB1Id}/renewal-offer`,
      headers: { authorization: `Bearer ${managerToken}` },
      payload: {
        newRent: 2_100_000,
        newStartDate: utcDaysFromNow(1).toISOString(),
        newEndDate: utcDaysFromNow(366).toISOString(),
        terms: "First offer to be declined",
      },
    });
    expect(proposeBRes.statusCode).toBe(201);
    const offerB1Id = proposeBRes.json().offer.id as string;
    expect(proposeBRes.json().offer.status).toBe("PENDING_LANDLORD_APPROVAL");

    const declineReason = "Rent should be revised to ₦2,400,000";
    const declineRes = await app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspaceId}/leases/${leaseB1Id}/renewal-offer/${offerB1Id}/landlord-review`,
      headers: { authorization: `Bearer ${landlordToken}` },
      payload: { approve: false, reason: declineReason },
    });
    expect(declineRes.statusCode).toBe(200);
    expect(declineRes.json().offer.status).toBe("LANDLORD_REJECTED");
    expect(declineRes.json().offer.landlordRejectionReason).toBe(declineReason);

    // Crucial check: lease B1 must be restored to EXPIRED, NOT ACTIVE!
    const dbLeaseB1 = await prisma.lease.findUnique({
      where: { id: leaseB1Id },
    });
    expect(dbLeaseB1?.status).toBe("EXPIRED");

    // Tenant B must NOT see LANDLORD_REJECTED offer on /api/tenant/dashboard
    const tenantBDash = await app.inject({
      method: "GET",
      url: "/api/tenant/dashboard",
      headers: { authorization: `Bearer ${tenantBToken}` },
    });
    expect(tenantBDash.statusCode).toBe(200);
    const bLease = (
      tenantBDash.json().tenant.leases as Array<{
        id: string;
        renewalOffers: Array<{ id: string; status: string }>;
      }>
    ).find((l) => l.id === leaseB1Id);
    expect(bLease?.renewalOffers).toHaveLength(0);

    // Regression #10.1: Tenant B calling GET /leases/:id/renewal-offers MUST NOT see LANDLORD_REJECTED or landlordRejectionReason
    const tenantBOffersRes = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/leases/${leaseB1Id}/renewal-offers`,
      headers: { authorization: `Bearer ${tenantBToken}` },
    });
    expect(tenantBOffersRes.statusCode).toBe(200);
    expect(tenantBOffersRes.json().offers).toHaveLength(0);

    // Manager calling GET /leases/:id/renewal-offers STILL sees LANDLORD_REJECTED + reason
    const mgrBOffersRes = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/leases/${leaseB1Id}/renewal-offers`,
      headers: { authorization: `Bearer ${managerToken}` },
    });
    expect(mgrBOffersRes.statusCode).toBe(200);
    const mgrOfferB1 = (
      mgrBOffersRes.json().offers as Array<{
        id: string;
        status: string;
        landlordRejectionReason: string | null;
      }>
    ).find((o) => o.id === offerB1Id);
    expect(mgrOfferB1?.status).toBe("LANDLORD_REJECTED");
    expect(mgrOfferB1?.landlordRejectionReason).toBe(declineReason);

    // Pipeline must show DECLINED stage with landlordRejectionReason & canRenew: true
    const pipelineRes = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/leases/expiry-pipeline`,
      headers: { authorization: `Bearer ${managerToken}` },
    });
    const itemB1 = (
      pipelineRes.json().items as Array<{
        leaseId: string;
        stage: string;
        canRenew: boolean;
        canEndTenancy: boolean;
        latestOffer: { status: string; landlordRejectionReason: string | null } | null;
      }>
    ).find((i) => i.leaseId === leaseB1Id);
    expect(itemB1?.stage).toBe("DECLINED");
    expect(itemB1?.latestOffer?.status).toBe("LANDLORD_REJECTED");
    expect(itemB1?.latestOffer?.landlordRejectionReason).toBe(declineReason);
    expect(itemB1?.canRenew).toBe(true);
    expect(itemB1?.canEndTenancy).toBe(true);
  }, 60_000);

  it("5) Workspace bypass toggle sends Manager renewal proposal straight to PENDING", async () => {
    const patchRes = await app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}`,
      headers: { authorization: `Bearer ${managerToken}` },
      payload: { requireLandlordRenewalApproval: false },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().workspace.requireLandlordRenewalApproval).toBe(
      false,
    );

    const proposeBypassRes = await app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/leases/${leaseB1Id}/renewal-offer`,
      headers: { authorization: `Bearer ${managerToken}` },
      payload: {
        newRent: 2_400_000,
        newStartDate: utcDaysFromNow(1).toISOString(),
        newEndDate: utcDaysFromNow(366).toISOString(),
        terms: "Revised offer with bypass enabled",
      },
    });
    expect(proposeBypassRes.statusCode).toBe(201);
    expect(proposeBypassRes.json().awaitingLandlordApproval).toBe(false);
    expect(proposeBypassRes.json().offer.status).toBe("PENDING");

    // Tenant B can immediately see this PENDING offer on /api/tenant/dashboard
    const tenantBDash = await app.inject({
      method: "GET",
      url: "/api/tenant/dashboard",
      headers: { authorization: `Bearer ${tenantBToken}` },
    });
    const bLease = (
      tenantBDash.json().tenant.leases as Array<{
        id: string;
        renewalOffers: Array<{ id: string; status: string }>;
      }>
    ).find((l) => l.id === leaseB1Id);
    expect(bLease?.renewalOffers).toHaveLength(1);
    expect(bLease?.renewalOffers[0].status).toBe("PENDING");

    // Restore lease B1 status to EXPIRED (Wait: offer is still open PENDING_RENEWAL — let's keep it open so case 6 verifies end-tenancy cancels it!)
    const dbLeaseB1Open = await prisma.lease.findUnique({
      where: { id: leaseB1Id },
    });
    expect(dbLeaseB1Open?.status).toBe("PENDING_RENEWAL");
  }, 60_000);

  it("6) POST /tenants/:id/end-tenancy works on an EXPIRED holdover lease without explicit leaseId, cancels open offers, sets TERMINATED & Unit VACANT", async () => {
    // Move lease B1 back to EXPIRED status while keeping its open PENDING renewal offer to directly test holdover without leaseId
    await prisma.lease.update({
      where: { id: leaseB1Id },
      data: { status: "EXPIRED" },
    });

    const endRes = await app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/tenants/${tenantBId}/end-tenancy`,
      headers: { authorization: `Bearer ${managerToken}` },
      payload: {
        reason: "NON_RENEWAL",
      },
    });
    expect(endRes.statusCode).toBe(200);
    expect(endRes.json().success).toBe(true);
    expect(endRes.json().lease.id).toBe(leaseB1Id);
    expect(endRes.json().lease.status).toBe("TERMINATED");

    const [dbLeaseB1, dbUnitB1, openOffersB1] = await Promise.all([
      prisma.lease.findUnique({ where: { id: leaseB1Id } }),
      prisma.unit.findUnique({ where: { id: unitB1Id } }),
      prisma.leaseRenewalOffer.findMany({
        where: {
          leaseId: leaseB1Id,
          status: { in: ["PENDING", "PENDING_LANDLORD_APPROVAL"] },
        },
      }),
    ]);
    expect(dbLeaseB1?.status).toBe("TERMINATED");
    expect(dbUnitB1?.status).toBe("VACANT");
    expect(openOffersB1).toHaveLength(0);

    // Ensure terminated lease cannot be renewed either
    const renewTerminated = await app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/leases/${leaseB1Id}/renewal-offer`,
      headers: { authorization: `Bearer ${managerToken}` },
      payload: {
        newRent: 2_500_000,
        newStartDate: utcDaysFromNow(1).toISOString(),
        newEndDate: utcDaysFromNow(366).toISOString(),
      },
    });
    expect(renewTerminated.statusCode).toBe(400);

    // Regression #10.7: end-tenancy without explicit leaseId MUST ignore superseded EXPIRED lease (renewedToLeaseId != null)
    const supersededLease = await prisma.lease.create({
      data: {
        tenantId: tenantCId,
        propertyId: propertyOtherId,
        unitId: unitOtherId,
        startDate: utcDaysAgo(400),
        endDate: utcDaysAgo(30),
        yearlyRent: 800_000,
        status: "EXPIRED",
        renewedToLeaseId: leaseA1Id,
      },
    });
    createdLeaseIds.add(supersededLease.id);
    // Mark C1's other lease TERMINATED temporarily so only the superseded EXPIRED lease remains
    await prisma.lease.update({
      where: { id: leaseC1Id },
      data: { status: "TERMINATED" },
    });
    try {
      const endSupersededRes = await app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/tenants/${tenantCId}/end-tenancy`,
        headers: { authorization: `Bearer ${managerToken}` },
        payload: { reason: "NON_RENEWAL" },
      });
      expect(endSupersededRes.statusCode).toBe(400);
      const dbSuperseded = await prisma.lease.findUnique({
        where: { id: supersededLease.id },
      });
      expect(dbSuperseded?.status).toBe("EXPIRED");
    } finally {
      await prisma.lease.update({
        where: { id: supersededLease.id },
        data: { renewedToLeaseId: null },
      });
      await prisma.lease.deleteMany({ where: { id: supersededLease.id } });
      createdLeaseIds.delete(supersededLease.id);
      await prisma.lease.update({
        where: { id: leaseC1Id },
        data: { status: "EXPIRED" },
      });
    }
  }, 60_000);

  it("7) Verifies /api/cron/lease-expiry?dryRun=true auth and dry-run non-mutation", async () => {
    const cronUnauth = await app.inject({
      method: "GET",
      url: "/api/cron/lease-expiry?dryRun=true",
    });
    expect(cronUnauth.statusCode).toBe(401);

    const authSecret =
      (process.env.CRON_SECRET || "").trim() ||
      (process.env.ADMIN_SECURITY_KEY || "").trim();
    expect(authSecret.length).toBeGreaterThan(0);

    // Create a temporary past-due ACTIVE lease to verify dryRun counts it WITHOUT mutating it
    const tempLease = await prisma.lease.create({
      data: {
        tenantId: tenantCId,
        propertyId: propertyOtherId,
        unitId: unitOtherId,
        startDate: utcDaysAgo(370),
        endDate: utcDaysAgo(2),
        yearlyRent: 900_000,
        status: "ACTIVE",
      },
    });
    createdLeaseIds.add(tempLease.id);

    try {
      const cronRes = await app.inject({
        method: "GET",
        url: "/api/cron/lease-expiry?dryRun=true",
        headers: { authorization: `Bearer ${authSecret}` },
      });
      expect(cronRes.statusCode).toBe(200);
      const cronBody = cronRes.json();
      expect(cronBody.success).toBe(true);
      expect(cronBody.dryRun).toBe(true);
      expect(cronBody.summary.expiredTransitioned).toBeGreaterThanOrEqual(1);
      expect(cronBody.summary.emailsSent).toBe(0);

      // Must NOT have mutated tempLease in dryRun mode
      const dbTemp = await prisma.lease.findUnique({
        where: { id: tempLease.id },
      });
      expect(dbTemp?.status).toBe("ACTIVE");
    } finally {
      await prisma.lease.deleteMany({ where: { id: tempLease.id } });
      createdLeaseIds.delete(tempLease.id);
    }
  }, 60_000);
});
