import 'dart:async';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../features/auth/presentation/auth_notifier.dart';
import '../../features/auth/presentation/login_screen.dart';
import 'biometric_service.dart';

final lifecycleServiceProvider = Provider<LifecycleService>((ref) {
  final service = LifecycleService(ref);
  service.init();
  ref.onDispose(() => service.dispose());
  return service;
});

class LifecycleService extends WidgetsBindingObserver {
  final Ref _ref;
  final Duration gracePeriod;
  Timer? _logoutTimer;

  LifecycleService(
    this._ref, {
    this.gracePeriod = const Duration(seconds: 3),
  });

  /// Flag indicating whether an intentional in-app system intent
  /// (such as Camera, Gallery, File Picker, or Share sheet) is currently active.
  /// When active, temporary OS backgrounding (paused state) will not trigger auto-logout.
  static bool _isSystemPickerActive = false;

  /// True only while [LifecycleService] is locking the session due to background timeout
  /// (so quick-unlock PIN stays active, unlike an explicit manual Log Out).
  static bool _isBackgroundAutoLockActive = false;

  static bool get isBackgroundAutoLockActive => _isBackgroundAutoLockActive;

  static bool get isSystemPickerActive => _isSystemPickerActive;

  static void setSystemPickerActive(bool active) {
    _isSystemPickerActive = active;
    debugPrint('[LifecycleService] isSystemPickerActive set to: $active');
  }

  /// Wraps any asynchronous system picker or native intent call so that
  /// the app knows not to terminate the user session when the OS temporarily pauses Flutter.
  static Future<T> wrapSystemPicker<T>(Future<T> Function() action) async {
    setSystemPickerActive(true);
    try {
      return await action();
    } finally {
      // Small debounce delay to ensure OS lifecycle transition settles back to resumed
      await Future.delayed(const Duration(milliseconds: 1000));
      setSystemPickerActive(false);
    }
  }

  void init() {
    WidgetsBinding.instance.addObserver(this);
  }

  void dispose() {
    _logoutTimer?.cancel();
    _logoutTimer = null;
    WidgetsBinding.instance.removeObserver(this);
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    debugPrint('[LifecycleService] State changed to: $state');

    if (state == AppLifecycleState.resumed) {
      if (_logoutTimer != null) {
        debugPrint('[LifecycleService] App resumed before grace period elapsed. Cancelling auto-logout.');
        _logoutTimer?.cancel();
        _logoutTimer = null;
      }
      return;
    }
    
    // Check if user is currently logged in before evaluating auto-logout
    final authState = _ref.read(authStateProvider);
    final isLoggedIn = authState.hasValue && authState.value != null;

    if (!isLoggedIn) return;

    // Detect if app is entering background / minimized state
    final isBackgrounded = state == AppLifecycleState.paused ||
                           state == AppLifecycleState.hidden;

    if (isBackgrounded) {
      if (_isSystemPickerActive) {
        debugPrint('[LifecycleService] App paused due to active system picker/native dialog. Preserving session.');
        return;
      }

      // If already scheduled, allow existing timer to continue
      if (_logoutTimer != null) return;

      debugPrint('[LifecycleService] Security: App minimized or switched away. Starting ${gracePeriod.inSeconds}s auto-logout timer...');
      _logoutTimer = Timer(gracePeriod, () {
        debugPrint('[LifecycleService] Security: Grace period elapsed. Triggering auto-logout.');
        _performAutoLogout();
        _logoutTimer = null;
      });
    }
  }

  Future<void> _performAutoLogout() async {
    // Skip redundant logout if user already signed out manually during the grace period
    final authState = _ref.read(authStateProvider);
    final isLoggedIn = authState.hasValue && authState.value != null;
    if (!isLoggedIn) {
      debugPrint('[LifecycleService] User already signed out; skipping auto-logout.');
      return;
    }

    _isBackgroundAutoLockActive = true;
    try {
      // Reset biometric session & login auto prompt so user is cleanly prompted on return
      BiometricService.resetSession();
      LoginScreen.resetAutoPrompt();

      // Invalidate session locally and on the server while keeping quick-unlock PIN active
      await _ref.read(authStateProvider.notifier).logout();
    } catch (e) {
      debugPrint('[LifecycleService] Error during auto-logout: $e');
    } finally {
      _isBackgroundAutoLockActive = false;
    }
  }
}
