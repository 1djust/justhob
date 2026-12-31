import 'package:flutter_test/flutter_test.dart';
import 'package:propertystack_mobile/core/utils/lease_date_utils.dart';
import 'package:propertystack_mobile/shared/domain/lease.dart';
import 'package:propertystack_mobile/shared/domain/lease_unit.dart';
import 'package:propertystack_mobile/shared/domain/property.dart';

void main() {
  group('calendarDaysRemaining & formatLeaseCountdown (UTC parity)', () {
    test('returns 1 day left on Dec 30 10:45 UTC for Dec 31 midnight UTC', () {
      final endDate = DateTime.utc(2026, 12, 31);
      final now = DateTime.utc(2026, 12, 30, 10, 45);
      expect(calendarDaysRemaining(endDate, now: now), 1);
      expect(formatLeaseCountdown(endDate, now: now), '1 day left');
    });

    test('prevents ±1d drift around WAT midnight (23:30 UTC == 00:30 WAT next day)', () {
      final endDate = DateTime.parse('2026-12-31T00:00:00.000Z');
      // 2026-12-30T23:30:00Z is 2026-12-31 00:30 in WAT (UTC+1).
      // Converting via .toLocal() simulates a local DateTime.now() on a WAT device.
      final nowAtWatMidnight = DateTime.utc(2026, 12, 30, 23, 30).toLocal();
      expect(calendarDaysRemaining(endDate, now: nowAtWatMidnight), 1);
      expect(formatLeaseCountdown(endDate, now: nowAtWatMidnight), '1 day left');
    });

    test('returns Expires today on Dec 31 UTC at any hour', () {
      final endDate = DateTime.utc(2026, 12, 31);
      expect(
        formatLeaseCountdown(endDate, now: DateTime.utc(2026, 12, 31, 0, 5)),
        'Expires today',
      );
      expect(
        formatLeaseCountdown(endDate, now: DateTime.utc(2026, 12, 31, 23, 55)),
        'Expires today',
      );
    });

    test('returns Expired labels for past UTC dates', () {
      final endDate = DateTime.utc(2026, 12, 31);
      expect(
        formatLeaseCountdown(endDate, now: DateTime.utc(2027, 1, 1, 12, 0)),
        'Expired 1 day ago',
      );
      expect(
        formatLeaseCountdown(endDate, now: DateTime.utc(2027, 1, 5, 8, 30)),
        'Expired 5 days ago',
      );
    });

    test('returns accurate countdowns at 30 and 90 days out in UTC', () {
      final now = DateTime.utc(2026, 10, 1, 14, 0);
      expect(
        calendarDaysRemaining(DateTime.utc(2026, 10, 31), now: now),
        30,
      );
      expect(
        formatLeaseCountdown(DateTime.utc(2026, 10, 31), now: now),
        '30 days left',
      );
      expect(
        calendarDaysRemaining(DateTime.utc(2026, 12, 30), now: now),
        90,
      );
    });
  });

  group('classifyLeaseExpiryStage & sortLeasesByUrgency', () {
    final now = DateTime.utc(2026, 12, 31, 12, 0);

    Lease makeLease({
      required String id,
      required String status,
      required DateTime? endDate,
      String? unitNumber,
    }) {
      return Lease(
        id: id,
        tenantId: 'ten-1',
        propertyId: 'prop-1',
        startDate: DateTime.utc(2025, 1, 1),
        endDate: endDate,
        yearlyRent: 1200000,
        status: status,
        property: const Property(
          id: 'prop-1',
          name: 'Dev Heights',
          address: '10 Marina Way',
        ),
        unit: unitNumber != null
            ? LeaseUnit(id: 'u-$id', unitNumber: unitNumber, status: 'OCCUPIED')
            : null,
      );
    }

    test('classifies all 3 stages plus healthy accurately', () {
      expect(
        classifyLeaseExpiryStage(
          makeLease(id: '1', status: 'EXPIRED', endDate: DateTime.utc(2026, 12, 26)),
          now: now,
        ),
        LeaseExpiryStage.expiredHoldover,
      );
      expect(
        classifyLeaseExpiryStage(
          makeLease(id: '2', status: 'ACTIVE', endDate: DateTime.utc(2026, 12, 30)),
          now: now,
        ),
        LeaseExpiryStage.expiredHoldover,
      );
      expect(
        classifyLeaseExpiryStage(
          makeLease(id: '3', status: 'PENDING_RENEWAL', endDate: DateTime.utc(2027, 1, 12)),
          now: now,
        ),
        LeaseExpiryStage.urgent30d,
      );
      expect(
        classifyLeaseExpiryStage(
          makeLease(id: '4', status: 'ACTIVE', endDate: DateTime.utc(2027, 2, 24)),
          now: now,
        ),
        LeaseExpiryStage.upcoming90d,
      );
      expect(
        classifyLeaseExpiryStage(
          makeLease(id: '5', status: 'ACTIVE', endDate: DateTime.utc(2027, 12, 31)),
          now: now,
        ),
        LeaseExpiryStage.healthy,
      );
    });

    test('sorts multi-lease list with EXPIRED first, then soonest endDate ASC', () {
      final flat1A = makeLease(
        id: '1a',
        status: 'ACTIVE',
        endDate: DateTime.utc(2027, 12, 31),
        unitNumber: 'Flat 1A',
      );
      final flat2A = makeLease(
        id: '2a',
        status: 'ACTIVE',
        endDate: DateTime.utc(2027, 2, 24),
        unitNumber: 'Flat 2A',
      );
      final flat2B = makeLease(
        id: '2b',
        status: 'PENDING_RENEWAL',
        endDate: DateTime.utc(2027, 1, 12),
        unitNumber: 'Flat 2B',
      );
      final flat2C = makeLease(
        id: '2c',
        status: 'EXPIRED',
        endDate: DateTime.utc(2026, 12, 26),
        unitNumber: 'Flat 2C',
      );

      final sorted = sortLeasesByUrgency(
        [flat1A, flat2A, flat2B, flat2C],
        now: now,
      );

      expect(sorted.map((l) => l.id).toList(), ['2c', '2b', '2a', '1a']);
      expect(formatLeasePropertyLabel(flat2C), 'Dev Heights · Flat 2C');
    });

    test('Lease.fromJson parses optional unit payload safely', () {
      final withUnit = Lease.fromJson({
        'id': 'lease-u1',
        'tenantId': 't-1',
        'propertyId': 'p-1',
        'startDate': '2026-01-01T00:00:00.000Z',
        'endDate': '2026-12-31T00:00:00.000Z',
        'yearlyRent': 1500000,
        'status': 'ACTIVE',
        'unit': {
          'id': 'unit-1',
          'unitNumber': 'Flat 2B',
          'type': '2 Bedroom',
          'status': 'OCCUPIED',
        },
      });
      expect(withUnit.unit?.unitNumber, 'Flat 2B');
      expect(withUnit.unit?.status, 'OCCUPIED');

      final withoutUnit = Lease.fromJson({
        'id': 'lease-u2',
        'tenantId': 't-1',
        'propertyId': 'p-1',
        'startDate': '2026-01-01T00:00:00.000Z',
        'yearlyRent': 1500000,
        'status': 'ACTIVE',
      });
      expect(withoutUnit.unit, isNull);
    });
  });
}
