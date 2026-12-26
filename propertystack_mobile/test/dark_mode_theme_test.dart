import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';
import 'package:propertystack_mobile/core/widgets/property_filter_bottom_sheet.dart';
import 'package:propertystack_mobile/core/widgets/tenant_filter_bottom_sheet.dart';
import 'package:propertystack_mobile/core/widgets/timeframe_bottom_sheet.dart';
import 'package:propertystack_mobile/features/auth/domain/user.dart';
import 'package:propertystack_mobile/features/auth/presentation/auth_notifier.dart';
import 'package:propertystack_mobile/features/auth/presentation/change_password_screen.dart';
import 'package:propertystack_mobile/features/auth/presentation/complete_profile_screen.dart';
import 'package:propertystack_mobile/features/auth/presentation/login_screen.dart';
import 'package:propertystack_mobile/features/home/data/tenant_repository.dart';
import 'package:propertystack_mobile/features/home/presentation/home_notifier.dart';
import 'package:propertystack_mobile/features/home/presentation/notifications_notifier.dart';
import 'package:propertystack_mobile/features/home/presentation/notifications_screen.dart';
import 'package:propertystack_mobile/features/landlord_home/data/landlord_payments_repository.dart';
import 'package:propertystack_mobile/features/landlord_home/presentation/landlord_payments_notifier.dart';
import 'package:propertystack_mobile/features/landlord_home/presentation/landlord_payments_screen.dart';
import 'package:propertystack_mobile/features/landlord_home/presentation/occupancy_screen.dart';
import 'package:propertystack_mobile/features/landlord_home/presentation/widgets/more_options_sheet.dart';
import 'package:propertystack_mobile/features/owners/data/bank_change_requests_repository.dart';
import 'package:propertystack_mobile/features/owners/data/owners_repository.dart';
import 'package:propertystack_mobile/features/owners/presentation/add_landlord_screen.dart';
import 'package:propertystack_mobile/features/owners/presentation/bank_change_requests_notifier.dart';
import 'package:propertystack_mobile/features/owners/presentation/owners_notifier.dart';
import 'package:propertystack_mobile/features/owners/presentation/owners_screen.dart';
import 'package:propertystack_mobile/features/payments/presentation/lockout_screen.dart';
import 'package:propertystack_mobile/features/payments/presentation/payments_notifier.dart';
import 'package:propertystack_mobile/features/payments/presentation/payments_screen.dart';
import 'package:propertystack_mobile/features/profile/presentation/help_support_screen.dart';
import 'package:propertystack_mobile/features/profile/presentation/notification_settings_screen.dart';
import 'package:propertystack_mobile/features/properties/presentation/properties_notifier.dart';
import 'package:propertystack_mobile/features/properties/presentation/properties_screen.dart';
import 'package:propertystack_mobile/features/tenants/presentation/tenants_notifier.dart';
import 'package:propertystack_mobile/shared/domain/notification.dart';
import 'package:propertystack_mobile/shared/domain/payment.dart';
import 'package:propertystack_mobile/shared/domain/tenant.dart';

class _FakeAuthNotifier extends StateNotifier<AsyncValue<User?>>
    with Fake
    implements AuthNotifier {
  _FakeAuthNotifier() : super(const AsyncValue.data(null));
}

class _FakeOwnersRepo extends Fake implements OwnersRepository {}

class _FakeBankChangeRepo extends Fake implements BankChangeRequestsRepository {}

class _FakeLandlordPaymentsRepo extends Fake
    implements LandlordPaymentsRepository {}

class _FakeTenantRepo extends Fake implements TenantRepository {
  @override
  Future<List<Payment>> getPayments() async => const [];
}

class _FakeNotificationsNotifier
    extends StateNotifier<AsyncValue<List<NotificationItem>>>
    with Fake
    implements NotificationsNotifier {
  _FakeNotificationsNotifier() : super(const AsyncValue.data([]));

  @override
  Future<void> fetchNotifications() async {}
}

