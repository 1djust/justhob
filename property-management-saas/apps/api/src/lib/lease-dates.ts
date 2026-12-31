const MS_PER_DAY = 86_400_000;

/**
 * Returns UTC midnight (00:00:00.000Z) for the calendar date of the provided Date.
 */
export function startOfUtcDay(date: Date = new Date()): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}

/**
 * Adds whole UTC calendar days to a Date without local timezone drift.
 */
export function addUtcDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * MS_PER_DAY);
}

/**
 * Computes whole calendar days from referenceDate to endDate using UTC midnight.
 * Prevents time-of-day truncation bugs where Dec 30 10:45 AM -> Dec 31 00:00 AM yields 0.
 */
export function calendarDaysRemaining(
  endDate: Date,
  referenceDate: Date = new Date(),
): number {
  const endUtc = Date.UTC(
    endDate.getUTCFullYear(),
    endDate.getUTCMonth(),
    endDate.getUTCDate(),
  );
  const refUtc = Date.UTC(
    referenceDate.getUTCFullYear(),
    referenceDate.getUTCMonth(),
    referenceDate.getUTCDate(),
  );
  return Math.round((endUtc - refUtc) / MS_PER_DAY);
}

/**
 * Resolves the status a lease should return to when a pending renewal offer is declined.
 * Holdover past-due leases stay EXPIRED instead of flipping back to ACTIVE.
 */
export function resolveRestoredLeaseStatus(
  endDate: Date | null | undefined,
  referenceDate: Date = new Date(),
): "ACTIVE" | "EXPIRED" {
  if (endDate && calendarDaysRemaining(endDate, referenceDate) < 0) {
    return "EXPIRED";
  }
  return "ACTIVE";
}

/**
 * Human-readable countdown label for lease expiry.
 */
export function formatLeaseCountdown(
  endDate: Date,
  referenceDate: Date = new Date(),
): string {
  const days = calendarDaysRemaining(endDate, referenceDate);
  if (days < -1) return `Expired ${Math.abs(days)} days ago`;
  if (days === -1) return "Expired 1 day ago";
  if (days === 0) return "Expires today";
  if (days === 1) return "1 day left";
  return `${days} days left`;
}

const NON_ACTIVE_LEASE_ORDER: Record<string, number> = {
  PENDING_SIGNATURE: 2,
  PENDING_LEGAL_UPLOAD: 3,
  PENDING_LEGAL_VERIFICATION: 4,
  REJECTED: 5,
};

function toValidDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function getLeaseUrgencyTier(
  lease: { status: string; endDate: Date | string | null },
  referenceDate: Date,
): number {
  const end = toValidDate(lease.endDate);
  const isHoldover =
    lease.status === "EXPIRED" ||
    ((lease.status === "ACTIVE" || lease.status === "PENDING_RENEWAL") &&
      end !== null &&
      calendarDaysRemaining(end, referenceDate) < 0);

  if (isHoldover) return 0;
  if (lease.status === "ACTIVE" || lease.status === "PENDING_RENEWAL") {
    return 1;
  }
  return NON_ACTIVE_LEASE_ORDER[lease.status] ?? 9;
}

/**
 * Sorts a tenant's leases by expiry urgency so multi-lease tenants always see
 * their most urgent lease first:
 * 1. Expired / holdover leases (oldest endDate first, nulls last)
 * 2. ACTIVE and PENDING_RENEWAL leases (soonest endDate ASC, nulls last)
 * 3. Other pending/onboarding statuses (workflow order, then soonest endDate ASC)
 */
export function sortLeasesByUrgency<
  T extends { status: string; endDate: Date | string | null },
>(leases: readonly T[], referenceDate: Date = new Date()): T[] {
  return [...leases].sort((a, b) => {
    const tierDiff =
      getLeaseUrgencyTier(a, referenceDate) -
      getLeaseUrgencyTier(b, referenceDate);
    if (tierDiff !== 0) return tierDiff;

    const endA = toValidDate(a.endDate);
    const endB = toValidDate(b.endDate);
    if (endA && endB) return endA.getTime() - endB.getTime();
    if (endA) return -1;
    if (endB) return 1;
    return 0;
  });
}
