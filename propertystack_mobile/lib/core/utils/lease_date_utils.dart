/// Computes whole calendar days remaining from [now] (local calendar date)
/// to [endDate] (calendar date), avoiding time-of-day truncation bugs where
/// Dec 30 10:45 AM -> Dec 31 00:00 AM returns 0 instead of 1.
int calendarDaysRemaining(DateTime endDate, {DateTime? now}) {
  final ref = now ?? DateTime.now();
  final endUtc = DateTime.utc(endDate.year, endDate.month, endDate.day);
  final refUtc = DateTime.utc(ref.year, ref.month, ref.day);
  return endUtc.difference(refUtc).inDays;
}

/// Formats a human-readable countdown string for a lease expiry date.
String formatLeaseCountdown(DateTime endDate, {DateTime? now}) {
  final days = calendarDaysRemaining(endDate, now: now);
  if (days < -1) return 'Expired ${days.abs()} days ago';
  if (days == -1) return 'Expired 1 day ago';
  if (days == 0) return 'Expires today';
  if (days == 1) return '1 day left';
  return '$days days left';
}