List<Override> _phase2Overrides() {
  return [
    authStateProvider.overrideWith((_) => _FakeAuthNotifier()),
    ownersRepositoryProvider.overrideWithValue(_FakeOwnersRepo()),
    bankChangeRequestsRepositoryProvider
        .overrideWithValue(_FakeBankChangeRepo()),
    landlordPaymentsRepositoryProvider
        .overrideWithValue(_FakeLandlordPaymentsRepo()),
    tenantRepositoryProvider.overrideWithValue(_FakeTenantRepo()),
    propertiesProvider.overrideWith((_) async => const []),
    unreadNotificationsCountProvider.overrideWithValue(0),
    workspacePartialPaymentsProvider.overrideWith((_) async => false),
    homeStateProvider.overrideWith((ref) {
      return _StaticHomeNotifier(ref.watch(tenantRepositoryProvider), ref);
    }),
    paymentsProvider.overrideWith((ref) {
      return _StaticPaymentsNotifier(ref.watch(tenantRepositoryProvider), ref);
    }),
    landlordPaymentsProvider.overrideWith((ref) {
      return LandlordPaymentsNotifier(
        ref.watch(landlordPaymentsRepositoryProvider),
        '',
      );
    }),
    bankChangeRequestsProvider.overrideWith((ref) {
      return BankChangeRequestsNotifier(
        ref.watch(bankChangeRequestsRepositoryProvider),
        null,
      );
    }),
    ownersProvider.overrideWith((ref) {
      return OwnersNotifier(ref.watch(ownersRepositoryProvider), null);
    }),
  ];
}

class _StaticHomeNotifier extends HomeNotifier {
  _StaticHomeNotifier(super.repository, super.ref) {
    state = const AsyncValue<Tenant?>.data(null);
  }
}

class _StaticPaymentsNotifier extends PaymentsNotifier {
  _StaticPaymentsNotifier(super.repository, super.ref) {
    state = const AsyncValue<List<Payment>>.data(<Payment>[]);
  }
}

