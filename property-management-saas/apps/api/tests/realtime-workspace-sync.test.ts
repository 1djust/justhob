import { describe, it, expect, beforeAll, afterAll } from "vitest";
import dns from "dns/promises";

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
  // Ignore DNS fallback error
}

const { app } = await import("../src/app");
const { prisma } = await import("../src/lib/database");
const { authCache } = await import("../src/lib/middleware");

interface CapturedEmit {
  room: string;
  event: string;
  payload: unknown;
}

describe("Real-Time Socket.IO Broadcasts for Web Live Updates", () => {
  let workspaceId: string;
  let managerId: string;
  let superAdminId: string;

  const managerToken = `token-rt-mgr-${Date.now()}`;
  const adminToken = `token-rt-admin-${Date.now()}`;
  const capturedEmits: CapturedEmit[] = [];
  let originalTo: ((room: string) => unknown) | undefined;

  beforeAll(async () => {
    await app.ready();

    const ws = await prisma.workspace.create({
      data: {
        name: `[TEST] Realtime Sync ${Date.now()}`,
        plan: "FREE",
      },
    });
    workspaceId = ws.id;

    managerId = crypto.randomUUID();
    await prisma.user.create({
      data: {
        id: managerId,
        email: `e2e_rt_mgr_${Date.now()}@test.propertystack.local`,
        name: "Realtime Test Manager",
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
        email: `e2e_rt_admin_${Date.now()}@test.propertystack.local`,
        name: "Realtime Super Admin",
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

    // Spy on fastify.io.to(room).emit(event, payload)
    const ioServer = (app as unknown as {
      io?: {
        to: (room: string) => { emit: (event: string, payload: unknown) => boolean };
      };
    }).io;

    if (ioServer) {
      originalTo = ioServer.to.bind(ioServer);
      ioServer.to = (room: string) => {
        const target = originalTo!(room) as {
          emit: (event: string, payload: unknown) => boolean;
        };
        return {
          ...target,
          emit: (event: string, payload: unknown): boolean => {
            capturedEmits.push({ room, event, payload });
            return target.emit(event, payload);
          },
        };
      };
    }
  }, 60_000);

  afterAll(async () => {
    const ioServer = (app as unknown as {
      io?: { to: (room: string) => unknown };
    }).io;
    if (ioServer && originalTo) {
      ioServer.to = originalTo;
    }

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
      await prisma.workspaceMember.deleteMany({ where: { workspaceId } });
      await prisma.workspace.deleteMany({ where: { id: workspaceId } });
    }
    if (userIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
  }, 60_000);

  it("emits live Socket.IO events to both workspace/user rooms and super-admin room on upgrade submission and approval", async () => {
    capturedEmits.length = 0;

    // 1. Manager submits upgrade receipt -> notifies workspace + super-admin live
    const submitRes = await app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/upgrade-requests`,
      headers: { authorization: `Bearer ${managerToken}` },
      payload: {
        requestedPlan: "PRO",
        billingCycle: "MONTHLY",
        proofUrl: "https://example.com/receipts/rt-pro.png",
      },
    });
    expect(submitRes.statusCode).toBe(201);
    const reqId = submitRes.json().upgradeRequest.id as string;

    expect(
      capturedEmits.some(
        (e) =>
          e.room === `workspace:${workspaceId}` &&
          e.event === "UPGRADE_REQUEST_UPDATED",
      ),
    ).toBe(true);
    expect(
      capturedEmits.some(
        (e) => e.room === "super-admin" && e.event === "UPGRADE_REQUEST_UPDATED",
      ),
    ).toBe(true);

    // 2. Super Admin approves upgrade -> immediately broadcasts WORKSPACE_UPDATED, UPGRADE_REQUEST_UPDATED, and NOTIFICATION_CREATED
    capturedEmits.length = 0;
    const approveRes = await app.inject({
      method: "POST",
      url: `/api/super-admin/upgrade-requests/${reqId}/approve`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {},
    });
    expect(approveRes.statusCode).toBe(200);

    expect(
      capturedEmits.some(
        (e) =>
          e.room === `workspace:${workspaceId}` &&
          e.event === "WORKSPACE_UPDATED",
      ),
    ).toBe(true);
    expect(
      capturedEmits.some(
        (e) =>
          e.room === `workspace:${workspaceId}` &&
          e.event === "UPGRADE_REQUEST_UPDATED",
      ),
    ).toBe(true);
    expect(
      capturedEmits.some(
        (e) =>
          e.room === `user:${managerId}` && e.event === "NOTIFICATION_CREATED",
      ),
    ).toBe(true);
    expect(
      capturedEmits.some(
        (e) => e.room === "super-admin" && e.event === "WORKSPACE_UPDATED",
      ),
    ).toBe(true);
  }, 120_000);
});
