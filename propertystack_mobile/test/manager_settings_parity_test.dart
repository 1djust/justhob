import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:propertystack_mobile/core/network/api_client.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';
import 'package:propertystack_mobile/core/theme/theme_mode_provider.dart';
import 'package:propertystack_mobile/features/auth/data/auth_repository.dart';
import 'package:propertystack_mobile/features/auth/domain/user.dart';
import 'package:propertystack_mobile/features/auth/domain/workspace.dart';
import 'package:propertystack_mobile/features/auth/presentation/auth_notifier.dart';
import 'package:propertystack_mobile/features/profile/presentation/billing_subscription_screen.dart';
import 'package:propertystack_mobile/features/profile/presentation/privacy_security_screen.dart';
import 'package:propertystack_mobile/features/profile/presentation/profile_screen.dart';

class _FakeSettingsAuthRepository extends AuthRepository {
  _FakeSettingsAuthRepository() : super(ApiClient());

  String? renamedWorkspaceId;
  String? renamedWorkspaceName;
  String? updatedName;
  String? updatedAddress;
  String? updatedOccupation;
  User? nextMeUser;

  @override
  Future<void> renameWorkspace({
    required String workspaceId,
    required String name,
  }) async {
    renamedWorkspaceId = workspaceId;
    renamedWorkspaceName = name;
  }

  @override
  Future<User?> updateProfile({
    String? name,
    String? address,
    String? occupation,
    String? bankCode,
    String? accountNumber,
    String? accountName,
  }) async {
    updatedName = name;
    updatedAddress = address;
    updatedOccupation = occupation;
    if (nextMeUser == null) return null;
    return nextMeUser!.copyWith(
      name: name ?? nextMeUser!.name,
      address: address ?? nextMeUser!.address,
      occupation: occupation ?? nextMeUser!.occupation,
    );
  }
}

