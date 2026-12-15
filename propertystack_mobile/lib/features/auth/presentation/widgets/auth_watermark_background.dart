import 'package:flutter/material.dart';
import '../../../../core/theme/app_theme.dart';

/// Faint property & finance icon pattern that fades out toward the content.
class AuthWatermarkBackground extends StatelessWidget {
  final double height;

  const AuthWatermarkBackground({super.key, this.height = 300});

  static const List<IconData> _icons = [
    Icons.home_work_outlined,
    Icons.receipt_long_outlined,
    Icons.account_balance_wallet_outlined,
    Icons.apartment_outlined,
    Icons.payments_outlined,
    Icons.vpn_key_outlined,
    Icons.credit_card_outlined,
    Icons.real_estate_agent_outlined,
    Icons.account_balance_outlined,
    Icons.request_quote_outlined,
    Icons.house_outlined,
    Icons.savings_outlined,
    Icons.domain_outlined,
    Icons.handshake_outlined,
    Icons.point_of_sale_outlined,
    Icons.description_outlined,
  ];

  static const int _iconCount = 40;

  @override
  Widget build(BuildContext context) {
    final iconColor = AppTheme.inkSecondary(context)
        .withValues(alpha: AppTheme.isDark(context) ? 0.10 : 0.09);

    return ExcludeSemantics(
      child: IgnorePointer(
        child: SizedBox(
          height: height,
          child: ClipRect(
            child: ShaderMask(
              blendMode: BlendMode.dstIn,
              shaderCallback: (rect) => const LinearGradient(
                begin: Alignment.topCenter,
                end: Alignment.bottomCenter,
                colors: [Colors.white, Colors.transparent],
                stops: [0.35, 1],
              ).createShader(rect),
              child: OverflowBox(
                alignment: Alignment.topCenter,
                maxHeight: double.infinity,
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(12, 12, 12, 0),
                  child: Wrap(
                    alignment: WrapAlignment.center,
                    spacing: 26,
                    runSpacing: 22,
                    children: List.generate(
                      _iconCount,
                      (index) => Icon(
                        _icons[index % _icons.length],
                        size: 30,
                        color: iconColor,
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
