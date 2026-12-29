import 'dart:convert';
import 'dart:math';
import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'biometric_service.dart';

/// Storage abstraction so unit and widget tests can verify PIN & returning-user
/// flows deterministically without native platform channel dependencies.
abstract class QuickUnlockStorage {
  Future<String?> read(String key);
  Future<void> write(String key, String value);
  Future<void> delete(String key);
}

class SecureQuickUnlockStorage implements QuickUnlockStorage {
  static const FlutterSecureStorage _secureStorage = FlutterSecureStorage(
    aOptions: AndroidOptions(encryptedSharedPreferences: true),
    iOptions: IOSOptions(
      accessibility: KeychainAccessibility.first_unlock_this_device,
    ),
  );

  const SecureQuickUnlockStorage();

  @override
  Future<String?> read(String key) async {
    try {
      return await _secureStorage.read(key: key);
    } on MissingPluginException {
      return null;
    } catch (e) {
      debugPrint('[QuickUnlockStorage] read error for $key: $e');
      return null;
    }
  }

  @override
  Future<void> write(String key, String value) async {
    try {
      await _secureStorage.write(key: key, value: value);
    } on MissingPluginException {
      return;
    } catch (e) {
      debugPrint('[QuickUnlockStorage] write error for $key: $e');
    }
  }

  @override
  Future<void> delete(String key) async {
    try {
      await _secureStorage.delete(key: key);
    } on MissingPluginException {
      return;
    } catch (e) {
      debugPrint('[QuickUnlockStorage] delete error for $key: $e');
    }
  }
}

class InMemoryQuickUnlockStorage implements QuickUnlockStorage {
  final Map<String, String> _store = <String, String>{};

  @override
  Future<String?> read(String key) async => _store[key];

  @override
  Future<void> write(String key, String value) async {
    _store[key] = value;
  }

  @override
  Future<void> delete(String key) async {
    _store.remove(key);
  }

  void clear() => _store.clear();
}

@immutable
class ReturningUserProfile {
  final String email;
  final String? fullName;
  final String firstName;
  final String initials;
  final int failedPinAttempts;

  const ReturningUserProfile({
    required this.email,
    required this.firstName,
    required this.initials,
    this.fullName,
    this.failedPinAttempts = 0,
  });

  bool get isPinLocked =>
      failedPinAttempts >= QuickUnlockService.maxPinAttempts;

  int get remainingAttempts =>
      max(0, QuickUnlockService.maxPinAttempts - failedPinAttempts);

  /// Derives a friendly first name from [fullName], falling back to the email prefix.
  static String deriveFirstName({String? fullName, required String email}) {
    final cleanedName = fullName?.trim() ?? '';
    if (cleanedName.isNotEmpty) {
      final parts = cleanedName.split(RegExp(r'\s+'));
      return _capitalizeWord(parts.first);
    }

    final localPart = email.trim().split('@').first;
    final tokens = localPart
        .split(RegExp(r'[._\-+0-9]+'))
        .where((token) => token.trim().isNotEmpty)
        .toList();

    if (tokens.isNotEmpty) {
      return _capitalizeWord(tokens.first);
    }
    return localPart.isNotEmpty ? _capitalizeWord(localPart) : 'User';
  }

  /// Derives 1–2 uppercase avatar initials (e.g. "Justus Adeyemi" -> "JA").
  static String deriveInitials({String? fullName, required String email}) {
    final cleanedName = fullName?.trim() ?? '';
    if (cleanedName.isNotEmpty) {
      final parts = cleanedName
          .split(RegExp(r'\s+'))
          .where((part) => part.isNotEmpty)
          .toList();
      if (parts.length >= 2) {
        return '${parts[0][0]}${parts[1][0]}'.toUpperCase();
      }
      if (parts.length == 1) {
        final word = parts.first;
        return (word.length >= 2 ? word.substring(0, 2) : word[0])
            .toUpperCase();
      }
    }

    final localPart = email.trim().split('@').first;
    final tokens = localPart
        .split(RegExp(r'[._\-+0-9]+'))
        .where((token) => token.trim().isNotEmpty)
        .toList();

    if (tokens.length >= 2) {
      return '${tokens[0][0]}${tokens[1][0]}'.toUpperCase();
    }
    if (tokens.length == 1) {
      final word = tokens.first;
      return (word.length >= 2 ? word.substring(0, 2) : word[0]).toUpperCase();
    }
    return localPart.isNotEmpty ? localPart[0].toUpperCase() : 'U';
  }

