import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../../../core/theme/app_theme.dart';

/// Row of rounded PIN boxes that fill with a dot as digits are entered.
class PinCodeBoxes extends StatelessWidget {
  final int filledCount;
  final int length;
  final bool hasError;
  final bool isEnabled;

  const PinCodeBoxes({
    super.key,
    required this.filledCount,
    this.length = 4,
    this.hasError = false,
    this.isEnabled = true,
  });

  @override
  Widget build(BuildContext context) {
    final cobalt = AppTheme.cobalt(context);
    final hairline = AppTheme.hairlineBorder(context);
    final danger = AppTheme.isDark(context)
        ? const Color(0xFFF87171)
        : AppTheme.dangerColor;

    return Semantics(
      label: 'PIN entry, $filledCount of $length digits entered',
      child: Row(
        mainAxisAlignment: MainAxisAlignment.center,
        children: List.generate(length, (index) {
          final isFilled = index < filledCount;
          final isActive = isEnabled && index == filledCount;
          final borderColor = hasError
              ? danger
              : (isActive || isFilled)
                  ? cobalt
                  : hairline;

          return Padding(
            padding: const EdgeInsets.symmetric(horizontal: 7),
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 160),
              width: 54,
              height: 54,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                color: isEnabled
                    ? AppTheme.surfaceColor(context)
                    : AppTheme.elevatedSurfaceColor(context),
                borderRadius: BorderRadius.circular(14),
                border: Border.all(
                  color: borderColor,
                  width: isActive ? 1.6 : 1.2,
                ),
              ),
              child: AnimatedScale(
                scale: isFilled ? 1 : 0,
                duration: const Duration(milliseconds: 140),
                curve: Curves.easeOutBack,
                child: Container(
                  width: 12,
                  height: 12,
                  decoration: BoxDecoration(
                    color: hasError ? danger : AppTheme.navyOrCobalt(context),
                    shape: BoxShape.circle,
                  ),
                ),
              ),
            ),
          );
        }),
      ),
    );
  }
}

/// Thumb-zone numeric keypad with optional fingerprint key and backspace.
class PinKeypad extends StatelessWidget {
  final ValueChanged<String> onDigit;
  final VoidCallback onBackspace;
  final VoidCallback? onBiometric;
  final bool isEnabled;

  const PinKeypad({
    super.key,
    required this.onDigit,
    required this.onBackspace,
    this.onBiometric,
    this.isEnabled = true,
  });

  static const List<List<String>> _digitRows = [
    ['1', '2', '3'],
    ['4', '5', '6'],
    ['7', '8', '9'],
  ];

  @override
  Widget build(BuildContext context) {
    final biometricHandler = onBiometric;

    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        for (final row in _digitRows)
          _KeyRow(
            children: [
              for (final digit in row) _buildDigitKey(context, digit),
            ],
          ),
        _KeyRow(
          children: [
            if (biometricHandler != null)
              _KeypadButton(
                semanticLabel: 'Use fingerprint',
                onTap: isEnabled ? biometricHandler : null,
                child: Icon(
                  Icons.fingerprint_rounded,
                  size: 34,
                  color: AppTheme.cobalt(context),
                ),
              )
            else
              const SizedBox.shrink(),
            _buildDigitKey(context, '0'),
            _KeypadButton(
              semanticLabel: 'Delete digit',
              onTap: isEnabled ? onBackspace : null,
              child: Icon(
                Icons.backspace_outlined,
                size: 26,
                color: AppTheme.inkPrimary(context),
              ),
            ),
          ],
        ),
      ],
    );
  }

  Widget _buildDigitKey(BuildContext context, String digit) {
    return _KeypadButton(
      semanticLabel: digit,
      onTap: isEnabled ? () => onDigit(digit) : null,
      child: Text(
        digit,
        style: TextStyle(
          fontSize: 28,
          fontWeight: FontWeight.w500,
          color: AppTheme.inkPrimary(context),
        ),
      ),
    );
  }
}

class _KeyRow extends StatelessWidget {
  final List<Widget> children;

  const _KeyRow({required this.children});

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      height: 66,
      child: Row(
        children: [
          for (final child in children) Expanded(child: Center(child: child)),
        ],
      ),
    );
  }
}

class _KeypadButton extends StatelessWidget {
  final Widget child;
  final String semanticLabel;
  final VoidCallback? onTap;

  const _KeypadButton({
    required this.child,
    required this.semanticLabel,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final handler = onTap;

    return Semantics(
      button: true,
      enabled: handler != null,
      label: semanticLabel,
      excludeSemantics: true,
      child: Opacity(
        opacity: handler == null ? 0.4 : 1,
        child: Material(
          color: Colors.transparent,
          shape: const StadiumBorder(),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            onTap: handler == null
                ? null
                : () {
                    HapticFeedback.selectionClick();
                    handler();
                  },
            child: SizedBox(
              width: 84,
              height: 60,
              child: Center(child: child),
            ),
          ),
        ),
      ),
    );
  }
}
