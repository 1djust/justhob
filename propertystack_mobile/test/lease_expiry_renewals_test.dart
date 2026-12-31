import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';
import 'package:propertystack_mobile/features/auth/domain/user.dart';
import 'package:propertystack_mobile/features/auth/domain/workspace.dart';
import 'package:propertystack_mobile/features/auth/presentation/auth_notifier.dart';
import 'package:propertystack_mobile/features/landlord_home/data/landlord_stats.dart';
import 'package:propertystack_mobile/features/landlord_home/presentation/widgets/more_options_sheet.dart';
import 'package:propertystack_mobile/features/renewals/domain/expiry_pipeline_model.dart';
import 'package:propertystack_mobile/features/renewals/presentation/lease_renewals_screen.dart';
import 'package:propertystack_mobile/features/renewals/presentation/renewals_notifier.dart';
import 'package:propertystack_mobile/features/renewals/presentation/widgets/send_renewal_offer_sheet.dart';
import 'package:propertystack_mobile/features/tenants/domain/tenant_model.dart';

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
  Future<bool> changePassword(String newPassword, {String? currentPassword}) async =>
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

User _makeUser({required String role}) {
  return User(
    id: role == 'PROPERTY_MANAGER' ? 'mgr-1' : 'll-1',
    email: role == 'PROPERTY_MANAGER' ? 'mgr@test.com' : 'll@test.com',
    name: role == 'PROPERTY_MANAGER' ? 'Test Manager' : 'Test Landlord',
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

ExpiryPipelineResponse _buildPipeline({
  required bool requireLandlordApproval,
  required bool forLandlord,
}) {
  final offerPendingApproval = RenewalOfferItem(
    id: 'offer-1',
    leaseId: 'lease-approval',
    newRent: 1500000,
    newStartDate: DateTime.utc(2027, 1, 1),
    newEndDate: DateTime.utc(2027, 12, 31),
    terms: 'Service charge unchanged',
    status: 'PENDING_LANDLORD_APPROVAL',
    sentAt: DateTime.utc(2026, 12, 20),
  );

  final offerDeclined = RenewalOfferItem(
    id: 'offer-2',
    leaseId: 'lease-declined',
    newRent: 1100000,
    newStartDate: DateTime.utc(2027, 1, 1),
    newEndDate: DateTime.utc(2027, 12, 31),
    status: 'LANDLORD_REJECTED',
    sentAt: DateTime.utc(2026, 12, 18),
    landlordRejectionReason: 'Increase rent to 1.4M',
  );

  return ExpiryPipelineResponse(
    requireLandlordRenewalApproval: requireLandlordApproval,
    summary: const ExpiryPipelineSummary(
      expiredHoldover: 1,
      urgent30Days: 1,
      upcoming90Days: 0,
      awaitingLandlordApproval: 1,
      awaitingTenantResponse: 0,
      declined: 1,
      totalActionable: 4,
    ),
    items: [
      ExpiryLeaseItem(
        leaseId: 'lease-approval',
        leaseStatus: 'PENDING_RENEWAL',
        startDate: DateTime.utc(2026, 1, 1),
        endDate: DateTime.utc(2026, 12, 31),
        yearlyRent: 1200000,
        daysRemaining: 1,
        stage: 'AWAITING_LANDLORD_APPROVAL',
        tenantId: 'ten-1',
        tenantName: 'Ada Approval',
        propertyId: 'prop-1',
        propertyName: 'Oak Court',
        propertyAddress: '1 Oak Street',
        unitNumber: 'A1',
        unitStatus: 'OCCUPIED',
        latestOffer: offerPendingApproval,
        canRenew: false,
        canEndTenancy: false,
        canLandlordReview: forLandlord,
      ),
      ExpiryLeaseItem(
        leaseId: 'lease-holdover',
        leaseStatus: 'EXPIRED',
        startDate: DateTime.utc(2025, 1, 1),
        endDate: DateTime.utc(2026, 12, 20),
        yearlyRent: 950000,
        daysRemaining: -10,
        stage: 'EXPIRED_HOLDOVER',
        tenantId: 'ten-2',
        tenantName: 'Bola Holdover',
        propertyId: 'prop-1',
        propertyName: 'Oak Court',
        propertyAddress: '1 Oak Street',
        unitNumber: 'B2',
        unitStatus: 'OCCUPIED',
        latestOffer: null,
        canRenew: !forLandlord,
        canEndTenancy: !forLandlord,
        canLandlordReview: false,
      ),
      ExpiryLeaseItem(
        leaseId: 'lease-urgent',
        leaseStatus: 'ACTIVE',
        startDate: DateTime.utc(2026, 1, 15),
        endDate: DateTime.utc(2027, 1, 15),
        yearlyRent: 1000000,
        daysRemaining: 16,
        stage: 'URGENT_30D',
        tenantId: 'ten-3',
        tenantName: 'Chidi Urgent',
        propertyId: 'prop-2',
        propertyName: 'Pine Plaza',
        propertyAddress: '2 Pine Avenue',
        unitNumber: 'C3',
        unitStatus: 'OCCUPIED',
        latestOffer: null,
        canRenew: !forLandlord,
        canEndTenancy: false,
        canLandlordReview: false,
      ),
      ExpiryLeaseItem(
        leaseId: 'lease-declined',
        leaseStatus: 'EXPIRED',
        startDate: DateTime.utc(2025, 1, 1),
        endDate: DateTime.utc(2026, 12, 15),
        yearlyRent: 1050000,
        daysRemaining: -15,
        stage: 'DECLINED',
        tenantId: 'ten-4',
        tenantName: 'Dami Declined',
        propertyId: 'prop-2',
        propertyName: 'Pine Plaza',
        propertyAddress: '2 Pine Avenue',
        unitNumber: 'D4',
        unitStatus: 'OCCUPIED',
        latestOffer: offerDeclined,
        canRenew: !forLandlord,
        canEndTenancy: !forLandlord,
        canLandlordReview: false,
      ),
    ],
  );
}

void main() {
  group('TenantModel.fromJson & lease helpers', () {
    test('prioritizes ACTIVE over PENDING_RENEWAL, holdover EXPIRED, and superseded', () {
      final tenant = TenantModel.fromJson({
        'id': 'tenant-123456',
        'name': 'Priority Tenant',
        'email': 'p@test.com',
        'phone': '08000000000',
        'inviteAccepted': true,
        'accountStatus': 'ACTIVE',
        'leases': [
          {
            'id': 'lease-superseded',
            'status': 'EXPIRED',
            'renewedToLeaseId': 'lease-active',
            'endDate': '2025-12-31T00:00:00.000Z',
            'property': {'name': 'Old Prop'},
            'unit': {'unitNumber': '1'},
          },
          {
            'id': 'lease-holdover',
            'status': 'EXPIRED',
            'renewedToLeaseId': null,
            'endDate': '2026-06-30T00:00:00.000Z',
            'property': {'name': 'Holdover Prop'},
            'unit': {'unitNumber': '2'},
          },
          {
            'id': 'lease-pending-renewal',
            'status': 'PENDING_RENEWAL',
            'endDate': '2026-12-31T00:00:00.000Z',
            'property': {'name': 'Pending Prop'},
            'unit': {'unitNumber': '3'},
          },
          {
            'id': 'lease-active',
            'status': 'ACTIVE',
            'endDate': '2027-12-31T00:00:00.000Z',
            'property': {'name': 'Active Prop'},
            'unit': {'unitNumber': '4'},
          },
        ],
      });

      expect(tenant.leaseId, 'lease-active');
      expect(tenant.propertyName, 'Active Prop');
      expect(tenant.unitNumber, '4');
      expect(tenant.isHoldoverExpired, isFalse);
      expect(tenant.canRenewLease, isTrue);
      expect(tenant.canEndTenancy, isTrue);
      expect(tenant.canAssignLease, isFalse);
    });

    test('prioritizes PENDING_RENEWAL over holdover EXPIRED when no ACTIVE lease exists', () {
      final tenant = TenantModel.fromJson({
        'id': 'tenant-2',
        'name': 'Pending Renewal Tenant',
        'inviteAccepted': true,
        'accountStatus': 'ACTIVE',
        'leases': [
          {
            'id': 'lease-holdover',
            'status': 'EXPIRED',
            'renewedToLeaseId': null,
            'endDate': '2026-12-01T00:00:00.000Z',
          },
          {
            'id': 'lease-pr',
            'status': 'PENDING_RENEWAL',
            'endDate': '2026-12-31T00:00:00.000Z',
            'renewalOffers': [
              {
                'id': 'off-1',
                'status': 'PENDING_LANDLORD_APPROVAL',
                'newRent': 1500000,
                'newStartDate': '2027-01-01T00:00:00.000Z',
                'newEndDate': '2027-12-31T00:00:00.000Z',
                'terms': 'Revised annual terms',
                'landlordRejectionReason': null,
              },
            ],
          },
        ],
      });

      expect(tenant.leaseId, 'lease-pr');
      expect(tenant.latestRenewalOfferId, 'off-1');
      expect(tenant.latestRenewalStatus, 'PENDING_LANDLORD_APPROVAL');
      expect(tenant.latestRenewalRent, 1500000.0);
      expect(tenant.latestRenewalTerms, 'Revised annual terms');
      expect(tenant.canRenewLease, isFalse);
      expect(tenant.canEndTenancy, isTrue);
      expect(tenant.displayLeaseStatus, 'Pending Renewal');
    });

    test('identifies holdover EXPIRED lease and allows renew & end tenancy', () {
      final tenant = TenantModel.fromJson({
        'id': 'tenant-3',
        'name': 'Holdover Tenant',
        'inviteAccepted': true,
        'accountStatus': 'ACTIVE',
        'leases': [
          {
            'id': 'lease-superseded',
            'status': 'EXPIRED',
            'renewedToLeaseId': 'lease-old-next',
            'endDate': '2025-01-01T00:00:00.000Z',
          },
          {
            'id': 'lease-holdover',
            'status': 'EXPIRED',
            'renewedToLeaseId': null,
            'endDate': '2026-01-01T00:00:00.000Z',
            'renewalOffers': [
              {
                'id': 'off-rej',
                'status': 'LANDLORD_REJECTED',
                'newRent': 900000,
                'newStartDate': '2026-02-01T00:00:00.000Z',
                'newEndDate': '2027-01-31T00:00:00.000Z',
                'landlordRejectionReason': 'Too low',
              },
            ],
          },
        ],
      });

      expect(tenant.leaseId, 'lease-holdover');
      expect(tenant.isHoldoverExpired, isTrue);
      expect(tenant.canRenewLease, isTrue);
      expect(tenant.canEndTenancy, isTrue);
      expect(tenant.canAssignLease, isFalse);
      expect(tenant.latestRenewalStatus, 'LANDLORD_REJECTED');
      expect(tenant.latestRenewalRejectionReason, 'Too low');
      expect(tenant.displayLeaseStatus, 'Expired');
    });

    test('blocks renew & end tenancy for superseded EXPIRED lease', () {
      final tenant = TenantModel.fromJson({
        'id': 'tenant-4',
        'name': 'Superseded Tenant',
        'inviteAccepted': true,
        'accountStatus': 'ACTIVE',
        'leases': [
          {
            'id': 'lease-superseded',
            'status': 'EXPIRED',
            'renewedToLeaseId': 'lease-new',
            'endDate': '2025-01-01T00:00:00.000Z',
          },
        ],
      });

      expect(tenant.isHoldoverExpired, isFalse);
      expect(tenant.canRenewLease, isFalse);
      expect(tenant.canEndTenancy, isFalse);
      expect(tenant.canAssignLease, isTrue);
    });

    test('blocks canRenewLease when offer is PENDING', () {
      final tenant = TenantModel.fromJson({
        'id': 'tenant-5',
        'name': 'Open Offer Tenant',
        'inviteAccepted': true,
        'accountStatus': 'ACTIVE',
        'leases': [
          {
            'id': 'lease-active',
            'status': 'ACTIVE',
            'endDate': '2027-01-10T00:00:00.000Z',
            'renewalOffers': [
              {
                'id': 'off-open',
                'status': 'PENDING',
                'newRent': 1300000,
              },
            ],
          },
        ],
      });

      expect(tenant.canRenewLease, isFalse);
      expect(tenant.canEndTenancy, isTrue);
    });

    test('computes Expired and Expiring even when API sends top-level status ACTIVE', () {
      final past = DateTime.now().subtract(const Duration(days: 5));
      final pastIso =
          '${past.year.toString().padLeft(4, '0')}-${past.month.toString().padLeft(2, '0')}-${past.day.toString().padLeft(2, '0')}T00:00:00.000Z';
      final soon = DateTime.now().add(const Duration(days: 15));
      final soonIso =
          '${soon.year.toString().padLeft(4, '0')}-${soon.month.toString().padLeft(2, '0')}-${soon.day.toString().padLeft(2, '0')}T00:00:00.000Z';

      // When json['status'] is omitted, calculatedStatus produces 'Expired' (not 'Overdue').
      final withoutRawStatus = TenantModel.fromJson({
        'id': 'tenant-6a',
        'name': 'Past Due Calculated',
        'inviteAccepted': true,
        'accountStatus': 'ACTIVE',
        'leases': [
          {
            'id': 'lease-past',
            'status': 'ACTIVE',
            'endDate': pastIso,
          },
        ],
      });
      expect(withoutRawStatus.status, 'Expired');
      expect(withoutRawStatus.displayLeaseStatus, 'Expired');
      expect(withoutRawStatus.daysRemaining, isNegative);

      // Fixed precedence: raw top-level status='ACTIVE' no longer shadows
      // computed 'Expired' or 'Expiring' on ACTIVE leases.
      final withApiStatusPast = TenantModel.fromJson({
        'id': 'tenant-6b',
        'name': 'Past Due API Status',
        'status': 'ACTIVE',
        'inviteAccepted': true,
        'accountStatus': 'ACTIVE',
        'leases': [
          {
            'id': 'lease-past-2',
            'status': 'ACTIVE',
            'endDate': pastIso,
          },
        ],
      });
      expect(withApiStatusPast.status, 'Expired');
      expect(withApiStatusPast.displayLeaseStatus, 'Expired');

      final withApiStatusSoon = TenantModel.fromJson({
        'id': 'tenant-6c',
        'name': 'Expiring Soon API Status',
        'status': 'ACTIVE',
        'inviteAccepted': true,
        'accountStatus': 'ACTIVE',
        'leases': [
          {
            'id': 'lease-soon',
            'status': 'ACTIVE',
            'endDate': soonIso,
          },
        ],
      });
      expect(withApiStatusSoon.status, 'Expiring');
      expect(withApiStatusSoon.displayLeaseStatus, 'Expiring');
    });

    test('returns null daysRemaining for empty or invalid endDate', () {
      final emptyEnd = TenantModel.fromJson({
        'id': 'tenant-7',
        'name': 'No End Date',
        'leases': [
          {'id': 'l1', 'status': 'ACTIVE', 'endDate': ''},
        ],
      });
      final badEnd = TenantModel.fromJson({
        'id': 'tenant-8',
        'name': 'Bad End Date',
        'leases': [
          {'id': 'l2', 'status': 'ACTIVE', 'endDate': 'not-a-date'},
        ],
      });

      expect(emptyEnd.daysRemaining, isNull);
      expect(badEnd.daysRemaining, isNull);
    });
  });

  group('ExpiryPipelineResponse.fromJson', () {
    test('parses settings, summary, and full nested item payload', () {
      final parsed = ExpiryPipelineResponse.fromJson({
        'workspaceSettings': {'requireLandlordRenewalApproval': false},
        'summary': {
          'expiredHoldover': 2,
          'urgent30Days': 3,
          'upcoming90Days': 4,
          'awaitingLandlordApproval': 1,
          'awaitingTenantResponse': 2,
          'declined': 1,
          'totalActionable': 13,
        },
        'items': [
          {
            'leaseId': 'lease-1',
            'leaseStatus': 'EXPIRED',
            'startDate': '2025-01-01T00:00:00.000Z',
            'endDate': '2026-12-20T00:00:00.000Z',
            'yearlyRent': 1250000,
            'daysRemaining': -10,
            'stage': 'EXPIRED_HOLDOVER',
            'tenant': {
              'id': 't-1',
              'name': 'Tunde Holdover',
              'email': 'tunde@test.com',
              'phone': '08012345678',
            },
            'property': {
              'id': 'p-1',
              'name': 'Palm Grove',
              'address': '12 Victoria Island',
              'ownerId': 'o-1',
              'owner': {'name': 'Chief Owner'},
            },
            'unit': {'unitNumber': '3B', 'status': 'OCCUPIED'},
            'latestOffer': {
              'id': 'off-1',
              'leaseId': 'lease-1',
              'newRent': 1400000,
              'newStartDate': '2027-01-01T00:00:00.000Z',
              'newEndDate': '2027-12-31T00:00:00.000Z',
              'terms': 'Includes waste fee',
              'status': 'LANDLORD_REJECTED',
              'sentAt': '2026-12-21T10:00:00.000Z',
              'landlordRejectionReason': 'Adjust rent upward',
            },
            'canRenew': true,
            'canEndTenancy': true,
            'canLandlordReview': false,
          },
        ],
      });

      expect(parsed.requireLandlordRenewalApproval, isFalse);
      expect(parsed.summary.expiredHoldover, 2);
      expect(parsed.summary.urgent30Days, 3);
      expect(parsed.summary.upcoming90Days, 4);
      expect(parsed.summary.awaitingLandlordApproval, 1);
      expect(parsed.summary.awaitingTenantResponse, 2);
      expect(parsed.summary.declined, 1);
      expect(parsed.summary.totalActionable, 13);
      expect(parsed.items, hasLength(1));

      final item = parsed.items.first;
      expect(item.leaseId, 'lease-1');
      expect(item.tenantName, 'Tunde Holdover');
      expect(item.propertyName, 'Palm Grove');
      expect(item.ownerId, 'o-1');
      expect(item.ownerName, 'Chief Owner');
      expect(item.unitNumber, '3B');
      expect(item.unitStatus, 'OCCUPIED');
      expect(item.daysRemaining, -10);
      expect(item.canRenew, isTrue);
      expect(item.canEndTenancy, isTrue);
      expect(item.canLandlordReview, isFalse);
      expect(item.latestOffer?.status, 'LANDLORD_REJECTED');
      expect(item.latestOffer?.newRent, 1400000.0);
      expect(item.latestOffer?.landlordRejectionReason, 'Adjust rent upward');
    });

    test('defaults requireLandlordRenewalApproval to true and zeros missing summary', () {
      final parsed = ExpiryPipelineResponse.fromJson({});
      expect(parsed.requireLandlordRenewalApproval, isTrue);
      expect(parsed.summary.totalActionable, 0);
      expect(parsed.items, isEmpty);
    });
  });

  group('LandlordStats.fromJson', () {
    test('parses complete stats payload including renewal and expiry counts', () {
      final stats = LandlordStats.fromJson({
        'totalProperties': 4,
        'totalTenants': 12,
        'rentCollected': 8500000,
        'pendingMaintenance': 2,
        'underReviewPayments': 1,
        'overduePaymentsCount': 3,
        'expiringLeasesCount': 5,
        'expiredLeasesCount': 2,
        'expiringSoonCount': 3,
        'pendingLandlordRenewalsCount': 4,
      });

      expect(stats.totalProperties, 4);
      expect(stats.totalTenants, 12);
      expect(stats.rentCollected, 8500000.0);
      expect(stats.pendingMaintenance, 2);
      expect(stats.underReviewPayments, 1);
      expect(stats.overduePaymentsCount, 3);
      expect(stats.expiringLeasesCount, 5);
      expect(stats.expiredLeasesCount, 2);
      expect(stats.expiringSoonCount, 3);
      expect(stats.pendingLandlordRenewalsCount, 4);
    });

    test('defaults missing optional fields to zero', () {
      final stats = LandlordStats.fromJson({});
      expect(stats.expiredLeasesCount, 0);
      expect(stats.expiringSoonCount, 0);
      expect(stats.pendingLandlordRenewalsCount, 0);
      expect(stats.rentCollected, 0.0);
    });
  });

  group('LeaseRenewalsScreen Manager vs Landlord rendering', () {
    testWidgets('Manager sees approval toggle, Send Renewal, Revise & Resend, End Tenancy, and stage filtering',
        (tester) async {
      final pipeline = _buildPipeline(
        requireLandlordApproval: true,
        forLandlord: false,
      );

      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            authStateProvider.overrideWith(
              (_) => _StubAuthNotifier(
                AsyncValue.data(_makeUser(role: 'PROPERTY_MANAGER')),
              ),
            ),
            expiryPipelineProvider.overrideWith((_) async => pipeline),
          ],
          child: MaterialApp(
            theme: AppTheme.lightTheme,
            home: const LeaseRenewalsScreen(),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Require Landlord Approval'), findsOneWidget);
      expect(find.byType(Switch), findsOneWidget);
      expect(find.text('Send Renewal'), findsAtLeastNWidgets(1));
      expect(find.text('End Tenancy'), findsAtLeastNWidgets(1));
      expect(find.text('Approve & Send'), findsNothing);
      expect(find.text('Decline'), findsNothing);

      // Filter to EXPIRED_HOLDOVER via chip (L2: includes expired holdovers even when declined)
      await tester.tap(find.text('Expired (1)'));
      await tester.pumpAndSettle();
      expect(find.text('Bola Holdover'), findsOneWidget);
      expect(find.text('Dami Declined'), findsOneWidget);
      expect(find.text('Unit Occupied (Holdover)'), findsNWidgets(2));
      expect(find.text('Chidi Urgent'), findsNothing);

      // Filter to URGENT_30D via chip — active lease must NOT show Holdover
      await tester.ensureVisible(find.text('≤30d (1)'));
      await tester.tap(find.text('≤30d (1)'));
      await tester.pumpAndSettle();
      expect(find.text('Chidi Urgent'), findsOneWidget);
      expect(find.text('Unit Occupied'), findsOneWidget);
      expect(find.text('Unit Occupied (Holdover)'), findsNothing);

      // Filter to DECLINED via chip to verify Revise & Resend and rejection reason
      await tester.ensureVisible(find.text('Declined (1)'));
      await tester.tap(find.text('Declined (1)'));
      await tester.pumpAndSettle();
      expect(find.text('Dami Declined'), findsOneWidget);
      expect(find.text('Revise & Resend'), findsOneWidget);
      expect(find.textContaining('Landlord declined: Increase rent to 1.4M'), findsOneWidget);
    });

    testWidgets('Landlord hides approval toggle and manager actions, shows Approve & Send and Decline',
        (tester) async {
      final pipeline = _buildPipeline(
        requireLandlordApproval: true,
        forLandlord: true,
      );

      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            authStateProvider.overrideWith(
              (_) => _StubAuthNotifier(
                AsyncValue.data(_makeUser(role: 'LANDLORD')),
              ),
            ),
            expiryPipelineProvider.overrideWith((_) async => pipeline),
          ],
          child: MaterialApp(
            theme: AppTheme.lightTheme,
            home: const LeaseRenewalsScreen(),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Require Landlord Approval'), findsNothing);
      expect(find.byType(Switch), findsNothing);
      expect(find.text('Approve & Send'), findsOneWidget);
      expect(find.text('Decline'), findsOneWidget);
      expect(find.text('Send Renewal'), findsNothing);
      expect(find.text('Revise & Resend'), findsNothing);
      expect(find.text('End Tenancy'), findsNothing);
    });
  });

  group('SendRenewalOfferSheet rendering', () {
    testWidgets('shows landlord approval notice and CTA when approval is required',
        (tester) async {
      await tester.pumpWidget(
        ProviderScope(
          child: MaterialApp(
            theme: AppTheme.lightTheme,
            home: Scaffold(
              body: SendRenewalOfferSheet(
                leaseId: 'lease-1',
                tenantName: 'Ada Tenant',
                propertyLabel: 'Oak Court, Unit A1',
                currentRent: 1200000,
                currentEndDate: DateTime(2026, 12, 31),
                requireLandlordApproval: true,
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.textContaining('Landlord approval is enabled'), findsOneWidget);
      expect(find.text('Send for Landlord Approval'), findsOneWidget);
      expect(find.text('1200000'), findsOneWidget);
    });

    testWidgets('shows bypass notice and direct CTA when approval is bypassed',
        (tester) async {
      await tester.pumpWidget(
        ProviderScope(
          child: MaterialApp(
            theme: AppTheme.lightTheme,
            home: Scaffold(
              body: SendRenewalOfferSheet(
                leaseId: 'lease-1',
                tenantName: 'Ada Tenant',
                propertyLabel: 'Oak Court, Unit A1',
                currentRent: 1200000,
                currentEndDate: DateTime(2026, 12, 31),
                requireLandlordApproval: false,
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.textContaining('Landlord approval is bypassed'), findsOneWidget);
      expect(find.text('Send Renewal Offer'), findsOneWidget);
    });

    testWidgets('validates zero/empty rent input before submitting', (tester) async {
      await tester.pumpWidget(
        ProviderScope(
          child: MaterialApp(
            theme: AppTheme.lightTheme,
            home: Scaffold(
              body: SendRenewalOfferSheet(
                leaseId: 'lease-1',
                tenantName: 'Ada Tenant',
                propertyLabel: 'Oak Court, Unit A1',
                currentRent: 0,
                currentEndDate: DateTime(2026, 12, 31),
                requireLandlordApproval: true,
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      await tester.ensureVisible(find.text('Send for Landlord Approval'));
      await tester.tap(find.text('Send for Landlord Approval'));
      await tester.pumpAndSettle();

      expect(find.text('Enter a valid yearly rent amount'), findsOneWidget);
    });
  });

  group('MoreOptionsSheet role gating', () {
    testWidgets('shows Owners tile for Manager and hides it for Landlord',
        (tester) async {
      await tester.pumpWidget(
        ProviderScope(
          key: const ValueKey('mgr-sheet'),
          overrides: [
            authStateProvider.overrideWith(
              (_) => _StubAuthNotifier(
                AsyncValue.data(_makeUser(role: 'PROPERTY_MANAGER')),
              ),
            ),
          ],
          child: MaterialApp(
            theme: AppTheme.lightTheme,
            home: const Scaffold(body: MoreOptionsSheet()),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('Owners'), findsOneWidget);
      expect(find.text('Lease Renewals'), findsOneWidget);

      await tester.pumpWidget(
        ProviderScope(
          key: const ValueKey('ll-sheet'),
          overrides: [
            authStateProvider.overrideWith(
              (_) => _StubAuthNotifier(
                AsyncValue.data(_makeUser(role: 'LANDLORD')),
              ),
            ),
          ],
          child: MaterialApp(
            theme: AppTheme.lightTheme,
            home: const Scaffold(body: MoreOptionsSheet()),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('Owners'), findsNothing);
      expect(find.text('Lease Renewals'), findsOneWidget);
    });
  });
}