  static String _capitalizeWord(String input) {
    if (input.isEmpty) return input;
    if (input.length == 1) return input.toUpperCase();
    return '${input[0].toUpperCase()}${input.substring(1)}';
  }
}

@immutable
class PinVerifyResult {
  final bool isSuccess;
  final bool isLockedOut;
  final int remainingAttempts;
  final Map<String, String>? credentials;

  const PinVerifyResult({
    required this.isSuccess,
    required this.isLockedOut,
    required this.remainingAttempts,
    this.credentials,
  });
}

/// Manages device-level returning-user metadata, salted 4-digit PIN hashing,
/// lockout protection, and credential synchronization with [BiometricService].
class QuickUnlockService {
  static QuickUnlockService _instance = QuickUnlockService._internal(
    const SecureQuickUnlockStorage(),
  );

  factory QuickUnlockService() => _instance;

  QuickUnlockService._internal(this._storage);

  /// Creates an isolated instance backed by custom [storage] (useful for tests).
  QuickUnlockService.withStorage(this._storage);

  /// Overrides the singleton storage for widget/integration testing and resets cleanly.
  @visibleForTesting
  static void debugOverrideStorage(QuickUnlockStorage storage) {
    _instance = QuickUnlockService._internal(storage).._hasLoadedOnce = true;
  }

  @visibleForTesting
  static void debugResetDefaultStorage() {
    _instance = QuickUnlockService._internal(const SecureQuickUnlockStorage());
  }

  final QuickUnlockStorage _storage;
  ReturningUserProfile? _cachedProfile;
  bool _hasLoadedOnce = false;

  /// Synchronously returns the preloaded returning-user profile (if initialized).
  ReturningUserProfile? get cachedReturningUser => _cachedProfile;

  /// Whether [init] or a profile read/write has completed in this process.
  bool get isInitialized => _hasLoadedOnce;

  /// Preloads returning-user metadata during app startup so `/login` renders on frame 0 without flicker.
  Future<ReturningUserProfile?> init() => getReturningUser();

  static const int pinLength = 4;
  static const int maxPinAttempts = 5;
  static const int _hashIterations = 2500;

  static const String _emailKey = 'quick_unlock_email';
  static const String _passwordKey = 'quick_unlock_password';
  static const String _fullNameKey = 'quick_unlock_full_name';
  static const String _pinHashKey = 'quick_unlock_pin_hash';
  static const String _pinSaltKey = 'quick_unlock_pin_salt';
  static const String _failedAttemptsKey = 'quick_unlock_failed_attempts';
  static const String _activeKey = 'quick_unlock_active';
  static const String _manualLogoutKey = 'quick_unlock_manual_logout';

  static final RegExp _fourDigitPinRegex = RegExp(r'^\d{4}$');

  static bool isValidPinFormat(String pin) => _fourDigitPinRegex.hasMatch(pin);

  /// Rejects easily guessed PINs: repeated digits (1111) or straight sequences (1234, 4321).
  static bool isWeakPin(String pin) {
    if (!isValidPinFormat(pin)) return true;
    final digits = pin.split('').map(int.parse).toList();
    final isAllSame = digits.every((digit) => digit == digits.first);
    var isAscending = true;
    var isDescending = true;
    for (var i = 1; i < digits.length; i++) {
      if (digits[i] != digits[i - 1] + 1) isAscending = false;
      if (digits[i] != digits[i - 1] - 1) isDescending = false;
    }
    return isAllSame || isAscending || isDescending;
  }