void main() {
  Widget wrapDark(Widget child) {
    return ProviderScope(
      child: MaterialApp(
        theme: AppTheme.lightTheme,
        darkTheme: AppTheme.darkTheme,
        themeMode: ThemeMode.dark,
        home: child,
      ),
    );
  }

  group('AppTheme Dark Mode tokens & component themes', () {
    test('configures Brand Navy dark surfaces and zero lavender defaults', () {
      final dark = AppTheme.darkTheme;
      expect(dark.scaffoldBackgroundColor, AppTheme.darkBackground);
      expect(dark.dialogTheme.backgroundColor, AppTheme.darkSurface);
      expect(dark.bottomSheetTheme.backgroundColor, AppTheme.darkSurface);
      expect(dark.popupMenuTheme.color, AppTheme.darkSurfaceElevated);
      expect(dark.dividerTheme.color, AppTheme.darkBorder);
      expect(dark.snackBarTheme.backgroundColor, AppTheme.darkSurfaceElevated);
      expect(dark.datePickerTheme.backgroundColor, AppTheme.darkSurface);
      expect(dark.datePickerTheme.surfaceTintColor, Colors.transparent);
      expect(
        dark.inputDecorationTheme.labelStyle?.color,
        AppTheme.darkTextSecondary,
      );
      expect(
        dark.appBarTheme.systemOverlayStyle?.statusBarIconBrightness,
        Brightness.light,
      );
      expect(
        AppTheme.lightTheme.appBarTheme.systemOverlayStyle
            ?.statusBarIconBrightness,
        Brightness.dark,
      );
    });

    testWidgets('systemOverlayStyle adapts cleanly between light and dark',
        (tester) async {
      late SystemUiOverlayStyle darkStyle;
      late SystemUiOverlayStyle lightStyle;

      await tester.pumpWidget(
        MaterialApp(
          key: const ValueKey('dark_app'),
          theme: AppTheme.lightTheme,
          darkTheme: AppTheme.darkTheme,
          themeMode: ThemeMode.dark,
          home: Builder(
            builder: (context) {
              darkStyle = AppTheme.systemOverlayStyle(context);
              return const SizedBox.shrink();
            },
          ),
        ),
      );
      await tester.pumpAndSettle();

      await tester.pumpWidget(
        MaterialApp(
          key: const ValueKey('light_app'),
          theme: AppTheme.lightTheme,
          darkTheme: AppTheme.darkTheme,
          themeMode: ThemeMode.light,
          home: Builder(
            builder: (context) {
              lightStyle = AppTheme.systemOverlayStyle(context);
              return const SizedBox.shrink();
            },
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(darkStyle.statusBarIconBrightness, Brightness.light);
      expect(darkStyle.systemNavigationBarColor, AppTheme.darkSurface);
      expect(lightStyle.statusBarIconBrightness, Brightness.dark);
      expect(lightStyle.systemNavigationBarColor, AppTheme.cardColor);
    });
  });

  group('Phase 1 screens render cleanly in Dark Mode', () {
    testWidgets('LoginScreen uses darkBackground scaffold', (tester) async {
      await tester.pumpWidget(wrapDark(const LoginScreen()));
      await tester.pumpAndSettle();

      final scaffold = tester.widget<Scaffold>(find.byType(Scaffold).first);
      expect(scaffold.backgroundColor, AppTheme.darkBackground);
      expect(find.text('Welcome Back'), findsOneWidget);
    });

    testWidgets('ChangePasswordScreen uses darkBackground scaffold',
        (tester) async {
      await tester.pumpWidget(wrapDark(const ChangePasswordScreen()));
      await tester.pumpAndSettle();

      final scaffold = tester.widget<Scaffold>(find.byType(Scaffold).first);
      expect(scaffold.backgroundColor, AppTheme.darkBackground);
      expect(find.text('Change Password'), findsOneWidget);
    });

    testWidgets('CompleteProfileScreen uses darkBackground scaffold',
        (tester) async {
      await tester.pumpWidget(wrapDark(const CompleteProfileScreen()));
      await tester.pumpAndSettle();

      final scaffold = tester.widget<Scaffold>(find.byType(Scaffold).first);
      expect(scaffold.backgroundColor, AppTheme.darkBackground);
      expect(find.text('Complete Your Profile'), findsOneWidget);
    });

    testWidgets('MoreOptionsSheet and TimeframeBottomSheet render dark surfaces',
        (tester) async {
      await tester.pumpWidget(
        wrapDark(const Scaffold(body: MoreOptionsSheet())),
      );
      await tester.pumpAndSettle();
      expect(find.text('More Features'), findsOneWidget);

      await tester.pumpWidget(
        wrapDark(
          const Scaffold(
            body: TimeframeBottomSheet(selectedTimeframe: 'This Month'),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('Select Timeframe'), findsOneWidget);
    });
  });

  group('Phase 2 screens render cleanly in Dark Mode', () {
    Widget wrapPhase2Dark(Widget child) {
      return ProviderScope(
        overrides: _phase2Overrides(),
        child: MaterialApp(
          theme: AppTheme.lightTheme,
          darkTheme: AppTheme.darkTheme,
          themeMode: ThemeMode.dark,
          home: child,
        ),
      );
    }

    testWidgets('OccupancyScreen uses darkBackground scaffold', (tester) async {
      await tester.pumpWidget(wrapPhase2Dark(const OccupancyScreen()));
      await tester.pumpAndSettle();

      final scaffold = tester.widget<Scaffold>(find.byType(Scaffold).first);
      expect(scaffold.backgroundColor, AppTheme.darkBackground);
      expect(find.text('Occupancy & Analytics'), findsOneWidget);
    });

    testWidgets('OwnersScreen uses darkBackground scaffold', (tester) async {
      await tester.pumpWidget(wrapPhase2Dark(const OwnersScreen()));
      await tester.pumpAndSettle();

      final scaffold = tester.widget<Scaffold>(find.byType(Scaffold).first);
      expect(scaffold.backgroundColor, AppTheme.darkBackground);
      expect(find.text('Landlords'), findsOneWidget);
    });

    testWidgets('AddLandlordScreen uses darkBackground scaffold',
        (tester) async {
      await tester.pumpWidget(wrapPhase2Dark(const AddLandlordScreen()));
      await tester.pumpAndSettle();

      final scaffold = tester.widget<Scaffold>(find.byType(Scaffold).first);
      expect(scaffold.backgroundColor, AppTheme.darkBackground);
    });

    testWidgets('PropertiesScreen uses darkBackground scaffold',
        (tester) async {
      await tester.pumpWidget(wrapPhase2Dark(const PropertiesScreen()));
      await tester.pumpAndSettle();

      final scaffold = tester.widget<Scaffold>(find.byType(Scaffold).first);
      expect(scaffold.backgroundColor, AppTheme.darkBackground);
      expect(find.text('Properties'), findsOneWidget);
    });

    testWidgets('LandlordPaymentsScreen uses darkBackground scaffold',
        (tester) async {
      await tester.pumpWidget(wrapPhase2Dark(const LandlordPaymentsScreen()));
      await tester.pumpAndSettle();

      final scaffold = tester.widget<Scaffold>(find.byType(Scaffold).first);
      expect(scaffold.backgroundColor, AppTheme.darkBackground);
      expect(find.text('Track cashflow and rental invoices'), findsOneWidget);
    });

    testWidgets('PaymentsScreen uses darkBackground scaffold', (tester) async {
      await tester.pumpWidget(wrapPhase2Dark(const PaymentsScreen()));
      await tester.pumpAndSettle();

      final scaffoldElement = tester.element(find.byType(Scaffold).first);
      final scaffold = scaffoldElement.widget as Scaffold;
      expect(
        scaffold.backgroundColor ??
            Theme.of(scaffoldElement).scaffoldBackgroundColor,
        AppTheme.darkBackground,
      );
      expect(find.text('Payments'), findsOneWidget);
    });
  });

  group('Phase 3 screens and sheets render cleanly in Dark Mode', () {
    Widget wrapPhase3Dark(Widget child) {
      return ProviderScope(
        overrides: [
          ..._phase2Overrides(),
          notificationsProvider.overrideWith((_) => _FakeNotificationsNotifier()),
        ],
        child: MaterialApp(
          theme: AppTheme.lightTheme,
          darkTheme: AppTheme.darkTheme,
          themeMode: ThemeMode.dark,
          home: child,
        ),
      );
    }

    testWidgets('HelpSupportScreen uses darkBackground scaffold',
        (tester) async {
      await tester.pumpWidget(wrapPhase3Dark(const HelpSupportScreen()));
      await tester.pumpAndSettle();

      final scaffold = tester.widget<Scaffold>(find.byType(Scaffold).first);
      expect(scaffold.backgroundColor, AppTheme.darkBackground);
      expect(find.text('Help & Support'), findsOneWidget);
    });

    testWidgets('NotificationSettingsScreen uses darkBackground scaffold',
        (tester) async {
      await tester
          .pumpWidget(wrapPhase3Dark(const NotificationSettingsScreen()));
      await tester.pumpAndSettle();

      final scaffold = tester.widget<Scaffold>(find.byType(Scaffold).first);
      expect(scaffold.backgroundColor, AppTheme.darkBackground);
      expect(find.text('DELIVERY METHODS'), findsOneWidget);
    });

    testWidgets('LockoutScreen uses darkBackground scaffold', (tester) async {
      await tester.pumpWidget(wrapPhase3Dark(const LockoutScreen()));
      await tester.pumpAndSettle();

      final scaffold = tester.widget<Scaffold>(find.byType(Scaffold).first);
      expect(scaffold.backgroundColor, AppTheme.darkBackground);
      expect(find.text('Eviction Notice Served'), findsOneWidget);
    });

    testWidgets('NotificationsScreen uses darkBackground scaffold',
        (tester) async {
      await tester.pumpWidget(wrapPhase3Dark(const NotificationsScreen()));
      await tester.pumpAndSettle();

      final scaffold = tester.widget<Scaffold>(find.byType(Scaffold).first);
      expect(scaffold.backgroundColor, AppTheme.darkBackground);
      expect(find.text('Notifications'), findsOneWidget);
    });

    testWidgets(
        'PropertyFilterBottomSheet and TenantFilterBottomSheet render in dark mode',
        (tester) async {
      await tester.pumpWidget(
        wrapPhase3Dark(const Scaffold(body: PropertyFilterBottomSheet())),
      );
      await tester.pumpAndSettle();
      expect(find.text('Filter Properties'), findsOneWidget);

      await tester.pumpWidget(
        wrapPhase3Dark(const Scaffold(body: TenantFilterBottomSheet())),
      );
      await tester.pumpAndSettle();
      expect(find.text('Filters'), findsOneWidget);
    });
  });

  group('Light Mode regression checks', () {
    Widget wrapPhase3Light(Widget child) {
      return ProviderScope(
        overrides: [
          ..._phase2Overrides(),
          notificationsProvider
              .overrideWith((_) => _FakeNotificationsNotifier()),
        ],
        child: MaterialApp(
          theme: AppTheme.lightTheme,
          darkTheme: AppTheme.darkTheme,
          themeMode: ThemeMode.light,
          home: child,
        ),
      );
    }

    Color effectiveScaffoldBg(WidgetTester tester) {
      final element = tester.element(find.byType(Scaffold).first);
      final scaffold = element.widget as Scaffold;
      return scaffold.backgroundColor ??
          Theme.of(element).scaffoldBackgroundColor;
    }

    testWidgets('LoginScreen preserves light background', (tester) async {
      await tester.pumpWidget(wrapPhase3Light(const LoginScreen()));
      await tester.pumpAndSettle();

      expect(effectiveScaffoldBg(tester), AppTheme.backgroundColor);
      expect(find.text('Welcome Back'), findsOneWidget);
    });

    testWidgets('OccupancyScreen preserves light background', (tester) async {
      await tester.pumpWidget(wrapPhase3Light(const OccupancyScreen()));
      await tester.pumpAndSettle();

      expect(effectiveScaffoldBg(tester), AppTheme.backgroundColor);
      expect(find.text('Occupancy & Analytics'), findsOneWidget);
    });

    testWidgets('LandlordPaymentsScreen preserves light background',
        (tester) async {
      await tester.pumpWidget(wrapPhase3Light(const LandlordPaymentsScreen()));
      await tester.pumpAndSettle();

      expect(effectiveScaffoldBg(tester), AppTheme.backgroundColor);
      expect(find.text('Track cashflow and rental invoices'), findsOneWidget);
    });

    testWidgets('PaymentsScreen preserves light background', (tester) async {
      await tester.pumpWidget(wrapPhase3Light(const PaymentsScreen()));
      await tester.pumpAndSettle();

      expect(effectiveScaffoldBg(tester), AppTheme.backgroundColor);
      expect(find.text('Payments'), findsOneWidget);
    });

    testWidgets('HelpSupportScreen preserves light background', (tester) async {
      await tester.pumpWidget(wrapPhase3Light(const HelpSupportScreen()));
      await tester.pumpAndSettle();

      expect(effectiveScaffoldBg(tester), AppTheme.backgroundColor);
      expect(find.text('Help & Support'), findsOneWidget);
    });

    testWidgets('NotificationsScreen preserves light background',
        (tester) async {
      await tester.pumpWidget(wrapPhase3Light(const NotificationsScreen()));
      await tester.pumpAndSettle();

      expect(effectiveScaffoldBg(tester), AppTheme.backgroundColor);
      expect(find.text('Notifications'), findsOneWidget);
    });
  });
}
