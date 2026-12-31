import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:propertystack_mobile/core/network/api_client.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';
import 'package:propertystack_mobile/core/widgets/header_action_icons.dart';
import 'package:propertystack_mobile/features/auth/domain/user.dart';
import 'package:propertystack_mobile/features/auth/domain/workspace.dart';
import 'package:propertystack_mobile/features/auth/presentation/auth_notifier.dart';
import 'package:propertystack_mobile/features/home/data/notification_repository.dart';
import 'package:propertystack_mobile/features/home/presentation/home_notifier.dart';
import 'package:propertystack_mobile/features/home/presentation/home_screen.dart';
import 'package:propertystack_mobile/features/home/presentation/notifications_notifier.dart';
import 'package:propertystack_mobile/features/home/presentation/notifications_screen.dart';
import 'package:propertystack_mobile/features/payments/presentation/payments_notifier.dart';
import 'package:propertystack_mobile/features/profile/presentation/notification_settings_screen.dart';
import 'package:propertystack_mobile/features/renewals/domain/expiry_pipeline_model.dart';
import 'package:propertystack_mobile/features/renewals/presentation/lease_renewals_screen.dart';
import 'package:propertystack_mobile/features/renewals/presentation/renewals_notifier.dart';
import 'package:propertystack_mobile/features/tenants/data/tenants_repository.dart';
import 'package:propertystack_mobile/features/tenants/presentation/tenants_notifier.dart';
import 'package:propertystack_mobile/shared/domain/lease.dart';
import 'package:propertystack_mobile/shared/domain/lease_renewal_offer.dart';
import 'package:propertystack_mobile/shared/domain/lease_unit.dart';
import 'package:propertystack_mobile/shared/domain/notification.dart';
import 'package:propertystack_mobile/shared/domain/payment.dart';
import 'package:propertystack_mobile/shared/domain/property.dart';
import 'package:propertystack_mobile/shared/domain/tenant.dart';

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

class _StubNotificationsNotifier
    extends StateNotifier<AsyncValue<List<NotificationItem>>>
    implements NotificationsNotifier {
  _StubNotificationsNotifier(List<NotificationItem> items)
      : super(AsyncValue.data(items));

  final List<String> markedReadIds = [];

  @override
  Future<void> fetchNotifications() async {}

  @override
  Future<void> markAllAsRead() async {
    final current = state.value ?? [];
    state = AsyncValue.data(
      current.map((n) => n.copyWith(isRead: true)).toList(),
    );
  }

  @override
  Future<void> markAsRead(String id) async {
    markedReadIds.add(id);
    final current = state.value ?? [];
    state = AsyncValue.data(
      current.map((n) => n.id == id ? n.copyWith(isRead: true) : n).toList(),
    );
  }

  @override
  int get unreadCount =>
      state.value?.where((n) => !n.isRead).length ?? 0;
}

class _StubHomeNotifier extends StateNotifier<AsyncValue<Tenant?>>
    implements HomeNotifier {
  _StubHomeNotifier(Tenant? tenant) : super(AsyncValue.data(tenant));

  int refreshCalls = 0;

  @override
  Future<void> refresh() async {
    refreshCalls++;
  }

  @override
  Future<void> respondToRenewalOffer(
    String leaseId,
    String offerId,
    bool accept,
  ) async {}
}

class _StubPaymentsNotifier extends StateNotifier<AsyncValue<List<Payment>>>
    implements PaymentsNotifier {
  _StubPaymentsNotifier() : super(const AsyncValue.data([]));

  @override
  Future<void> fetchPayments() async {}
  @override
  Future<String> processPayment(String leaseId, double amount) async => '';
  @override
  Future<void> submitProof(
    String paymentId,
    String base64Image, {
    String? note,
    double? amountPaid,
    String? promiseDate,
  }) async {}
  @override
  Future<void> requestPaymentPlan(String paymentId, String proposal) async {}
  @override
  Future<void> createAndSubmitProof({
    required String leaseId,
    required double amount,
    required String base64Image,
    String? note,
    double? amountPaid,
    String? promiseDate,
  }) async {}
}

