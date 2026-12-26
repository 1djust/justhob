import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../../../core/services/quick_unlock_service.dart';
import '../../../../core/theme/app_theme.dart';
import 'auth_watermark_background.dart';
import 'pin_keypad.dart';

/// "Welcome back, FirstName" quick-unlock screen for users who already set up a PIN.
class ReturningUserPinView extends StatefulWidget {
  final ReturningUserProfile profile;
  final bool isBiometricAvailable;
  final bool isBusy;
  final bool isLocked;
  final String? externalError;

  /// Verifies the PIN and signs in. Returns an error message, or null on success.
  final Future<String?> Function(String pin) onSubmitPin;
  final VoidCallback onBiometricTap;
  final VoidCallback onForgotPin;
  final VoidCallback onSwitchAccount;
  final VoidCallback? onClearExternalError;

  const ReturningUserPinView({
    super.key,
    required this.profile,
    required this.onSubmitPin,
    required this.onBiometricTap,
    required this.onForgotPin,
    required this.onSwitchAccount,
    this.isBiometricAvailable = false,
    this.isBusy = false,
    this.isLocked = false,
    this.externalError,
    this.onClearExternalError,
  });

  @override
  State<ReturningUserPinView> createState() => _ReturningUserPinViewState();
}

class _ReturningUserPinViewState extends State<ReturningUserPinView>
    with SingleTickerProviderStateMixin {
  late final AnimationController _shakeController = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 420),
  );
  String _pin = '';
  String? _error;
  bool _isVerifying = false;

  bool get _canType => !widget.isBusy && !widget.isLocked && !_isVerifying;

  @override
  void dispose() {
    _shakeController.dispose();
    super.dispose();
  }

  void _onDigit(String digit) {
    if (!_canType || _pin.length >= QuickUnlockService.pinLength) return;
    widget.onClearExternalError?.call();
    setState(() {
      _pin += digit;
      _error = null;
    });
    if (_pin.length == QuickUnlockService.pinLength) {
      _submit();
    }
  }

  void _onBackspace() {
    if (!_canType || _pin.isEmpty) return;
    widget.onClearExternalError?.call();
    setState(() => _pin = _pin.substring(0, _pin.length - 1));
  }

  void _handleBiometricTap() {
    if (!_canType) return;
    widget.onClearExternalError?.call();
    setState(() {
      _pin = '';
      _error = null;
    });
    widget.onBiometricTap();
  }

  Future<void> _submit() async {
    setState(() => _isVerifying = true);
    final error = await widget.onSubmitPin(_pin);
    if (!mounted) return;
    if (error == null) {
      setState(() => _isVerifying = false);
      return;
    }
    HapticFeedback.heavyImpact();
    _shakeController.forward(from: 0);
    setState(() {
      _error = error;
      _pin = '';
      _isVerifying = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    final firstName = widget.profile.firstName;

    return Scaffold(
      backgroundColor: AppTheme.scaffoldColor(context),
      body: Stack(
        children: [
          const Positioned(
            top: 0,
            left: 0,
            right: 0,
            child: AuthWatermarkBackground(height: 320),
          ),
          SafeArea(
            child: LayoutBuilder(
              builder: (context, constraints) => SingleChildScrollView(
                child: ConstrainedBox(
                  constraints: BoxConstraints(minHeight: constraints.maxHeight),
                  child: IntrinsicHeight(
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 24),
                      child: Column(
                        children: [
                          const SizedBox(height: 48),
                          _InitialsAvatar(initials: widget.profile.initials),
                          const SizedBox(height: 22),
                          Text(
                            'Welcome back, $firstName',
                            textAlign: TextAlign.center,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontSize: 28,
                              fontWeight: FontWeight.w700,
                              letterSpacing: -0.5,
                              color: AppTheme.inkPrimary(context),
                            ),
                          ),
                          const SizedBox(height: 8),
                          Text(
                            'Enter your PIN to continue',
                            textAlign: TextAlign.center,
                            style: TextStyle(
                              fontSize: 15,
                              color: AppTheme.inkSecondary(context),
                            ),
                          ),
                          const SizedBox(height: 28),
                          _buildShakingBoxes(),
                          const SizedBox(height: 18),
                          _buildActionRow(context),
                          _buildStatusArea(context),
                          const Spacer(),
                          PinKeypad(
                            isEnabled: _canType,
                            onDigit: _onDigit,
                            onBackspace: _onBackspace,
                            onBiometric: widget.isBiometricAvailable
                                ? _handleBiometricTap
                                : null,
                          ),
                          const SizedBox(height: 8),
                          TextButton(
                            onPressed:
                                widget.isBusy ? null : widget.onSwitchAccount,
                            style: TextButton.styleFrom(
                              foregroundColor: AppTheme.inkSecondary(context),
                              minimumSize: const Size(88, 48),
                              textStyle: const TextStyle(
                                fontSize: 14,
                                fontWeight: FontWeight.w500,
                              ),
                            ),
                            child: Text('Not $firstName? Switch account'),
                          ),
                          const SizedBox(height: 12),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildShakingBoxes() {
    final errorText = _error ?? widget.externalError;

    return AnimatedBuilder(
      animation: _shakeController,
      builder: (context, child) {
        final progress = _shakeController.value;
        final offset = math.sin(progress * math.pi * 6) * 10 * (1 - progress);
        return Transform.translate(offset: Offset(offset, 0), child: child);
      },
      child: PinCodeBoxes(
        filledCount: _pin.length,
        hasError: errorText != null && _pin.isEmpty,
        isEnabled: !widget.isLocked,
      ),
    );
  }

  Widget _buildStatusArea(BuildContext context) {
    final errorText = widget.isLocked
        ? 'Too many incorrect attempts. Verify your password to continue.'
        : (_error ?? widget.externalError);
    final danger = AppTheme.isDark(context)
        ? const Color(0xFFF87171)
        : AppTheme.dangerColor;

    return Column(
      children: [
        SizedBox(
          height: 48,
          child: Center(
            child: widget.isBusy || _isVerifying
                ? SizedBox(
                    width: 22,
                    height: 22,
                    child: CircularProgressIndicator(
                      strokeWidth: 2.4,
                      color: AppTheme.cobalt(context),
                    ),
                  )
                : errorText == null
                    ? null
                    : Text(
                        errorText,
                        textAlign: TextAlign.center,
                        style: TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w600,
                          color: danger,
                        ),
                      ),
          ),
        ),
        if (widget.isLocked)
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: ElevatedButton.icon(
              onPressed: widget.onForgotPin,
              icon: const Icon(Icons.lock_reset_rounded, size: 20),
              label: const Text('Verify password'),
            ),
          ),
      ],
    );
  }

  Widget _buildActionRow(BuildContext context) {
    return Align(
      alignment: Alignment.centerRight,
      child: TextButton(
        onPressed: widget.isBusy ? null : widget.onForgotPin,
        style: TextButton.styleFrom(
          foregroundColor: AppTheme.inkSecondary(context),
          minimumSize: const Size(48, 48),
          padding: const EdgeInsets.symmetric(horizontal: 4),
          textStyle: const TextStyle(
            fontSize: 15,
            fontWeight: FontWeight.w500,
          ),
        ),
        child: const Text(
          'Forgot PIN?',
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
        ),
      ),
    );
  }
}

class _InitialsAvatar extends StatelessWidget {
  final String initials;

  const _InitialsAvatar({required this.initials});

  @override
  Widget build(BuildContext context) {
    final cobalt = AppTheme.cobalt(context);

    return Semantics(
      label: 'Account $initials',
      excludeSemantics: true,
      child: Container(
        width: 80,
        height: 80,
        alignment: Alignment.center,
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          gradient: LinearGradient(
            begin: Alignment.topLeft,
            end: Alignment.bottomRight,
            colors: [cobalt, AppTheme.brandCobaltDark],
          ),
          boxShadow: [
            BoxShadow(
              color: cobalt.withValues(alpha: 0.28),
              blurRadius: 18,
              offset: const Offset(0, 8),
            ),
          ],
        ),
        child: Text(
          initials,
          style: const TextStyle(
            color: Colors.white,
            fontSize: 26,
            fontWeight: FontWeight.w600,
            letterSpacing: 0.5,
          ),
        ),
      ),
    );
  }
}
