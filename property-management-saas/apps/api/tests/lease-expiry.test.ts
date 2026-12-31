import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  addUtcDays,
  calendarDaysRemaining,
  formatLeaseCountdown,
  resolveRestoredLeaseStatus,
  sortLeasesByUrgency,
  startOfUtcDay,
} from "../src/lib/lease-dates";
import { renderEmailLayout } from "../src/lib/email-template";

const mockPrisma = vi.hoisted(() => ({
  $executeRawUnsafe: vi.fn().mockResolvedValue(0),
  lease: {
    count: vi.fn(),
    findMany: vi.fn(),
    updateMany: vi.fn(),
  },
  workspaceMember: {
    findMany: vi.fn(),
  },
  user: {
    findFirst: vi.fn(),
    findUnique: vi.fn(),
  },
  leaseExpiryReminder: {
    findUnique: vi.fn(),
    create: vi.fn(),
  },
  notification: {
    findFirst: vi.fn(),
    create: vi.fn(),
  },
}));

const mockSendEmail = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));

vi.mock("../src/lib/database", () => ({
  prisma: mockPrisma,
}));

vi.mock("../src/lib/mailer", () => ({
  sendEmail: mockSendEmail,
}));

vi.mock("../src/lib/cache", () => ({
  clearWorkspaceCache: vi.fn(),
}));

import {
  reconcileLeaseExpiries,
  reconcileWorkspaceExpiredLeases,
  resolveExpiryMilestone,
} from "../src/services/lease-expiry-lifecycle";

describe("lease-dates utility", () => {
  it("returns 1 day left on Dec 30 10:45 AM for Dec 31 midnight endDate", () => {
    const end = new Date("2026-12-31T00:00:00.000Z");
    const now = new Date("2026-12-30T09:45:00.000Z"); // 10:45 AM WAT
    expect(calendarDaysRemaining(end, now)).toBe(1);
    expect(formatLeaseCountdown(end, now)).toBe("1 day left");
  });

  it("returns Expires today on Dec 31 late evening", () => {
    const end = new Date("2026-12-31T00:00:00.000Z");
    const now = new Date("2026-12-31T23:00:00.000Z");
    expect(calendarDaysRemaining(end, now)).toBe(0);
    expect(formatLeaseCountdown(end, now)).toBe("Expires today");
  });

  it("returns Expired X days ago for past dates", () => {
    const end = new Date("2026-12-31T00:00:00.000Z");
    expect(
      formatLeaseCountdown(end, new Date("2027-01-01T12:00:00.000Z")),
    ).toBe("Expired 1 day ago");
    expect(
      formatLeaseCountdown(end, new Date("2027-01-05T08:00:00.000Z")),
    ).toBe("Expired 5 days ago");
  });

  it("handles negative UTC offsets cleanly via UTC midnight and addUtcDays", () => {
    const end = new Date("2026-12-31T00:00:00.000Z");
    const now = new Date("2026-12-30T23:59:59.000Z");
    const todayUtc = startOfUtcDay(now);
    expect(todayUtc.toISOString()).toBe("2026-12-30T00:00:00.000Z");
    expect(addUtcDays(todayUtc, 91).toISOString()).toBe(
      "2027-03-31T00:00:00.000Z",
    );
    expect(calendarDaysRemaining(end, now)).toBe(1);
  });

  it("restores holdover past-due lease to EXPIRED instead of ACTIVE", () => {
    const ref = new Date("2027-01-02T10:00:00.000Z");
    expect(
      resolveRestoredLeaseStatus(new Date("2026-12-31T00:00:00.000Z"), ref),
    ).toBe("EXPIRED");
    expect(
      resolveRestoredLeaseStatus(new Date("2027-01-02T00:00:00.000Z"), ref),
    ).toBe("ACTIVE");
    expect(
      resolveRestoredLeaseStatus(new Date("2027-03-01T00:00:00.000Z"), ref),
    ).toBe("ACTIVE");
    expect(resolveRestoredLeaseStatus(null, ref)).toBe("ACTIVE");
  });

  it("sorts tenant leases by urgency: oldest EXPIRED first, then ACTIVE/PENDING_RENEWAL by soonest endDate ASC, nulls last", () => {
    const ref = new Date("2026-06-01T10:00:00.000Z");
    const leases = [
      { id: "healthy", status: "ACTIVE", endDate: new Date("2027-06-01T00:00:00.000Z") },
      { id: "null-end", status: "ACTIVE", endDate: null },
      { id: "upcoming", status: "ACTIVE", endDate: new Date("2026-07-26T00:00:00.000Z") },
      { id: "pending-sig", status: "PENDING_SIGNATURE", endDate: new Date("2026-06-15T00:00:00.000Z") },
      { id: "urgent-pr", status: "PENDING_RENEWAL", endDate: new Date("2026-06-13T00:00:00.000Z") },
      { id: "expired-5d", status: "EXPIRED", endDate: new Date("2026-05-27T00:00:00.000Z") },
      { id: "expired-20d", status: "EXPIRED", endDate: new Date("2026-05-12T00:00:00.000Z") },
    ];

    const sorted = sortLeasesByUrgency(leases, ref);
    expect(sorted.map((l) => l.id)).toEqual([
      "expired-20d",
      "expired-5d",
      "urgent-pr",
      "upcoming",
      "healthy",
      "null-end",
      "pending-sig",
    ]);
  });
});

