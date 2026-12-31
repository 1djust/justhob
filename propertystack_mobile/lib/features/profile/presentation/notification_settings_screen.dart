import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';
import '../../auth/presentation/auth_notifier.dart';

class NotificationSettingsScreen extends ConsumerWidget {
  const NotificationSettingsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final user = ref.watch(authStateProvider).valueOrNull;
    final role = user?.role ?? (user?.workspaces.firstOrNull?.role ?? 'TENANT');
    final isLandlord = role == 'LANDLORD';
    final isManager = role == 'PROPERTY_MANAGER' || role == 'SUPER_ADMIN';
    final accountEmail = user?.email;

    return Scaffold(
      backgroundColor: AppTheme.scaffoldColor(context),
      appBar: AppBar(
        title: const Text('Notifications'),
        backgroundColor: AppTheme.surfaceColor(context),
        elevation: 0,
        scrolledUnderElevation: 0,
        iconTheme: IconThemeData(color: AppTheme.inkPrimary(context)),
        titleTextStyle: theme.textTheme.titleLarge?.copyWith(
          color: AppTheme.inkPrimary(context),
          fontWeight: FontWeight.bold,
        ),
      ),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            _buildSectionHeader(context, 'Delivery Methods'),
            _buildStatusCard(
              context,
              children: [
                _StatusRow(
                  icon: Icons.mark_email_read_outlined,
                  iconBg: AppTheme.statusBg(context, AppTheme.successColor),
                  iconColor: AppTheme.successInk(context),
                  title: 'Email & In-App Lease Alerts',
                  subtitle: accountEmail != null && accountEmail.isNotEmpty
                      ? 'Active on $accountEmail and inside your in-app notification inbox.'
                      : 'Active on your account email and inside your in-app notification inbox.',
                  badgeLabel: 'Active',
                  badgeBg: AppTheme.statusBg(context, AppTheme.successColor),
                  badgeFg: AppTheme.successInk(context),
                ),
                Divider(height: 1, color: AppTheme.hairlineBorder(context)),
                _StatusRow(
                  icon: Icons.notifications_paused_outlined,
                  iconBg: AppTheme.elevatedSurfaceColor(context),
                  iconColor: AppTheme.inkSecondary(context),
                  title: 'Device Push Notifications',
                  subtitle:
                      'Native push notifications are not yet enabled on this app version. Check your email and the notification bell for updates.',
                  badgeLabel: 'Coming Soon',
                  badgeBg: AppTheme.statusBg(context, AppTheme.warningColor),
                  badgeFg: AppTheme.warningInk(context),
                  dimmed: true,
                ),
              ],
            ),
            const SizedBox(height: 28),
            _buildSectionHeader(context, 'Active Alert Categories'),
            _buildStatusCard(
              context,
              children: [
                _StatusRow(
                  icon: Icons.event_repeat_rounded,
                  iconBg: AppTheme.statusBg(context, AppTheme.brandCobalt),
                  iconColor: AppTheme.cobalt(context),
                  title: 'Lease Expiry & Renewals',
                  subtitle: isLandlord
                      ? 'Upcoming lease expiries, renewal proposals awaiting your approval, and tenant decisions.'
                      : (isManager
                          ? '90/60/30/14/7/1-day expiry alerts, holdover notices, and landlord or tenant renewal updates.'
                          : 'Proactive expiry reminders, holdover alerts, and renewal offers from your property manager.'),
                  badgeLabel: 'Active',
                  badgeBg: AppTheme.statusBg(context, AppTheme.successColor),
                  badgeFg: AppTheme.successInk(context),
                ),
                Divider(height: 1, color: AppTheme.hairlineBorder(context)),
                _StatusRow(
                  icon: Icons.payments_outlined,
                  iconBg: AppTheme.statusBg(context, AppTheme.successColor),
                  iconColor: AppTheme.successInk(context),
                  title: isLandlord
                      ? 'Rent & Disbursement Alerts'
                      : (isManager
                          ? 'Rent Collections & Due Dates'
                          : 'Payment Reminders'),
                  subtitle: isLandlord
                      ? 'Notifications when rent is collected or disbursed to your bank.'
                      : (isManager
                          ? 'Alerts for tenant rent payments and overdue balances.'
                          : 'Alerts for upcoming, overdue, and confirmed rent invoices.'),
                  badgeLabel: 'Active',
                  badgeBg: AppTheme.statusBg(context, AppTheme.successColor),
                  badgeFg: AppTheme.successInk(context),
                ),
                Divider(height: 1, color: AppTheme.hairlineBorder(context)),
                _StatusRow(
                  icon: Icons.home_repair_service_outlined,
                  iconBg: AppTheme.statusBg(context, AppTheme.warningColor),
                  iconColor: AppTheme.warningInk(context),
                  title: isLandlord
                      ? 'Property & Maintenance'
                      : (isManager
                          ? 'Maintenance Requests'
                          : 'Maintenance Updates'),
                  subtitle: isLandlord
                      ? 'Notifications on tenant repair requests across your properties.'
                      : (isManager
                          ? 'Alerts when tenants submit or update repair requests.'
                          : 'Status changes on your maintenance requests.'),
                  badgeLabel: 'Active',
                  badgeBg: AppTheme.statusBg(context, AppTheme.successColor),
                  badgeFg: AppTheme.successInk(context),
                ),
              ],
            ),
            const SizedBox(height: 20),
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: AppTheme.statusBg(context, AppTheme.brandCobalt),
                borderRadius: BorderRadius.circular(14),
                border: Border.all(
                  color: AppTheme.statusBorder(context, AppTheme.brandCobalt),
                ),
              ),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Icon(
                    Icons.info_outline_rounded,
                    size: 18,
                    color: AppTheme.infoInk(context),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      'Critical tenancy, lease expiry, and payment notices remain active via email and in-app alerts so important deadlines are never missed.',
                      style: TextStyle(
                        fontSize: 12.5,
                        height: 1.4,
                        color: AppTheme.inkPrimary(context),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildSectionHeader(BuildContext context, String title) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 12, left: 4),
      child: Text(
        title.toUpperCase(),
        style: TextStyle(
          fontSize: 12,
          fontWeight: FontWeight.w800,
          color: AppTheme.inkSecondary(context),
          letterSpacing: 1.1,
        ),
      ),
    );
  }

  Widget _buildStatusCard(
    BuildContext context, {
    required List<Widget> children,
  }) {
    return Container(
      decoration: BoxDecoration(
        color: AppTheme.surfaceColor(context),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: AppTheme.hairlineBorder(context)),
        boxShadow: AppTheme.cardShadow(context),
      ),
      child: Column(children: children),
    );
  }
}

