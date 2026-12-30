import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';
import 'package:propertystack_mobile/features/auth/domain/user.dart';
import 'package:propertystack_mobile/features/auth/domain/workspace.dart';
import 'package:propertystack_mobile/features/auth/presentation/auth_notifier.dart';
import 'package:propertystack_mobile/features/tenants/domain/tenant_profile_model.dart';
import 'package:propertystack_mobile/features/tenants/presentation/tenant_detail_screen.dart';
import 'package:propertystack_mobile/features/tenants/presentation/tenants_notifier.dart';

class _StubAuthNotifier extends StateNotifier<AsyncValue<User?>>
    implements AuthNotifier {
  _StubAuthNotifier(super.initialState);

  @override
  String? lastError;
  @override
  Future<void> checkAuth() async {}
  @override
  Future<void> refreshUserSilently() async {}
  @override
  Future<void> login(String email, String password) async {}
  @override
  void setUser(User? user) => state = AsyncValue.data(user);
  @override
  Future<void> logout() async => state = const AsyncValue.data(null);
  @override
  Future<bool> changePassword(
    String newPassword, {
    String? currentPassword,
  }) async =>
      false;
  @override
  Future<void> resetPassword(String email) async {}
  @override
  Future<bool> updateProfile({
    String? name,
    String? bankCode,
    String? accountNumber,
    String? accountName,
  }) async =>
      true;
}

User _makeUser({required String id, required String role}) {
  return User(
    id: id,
    email: '$id@test.com',
    name: role == 'PROPERTY_MANAGER' ? 'Manager User' : 'Landlord User',
    role: role,
    globalRole: role,
    workspaces: [
      WorkspaceMember(
        id: 'wm-1',
        role: role,
        workspaceId: 'ws-1',
        workspace: const Workspace(id: 'ws-1', name: 'Test Workspace'),
      ),
    ],
  );
}

TenantProfileModel _buildProfile({
  required String ownerId,
  String leaseStatus = 'EXPIRED',
  String offerStatus = 'PENDING_LANDLORD_APPROVAL',
  bool requireApproval = true,
}) {
  final endDate = leaseStatus == 'EXPIRED'
      ? DateTime.now().subtract(const Duration(days: 7))
      : DateTime.now().add(const Duration(days: 20));
  final endIso =
      '${endDate.year.toString().padLeft(4, '0')}-${endDate.month.toString().padLeft(2, '0')}-${endDate.day.toString().padLeft(2, '0')}T00:00:00.000Z';

  return TenantProfileModel.fromJson({
    'id': 'tenant-abcdef-1234',
    'name': 'Amaka Okafor',
    'email': 'amaka@test.com',
    'phone': '08012345678',
    'status': leaseStatus,
    'accountStatus': 'ACTIVE',
    'inviteAccepted': true,
    'allowPartialPayments': true,
    'workspace': {
      'requireLandlordRenewalApproval': requireApproval,
      'allowPartialPayments': true,
    },
    'leases': [
      {
        'id': 'lease-primary',
        'status': leaseStatus,
        'startDate': '2025-01-01T00:00:00.000Z',
        'endDate': endIso,
        'yearlyRent': 1500000,
        'renewedToLeaseId': null,
        'property': {
          'id': 'prop-1',
          'name': 'Palm Court',
          'address': '14 Marina Road',
          'ownerId': ownerId,
        },
        'unit': {
          'id': 'unit-1',
          'unitNumber': '2A',
          'type': '2-Bed',
          'status': 'OCCUPIED',
        },
        'payments': [
          {
            'id': 'pay-1',
            'amount': 1500000,
            'amountPaid': 1000000,
            'dueDate': '2025-01-01T00:00:00.000Z',
            'status': 'PARTIALLY_PAID',
          },
          {
            'id': 'pay-2',
            'amount': 500000,
            'amountPaid': 500000,
            'dueDate': '2026-01-01T00:00:00.000Z',
            'status': 'PAID',
          },
        ],
        'renewalOffers': [
          {
            'id': 'offer-1',
            'leaseId': 'lease-primary',
            'newRent': 1800000,
            'newStartDate': '2027-01-01T00:00:00.000Z',
            'newEndDate': '2027-12-31T00:00:00.000Z',
            'terms': 'Annual payment upfront',
            'status': offerStatus,
            'sentAt': '2026-12-20T09:00:00.000Z',
          },
        ],
      },
    ],
    'maintenanceRequests': [
      {
        'id': 'req-1',
        'description': 'Kitchen tap leaking',
        'status': 'IN_PROGRESS',
        'priority': 'HIGH',
        'createdAt': '2026-12-15T10:00:00.000Z',
        'property': {'id': 'prop-1', 'name': 'Palm Court'},
      },
    ],
  });
}

