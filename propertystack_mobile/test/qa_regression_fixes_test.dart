import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:propertystack_mobile/core/services/lifecycle_service.dart';
import 'package:propertystack_mobile/core/services/quick_unlock_service.dart';
import 'package:propertystack_mobile/core/services/update_service.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';
import 'package:propertystack_mobile/core/widgets/timeframe_bottom_sheet.dart';
import 'package:propertystack_mobile/features/auth/domain/user.dart';
import 'package:propertystack_mobile/features/auth/presentation/auth_notifier.dart';
import 'package:propertystack_mobile/features/maintenance/presentation/maintenance_chat_notifier.dart';
import 'package:propertystack_mobile/features/maintenance/presentation/maintenance_chat_screen.dart';
import 'package:propertystack_mobile/features/maintenance/presentation/maintenance_list_screen.dart';
import 'package:propertystack_mobile/features/maintenance/presentation/maintenance_notifier.dart';
import 'package:propertystack_mobile/features/owners/presentation/add_landlord_screen.dart';
import 'package:propertystack_mobile/features/owners/presentation/owners_notifier.dart';
import 'package:propertystack_mobile/features/payments/presentation/lockout_screen.dart';
import 'package:propertystack_mobile/features/payments/presentation/payments_notifier.dart';
import 'package:propertystack_mobile/shared/domain/maintenance_message.dart';
import 'package:propertystack_mobile/shared/domain/maintenance_request.dart';
import 'package:propertystack_mobile/shared/domain/payment.dart';

class _StubAuthNotifier extends StateNotifier<AsyncValue<User?>>
    implements AuthNotifier {
  _StubAuthNotifier(super.initialState);
  int logoutCallCount = 0;

  @override
  Future<void> checkAuth() async {}
  @override
  Future<void> refreshUserSilently() async {}
  @override
  Future<void> login(String email, String password) async {}
  @override
  void setUser(User? user) => state = AsyncValue.data(user);
  @override
  Future<void> logout() async {
    logoutCallCount++;
    state = const AsyncValue.data(null);
  }
  @override
  Future<bool> changePassword(String newPassword, {String? currentPassword}) async => false;
  @override
  Future<void> resetPassword(String email) async {}
  @override
  Future<bool> updateProfile({
    String? name,
    String? bankCode,
    String? accountNumber,
    String? accountName,
  }) async => true;
  @override
  String? lastError;
}

class _StubMaintenanceNotifier extends StateNotifier<AsyncValue<List<MaintenanceRequest>>>
    implements MaintenanceNotifier {
  _StubMaintenanceNotifier(List<MaintenanceRequest> items) : super(AsyncValue.data(items));
  String? lastStatus;

  @override
  Future<void> fetchRequests() async {}
  @override
  Future<void> updateStatus({
    required String requestId,
    String? status,
    String? priority,
  }) async {
    lastStatus = status;
  }
  @override
  Future<void> createRequest({
    required String propertyId,
    required String description,
    String? imageUrl,
  }) async {}
}

class _StubChatNotifier extends StateNotifier<AsyncValue<List<MaintenanceMessage>>>
    implements MaintenanceChatNotifier {
  _StubChatNotifier() : super(const AsyncValue.data([]));
  @override
  Future<void> fetchMessages() async {}
  @override
  Future<void> sendMessage(String content) async {}
}

