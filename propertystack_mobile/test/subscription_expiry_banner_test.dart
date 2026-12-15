import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';
import 'package:propertystack_mobile/features/auth/domain/user.dart';
import 'package:propertystack_mobile/features/auth/domain/workspace.dart';
import 'package:propertystack_mobile/features/auth/presentation/auth_notifier.dart';
import 'package:propertystack_mobile/features/landlord_home/presentation/widgets/subscription_expiry_banner_card.dart';

class _BannerStubAuthNotifier extends StateNotifier<AsyncValue<User?>>
    implements AuthNotifier {
  _BannerStubAuthNotifier(User? user) : super(AsyncValue.data(user));

  @override
  String? lastError;

  @override
  Future<void> checkAuth() async {}

  @override
  Future<void> refreshUserSilently() async {}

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

User _buildUserWithWorkspace({
  required String role,
  required String plan,
  required String? subscriptionExpiresAt,
}) {
  return User(
    id: 'user-1',
    email: 'djustusvpn@gmail.com',
    name: 'Justus Manager',
    role: role,
    globalRole: role,
    workspaceId: 'ws-djust',
    workspaces: [
      WorkspaceMember(
        id: 'wm-1',
        role: role,
        workspaceId: 'ws-djust',
        workspace: Workspace(
          id: 'ws-djust',
          name: 'Djust Homes',
          plan: plan,
          subscriptionExpiresAt: subscriptionExpiresAt,
        ),
      ),
    ],
  );
}

void main() {
  final fixedNow = DateTime.utc(2026, 12, 11, 12, 0, 0);

  setUp(() {
    SubscriptionExpiryBannerCard.clearSessionSnoozesForTesting();
  });

  group('SubscriptionExpiryBannerCard', () {
    testWidgets(
      'stays hidden and skips upgrade-requests network call when >7 days remain or plan is FREE',
      (tester) async {
        var providerInvoked = false;
        final user20Days = _buildUserWithWorkspace(
          role: 'PROPERTY_MANAGER',
          plan: 'PRO',
          subscriptionExpiresAt:
              fixedNow.add(const Duration(days: 20)).toIso8601String(),
        );

        await tester.pumpWidget(
          ProviderScope(
            overrides: [
              authStateProvider.overrideWith(
                (ref) => _BannerStubAuthNotifier(user20Days),
              ),
              workspaceUpgradeRequestsProvider.overrideWith((ref, wsId) async {
                providerInvoked = true;
                return const [];
              }),
            ],
            child: MaterialApp(
              theme: AppTheme.lightTheme,
              home: Scaffold(
                body: SubscriptionExpiryBannerCard(debugNow: fixedNow),
              ),
            ),
          ),
        );
        await tester.pump();

        expect(providerInvoked, isFalse);
        expect(find.textContaining('Subscription Expiring'), findsNothing);
        expect(find.textContaining('Subscription Expires'), findsNothing);
      },
    );

    testWidgets(
      'renders 7-day amber reminder with Renew Subscription CTA and daily snooze',
      (tester) async {
        final user5Days = _buildUserWithWorkspace(
          role: 'PROPERTY_MANAGER',
          plan: 'PRO',
          subscriptionExpiresAt:
              fixedNow.add(const Duration(days: 5)).toIso8601String(),
        );

        await tester.pumpWidget(
          ProviderScope(
            overrides: [
              authStateProvider.overrideWith(
                (ref) => _BannerStubAuthNotifier(user5Days),
              ),
            ],
            child: MaterialApp(
              theme: AppTheme.lightTheme,
              home: Scaffold(
                body: SubscriptionExpiryBannerCard(
                  debugNow: fixedNow,
                  debugUpgradeRequests: const [],
                ),
              ),
            ),
          ),
        );
        await tester.pump();

        expect(
          find.text('PRO Subscription Expiring in 5 Days'),
          findsOneWidget,
        );
        expect(find.text('SAVE 10% YEARLY'), findsOneWidget);
        expect(find.text('Renew Subscription'), findsOneWidget);

        // Tap daily snooze button ('Remind me tomorrow')
        final snoozeBtn = find.byTooltip('Remind me tomorrow');
        expect(snoozeBtn, findsOneWidget);
        await tester.tap(snoozeBtn);
        await tester.pump();

        expect(
          find.text('PRO Subscription Expiring in 5 Days'),
          findsNothing,
        );
      },
    );

    testWidgets(
      'renders pinned non-dismissible 24-hour urgent alert when <= 24 hours remain',
      (tester) async {
        final user6Hours = _buildUserWithWorkspace(
          role: 'PROPERTY_MANAGER',
          plan: 'PRO',
          subscriptionExpiresAt:
              fixedNow.add(const Duration(hours: 6)).toIso8601String(),
        );

        await tester.pumpWidget(
          ProviderScope(
            overrides: [
              authStateProvider.overrideWith(
                (ref) => _BannerStubAuthNotifier(user6Hours),
              ),
            ],
            child: MaterialApp(
              theme: AppTheme.lightTheme,
              home: Scaffold(
                body: SubscriptionExpiryBannerCard(
                  debugNow: fixedNow,
                  debugUpgradeRequests: const [],
                ),
              ),
            ),
          ),
        );
        await tester.pump();

        expect(
          find.text('PRO Subscription Expires Within 6 Hours'),
          findsOneWidget,
        );
        expect(find.text('FINAL REMINDER'), findsOneWidget);
        expect(find.text('Renew Now'), findsOneWidget);
        // Must NOT be snoozable/dismissible in final 24 hours
        expect(find.byTooltip('Remind me tomorrow'), findsNothing);
      },
    );

    testWidgets(
      'renders calm verification status banner before expiry and during 48h grace when PENDING receipt exists',
      (tester) async {
        final userGrace = _buildUserWithWorkspace(
          role: 'PROPERTY_MANAGER',
          plan: 'ENTERPRISE',
          subscriptionExpiresAt:
              fixedNow.subtract(const Duration(hours: 12)).toIso8601String(),
        );

        await tester.pumpWidget(
          ProviderScope(
            overrides: [
              authStateProvider.overrideWith(
                (ref) => _BannerStubAuthNotifier(userGrace),
              ),
            ],
            child: MaterialApp(
              theme: AppTheme.lightTheme,
              home: Scaffold(
                body: SubscriptionExpiryBannerCard(
                  debugNow: fixedNow,
                  debugUpgradeRequests: const [
                    {'id': 'req-1', 'status': 'PENDING', 'requestedPlan': 'ENTERPRISE'},
                  ],
                ),
              ),
            ),
          ),
        );
        await tester.pump();

        expect(
          find.text(
            '48-Hour Verification Grace Active — Renewal Under Review',
          ),
          findsOneWidget,
        );
        expect(find.text('View Billing'), findsOneWidget);
      },
    );

    testWidgets(
      'never renders for OWNER / Landlord membership even when workspace is expiring',
      (tester) async {
        final landlordUser = _buildUserWithWorkspace(
          role: 'OWNER',
          plan: 'PRO',
          subscriptionExpiresAt:
              fixedNow.add(const Duration(hours: 10)).toIso8601String(),
        );

        await tester.pumpWidget(
          ProviderScope(
            overrides: [
              authStateProvider.overrideWith(
                (ref) => _BannerStubAuthNotifier(landlordUser),
              ),
            ],
            child: MaterialApp(
              theme: AppTheme.lightTheme,
              home: Scaffold(
                body: SubscriptionExpiryBannerCard(
                  debugNow: fixedNow,
                  debugUpgradeRequests: const [],
                ),
              ),
            ),
          ),
        );
        await tester.pump();

        expect(find.text('Renew Now'), findsNothing);
        expect(find.textContaining('Subscription Expires'), findsNothing);
      },
    );
  });
}
