import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:propertystack_mobile/core/network/api_client.dart';
import 'package:propertystack_mobile/core/services/quick_unlock_service.dart';
import 'package:propertystack_mobile/features/auth/data/auth_repository.dart';
import 'package:propertystack_mobile/features/auth/domain/user.dart';
import 'package:propertystack_mobile/features/auth/presentation/auth_notifier.dart';
import 'package:propertystack_mobile/features/auth/presentation/login_screen.dart';

class _FakeAuthRepository extends AuthRepository {
  _FakeAuthRepository() : super(ApiClient());

  @override
  Future<User?> login(String email, String password) async {
    if (password == 'Secret123!') {
      return User(
        id: 'u1',
        email: email.trim(),
        name: 'Justus Adeyemi',
      );
    }
    throw Exception('Invalid email or password.');
  }
}

class _RecordingAuthNotifier extends StateNotifier<AsyncValue<User?>>
    implements AuthNotifier {
  _RecordingAuthNotifier() : super(const AsyncValue.data(null));

  final List<String> loginCalls = [];

  @override
  Future<void> login(String email, String password) async {
    loginCalls.add('$email|$password');
    state = AsyncValue.data(
      User(id: 'u1', email: email, name: 'Justus Adeyemi'),
    );
  }

  @override
  Future<void> checkAuth() async {}

  @override
  Future<void> refreshUserSilently() async {}

  @override
  void setUser(User? user) => state = AsyncValue.data(user);

  @override
  Future<void> logout() async {
    await QuickUnlockService().deactivateOnManualLogout();
    state = const AsyncValue.data(null);
  }

  /// Simulates closing & reopening the app (cold start / background auto-lock).
  void simulateColdAppReopen() {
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

  @override
  String? lastError;
}

void main() {
  late InMemoryQuickUnlockStorage storage;
  late _RecordingAuthNotifier auth;
  late _FakeAuthRepository fakeRepo;

  setUp(() async {
    storage = InMemoryQuickUnlockStorage();
    QuickUnlockService.debugOverrideStorage(storage);
    auth = _RecordingAuthNotifier();
    fakeRepo = _FakeAuthRepository();
  });

  tearDown(QuickUnlockService.debugResetDefaultStorage);

  Future<void> pumpLogin(WidgetTester tester, {Key? loginKey}) async {
    tester.view.physicalSize = const Size(1080, 2340);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          authStateProvider.overrideWith((ref) => auth),
          authRepositoryProvider.overrideWithValue(fakeRepo),
        ],
        child: MaterialApp(home: LoginScreen(key: loginKey)),
      ),
    );
    await tester.pumpAndSettle();
  }

  Future<void> enterPin(WidgetTester tester, String pin) async {
    for (final digit in pin.split('')) {
      await tester.tap(find.text(digit).last);
      await tester.pump();
    }
    await tester.pump(const Duration(milliseconds: 200));
    await tester.pumpAndSettle();
    await tester.pump();
  }

  testWidgets('new users still see the email & password sign-in screen',
      (tester) async {
    await pumpLogin(tester);

    expect(find.text('Sign in to your PropertyStack account'), findsOneWidget);
    expect(find.text('Create Account'), findsOneWidget);
    expect(find.textContaining('Welcome back,'), findsNothing);
  });

  testWidgets(
      'first-time login prompts 4-digit PIN setup and shows Welcome back screen on next open',
      (tester) async {
    await pumpLogin(tester, loginKey: const ValueKey('first_open'));

    final fields = find.byType(TextFormField);
    await tester.enterText(fields.at(0), 'justus@example.com');
    await tester.enterText(fields.at(1), 'Secret123!');
    await tester.tap(find.widgetWithText(ElevatedButton, 'Sign In'));
    await tester.pumpAndSettle();

    // Step 1: Create PIN sheet opens; weak PIN is rejected
    expect(find.text('Create your 4-digit PIN'), findsOneWidget);
    await enterPin(tester, '1234');
    expect(
      find.text('Choose a less predictable PIN (avoid 1234 or 1111).'),
      findsOneWidget,
    );

    // Step 2: Enter strong PIN and confirm
    await enterPin(tester, '1357');
    expect(find.text('Confirm your PIN'), findsOneWidget);
    await enterPin(tester, '1357');

    expect(auth.state.value?.email, 'justus@example.com');
    expect(await QuickUnlockService().hasPinForEmail('justus@example.com'), isTrue);

    // Simulate closing and re-opening the app (cold start / background lock)
    auth.simulateColdAppReopen();
    await pumpLogin(tester, loginKey: const ValueKey('second_open'));

    expect(find.text('Welcome back, Justus'), findsOneWidget);
    expect(find.text('JA'), findsOneWidget);
    expect(find.text('Enter your PIN to continue'), findsOneWidget);
  });

  testWidgets(
      'manual Log Out shows Email & Password screen, and signing back in reactivates PIN without re-prompting setup',
      (tester) async {
    await QuickUnlockService().savePinAndUser(
      email: 'justus@example.com',
      password: 'Secret123!',
      pin: '1357',
      fullName: 'Justus Adeyemi',
    );

    // User explicitly taps Profile -> Log Out
    await auth.logout();
    await pumpLogin(tester, loginKey: const ValueKey('after_manual_logout'));

    expect(find.text('Sign in to your PropertyStack account'), findsOneWidget);
    expect(find.textContaining('Welcome back,'), findsNothing);

    // User signs back in with Email & Password -> no PIN setup prompt needed
    final fields = find.byType(TextFormField);
    await tester.enterText(fields.at(0), 'justus@example.com');
    await tester.enterText(fields.at(1), 'Secret123!');
    await tester.tap(find.widgetWithText(ElevatedButton, 'Sign In'));
    await tester.pumpAndSettle();

    expect(find.text('Create your 4-digit PIN'), findsNothing);
    expect(auth.state.value?.email, 'justus@example.com');

    // Next time user closes & reopens the app -> PIN screen is back!
    auth.simulateColdAppReopen();
    await pumpLogin(tester, loginKey: const ValueKey('reopen_after_relogin'));

    expect(find.text('Welcome back, Justus'), findsOneWidget);
    expect(find.text('JA'), findsOneWidget);
  });

  group('returning user', () {
    setUp(() async {
      await QuickUnlockService().savePinAndUser(
        email: 'justus@example.com',
        password: 'Secret123!',
        pin: '1357',
        fullName: 'Justus Adeyemi',
      );
    });

    testWidgets('sees personalised PIN screen and unlocks with correct PIN',
        (tester) async {
      await pumpLogin(tester);

      expect(find.text('Welcome back, Justus'), findsOneWidget);
      expect(find.text('JA'), findsOneWidget);
      expect(find.text('Enter your PIN to continue'), findsOneWidget);
      expect(find.text('Use fingerprint'), findsNothing);
      expect(find.byIcon(Icons.fingerprint_rounded), findsOneWidget);
      expect(find.text('Forgot PIN?'), findsOneWidget);
      expect(find.text('Not Justus? Switch account'), findsOneWidget);

      await enterPin(tester, '1357');

      expect(auth.loginCalls, ['justus@example.com|Secret123!']);
    });

    testWidgets('wrong PIN shows remaining attempts and does not sign in',
        (tester) async {
      await pumpLogin(tester);

      await enterPin(tester, '2468');

      expect(find.text('Incorrect PIN. 4 attempts remaining.'), findsOneWidget);
      expect(auth.loginCalls, isEmpty);
    });

    testWidgets('Forgot PIN verifies password and saves a new 4-digit PIN',
        (tester) async {
      await pumpLogin(tester);

      await tester.tap(find.text('Forgot PIN?'));
      await tester.pumpAndSettle();

      expect(find.text('Verify your password'), findsOneWidget);
      expect(find.text('justus@example.com'), findsOneWidget);

      await tester.enterText(find.byType(TextField).last, 'Secret123!');
      await tester.tap(find.widgetWithText(ElevatedButton, 'Continue'));
      await tester.pumpAndSettle();

      expect(find.text('Set a new 4-digit PIN'), findsOneWidget);
      await enterPin(tester, '2580');
      expect(find.text('Confirm your PIN'), findsOneWidget);
      await enterPin(tester, '2580');

      final verifyNew = await QuickUnlockService().verifyPin('2580');
      expect(verifyNew.isSuccess, isTrue);
      expect(auth.state.value?.email, 'justus@example.com');
    });

    testWidgets('switch account clears saved user and returns to fresh login',
        (tester) async {
      await pumpLogin(tester);

      await tester.tap(find.text('Not Justus? Switch account'));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(TextButton, 'Switch account'));
      await tester.pumpAndSettle();

      expect(find.text('Sign in to your PropertyStack account'), findsOneWidget);
      expect(await QuickUnlockService().getReturningUser(), isNull);
    });
  });
}
