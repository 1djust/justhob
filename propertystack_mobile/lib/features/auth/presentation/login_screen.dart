import 'package:flutter/material.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';
import 'auth_notifier.dart';
import '../domain/user.dart';
import 'widgets/pin_setup_sheet.dart';
import 'widgets/returning_user_pin_view.dart';
import 'widgets/verify_password_sheet.dart';
import '../../../core/services/quick_unlock_service.dart';
import '../../../core/services/update_service.dart';
import '../../../core/services/biometric_service.dart';
import '../../../core/utils/legal_url_launcher.dart';
import '../../../core/widgets/app_update_dialog.dart';

class LoginScreen extends ConsumerStatefulWidget {
  final String? initialEmail;
  final bool onboarded;
  final LegalUrlLaunchFn? webLauncher;

  const LoginScreen({
    super.key,
    this.initialEmail,
    this.onboarded = false,
    this.webLauncher,
  });

  /// Resets the auto-prompt flag (e.g. upon user logout).
  static void resetAutoPrompt() {
    _LoginScreenState.resetAutoPrompt();
  }

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> with WidgetsBindingObserver {
  final _emailController = TextEditingController();
  final _passwordController = TextEditingController();
  final _formKey = GlobalKey<FormState>();
  bool _obscurePassword = true;
  bool _isSubmitting = false;
  String? _errorMessage;
  int _shakeCounter = 0;
  bool _biometricAvailable = false;
  bool _biometricEnabled = false;
  bool _isPromptingBiometric = false;
  bool _hasCancelledBiometric = false;
  ReturningUserProfile? _returningUser;

  /// Global flag to ensure biometric auto-prompt executes strictly ONCE per app launch.
  static bool _hasAutoPrompted = false;

  static void resetAutoPrompt() {
    _hasAutoPrompted = false;
  }

  bool get _isDeepLinkEntry =>
      widget.onboarded || (widget.initialEmail?.trim().isNotEmpty ?? false);

  @override
  void initState() {
    super.initState();
    if (widget.initialEmail != null && widget.initialEmail!.trim().isNotEmpty) {
      _emailController.text = widget.initialEmail!.trim();
    }
    if (widget.onboarded || widget.initialEmail != null) {
      _dismissInAppBrowserIfOpen();
    }
    WidgetsBinding.instance.addObserver(this);
    if (!_isDeepLinkEntry) {
      _returningUser = QuickUnlockService().cachedReturningUser;
      _loadReturningUser();
    }
    _checkForUpdates();
    _checkBiometric();
  }

  @override
  void didUpdateWidget(covariant LoginScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.initialEmail != null &&
        widget.initialEmail != oldWidget.initialEmail &&
        widget.initialEmail!.trim().isNotEmpty) {
      _emailController.text = widget.initialEmail!.trim();
    }
    if ((widget.onboarded && !oldWidget.onboarded) ||
        (widget.initialEmail != null &&
            widget.initialEmail != oldWidget.initialEmail)) {
      _dismissInAppBrowserIfOpen();
    }
  }

  void _dismissInAppBrowserIfOpen() {
    try {
      closeInAppWebView();
    } catch (_) {
      // Ignore if no in-app browser view is active or on unsupported test platform
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && mounted) {
      _checkBiometricOnResume();
    }
  }

  Future<void> _checkBiometricOnResume() async {
    if (_isDeepLinkEntry || _isPromptingBiometric || _isSubmitting) return;
    await _loadReturningUser();
    if (!mounted || (_returningUser?.isPinLocked ?? false)) return;
    if (await QuickUnlockService().isManuallyLoggedOut()) return;
    final bio = BiometricService();
    final readiness = await bio.checkBiometricReadiness();
    final enabled = await bio.isBiometricEnabled();
    if (!mounted) return;

    if (enabled &&
        readiness.hasEnrolledBiometrics &&
        !_hasAutoPrompted &&
        !BiometricService.isAuthenticated) {
      _hasAutoPrompted = true;
      _handleBiometricLogin();
    }
  }

