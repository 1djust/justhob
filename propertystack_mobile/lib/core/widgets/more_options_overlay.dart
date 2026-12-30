import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../features/auth/presentation/auth_notifier.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';

void showMoreOptionsOverlay(BuildContext context, WidgetRef ref) {
  HapticFeedback.mediumImpact();
  showModalBottomSheet(
    context: context,
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
    ),
    backgroundColor: AppTheme.surfaceColor(context),
    builder: (sheetContext) {
      final inkPrimary = AppTheme.inkPrimary(sheetContext);
      final inkSecondary = AppTheme.inkSecondary(sheetContext);
      final hairline = AppTheme.hairlineBorder(sheetContext);
      final cobalt = AppTheme.cobalt(sheetContext);
      final successInk = AppTheme.successInk(sheetContext);
      final warningInk = AppTheme.warningInk(sheetContext);
      final dangerInk = AppTheme.dangerInk(sheetContext);

      return SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 12, 20, 20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              // Drag handle
              Container(
                width: 40,
                height: 4,
                decoration: BoxDecoration(
                  color: hairline,
                  borderRadius: BorderRadius.circular(2),
                ),
              ),
              const SizedBox(height: 16),
              Text(
                'More Options',
                style: TextStyle(
                  fontSize: 18,
                  fontWeight: FontWeight.w800,
                  color: inkPrimary,
                ),
              ),
              const SizedBox(height: 16),

              Builder(
                builder: (context) {
                  final user = ref.read(authStateProvider).valueOrNull;
                  final isManager = user?.role == 'PROPERTY_MANAGER' ||
                      user?.globalRole == 'PROPERTY_MANAGER' ||
                      (user?.workspaces.any((m) => m.role == 'PROPERTY_MANAGER') ?? false);

                  return Wrap(
                    alignment: WrapAlignment.center,
                    spacing: 10,
                    runSpacing: 10,
                    children: [
                      if (isManager)
                        _buildOverlayItem(
                          context,
                          icon: Icons.people_outline_rounded,
                          label: 'Owners',
                          color: cobalt,
                          bgColor: AppTheme.statusBg(context, AppTheme.brandCobalt),
                          borderColor: AppTheme.statusBorder(context, AppTheme.brandCobalt),
                          onTap: () {
                            Navigator.pop(context);
                            context.push('/landlord/owners');
                          },
                        ),
                      _buildOverlayItem(
                        context,
                        icon: Icons.event_repeat_rounded,
                        label: 'Renewals',
                        color: cobalt,
                        bgColor: AppTheme.statusBg(context, AppTheme.brandCobalt),
                        borderColor: AppTheme.statusBorder(context, AppTheme.brandCobalt),
                        onTap: () {
                          Navigator.pop(context);
                          context.push('/landlord/renewals');
                        },
                      ),
                      _buildOverlayItem(
                        context,
                        icon: Icons.pie_chart_outline_rounded,
                        label: 'Occupancy',
                        color: successInk,
                        bgColor: AppTheme.statusBg(context, AppTheme.successColor),
                        borderColor: AppTheme.statusBorder(context, AppTheme.successColor),
                        onTap: () {
                          Navigator.pop(context);
                          context.push('/landlord/occupancy');
                        },
                      ),
                      _buildOverlayItem(
                        context,
                        icon: Icons.build_outlined,
                        label: 'Maintenance',
                        color: warningInk,
                        bgColor: AppTheme.statusBg(context, AppTheme.warningColor),
                        borderColor: AppTheme.statusBorder(context, AppTheme.warningColor),
                        onTap: () {
                          Navigator.pop(context);
                          context.push('/landlord/maintenance');
                        },
                      ),
                      if (!isManager)
                        _buildOverlayItem(
                          context,
                          icon: Icons.account_balance_outlined,
                          label: 'Payout Info',
                          color: cobalt,
                          bgColor: AppTheme.statusBg(context, AppTheme.brandCobalt),
                          borderColor: AppTheme.statusBorder(context, AppTheme.brandCobalt),
                          onTap: () {
                            Navigator.pop(context);
                            context.push('/profile');
                          },
                        ),
                    ],
                  );
                },
              ),
              const SizedBox(height: 20),

              // Profile & Settings row
              Divider(height: 1, color: hairline),
              const SizedBox(height: 12),
              Row(
                children: [
                  Expanded(
                    child: _buildOverlayTextItem(
                      icon: Icons.person_outline_rounded,
                      label: 'Profile',
                      color: inkSecondary,
                      onTap: () {
                        Navigator.pop(sheetContext);
                        sheetContext.push('/profile');
                      },
                    ),
                  ),
                  Expanded(
                    child: _buildOverlayTextItem(
                      icon: Icons.help_outline_rounded,
                      label: 'Help Center',
                      color: inkSecondary,
                      onTap: () {
                        Navigator.pop(sheetContext);
                        ScaffoldMessenger.of(sheetContext).showSnackBar(
                          const SnackBar(content: Text('Opening PropertyStack Support...')),
                        );
                      },
                    ),
                  ),
                  Expanded(
                    child: _buildOverlayTextItem(
                      icon: Icons.logout_rounded,
                      label: 'Sign Out',
                      color: dangerInk,
                      onTap: () {
                        Navigator.pop(sheetContext);
                        ref.read(authStateProvider.notifier).logout();
                      },
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      );
    },
  );
}

Widget _buildOverlayItem(
  BuildContext context, {
  required IconData icon,
  required String label,
  required Color color,
  required Color bgColor,
  required Color borderColor,
  required VoidCallback onTap,
}) {
  return InkWell(
    onTap: () {
      HapticFeedback.selectionClick();
      onTap();
    },
    borderRadius: BorderRadius.circular(16),
    child: Container(
      width: 96,
      padding: const EdgeInsets.symmetric(vertical: 16, horizontal: 8),
      decoration: BoxDecoration(
        color: bgColor,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: borderColor),
      ),
      child: Column(
        children: [
          Icon(icon, color: color, size: 28),
          const SizedBox(height: 8),
          Text(
            label,
            style: TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w700,
              color: color,
            ),
            textAlign: TextAlign.center,
          ),
        ],
      ),
    ),
  );
}

Widget _buildOverlayTextItem({
  required IconData icon,
  required String label,
  required VoidCallback onTap,
  required Color color,
}) {
  return InkWell(
    onTap: () {
      HapticFeedback.selectionClick();
      onTap();
    },
    borderRadius: BorderRadius.circular(12),
    child: Padding(
      padding: const EdgeInsets.symmetric(vertical: 10),
      child: Column(
        children: [
          Icon(icon, color: color, size: 22),
          const SizedBox(height: 4),
          Text(
            label,
            style: TextStyle(
              fontSize: 11,
              fontWeight: FontWeight.w600,
              color: color,
            ),
          ),
        ],
      ),
    ),
  );
}