describe("email-template footer", () => {
  it("links Notification Preferences to /dashboard/settings instead of 404 /settings/notifications", () => {
    const html = renderEmailLayout({
      title: "Test",
      bodyHtml: "<p>Hello</p>",
    });
    expect(html).toContain("https://propertystack.vercel.app/dashboard/settings");
    expect(html).not.toContain("/settings/notifications");
  });
});

describe("resolveExpiryMilestone", () => {
  it("maps days remaining cleanly including distinct 0D and 1D buckets", () => {
    expect(resolveExpiryMilestone(-1)).toBe("EXPIRED");
    expect(resolveExpiryMilestone(0)).toBe("0D");
    expect(resolveExpiryMilestone(1)).toBe("1D");
    expect(resolveExpiryMilestone(5)).toBe("7D");
    expect(resolveExpiryMilestone(10)).toBe("14D");
    expect(resolveExpiryMilestone(25)).toBe("30D");
    expect(resolveExpiryMilestone(45)).toBe("60D");
    expect(resolveExpiryMilestone(85)).toBe("90D");
    expect(resolveExpiryMilestone(90)).toBe("90D");
    expect(resolveExpiryMilestone(91)).toBeNull();
  });
});

describe("reconcileWorkspaceExpiredLeases", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("transitions both ACTIVE and PENDING_RENEWAL past-due leases to EXPIRED when forced", async () => {
    mockPrisma.lease.updateMany.mockResolvedValueOnce({ count: 2 });

    const count = await reconcileWorkspaceExpiredLeases(
      "ws-pr-test",
      undefined,
      { force: true },
    );

    expect(count).toBe(2);
    expect(mockPrisma.lease.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: { in: ["ACTIVE", "PENDING_RENEWAL"] },
          tenant: { workspaceId: "ws-pr-test", deletedAt: null },
        }),
        data: { status: "EXPIRED" },
      }),
    );
  });
});