  Future<void> _loadReturningUser() async {
    if (_isDeepLinkEntry) {
      if (_returningUser != null && mounted) {
        setState(() => _returningUser = null);
      }
      return;
    }
    final profile = await QuickUnlockService().getReturningUser();
    if (!mounted) return;
    if (_returningUser?.email != profile?.email ||
        _returningUser?.firstName != profile?.firstName ||
        _returningUser?.failedPinAttempts != profile?.failedPinAttempts) {
      setState(() {
        _returningUser = profile;
      });
    }
  }

  Future<void> _checkForUpdates() async {
    final updateService = UpdateService();
    final updateInfo = await updateService.checkForUpdate();
    if (updateInfo != null && mounted) {
      AppUpdateDialog.show(context, updateInfo);
    }
  }

  Future<void> _checkBiometric() async {
    final bio = BiometricService();
    final readiness = await bio.checkBiometricReadiness();
    final supported = readiness.hasEnrolledBiometrics;
    final manuallyLoggedOut = await QuickUnlockService().isManuallyLoggedOut();
    final enabled = !manuallyLoggedOut && await bio.isBiometricEnabled();
    if (mounted) {
      setState(() {
        _biometricAvailable = supported;
        _biometricEnabled = enabled;
      });

      // Auto-trigger biometric prompt strictly ONCE if enabled for seamless re-entry,
      // provided the app is in the foreground (on cold start lifecycleState may still be null).
      final lifecycleState = WidgetsBinding.instance.lifecycleState;
      final isForeground =
          lifecycleState == null || lifecycleState == AppLifecycleState.resumed;
      if (!_isDeepLinkEntry &&
          enabled &&
          supported &&
          !(_returningUser?.isPinLocked ?? false) &&
          !_hasAutoPrompted &&
          !BiometricService.isAuthenticated &&
          isForeground) {
        _hasAutoPrompted = true;
        _handleBiometricLogin();
      }
    }
  }

