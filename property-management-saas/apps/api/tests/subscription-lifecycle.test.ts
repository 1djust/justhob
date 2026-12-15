import { describe, it, expect, vi } from "vitest";
import {
  addMonthsClamped,
  calculateApprovedSubscriptionExpiry,
  evaluateSubscriptionStage,
  reconcileSingleWorkspaceSubscription,
  reconcileWorkspaceSubscriptions,
  resolveEffectiveWorkspacePlan,
  type EvaluatedWorkspaceSnapshot,
  type PaidWorkspacePlanTier,
  type RealtimeEmitter,
  type SubscriptionLifecycleStore,
  type SubscriptionNotificationType,
} from "../src/services/subscription-lifecycle";
import { isDesignatedTestWorkspace } from "../src/lib/test-workspace-guard";

interface RecordedNotification {
  id: string;
  userId: string;
  title: string;
  message: string;
  type: SubscriptionNotificationType;
  isRead: boolean;
  createdAt: Date;
}

interface RecordedEmail {
  to: string;
  subject: string;
  plainText: string;
  html: string;
}

function createInMemoryLifecycleHarness(
  initialWorkspaces: EvaluatedWorkspaceSnapshot[],
): {
  workspaces: Map<string, EvaluatedWorkspaceSnapshot>;
  notifications: RecordedNotification[];
  emails: RecordedEmail[];
  invalidatedWorkspaces: string[];
  socketEvents: Array<{ room: string; event: string; payload: unknown }>;
  io: RealtimeEmitter;
  store: SubscriptionLifecycleStore;
} {
  const workspaces = new Map<string, EvaluatedWorkspaceSnapshot>(
    initialWorkspaces.map((ws) => [ws.id, { ...ws }]),
  );
  const notifications: RecordedNotification[] = [];
  const emails: RecordedEmail[] = [];
  const invalidatedWorkspaces: string[] = [];
  const socketEvents: Array<{ room: string; event: string; payload: unknown }> =
    [];

  const io: RealtimeEmitter = {
    to: (room: string) => ({
      emit: (event: string, payload: unknown) => {
        socketEvents.push({ room, event, payload });
      },
    }),
  };

  const store: SubscriptionLifecycleStore = {
    async listPaidWorkspacesWithExpiry(): Promise<
      EvaluatedWorkspaceSnapshot[]
    > {
      return Array.from(workspaces.values()).filter(
        (ws) => ws.plan !== "FREE" && ws.subscriptionExpiresAt !== null,
      );
    },

    async getWorkspaceSnapshot(
      workspaceId: string,
    ): Promise<EvaluatedWorkspaceSnapshot | null> {
      const found = workspaces.get(workspaceId);
      return found ? { ...found } : null;
    },

    async atomicDowngradeToFree(
      workspaceId: string,
      expectedPlan: PaidWorkspacePlanTier,
    ): Promise<boolean> {
      const current = workspaces.get(workspaceId);
      if (!current || current.plan !== expectedPlan) {
        return false;
      }
      workspaces.set(workspaceId, {
        ...current,
        plan: "FREE",
        subscriptionExpiresAt: null,
      });
      return true;
    },

    async hasNotificationForCycle(params): Promise<boolean> {
      const tag = `[Cycle ${params.cycleAnchor} · ${params.workspaceId.slice(0, 8)}]`;
      return notifications.some(
        (n) =>
          n.userId === params.userId &&
          n.type === params.type &&
          n.message.includes(tag),
      );
    },

    async createInAppNotification(params): Promise<RecordedNotification> {
      const created: RecordedNotification = {
        id: `notif-${notifications.length + 1}`,
        userId: params.userId,
        title: params.title,
        message: params.message,
        type: params.type,
        isRead: false,
        createdAt: new Date(),
      };
      notifications.push(created);
      return created;
    },

    async sendTransactionalEmail(params): Promise<void> {
      emails.push(params);
    },

    invalidateCaches(workspaceId: string): void {
      invalidatedWorkspaces.push(workspaceId);
    },
  };

  return {
    workspaces,
    notifications,
    emails,
    invalidatedWorkspaces,
    socketEvents,
    io,
    store,
  };
}

