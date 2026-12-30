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