describe("reconcileLeaseExpiries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.notification.findFirst.mockResolvedValue(null);
    mockPrisma.leaseExpiryReminder.findUnique.mockResolvedValue(null);
    mockPrisma.leaseExpiryReminder.create.mockResolvedValue({ id: "rem-1" });
    mockPrisma.notification.create.mockImplementation(async ({ data }) => ({
      id: `notif-${data.userId}`,
      ...data,
    }));
    mockSendEmail.mockResolvedValue(undefined);
  });

  it("transitions past-due ACTIVE and PENDING_RENEWAL leases to EXPIRED and notifies tenant, landlord, and manager with role-appropriate CTAs", async () => {
    const refDate = new Date("2027-01-02T10:00:00.000Z");

    mockPrisma.lease.findMany
      .mockResolvedValueOnce([
        { id: "lease-1", tenant: { workspaceId: "ws-1" } },
      ])
      .mockResolvedValueOnce([
        {
          id: "lease-1",
          endDate: new Date("2026-12-31T00:00:00.000Z"),
          tenant: {
            id: "tenant-1",
            name: "Test Tunde",
            email: "tunde@example.com",
            workspaceId: "ws-1",
          },
          property: {
            id: "prop-1",
            name: "ikaka homes",
            ownerId: "landlord-1",
            owner: {
              id: "landlord-1",
              name: "Mr. Owner",
              email: "owner@example.com",
            },
          },
          unit: { id: "unit-1", unitNumber: "A1", status: "OCCUPIED" },
        },
      ]);

    mockPrisma.lease.updateMany.mockResolvedValueOnce({ count: 1 });
    mockPrisma.workspaceMember.findMany.mockResolvedValueOnce([
      {
        userId: "manager-1",
        user: {
          id: "manager-1",
          name: "Manager One",
          email: "manager@example.com",
        },
      },
    ]);
    mockPrisma.user.findFirst.mockResolvedValueOnce({
      id: "tenant-user-1",
      name: "Test Tunde",
      email: "tunde@example.com",
    });

    const emitted: Array<{ room: string; event: string }> = [];
    const io = {
      to: (room: string) => ({
        emit: (event: string) => {
          emitted.push({ room, event });
        },
      }),
    };

    const summary = await reconcileLeaseExpiries({
      referenceDate: refDate,
      io,
    });

    expect(summary.expiredTransitioned).toBe(1);
    expect(summary.remindersCreated).toBe(3); // tenant + landlord + manager
    expect(summary.emailsSent).toBe(3);
    expect(summary.byMilestone.EXPIRED).toBe(1);

    // Step 1 query must include PENDING_RENEWAL
    expect(mockPrisma.lease.findMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: expect.objectContaining({
          status: { in: ["ACTIVE", "PENDING_RENEWAL"] },
        }),
      }),
    );

    // Step 2 query must include PENDING_RENEWAL and use exclusive < today + 91d upper bound
    expect(mockPrisma.lease.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: expect.objectContaining({
          endDate: {
            not: null,
            lt: new Date("2027-04-03T00:00:00.000Z"),
          },
          OR: expect.arrayContaining([
            { status: { in: ["ACTIVE", "PENDING_RENEWAL"] } },
          ]),
        }),
      }),
    );

    expect(mockPrisma.lease.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["lease-1"] } },
      data: { status: "EXPIRED" },
    });
    expect(emitted).toContainEqual({
      room: "workspace:ws-1",
      event: "LEASE_UPDATED",
    });
    expect(emitted).toContainEqual({
      room: "user:landlord-1",
      event: "NOTIFICATION_CREATED",
    });

    // Verify role-specific email CTA URLs (tenant -> /download, never /login; manager/landlord -> /link?view=renewals)
    const tenantCall = mockSendEmail.mock.calls.find(
      (c) => c[0] === "tunde@example.com",
    );
    const managerCall = mockSendEmail.mock.calls.find(
      (c) => c[0] === "manager@example.com",
    );
    const landlordCall = mockSendEmail.mock.calls.find(
      (c) => c[0] === "owner@example.com",
    );
    expect(tenantCall?.[2]).toContain("/download");
    expect(tenantCall?.[2]).not.toContain("/login");
    expect(tenantCall?.[3]).toContain("/download");
    expect(managerCall?.[2]).toContain("/link?view=renewals");
    expect(landlordCall?.[2]).toContain("/link?view=renewals");
  });

  it("distinguishes 1D ('Lease Expires Tomorrow') from 0D ('Lease Expires Today') so Day 0 never collides with Day 1", async () => {
    const baseLease = {
      id: "lease-day0",
      endDate: new Date("2026-12-31T00:00:00.000Z"),
      tenant: {
        id: "tenant-d0",
        name: "Ada Obi",
        email: "ada@example.com",
        workspaceId: "ws-1",
      },
      property: {
        id: "prop-1",
        name: "Lekki Court",
        ownerId: null,
        owner: null,
      },
      unit: { id: "unit-1", unitNumber: "2B", status: "OCCUPIED" },
    };

    // Day 1 run (Dec 30)
    mockPrisma.lease.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([baseLease]);
    mockPrisma.workspaceMember.findMany.mockResolvedValueOnce([
      {
        userId: "mgr-1",
        user: { id: "mgr-1", name: "Mgr", email: "mgr@example.com" },
      },
    ]);
    mockPrisma.user.findFirst.mockResolvedValueOnce({
      id: "tenant-user-d0",
      name: "Ada Obi",
      email: "ada@example.com",
    });

    const day1Summary = await reconcileLeaseExpiries({
      referenceDate: new Date("2026-12-30T10:00:00.000Z"),
    });

    expect(day1Summary.byMilestone["1D"]).toBe(1);
    expect(day1Summary.byMilestone["0D"]).toBe(0);
    expect(mockPrisma.leaseExpiryReminder.create).toHaveBeenCalledWith({
      data: {
        leaseId: "lease-day0",
        milestone: "1D",
        recipientUserId: "tenant-user-d0",
      },
    });
    expect(mockPrisma.notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: "tenant-user-d0",
          title: "Lease Expires Tomorrow",
        }),
      }),
    );

    vi.clearAllMocks();
    mockPrisma.notification.findFirst.mockResolvedValue(null);
    mockPrisma.leaseExpiryReminder.findUnique.mockResolvedValue(null);
    mockPrisma.leaseExpiryReminder.create.mockResolvedValue({ id: "rem-0d" });
    mockPrisma.notification.create.mockImplementation(async ({ data }) => ({
      id: `notif-${data.userId}`,
      ...data,
    }));

    // Day 0 run (Dec 31)
    mockPrisma.lease.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([baseLease]);
    mockPrisma.workspaceMember.findMany.mockResolvedValueOnce([
      {
        userId: "mgr-1",
        user: { id: "mgr-1", name: "Mgr", email: "mgr@example.com" },
      },
    ]);
    mockPrisma.user.findFirst.mockResolvedValueOnce({
      id: "tenant-user-d0",
      name: "Ada Obi",
      email: "ada@example.com",
    });

    const day0Summary = await reconcileLeaseExpiries({
      referenceDate: new Date("2026-12-31T10:00:00.000Z"),
    });

    expect(day0Summary.byMilestone["0D"]).toBe(1);
    expect(day0Summary.byMilestone["1D"]).toBe(0);
    expect(mockPrisma.leaseExpiryReminder.create).toHaveBeenCalledWith({
      data: {
        leaseId: "lease-day0",
        milestone: "0D",
        recipientUserId: "tenant-user-d0",
      },
    });
    expect(mockPrisma.notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: "tenant-user-d0",
          title: "Lease Expires Today",
        }),
      }),
    );
  });

  it("sends emails for Stage 1 (90D, 60D) and 14D milestones, including non-midnight Day-90 timestamps", async () => {
    const refDate = new Date("2026-01-01T08:00:00.000Z");

    mockPrisma.lease.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: "lease-90d-nonmidnight",
          // Exact Day 90 with a non-midnight UTC timestamp (13:47:00Z)
          endDate: new Date("2026-04-01T13:47:00.000Z"),
          tenant: {
            id: "ten-90",
            name: "Tenant 90",
            email: "ten90@example.com",
            workspaceId: "ws-1",
          },
          property: { id: "p-1", name: "Court A", ownerId: null, owner: null },
          unit: null,
        },
        {
          id: "lease-60d",
          endDate: new Date("2026-02-25T00:00:00.000Z"), // 55 days -> 60D
          tenant: {
            id: "ten-60",
            name: "Tenant 60",
            email: "ten60@example.com",
            workspaceId: "ws-1",
          },
          property: { id: "p-1", name: "Court A", ownerId: null, owner: null },
          unit: null,
        },
        {
          id: "lease-14d",
          endDate: new Date("2026-01-13T00:00:00.000Z"), // 12 days -> 14D
          tenant: {
            id: "ten-14",
            name: "Tenant 14",
            email: "ten14@example.com",
            workspaceId: "ws-1",
          },
          property: { id: "p-1", name: "Court A", ownerId: null, owner: null },
          unit: null,
        },
      ]);

    mockPrisma.workspaceMember.findMany.mockResolvedValueOnce([
      {
        userId: "mgr-1",
        user: { id: "mgr-1", name: "Manager", email: "mgr@example.com" },
      },
    ]);
    mockPrisma.user.findFirst
      .mockResolvedValueOnce({
        id: "u-90",
        name: "Tenant 90",
        email: "ten90@example.com",
      })
      .mockResolvedValueOnce({
        id: "u-60",
        name: "Tenant 60",
        email: "ten60@example.com",
      })
      .mockResolvedValueOnce({
        id: "u-14",
        name: "Tenant 14",
        email: "ten14@example.com",
      });

    const summary = await reconcileLeaseExpiries({ referenceDate: refDate });

    expect(summary.byMilestone["90D"]).toBe(1);
    expect(summary.byMilestone["60D"]).toBe(1);
    expect(summary.byMilestone["14D"]).toBe(1);
    // 3 leases * (tenant + manager) = 6 emails
    expect(summary.emailsSent).toBe(6);
    expect(summary.remindersCreated).toBe(6);
  });

  it("emails unregistered tenants with synthetic email:<lower> dedupe key (skipping Notification) and matches case-mismatched registered tenants", async () => {
    const refDate = new Date("2026-06-01T10:00:00.000Z");

    mockPrisma.lease.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: "lease-unreg",
          endDate: new Date("2026-06-20T00:00:00.000Z"), // 19d -> 30D
          tenant: {
            id: "tenant-unreg-id",
            name: "Unregistered Musa",
            email: "  Musa.Unreg@Example.COM ",
            workspaceId: "ws-1",
          },
          property: { id: "p-1", name: "Palm View", ownerId: null, owner: null },
          unit: { id: "u-1", unitNumber: "3A", status: "OCCUPIED" },
        },
        {
          id: "lease-case",
          endDate: new Date("2026-06-20T00:00:00.000Z"), // 19d -> 30D
          tenant: {
            id: "tenant-case-id",
            name: "Case Mismatch Chidi",
            email: "Chidi@Example.COM",
            workspaceId: "ws-1",
          },
          property: { id: "p-1", name: "Palm View", ownerId: null, owner: null },
          unit: { id: "u-2", unitNumber: "3B", status: "OCCUPIED" },
        },
      ]);

    mockPrisma.workspaceMember.findMany.mockResolvedValueOnce([]);
    // 1st tenant has NO User row; 2nd tenant resolves via case-insensitive lookup
    mockPrisma.user.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: "user-chidi",
        name: "Case Mismatch Chidi",
        email: "chidi@example.com",
      });

    const summary = await reconcileLeaseExpiries({ referenceDate: refDate });

    // Verify case-insensitive + ID lookup query
    expect(mockPrisma.user.findFirst).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: {
          OR: [
            { id: "tenant-unreg-id" },
            { email: { equals: "Musa.Unreg@Example.COM", mode: "insensitive" } },
          ],
        },
      }),
    );

    // Unregistered tenant received email + synthetic dedupe row, NO Notification
    expect(mockSendEmail).toHaveBeenCalledWith(
      "Musa.Unreg@Example.COM",
      expect.stringContaining("Palm View (Unit 3A)"),
      expect.stringContaining("/download"),
      expect.stringContaining("/download"),
    );
    expect(mockPrisma.leaseExpiryReminder.create).toHaveBeenCalledWith({
      data: {
        leaseId: "lease-unreg",
        milestone: "30D",
        recipientUserId: "email:musa.unreg@example.com",
      },
    });
    // Registered case-mismatched tenant received both email and Notification
    expect(mockPrisma.notification.create).toHaveBeenCalledTimes(1);
    expect(mockPrisma.notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ userId: "user-chidi" }),
      }),
    );
    expect(summary.emailsSent).toBe(2);
    expect(summary.remindersCreated).toBe(2);
  });

  it("defers LeaseExpiryReminder on transient email failure so retry sends email without duplicating in-app notification", async () => {
    const refDate = new Date("2026-06-01T10:00:00.000Z");
    const lease = {
      id: "lease-retry",
      endDate: new Date("2026-06-08T00:00:00.000Z"), // 7D
      tenant: {
        id: "ten-retry",
        name: "Retry Tenant",
        email: "retry@example.com",
        workspaceId: "ws-1",
      },
      property: { id: "p-1", name: "Sunrise Estate", ownerId: null, owner: null },
      unit: null,
    };

    // Run 1: SMTP fails transiently
    mockPrisma.lease.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([lease]);
    mockPrisma.workspaceMember.findMany.mockResolvedValueOnce([]);
    mockPrisma.user.findFirst.mockResolvedValueOnce({
      id: "user-retry",
      name: "Retry Tenant",
      email: "retry@example.com",
    });
    mockSendEmail.mockRejectedValueOnce(new Error("SMTP timeout"));

    const run1 = await reconcileLeaseExpiries({ referenceDate: refDate });
    expect(run1.emailsSent).toBe(0);
    // Dedupe record NOT written when email failed
    expect(run1.remindersCreated).toBe(0);
    expect(mockPrisma.leaseExpiryReminder.create).not.toHaveBeenCalled();
    // Registered tenant still gets immediate in-app notification
    expect(mockPrisma.notification.create).toHaveBeenCalledTimes(1);

    // Run 2: SMTP recovers; existing in-app notification found -> email sends + dedupe recorded + no duplicate notification
    vi.clearAllMocks();
    mockPrisma.lease.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([lease]);
    mockPrisma.workspaceMember.findMany.mockResolvedValueOnce([]);
    mockPrisma.user.findFirst.mockResolvedValueOnce({
      id: "user-retry",
      name: "Retry Tenant",
      email: "retry@example.com",
    });
    mockPrisma.leaseExpiryReminder.findUnique.mockResolvedValueOnce(null);
    mockPrisma.leaseExpiryReminder.create.mockResolvedValueOnce({ id: "rem-ok" });
    mockPrisma.notification.findFirst.mockResolvedValueOnce({
      id: "existing-in-app-notif",
    });
    mockSendEmail.mockResolvedValueOnce(undefined);

    const run2 = await reconcileLeaseExpiries({ referenceDate: refDate });
    expect(run2.emailsSent).toBe(1);
    expect(run2.remindersCreated).toBe(1);
    expect(mockPrisma.leaseExpiryReminder.create).toHaveBeenCalledTimes(1);
    expect(mockPrisma.notification.create).not.toHaveBeenCalled();
  });

  it("handles concurrent Prisma P2002 unique constraint errors cleanly without aborting remaining recipients", async () => {
    const refDate = new Date("2026-06-01T10:00:00.000Z");

    mockPrisma.lease.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: "lease-race",
          endDate: new Date("2026-06-08T00:00:00.000Z"), // 7D
          tenant: {
            id: "ten-race",
            name: "Race Tenant",
            email: "race@example.com",
            workspaceId: "ws-1",
          },
          property: {
            id: "p-1",
            name: "Harbor View",
            ownerId: "ll-race",
            owner: {
              id: "ll-race",
              name: "Landlord",
              email: "ll@example.com",
            },
          },
          unit: null,
        },
      ]);

    mockPrisma.workspaceMember.findMany.mockResolvedValueOnce([]);
    mockPrisma.user.findFirst.mockResolvedValueOnce({
      id: "user-race",
      name: "Race Tenant",
      email: "race@example.com",
    });

    const p2002Error = Object.assign(new Error("Unique constraint failed"), {
      code: "P2002",
    });
    mockPrisma.leaseExpiryReminder.create
      .mockRejectedValueOnce(p2002Error) // Tenant raced with concurrent worker
      .mockResolvedValueOnce({ id: "rem-ll" }); // Landlord succeeds

    const summary = await reconcileLeaseExpiries({ referenceDate: refDate });

    // Loop did NOT abort: landlord reminder and notification still succeeded
    expect(summary.remindersCreated).toBe(1);
    expect(mockPrisma.notification.create).toHaveBeenCalledTimes(1);
    expect(mockPrisma.notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ userId: "ll-race" }),
      }),
    );
  });

  it("skips duplicate reminders when LeaseExpiryReminder already exists", async () => {
    const refDate = new Date("2026-12-30T10:00:00.000Z");

    mockPrisma.lease.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: "lease-2",
          endDate: new Date("2026-12-31T00:00:00.000Z"),
          tenant: {
            id: "tenant-2",
            name: "Jane Doe",
            email: "jane@example.com",
            workspaceId: "ws-1",
          },
          property: {
            id: "prop-1",
            name: "Palm Court",
            ownerId: "landlord-1",
            owner: {
              id: "landlord-1",
              name: "Owner",
              email: "owner@example.com",
            },
          },
          unit: null,
        },
      ]);

    mockPrisma.workspaceMember.findMany.mockResolvedValueOnce([
      {
        userId: "manager-1",
        user: {
          id: "manager-1",
          name: "Manager One",
          email: "manager@example.com",
        },
      },
    ]);
    mockPrisma.user.findFirst.mockResolvedValueOnce({
      id: "tenant-user-2",
      name: "Jane Doe",
      email: "jane@example.com",
    });
    mockPrisma.leaseExpiryReminder.findUnique.mockResolvedValue({
      id: "already-sent",
    });

    const summary = await reconcileLeaseExpiries({ referenceDate: refDate });
    expect(summary.remindersCreated).toBe(0);
    expect(summary.emailsSent).toBe(0);
    expect(mockPrisma.notification.create).not.toHaveBeenCalled();
    expect(mockSendEmail).not.toHaveBeenCalled();
  });
});