  /// Returns the saved returning-user profile if a 4-digit PIN is active (not manually logged out).
  Future<ReturningUserProfile?> getReturningUser() async {
    final activeFlag = await _storage.read(_activeKey);
    if (activeFlag == 'false') {
      _cachedProfile = null;
      _hasLoadedOnce = true;
      return null;
    }

    final email = await _storage.read(_emailKey);
    final password = await _storage.read(_passwordKey);
    final pinHash = await _storage.read(_pinHashKey);
    final pinSalt = await _storage.read(_pinSaltKey);

    if (email == null ||
        email.trim().isEmpty ||
        password == null ||
        password.isEmpty ||
        pinHash == null ||
        pinHash.isEmpty ||
        pinSalt == null ||
        pinSalt.isEmpty) {
      _cachedProfile = null;
      _hasLoadedOnce = true;
      return null;
    }

    final fullName = await _storage.read(_fullNameKey);
    final failedRaw = await _storage.read(_failedAttemptsKey);
    final failedAttempts = int.tryParse(failedRaw ?? '0') ?? 0;

    final profile = ReturningUserProfile(
      email: email.trim(),
      fullName: (fullName != null && fullName.trim().isNotEmpty)
          ? fullName.trim()
          : null,
      firstName: ReturningUserProfile.deriveFirstName(
        fullName: fullName,
        email: email,
      ),
      initials: ReturningUserProfile.deriveInitials(
        fullName: fullName,
        email: email,
      ),
      failedPinAttempts: failedAttempts,
    );
    _cachedProfile = profile;
    _hasLoadedOnce = true;
    return profile;
  }

  /// Checks whether [email] already has an active 4-digit PIN on this device.
  Future<bool> hasPinForEmail(String email) async {
    final profile = await getReturningUser();
    if (profile == null) return false;
    return profile.email.toLowerCase() == email.trim().toLowerCase();
  }

  /// Checks whether [email] already configured a PIN hash on this device (even if paused by manual logout).
  Future<bool> hasStoredPinForEmail(String email) async {
    final savedEmail = await _storage.read(_emailKey);
    final pinHash = await _storage.read(_pinHashKey);
    final pinSalt = await _storage.read(_pinSaltKey);
    if (savedEmail == null ||
        pinHash == null ||
        pinHash.isEmpty ||
        pinSalt == null ||
        pinSalt.isEmpty) {
      return false;
    }
    return savedEmail.trim().toLowerCase() == email.trim().toLowerCase();
  }

  /// Whether the user explicitly tapped Log Out and has not signed back in yet.
  Future<bool> isManuallyLoggedOut() async {
    final value = await _storage.read(_manualLogoutKey);
    return value == 'true';
  }

  /// Deactivates quick-unlock PIN & biometric auto-prompt on manual Log Out
  /// and removes stored passwords so the user lands on the Email & Password screen.
  Future<void> deactivateOnManualLogout() async {
    _cachedProfile = null;
    _hasLoadedOnce = true;
    await _storage.write(_activeKey, 'false');
    await _storage.write(_manualLogoutKey, 'true');
    await _storage.delete(_passwordKey);
    if (_storage is SecureQuickUnlockStorage) {
      try {
        await BiometricService().clearStoredPassword();
      } catch (e) {
        debugPrint('[QuickUnlockService] biometric password clear failed: $e');
      }
    }
  }

  /// Reactivates an existing user's saved PIN after they sign back in with Email & Password.
  Future<void> reactivateAfterPasswordLogin({
    required String email,
    required String password,
    String? fullName,
  }) async {
    final normalizedEmail = email.trim();
    final storedEmail = (await _storage.read(_emailKey))?.trim();
    if (storedEmail != null &&
        storedEmail.isNotEmpty &&
        storedEmail.toLowerCase() != normalizedEmail.toLowerCase()) {
      // Never pair a previous user's saved email with a different user's password.
      await _storage.write(_emailKey, normalizedEmail);
      await _storage.delete(_pinHashKey);
      await _storage.delete(_pinSaltKey);
      await _storage.write(_activeKey, 'false');
    } else if (storedEmail == null || storedEmail.isEmpty) {
      await _storage.write(_emailKey, normalizedEmail);
    }
    await _storage.write(_passwordKey, password);
    if (storedEmail == null ||
        storedEmail.isEmpty ||
        storedEmail.toLowerCase() == normalizedEmail.toLowerCase()) {
      await _storage.write(_activeKey, 'true');
    }
    await _storage.delete(_manualLogoutKey);
    await _storage.write(_failedAttemptsKey, '0');
    await syncUpdatedPassword(email: normalizedEmail, newPassword: password);
    if (fullName != null && fullName.trim().isNotEmpty) {
      await _storage.write(_fullNameKey, fullName.trim());
    }
    await getReturningUser();
  }