class _RecordingTenantsRepository extends TenantsRepository {
  _RecordingTenantsRepository() : super(ApiClient());

  String? lastLeaseId;
  String? lastReason;
  String? lastNote;

  @override
  Future<void> endTenancy(
    String workspaceId,
    String tenantId, {
    required String leaseId,
    required String reason,
    String? note,
  }) async {
    lastLeaseId = leaseId;
    lastReason = reason;
    lastNote = note;
  }
}

User _makeUser(String role) {
  return User(
    id: 'u-$role',
    email: '$role@test.com'.toLowerCase(),
    name: 'Test $role',
    role: role,
    globalRole: role,
    workspaces: [
      WorkspaceMember(
        id: 'wm-1',
        role: role,
        workspaceId: 'ws-1',
        workspace: const Workspace(id: 'ws-1', name: 'Dev Estates'),
      ),
    ],
  );
}

Lease _makeLease({
  required String id,
  required String status,
  required int daysFromTodayUtc,
  String unitNumber = 'Flat 2A',
  String propertyName = 'Dev Heights',
  List<LeaseRenewalOffer>? renewalOffers,
}) {
  final nowUtc = DateTime.now().toUtc();
  final endDate = DateTime.utc(nowUtc.year, nowUtc.month, nowUtc.day)
      .add(Duration(days: daysFromTodayUtc));
  return Lease(
    id: id,
    tenantId: 'ten-1',
    propertyId: 'prop-1',
    startDate: endDate.subtract(const Duration(days: 365)),
    endDate: endDate,
    yearlyRent: 2400000,
    status: status,
    property: Property(
      id: 'prop-1',
      name: propertyName,
      address: '10 Victoria Island, Lagos',
    ),
    unit: LeaseUnit(
      id: 'unit-$id',
      unitNumber: unitNumber,
      status: 'OCCUPIED',
    ),
    renewalOffers: renewalOffers,
  );
}

