import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';
import 'notifications_notifier.dart';
import '../../../shared/domain/notification.dart';
import '../../auth/presentation/auth_notifier.dart';
import '../../profile/presentation/billing_subscription_screen.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';

class NotificationsScreen extends ConsumerStatefulWidget {
  const NotificationsScreen({super.key});

  @override
  ConsumerState<NotificationsScreen> createState() => _NotificationsScreenState();
}

class _NotificationsScreenState extends ConsumerState<NotificationsScreen> {
  @override
  void initState() {
    super.initState();
    // Trigger a fresh fetch when this screen opens
    WidgetsBinding.instance.addPostFrameCallback((_) {
      ref.read(notificationsProvider.notifier).fetchNotifications();
    });
  }

  @override
  Widget build(BuildContext context) {
    final notificationsAsync = ref.watch(notificationsProvider);

    return Scaffold(
      backgroundColor: AppTheme.scaffoldColor(context),
      body: SafeArea(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            _buildHeader(),
            Expanded(
              child: notificationsAsync.when(
                loading: () => Center(child: CircularProgressIndicator(color: AppTheme.cobalt(context))),
                error: (e, _) => Padding(
                  padding: const EdgeInsets.all(24.0),
                  child: Center(
                    child: Text(
                      'Failed to load notifications. Swipe down to retry.',
                      style: TextStyle(color: AppTheme.dangerInk(context), fontSize: 14),
                      textAlign: TextAlign.center,
                    ),
                  ),
                ),
                data: (items) => _buildList(items),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildHeader() {
    return Container(
      padding: const EdgeInsets.fromLTRB(8, 16, 16, 12),
      decoration: BoxDecoration(
        color: AppTheme.scaffoldColor(context),
      ),
      child: Row(
        children: [
          IconButton(
            onPressed: () {
              if (context.canPop()) {
                context.pop();
              } else {
                context.go('/landlord');
              }
            },
            icon: Icon(
              Icons.arrow_back_ios_new_rounded,
              color: AppTheme.inkPrimary(context),
              size: 20,
            ),
          ),
          const SizedBox(width: 4),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Notifications',
                  style: TextStyle(
                    fontSize: 24,
                    fontWeight: FontWeight.w900,
                    color: AppTheme.inkPrimary(context),
                    letterSpacing: -0.5,
                  ),
                ),
                Text(
                  'Stay on top of every update',
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w500,
                    color: AppTheme.inkSecondary(context),
                  ),
                ),
              ],
            ),
          ),
          TextButton(
            onPressed: () =>
                ref.read(notificationsProvider.notifier).markAllAsRead(),
            child: Text(
              'Mark all read',
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w700,
                color: AppTheme.cobalt(context),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildList(List<NotificationItem> items) {
    if (items.isEmpty) {
      return Center(
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Container(
              padding: const EdgeInsets.all(20),
              decoration: BoxDecoration(
                color: AppTheme.softTint(context, AppTheme.brandCobalt),
                shape: BoxShape.circle,
              ),
              child: Icon(
                Icons.notifications_off_outlined,
                size: 48,
                color: AppTheme.cobalt(context),
              ),
            ),
            const SizedBox(height: 16),
            Text(
              'No notifications yet',
              style: TextStyle(
                fontSize: 18,
                fontWeight: FontWeight.w800,
                color: AppTheme.inkPrimary(context),
              ),
            ),
            const SizedBox(height: 8),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 40),
              child: Text(
                'You\'ll be alerted here when payments, maintenance, or lease events happen.',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 13,
                  color: AppTheme.inkSecondary(context),
                  height: 1.4,
                ),
              ),
            ),
          ],
        ),
      );
    }

    final now = DateTime.now();
    final todayItems = items
        .where((n) => now.difference(n.createdAt).inDays == 0)
        .toList();
    final earlierItems = items
        .where((n) => now.difference(n.createdAt).inDays > 0)
        .toList();

    return RefreshIndicator(
      onRefresh: () =>
          ref.read(notificationsProvider.notifier).fetchNotifications(),
      color: AppTheme.brandCobalt,
      child: ListView(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
        children: [
          if (todayItems.isNotEmpty) ...[
            _sectionLabel('TODAY'),
            const SizedBox(height: 8),
            ...todayItems.map((n) => Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: _NotificationCard(
                    item: n,
                    onTap: () => _handleCardTap(n),
                  ),
                )),
            const SizedBox(height: 8),
          ],
          if (earlierItems.isNotEmpty) ...[
            _sectionLabel('EARLIER'),
            const SizedBox(height: 8),
            ...earlierItems.map((n) => Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: _NotificationCard(
                    item: n,
                    onTap: () => _handleCardTap(n),
                  ),
                )),
          ],
          // Show all items if neither group has content (fallback)
          if (todayItems.isEmpty && earlierItems.isEmpty)
            ...items.map((n) => Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: _NotificationCard(
                    item: n,
                    onTap: () => _handleCardTap(n),
                  ),
                )),
        ],
      ),
    );
  }

  void _handleCardTap(NotificationItem item) {
    if (!item.isRead) {
      ref.read(notificationsProvider.notifier).markAsRead(item.id);
    }
    final type = item.type.toUpperCase();
    if (type.contains('UPGRADE') || type.contains('SUBSCRIPTION')) {
      final user = ref.read(authStateProvider).valueOrNull;
      final activeMember = user?.workspaces
              .where((m) => m.workspaceId == user.workspaceId)
              .firstOrNull ??
          user?.workspaces
              .where((m) => m.role == 'PROPERTY_MANAGER')
              .firstOrNull ??
          user?.workspaces.firstOrNull;
      final wsId = activeMember?.workspaceId ?? user?.workspaceId;
      final wsName = activeMember?.workspace.name ?? 'Workspace';
      if (wsId != null && wsId.isNotEmpty) {
        Navigator.push(
          context,
          MaterialPageRoute(
            builder: (_) => BillingSubscriptionScreen(
              workspaceId: wsId,
              initialWorkspaceName: wsName,
            ),
          ),
        );
      }
    } else if (type.contains('PAYMENT') ||
        type.contains('OVERDUE') ||
        type.contains('RENT')) {
      context.push('/landlord/payments');
    } else if (type.contains('MAINTENANCE') ||
        type.contains('PLUMBING') ||
        type.contains('REPAIR')) {
      context.push('/maintenance');
    } else if (type.contains('TENANT') ||
        type.contains('LEASE') ||
        type.contains('APPLICATION')) {
      context.push('/landlord/tenants');
    }
  }

  Widget _sectionLabel(String label) {
    return Text(
      label,
      style: TextStyle(
        fontSize: 11,
        fontWeight: FontWeight.w800,
        color: AppTheme.inkSecondary(context),
        letterSpacing: 1.2,
      ),
    );
  }
}