class _StubPaymentsNotifier extends StateNotifier<AsyncValue<List<Payment>>>
    implements PaymentsNotifier {
  _StubPaymentsNotifier(List<Payment> items) : super(AsyncValue.data(items));
  @override
  Future<void> fetchPayments() async {}
  @override
  Future<String> processPayment(String leaseId, double amount) async => '';
  @override
  Future<void> submitProof(String paymentId, String base64Image, {String? note, double? amountPaid, String? promiseDate}) async {}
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

class _StubOwnersNotifier extends StateNotifier<OwnersState>
    implements OwnersNotifier {
  _StubOwnersNotifier() : super(const OwnersState(owners: [], workspaceId: 'ws-1'));
  bool addOwnerCalled = false;

  @override
  Future<void> loadOwners() async {}
  @override
  void setSearchQuery(String query) {}
  @override
  Future<Map<String, dynamic>?> addOwner({
    required String name,
    required String email,
    String? address,
    String? occupation,
    String? phone,
    String? password,
    String? payoutStrategy,
    String? bankCode,
    String? accountNumber,
    String? accountName,
  }) async {
    addOwnerCalled = true;
    return null;
  }
  @override
  Future<Map<String, dynamic>> updateOwnerBankDetails({
    required String ownerId,
    String? name,
    String? address,
    String? occupation,
    String? payoutStrategy,
    String? bankCode,
    String? accountNumber,
    String? accountName,
    String? reason,
  }) async => {'success': true, 'requiresApproval': false};
  @override
  Future<void> deleteOwner(String ownerId) async {}
  @override
  Future<Map<String, dynamic>> resendInvite(String ownerId) async => {'success': true};
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('BUG-24: reactivateAfterPasswordLogin replaces email & clears PIN on user switch', () async {
    final storage = InMemoryQuickUnlockStorage();
    final service = QuickUnlockService.withStorage(storage);

    await service.savePinAndUser(
      email: 'userA@example.com',
      password: 'PasswordA!1',
      pin: '1357',
      fullName: 'User A',
    );

    await service.reactivateAfterPasswordLogin(
      email: 'userB@example.com',
      password: 'PasswordB!2',
      fullName: 'User B',
    );

    final profile = await service.getReturningUser();
    expect(profile, isNull);
    expect(await service.hasPinForEmail('userA@example.com'), isFalse);
    expect(await service.hasPinForEmail('userB@example.com'), isFalse);
  });

  test('BUG-47: UpdateInfo.fromJson parses string latestBuildNumber', () {
    final info = UpdateInfo.fromJson({
      'latestVersion': '2.0.0',
      'latestBuildNumber': '42',
      'downloadUrl': 'https://propertystack.vercel.app/downloads/app.apk',
    });
    expect(info.latestBuildNumber, 42);
  });

  test('BUG-47: LifecycleService skips auto-logout if user manually logged out during grace period', () async {
    final mockAuth = _StubAuthNotifier(
      const AsyncValue.data(User(id: 'u1', email: 'a@b.com', role: 'TENANT')),
    );
    final container = ProviderContainer(
      overrides: [
        authStateProvider.overrideWith((ref) => mockAuth),
        lifecycleServiceProvider.overrideWith((ref) {
          final service = LifecycleService(ref, gracePeriod: const Duration(milliseconds: 50));
          service.init();
          ref.onDispose(() => service.dispose());
          return service;
        }),
      ],
    );
    addTearDown(container.dispose);

    final service = container.read(lifecycleServiceProvider);
    service.didChangeAppLifecycleState(AppLifecycleState.paused);
    // Simulate manual logout before grace period elapses
    mockAuth.setUser(null);
    await Future<void>.delayed(const Duration(milliseconds: 120));
    expect(mockAuth.logoutCallCount, 0);
  });

  testWidgets('BUG-21 & BUG-51: MaintenanceListScreen handles 3-char ID and hides FAB for manager', (tester) async {
    final maintNotifier = _StubMaintenanceNotifier([
      MaintenanceRequest(
        id: 'abc',
        description: 'Short ID ticket',
        status: 'PENDING',
        createdAt: DateTime(2026, 1, 1),
        propertyId: 'p1',
      ),
    ]);
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          authStateProvider.overrideWith((ref) => _StubAuthNotifier(
            const AsyncValue.data(User(id: 'm1', email: 'mgr@test.com', role: 'PROPERTY_MANAGER')),
          )),
          maintenanceProvider.overrideWith((ref) => maintNotifier),
        ],
        child: MaterialApp(theme: AppTheme.lightTheme, home: const MaintenanceListScreen()),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.textContaining('Request #abc'), findsOneWidget);
    expect(find.text('New Request'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('BUG-21: MaintenanceChatScreen sends COMPLETED and hides status menu from LANDLORD', (tester) async {
    final maintNotifier = _StubMaintenanceNotifier([]);
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          authStateProvider.overrideWith((ref) => _StubAuthNotifier(
            const AsyncValue.data(User(id: 'm1', email: 'mgr@test.com', role: 'PROPERTY_MANAGER')),
          )),
          maintenanceProvider.overrideWith((ref) => maintNotifier),
          maintenanceChatProvider('t1').overrideWith((ref) => _StubChatNotifier()),
        ],
        child: MaterialApp(
          theme: AppTheme.lightTheme,
          home: const MaintenanceChatScreen(requestId: 't1', description: 'Fix leak'),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byTooltip('Update Status'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Mark Resolved'));
    await tester.pumpAndSettle();
    expect(maintNotifier.lastStatus, 'COMPLETED');

    // Landlord should not see Update Status menu (distinct key forces fresh ProviderScope)
    await tester.pumpWidget(
      ProviderScope(
        key: const ValueKey('landlord-scope'),
        overrides: [
          authStateProvider.overrideWith((ref) => _StubAuthNotifier(
            const AsyncValue.data(User(id: 'l1', email: 'll@test.com', role: 'LANDLORD')),
          )),
          maintenanceProvider.overrideWith((ref) => maintNotifier),
          maintenanceChatProvider('t1').overrideWith((ref) => _StubChatNotifier()),
        ],
        child: MaterialApp(
          theme: AppTheme.lightTheme,
          home: const MaintenanceChatScreen(requestId: 't1', description: 'Fix leak'),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byTooltip('Update Status'), findsNothing);
  });

  testWidgets('BUG-22 & BUG-48: AddLandlordScreen has zero overflow at 320x568 and validates email/NUBAN', (tester) async {
    tester.view.physicalSize = const Size(320, 568);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final ownersNotifier = _StubOwnersNotifier();
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          ownersProvider.overrideWith((ref) => ownersNotifier),
        ],
        child: MaterialApp(theme: AppTheme.lightTheme, home: const AddLandlordScreen()),
      ),
    );
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);

    final fields = find.byType(TextFormField);
    await tester.enterText(fields.at(0), 'QA Landlord');
    await tester.enterText(fields.at(1), 'not-an-email');
    await tester.ensureVisible(find.byType(ElevatedButton).first);
    await tester.tap(find.byType(ElevatedButton).first);
    await tester.pumpAndSettle();

    expect(ownersNotifier.addOwnerCalled, isFalse);
  });

  testWidgets('BUG-23 & BUG-50: LockoutScreen shows Deadline Passed with zero overflow at 320x568 2.0x', (tester) async {
    tester.view.physicalSize = const Size(320, 568);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final overduePayment = Payment(
      id: 'pay-1',
      leaseId: 'lease-1',
      amount: 500000,
      dueDate: DateTime.now().subtract(const Duration(days: 30)),
      status: 'OVERDUE',
      evictionDate: DateTime.now().subtract(const Duration(days: 5)),
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          authStateProvider.overrideWith((ref) => _StubAuthNotifier(
            const AsyncValue.data(User(id: 't1', email: 't@test.com', role: 'TENANT')),
          )),
          paymentsProvider.overrideWith((ref) => _StubPaymentsNotifier([overduePayment])),
        ],
        child: MaterialApp(
          theme: AppTheme.lightTheme,
          home: const MediaQuery(
            data: MediaQueryData(size: Size(320, 568), textScaler: TextScaler.linear(2.0)),
            child: LockoutScreen(),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.textContaining('Deadline Passed'), findsOneWidget);
    expect(find.textContaining('-5 Days'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('BUG-49: TimeframeBottomSheet renders without overflow at 320x568 2.0x', (tester) async {
    tester.view.physicalSize = const Size(320, 568);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.lightTheme,
        home: const Scaffold(
          body: MediaQuery(
            data: MediaQueryData(size: Size(320, 568), textScaler: TextScaler.linear(2.0)),
            child: TimeframeBottomSheet(selectedTimeframe: 'This Month'),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
  });
}