void main() {
  group('C3 — Notification route resolution & bottom sheet (All Roles)', () {
    test('Tenant never routes to /landlord/* for any lease, payment, or maintenance type', () {
      final renewalOffer =
          resolveNotificationAction('LEASE_RENEWAL_OFFER', isManagement: false);
      expect(renewalOffer?.label, 'Review Renewal Offer');
      expect(renewalOffer?.route, '/');

      for (final type in [
        'LEASE_EXPIRING',
        'LEASE_EXPIRED',
        'TENANT_LEASE_EXPIRING',
        'LEASE_RENEWED',
        'LEASE_RENEWAL_REJECTED',
      ]) {
        final action = resolveNotificationAction(type, isManagement: false);
        expect(action?.label, 'View Lease Status');
        expect(action?.route, '/');
      }

      expect(
        resolveNotificationAction('RENT_OVERDUE', isManagement: false)?.route,
        '/payments',
      );
      expect(
        resolveNotificationAction('MAINTENANCE_LOGGED', isManagement: false)
            ?.route,
        '/maintenance',
      );
    });

    test('Manager/Landlord routes all 9 lease expiry/renewal types to /landlord/renewals and maintenance to /landlord/maintenance', () {
      for (final type in [
        'LEASE_EXPIRING',
        'LEASE_EXPIRED',
        'TENANT_LEASE_EXPIRING',
        'LEASE_RENEWAL_OFFER',
        'LEASE_RENEWAL_APPROVAL_NEEDED',
        'LEASE_RENEWAL_LANDLORD_APPROVED',
        'LEASE_RENEWAL_LANDLORD_REJECTED',
        'LEASE_RENEWED',
        'LEASE_RENEWAL_REJECTED',
      ]) {
        final action = resolveNotificationAction(type, isManagement: true);
        expect(action?.route, '/landlord/renewals', reason: 'Type $type');
      }

      expect(
        resolveNotificationAction('MAINTENANCE_LOGGED', isManagement: true)
            ?.route,
        '/landlord/maintenance',
      );
      expect(
        resolveNotificationAction('PAYMENT_RECEIVED', isManagement: true)
            ?.route,
        '/landlord/payments',
      );
    });

    testWidgets(
      'Tenant tapping LEASE_EXPIRING marks read, opens detail sheet with full text, and routes to /',
      (tester) async {
        const fullMessage =
            'Your lease for Dev Heights · Flat 2B expires in 12 days. Please reach out to your property manager or watch for an upcoming renewal offer so your occupancy stays active without entering holdover.';
        final notif = NotificationItem(
          id: 'n-1',
          title: 'Lease Expiring in 12 Days',
          message: fullMessage,
          type: 'LEASE_EXPIRING',
          isRead: false,
          createdAt: DateTime.now(),
        );
        final notifNotifier = _StubNotificationsNotifier([notif]);
        final homeNotifier = _StubHomeNotifier(null);

        final router = GoRouter(
          initialLocation: '/notifications',
          routes: [
            GoRoute(
              path: '/',
              builder: (_, __) =>
                  const Scaffold(body: Text('TENANT_HOME_DEST')),
            ),
            GoRoute(
              path: '/notifications',
              builder: (_, __) => const NotificationsScreen(),
            ),
          ],
        );

        await tester.pumpWidget(
          ProviderScope(
            overrides: [
              authStateProvider.overrideWith(
                (_) => _StubAuthNotifier(AsyncValue.data(_makeUser('TENANT'))),
              ),
              notificationsProvider.overrideWith((_) => notifNotifier),
              homeStateProvider.overrideWith((_) => homeNotifier),
            ],
            child: MaterialApp.router(
              theme: AppTheme.lightTheme,
              routerConfig: router,
            ),
          ),
        );
        await tester.pumpAndSettle();

        await tester.tap(find.text('Lease Expiring in 12 Days'));
        await tester.pumpAndSettle();

        expect(notifNotifier.markedReadIds, contains('n-1'));
        expect(find.text(fullMessage), findsAtLeastNWidgets(1));
        expect(find.text('View Lease Status'), findsOneWidget);

        await tester.tap(find.text('View Lease Status'));
        await tester.pumpAndSettle();

        expect(find.text('TENANT_HOME_DEST'), findsOneWidget);
        expect(homeNotifier.refreshCalls, 1);
      },
    );

    testWidgets(
      'Manager tapping LEASE_EXPIRED and MAINTENANCE_LOGGED opens detail sheet and routes to /landlord/renewals and /landlord/maintenance',
      (tester) async {
        final items = [
          NotificationItem(
            id: 'n-exp',
            title: 'Tenant Lease Expired',
            message: 'Flat 2C entered holdover.',
            type: 'LEASE_EXPIRED',
            isRead: false,
            createdAt: DateTime.now(),
          ),
          NotificationItem(
            id: 'n-maint',
            title: 'Maintenance Logged',
            message: 'Kitchen sink leak reported.',
            type: 'MAINTENANCE_LOGGED',
            isRead: false,
            createdAt: DateTime.now(),
          ),
        ];

        final router = GoRouter(
          initialLocation: '/notifications',
          routes: [
            GoRoute(
              path: '/notifications',
              builder: (_, __) => const NotificationsScreen(),
            ),
            GoRoute(
              path: '/landlord/renewals',
              builder: (_, __) =>
                  const Scaffold(body: Text('LANDLORD_RENEWALS_DEST')),
            ),
            GoRoute(
              path: '/landlord/maintenance',
              builder: (_, __) =>
                  const Scaffold(body: Text('LANDLORD_MAINT_DEST')),
            ),
          ],
        );

        await tester.pumpWidget(
          ProviderScope(
            overrides: [
              authStateProvider.overrideWith(
                (_) => _StubAuthNotifier(
                  AsyncValue.data(_makeUser('PROPERTY_MANAGER')),
                ),
              ),
              notificationsProvider
                  .overrideWith((_) => _StubNotificationsNotifier(items)),
            ],
            child: MaterialApp.router(
              theme: AppTheme.lightTheme,
              routerConfig: router,
            ),
          ),
        );
        await tester.pumpAndSettle();

        // Semantic icon for LEASE_EXPIRED (no generic grey bell fallback)
        expect(find.byIcon(Icons.event_busy_rounded), findsOneWidget);

        await tester.tap(find.text('Tenant Lease Expired'));
        await tester.pumpAndSettle();
        expect(find.text('View Lease Renewals'), findsOneWidget);

        await tester.tap(find.text('View Lease Renewals'));
        await tester.pumpAndSettle();
        expect(find.text('LANDLORD_RENEWALS_DEST'), findsOneWidget);

        router.pop();
        await tester.pumpAndSettle();

        await tester.tap(find.text('Maintenance Logged'));
        await tester.pumpAndSettle();
        expect(find.text('View Maintenance'), findsOneWidget);

        await tester.tap(find.text('View Maintenance'));
        await tester.pumpAndSettle();
        expect(find.text('LANDLORD_MAINT_DEST'), findsOneWidget);
      },
    );
  });

  group('H2 — Tenant HomeScreen 3-Stage Proactive Banner & Multi-Lease Support', () {
    Widget buildHome(Tenant tenant) {
      return ProviderScope(
        overrides: [
          authStateProvider.overrideWith(
            (_) => _StubAuthNotifier(AsyncValue.data(_makeUser('TENANT'))),
          ),
          homeStateProvider.overrideWith((_) => _StubHomeNotifier(tenant)),
          paymentsProvider.overrideWith((_) => _StubPaymentsNotifier()),
          notificationsProvider
              .overrideWith((_) => _StubNotificationsNotifier(const [])),
        ],
        child: MaterialApp(
          theme: AppTheme.lightTheme,
          home: const HomeScreen(),
        ),
      );
    }

    testWidgets('Stage 1 UPCOMING_90D shows proactive banner before any renewal offer is sent', (tester) async {
      final tenant = Tenant(
        id: 'ten-1',
        name: 'Tola Tenant',
        workspaceId: 'ws-1',
        leases: [
          _makeLease(id: 'l-55', status: 'ACTIVE', daysFromTodayUtc: 55, unitNumber: 'Flat 2A'),
        ],
      );

      await tester.pumpWidget(buildHome(tenant));
      await tester.pumpAndSettle();

      expect(find.text('Lease Renewal Coming Up — 55 Days Left'), findsOneWidget);
      expect(find.text('RENEWAL SOON'), findsOneWidget);
      expect(find.text('Verified'), findsNothing);
      expect(find.text('LEASE EXPIRES'), findsOneWidget);
      expect(find.byIcon(Icons.schedule_rounded), findsAtLeastNWidgets(1));
    });

    testWidgets('Stage 2 URGENT_30D shows urgent banner and EXPIRING SOON badge instead of Verified', (tester) async {
      final tenant = Tenant(
        id: 'ten-1',
        name: 'Tola Tenant',
        workspaceId: 'ws-1',
        leases: [
          _makeLease(id: 'l-12', status: 'ACTIVE', daysFromTodayUtc: 12, unitNumber: 'Flat 2B'),
        ],
      );

      await tester.pumpWidget(buildHome(tenant));
      await tester.pumpAndSettle();

      expect(find.text('Lease Expiring in 12 Days'), findsOneWidget);
      expect(find.text('EXPIRING SOON'), findsOneWidget);
      expect(find.text('Verified'), findsNothing);
      expect(find.byIcon(Icons.error_outline_rounded), findsAtLeastNWidgets(1));
    });

    testWidgets('Stage 3 EXPIRED_HOLDOVER shows holdover alert banner and LEASE EXPIRED copy', (tester) async {
      final tenant = Tenant(
        id: 'ten-1',
        name: 'Tola Tenant',
        workspaceId: 'ws-1',
        leases: [
          _makeLease(id: 'l-exp', status: 'EXPIRED', daysFromTodayUtc: -5, unitNumber: 'Flat 2C'),
        ],
      );

      await tester.pumpWidget(buildHome(tenant));
      await tester.pumpAndSettle();

      expect(find.text('Lease Expired — Holdover'), findsOneWidget);
      expect(find.text('EXPIRED LEASE'), findsOneWidget);
      expect(find.text('Holdover'), findsOneWidget);
      expect(find.text('LEASE EXPIRED'), findsOneWidget);
      expect(find.text('LEASE EXPIRES'), findsNothing);
      expect(find.byIcon(Icons.event_available), findsNothing);
    });

    testWidgets('Multi-lease tenant sorts EXPIRED first, renders lease switcher, and shows all pending offers', (tester) async {
      final nowUtc = DateTime.now().toUtc();
      final offer1 = LeaseRenewalOffer(
        id: 'off-1',
        leaseId: 'l-2b',
        newRent: 3400000,
        newStartDate: DateTime.utc(2027, 1, 1),
        newEndDate: DateTime.utc(2027, 12, 31),
        status: 'PENDING',
        sentAt: nowUtc,
      );
      final offer2 = LeaseRenewalOffer(
        id: 'off-2',
        leaseId: 'l-2c',
        newRent: 2800000,
        newStartDate: DateTime.utc(2027, 1, 1),
        newEndDate: DateTime.utc(2027, 12, 31),
        status: 'PENDING',
        sentAt: nowUtc,
      );

      // Intentionally unsorted input (healthy Flat 1A first)
      final tenant = Tenant(
        id: 'ten-multi',
        name: 'Dev Tenant',
        workspaceId: 'ws-1',
        leases: [
          _makeLease(id: 'l-1a', status: 'ACTIVE', daysFromTodayUtc: 365, unitNumber: 'Flat 1A'),
          _makeLease(id: 'l-2a', status: 'ACTIVE', daysFromTodayUtc: 55, unitNumber: 'Flat 2A'),
          _makeLease(
            id: 'l-2b',
            status: 'PENDING_RENEWAL',
            daysFromTodayUtc: 12,
            unitNumber: 'Flat 2B',
            renewalOffers: [offer1],
          ),
          _makeLease(
            id: 'l-2c',
            status: 'EXPIRED',
            daysFromTodayUtc: -5,
            unitNumber: 'Flat 2C',
            renewalOffers: [offer2],
          ),
        ],
      );

      await tester.pumpWidget(buildHome(tenant));
      await tester.pumpAndSettle();

      // EXPIRED Flat 2C surfaced first even though Flat 1A came first in payload
      expect(find.text('Lease Expired — Holdover'), findsOneWidget);
      expect(find.text('3 leases need attention'), findsOneWidget);
      expect(find.text('Your Leases (4)'), findsOneWidget);
      expect(find.text('2 Lease Renewal Offers'), findsOneWidget);
      expect(find.text('EXPIRED LEASE'), findsOneWidget);

      // Switch to Flat 2A via selector strip
      await tester.ensureVisible(find.text('Flat 2A'));
      await tester.tap(find.text('Flat 2A'));
      await tester.pumpAndSettle();
      expect(find.text('RENEWAL SOON'), findsOneWidget);
    });
  });

  group('H6 + L3 — LeaseRenewalsScreen 31-90d KPI & NON_RENEWAL endTenancy', () {
    testWidgets('shows 31-90d summary card and passes NON_RENEWAL for expired holdover', (tester) async {
      final repo = _RecordingTenantsRepository();
      final pipeline = ExpiryPipelineResponse(
        requireLandlordRenewalApproval: true,
        summary: const ExpiryPipelineSummary(
          expiredHoldover: 1,
          urgent30Days: 1,
          upcoming90Days: 2,
          awaitingLandlordApproval: 0,
          awaitingTenantResponse: 0,
          declined: 1,
          totalActionable: 5,
        ),
        items: [
          ExpiryLeaseItem(
            leaseId: 'lease-holdover',
            leaseStatus: 'EXPIRED',
            startDate: DateTime.utc(2025, 1, 1),
            endDate: DateTime.utc(2026, 12, 20),
            yearlyRent: 950000,
            daysRemaining: -5,
            stage: 'EXPIRED_HOLDOVER',
            tenantId: 'ten-2',
            tenantName: 'Bola Holdover',
            propertyId: 'prop-1',
            propertyName: 'Dev Heights',
            propertyAddress: '10 Island',
            unitNumber: 'Flat 2C',
            unitStatus: 'OCCUPIED',
            canRenew: true,
            canEndTenancy: true,
            canLandlordReview: false,
            isExpired: true,
          ),
          // Active non-expired DECLINED lease should NOT render End Tenancy
          ExpiryLeaseItem(
            leaseId: 'lease-active-declined',
            leaseStatus: 'ACTIVE',
            startDate: DateTime.utc(2026, 1, 1),
            endDate: DateTime.utc(2027, 1, 12),
            yearlyRent: 1200000,
            daysRemaining: 12,
            stage: 'DECLINED',
            tenantId: 'ten-3',
            tenantName: 'Chidi ActiveDeclined',
            propertyId: 'prop-1',
            propertyName: 'Dev Heights',
            propertyAddress: '10 Island',
            unitNumber: 'Flat 2B',
            unitStatus: 'OCCUPIED',
            canRenew: true,
            canEndTenancy: true,
            canLandlordReview: false,
            isExpired: false,
          ),
        ],
      );

      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            authStateProvider.overrideWith(
              (_) => _StubAuthNotifier(
                AsyncValue.data(_makeUser('PROPERTY_MANAGER')),
              ),
            ),
            activeWorkspaceIdProvider.overrideWith((_) => 'ws-1'),
            expiryPipelineProvider.overrideWith((_) async => pipeline),
            tenantsRepositoryProvider.overrideWithValue(repo),
          ],
          child: MaterialApp(
            theme: AppTheme.lightTheme,
            home: const LeaseRenewalsScreen(),
          ),
        ),
      );
      await tester.pumpAndSettle();

      // L3: 31-90d KPI card surfaced in top summary strip
      expect(find.text('31–90d'), findsOneWidget);
      expect(find.text('2'), findsOneWidget);

      // Only the EXPIRED holdover lease renders End Tenancy (active DECLINED suppressed)
      expect(find.text('End Tenancy'), findsOneWidget);

      await tester.ensureVisible(find.text('End Tenancy'));
      await tester.tap(find.text('End Tenancy'));
      await tester.pumpAndSettle();

      expect(find.text('End Expired Holdover Tenancy?'), findsOneWidget);
      expect(find.textContaining('non-renewal'), findsOneWidget);

      await tester.tap(find.widgetWithText(ElevatedButton, 'End Tenancy'));
      await tester.pumpAndSettle();

      expect(repo.lastLeaseId, 'lease-holdover');
      expect(repo.lastReason, 'NON_RENEWAL');
    });

    testWidgets(
      'L2 alignment: EXPIRED_HOLDOVER filter includes expired holdover leases with pending/declined offers',
      (tester) async {
        final pipeline = ExpiryPipelineResponse(
          requireLandlordRenewalApproval: true,
          summary: const ExpiryPipelineSummary(
            expiredHoldover: 1,
            urgent30Days: 0,
            upcoming90Days: 0,
            awaitingLandlordApproval: 1,
            awaitingTenantResponse: 0,
            declined: 0,
            totalActionable: 1,
          ),
          items: [
            ExpiryLeaseItem(
              leaseId: 'lease-exp-pending',
              leaseStatus: 'EXPIRED',
              startDate: DateTime.utc(2025, 1, 1),
              endDate: DateTime.utc(2026, 12, 20),
              yearlyRent: 1200000,
              daysRemaining: -5,
              stage: 'AWAITING_LANDLORD_APPROVAL',
              tenantId: 'ten-exp',
              tenantName: 'Efe ExpiredApproval',
              propertyId: 'prop-1',
              propertyName: 'Dev Heights',
              propertyAddress: '10 Island',
              unitNumber: 'Flat 2C',
              unitStatus: 'OCCUPIED',
              canRenew: false,
              canEndTenancy: true,
              canLandlordReview: false,
              isExpired: true,
            ),
          ],
        );

        await tester.pumpWidget(
          ProviderScope(
            overrides: [
              authStateProvider.overrideWith(
                (_) => _StubAuthNotifier(
                  AsyncValue.data(_makeUser('PROPERTY_MANAGER')),
                ),
              ),
              activeWorkspaceIdProvider.overrideWith((_) => 'ws-1'),
              expiryPipelineProvider.overrideWith((_) async => pipeline),
            ],
            child: MaterialApp(
              theme: AppTheme.lightTheme,
              home: const LeaseRenewalsScreen(),
            ),
          ),
        );
        await tester.pumpAndSettle();

        await tester.tap(find.text('Expired (1)'));
        await tester.pumpAndSettle();

        expect(find.text('Efe ExpiredApproval'), findsOneWidget);
        expect(find.text('All caught up'), findsNothing);
      },
    );
  });

  group('H1 — Honest NotificationSettingsScreen', () {
    testWidgets('shows honest Email & In-App Active and Push Coming Soon without fake switches', (tester) async {
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            authStateProvider.overrideWith(
              (_) => _StubAuthNotifier(AsyncValue.data(_makeUser('TENANT'))),
            ),
          ],
          child: MaterialApp(
            theme: AppTheme.lightTheme,
            home: const NotificationSettingsScreen(),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('DELIVERY METHODS'), findsOneWidget);
      expect(find.text('Email & In-App Lease Alerts'), findsOneWidget);
      expect(find.text('Device Push Notifications'), findsOneWidget);
      expect(find.text('Coming Soon'), findsOneWidget);
      expect(find.byType(Switch), findsNothing);
      expect(find.byType(SwitchListTile), findsNothing);
    });
  });

  group('Notification Unread Count Badge & Optimistic Decrement', () {
    NotificationItem makeNotif(String id, {bool isRead = false, String? msg}) {
      return NotificationItem(
        id: id,
        title: 'Lease Alert $id',
        message: msg ?? 'Full detailed notification body for $id.',
        type: 'LEASE_EXPIRING',
        isRead: isRead,
        createdAt: DateTime.now(),
      );
    }

    testWidgets(
      'HeaderActionIcons renders live numeric count, 99+ cap, and decrements to hidden at 0',
      (tester) async {
        final stubNotifier = _StubNotificationsNotifier([
          makeNotif('1'),
          makeNotif('2'),
          makeNotif('3'),
        ]);

        await tester.pumpWidget(
          ProviderScope(
            overrides: [
              notificationsProvider.overrideWith((_) => stubNotifier),
            ],
            child: MaterialApp(
              theme: AppTheme.lightTheme,
              home: const Scaffold(
                appBar: PreferredSize(
                  preferredSize: Size.fromHeight(56),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.end,
                    children: [HeaderActionIcons()],
                  ),
                ),
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.text('3'), findsOneWidget);

        await stubNotifier.markAsRead('1');
        await tester.pumpAndSettle();
        expect(find.text('2'), findsOneWidget);

        await stubNotifier.markAsRead('2');
        await tester.pumpAndSettle();
        expect(find.text('1'), findsOneWidget);

        await stubNotifier.markAsRead('3');
        await tester.pumpAndSettle();
        expect(find.text('0'), findsNothing);
        expect(find.text('1'), findsNothing);
      },
    );

    testWidgets(
      'HeaderActionIcons caps unread badge display at 99+',
      (tester) async {
        final manyNotifier = _StubNotificationsNotifier(
          List.generate(105, (i) => makeNotif('m-$i')),
        );
        await tester.pumpWidget(
          ProviderScope(
            overrides: [
              notificationsProvider.overrideWith((_) => manyNotifier),
            ],
            child: MaterialApp(
              theme: AppTheme.lightTheme,
              home: const Scaffold(
                appBar: PreferredSize(
                  preferredSize: Size.fromHeight(56),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.end,
                    children: [HeaderActionIcons()],
                  ),
                ),
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();
        expect(find.text('99+'), findsOneWidget);
      },
    );

    testWidgets(
      'NotificationsScreen opens full message sheet and decrements header unread pill live',
      (tester) async {
        const longMsg1 =
            'First full notification message explaining that Unit Flat 2B lease expires in 12 days and renewal approval is pending.';
        const longMsg2 =
            'Second full notification message explaining that Unit Flat 2A lease expires in 55 days.';
        final stubNotifier = _StubNotificationsNotifier([
          makeNotif('n-1', msg: longMsg1),
          makeNotif('n-2', msg: longMsg2),
        ]);

        await tester.pumpWidget(
          ProviderScope(
            overrides: [
              authStateProvider.overrideWith(
                (_) => _StubAuthNotifier(
                  AsyncValue.data(_makeUser('PROPERTY_MANAGER')),
                ),
              ),
              notificationsProvider.overrideWith((_) => stubNotifier),
            ],
            child: MaterialApp(
              theme: AppTheme.lightTheme,
              home: const NotificationsScreen(),
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.text('2 unread'), findsOneWidget);
        expect(find.byIcon(Icons.chevron_right_rounded), findsNWidgets(2));

        await tester.tap(find.text('Lease Alert n-1'));
        await tester.pumpAndSettle();

        // Full untruncated message visible inside detail sheet, header decremented to 1 unread
        expect(find.text(longMsg1), findsWidgets);
        expect(find.text('1 unread'), findsOneWidget);

        await tester.tap(find.text('Close'));
        await tester.pumpAndSettle();

        await tester.tap(find.text('Lease Alert n-2'));
        await tester.pumpAndSettle();

        expect(find.text(longMsg2), findsWidgets);
        expect(find.text('1 unread'), findsNothing);
        expect(find.text('0 unread'), findsNothing);
      },
    );

    test(
      'NotificationsNotifier optimistically decrements on markAsRead, preserves across concurrent poll, and rolls back on error',
      () async {
        final fakeRepo = _FakeNotificationRepository([
          makeNotif('a'),
          makeNotif('b'),
        ]);
        final notifier = NotificationsNotifier(fakeRepo);
        addTearDown(notifier.dispose);

        await Future<void>.delayed(Duration.zero);
        expect(notifier.unreadCount, 2);

        // Hold markAsRead in flight with a Completer
        final patchCompleter = Completer<void>();
        fakeRepo.nextMarkAsReadCompleter = patchCompleter;

        final readFuture = notifier.markAsRead('a');
        // Immediately decremented BEFORE PATCH completes
        expect(notifier.unreadCount, 1);

        // Overlapping poll returning stale unread=true must NOT revert count
        await notifier.fetchNotifications();
        expect(notifier.unreadCount, 1);

        // Complete PATCH cleanly
        patchCompleter.complete();
        await readFuture;
        expect(notifier.unreadCount, 1);

        // Failure case: rollback isRead back to false on error
        final failCompleter = Completer<void>();
        fakeRepo.nextMarkAsReadCompleter = failCompleter;
        final failFuture = notifier.markAsRead('b');
        expect(notifier.unreadCount, 0);

        failCompleter.completeError(Exception('Network down'));
        await expectLater(failFuture, throwsA(isA<Exception>()));
        expect(notifier.unreadCount, 1);
      },
    );
  });
}

class _FakeNotificationRepository implements NotificationRepository {
  final List<NotificationItem> serverItems;
  Completer<void>? nextMarkAsReadCompleter;

  _FakeNotificationRepository(this.serverItems);

  @override
  Future<List<NotificationItem>> getNotifications() async {
    return List<NotificationItem>.from(serverItems);
  }

  @override
  Future<void> markAllAsRead() async {
    for (var i = 0; i < serverItems.length; i++) {
      serverItems[i] = serverItems[i].copyWith(isRead: true);
    }
  }

  @override
  Future<void> markAsRead(String id) async {
    final completer = nextMarkAsReadCompleter;
    nextMarkAsReadCompleter = null;
    if (completer != null) {
      await completer.future;
    }
    for (var i = 0; i < serverItems.length; i++) {
      if (serverItems[i].id == id) {
        serverItems[i] = serverItems[i].copyWith(isRead: true);
      }
    }
  }
}