// --------------- _NotificationCard ---------------

class _NotificationCard extends StatelessWidget {
  final NotificationItem item;
  final VoidCallback onTap;

  const _NotificationCard({
    required this.item,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final config = _configFor(context, item.type);

    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(16),
        child: Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            color: AppTheme.surfaceColor(context),
            borderRadius: BorderRadius.circular(16),
            border: Border.all(
              color: item.isRead
                  ? AppTheme.hairlineBorder(context)
                  : AppTheme.statusBorder(context, AppTheme.brandCobalt),
              width: item.isRead ? 1 : 1.5,
            ),
            boxShadow: AppTheme.cardShadow(context),
          ),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // Icon
              Container(
                width: 42,
                height: 42,
                decoration: BoxDecoration(
                  color: config.bgColor,
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Icon(config.icon, color: config.iconColor, size: 20),
              ),
              const SizedBox(width: 12),
              // Text content
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            item.title,
                            style: TextStyle(
                              fontSize: 14,
                              fontWeight: item.isRead
                                  ? FontWeight.w600
                                  : FontWeight.w800,
                              color: AppTheme.inkPrimary(context),
                            ),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                        Text(
                          _timeAgo(item.createdAt),
                          style: TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w600,
                            color: AppTheme.inkSecondary(context),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 3),
                    Text(
                      item.message,
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w500,
                        color: AppTheme.inkSecondary(context),
                        height: 1.35,
                      ),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ],
                ),
              ),
              if (!item.isRead) ...[
                const SizedBox(width: 8),
                Container(
                  width: 8,
                  height: 8,
                  margin: const EdgeInsets.only(top: 4),
                  decoration: BoxDecoration(
                    color: AppTheme.cobalt(context),
                    shape: BoxShape.circle,
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }

  String _timeAgo(DateTime dt) {
    final diff = DateTime.now().difference(dt);
    if (diff.inMinutes < 60) return '${diff.inMinutes}m';
    if (diff.inHours < 24) return '${diff.inHours}h';
    if (diff.inDays == 1) return 'Yesterday';
    if (diff.inDays < 7) return '${diff.inDays}d';
    return DateFormat('MMM d').format(dt);
  }

  _NotifConfig _configFor(BuildContext context, String type) {
    final isDark = AppTheme.isDark(context);
    switch (type.toUpperCase()) {
      case 'PAYMENT_RECEIVED':
      case 'PAYMENT_APPROVED':
      case 'UPGRADE_APPROVED':
        return _NotifConfig(
          bgColor: AppTheme.statusBg(context, AppTheme.successColor),
          iconColor: AppTheme.successInk(context),
          icon: type.toUpperCase() == 'UPGRADE_APPROVED'
              ? Icons.workspace_premium_rounded
              : Icons.payments_rounded,
        );
      case 'RENT_OVERDUE':
      case 'OVERDUE':
      case 'UPGRADE_REJECTED':
      case 'SUBSCRIPTION_EXPIRED':
        return _NotifConfig(
          bgColor: AppTheme.statusBg(context, AppTheme.dangerColor),
          iconColor: AppTheme.dangerInk(context),
          icon: Icons.warning_amber_rounded,
        );
      case 'LEASE_EXPIRING':
      case 'LEASE_EXPIRING_SOON':
      case 'SUBSCRIPTION_EXPIRING_7D':
      case 'SUBSCRIPTION_EXPIRING_1D':
        return _NotifConfig(
          bgColor: AppTheme.statusBg(context, AppTheme.warningColor),
          iconColor: AppTheme.warningInk(context),
          icon: Icons.schedule_rounded,
        );
      case 'MAINTENANCE_LOGGED':
      case 'MAINTENANCE_COMPLETED':
      case 'PLUMBING_REQUEST':
        return _NotifConfig(
          bgColor: AppTheme.statusBg(context, AppTheme.brandCobalt),
          iconColor: AppTheme.cobalt(context),
          icon: Icons.home_repair_service_rounded,
        );
      case 'TENANT_APPLICATION':
      case 'NEW_TENANT_APPLICATION':
        return _NotifConfig(
          bgColor: AppTheme.statusBg(context, const Color(0xFF0D9488)),
          iconColor: isDark ? const Color(0xFF2DD4BF) : const Color(0xFF0D9488),
          icon: Icons.person_add_rounded,
        );
      default:
        return _NotifConfig(
          bgColor: AppTheme.elevatedSurfaceColor(context),
          iconColor: AppTheme.inkSecondary(context),
          icon: Icons.notifications_rounded,
        );
    }
  }
}

class _NotifConfig {
  final Color bgColor;
  final Color iconColor;
  final IconData icon;
  _NotifConfig({
    required this.bgColor,
    required this.iconColor,
    required this.icon,
  });
}
