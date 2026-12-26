import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../../../core/services/quick_unlock_service.dart';
import '../../../../core/theme/app_theme.dart';
import 'pin_keypad.dart';

/// Shows a two-step "create → confirm" 4-digit PIN sheet. Returns the PIN, or null if dismissed.
Future<String?> showPinSetupSheet(
  BuildContext context, {
  required String firstName,
  bool isDismissible = false,
  String? title,
}) {
  return showModalBottomSheet<String>(
    context: context,
    isScrollControlled: true,
    isDismissible: isDismissible,
    enableDrag: isDismissible,
    useSafeArea: true,
    backgroundColor: AppTheme.scaffoldColor(context),
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
    ),
    builder: (_) => PinSetupSheet(
      firstName: firstName,
      isDismissible: isDismissible,
      title: title,
    ),
  );
}

class PinSetupSheet extends StatefulWidget {
  final String firstName;
  final bool isDismissible;
  final String? title;

  const PinSetupSheet({
    super.key,
    required this.firstName,
    this.isDismissible = false,
    this.title,
  });

  @override
  State<PinSetupSheet> createState() => _PinSetupSheetState();
}

class _PinSetupSheetState extends State<PinSetupSheet> {
  String _pin = '';
  String _firstPin = '';
  bool _isConfirming = false;
  bool _isProcessing = false;
  String? _error;

  void _onDigit(String digit) {
    if (_isProcessing || _pin.length >= QuickUnlockService.pinLength) return;
    setState(() {
      _pin += digit;
      _error = null;
      if (_pin.length == QuickUnlockService.pinLength) {
        _isProcessing = true;
      }
    });
    if (_pin.length == QuickUnlockService.pinLength) {
      _onPinCompleted();
    }
  }

  void _onBackspace() {
    if (_isProcessing || _pin.isEmpty) return;
    setState(() => _pin = _pin.substring(0, _pin.length - 1));
  }

  Future<void> _onPinCompleted() async {
    await Future<void>.delayed(const Duration(milliseconds: 120));
    if (!mounted) return;

    if (!_isConfirming) {
      if (QuickUnlockService.isWeakPin(_pin)) {
        HapticFeedback.heavyImpact();
        setState(() {
          _error = 'Choose a less predictable PIN (avoid 1234 or 1111).';
          _pin = '';
          _isProcessing = false;
        });
        return;
      }
      setState(() {
        _firstPin = _pin;
        _pin = '';
        _isConfirming = true;
        _isProcessing = false;
      });
      return;
    }

    if (_pin != _firstPin) {
      HapticFeedback.heavyImpact();
      setState(() {
        _error = "PINs don't match. Let's start again.";
        _pin = '';
        _firstPin = '';
        _isConfirming = false;
        _isProcessing = false;
      });
      return;
    }

    HapticFeedback.mediumImpact();
    Navigator.of(context).pop(_pin);
  }

  @override
  Widget build(BuildContext context) {
    final danger = AppTheme.isDark(context)
        ? const Color(0xFFF87171)
        : AppTheme.dangerColor;
    final heading = _isConfirming
        ? 'Confirm your PIN'
        : (widget.title ?? 'Create your 4-digit PIN');
    final subtitle = _isConfirming
        ? 'Enter the same 4 digits again.'
        : 'Hi ${widget.firstName}, you\'ll use this PIN to unlock PropertyStack quickly next time.';
    final errorText = _error;

    return PopScope(
      canPop: widget.isDismissible,
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(24, 12, 24, 16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 40,
              height: 4,
              decoration: BoxDecoration(
                color: AppTheme.hairlineBorder(context),
                borderRadius: BorderRadius.circular(2),
              ),
            ),
            const SizedBox(height: 20),
            Row(
              children: [
                Container(
                  width: 44,
                  height: 44,
                  decoration: BoxDecoration(
                    color: AppTheme.cobalt(context).withValues(alpha: 0.12),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Icon(
                    Icons.lock_outline_rounded,
                    color: AppTheme.cobalt(context),
                  ),
                ),
                const SizedBox(width: 14),
                Expanded(
                  child: Text(
                    heading,
                    style: TextStyle(
                      fontSize: 20,
                      fontWeight: FontWeight.w800,
                      color: AppTheme.inkPrimary(context),
                    ),
                  ),
                ),
                if (widget.isDismissible)
                  IconButton(
                    tooltip: 'Close',
                    icon: Icon(
                      Icons.close_rounded,
                      color: AppTheme.inkSecondary(context),
                    ),
                    onPressed: () => Navigator.of(context).pop(),
                  ),
              ],
            ),
            const SizedBox(height: 10),
            Text(
              subtitle,
              textAlign: TextAlign.center,
              style: TextStyle(
                fontSize: 14,
                height: 1.4,
                color: AppTheme.inkSecondary(context),
              ),
            ),
            const SizedBox(height: 28),
            PinCodeBoxes(
              filledCount: _pin.length,
              hasError: errorText != null,
            ),
            SizedBox(
              height: 44,
              child: Center(
                child: errorText == null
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
            PinKeypad(
              isEnabled: !_isProcessing,
              onDigit: _onDigit,
              onBackspace: _onBackspace,
            ),
          ],
        ),
      ),
    );
  }
}
