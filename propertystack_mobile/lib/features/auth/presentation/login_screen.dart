import 'package:flutter/material.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';
import 'auth_notifier.dart';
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

  /// Global flag to ensure biometric auto-prompt executes strictly ONCE per app launch.
  static bool _hasAutoPrompted = false;

  static void resetAutoPrompt() {
    _hasAutoPrompted = false;
  }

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
    if (_isPromptingBiometric || _isSubmitting) return;
    final bio = BiometricService();
    final enabled = await bio.isBiometricEnabled();
    if (!mounted) return;

    if (enabled && !_hasAutoPrompted && !BiometricService.isAuthenticated) {
      _hasAutoPrompted = true;
      _handleBiometricLogin();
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
    final supported = await bio.isDeviceSupported();
    final enabled = await bio.isBiometricEnabled();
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
      if (enabled && !_hasAutoPrompted && !BiometricService.isAuthenticated && isForeground) {
        _hasAutoPrompted = true;
        _handleBiometricLogin();
      }
    }
  }

  Future<void> _handleBiometricLogin({bool manualTrigger = false}) async {
    if (_isPromptingBiometric || _isSubmitting) return;
    if (manualTrigger) {
      _hasCancelledBiometric = false;
      BiometricService.resetSession();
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
        final credentials = await bio.getStoredCredentials();
        if (credentials != null && mounted) {
          await ref.read(authStateProvider.notifier).login(
                credentials['email']!,
                credentials['password']!,
              );
          final authState = ref.read(authStateProvider);
          if (authState.hasValue && authState.value != null && mounted) {
            context.go('/');
            return;
          } else if (mounted) {
            setState(() {
              _isSubmitting = false;
              _errorMessage = 'Biometric login failed. Please sign in manually.';
            });
            BiometricService.resetSession();
          }
        } else if (mounted) {
          setState(() {
            _isSubmitting = false;
            _errorMessage = 'No saved credentials. Please sign in manually.';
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
        final authRepo = ref.read(authRepositoryProvider);
        final user = await authRepo.login(
          _emailController.text,
          _passwordController.text,
        );

        // Login succeeded, valid credentials!
        // Show dialog BEFORE updating the global auth provider
        if (_biometricAvailable && !_biometricEnabled && mounted) {
          setState(() => _isSubmitting = false);
          await _showEnableBiometricDialog();
        }

        // NOW update the global auth provider.
        // This will instantly trigger the app_router to redirect to '/'
        if (mounted) {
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
                _emailController.text,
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

    return Container(
      margin: const EdgeInsets.only(bottom: 24),
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
      decoration: BoxDecoration(
        color: isUnverified ? const Color(0xFFFFFBEB) : Colors.red.shade50,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(
          color: isUnverified ? const Color(0xFFFDE68A) : Colors.red.shade200,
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
                color: isUnverified
                    ? const Color(0xFFB45309)
                    : Colors.red.shade700,
                size: 20,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Text(
                  _errorMessage!,
                  style: theme.textTheme.bodyMedium?.copyWith(
                    color: isUnverified
                        ? const Color(0xFF92400E)
                        : Colors.red.shade900,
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
                  foregroundColor: const Color(0xFFB45309),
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

    return Scaffold(
      backgroundColor: AppTheme.backgroundColor,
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
                      color: AppTheme.textPrimary,
                      letterSpacing: -0.5,
                      fontSize: 28,
                    ),
                    textAlign: TextAlign.center,
                  ),
                  const SizedBox(height: 8),
                  Text(
                    'Sign in to your PropertyStack account',
                    style: theme.textTheme.bodyLarge?.copyWith(
                      color: AppTheme.textSecondary,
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
                        color: const Color(0xFFF0FDF4),
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: const Color(0xFF86EFAC)),
                      ),
                      child: const Row(
                        children: [
                          Icon(
                            Icons.check_circle_outline_rounded,
                            color: Color(0xFF15803D),
                            size: 22,
                          ),
                          SizedBox(width: 12),
                          Expanded(
                            child: Text(
                              'Workspace setup complete! Enter your password below to sign in.',
                              style: TextStyle(
                                color: Color(0xFF166534),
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
                    style: const TextStyle(color: AppTheme.textPrimary, fontSize: 15),
                    decoration: InputDecoration(
                      hintText: 'Email Address',
                      hintStyle: const TextStyle(color: AppTheme.textSecondary, fontSize: 15),
                      prefixIcon: const Icon(Icons.mail_outline_rounded, color: AppTheme.textSecondary, size: 22),
                      filled: true,
                      fillColor: Colors.white,
                      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 18),
                      border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(14),
                        borderSide: const BorderSide(color: AppTheme.borderColor),
                      ),
                      enabledBorder: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(14),
                        borderSide: const BorderSide(color: AppTheme.borderColor),
                      ),
                      focusedBorder: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(14),
                        borderSide: const BorderSide(color: AppTheme.textPrimary, width: 1.5),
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
                    style: const TextStyle(color: AppTheme.textPrimary, fontSize: 15),
                    decoration: InputDecoration(
                      hintText: 'Password',
                      hintStyle: const TextStyle(color: AppTheme.textSecondary, fontSize: 15),
                      prefixIcon: const Icon(Icons.lock_outline_rounded, color: AppTheme.textSecondary, size: 22),
                      suffixIcon: IconButton(
                        icon: Icon(
                          _obscurePassword
                              ? Icons.visibility_off_outlined
                              : Icons.visibility_outlined,
                          color: AppTheme.textSecondary,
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
                      fillColor: Colors.white,
                      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 18),
                      border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(14),
                        borderSide: const BorderSide(color: AppTheme.borderColor),
                      ),
                      enabledBorder: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(14),
                        borderSide: const BorderSide(color: AppTheme.borderColor),
                      ),
                      focusedBorder: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(14),
                        borderSide: const BorderSide(color: AppTheme.textPrimary, width: 1.5),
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
                        foregroundColor: AppTheme.textPrimary,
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
                        backgroundColor: AppTheme.textPrimary,
                        foregroundColor: Colors.white,
                        disabledBackgroundColor: AppTheme.textPrimary.withAlpha(150),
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
                          const Text(
                            'Are you a Property Manager?',
                            style: TextStyle(
                              color: AppTheme.textSecondary,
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
                            child: const Padding(
                              padding: EdgeInsets.symmetric(
                                  horizontal: 6.0, vertical: 8.0),
                              child: Text(
                                'Create Account',
                                style: TextStyle(
                                  color: AppTheme.primaryColor,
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
                          const Text(
                            'Tenant or Landlord?',
                            style: TextStyle(
                              color: AppTheme.textSecondary,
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
                            child: const Padding(
                              padding: EdgeInsets.symmetric(
                                  horizontal: 6.0, vertical: 8.0),
                              child: Text(
                                'Request invite from manager',
                                style: TextStyle(
                                  color: AppTheme.textPrimary,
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
                            color: AppTheme.textSecondary,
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

  void _showForgotPasswordDialog(BuildContext context) {
    final controller = TextEditingController();
    showAdaptiveDialog(
      context: context,
      builder: (context) => AlertDialog.adaptive(
        title: const Text('Reset Password'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Text('Enter your email address to receive a password reset link.'),
            const SizedBox(height: 16),
            TextField(
              controller: controller,
              decoration: const InputDecoration(
                labelText: 'Email',
                border: OutlineInputBorder(),
              ),
              keyboardType: TextInputType.emailAddress,
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Cancel'),
          ),
          TextButton(
            onPressed: () async {
              final email = controller.text.trim();
              if (email.isEmpty) return;

              Navigator.pop(context);
              try {
                await ref.read(authStateProvider.notifier).resetPassword(email);
                if (!context.mounted) return;
                ScaffoldMessenger.of(context).showSnackBar(
                  const SnackBar(
                    content: Text('If an account exists, a reset link has been sent.'),
                    backgroundColor: Colors.green,
                  ),
                );
              } catch (e) {
                debugPrint('Caught error: $e');
                if (!context.mounted) return;
                ScaffoldMessenger.of(context).showSnackBar(
                  SnackBar(
                    content: Text('Error: ${e.toString()}'),
                    backgroundColor: Colors.red,
                  ),
                );
              }
            },
            child: const Text('Send Reset Link'),
          ),
        ],
      ),
    );
  }
}


