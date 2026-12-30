import { describe, it, expect, beforeAll, afterAll } from "vitest";
import dns from "dns/promises";

// Resolve DB hostname to IPv4 BEFORE importing app/prisma (mirrors index.ts logic)
const DB_HOST = "aws-1-eu-north-1.pooler.supabase.com";
try {
  const ips = await dns.resolve4(DB_HOST);
  if (ips && ips.length > 0) {
    let ip = ips[0];
    if (ips.includes("51.21.189.77")) {
      ip = "51.21.189.77";
    } else if (ip === "51.21.18.29" && ips.length > 1) {
      ip = ips[1];
    }
    if (process.env.DATABASE_URL) {
      process.env.DATABASE_URL = process.env.DATABASE_URL.replace(DB_HOST, ip);
    }
    if (process.env.DIRECT_URL) {
      process.env.DIRECT_URL = process.env.DIRECT_URL.replace(DB_HOST, ip);
    }
  }
} catch {
  // Fall through to default env URL
}

const { app } = await import("../src/app");
const { prisma } = await import("../src/lib/database");
const { authCache } = await import("../src/lib/middleware");

describe("Paid Legal Lease Agreement Flow", () => {
  let testWorkspaceId: string;
  let testPropertyId: string;
  let testManagerUserId: string;
  let testLandlordUserId: string;
  let testTenantUserId: string;
  let testTenantId: string;
  let testAdminUserId: string;
  let createdLeaseId: string;
  let createdRequestId: string;

  beforeAll(async () => {
    // 1. Create Workspace
    const workspace = await prisma.workspace.create({
      data: { name: "Legal Lease Test Workspace" },
    });
    testWorkspaceId = workspace.id;

    // 2. Create Property
    const property = await prisma.property.create({
      data: {
        workspaceId: testWorkspaceId,
        name: "Legal Test House",
        address: "456 Law Ave",
      },
    });
    testPropertyId = property.id;

    // 3. Create Manager User & WorkspaceMember link
    testManagerUserId = crypto.randomUUID();
    await prisma.user.create({
      data: {
        id: testManagerUserId,
        email: `manager_${Date.now()}@legaltest.com`,
        name: "Test Manager",
        role: "PROPERTY_MANAGER",
      },
    });
    await prisma.workspaceMember.create({
      data: {
        userId: testManagerUserId,
        workspaceId: testWorkspaceId,
        role: "PROPERTY_MANAGER",
      },
    });

    // 3b. Create Landlord User & WorkspaceMember link
    testLandlordUserId = crypto.randomUUID();
    await prisma.user.create({
      data: {
        id: testLandlordUserId,
        email: `landlord_${Date.now()}@legaltest.com`,
        name: "Test Landlord",
        role: "LANDLORD",
      },
    });
    await prisma.workspaceMember.create({
      data: {
        userId: testLandlordUserId,
        workspaceId: testWorkspaceId,
        role: "LANDLORD",
      },
    });

    // 4. Create Tenant User & Tenant
    testTenantUserId = crypto.randomUUID();
    const tenantEmail = `tenant_${Date.now()}@legaltest.com`;
    await prisma.user.create({
      data: {
        id: testTenantUserId,
        email: tenantEmail,
        name: "Test Tenant",
        role: "TENANT",
      },
    });
    const tenant = await prisma.tenant.create({
      data: {
        id: testTenantUserId,
        workspaceId: testWorkspaceId,
        name: "Test Tenant",
        email: tenantEmail,
        phone: "08012345678",
      },
    });
    testTenantId = tenant.id;

    // 5. Create Super Admin User
    testAdminUserId = crypto.randomUUID();
    await prisma.user.create({
      data: {
        id: testAdminUserId,
        email: `admin_${Date.now()}@legaltest.com`,
        name: "Platform Admin",
        role: "SUPER_ADMIN",
      },
    });

    // 6. Populate Auth Cache
    authCache.set("mock-manager-token", {
      userId: testManagerUserId,
      globalUserRole: "PROPERTY_MANAGER",
      isAAL2: false,
      expiresAt: Date.now() + 60 * 60 * 1000,
    });

    authCache.set("mock-landlord-token", {
      userId: testLandlordUserId,
      globalUserRole: "LANDLORD",
      isAAL2: false,
      expiresAt: Date.now() + 60 * 60 * 1000,
    });

    authCache.set("mock-admin-token", {
      userId: testAdminUserId,
      globalUserRole: "SUPER_ADMIN",
      isAAL2: false,
      isAdminVerified: true,
      expiresAt: Date.now() + 60 * 60 * 1000,
    });
  });

  afterAll(async () => {
    // Clean up cache
    authCache.delete("mock-manager-token");
    authCache.delete("mock-landlord-token");
    authCache.delete("mock-admin-token");

    // Clean up database (strictly guarded so undefined IDs never delete all rows)
    if (testWorkspaceId) {
      await prisma.auditLog.deleteMany({
        where: { workspaceId: testWorkspaceId },
      });
    }
    if (createdRequestId) {
      await prisma.legalLeaseRequest.deleteMany({
        where: { id: createdRequestId },
      });
    }
    if (createdLeaseId) {
      await prisma.lease.deleteMany({
        where: { id: createdLeaseId },
      });
    }
    if (testTenantId) {
      await prisma.tenant.deleteMany({ where: { id: testTenantId } });
    }
    if (testWorkspaceId) {
      await prisma.workspaceMember.deleteMany({
        where: { workspaceId: testWorkspaceId },
      });
    }
    const uIds = [
      testManagerUserId,
      testLandlordUserId,
      testTenantUserId,
      testAdminUserId,
    ].filter((id): id is string => Boolean(id));
    if (uIds.length > 0) {
      await prisma.user.deleteMany({
        where: { id: { in: uIds } },
      });
    }
    if (testPropertyId) {
      await prisma.property.deleteMany({ where: { id: testPropertyId } });
    }
    if (testWorkspaceId) {
      await prisma.workspace.deleteMany({ where: { id: testWorkspaceId } });
    }
  });

  it("POST /api/workspaces/:workspaceId/tenants/:tenantId/legal-lease-request should create pending lease & request", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/api/workspaces/${testWorkspaceId}/tenants/${testTenantId}/legal-lease-request`,
      headers: {
        authorization: "Bearer mock-manager-token",
      },
      payload: {
        propertyId: testPropertyId,
        startDate: new Date().toISOString(),
        yearlyRent: 1500000, // Fee 150,000
        managerSignature: "Test Manager Signature",
        tenantName: "John Doe",
        tenantAddress: "123 Tenant St",
        landlordName: "Jane Smith",
        landlordAddress: "456 Landlord Rd",
        peculiarClauses: "No pets allowed; quarterly AC servicing by tenant.",
        paymentReference: "NIP-REF-998877",
        proofUrl:
          "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
      },
    });

    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(body.success).toBe(true);
    expect(body.lease).toBeDefined();
    expect(body.legalRequest).toBeDefined();
    expect(body.legalRequest.peculiarClauses).toBe(
      "No pets allowed; quarterly AC servicing by tenant.",
    );

    createdLeaseId = body.lease.id;
    createdRequestId = body.legalRequest.id;

    // Verify database record statuses
    const dbLease = await prisma.lease.findUnique({
      where: { id: createdLeaseId },
    });
    expect(dbLease?.status).toBe("PENDING_LEGAL_VERIFICATION");
    expect(dbLease?.yearlyRent).toBe(1500000);

    const dbRequest = await prisma.legalLeaseRequest.findUnique({
      where: { id: createdRequestId },
    });
    expect(dbRequest?.status).toBe("PENDING");
    expect(dbRequest?.feeAmount).toBe(150000); // 10% of 1.5M
    expect(dbRequest?.requestedById).toBe(testManagerUserId);
    expect(dbRequest?.paymentReference).toBe("NIP-REF-998877");
  });

  it("GET /api/workspaces/:workspaceId/tenants/legal-drafting-config should return escrow bank details for managers and forbid landlords", async () => {
    const managerRes = await app.inject({
      method: "GET",
      url: `/api/workspaces/${testWorkspaceId}/tenants/legal-drafting-config`,
      headers: { authorization: "Bearer mock-manager-token" },
    });
    expect(managerRes.statusCode).toBe(200);
    const config = managerRes.json();
    expect(config.bankName).toBeTruthy();
    expect(config.accountNumber).toBeTruthy();
    expect(config.accountName).toBeTruthy();
    expect(config.feePercentage).toBe(10);

    const landlordRes = await app.inject({
      method: "GET",
      url: `/api/workspaces/${testWorkspaceId}/tenants/legal-drafting-config`,
      headers: { authorization: "Bearer mock-landlord-token" },
    });
    expect(landlordRes.statusCode).toBe(403);
  });

  it("GET /api/super-admin/legal-lease-requests should return paginated list containing request", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/super-admin/legal-lease-requests?page=1&limit=10&status=PENDING",
      headers: {
        authorization: "Bearer mock-admin-token",
      },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.success).toBe(true);
    expect(body.requests).toBeDefined();
    expect(body.page).toBe(1);
    expect(body.limit).toBe(10);
    expect(body.total).toBeGreaterThanOrEqual(1);
    expect(body.totalPages).toBeGreaterThanOrEqual(1);
    expect(body.requests.length).toBeGreaterThanOrEqual(1);

    const found = body.requests.find((r: any) => r.id === createdRequestId);
    expect(found).toBeDefined();
    expect(found.tenantName).toBe("John Doe");
    expect(found.feeAmount).toBe(150000);
    expect(found.lease?.property?.name).toBe("Legal Test House");
  });

  it("POST /api/super-admin/legal-lease-requests/:id/verify should update request to VERIFIED and lease to PENDING_LEGAL_UPLOAD", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/api/super-admin/legal-lease-requests/${createdRequestId}/verify`,
      headers: {
        authorization: "Bearer mock-admin-token",
      },
      payload: {
        status: "VERIFIED",
      },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.success).toBe(true);
    expect(body.legalLeaseRequest.status).toBe("VERIFIED");

    // Verify database state changes
    const dbLease = await prisma.lease.findUnique({
      where: { id: createdLeaseId },
    });
    expect(dbLease?.status).toBe("PENDING_LEGAL_UPLOAD");

    const dbRequest = await prisma.legalLeaseRequest.findUnique({
      where: { id: createdRequestId },
    });
    expect(dbRequest?.status).toBe("VERIFIED");

    const audit = await prisma.auditLog.findFirst({
      where: {
        action: "VERIFY_LEGAL_LEASE_REQUEST",
        entityId: createdRequestId,
      },
    });
    expect(audit).not.toBeNull();
  });

  it("should prevent managers from uploading a document on a paid legal drafting lease and allow super-admin to upload in-app", async () => {
    // 1. Manager attempting to substitute a file directly should be forbidden (403)
    const managerUploadRes = await app.inject({
      method: "POST",
      url: `/api/workspaces/${testWorkspaceId}/tenants/${testTenantId}/leases/${createdLeaseId}/upload-legal-document`,
      headers: {
        authorization: "Bearer mock-manager-token",
      },
      payload: {
        legalDocUrl: "data:application/pdf;base64,JVBERi0xLjQKJ...",
      },
    });
    expect(managerUploadRes.statusCode).toBe(403);

    // 2. Super admin with invalid document URL scheme should be rejected (400)
    const invalidDocRes = await app.inject({
      method: "POST",
      url: `/api/super-admin/legal-lease-requests/${createdRequestId}/upload-document`,
      headers: {
        authorization: "Bearer mock-admin-token",
      },
      payload: {
        legalDocUrl: "javascript:alert(1)",
      },
    });
    expect(invalidDocRes.statusCode).toBe(400);

    // 3. Super admin uploads the drafted PDF in-app
    const draftedPdfUrl =
      "https://storage.example.com/uploads/drafted-legal-lease.pdf";
    const response = await app.inject({
      method: "POST",
      url: `/api/super-admin/legal-lease-requests/${createdRequestId}/upload-document`,
      headers: {
        authorization: "Bearer mock-admin-token",
      },
      payload: {
        legalDocUrl: draftedPdfUrl,
      },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.success).toBe(true);
    expect(body.legalLeaseRequest.status).toBe("DELIVERED");
    expect(body.lease.status).toBe("PENDING_LEGAL_UPLOAD");
    expect(body.lease.legalDocUrl).toBe(draftedPdfUrl);

    // Verify database updates & audit trail
    const dbLease = await prisma.lease.findUnique({
      where: { id: createdLeaseId },
    });
    expect(dbLease?.status).toBe("PENDING_LEGAL_UPLOAD");
    expect(dbLease?.legalDocUrl).toBe(draftedPdfUrl);

    const dbRequest = await prisma.legalLeaseRequest.findUnique({
      where: { id: createdRequestId },
    });
    expect(dbRequest?.status).toBe("DELIVERED");

    const uploadAudit = await prisma.auditLog.findFirst({
      where: {
        action: "UPLOAD_LEGAL_LEASE_DOCUMENT",
        entityId: createdRequestId,
      },
    });
    expect(uploadAudit).not.toBeNull();

    // 4. Re-uploading on an already DELIVERED request should fail (400)
    const duplicateUploadRes = await app.inject({
      method: "POST",
      url: `/api/super-admin/legal-lease-requests/${createdRequestId}/upload-document`,
      headers: {
        authorization: "Bearer mock-admin-token",
      },
      payload: {
        legalDocUrl: draftedPdfUrl,
      },
    });
    expect(duplicateUploadRes.statusCode).toBe(400);

    // 5. Landlords cannot send the legal agreement to the tenant (403)
    const landlordSendRes = await app.inject({
      method: "POST",
      url: `/api/workspaces/${testWorkspaceId}/tenants/${testTenantId}/leases/${createdLeaseId}/send-legal-agreement`,
      headers: {
        authorization: "Bearer mock-landlord-token",
      },
    });
    expect(landlordSendRes.statusCode).toBe(403);

    // 6. Manager reviews and sends the locked legal draft to the tenant
    const sendRes = await app.inject({
      method: "POST",
      url: `/api/workspaces/${testWorkspaceId}/tenants/${testTenantId}/leases/${createdLeaseId}/send-legal-agreement`,
      headers: {
        authorization: "Bearer mock-manager-token",
      },
    });
    expect(sendRes.statusCode).toBe(200);
    const sendBody = sendRes.json();
    expect(sendBody.success).toBe(true);
    expect(sendBody.lease.status).toBe("PENDING_SIGNATURE");
    expect(sendBody.lease.legalDocUrl).toBe(draftedPdfUrl);

    const sendAudit = await prisma.auditLog.findFirst({
      where: {
        action: "SEND_LEGAL_LEASE_TO_TENANT",
        entityId: createdLeaseId,
      },
    });
    expect(sendAudit).not.toBeNull();

    // 7. Re-sending via send-legal-agreement after PENDING_SIGNATURE should fail (400)
    const duplicateSendRes = await app.inject({
      method: "POST",
      url: `/api/workspaces/${testWorkspaceId}/tenants/${testTenantId}/leases/${createdLeaseId}/send-legal-agreement`,
      headers: {
        authorization: "Bearer mock-manager-token",
      },
    });
    expect(duplicateSendRes.statusCode).toBe(400);
  });

  it("should reject duplicate lease creation and legal lease requests if tenant already has a pending lease", async () => {
    // Attempting to request another legal lease for the same tenant (who is currently in PENDING_SIGNATURE status from the previous test)
    const duplicateRequestRes = await app.inject({
      method: "POST",
      url: `/api/workspaces/${testWorkspaceId}/tenants/${testTenantId}/legal-lease-request`,
      headers: {
        authorization: "Bearer mock-manager-token",
      },
      payload: {
        propertyId: testPropertyId,
        startDate: new Date().toISOString(),
        yearlyRent: 2000000,
        managerSignature: "Test Manager Signature 2",
        tenantName: "John Doe",
        tenantAddress: "123 Tenant St",
        landlordName: "Jane Smith",
        landlordAddress: "456 Landlord Rd",
        proofUrl:
          "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
      },
    });

    expect(duplicateRequestRes.statusCode).toBe(400);
    expect(duplicateRequestRes.json().error).toContain(
      "already has an active or pending lease request",
    );

    // Attempting to create a standard lease for the same tenant
    const duplicateStandardLeaseRes = await app.inject({
      method: "POST",
      url: `/api/workspaces/${testWorkspaceId}/tenants/${testTenantId}/leases`,
      headers: {
        authorization: "Bearer mock-manager-token",
      },
      payload: {
        propertyId: testPropertyId,
        startDate: new Date().toISOString(),
        yearlyRent: 2000000,
      },
    });

    expect(duplicateStandardLeaseRes.statusCode).toBe(400);
    expect(duplicateStandardLeaseRes.json().error).toContain(
      "already has an active or pending lease",
    );
  });

  const buildLegalPayload = (overrides: Record<string, unknown>) => ({
    propertyId: testPropertyId,
    startDate: new Date().toISOString(),
    yearlyRent: 1500000,
    managerSignature: "Test Manager Signature",
    tenantName: "John Doe",
    tenantAddress: "123 Tenant St",
    landlordName: "Jane Smith",
    landlordAddress: "456 Landlord Rd",
    proofUrl: "data:image/png;base64,iVBORw0KGgo=",
    ...overrides,
  });

  it.each([
    ["zero", 0],
    ["negative", -500000],
    ["non-numeric", "1,500,000"],
  ])(
    "should reject a legal lease request with %s yearly rent",
    async (_label, yearlyRent) => {
      const response = await app.inject({
        method: "POST",
        url: `/api/workspaces/${testWorkspaceId}/tenants/${testTenantId}/legal-lease-request`,
        headers: { authorization: "Bearer mock-manager-token" },
        payload: buildLegalPayload({ yearlyRent }),
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().error).toContain("positive number");
    },
  );

  it("should reject a legal lease request whose end date is before the start date", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/api/workspaces/${testWorkspaceId}/tenants/${testTenantId}/legal-lease-request`,
      headers: { authorization: "Bearer mock-manager-token" },
      payload: buildLegalPayload({
        startDate: "2027-01-10",
        endDate: "2026-01-10",
      }),
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error).toContain("End date");
  });

  it("should return 404 when the tenant does not belong to the workspace", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/api/workspaces/${testWorkspaceId}/tenants/${crypto.randomUUID()}/legal-lease-request`,
      headers: { authorization: "Bearer mock-manager-token" },
      payload: buildLegalPayload({}),
    });

    expect(response.statusCode).toBe(404);
    expect(response.json().error).toContain("Tenant not found");
  });

  it("should forbid a LANDLORD from submitting a legal lease request", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/api/workspaces/${testWorkspaceId}/tenants/${testTenantId}/legal-lease-request`,
      headers: { authorization: "Bearer mock-landlord-token" },
      payload: buildLegalPayload({}),
    });

    expect(response.statusCode).toBe(403);
  });

  it("should reject a legal lease request with an invalid proofUrl scheme or blank required fields", async () => {
    const invalidProofRes = await app.inject({
      method: "POST",
      url: `/api/workspaces/${testWorkspaceId}/tenants/${testTenantId}/legal-lease-request`,
      headers: { authorization: "Bearer mock-manager-token" },
      payload: buildLegalPayload({ proofUrl: "javascript:alert(1)" }),
    });

    expect(invalidProofRes.statusCode).toBe(400);
    expect(invalidProofRes.json().error).toContain("Payment proof");

    const blankFieldRes = await app.inject({
      method: "POST",
      url: `/api/workspaces/${testWorkspaceId}/tenants/${testTenantId}/legal-lease-request`,
      headers: { authorization: "Bearer mock-manager-token" },
      payload: buildLegalPayload({ tenantName: "   " }),
    });

    expect(blankFieldRes.statusCode).toBe(400);
    expect(blankFieldRes.json().error).toContain("required");
  });

  it("should require a rejection reason when rejecting a legal lease request", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/api/super-admin/legal-lease-requests/${createdRequestId}/verify`,
      headers: { authorization: "Bearer mock-admin-token" },
      payload: {
        status: "REJECTED",
        reason: "   ",
      },
    });

    expect(response.statusCode).toBe(400);
    const body = response.json();
    const message = body.error?.message || body.message || body.error;
    expect(message).toContain("Rejection reason is required");
  });

  it("should reject a legal lease request for an OCCUPIED unit", async () => {
    let freshTenantId: string | undefined;
    let occupiedUnitId: string | undefined;

    try {
      const freshTenant = await prisma.tenant.create({
        data: {
          workspaceId: testWorkspaceId,
          name: "Occupied Unit Tenant",
          email: `occupied_${Date.now()}@legaltest.com`,
          phone: "08012345679",
        },
      });
      freshTenantId = freshTenant.id;

      const occupiedUnit = await prisma.unit.create({
        data: {
          propertyId: testPropertyId,
          workspaceId: testWorkspaceId,
          unitNumber: `OCC-${Date.now()}`,
          type: "MINI_FLAT",
          status: "OCCUPIED",
        },
      });
      occupiedUnitId = occupiedUnit.id;

      const response = await app.inject({
        method: "POST",
        url: `/api/workspaces/${testWorkspaceId}/tenants/${freshTenant.id}/legal-lease-request`,
        headers: { authorization: "Bearer mock-manager-token" },
        payload: buildLegalPayload({ unitId: occupiedUnit.id }),
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().error).toContain("not vacant");
    } finally {
      if (occupiedUnitId) {
        await prisma.unit.deleteMany({ where: { id: occupiedUnitId } });
      }
      if (freshTenantId) {
        await prisma.tenant.deleteMany({ where: { id: freshTenantId } });
      }
    }
  });

  it("should allow manager to cancel a PENDING legal lease request and immediately unblock the tenant", async () => {
    let cancelTenantId: string | undefined;
    let cancelledLeaseId: string | undefined;
    let cancelledReqId: string | undefined;

    try {
      const tenant = await prisma.tenant.create({
        data: {
          workspaceId: testWorkspaceId,
          name: "Cancel Flow Tenant",
          email: `cancel_${Date.now()}@legaltest.com`,
          phone: "08012345680",
        },
      });
      cancelTenantId = tenant.id;

      // 1. Submit pending legal request
      const createRes = await app.inject({
        method: "POST",
        url: `/api/workspaces/${testWorkspaceId}/tenants/${tenant.id}/legal-lease-request`,
        headers: { authorization: "Bearer mock-manager-token" },
        payload: buildLegalPayload({ paymentReference: "CANCEL-TEST-REF" }),
      });
      expect(createRes.statusCode).toBe(201);
      const created = createRes.json();
      cancelledLeaseId = created.lease.id;
      cancelledReqId = created.legalRequest.id;

      // 2. Cancel pending request
      const cancelRes = await app.inject({
        method: "POST",
        url: `/api/workspaces/${testWorkspaceId}/tenants/${tenant.id}/leases/${cancelledLeaseId}/cancel-legal-request`,
        headers: { authorization: "Bearer mock-manager-token" },
      });
      expect(cancelRes.statusCode).toBe(200);
      const cancelledBody = cancelRes.json();
      expect(cancelledBody.success).toBe(true);
      expect(cancelledBody.legalRequest.status).toBe("CANCELLED");
      expect(cancelledBody.lease.status).toBe("TERMINATED");

      // 3. Re-cancelling should fail (400)
      const secondCancelRes = await app.inject({
        method: "POST",
        url: `/api/workspaces/${testWorkspaceId}/tenants/${tenant.id}/leases/${cancelledLeaseId}/cancel-legal-request`,
        headers: { authorization: "Bearer mock-manager-token" },
      });
      expect(secondCancelRes.statusCode).toBe(400);

      // 4. Tenant is now unblocked and can receive a standard lease
      const newLeaseRes = await app.inject({
        method: "POST",
        url: `/api/workspaces/${testWorkspaceId}/tenants/${tenant.id}/leases`,
        headers: { authorization: "Bearer mock-manager-token" },
        payload: {
          propertyId: testPropertyId,
          startDate: new Date().toISOString(),
          yearlyRent: 1200000,
        },
      });
      expect(newLeaseRes.statusCode).toBe(201);
      const newLeaseId = newLeaseRes.json().lease.id;
      await prisma.lease.deleteMany({ where: { id: newLeaseId } });
    } finally {
      if (cancelledReqId) {
        await prisma.legalLeaseRequest.deleteMany({
          where: { id: cancelledReqId },
        });
      }
      if (cancelledLeaseId) {
        await prisma.lease.deleteMany({ where: { id: cancelledLeaseId } });
      }
      if (cancelTenantId) {
        await prisma.tenant.deleteMany({ where: { id: cancelTenantId } });
      }
    }
  });
});