describe("Subscription Expiry & Renewal Lifecycle Engine", () => {
  it("clamps month-end dates without overflowing into the following month", () => {
    const jan31NonLeap = new Date("2027-01-31T10:30:00.000Z");
    const febNonLeap = addMonthsClamped(jan31NonLeap, 1);
    expect(febNonLeap.toISOString()).toBe("2027-02-28T10:30:00.000Z");

    const jan31Leap = new Date("2028-01-31T10:30:00.000Z");
    const febLeap = addMonthsClamped(jan31Leap, 1);
    expect(febLeap.toISOString()).toBe("2028-02-29T10:30:00.000Z");

    const yearly = addMonthsClamped(jan31NonLeap, 12);
    expect(yearly.toISOString()).toBe("2028-01-31T10:30:00.000Z");
  });

  it("stacks remaining paid days on early same-tier renewal, and starts from now on tier upgrade or expired renewal", () => {
    const now = new Date("2026-12-10T12:00:00.000Z");
    const futureExpiry = new Date("2026-12-20T12:00:00.000Z");
    const pastExpiry = new Date("2026-12-01T12:00:00.000Z");

    // Same-tier early renewal (PRO -> PRO with 10 days left) stacks onto Dec 20 -> Jan 20
    const stackedProMonthly = calculateApprovedSubscriptionExpiry({
      currentPlan: "PRO",
      requestedPlan: "PRO",
      currentExpiresAt: futureExpiry,
      durationMonths: 1,
      now,
    });
    expect(stackedProMonthly.toISOString()).toBe("2027-01-20T12:00:00.000Z");

    // Cross-tier upgrade (PRO -> ENTERPRISE) starts immediately from `now` (Dec 10 -> Dec 10 next year)
    const upgradedEnterpriseYearly = calculateApprovedSubscriptionExpiry({
      currentPlan: "PRO",
      requestedPlan: "ENTERPRISE",
      currentExpiresAt: futureExpiry,
      durationMonths: 12,
      now,
    });
    expect(upgradedEnterpriseYearly.toISOString()).toBe(
      "2027-12-10T12:00:00.000Z",
    );

    // Post-expiry renewal starts from `now`
    const postExpiryRenewal = calculateApprovedSubscriptionExpiry({
      currentPlan: "PRO",
      requestedPlan: "PRO",
      currentExpiresAt: pastExpiry,
      durationMonths: 1,
      now,
    });
    expect(postExpiryRenewal.toISOString()).toBe("2027-01-10T12:00:00.000Z");
  });

  it("sends deduplicated 7-day and 1-day pre-expiry In-App + Email alerts", async () => {
    const now = new Date("2026-12-10T12:00:00.000Z");
    const expiresAt = new Date("2026-12-15T12:00:00.000Z"); // 5 days left

    const harness = createInMemoryLifecycleHarness([
      {
        id: "ws-alpha-1234",
        name: "Alpha Estates",
        plan: "PRO",
        subscriptionExpiresAt: expiresAt,
        hasPendingUpgradeRequest: false,
        managers: [
          {
            userId: "mgr-1",
            email: "manager@alpha.ng",
            name: "Ada Manager",
          },
        ],
      },
    ]);

    // First run at 5 days remaining -> sends 7-day warning once
    const firstRun = await reconcileWorkspaceSubscriptions({
      now,
      store: harness.store,
      io: harness.io,
    });
    expect(firstRun.warned7dCount).toBe(1);
    expect(harness.notifications).toHaveLength(1);
    expect(harness.notifications[0].type).toBe("SUBSCRIPTION_EXPIRING_7D");
    expect(harness.emails).toHaveLength(1);
    expect(harness.socketEvents).toHaveLength(1);
    expect(harness.socketEvents[0].room).toBe("user:mgr-1");
    expect(harness.socketEvents[0].event).toBe("NOTIFICATION_CREATED");

    // Second run 1 hour later -> deduplicated (0 new notifications or emails)
    const secondRun = await reconcileWorkspaceSubscriptions({
      now: new Date("2026-12-10T13:00:00.000Z"),
      store: harness.store,
      io: harness.io,
    });
    expect(secondRun.warned7dCount).toBe(0);
    expect(harness.notifications).toHaveLength(1);
    expect(harness.emails).toHaveLength(1);

    // Advance clock to 10 hours before expiry -> sends 1-day final reminder
    const oneDayRun = await reconcileWorkspaceSubscriptions({
      now: new Date("2026-12-15T02:00:00.000Z"),
      store: harness.store,
      io: harness.io,
    });
    expect(oneDayRun.warned1dCount).toBe(1);
    expect(harness.notifications).toHaveLength(2);
    expect(harness.notifications[1].type).toBe("SUBSCRIPTION_EXPIRING_1D");
    expect(harness.emails).toHaveLength(2);
  });

  it("holds downgrade during 48h pending-receipt grace window, and downgrades immediately on rejection or after 48h", async () => {
    const expiry = new Date("2026-12-10T00:00:00.000Z");
    const harness = createInMemoryLifecycleHarness([
      {
        id: "ws-grace-9999",
        name: "Lekki Portfolio",
        plan: "ENTERPRISE",
        subscriptionExpiresAt: expiry,
        hasPendingUpgradeRequest: true,
        managers: [
          {
            userId: "mgr-grace",
            email: "lekki@propertystack.ng",
            name: "Chidi Manager",
          },
        ],
      },
    ]);

    // 12 hours past expiry WITH a PENDING upgrade receipt -> held in grace
    const twelveHoursPast = new Date("2026-12-10T12:00:00.000Z");
    const decisionInGrace = evaluateSubscriptionStage({
      plan: "ENTERPRISE",
      subscriptionExpiresAt: expiry,
      hasPendingUpgradeRequest: true,
      now: twelveHoursPast,
    });
    expect(decisionInGrace.stage).toBe("GRACE_PENDING_REVIEW");

    const graceSummary = await reconcileWorkspaceSubscriptions({
      now: twelveHoursPast,
      store: harness.store,
      io: harness.io,
    });
    expect(graceSummary.graceHeldCount).toBe(1);
    expect(graceSummary.downgradedCount).toBe(0);
    expect(harness.workspaces.get("ws-grace-9999")?.plan).toBe("ENTERPRISE");

    // Super Admin rejects the receipt at +13h -> `hasPendingUpgradeRequest` becomes false -> immediate downgrade
    const current = harness.workspaces.get("ws-grace-9999")!;
    harness.workspaces.set("ws-grace-9999", {
      ...current,
      hasPendingUpgradeRequest: false,
    });

    const newPlan = await reconcileSingleWorkspaceSubscription(
      "ws-grace-9999",
      {
        now: new Date("2026-12-10T13:00:00.000Z"),
        store: harness.store,
        io: harness.io,
      },
    );
    expect(newPlan).toBe("FREE");
    expect(harness.workspaces.get("ws-grace-9999")?.plan).toBe("FREE");
    expect(
      harness.workspaces.get("ws-grace-9999")?.subscriptionExpiresAt,
    ).toBeNull();
    expect(harness.invalidatedWorkspaces).toContain("ws-grace-9999");
    expect(harness.notifications).toHaveLength(1);
    expect(harness.notifications[0].type).toBe("SUBSCRIPTION_EXPIRED");
    expect(harness.emails).toHaveLength(1);
  });

  it("enforces hard cutoff once 48h past expiry elapse even if a pending receipt remains unreviewed", async () => {
    const expiry = new Date("2026-12-10T00:00:00.000Z");
    const fortyNineHoursPast = new Date("2026-12-12T01:00:00.000Z");

    const harness = createInMemoryLifecycleHarness([
      {
        id: "ws-cutoff-5555",
        name: "Cutoff Realty",
        plan: "PRO",
        subscriptionExpiresAt: expiry,
        hasPendingUpgradeRequest: true,
        managers: [
          {
            userId: "mgr-cutoff",
            email: "cutoff@propertystack.ng",
            name: "Tunde Manager",
          },
        ],
      },
    ]);

    const effective = await resolveEffectiveWorkspacePlan(
      {
        id: "ws-cutoff-5555",
        plan: "PRO",
        subscriptionExpiresAt: expiry,
      },
      {
        now: fortyNineHoursPast,
        store: harness.store,
        io: harness.io,
      },
    );

    expect(effective).toBe("FREE");
    expect(harness.workspaces.get("ws-cutoff-5555")?.plan).toBe("FREE");
    expect(harness.notifications[0]?.type).toBe("SUBSCRIPTION_EXPIRED");
  });

  it("does not emit duplicate notifications if atomicDowngradeToFree loses a race to another worker", async () => {
    const expiry = new Date("2026-12-01T00:00:00.000Z");
    const harness = createInMemoryLifecycleHarness([
      {
        id: "ws-race-0001",
        name: "Race Realty",
        plan: "PRO",
        subscriptionExpiresAt: expiry,
        hasPendingUpgradeRequest: false,
        managers: [
          {
            userId: "mgr-race",
            email: "race@propertystack.ng",
            name: "Race Manager",
          },
        ],
      },
    ]);

    // Simulate another worker winning the atomic CAS update just before ours
    harness.store.atomicDowngradeToFree = vi.fn().mockResolvedValue(false);

    const summary = await reconcileWorkspaceSubscriptions({
      now: new Date("2026-12-02T00:00:00.000Z"),
      store: harness.store,
      io: harness.io,
    });

    expect(summary.downgradedCount).toBe(0);
    expect(harness.notifications).toHaveLength(0);
    expect(harness.emails).toHaveLength(0);
  });

  it("blocks lifecycle simulation on real customer workspaces and allows only designated QA/test workspaces", () => {
    // Real customer workspaces must NEVER match (including words like 'Contest' or 'Platinum')
    expect(
      isDesignatedTestWorkspace({
        workspaceName: "Prime Lekki Estates",
        memberEmails: ["ceo@primeestates.ng", "bola.adeyemi@gmail.com"],
      }),
    ).toBe(false);

    expect(
      isDesignatedTestWorkspace({
        workspaceName: "Contest Properties Ltd",
        memberEmails: ["chidi.okafor@yahoo.com"],
      }),
    ).toBe(false);

    // Designated QA account (e.g. Djust Homes / djustusvpn@gmail.com) is allowed
    expect(
      isDesignatedTestWorkspace({
        workspaceName: "Djust Homes",
        memberEmails: ["djustusvpn@gmail.com"],
      }),
    ).toBe(true);

    // Custom SIMULATION_ALLOWED_EMAILS allowlist is allowed
    expect(
      isDesignatedTestWorkspace({
        workspaceName: "Internal Staging Portfolio",
        memberEmails: ["qa.reviewer@propertystack.ng"],
        rawAllowedEmailsEnv: "qa.reviewer@propertystack.ng, second.qa@company.com",
      }),
    ).toBe(true);

    // Explicit [TEST] / Sandbox workspace names & E2E test emails are allowed
    expect(
      isDesignatedTestWorkspace({
        workspaceName: "[TEST] Sub Expiry E2E",
        memberEmails: ["realperson@gmail.com"],
      }),
    ).toBe(true);

    expect(
      isDesignatedTestWorkspace({
        workspaceName: "Acme Portfolio",
        memberEmails: ["e2e_sub_mgr@test.propertystack.local"],
      }),
    ).toBe(true);
  });
});
