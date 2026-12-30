import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';
import '../../../auth/presentation/auth_notifier.dart';

void showMoreOptionsSheet(BuildContext context) {
  showModalBottomSheet(
    context: context,
    isScrollControlled: true,
    backgroundColor: Colors.transparent,
    builder: (context) => const MoreOptionsSheet(),
  );
}

class MoreOptionsSheet extends ConsumerWidget {
  const MoreOptionsSheet({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final user = ref.watch(authStateProvider).valueOrNull;
    final isManager = user?.role == 'PROPERTY_MANAGER' ||
        user?.globalRole == 'PROPERTY_MANAGER' ||
        (user?.workspaces.any((m) => m.role == 'PROPERTY_MANAGER') ?? false);
    final surface = AppTheme.surfaceColor(context);
    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);
    final hairline = AppTheme.hairlineBorder(context);

    return Container(
      decoration: BoxDecoration(
        color: surface,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(28)),
      ),
      padding: EdgeInsets.only(
        left: 20,
        right: 20,
        top: 12,
        bottom: MediaQuery.of(context).padding.bottom + 20,
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // Drag handle pill
          Center(
            child: Container(
              width: 38,
              height: 4,
              decoration: BoxDecoration(
                color: hairline,
                borderRadius: BorderRadius.circular(2),
              ),
            ),
          ),
          const SizedBox(height: 16),

          // Sheet Title & Subtitle
          Text(
            'More Features',
            style: TextStyle(
              fontSize: 22,
              fontWeight: FontWeight.w900,
              color: inkPrimary,
              letterSpacing: -0.5,
            ),
          ),
          const SizedBox(height: 4),
          Text(
            'Management tools not on the main menu',
            style: TextStyle(
              fontSize: 13,
              fontWeight: FontWeight.w500,
              color: inkSecondary,
            ),
          ),
          const SizedBox(height: 20),

          // 1. Owners Option (Manager only)
          if (isManager) ...[
            _buildMoreOptionTile(
              context,
              title: 'Owners',
              subtitle: 'Manage property owners & payout strategies',
              icon: Icons.supervisor_account_rounded,
              iconBgColor: AppTheme.statusBg(context, AppTheme.brandCobalt),
              iconColor: AppTheme.cobalt(context),
              onTap: () {
                Navigator.pop(context);
                context.push('/landlord/owners');
              },
            ),
            const SizedBox(height: 12),
          ],

          // 2. Occupancy Option
          _buildMoreOptionTile(
            context,
            title: 'Occupancy',
            subtitle: 'View unit occupancy rates & analytics',
            icon: Icons.pie_chart_rounded,
            iconBgColor: AppTheme.statusBg(context, AppTheme.successColor),
            iconColor: AppTheme.successInk(context),
            onTap: () {
              Navigator.pop(context);
              context.push('/landlord/occupancy');
            },
          ),
          const SizedBox(height: 12),

          // 3. Lease Renewals & Expiries Option
          _buildMoreOptionTile(
            context,
            title: 'Lease Renewals',
            subtitle: 'Track expiring leases, holdovers & approvals',
            icon: Icons.event_repeat_rounded,
            iconBgColor: AppTheme.statusBg(context, AppTheme.brandCobalt),
            iconColor: AppTheme.cobalt(context),
            onTap: () {
              Navigator.pop(context);
              context.push('/landlord/renewals');
            },
          ),
          const SizedBox(height: 12),

          // 3. Maintenance Option
          _buildMoreOptionTile(
            context,
            title: 'Maintenance',
            subtitle: 'Track work orders & tenant requests',
            icon: Icons.handyman_rounded,
            iconBgColor: AppTheme.statusBg(context, AppTheme.warningColor),
            iconColor: AppTheme.warningInk(context),
            onTap: () {
              Navigator.pop(context);
              context.push('/landlord/maintenance');
            },
          ),
          const SizedBox(height: 16),

          Divider(color: hairline, thickness: 1),
          const SizedBox(height: 8),

          // Profile / Account Settings quick link
          InkWell(
            onTap: () {
              Navigator.pop(context);
              context.push('/profile');
            },
            borderRadius: BorderRadius.circular(14),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12.0, vertical: 10.0),
              child: Row(
                children: [
                  Icon(Icons.settings_outlined, color: inkSecondary, size: 20),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Text(
                      'Account Settings & Profile',
                      style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                        color: inkPrimary,
                      ),
                    ),
                  ),
                  Icon(Icons.chevron_right_rounded, color: inkSecondary, size: 20),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildMoreOptionTile(
    BuildContext context, {
    required String title,
    required String subtitle,
    required IconData icon,
    required Color iconBgColor,
    required Color iconColor,
    required VoidCallback onTap,
  }) {
    final isDark = AppTheme.isDark(context);
    final tileColor = isDark ? AppTheme.darkSurfaceElevated : Colors.white;
    final hairline = AppTheme.hairlineBorder(context);
    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);

    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(16),
      child: Container(
        padding: const EdgeInsets.all(14.0),
        decoration: BoxDecoration(
          color: tileColor,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: hairline),
        ),
        child: Row(
          children: [
            Container(
              width: 48,
              height: 48,
              decoration: BoxDecoration(
                color: iconBgColor,
                borderRadius: BorderRadius.circular(14),
              ),
              alignment: Alignment.center,
              child: Icon(icon, color: iconColor, size: 24),
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    style: TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w800,
                      color: inkPrimary,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    subtitle,
                    style: TextStyle(
                      fontSize: 12.5,
                      fontWeight: FontWeight.w500,
                      color: inkSecondary,
                    ),
                  ),
                ],
              ),
            ),
            Icon(
              Icons.chevron_right_rounded,
              color: inkSecondary,
              size: 22,
            ),
          ],
        ),
      ),
    );
  }
}