void main() {
  group('TenantProfileModel.fromJson & helpers', () {
    test('parses nested workspace, leases, payments, renewalOffers, and maintenanceRequests', () {
      final profile = _buildProfile(ownerId: 'll-owner');

      expect(profile.id, 'tenant-abcdef-1234');
      expect(profile.shortId, 'TENANT');
      expect(profile.workspaceSettings.requireLandlordRenewalApproval, isTrue);
      expect(profile.primaryLease?.id, 'lease-primary');
      expect(profile.primaryLease?.property.ownerId, 'll-owner');
      expect(profile.primaryLease?.isHoldoverExpired, isTrue);
      expect(profile.primaryLease?.latestOffer?.newRent, 1800000.0);
      expect(profile.totalPaid, 1500000.0);
      expect(profile.totalOutstanding, 500000.0);
      expect(profile.maintenanceRequests, hasLength(1));
      expect(profile.maintenanceRequests.first.propertyName, 'Palm Court');
    });

    test('prioritizes ACTIVE > PENDING_RENEWAL > holdover EXPIRED > superseded/vacated', () {
      final profile = TenantProfileModel.fromJson({
        'id': 't1',
        'name': 'Priority Check',
        'inviteAccepted': true,
        'accountStatus': 'ACTIVE',
        'leases': [
          {
            'id': 'l-superseded',
            'status': 'EXPIRED',
            'renewedToLeaseId': 'l-next',
            'unit': {'id': 'u1', 'unitNumber': '1', 'status': 'OCCUPIED'},
          },
          {
            'id': 'l-vacated',
            'status': 'EXPIRED',
            'renewedToLeaseId': null,
            'unit': {'id': 'u2', 'unitNumber': '2', 'status': 'VACANT'},
          },
          {
            'id': 'l-holdover',
            'status': 'EXPIRED',
            'renewedToLeaseId': null,
            'unit': {'id': 'u3', 'unitNumber': '3', 'status': 'OCCUPIED'},
          },
          {
            'id': 'l-pending',
            'status': 'PENDING_RENEWAL',
          },
          {
            'id': 'l-active',
            'status': 'ACTIVE',
          },
        ],
      });

      expect(profile.primaryLease?.id, 'l-active');

      final noActive = TenantProfileModel.fromJson({
        'id': 't2',
        'name': 'No Active',
        'inviteAccepted': true,
        'accountStatus': 'ACTIVE',
        'leases': [
          {
            'id': 'l-vacated',
            'status': 'EXPIRED',
            'renewedToLeaseId': null,
            'unit': {'id': 'u2', 'unitNumber': '2', 'status': 'VACANT'},
          },
          {
            'id': 'l-holdover',
            'status': 'EXPIRED',
            'renewedToLeaseId': null,
            'unit': {'id': 'u3', 'unitNumber': '3', 'status': 'OCCUPIED'},
          },
          {
            'id': 'l-pending',
            'status': 'PENDING_RENEWAL',
          },
        ],
      });
      expect(noActive.primaryLease?.id, 'l-pending');

      final holdoverOnly = TenantProfileModel.fromJson({
        'id': 't3',
        'name': 'Holdover Only',
        'inviteAccepted': true,
        'accountStatus': 'ACTIVE',
        'leases': [
          {
            'id': 'l-superseded',
            'status': 'EXPIRED',
            'renewedToLeaseId': 'l-other',
            'unit': {'id': 'u1', 'unitNumber': '1', 'status': 'OCCUPIED'},
          },
          {
            'id': 'l-vacated',
            'status': 'EXPIRED',
            'renewedToLeaseId': null,
            'unit': {'id': 'u2', 'unitNumber': '2', 'status': 'VACANT'},
          },
          {
            'id': 'l-holdover',
            'status': 'EXPIRED',
            'renewedToLeaseId': null,
            'unit': {'id': 'u3', 'unitNumber': '3', 'status': 'OCCUPIED'},
          },
        ],
      });
      expect(holdoverOnly.primaryLease?.id, 'l-holdover');
    });
  });

  group('TenantDetailScreen Manager vs Landlord rendering', () {
    testWidgets('Manager sees Renew Lease & End Tenancy (no Landlord Approve/Decline)',
        (tester) async {
      final profile = _buildProfile(
        ownerId: 'll-owner',
        leaseStatus: 'EXPIRED',
        offerStatus: 'LANDLORD_REJECTED',
      );

      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            authStateProvider.overrideWith(
              (_) => _StubAuthNotifier(
                AsyncValue.data(_makeUser(id: 'mgr-1', role: 'PROPERTY_MANAGER')),
              ),
            ),
            tenantProfileProvider('tenant-abcdef-1234')
                .overrideWith((_) async => profile),
          ],
          child: MaterialApp(
            theme: AppTheme.lightTheme,
            home: const TenantDetailScreen(tenantId: 'tenant-abcdef-1234'),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Amaka Okafor'), findsOneWidget);
      expect(find.text('Current Lease & Expiry'), findsOneWidget);
      expect(find.text('Renew Lease'), findsOneWidget);
      expect(find.text('End Tenancy'), findsOneWidget);
      expect(find.text('Approve & Send'), findsNothing);
      expect(find.text('Decline'), findsNothing);

      // Scroll down to verify Payment History & Maintenance sections render
      await tester.scrollUntilVisible(find.text('Payment History'), 200);
      expect(find.text('Payment History'), findsOneWidget);
      await tester.scrollUntilVisible(find.text('Kitchen tap leaking'), 200);
      expect(find.text('Kitchen tap leaking'), findsOneWidget);
    });

    testWidgets('assigned Landlord sees Approve & Send / Decline (no Renew/End Tenancy)',
        (tester) async {
      final profile = _buildProfile(
        ownerId: 'll-owner',
        leaseStatus: 'EXPIRED',
        offerStatus: 'PENDING_LANDLORD_APPROVAL',
      );

      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            authStateProvider.overrideWith(
              (_) => _StubAuthNotifier(
                AsyncValue.data(_makeUser(id: 'll-owner', role: 'LANDLORD')),
              ),
            ),
            tenantProfileProvider('tenant-abcdef-1234')
                .overrideWith((_) async => profile),
          ],
          child: MaterialApp(
            theme: AppTheme.darkTheme,
            home: const TenantDetailScreen(tenantId: 'tenant-abcdef-1234'),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Approve & Send'), findsOneWidget);
      expect(find.text('Decline'), findsOneWidget);
      expect(find.text('Renew Lease'), findsNothing);
      expect(find.text('End Tenancy'), findsNothing);
      expect(tester.takeException(), isNull);
    });

    testWidgets('different Landlord owner cannot see Approve/Decline or Manager actions',
        (tester) async {
      final profile = _buildProfile(
        ownerId: 'll-owner',
        leaseStatus: 'EXPIRED',
        offerStatus: 'PENDING_LANDLORD_APPROVAL',
      );

      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            authStateProvider.overrideWith(
              (_) => _StubAuthNotifier(
                AsyncValue.data(_makeUser(id: 'll-other', role: 'LANDLORD')),
              ),
            ),
            tenantProfileProvider('tenant-abcdef-1234')
                .overrideWith((_) async => profile),
          ],
          child: MaterialApp(
            theme: AppTheme.lightTheme,
            home: const TenantDetailScreen(tenantId: 'tenant-abcdef-1234'),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Approve & Send'), findsNothing);
      expect(find.text('Decline'), findsNothing);
      expect(find.text('Renew Lease'), findsNothing);
      expect(find.text('End Tenancy'), findsNothing);
    });
  });
}
