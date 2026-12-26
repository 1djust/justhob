import 'package:local_auth/local_auth.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'lifecycle_service.dart';

/// Service to handle biometric (fingerprint/face) authentication.
/// 
/// Flow:
/// 1. User logs in with email/password successfully.
/// 2. App asks if they want to enable biometric login.
/// 3. If yes, we store a flag and the credentials securely.
/// 4. Next time the app opens with a valid session or expired session, 
///    we show the biometric prompt and use credentials to auto-login.
class BiometricService {
  static final BiometricService _instance = BiometricService._internal();
  factory BiometricService() => _instance;
  BiometricService._internal();

  static bool _isAuthenticating = false;
  static bool _isAuthenticated = false;

  /// Returns whether biometric authentication has already succeeded in this session.
  static bool get isAuthenticated => _isAuthenticated;

  /// Resets the session flags (e.g. upon user logout).
  static void resetSession() {
    _isAuthenticating = false;
    _isAuthenticated = false;
  }

  final LocalAuthentication _auth = LocalAuthentication();
  final FlutterSecureStorage _storage = const FlutterSecureStorage(
    aOptions: AndroidOptions(encryptedSharedPreferences: true),
    iOptions: IOSOptions(
      accessibility: KeychainAccessibility.first_unlock_this_device,
    ),
  );

  static const String _biometricEnabledKey = 'biometric_enabled';
  static const String _biometricEmailKey = 'biometric_email';
  static const String _biometricPasswordKey = 'biometric_password';

  /// Check if the device supports and has enrolled biometric authentication.
  Future<bool> isDeviceSupported() async {
    try {
      final isSupported = await _auth.isDeviceSupported();
      final canCheck = await _auth.canCheckBiometrics;
      return isSupported && canCheck;
    } catch (e) {
      debugPrint('Caught error: $e');
      return false;
    }
  }

  /// Inspects hardware support separately from whether a fingerprint/FaceID is enrolled in OS Settings.
  Future<({bool hasHardware, bool hasEnrolledBiometrics})>
      checkBiometricReadiness() async {
    try {
      final hasHardware = await _auth.isDeviceSupported();
      final canCheck = await _auth.canCheckBiometrics;
      if (!canCheck) {
        return (hasHardware: hasHardware, hasEnrolledBiometrics: false);
      }
      final available = await _auth.getAvailableBiometrics();
      return (
        hasHardware: hasHardware || available.isNotEmpty,
        hasEnrolledBiometrics: available.isNotEmpty,
      );
    } on MissingPluginException {
      return (hasHardware: false, hasEnrolledBiometrics: false);
    } catch (e) {
      debugPrint('[BiometricService] checkBiometricReadiness error: $e');
      return (hasHardware: false, hasEnrolledBiometrics: false);
    }
  }

  /// Check if biometric login has been enabled by the user.
  Future<bool> isBiometricEnabled() async {
    try {
      final value = await _storage.read(key: _biometricEnabledKey);
      return value == 'true';
    } on MissingPluginException {
      return false;
    } catch (e) {
      debugPrint('[BiometricService] isBiometricEnabled error: $e');
      final lower = e.toString().toLowerCase();
      final isKeystoreCorruption = lower.contains('badpadding') ||
          lower.contains('aeadbadtag') ||
          lower.contains('keystore') ||
          lower.contains('cipher');
      if (isKeystoreCorruption) {
        // Only clear biometric keys on keystore corruption — never wipe unrelated
        // secure storage keys such as QuickUnlockService PIN hashes/salts.
        await disableBiometric();
      }
      return false;
    }
  }

  /// Enable biometric login and save credentials.
  Future<void> enableBiometric(String email, String password) async {
    try {
      await _storage.write(key: _biometricEnabledKey, value: 'true');
      await _storage.write(key: _biometricEmailKey, value: email.trim());
      await _storage.write(key: _biometricPasswordKey, value: password);
    } on MissingPluginException {
      return;
    } catch (e) {
      debugPrint('[BiometricService] enableBiometric error: $e');
    }
  }

  /// Returns the email linked to biometric login even if the password was cleared on logout.
  Future<String?> getStoredEmail() async {
    try {
      final email = await _storage.read(key: _biometricEmailKey);
      final trimmed = email?.trim();
      return (trimmed != null && trimmed.isNotEmpty) ? trimmed : null;
    } on MissingPluginException {
      return null;
    } catch (e) {
      debugPrint('[BiometricService] getStoredEmail error: $e');
      return null;
    }
  }

  /// Clears only the saved password (used on manual Log Out) while keeping the
  /// biometric preference and email so biometrics reactivate after re-login.
  Future<void> clearStoredPassword() async {
    resetSession();
    try {
      await _storage.delete(key: _biometricPasswordKey);
    } on MissingPluginException {
      return;
    } catch (e) {
      debugPrint('[BiometricService] clearStoredPassword error: $e');
    }
  }

  /// Disable biometric login.
  Future<void> disableBiometric() async {
    resetSession();
    try {
      await _storage.delete(key: _biometricEnabledKey);
      await _storage.delete(key: _biometricEmailKey);
      await _storage.delete(key: _biometricPasswordKey);
    } on MissingPluginException {
      return;
    } catch (e) {
      debugPrint('[BiometricService] disableBiometric error: $e');
    }
  }

  /// Get stored credentials
  Future<Map<String, String>?> getStoredCredentials() async {
    try {
      final email = await _storage.read(key: _biometricEmailKey);
      final password = await _storage.read(key: _biometricPasswordKey);
      if (email != null && password != null) {
        return {'email': email, 'password': password};
      }
    } on MissingPluginException {
      return null;
    } catch (e) {
      debugPrint('[BiometricService] getStoredCredentials error: $e');
    }
    return null;
  }

  /// Prompt the user for biometric authentication.
  /// Strictly guarantees a single active biometric prompt at any time.
  /// Pass [allowWhenAlreadyAuthenticated] as true for in-app re-verification flows
  /// (e.g., enabling biometrics inside Privacy & Security after unlocking the app).
  Future<bool> authenticate({bool allowWhenAlreadyAuthenticated = false}) async {
    if (_isAuthenticating ||
        (!allowWhenAlreadyAuthenticated && _isAuthenticated)) {
      debugPrint('[BiometricService] Skipping authenticate — already in progress or already authenticated.');
      return false;
    }

    _isAuthenticating = true;
    LifecycleService.setSystemPickerActive(true);
    try {
      final success = await _auth.authenticate(
        localizedReason: 'Scan your fingerprint to access PropertyStack',
        options: const AuthenticationOptions(
          stickyAuth: false, // Prevents Android OS from re-opening prompt when activity pauses/resumes
          biometricOnly: true,
          sensitiveTransaction: false, // Prevents Android requiring a secondary confirmation tap
          useErrorDialogs: true,
        ),
      );
      if (success) {
        _isAuthenticated = true;
      }
      return success;
    } catch (e) {
      debugPrint('[Biometric] Authentication error: $e');
      return false;
    } finally {
      await Future.delayed(const Duration(milliseconds: 500));
      LifecycleService.setSystemPickerActive(false);
      _isAuthenticating = false;
    }
  }
}
