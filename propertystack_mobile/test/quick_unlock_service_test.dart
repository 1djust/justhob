import 'package:flutter_test/flutter_test.dart';
import 'package:propertystack_mobile/core/services/quick_unlock_service.dart';

void main() {
  group('ReturningUserProfile name helpers', () {
    test('derives first name and initials from full name', () {
      expect(
        ReturningUserProfile.deriveFirstName(
          fullName: 'justus adeyemi',
          email: 'j@example.com',
        ),
        'Justus',
      );
      expect(
        ReturningUserProfile.deriveInitials(
          fullName: 'Justus Adeyemi',
          email: 'j@example.com',
        ),
        'JA',
      );
    });

    test('falls back to email prefix when name is missing', () {
      expect(
        ReturningUserProfile.deriveFirstName(email: 'ada.obi@example.com'),
        'Ada',
      );
      expect(
        ReturningUserProfile.deriveInitials(email: 'ada.obi@example.com'),
        'AO',
      );
    });
  });

  group('QuickUnlockService PIN rules', () {
    late QuickUnlockService service;

    setUp(() {
      service = QuickUnlockService.withStorage(InMemoryQuickUnlockStorage());
    });

    test('flags weak and malformed PINs', () {
      expect(QuickUnlockService.isWeakPin('1111'), isTrue);
      expect(QuickUnlockService.isWeakPin('1234'), isTrue);
      expect(QuickUnlockService.isWeakPin('9876'), isTrue);
      expect(QuickUnlockService.isWeakPin('12a4'), isTrue);
      expect(QuickUnlockService.isWeakPin('1357'), isFalse);
    });

    test('has no returning user before a PIN is saved', () async {
      expect(await service.getReturningUser(), isNull);
    });

    test('saves profile and unlocks with the correct PIN', () async {
      await service.savePinAndUser(
        email: 'justus@example.com',
        password: 'Secret123!',
        pin: '1357',
        fullName: 'Justus Adeyemi',
      );

      final profile = await service.getReturningUser();
      expect(profile?.firstName, 'Justus');
      expect(profile?.initials, 'JA');
      expect(await service.hasPinForEmail('JUSTUS@example.com'), isTrue);

      final result = await service.verifyPin('1357');
      expect(result.isSuccess, isTrue);
      expect(result.credentials?['password'], 'Secret123!');
    });

    test('locks out after five wrong PINs and resets after re-verification',
        () async {
      await service.savePinAndUser(
        email: 'justus@example.com',
        password: 'Secret123!',
        pin: '1357',
      );

      PinVerifyResult? last;
      for (var i = 0; i < QuickUnlockService.maxPinAttempts; i++) {
        last = await service.verifyPin('2468');
      }
      expect(last?.isLockedOut, isTrue);

      final blocked = await service.verifyPin('1357');
      expect(blocked.isSuccess, isFalse);
      expect(blocked.isLockedOut, isTrue);

      await service.resetFailedAttempts();
      expect((await service.verifyPin('1357')).isSuccess, isTrue);
    });

    test('clearReturningUser removes the saved account', () async {
      await service.savePinAndUser(
        email: 'justus@example.com',
        password: 'Secret123!',
        pin: '1357',
      );
      await service.clearReturningUser();
      expect(await service.getReturningUser(), isNull);
    });

    test(
        'manual logout hides returning-user PIN screen until user signs back in with password',
        () async {
      await service.savePinAndUser(
        email: 'justus@example.com',
        password: 'Secret123!',
        pin: '1357',
        fullName: 'Justus Adeyemi',
      );

      await service.deactivateOnManualLogout();

      expect(await service.getReturningUser(), isNull);
      expect(service.cachedReturningUser, isNull);
      expect(await service.isManuallyLoggedOut(), isTrue);
      expect(await service.hasStoredPinForEmail('justus@example.com'), isTrue);

      await service.reactivateAfterPasswordLogin(
        email: 'justus@example.com',
        password: 'Secret123!',
        fullName: 'Justus Adeyemi',
      );

      expect(await service.isManuallyLoggedOut(), isFalse);
      final restored = await service.getReturningUser();
      expect(restored?.firstName, 'Justus');
      expect((await service.verifyPin('1357')).isSuccess, isTrue);
    });

    test('verifyPin returns unsuccessful when deactivated on manual logout',
        () async {
      await service.savePinAndUser(
        email: 'justus@example.com',
        password: 'Secret123!',
        pin: '1357',
      );
      await service.deactivateOnManualLogout();

      final result = await service.verifyPin('1357');
      expect(result.isSuccess, isFalse);
      expect(result.isLockedOut, isFalse);
      expect(result.remainingAttempts, 0);
    });

    test('verifyPin updates cached failedPinAttempts even for malformed PINs',
        () async {
      await service.savePinAndUser(
        email: 'justus@example.com',
        password: 'Secret123!',
        pin: '1357',
      );

      final result = await service.verifyPin('12ab');
      expect(result.isSuccess, isFalse);
      expect(result.remainingAttempts, QuickUnlockService.maxPinAttempts - 1);
      expect(service.cachedReturningUser?.failedPinAttempts, 1);
    });

    test(
        'clearIfDifferentAccount clears previous user PIN and preserves same user PIN',
        () async {
      await service.savePinAndUser(
        email: 'justus@example.com',
        password: 'Secret123!',
        pin: '1357',
        fullName: 'Justus Adeyemi',
      );

      // Same account (case-insensitive) preserves PIN
      await service.clearIfDifferentAccount('JUSTUS@example.com');
      expect(await service.hasStoredPinForEmail('justus@example.com'), isTrue);

      // Different account clears saved PIN
      await service.clearIfDifferentAccount('other@example.com');
      expect(await service.getReturningUser(), isNull);
      expect(await service.hasStoredPinForEmail('justus@example.com'), isFalse);
    });
  });
}