class _StatusRow extends StatelessWidget {
  final IconData icon;
  final Color iconBg;
  final Color iconColor;
  final String title;
  final String subtitle;
  final String badgeLabel;
  final Color badgeBg;
  final Color badgeFg;
  final bool dimmed;

  const _StatusRow({
    required this.icon,
    required this.iconBg,
    required this.iconColor,
    required this.title,
    required this.subtitle,
    required this.badgeLabel,
    required this.badgeBg,
    required this.badgeFg,
    this.dimmed = false,
  });

  @override
  Widget build(BuildContext context) {
    return Opacity(
      opacity: dimmed ? 0.72 : 1.0,
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Container(
              width: 40,
              height: 40,
              decoration: BoxDecoration(
                color: iconBg,
                borderRadius: BorderRadius.circular(12),
              ),
              child: Icon(icon, color: iconColor, size: 20),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Wrap(
                    spacing: 8,
                    runSpacing: 6,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      Text(
                        title,
                        style: TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w700,
                          color: AppTheme.inkPrimary(context),
                        ),
                      ),
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 8,
                          vertical: 3,
                        ),
                        decoration: BoxDecoration(
                          color: badgeBg,
                          borderRadius: BorderRadius.circular(8),
                        ),
                        child: Text(
                          badgeLabel,
                          style: TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w800,
                            color: badgeFg,
                          ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 5),
                  Text(
                    subtitle,
                    style: TextStyle(
                      fontSize: 13,
                      height: 1.4,
                      color: AppTheme.inkSecondary(context),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