  /// Stores the returning-user profile, encrypted login credentials, and salted PIN hash.
  Future<void> savePinAndUser({
    required String email,
    required String password,
    required String pin,
    String? fullName,
  }) async {
    if (!isValidPinFormat(pin)) {
      throw ArgumentError('PIN must be exactly 4 digits.');
    }

    final normalizedEmail = email.trim();
    final salt = _generateRandomSalt();
    final hash = _derivePinHash(pin: pin, saltBase64: salt);

    await _storage.write(_emailKey, normalizedEmail);
    await _storage.write(_passwordKey, password);
    if (fullName != null && fullName.trim().isNotEmpty) {
      await _storage.write(_fullNameKey, fullName.trim());
    } else {
      await _storage.delete(_fullNameKey);
    }
    await _storage.write(_pinSaltKey, salt);
    await _storage.write(_pinHashKey, hash);
    await _storage.write(_failedAttemptsKey, '0');
    await _storage.write(_activeKey, 'true');
    await _storage.delete(_manualLogoutKey);

    final cleanedFullName =
        (fullName != null && fullName.trim().isNotEmpty) ? fullName.trim() : null;
    _cachedProfile = ReturningUserProfile(
      email: normalizedEmail,
      fullName: cleanedFullName,
      firstName: ReturningUserProfile.deriveFirstName(
        fullName: cleanedFullName,
        email: normalizedEmail,
      ),
      initials: ReturningUserProfile.deriveInitials(
        fullName: cleanedFullName,
        email: normalizedEmail,
      ),
      failedPinAttempts: 0,
    );
    _hasLoadedOnce = true;

    await _dropBiometricForOtherAccount(normalizedEmail);
  }

  /// Clears the PIN failure counter after the user re-verifies with their password.
  Future<void> resetFailedAttempts() async {
    await _storage.write(_failedAttemptsKey, '0');
    await getReturningUser();
  }

  /// Clears any saved returning-user PIN/biometric credentials belonging to a different account.
  Future<void> clearIfDifferentAccount(String email) async {
    final normalizedEmail = email.trim();
    final savedEmail = await _storage.read(_emailKey);
    if (savedEmail != null &&
        savedEmail.trim().toLowerCase() != normalizedEmail.toLowerCase()) {
      await clearReturningUser();
    }
    await _dropBiometricForOtherAccount(normalizedEmail);
  }

  /// Prevents fingerprint unlock from signing into a previous account on this device.
  Future<void> _dropBiometricForOtherAccount(String email) async {
    if (_storage is! SecureQuickUnlockStorage) return;
    try {
      final bio = BiometricService();
      final bioEmail = (await bio.getStoredEmail())?.trim().toLowerCase();
      if (bioEmail != null && bioEmail != email.toLowerCase()) {
        await bio.disableBiometric();
      }
    } catch (e) {
      debugPrint('[QuickUnlockService] biometric account check failed: $e');
    }
  }

  /// Updates the saved display name when a user completes onboarding or edits their profile.
  Future<void> syncUserDisplayName({
    required String email,
    String? fullName,
  }) async {
    final savedEmail = await _storage.read(_emailKey);
    if (savedEmail == null ||
        savedEmail.trim().toLowerCase() != email.trim().toLowerCase()) {
      return;
    }
    if (fullName != null && fullName.trim().isNotEmpty) {
      await _storage.write(_fullNameKey, fullName.trim());
      await getReturningUser();
    }
  }

  /// Updates stored password after an in-app password change so PIN & biometrics stay valid.
  Future<void> syncUpdatedPassword({
    required String email,
    required String newPassword,
  }) async {
    final savedEmail = await _storage.read(_emailKey);
    if (savedEmail != null &&
        savedEmail.trim().toLowerCase() == email.trim().toLowerCase()) {
      await _storage.write(_passwordKey, newPassword);
    }

    if (_storage is! SecureQuickUnlockStorage) return;
    try {
      final bio = BiometricService();
      if (await bio.isBiometricEnabled()) {
        final bioEmail = (await bio.getStoredEmail())?.trim().toLowerCase();
        if (bioEmail == email.trim().toLowerCase()) {
          await bio.enableBiometric(email.trim(), newPassword);
        }
      }
    } catch (e) {
      debugPrint('[QuickUnlockService] biometric password sync failed: $e');
    }
  }

  /// Returns stored credentials for the current returning user (used after biometric verification).
  Future<Map<String, String>?> getStoredCredentials() async {
    final email = await _storage.read(_emailKey);
    final password = await _storage.read(_passwordKey);
    if (email != null &&
        email.trim().isNotEmpty &&
        password != null &&
        password.isNotEmpty) {
      return {'email': email.trim(), 'password': password};
    }
    return null;
  }

