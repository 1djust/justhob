/**
 * End-to-End Subscription Expiry & Lifecycle Verification Script
 *
 * Modes:
 * 1. List All Property Managers & Workspaces:
 *      pnpm --filter api exec tsx src/scripts/test-subscription-expiry.ts --list
 *
 * 2. Simulate Stage on a Specific Manager (by --email or --workspaceId):
 *      pnpm --filter api exec tsx src/scripts/test-subscription-expiry.ts --email=manager@example.com --stage=expired --liveEmail=true
 *      pnpm --filter api exec tsx src/scripts/test-subscription-expiry.ts --email=manager@example.com --stage=7d --liveEmail=true
 *      pnpm --filter api exec tsx src/scripts/test-subscription-expiry.ts --email=manager@example.com --stage=1d --liveEmail=true
 *      pnpm --filter api exec tsx src/scripts/test-subscription-expiry.ts --email=manager@example.com --stage=grace
 *
 * 3. Self-Cleaning Sandbox Test (default when no flags passed):
 *      pnpm --filter api exec tsx src/scripts/test-subscription-expiry.ts
 */
import "dotenv/config";
import crypto from "node:crypto";
import dnsSync from "node:dns";
import dns from "node:dns/promises";

if (typeof dnsSync.setDefaultResultOrder === "function") {
  dnsSync.setDefaultResultOrder("ipv4first");
}

async function resolveSupabaseIpv4IfNeeded(): Promise<void> {
  const host = "aws-1-eu-north-1.pooler.supabase.com";
  try {
    let ips: string[] = [];
    try {
      ips = await dns.resolve4(host);
    } catch {
      const lookedUp = await dns.lookup(host, { family: 4, all: true });
      ips = lookedUp.map((r) => r.address);
    }
    if (ips.length > 0) {
      const preferredIp = ips.includes("51.21.189.77")
        ? "51.21.189.77"
        : ips[0];
      if (process.env.DATABASE_URL) {
        process.env.DATABASE_URL = process.env.DATABASE_URL.replace(
          host,
          preferredIp,
        );
      }
      if (process.env.DIRECT_URL) {
        process.env.DIRECT_URL = process.env.DIRECT_URL.replace(
          host,
          preferredIp,
        );
      }
    }
  } catch {
    // Continue with default DATABASE_URL
  }
}

function hasFlag(flag: string): boolean {
  return (
    process.argv.includes(`--${flag}`) ||
    process.argv.some((arg) => arg.startsWith(`--${flag}=`))
  );
}

function parseArg(flag: string): string | undefined {
  const prefix = `--${flag}=`;
  const match = process.argv.find((arg) => arg.startsWith(prefix));
  return match ? match.slice(prefix.length).trim() : undefined;
}