  Future<void> _handleBiometricLogin({bool manualTrigger = false}) async {
    if (_isPromptingBiometric || _isSubmitting) return;
    if (_returningUser?.isPinLocked ?? false) return;

    if (manualTrigger) {
      if (_errorMessage != null) {
        setState(() => _errorMessage = null);
      }
      _hasCancelledBiometric = false;
      BiometricService.resetSession();
      final readiness = await BiometricService().checkBiometricReadiness();
      if (!mounted) return;
      if (!readiness.hasEnrolledBiometrics) {
        final guidance = readiness.hasHardware
            ? 'No fingerprint enrolled on this device yet. Add one in your device Security Settings, or enter your 4-digit PIN.'
            : 'Fingerprint sensor is not available on this device. Please enter your 4-digit PIN.';
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(
            SnackBar(
              content: Text(guidance),
              backgroundColor: AppTheme.brandNavy,
              behavior: SnackBarBehavior.floating,
              duration: const Duration(seconds: 4),
            ),
          );
        return;
      }
    } else if (_hasCancelledBiometric) {
      return;
    }

    _isPromptingBiometric = true;
    try {
      final bio = BiometricService();
      final success = await bio.authenticate();

      if (!mounted) return;

      if (success) {
        setState(() => _isSubmitting = true);
        final expectedEmail = _returningUser?.email.trim().toLowerCase();
        final bioCreds = await bio.getStoredCredentials();
        final bioEmail = bioCreds?['email']?.trim().toLowerCase();
        final isBioMatch = bioCreds != null &&
            (expectedEmail == null || bioEmail == expectedEmail);

        Map<String, String>? credentials = isBioMatch ? bioCreds : null;
        if (credentials == null) {
          final quickCreds = await QuickUnlockService().getStoredCredentials();
          final quickEmail = quickCreds?['email']?.trim().toLowerCase();
          if (quickCreds != null &&
              (expectedEmail == null || quickEmail == expectedEmail)) {
            credentials = quickCreds;
          }
        }

        if (credentials != null && mounted) {
          final email = credentials['email']!.trim();
          final password = credentials['password']!;
          await ref.read(authStateProvider.notifier).login(email, password);
          final authState = ref.read(authStateProvider);
          if (authState.hasValue && authState.value != null && mounted) {
            await QuickUnlockService().resetFailedAttempts();
            if (!isBioMatch) {
              await bio.enableBiometric(email, password);
            }
            if (mounted) {
              setState(() => _isSubmitting = false);
            }
            return;
          } else if (mounted) {
            setState(() {
              _isSubmitting = false;
              _errorMessage = _formatSavedCredentialLoginError(
                authState.error,
                isBiometric: true,
              );
            });
            BiometricService.resetSession();
          }
        } else if (mounted) {
          setState(() {
            _isSubmitting = false;
            _errorMessage = _returningUser != null
                ? 'Saved sign-in details are missing. Tap "Forgot PIN?" to verify your password.'
                : 'No saved credentials. Please sign in manually.';
          });
          BiometricService.resetSession();
        }
      } else {
        _hasCancelledBiometric = true;
        BiometricService.resetSession();
      }
    } catch (e) {
      debugPrint('[LoginScreen] Biometric login error: $e');
      if (mounted) {
        setState(() {
          _isSubmitting = false;
        });
      }
      BiometricService.resetSession();
    } finally {
      if (mounted) {
        _isPromptingBiometric = false;
      }
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _emailController.dispose();
    _passwordController.dispose();
    super.dispose();
  }

  void _handleLogin() async {
    if (_formKey.currentState!.validate()) {
      setState(() {
        _errorMessage = null;
        _isSubmitting = true;
      });

      try {
        final email = _emailController.text.trim();
        final authRepo = ref.read(authRepositoryProvider);
        final user = await authRepo.login(
          email,
          _passwordController.text,
        );
        if (user == null) {
          throw Exception('Login failed. Please try again.');
        }

        // Always isolate accounts immediately so a previous user's PIN or
        // biometric credentials can never linger (even on temp-password logins).
        await QuickUnlockService().clearIfDifferentAccount(email);

        // Login succeeded, valid credentials!
        await _ensureQuickUnlockPin(
          email: email,
          password: _passwordController.text,
          user: user,
        );

        // Show dialog BEFORE updating the global auth provider
        if (!user.mustChangePassword &&
            _biometricAvailable &&
            !_biometricEnabled &&
            mounted) {
          setState(() => _isSubmitting = false);
          await _showEnableBiometricDialog();
        }

        // NOW update the global auth provider.
        // This will instantly trigger the app_router to redirect to '/'
        if (mounted) {
          setState(() => _isSubmitting = false);
          ref.read(authStateProvider.notifier).setUser(user);
        }
      } catch (e) {
        if (mounted) {
          String errorMsg = 'Login failed. Please try again.';
          if (e is Exception) {
            errorMsg = e.toString().replaceFirst('Exception: ', '');
          } else {
            errorMsg = e.toString();
          }

          final isUnverified = errorMsg.toLowerCase().contains('confirm') ||
              errorMsg.toLowerCase().contains('verify') ||
              errorMsg.toLowerCase().contains('otp');

          if (isUnverified) {
            final email = _emailController.text.trim();
            setState(() {
              _isSubmitting = false;
            });
            ScaffoldMessenger.of(context).showSnackBar(
              SnackBar(
                content: const Row(
                  children: [
                    Icon(Icons.mark_email_unread_outlined,
                        color: Colors.white, size: 20),
                    SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        'Email not verified. Opening verification page...',
                        style: TextStyle(fontWeight: FontWeight.w600),
                      ),
                    ),
                  ],
                ),
                backgroundColor: const Color(0xFFB45309),
                duration: const Duration(seconds: 4),
                behavior: SnackBarBehavior.floating,
                shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(10)),
              ),
            );
            openLegalWebPage(
              context,
              LegalUrls.verifyOtpFromMobile(email),
              launcher: widget.webLauncher,
            );
            return;
          }

          setState(() {
            _isSubmitting = false;
            _errorMessage = errorMsg;
            _shakeCounter++;
          });
        }
      }
    }
  }

  Future<void> _ensureQuickUnlockPin({
    required String email,
    required String password,
    User? user,
  }) async {
    // Invited tenants/landlords with a temporary password set their permanent
    // password on ChangePasswordScreen first before configuring a PIN.
    if (user?.mustChangePassword == true) {
      return;
    }

    final quickUnlock = QuickUnlockService();
    if (await quickUnlock.hasStoredPinForEmail(email)) {
      await quickUnlock.reactivateAfterPasswordLogin(
        email: email,
        password: password,
        fullName: user?.name,
      );
      final isBioEnabled =
          await quickUnlock.isBiometricEnabledForCurrentStorage();
      if (mounted) setState(() => _biometricEnabled = isBioEnabled);
      return;
    }
    if (!mounted) return;
    setState(() => _isSubmitting = false);

    final pin = await showPinSetupSheet(
      context,
      firstName: ReturningUserProfile.deriveFirstName(
        fullName: user?.name,
        email: email,
      ),
    );
    if (pin == null) return;

    await quickUnlock.savePinAndUser(
      email: email,
      password: password,
      pin: pin,
      fullName: user?.name,
    );
    final isBioEnabled = await quickUnlock.isBiometricEnabledForCurrentStorage();
    if (mounted) setState(() => _biometricEnabled = isBioEnabled);
  }

  Future<String?> _submitPin(String pin) async {
    final profile = _returningUser;
    if (profile == null) return null;
    setState(() {
      _errorMessage = null;
      _isSubmitting = true;
    });

    final quickUnlock = QuickUnlockService();
    final result = await quickUnlock.verifyPin(pin);
    if (!mounted) return null;

    if (!result.isSuccess) {
      final refreshed = await quickUnlock.getReturningUser();
      if (!mounted) return null;
      setState(() {
        _isSubmitting = false;
        _returningUser = refreshed ?? profile;
      });
      if (result.isLockedOut) {
        return 'Too many incorrect attempts. Verify your password to continue.';
      }
      final left = result.remainingAttempts;
      return 'Incorrect PIN. $left ${left == 1 ? 'attempt' : 'attempts'} remaining.';
    }

    final email = result.credentials?['email'];
    final password = result.credentials?['password'];
    if (email == null || password == null) {
      setState(() => _isSubmitting = false);
      return 'Saved sign-in details are missing. Tap "Forgot PIN?" to continue.';
    }
    return _signInWithSavedCredentials(email, password);
  }

  String _formatSavedCredentialLoginError(
    Object? error, {
    required bool isBiometric,
  }) {
    final raw = error?.toString().replaceFirst('Exception: ', '') ?? '';
    final lower = raw.toLowerCase();
    final isStalePassword = lower.contains('invalid') ||
        lower.contains('password') ||
        lower.contains('credentials') ||
        lower.contains('unauthorized') ||
        lower.contains('401');

    if (isStalePassword && _returningUser != null) {
      return 'Your account password changed. Tap "Forgot PIN?" to verify your new password.';
    }
    if (raw.isNotEmpty) {
      return raw;
    }
    return isBiometric
        ? 'Biometric login failed. Please sign in manually.'
        : 'Sign-in failed. Please try again.';
  }

  Future<String?> _signInWithSavedCredentials(String email, String password) async {
    await ref.read(authStateProvider.notifier).login(email, password);
    if (!mounted) return null;
    final authState = ref.read(authStateProvider);
    if (authState.hasValue && authState.value != null) {
      setState(() => _isSubmitting = false);
      return null;
    }

    setState(() => _isSubmitting = false);
    return _formatSavedCredentialLoginError(
      authState.error,
      isBiometric: false,
    );
  }

  Future<void> _handleForgotPin() async {
    final profile = _returningUser;
    if (profile == null) return;

    final verified = await showVerifyPasswordSheet(
      context,
      email: profile.email,
      onVerify: (password) =>
          ref.read(authRepositoryProvider).login(profile.email, password),
      onForgotPassword: () =>
          _showForgotPasswordDialog(context, initialEmail: profile.email),
    );
    if (verified == null || !mounted) return;

    final quickUnlock = QuickUnlockService();
    await quickUnlock.syncUpdatedPassword(
      email: profile.email,
      newPassword: verified.password,
    );
    await quickUnlock.resetFailedAttempts();
    if (!mounted) return;

    final pin = await showPinSetupSheet(
      context,
      firstName: profile.firstName,
      title: 'Set a new 4-digit PIN',
      isDismissible: true,
    );
    if (pin != null) {
      await quickUnlock.savePinAndUser(
        email: profile.email,
        password: verified.password,
        pin: pin,
        fullName: verified.user.name ?? profile.fullName,
      );
    }
    if (!mounted) return;
    ref.read(authStateProvider.notifier).setUser(verified.user);
  }

  Future<void> _handleSwitchAccount() async {
    final profile = _returningUser;
    if (profile == null) return;

    final isConfirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
        title: const Text('Switch account?'),
        content: Text(
          'This removes ${profile.firstName}\'s saved PIN and fingerprint sign-in from this device. '
          'You\'ll need an email and password to sign in again.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(ctx, true),
            style: TextButton.styleFrom(
              foregroundColor: AppTheme.dangerColor,
            ),
            child: const Text('Switch account'),
          ),
        ],
      ),
    );
    if (isConfirmed != true) return;

    await QuickUnlockService().clearReturningUser();
    if (!mounted) return;
    _emailController.clear();
    _passwordController.clear();
    setState(() {
      _returningUser = null;
      _biometricEnabled = false;
      _errorMessage = null;
      _isSubmitting = false;
    });
    try {
      await BiometricService().disableBiometric();
    } catch (e) {
      debugPrint('[LoginScreen] Failed to clear biometric data: $e');
    }
  }

  Future<void> _showEnableBiometricDialog() {
    return showDialog(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => AlertDialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
        title: Row(
          children: [
            Icon(Icons.fingerprint, color: Theme.of(context).colorScheme.primary, size: 28),
            const SizedBox(width: 12),
            const Expanded(child: Text('Enable Fingerprint?')),
          ],
        ),
        content: const Text(
          'Would you like to use your fingerprint to quickly unlock the app next time?',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            style: TextButton.styleFrom(
              minimumSize: const Size(88, 48),
              tapTargetSize: MaterialTapTargetSize.padded,
            ),
            child: const Text('Not Now'),
          ),
          ElevatedButton(
            onPressed: () async {
              await BiometricService().enableBiometric(
                _emailController.text.trim(),
                _passwordController.text,
              );
              if (!mounted) return;
              setState(() => _biometricEnabled = true);
              if (ctx.mounted) Navigator.pop(ctx);
            },
            style: ElevatedButton.styleFrom(
              minimumSize: const Size(88, 48),
              tapTargetSize: MaterialTapTargetSize.padded,
            ),
            child: const Text('Enable'),
          ),
        ],
      ),
    );
  }



  void _onInputChanged(String _) {
    if (_errorMessage != null) {
      setState(() {
        _errorMessage = null;
      });
    }
  }

  Widget _buildErrorBanner(ThemeData theme) {
    if (_errorMessage == null) return const SizedBox.shrink();

    final isUnverified = _errorMessage!.toLowerCase().contains('verify') ||
        _errorMessage!.toLowerCase().contains('confirmation') ||
        _errorMessage!.toLowerCase().contains('otp');
    final accentBase = isUnverified ? AppTheme.warningColor : AppTheme.dangerColor;
    final accentInk = isUnverified
        ? AppTheme.warningInk(context)
        : AppTheme.dangerInk(context);

    return Container(
      margin: const EdgeInsets.only(bottom: 24),
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
      decoration: BoxDecoration(
        color: AppTheme.statusBg(context, accentBase),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(
          color: AppTheme.statusBorder(context, accentBase),
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(
                isUnverified
                    ? Icons.mark_email_unread_outlined
                    : Icons.error_outline_rounded,
                color: accentInk,
                size: 20,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Text(
                  _errorMessage!,
                  style: theme.textTheme.bodyMedium?.copyWith(
                    color: AppTheme.inkPrimary(context),
                    fontWeight: FontWeight.w500,
                  ),
                ),
              ),
            ],
          ),
          if (isUnverified) ...[
            const SizedBox(height: 10),
            Align(
              alignment: Alignment.centerRight,
              child: TextButton(
                onPressed: () {
                  final email = _emailController.text.trim();
                  openLegalWebPage(
                    context,
                    LegalUrls.verifyOtpFromMobile(email),
                    launcher: widget.webLauncher,
                  );
                },
                style: TextButton.styleFrom(
                  foregroundColor: accentInk,
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                  visualDensity: VisualDensity.compact,
                ),
                child: const Text(
                  'Enter Verification Code →',
                  style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13),
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    ref.watch(authStateProvider);
    final isLoading = _isSubmitting;
    final theme = Theme.of(context);

    final returningUser = _returningUser;
    if (returningUser != null) {
      return ReturningUserPinView(
        profile: returningUser,
        isBiometricAvailable: true,
        isBusy: _isSubmitting,
        isLocked: returningUser.isPinLocked,
        externalError: _errorMessage,
        onSubmitPin: _submitPin,
        onBiometricTap: () => _handleBiometricLogin(manualTrigger: true),
        onForgotPin: _handleForgotPin,
        onSwitchAccount: _handleSwitchAccount,
        onClearExternalError: () {
          if (_errorMessage != null) {
            setState(() => _errorMessage = null);
          }
        },
      );
    }

    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);
    final surface = AppTheme.surfaceColor(context);
    final hairline = AppTheme.hairlineBorder(context);
    final cobalt = AppTheme.cobalt(context);
    final ctaColor = AppTheme.navyOrCobalt(context);

    return Scaffold(
      backgroundColor: AppTheme.scaffoldColor(context),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.symmetric(horizontal: 28.0, vertical: 40.0),
          child: TweenAnimationBuilder<double>(
            key: ValueKey(_shakeCounter),
            duration: const Duration(milliseconds: 400),
            curve: Curves.elasticIn,
            tween: Tween(begin: 0.0, end: _shakeCounter > 0 ? 8.0 : 0.0),
            builder: (context, value, child) {
              return Transform.translate(
                offset: Offset(value * (value % 2 == 0 ? 1 : -1), 0),
                child: child,
              );
            },
            child: Form(
              key: _formKey,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const SizedBox(height: 48),
                  // Logo
                  Center(
                    child: Image.asset(
                      'assets/icon/app_icon.png',
                      height: 72,
                    ),
                  ),
                  const SizedBox(height: 32),
                  // Welcome text
                  Text(
                    'Welcome Back',
                    style: theme.textTheme.headlineMedium?.copyWith(
                      fontWeight: FontWeight.w800,
                      color: inkPrimary,
                      letterSpacing: -0.5,
                      fontSize: 28,
                    ),
                    textAlign: TextAlign.center,
                  ),
                  const SizedBox(height: 8),
                  Text(
                    'Sign in to your PropertyStack account',
                    style: theme.textTheme.bodyLarge?.copyWith(
                      color: inkSecondary,
                      fontSize: 15,
                    ),
                    textAlign: TextAlign.center,
                  ),
                  const SizedBox(height: 48),
                  if (widget.onboarded)
                    Container(
                      margin: const EdgeInsets.only(bottom: 24),
                      padding: const EdgeInsets.symmetric(
                        horizontal: 16,
                        vertical: 14,
                      ),
                      decoration: BoxDecoration(
                        color: AppTheme.statusBg(context, AppTheme.successColor),
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(
                          color: AppTheme.statusBorder(
                            context,
                            AppTheme.successColor,
                          ),
                        ),
                      ),
                      child: Row(
                        children: [
                          Icon(
                            Icons.check_circle_outline_rounded,
                            color: AppTheme.successInk(context),
                            size: 22,
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Text(
                              'Workspace setup complete! Enter your password below to sign in.',
                              style: TextStyle(
                                color: AppTheme.successInk(context),
                                fontSize: 13.5,
                                fontWeight: FontWeight.w600,
                                height: 1.35,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  _buildErrorBanner(theme),
                  // Email field
                  TextFormField(
                    controller: _emailController,
                    enabled: !isLoading,
                    onChanged: _onInputChanged,
                    style: TextStyle(color: inkPrimary, fontSize: 15),
                    decoration: InputDecoration(
                      hintText: 'Email Address',
                      hintStyle: TextStyle(color: inkSecondary, fontSize: 15),
                      prefixIcon: Icon(Icons.mail_outline_rounded, color: inkSecondary, size: 22),
                      filled: true,
                      fillColor: surface,
                      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 18),
                      border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(14),
                        borderSide: BorderSide(color: hairline),
                      ),
                      enabledBorder: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(14),
                        borderSide: BorderSide(color: hairline),
                      ),
                      focusedBorder: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(14),
                        borderSide: BorderSide(color: cobalt, width: 1.5),
                      ),
                    ),
                    keyboardType: TextInputType.emailAddress,
                    validator: (value) =>
                        value?.isEmpty ?? true ? 'Email is required' : null,
                  ),
                  const SizedBox(height: 16),
                  // Password field
                  TextFormField(
                    controller: _passwordController,
                    enabled: !isLoading,
                    onChanged: _onInputChanged,
                    style: TextStyle(color: inkPrimary, fontSize: 15),
                    decoration: InputDecoration(
                      hintText: 'Password',
                      hintStyle: TextStyle(color: inkSecondary, fontSize: 15),
                      prefixIcon: Icon(Icons.lock_outline_rounded, color: inkSecondary, size: 22),
                      suffixIcon: IconButton(
                        icon: Icon(
                          _obscurePassword
                              ? Icons.visibility_off_outlined
                              : Icons.visibility_outlined,
                          color: inkSecondary,
                          size: 22,
                        ),
                        onPressed: isLoading
                            ? null
                            : () {
                                setState(() {
                                  _obscurePassword = !_obscurePassword;
                                });
                              },
                      ),
                      filled: true,
                      fillColor: surface,
                      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 18),
                      border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(14),
                        borderSide: BorderSide(color: hairline),
                      ),
                      enabledBorder: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(14),
                        borderSide: BorderSide(color: hairline),
                      ),
                      focusedBorder: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(14),
                        borderSide: BorderSide(color: cobalt, width: 1.5),
                      ),
                    ),
                    obscureText: _obscurePassword,
                    validator: (value) =>
                        value?.isEmpty ?? true ? 'Password is required' : null,
                  ),
                  // Forgot Password
                  Align(
                    alignment: Alignment.centerRight,
                    child: TextButton(
                      onPressed: () => _showForgotPasswordDialog(context),
                      style: TextButton.styleFrom(
                        foregroundColor: inkPrimary,
                        minimumSize: const Size(88, 48),
                        tapTargetSize: MaterialTapTargetSize.padded,
                        textStyle: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
                      ),
                      child: const Text('Forgot Password?'),
                    ),
                  ),
                  const SizedBox(height: 16),
                  // Sign In button
                  SizedBox(
                    height: 56,
                    child: ElevatedButton(
                      onPressed: isLoading ? null : _handleLogin,
                      style: ElevatedButton.styleFrom(
                        backgroundColor: ctaColor,
                        foregroundColor: Colors.white,
                        disabledBackgroundColor: ctaColor.withValues(alpha: 0.6),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(14),
                        ),
                        elevation: 0,
                        textStyle: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
                      ),
                      child: isLoading
                          ? const SizedBox(
                              height: 22,
                              width: 22,
                              child: CircularProgressIndicator(
                                strokeWidth: 2.5,
                                color: Colors.white,
                              ),
                            )
                          : const Text('Sign In'),
                    ),
                  ),
                  const SizedBox(height: 28),
                  // Manager Sign Up & Tenant info
                  Column(
                    children: [
                      Wrap(
                        alignment: WrapAlignment.center,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        spacing: 4,
                        children: [
                          Text(
                            'Are you a Property Manager?',
                            style: TextStyle(
                              color: inkSecondary,
                              fontSize: 14,
                            ),
                          ),
                          GestureDetector(
                            behavior: HitTestBehavior.opaque,
                            onTap: isLoading
                                ? null
                                : () => openLegalWebPage(
                                      context,
                                      LegalUrls.registerFromMobile,
                                      launcher: widget.webLauncher,
                                    ),
                            child: Padding(
                              padding: const EdgeInsets.symmetric(
                                  horizontal: 6.0, vertical: 8.0),
                              child: Text(
                                'Create Account',
                                style: TextStyle(
                                  color: cobalt,
                                  fontSize: 14,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 4),
                      Wrap(
                        alignment: WrapAlignment.center,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        spacing: 4,
                        children: [
                          Text(
                            'Tenant or Landlord?',
                            style: TextStyle(
                              color: inkSecondary,
                              fontSize: 13,
                            ),
                          ),
                          GestureDetector(
                            behavior: HitTestBehavior.opaque,
                            onTap: () {
                              ScaffoldMessenger.of(context).showSnackBar(
                                const SnackBar(
                                  content: Text(
                                    'Tenants and Landlords access PropertyStack via manager invitation.',
                                  ),
                                  duration: Duration(seconds: 4),
                                ),
                              );
                            },
                            child: Padding(
                              padding: const EdgeInsets.symmetric(
                                  horizontal: 6.0, vertical: 8.0),
                              child: Text(
                                'Request invite from manager',
                                style: TextStyle(
                                  color: inkPrimary,
                                  fontSize: 13,
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                  // Fingerprint icon at the bottom
                  if (_biometricAvailable && _biometricEnabled) ...[
                    const SizedBox(height: 40),
                    Center(
                      child: GestureDetector(
                        behavior: HitTestBehavior.opaque,
                        onTap: () => _handleBiometricLogin(manualTrigger: true),
                        child: Padding(
                          padding: const EdgeInsets.all(12.0),
                          child: Icon(
                            Icons.fingerprint,
                            size: 44,
                            color: inkSecondary,
                          ),
                        ),
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  void _showForgotPasswordDialog(
    BuildContext context, {
    String? initialEmail,
  }) {
    final parentMessenger = ScaffoldMessenger.of(context);
    showDialog<void>(
      context: context,
      builder: (_) => _ForgotPasswordDialog(
        initialEmail: initialEmail,
        onSendResetLink: (email) async {
          await ref.read(authStateProvider.notifier).resetPassword(email);
        },
        messenger: parentMessenger,
      ),
    );
  }
}

class _ForgotPasswordDialog extends StatefulWidget {
  final String? initialEmail;
  final Future<void> Function(String email) onSendResetLink;
  final ScaffoldMessengerState messenger;

  const _ForgotPasswordDialog({
    required this.onSendResetLink,
    required this.messenger,
    this.initialEmail,
  });

  @override
  State<_ForgotPasswordDialog> createState() => _ForgotPasswordDialogState();
}

class _ForgotPasswordDialogState extends State<_ForgotPasswordDialog> {
  late final TextEditingController _controller = TextEditingController(
    text: widget.initialEmail?.trim() ?? '',
  );

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final email = _controller.text.trim();
    if (email.isEmpty) return;

    Navigator.of(context).pop();
    try {
      await widget.onSendResetLink(email);
      widget.messenger.showSnackBar(
        const SnackBar(
          content: Text('If an account exists, a reset link has been sent.'),
          backgroundColor: Colors.green,
        ),
      );
    } catch (e) {
      debugPrint('Caught error: $e');
      widget.messenger.showSnackBar(
        SnackBar(
          content: Text('Error: ${e.toString()}'),
          backgroundColor: Colors.red,
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
      title: const Text('Reset Password'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Text(
            'Enter your email address to receive a password reset link.',
          ),
          const SizedBox(height: 16),
          TextField(
            controller: _controller,
            decoration: const InputDecoration(
              labelText: 'Email',
              border: OutlineInputBorder(),
            ),
            keyboardType: TextInputType.emailAddress,
            onSubmitted: (_) => _submit(),
          ),
        ],
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: const Text('Cancel'),
        ),
        TextButton(
          onPressed: _submit,
          child: const Text('Send Reset Link'),
        ),
      ],
    );
  }
}


