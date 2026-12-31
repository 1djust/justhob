import '../../shared/domain/lease.dart';

/// 3-stage tenant lease expiry urgency bucket matching backend/web lifecycle.
enum LeaseExpiryStage {
  expiredHoldover,
  urgent30d,
  upcoming90d,
  healthy,
}

/// Computes whole calendar days remaining from [now] (UTC calendar date)
/// to [endDate] (UTC calendar date), matching `apps/api/src/lib/lease-dates.ts`
/// and `apps/web/src/lib/lease-dates.ts` so there is zero ±1d timezone drift
/// around midnight in non-UTC timezones such as WAT (UTC+1).
int calendarDaysRemaining(DateTime endDate, {DateTime? now}) {
  final endUtc = endDate.toUtc();
  final refUtc = (now ?? DateTime.now()).toUtc();
  final endDay = DateTime.utc(endUtc.year, endUtc.month, endUtc.day);
  final refDay = DateTime.utc(refUtc.year, refUtc.month, refUtc.day);
  return endDay.difference(refDay).inDays;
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

/// Classifies a [Lease] into its 3-stage tenant expiry urgency bucket.
LeaseExpiryStage classifyLeaseExpiryStage(Lease lease, {DateTime? now}) {
  final status = lease.status.toUpperCase();
  if (status == 'EXPIRED') {
    return LeaseExpiryStage.expiredHoldover;
  }
  if (status != 'ACTIVE' && status != 'PENDING_RENEWAL') {
    return LeaseExpiryStage.healthy;
  }
  final endDate = lease.endDate;
  if (endDate == null) {
    return LeaseExpiryStage.healthy;
  }
  final days = calendarDaysRemaining(endDate, now: now);
  if (days < 0) return LeaseExpiryStage.expiredHoldover;
  if (days <= 30) return LeaseExpiryStage.urgent30d;
  if (days <= 90) return LeaseExpiryStage.upcoming90d;
  return LeaseExpiryStage.healthy;
}

/// Returns a display label combining property name and unit number when present.
String formatLeasePropertyLabel(Lease lease) {
  final propertyName = lease.property?.name.trim() ?? '';
  final unitNumber = lease.unit?.unitNumber?.trim() ?? '';
  if (propertyName.isNotEmpty && unitNumber.isNotEmpty) {
    return '$propertyName · $unitNumber';
  }
  if (propertyName.isNotEmpty) return propertyName;
  if (unitNumber.isNotEmpty) return unitNumber;
  return 'Assigned Property';
}

/// Sorts tenant leases by urgency (defensive parity with backend):
/// 1. Holdover EXPIRED leases first (oldest endDate first)
/// 2. ACTIVE / PENDING_RENEWAL leases next (soonest endDate first, nulls last)
/// 3. Pending onboarding/signature leases
/// 4. Rejected / closed leases last
List<Lease> sortLeasesByUrgency(List<Lease> leases, {DateTime? now}) {
  if (leases.length <= 1) return List<Lease>.from(leases);

  int urgencyRank(Lease lease) {
    final status = lease.status.toUpperCase();
    final isExpired = status == 'EXPIRED' ||
        ((status == 'ACTIVE' || status == 'PENDING_RENEWAL') &&
            lease.endDate != null &&
            calendarDaysRemaining(lease.endDate!, now: now) < 0);
    if (isExpired) return 0;
    if (status == 'ACTIVE' || status == 'PENDING_RENEWAL') return 1;
    if (status == 'PENDING_SIGNATURE' ||
        status == 'PENDING_LEGAL_UPLOAD' ||
        status == 'PENDING_LEGAL_VERIFICATION') {
      return 2;
    }
    if (status == 'REJECTED') return 3;
    return 4;
  }

  final sorted = List<Lease>.from(leases);
  sorted.sort((a, b) {
    final rankDiff = urgencyRank(a).compareTo(urgencyRank(b));
    if (rankDiff != 0) return rankDiff;
    final aEnd = a.endDate?.toUtc();
    final bEnd = b.endDate?.toUtc();
    if (aEnd == null && bEnd == null) return 0;
    if (aEnd == null) return 1;
    if (bEnd == null) return -1;
    return aEnd.compareTo(bEnd);
  });
  return sorted;
}
