import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  calendarDaysRemaining,
  formatLeaseCountdown,
  resolveRestoredLeaseStatus,
  startOfUtcDay,
} from "../src/lib/lease-dates";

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
    findUnique: vi.fn(),
  },
  leaseExpiryReminder: {
    findUnique: vi.fn(),
    create: vi.fn(),
  },
  notification: {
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
    expect(formatLeaseCountdown(end, new Date("2027-01-01T12:00:00.000Z"))).toBe(
      "Expired 1 day ago",
    );
    expect(formatLeaseCountdown(end, new Date("2027-01-05T08:00:00.000Z"))).toBe(
      "Expired 5 days ago",
    );
  });

  it("handles negative UTC offsets cleanly via UTC midnight", () => {
    const end = new Date("2026-12-31T00:00:00.000Z");
    const now = new Date("2026-12-30T23:59:59.000Z");
    expect(startOfUtcDay(now).toISOString()).toBe("2026-12-30T00:00:00.000Z");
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
});

describe("resolveExpiryMilestone", () => {
  it("maps days remaining to the expected milestone bucket", () => {
    expect(resolveExpiryMilestone(-1)).toBe("EXPIRED");
    expect(resolveExpiryMilestone(0)).toBe("1D");
    expect(resolveExpiryMilestone(1)).toBe("1D");
    expect(resolveExpiryMilestone(5)).toBe("7D");
    expect(resolveExpiryMilestone(10)).toBe("14D");
    expect(resolveExpiryMilestone(25)).toBe("30D");
    expect(resolveExpiryMilestone(45)).toBe("60D");
    expect(resolveExpiryMilestone(85)).toBe("90D");
    expect(resolveExpiryMilestone(91)).toBeNull();
  });
});

describe("reconcileLeaseExpiries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("transitions past-due ACTIVE leases to EXPIRED and notifies tenant, landlord, and manager idempotently", async () => {
    const refDate = new Date("2027-01-02T10:00:00.000Z");

    mockPrisma.lease.findMany
      // 1st call: past-due ACTIVE leases
      .mockResolvedValueOnce([
        { id: "lease-1", tenant: { workspaceId: "ws-1" } },
      ])
      // 2nd call: leases within 90 days or holdover expired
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
    mockPrisma.user.findUnique.mockResolvedValueOnce({
      id: "tenant-user-1",
      name: "Test Tunde",
      email: "tunde@example.com",
    });
    mockPrisma.leaseExpiryReminder.findUnique.mockResolvedValue(null);
    mockPrisma.leaseExpiryReminder.create.mockResolvedValue({ id: "rem-1" });
    mockPrisma.notification.create.mockImplementation(async ({ data }) => ({
      id: `notif-${data.userId}`,
      ...data,
    }));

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
    mockPrisma.user.findUnique.mockResolvedValueOnce({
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
  });
});