  /// Verifies a 4-digit [pin] against the salted hash with brute-force attempt limiting.
  Future<PinVerifyResult> verifyPin(String pin) async {
    final activeFlag = await _storage.read(_activeKey);
    if (activeFlag == 'false') {
      return const PinVerifyResult(
        isSuccess: false,
        isLockedOut: false,
        remainingAttempts: 0,
      );
    }

    final email = await _storage.read(_emailKey);
    final password = await _storage.read(_passwordKey);
    final storedHash = await _storage.read(_pinHashKey);
    final storedSalt = await _storage.read(_pinSaltKey);

    if (email == null ||
        password == null ||
        storedHash == null ||
        storedSalt == null) {
      return const PinVerifyResult(
        isSuccess: false,
        isLockedOut: false,
        remainingAttempts: 0,
      );
    }

    final failedRaw = await _storage.read(_failedAttemptsKey);
    final currentFailures = int.tryParse(failedRaw ?? '0') ?? 0;

    if (currentFailures >= maxPinAttempts) {
      return const PinVerifyResult(
        isSuccess: false,
        isLockedOut: true,
        remainingAttempts: 0,
      );
    }

    if (!isValidPinFormat(pin)) {
      final updatedFailures = currentFailures + 1;
      await _storage.write(_failedAttemptsKey, '$updatedFailures');
      await getReturningUser();
      return PinVerifyResult(
        isSuccess: false,
        isLockedOut: updatedFailures >= maxPinAttempts,
        remainingAttempts: max(0, maxPinAttempts - updatedFailures),
      );
    }

    final candidateHash = _derivePinHash(pin: pin, saltBase64: storedSalt);
    final matches = _constantTimeEquals(candidateHash, storedHash);

    if (matches) {
      await _storage.write(_failedAttemptsKey, '0');
      await getReturningUser();
      return PinVerifyResult(
        isSuccess: true,
        isLockedOut: false,
        remainingAttempts: maxPinAttempts,
        credentials: {'email': email.trim(), 'password': password},
      );
    }

    final updatedFailures = currentFailures + 1;
    await _storage.write(_failedAttemptsKey, '$updatedFailures');
    await getReturningUser();
    return PinVerifyResult(
      isSuccess: false,
      isLockedOut: updatedFailures >= maxPinAttempts,
      remainingAttempts: max(0, maxPinAttempts - updatedFailures),
    );
  }

  /// Checks whether biometric unlock remains enabled on real device storage.
  Future<bool> isBiometricEnabledForCurrentStorage() async {
    if (_storage is! SecureQuickUnlockStorage) return false;
    return BiometricService().isBiometricEnabled();
  }

  /// Wipes all returning-user profile & PIN data on this device ("Switch account").
  Future<void> clearReturningUser() async {
    _cachedProfile = null;
    _hasLoadedOnce = true;
    await _storage.delete(_emailKey);
    await _storage.delete(_passwordKey);
    await _storage.delete(_fullNameKey);
    await _storage.delete(_pinHashKey);
    await _storage.delete(_pinSaltKey);
    await _storage.delete(_failedAttemptsKey);
    await _storage.delete(_activeKey);
    await _storage.delete(_manualLogoutKey);
  }

  static String _generateRandomSalt() {
    final rng = Random.secure();
    final bytes = List<int>.generate(16, (_) => rng.nextInt(256));
    return base64UrlEncode(bytes);
  }

  static String _derivePinHash({
    required String pin,
    required String saltBase64,
  }) {
    final saltBytes = utf8.encode(saltBase64);
    final hmac = Hmac(sha256, saltBytes);
    List<int> digest = hmac.convert(utf8.encode(pin)).bytes;
    for (var i = 1; i < _hashIterations; i++) {
      digest = hmac.convert(digest).bytes;
    }
    return base64UrlEncode(digest);
  }

  static bool _constantTimeEquals(String a, String b) {
    final aUnits = a.codeUnits;
    final bUnits = b.codeUnits;
    if (aUnits.length != bUnits.length) return false;
    var diff = 0;
    for (var i = 0; i < aUnits.length; i++) {
      diff |= aUnits[i] ^ bUnits[i];
    }
    return diff == 0;
  }
}
