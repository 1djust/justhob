const MS_PER_DAY = 86_400_000;

function toDate(value: string | Date): Date {
  return value instanceof Date ? value : new Date(value);
}

/**
 * Computes whole calendar days from referenceDate to endDate using UTC midnight.
 * Prevents time-of-day truncation where Dec 30 10:45 AM -> Dec 31 00:00 AM returns 0.
 */
export function calendarDaysRemaining(
  endDate: string | Date,
  referenceDate: Date = new Date(),
): number {
  const end = toDate(endDate);
  const endUtc = Date.UTC(
    end.getUTCFullYear(),
    end.getUTCMonth(),
    end.getUTCDate(),
  );
  const refUtc = Date.UTC(
    referenceDate.getUTCFullYear(),
    referenceDate.getUTCMonth(),
    referenceDate.getUTCDate(),
  );
  return Math.round((endUtc - refUtc) / MS_PER_DAY);
}

/**
 * Human-readable countdown label for lease expiry dates.
 */
export function formatLeaseCountdown(
  endDate: string | Date,
  referenceDate: Date = new Date(),
): string {
  const days = calendarDaysRemaining(endDate, referenceDate);
  if (days < -1) return `Expired ${Math.abs(days)} days ago`;
  if (days === -1) return "Expired 1 day ago";
  if (days === 0) return "Expires today";
  if (days === 1) return "1 day left";
  return `${days} days left`;
}
