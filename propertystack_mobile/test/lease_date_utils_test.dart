import 'package:flutter_test/flutter_test.dart';
import 'package:propertystack_mobile/core/utils/lease_date_utils.dart';

void main() {
  group('calendarDaysRemaining & formatLeaseCountdown', () {
    test('returns 1 day left on Dec 30 10:45 AM for Dec 31 midnight', () {
      final endDate = DateTime(2026, 12, 31);
      final now = DateTime(2026, 12, 30, 10, 45);
      expect(calendarDaysRemaining(endDate, now: now), 1);
      expect(formatLeaseCountdown(endDate, now: now), '1 day left');
    });

    test('returns Expires today on Dec 31 at any hour', () {
      final endDate = DateTime(2026, 12, 31);
      expect(
        formatLeaseCountdown(endDate, now: DateTime(2026, 12, 31, 0, 5)),
        'Expires today',
      );
      expect(
        formatLeaseCountdown(endDate, now: DateTime(2026, 12, 31, 23, 55)),
        'Expires today',
      );
    });

    test('returns Expired labels for past dates', () {
      final endDate = DateTime(2026, 12, 31);
      expect(
        formatLeaseCountdown(endDate, now: DateTime(2027, 1, 1, 12, 0)),
        'Expired 1 day ago',
      );
      expect(
        formatLeaseCountdown(endDate, now: DateTime(2027, 1, 5, 8, 30)),
        'Expired 5 days ago',
      );
    });

    test('returns accurate countdowns at 30 and 90 days out', () {
      final now = DateTime(2026, 10, 1, 14, 0);
      expect(
        calendarDaysRemaining(DateTime(2026, 10, 31), now: now),
        30,
      );
      expect(
        formatLeaseCountdown(DateTime(2026, 10, 31), now: now),
        '30 days left',
      );
      expect(
        calendarDaysRemaining(DateTime(2026, 12, 30), now: now),
        90,
      );
    });
  });
}