function assertCondition(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

async function main(): Promise<void> {
  await resolveSupabaseIpv4IfNeeded();

  const liveEmailFlag = parseArg("liveEmail");
  const useLiveEmail =
    process.env.LIVE_EMAIL === "true" ||
    liveEmailFlag === "true" ||
    liveEmailFlag === "1";

  if (!useLiveEmail) {
    process.env.NODE_ENV = "test";
  } else if (process.env.NODE_ENV === "test") {
    process.env.NODE_ENV = "development";
  }

  const { prisma } = await import("../lib/database");
  const { reconcileSingleWorkspaceSubscription } = await import(
    "../services/subscription-lifecycle"
  );

  if (hasFlag("list")) {
    const memberships = await prisma.workspaceMember.findMany({
      where: { role: "PROPERTY_MANAGER" },
      include: {
        user: { select: { id: true, email: true, name: true, isActive: true } },
        workspace: {
          select: {
            id: true,
            name: true,
            plan: true,
            subscriptionExpiresAt: true,
            _count: { select: { properties: true, tenants: true } },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    console.log("=== Property Manager Workspaces ===");
    const includeTest = hasFlag("includeTest");
    for (const m of memberships) {
      if (
        !includeTest &&
        (m.user.email.endsWith("@test.propertystack.local") ||
          m.user.email.endsWith("@limits.com") ||
          m.user.email.endsWith("@test.com") ||
          m.user.email.endsWith("@security.com"))
      ) {
        continue;
      }
      const exp = m.workspace.subscriptionExpiresAt
        ? m.workspace.subscriptionExpiresAt.toISOString().slice(0, 19)
        : "none";
      console.log(
        JSON.stringify({
          email: m.user.email,
          managerName: m.user.name ?? "",
          workspaceId: m.workspace.id,
          workspaceName: m.workspace.name,
          plan: m.workspace.plan,
          expiresAt: exp,
          properties: m.workspace._count.properties,
          tenants: m.workspace._count.tenants,
        }),
      );
    }
    await prisma.$disconnect();
    return;
  }

  let targetWorkspaceId = parseArg("workspaceId");
  const targetEmail = parseArg("email");
  const targetStage = parseArg("stage"); // 7d | 1d | grace | expired
  const forcedPlanArg = parseArg("plan")?.toUpperCase();
  const restoreExpiresAtArg = parseArg("restoreExpiresAt");

  if (targetEmail && !targetWorkspaceId) {
    const member = await prisma.workspaceMember.findFirst({
      where: {
        role: "PROPERTY_MANAGER",
        user: { email: { equals: targetEmail, mode: "insensitive" } },
      },
      include: { workspace: true, user: true },
      orderBy: { createdAt: "desc" },
    });
    if (!member) {
      throw new Error(
        `No PROPERTY_MANAGER workspace membership found for email: ${targetEmail}`,
      );
    }
    targetWorkspaceId = member.workspaceId;
  }

  if (targetWorkspaceId && restoreExpiresAtArg) {
    const restoredDate = new Date(restoreExpiresAtArg);
    if (Number.isNaN(restoredDate.getTime())) {
      throw new Error(`Invalid --restoreExpiresAt=${restoreExpiresAtArg}`);
    }
    const restoredPlan =
      forcedPlanArg === "ENTERPRISE"
        ? "ENTERPRISE"
        : forcedPlanArg === "FREE"
          ? "FREE"
          : "PRO";
    const updated = await prisma.workspace.update({
      where: { id: targetWorkspaceId },
      data: {
        plan: restoredPlan,
        subscriptionExpiresAt:
          restoredPlan === "FREE" ? null : restoredDate,
      },
    });
    console.log(
      `[RESTORED] Workspace "${updated.name}" (${updated.id}) restored to plan=${updated.plan}, subscriptionExpiresAt=${updated.subscriptionExpiresAt?.toISOString() ?? "null"}`,
    );
    await prisma.$disconnect();
    return;
  }

  if (targetWorkspaceId && targetStage) {
    const now = Date.now();
    // Use unique sub-day offsets or fresh date anchor when testing so each explicit test run triggers cleanly
    let simulatedExpiry: Date;
    if (targetStage === "7d") {
      simulatedExpiry = new Date(now + 5 * 24 * 60 * 60 * 1000);
    } else if (targetStage === "1d") {
      simulatedExpiry = new Date(now + 6 * 60 * 60 * 1000);
    } else if (targetStage === "grace") {
      simulatedExpiry = new Date(now - 2 * 60 * 60 * 1000);
    } else if (targetStage === "expired") {
      // Set expiry past the 48h grace threshold if force-expiring, or -2m when no pending receipt exists
      simulatedExpiry = new Date(now - 2 * 60 * 1000);
    } else {
      throw new Error(
        `Invalid --stage=${targetStage}. Expected one of: 7d, 1d, grace, expired`,
      );
    }

    const ws = await prisma.workspace.findUnique({
      where: { id: targetWorkspaceId },
      include: {
        members: {
          where: { role: "PROPERTY_MANAGER" },
          include: { user: { select: { id: true, email: true, name: true } } },
        },
        upgradeRequests: {
          where: { status: "PENDING" },
          select: { id: true },
        },
      },
    });
    if (!ws) {
      throw new Error(`Workspace ${targetWorkspaceId} not found.`);
    }

    // If explicitly simulating `expired` and there is an unreviewed PENDING request, warn and bypass 48h grace by setting -49h
    if (targetStage === "expired" && ws.upgradeRequests.length > 0) {
      console.log(
        `[NOTE] Workspace has ${ws.upgradeRequests.length} PENDING upgrade request(s); setting expiry to -49h so expiration triggers past the 48h grace window.`,
      );
      simulatedExpiry = new Date(now - 49 * 60 * 60 * 1000);
    }

    // Clear any prior test notification for the exact same cycle tag on this workspace so manual re-testing always delivers a fresh alert
    const cycleAnchor = simulatedExpiry.toISOString().slice(0, 10);
    const cycleTag = `[Cycle ${cycleAnchor} · ${targetWorkspaceId.slice(0, 8)}]`;
    const expectedNotifType =
      targetStage === "7d"
        ? "SUBSCRIPTION_EXPIRING_7D"
        : targetStage === "1d"
          ? "SUBSCRIPTION_EXPIRING_1D"
          : "SUBSCRIPTION_EXPIRED";

    for (const mgr of ws.members) {
      await prisma.notification.deleteMany({
        where: {
          userId: mgr.userId,
          type: expectedNotifType,
          message: { contains: cycleTag },
        },
      });
    }

    const startingPlan =
      forcedPlanArg === "ENTERPRISE"
        ? "ENTERPRISE"
        : forcedPlanArg === "PRO"
          ? "PRO"
          : ws.plan === "FREE"
            ? "PRO"
            : ws.plan;

    await prisma.workspace.update({
      where: { id: targetWorkspaceId },
      data: {
        plan: startingPlan,
        subscriptionExpiresAt: simulatedExpiry,
      },
    });

    console.log(
      `[SIMULATE] Prepared workspace "${ws.name}" (${targetWorkspaceId}) on ${startingPlan} with subscriptionExpiresAt=${simulatedExpiry.toISOString()} (liveEmail=${useLiveEmail})`,
    );

    // Prefer triggering via the live running local Fastify server (if online) so active Socket.IO rooms
    // receive NOTIFICATION_CREATED immediately and in-memory meCache/workspace caches clear instantaneously.
    let reconciledViaLiveServer = false;
    const cronSecret = (
      process.env.CRON_SECRET ||
      process.env.ADMIN_SECURITY_KEY ||
      ""
    ).trim();
    const localPort = process.env.PORT || "3001";
    if (cronSecret && useLiveEmail) {
      try {
        const res = await fetch(
          `http://127.0.0.1:${localPort}/api/cron/subscriptions`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${cronSecret}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ dryRun: false }),
          },
        );
        if (res.ok) {
          const json = (await res.json()) as { summary?: unknown };
          console.log(
            `[LIVE SERVER] Triggered running Fastify server on port ${localPort} (real-time WebSocket + cache invalidation active):`,
            JSON.stringify(json.summary),
          );
          reconciledViaLiveServer = true;
        }
      } catch {
        // Local server not reachable on 127.0.0.1; fall back to direct in-process execution below
      }
    }

    const resultingPlan = reconciledViaLiveServer
      ? ((
          await prisma.workspace.findUnique({
            where: { id: targetWorkspaceId },
            select: { plan: true },
          })
        )?.plan ?? "FREE")
      : await reconcileSingleWorkspaceSubscription(targetWorkspaceId);

    console.log(
      `[SIMULATE] Reconciliation complete -> effective plan is now: ${resultingPlan}`,
    );
    for (const mgr of ws.members) {
      const latestNotif = await prisma.notification.findFirst({
        where: { userId: mgr.userId, type: expectedNotifType },
        orderBy: { createdAt: "desc" },
      });
      console.log(
        `[DELIVERED] Manager: ${mgr.user.email} | In-App Notification: ${latestNotif ? `"${latestNotif.title}" (id=${latestNotif.id})` : "none (grace held)"}`,
      );
    }

    await prisma.$disconnect();
    return;
  }

  console.log("=== PropertyStack Subscription Expiry E2E Sandbox Test ===");
  const sandboxUserId = crypto.randomUUID();
  const sandboxEmail = `sub_expiry_verify_${Date.now()}@test.propertystack.local`;
  let sandboxWorkspaceId: string | null = null;

  try {
    await prisma.user.create({
      data: {
        id: sandboxUserId,
        email: sandboxEmail,
        name: "Sandbox Expiry Manager",
        role: "PROPERTY_MANAGER",
      },
    });

    const ws = await prisma.workspace.create({
      data: {
        name: "Sandbox Subscription Lifecycle WS",
        plan: "PRO",
        subscriptionExpiresAt: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000),
        members: {
          create: {
            userId: sandboxUserId,
            role: "PROPERTY_MANAGER",
          },
        },
        properties: {
          create: [
            { name: "Sandbox Property 1", address: "1 Marina Rd, Lagos" },
            { name: "Sandbox Property 2", address: "2 Admiralty Way, Lekki" },
          ],
        },
      },
    });
    sandboxWorkspaceId = ws.id;
    console.log(
      `[1/5] Created PRO sandbox workspace (${ws.id}) with 2 properties`,
    );

    await reconcileSingleWorkspaceSubscription(ws.id);
    await reconcileSingleWorkspaceSubscription(ws.id);
    const notifsAfter7d = await prisma.notification.findMany({
      where: { userId: sandboxUserId, type: "SUBSCRIPTION_EXPIRING_7D" },
    });
    assertCondition(
      notifsAfter7d.length === 1,
      `Expected 1 SUBSCRIPTION_EXPIRING_7D notification, got ${notifsAfter7d.length}`,
    );
    console.log(
      "[2/5] PASS: 7-day warning created & deduplicated on repeat run",
    );

    await prisma.workspace.update({
      where: { id: ws.id },
      data: {
        subscriptionExpiresAt: new Date(Date.now() + 6 * 60 * 60 * 1000),
      },
    });
    await reconcileSingleWorkspaceSubscription(ws.id);
    const notifsAfter1d = await prisma.notification.findMany({
      where: { userId: sandboxUserId, type: "SUBSCRIPTION_EXPIRING_1D" },
    });
    assertCondition(
      notifsAfter1d.length === 1,
      `Expected 1 SUBSCRIPTION_EXPIRING_1D notification, got ${notifsAfter1d.length}`,
    );
    console.log("[3/5] PASS: 1-day final warning created");

    const past6Hours = new Date(Date.now() - 6 * 60 * 60 * 1000);
    await prisma.workspace.update({
      where: { id: ws.id },
      data: { subscriptionExpiresAt: past6Hours },
    });
    const pendingReq = await prisma.upgradeRequest.create({
      data: {
        workspaceId: ws.id,
        userId: sandboxUserId,
        requestedPlan: "PRO",
        proofUrl: "https://propertystack.vercel.app/sample-receipt.png",
        status: "PENDING",
      },
    });

    const planDuringGrace = await reconcileSingleWorkspaceSubscription(ws.id);
    assertCondition(
      planDuringGrace === "PRO",
      `Expected PRO during 48h pending-receipt grace, got ${planDuringGrace}`,
    );
    console.log(
      "[4/5] PASS: 48-hour pending-receipt grace window preserved PRO plan",
    );

    await prisma.upgradeRequest.update({
      where: { id: pendingReq.id },
      data: { status: "REJECTED", rejectionReason: "Invalid receipt test" },
    });
    const planAfterExpiry = await reconcileSingleWorkspaceSubscription(ws.id);
    assertCondition(
      planAfterExpiry === "FREE",
      `Expected FREE after expiry without pending receipt, got ${planAfterExpiry}`,
    );

    const expiredNotifs = await prisma.notification.findMany({
      where: { userId: sandboxUserId, type: "SUBSCRIPTION_EXPIRED" },
    });
    const survivingProperties = await prisma.property.count({
      where: { workspaceId: ws.id, deletedAt: null },
    });
    assertCondition(
      expiredNotifs.length === 1,
      `Expected 1 SUBSCRIPTION_EXPIRED notification, got ${expiredNotifs.length}`,
    );
    assertCondition(
      survivingProperties === 2,
      `Expected all 2 existing properties to remain intact after downgrade, got ${survivingProperties}`,
    );
    console.log(
      "[5/5] PASS: Workspace safely downgraded to FREE, SUBSCRIPTION_EXPIRED notification delivered, and all 2 properties preserved intact!",
    );
    console.log("=== ALL SUBSCRIPTION LIFECYCLE CHECKS PASSED ===");
  } finally {
    if (sandboxWorkspaceId) {
      await prisma.workspace
        .delete({ where: { id: sandboxWorkspaceId } })
        .catch(() => undefined);
    }
    await prisma.user
      .delete({ where: { id: sandboxUserId } })
      .catch(() => undefined);
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error("[SUBSCRIPTION EXPIRY TEST FAILED]:", err);
  process.exit(1);
});