class _StubSettingsAuthNotifier extends StateNotifier<AsyncValue<User?>>
    implements AuthNotifier {
  _StubSettingsAuthNotifier(User initialUser, this._repo)
      : super(AsyncValue.data(initialUser));

  final _FakeSettingsAuthRepository _repo;

  @override
  String? lastError;

  @override
  Future<void> checkAuth() async {
    final current = state.valueOrNull;
    if (current != null && _repo.renamedWorkspaceName != null) {
      final updatedWorkspaces = current.workspaces
          .map(
            (m) => m.workspaceId == _repo.renamedWorkspaceId
                ? m.copyWith(
                    workspace: m.workspace.copyWith(
                      name: _repo.renamedWorkspaceName!,
                    ),
                  )
                : m,
          )
          .toList();
      state = AsyncValue.data(current.copyWith(workspaces: updatedWorkspaces));
    }
  }

  @override
  Future<void> refreshUserSilently() async => checkAuth();

  @override
  Future<void> login(String email, String password) async {}

  @override
  void setUser(User? user) {
    state = AsyncValue.data(user);
  }

  @override
  Future<void> logout() async {
    state = const AsyncValue.data(null);
  }

  @override
  Future<bool> changePassword(
    String newPassword, {
    String? currentPassword,
  }) async =>
      true;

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

User _buildManagerUser() {
  return const User(
    id: 'mgr-1',
    email: 'manager@propertystack.ng',
    name: 'Justus Manager',
    address: '10 Admiralty Way, Lekki',
    occupation: 'Principal Property Manager',
    role: 'PROPERTY_MANAGER',
    workspaceId: 'ws-1',
    workspaces: [
      WorkspaceMember(
        id: 'wm-1',
        role: 'PROPERTY_MANAGER',
        workspaceId: 'ws-1',
        workspace: Workspace(id: 'ws-1', name: 'Apex Realty Group'),
      ),
    ],
  );
}

User _buildLandlordUser() {
  return const User(
    id: 'll-1',
    email: 'landlord@propertystack.ng',
    name: 'Ada Landlord',
    role: 'LANDLORD',
    workspaceId: 'ws-1',
    bankCode: '058',
    accountNumber: '0123456789',
    accountName: 'ADA LANDLORD',
    workspaces: [
      WorkspaceMember(
        id: 'wm-2',
        role: 'LANDLORD',
        workspaceId: 'ws-1',
        workspace: Workspace(id: 'ws-1', name: 'Apex Realty Group'),
      ),
    ],
  );
}

void main() {
  group('Property Manager Settings Parity (ProfileScreen)', () {
    testWidgets(
      'Manager sees Workspace General Settings & Billing, without Rent Collection Bank or dead stubs',
      (tester) async {
        final repo = _FakeSettingsAuthRepository();
        final manager = _buildManagerUser();
        repo.nextMeUser = manager;
        final auth = _StubSettingsAuthNotifier(manager, repo);

        await tester.pumpWidget(
          ProviderScope(
            overrides: [
              authRepositoryProvider.overrideWithValue(repo),
              authStateProvider.overrideWith((_) => auth),
            ],
            child: MaterialApp(
              theme: AppTheme.lightTheme,
              darkTheme: AppTheme.darkTheme,
              home: const ProfileScreen(),
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.text('Workspace General Settings'), findsOneWidget);
        expect(find.text('Apex Realty Group'), findsOneWidget);
        expect(find.text('Billing & Subscriptions'), findsOneWidget);
        expect(find.text('Edit Personal Details'), findsOneWidget);
        expect(find.text('Change Password'), findsOneWidget);
        expect(find.text('Privacy & Security'), findsOneWidget);
        expect(find.text('Appearance'), findsOneWidget);

        // Disallowed on Manager & removed dead placeholder rows
        expect(find.text('Rent Collection Bank'), findsNothing);
        expect(find.text('Language'), findsNothing);
        expect(find.text('Export Account Data'), findsNothing);
        expect(find.text('Delete Account'), findsNothing);
      },
    );

    testWidgets(
      'Landlord sees read-only Rent Collection Bank and does not see Workspace General Settings or Billing',
      (tester) async {
        final repo = _FakeSettingsAuthRepository();
        final landlord = _buildLandlordUser();
        final auth = _StubSettingsAuthNotifier(landlord, repo);

        await tester.pumpWidget(
          ProviderScope(
            overrides: [
              authRepositoryProvider.overrideWithValue(repo),
              authStateProvider.overrideWith((_) => auth),
            ],
            child: MaterialApp(
              theme: AppTheme.lightTheme,
              home: const ProfileScreen(),
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.text('Rent Collection Bank'), findsOneWidget);
        expect(find.text('Workspace General Settings'), findsNothing);
        expect(find.text('Billing & Subscriptions'), findsNothing);
      },
    );

    testWidgets(
      'Manager can rename Workspace, update Personal Profile (name, address, occupation), and switch Appearance to Dark Mode',
      (tester) async {
        final repo = _FakeSettingsAuthRepository();
        final manager = _buildManagerUser();
        repo.nextMeUser = manager;
        final auth = _StubSettingsAuthNotifier(manager, repo);
        final container = ProviderContainer(
          overrides: [
            authRepositoryProvider.overrideWithValue(repo),
            authStateProvider.overrideWith((_) => auth),
          ],
        );
        addTearDown(container.dispose);

        await tester.pumpWidget(
          UncontrolledProviderScope(
            container: container,
            child: Consumer(
              builder: (context, ref, _) {
                final mode = ref.watch(themeModeProvider);
                return MaterialApp(
                  theme: AppTheme.lightTheme,
                  darkTheme: AppTheme.darkTheme,
                  themeMode: mode,
                  home: const ProfileScreen(),
                );
              },
            ),
          ),
        );
        await tester.pumpAndSettle();

        // 1. Rename Workspace
        await tester.tap(find.text('Workspace General Settings'));
        await tester.pumpAndSettle();

        final wsField = find.widgetWithText(TextField, 'Workspace Name');
        expect(wsField, findsOneWidget);
        await tester.enterText(wsField, 'Zenith Estates Management');
        await tester.tap(find.text('Save Workspace Name'));
        await tester.pumpAndSettle();

        expect(repo.renamedWorkspaceId, 'ws-1');
        expect(repo.renamedWorkspaceName, 'Zenith Estates Management');
        expect(find.text('Zenith Estates Management'), findsOneWidget);

        // Dismiss floating snackbar and scroll Personal Profile into view
        ScaffoldMessenger.of(
          tester.element(find.byType(ProfileScreen)),
        ).clearSnackBars();
        await tester.pumpAndSettle();
        await tester.ensureVisible(find.text('Edit Personal Details'));
        await tester.pumpAndSettle();

        // 2. Update Personal Profile (Full Name, Address, Occupation)
        await tester.tap(find.text('Edit Personal Details'));
        await tester.pumpAndSettle();

        expect(find.text('Verified'), findsOneWidget);
        await tester.enterText(
          find.widgetWithText(TextField, 'Full Name'),
          'Justus Adeyemi',
        );
        await tester.enterText(
          find.widgetWithText(TextField, 'Current House Address'),
          '24 Bourdillon Road, Ikoyi',
        );
        await tester.enterText(
          find.widgetWithText(TextField, 'Occupation'),
          'Managing Partner',
        );
        await tester.tap(find.text('Save Changes'));
        await tester.pumpAndSettle();

        expect(repo.updatedName, 'Justus Adeyemi');
        expect(repo.updatedAddress, '24 Bourdillon Road, Ikoyi');
        expect(repo.updatedOccupation, 'Managing Partner');
        expect(find.text('Justus Adeyemi'), findsOneWidget);

        // 3. Switch Appearance to Dark Mode
        await tester.scrollUntilVisible(
          find.text('Appearance'),
          150,
          scrollable: find.byType(Scrollable).first,
        );
        await tester.tap(find.text('Appearance'));
        await tester.pumpAndSettle();

        await tester.tap(find.text('Dark Mode'));
        await tester.pumpAndSettle();

        expect(container.read(themeModeProvider), ThemeMode.dark);
        expect(find.text('Dark Mode'), findsOneWidget);
      },
    );

    testWidgets(
      'PrivacySecurityScreen does not duplicate Change Password and keeps App PIN, Biometrics, and Legal policies',
      (tester) async {
        final repo = _FakeSettingsAuthRepository();
        final manager = _buildManagerUser();
        final auth = _StubSettingsAuthNotifier(manager, repo);

        await tester.pumpWidget(
          ProviderScope(
            overrides: [
              authRepositoryProvider.overrideWithValue(repo),
              authStateProvider.overrideWith((_) => auth),
            ],
            child: MaterialApp(
              theme: AppTheme.lightTheme,
              home: const PrivacySecurityScreen(),
            ),
          ),
        );
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 100));

        expect(find.text('Change Password'), findsNothing);
        expect(find.text('App PIN'), findsOneWidget);
        expect(find.text('Privacy Policy'), findsOneWidget);
        expect(find.text('Terms & Conditions'), findsOneWidget);
      },
    );

    testWidgets(
      'FREE Manager sees warm gold Upgrade Your Workspace banner, while PRO Manager sees PRO Plan without banner',
      (tester) async {
        final repo = _FakeSettingsAuthRepository();
        final freeManager = _buildManagerUser();
        final auth = _StubSettingsAuthNotifier(freeManager, repo);

        await tester.pumpWidget(
          ProviderScope(
            overrides: [
              authRepositoryProvider.overrideWithValue(repo),
              authStateProvider.overrideWith((_) => auth),
            ],
            child: MaterialApp(
              theme: AppTheme.lightTheme,
              home: const ProfileScreen(),
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.text('Upgrade Your Workspace'), findsOneWidget);
        expect(find.text('FREE Plan'), findsOneWidget);

        // Upgrade user state to PRO plan
        final proManager = freeManager.copyWith(
          workspaces: const [
            WorkspaceMember(
              id: 'wm-1',
              role: 'PROPERTY_MANAGER',
              workspaceId: 'ws-1',
              workspace: Workspace(
                id: 'ws-1',
                name: 'Apex Realty Group',
                plan: 'PRO',
              ),
            ),
          ],
        );
        auth.setUser(proManager);
        await tester.pumpAndSettle();

        expect(find.text('Upgrade Your Workspace'), findsNothing);
        expect(find.text('PRO Plan'), findsOneWidget);
      },
    );

    testWidgets(
      'BillingSubscriptionScreen toggles Yearly (Save 10%) vs Monthly and navigates 2-step checkout',
      (tester) async {
        await tester.pumpWidget(
          MaterialApp(
            theme: AppTheme.lightTheme,
            home: const BillingSubscriptionScreen(
              workspaceId: 'ws-1',
              initialWorkspaceName: 'Apex Realty Group',
              debugInitialPlan: 'FREE',
              debugInitialRequests: [],
            ),
          ),
        );
        await tester.pumpAndSettle();

        // Warm gold upgrade callout + Step 1 Yearly (Save 10%) default
        expect(find.text('Upgrade Your Workspace'), findsOneWidget);
        expect(find.text('Save 10%'), findsOneWidget);
        expect(find.text('Pro Annually'), findsOneWidget);
        expect(find.text('₦54,000/yr'), findsOneWidget);
        expect(find.text('₦60,000'), findsOneWidget);
        expect(find.text('Enterprise Annually'), findsOneWidget);
        expect(find.text('₦108,000/yr'), findsOneWidget);

        // Switch to Monthly Billing
        await tester.tap(find.text('Monthly Billing'));
        await tester.pumpAndSettle();

        expect(find.text('Pro Monthly'), findsOneWidget);
        expect(find.text('₦5,000/mo'), findsOneWidget);
        expect(find.text('Enterprise Monthly'), findsOneWidget);
        expect(find.text('₦10,000/mo'), findsOneWidget);

        // Scroll down and tap Continue CTA to enter Step 2 Checkout
        final continueFinder =
            find.text('Continue with Pro · Monthly (₦5,000)');
        await tester.scrollUntilVisible(
          continueFinder,
          150,
          scrollable: find.byType(Scrollable).first,
        );
        await tester.tap(continueFinder);
        await tester.pumpAndSettle();

        // Step 2 shows exact transfer amount, Zenith Bank details, and Change Plan back action
        expect(find.text('Complete Subscription'), findsOneWidget);
        expect(find.text('Zenith Bank'), findsOneWidget);
        expect(find.text('1229088194'), findsOneWidget);
        expect(find.text('PropertyStack Technologies Ltd'), findsOneWidget);
        expect(find.text('Change Plan'), findsOneWidget);

        // Tap Change Plan to return to Step 1
        await tester.tap(find.text('Change Plan'));
        await tester.pumpAndSettle();
        expect(find.text('Pro Monthly'), findsOneWidget);
      },
    );

    testWidgets(
      'BillingSubscriptionScreen allows dismissing Upgrade Request Declined banner and ignores older declined requests',
      (tester) async {
        await tester.pumpWidget(
          MaterialApp(
            theme: AppTheme.lightTheme,
            home: const BillingSubscriptionScreen(
              workspaceId: 'ws-1',
              initialWorkspaceName: 'Apex Realty Group',
              debugInitialPlan: 'FREE',
              debugInitialRequests: [
                {
                  'id': 'req-latest',
                  'requestedPlan': 'PRO',
                  'status': 'REJECTED',
                  'rejectionReason': 'Receipt image was blurry',
                  'dismissedAt': null,
                },
              ],
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.text('Upgrade Request Declined'), findsOneWidget);
        expect(find.text('Reason: Receipt image was blurry'), findsOneWidget);
        expect(find.text('Dismiss'), findsOneWidget);

        // Dismiss the declined banner
        await tester.tap(find.text('Dismiss'));
        await tester.pumpAndSettle();

        expect(find.text('Upgrade Request Declined'), findsNothing);

        // Also verify an older REJECTED request does not show after a newer APPROVED request
        await tester.pumpWidget(
          MaterialApp(
            theme: AppTheme.lightTheme,
            home: const BillingSubscriptionScreen(
              key: ValueKey('approved-after-rejected'),
              workspaceId: 'ws-1',
              initialWorkspaceName: 'Apex Realty Group',
              debugInitialPlan: 'PRO',
              debugInitialRequests: [
                {
                  'id': 'req-newer',
                  'requestedPlan': 'PRO',
                  'status': 'APPROVED',
                },
                {
                  'id': 'req-older',
                  'requestedPlan': 'PRO',
                  'status': 'REJECTED',
                  'rejectionReason': 'Old declined receipt',
                  'dismissedAt': null,
                },
              ],
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.text('Upgrade Request Declined'), findsNothing);
        expect(find.text('PRO PLAN'), findsOneWidget);
      },
    );
  });
}
