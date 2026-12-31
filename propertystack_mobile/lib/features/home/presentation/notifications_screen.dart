import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';
import 'home_notifier.dart';
import 'notifications_notifier.dart';
import '../../../shared/domain/notification.dart';
import '../../auth/domain/user.dart';
import '../../auth/presentation/auth_notifier.dart';
import '../../profile/presentation/billing_subscription_screen.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';

const Set<String> _leaseRenewalAndExpiryTypes = {
  'LEASE_EXPIRING',
  'LEASE_EXPIRING_SOON',
  'LEASE_EXPIRED',
  'TENANT_LEASE_EXPIRING',
  'LEASE_RENEWAL_OFFER',
  'LEASE_RENEWAL_APPROVAL_NEEDED',
  'LEASE_RENEWAL_LANDLORD_APPROVED',
  'LEASE_RENEWAL_LANDLORD_REJECTED',
  'LEASE_RENEWED',
  'LEASE_RENEWAL_REJECTED',
};

/// Returns true when [user] acts as a Property Manager or Landlord (not pure Tenant).
bool isManagementNotificationUser(User? user) {
  if (user == null) return false;
  final role = user.role?.toUpperCase();
  final globalRole = user.globalRole?.toUpperCase();
  if (role == 'PROPERTY_MANAGER' ||
      role == 'LANDLORD' ||
      role == 'SUPER_ADMIN' ||
      globalRole == 'PROPERTY_MANAGER' ||
      globalRole == 'LANDLORD') {
    return true;
  }
  return user.workspaces.any(
    (m) => m.role == 'PROPERTY_MANAGER' || m.role == 'LANDLORD',
  );
}

/// Role-aware navigation target resolved for a notification's primary CTA.
class NotificationRouteAction {
  final String label;
  final String? route;
  final bool useGo;
  final bool openBilling;
  final bool refreshTenantHome;

  const NotificationRouteAction({
    required this.label,
    this.route,
    this.useGo = false,
    this.openBilling = false,
    this.refreshTenantHome = false,
  });
}

/// Resolves the role-aware CTA label and valid route for a notification type.
NotificationRouteAction? resolveNotificationAction(
  String rawType, {
  required bool isManagement,
}) {
  final type = rawType.trim().toUpperCase();
  final isRenewalOrExpiry = _leaseRenewalAndExpiryTypes.contains(type) ||
      type.startsWith('LEASE_RENEWAL') ||
      type.contains('LEASE_EXPIR');

  if (!isManagement) {
    if (type == 'LEASE_RENEWAL_OFFER') {
      return const NotificationRouteAction(
        label: 'Review Renewal Offer',
        route: '/',
        useGo: true,
        refreshTenantHome: true,
      );
    }
    if (isRenewalOrExpiry || type.contains('LEASE')) {
      return const NotificationRouteAction(
        label: 'View Lease Status',
        route: '/',
        useGo: true,
        refreshTenantHome: true,
      );
    }
    if (type.contains('PAYMENT') ||
        type.contains('OVERDUE') ||
        type.contains('RENT')) {
      return const NotificationRouteAction(
        label: 'View Payments',
        route: '/payments',
      );
    }
    if (type.contains('MAINTENANCE') ||
        type.contains('PLUMBING') ||
        type.contains('REPAIR')) {
      return const NotificationRouteAction(
        label: 'View Maintenance',
        route: '/maintenance',
      );
    }
    return null;
  }

  if (type.contains('UPGRADE') || type.contains('SUBSCRIPTION')) {
    return const NotificationRouteAction(
      label: 'Manage Subscription',
      openBilling: true,
    );
  }
  if (isRenewalOrExpiry) {
    return NotificationRouteAction(
      label: type == 'LEASE_RENEWAL_APPROVAL_NEEDED'
          ? 'Review Approval'
          : 'View Lease Renewals',
      route: '/landlord/renewals',
    );
  }
  if (type.contains('PAYMENT') ||
      type.contains('OVERDUE') ||
      type.contains('RENT')) {
    return const NotificationRouteAction(
      label: 'View Payments',
      route: '/landlord/payments',
    );
  }
  if (type.contains('MAINTENANCE') ||
      type.contains('PLUMBING') ||
      type.contains('REPAIR')) {
    return const NotificationRouteAction(
      label: 'View Maintenance',
      route: '/landlord/maintenance',
    );
  }
  if (type.contains('TENANT') ||
      type.contains('APPLICATION') ||
      type.contains('LEASE')) {
    return const NotificationRouteAction(
      label: 'View Tenants',
      route: '/landlord/tenants',
    );
  }
  return null;
}

class NotificationsScreen extends ConsumerStatefulWidget {
  const NotificationsScreen({super.key});

  @override
  ConsumerState<NotificationsScreen> createState() =>
      _NotificationsScreenState();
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
                loading: () => Center(
                  child: CircularProgressIndicator(
                    color: AppTheme.cobalt(context),
                  ),
                ),
                error: (e, _) => Padding(
                  padding: const EdgeInsets.all(24.0),
                  child: Center(
                    child: Text(
                      'Failed to load notifications. Swipe down to retry.',
                      style: TextStyle(
                        color: AppTheme.dangerInk(context),
                        fontSize: 14,
                      ),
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
    final isManagement =
        isManagementNotificationUser(ref.watch(authStateProvider).valueOrNull);
    final unreadCount = ref.watch(unreadNotificationsCountProvider);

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
                context.go(isManagement ? '/landlord' : '/');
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
                Row(
                  children: [
                    Flexible(
                      child: Text(
                        'Notifications',
                        style: TextStyle(
                          fontSize: 24,
                          fontWeight: FontWeight.w900,
                          color: AppTheme.inkPrimary(context),
                          letterSpacing: -0.5,
                        ),
                      ),
                    ),
                    if (unreadCount > 0) ...[
                      const SizedBox(width: 8),
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 8,
                          vertical: 2,
                        ),
                        decoration: BoxDecoration(
                          color: AppTheme.softTint(
                            context,
                            AppTheme.brandCobalt,
                          ),
                          borderRadius: BorderRadius.circular(10),
                          border: Border.all(
                            color: AppTheme.statusBorder(
                              context,
                              AppTheme.brandCobalt,
                            ),
                          ),
                        ),
                        child: Text(
                          '$unreadCount unread',
                          style: TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w800,
                            color: AppTheme.cobalt(context),
                            fontFeatures: const [FontFeature.tabularFigures()],
                          ),
                        ),
                      ),
                    ],
                  ],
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
      ref.read(notificationsProvider.notifier).markAsRead(item.id).catchError(
            (_) {},
          );
    }

    final user = ref.read(authStateProvider).valueOrNull;
    final isManagement = isManagementNotificationUser(user);
    final action = resolveNotificationAction(
      item.type,
      isManagement: isManagement,
    );

    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (sheetCtx) => _NotificationDetailSheet(
        item: item,
        action: action,
        onPrimaryAction: action == null
            ? null
            : () {
                Navigator.of(sheetCtx).pop();
                if (!mounted) return;
                _executeAction(action, user);
              },
      ),
    );
  }

  void _executeAction(NotificationRouteAction action, User? user) {
    if (action.openBilling) {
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
      return;
    }

    if (action.refreshTenantHome) {
      ref.read(homeStateProvider.notifier).refresh().catchError((_) {});
    }

    final route = action.route;
    if (route == null || route.isEmpty) return;

    if (action.useGo) {
      context.go(route);
    } else {
      context.push(route);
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

// --------------- _NotificationDetailSheet ---------------

class _NotificationDetailSheet extends StatelessWidget {
  final NotificationItem item;
  final NotificationRouteAction? action;
  final VoidCallback? onPrimaryAction;

  const _NotificationDetailSheet({
    required this.item,
    required this.action,
    required this.onPrimaryAction,
  });

  @override
  Widget build(BuildContext context) {
    final config = _notificationConfigFor(context, item.type);
    final formattedTime = DateFormat('EEE, MMM d, yyyy · h:mm a')
        .format(item.createdAt.toLocal());
    final maxSheetHeight = MediaQuery.of(context).size.height * 0.78;

    return Container(
      constraints: BoxConstraints(maxHeight: maxSheetHeight),
      decoration: BoxDecoration(
        color: AppTheme.surfaceColor(context),
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      ),
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 12, 20, 20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Center(
                child: Container(
                  width: 40,
                  height: 4,
                  decoration: BoxDecoration(
                    color: AppTheme.hairlineBorder(context),
                    borderRadius: BorderRadius.circular(2),
                  ),
                ),
              ),
              const SizedBox(height: 18),
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Container(
                    width: 46,
                    height: 46,
                    decoration: BoxDecoration(
                      color: config.bgColor,
                      borderRadius: BorderRadius.circular(14),
                    ),
                    child: Icon(config.icon, color: config.iconColor, size: 22),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 8,
                            vertical: 3,
                          ),
                          decoration: BoxDecoration(
                            color: config.bgColor,
                            borderRadius: BorderRadius.circular(6),
                          ),
                          child: Text(
                            config.categoryLabel.toUpperCase(),
                            style: TextStyle(
                              fontSize: 10,
                              fontWeight: FontWeight.w800,
                              letterSpacing: 0.7,
                              color: config.iconColor,
                            ),
                          ),
                        ),
                        const SizedBox(height: 6),
                        Text(
                          formattedTime,
                          style: TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w600,
                            color: AppTheme.inkSecondary(context),
                          ),
                        ),
                      ],
                    ),
                  ),
                  IconButton(
                    onPressed: () => Navigator.of(context).pop(),
                    icon: Icon(
                      Icons.close_rounded,
                      color: AppTheme.inkSecondary(context),
                    ),
                    tooltip: 'Close',
                  ),
                ],
              ),
              const SizedBox(height: 14),
              Flexible(
                child: SingleChildScrollView(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text(
                        item.title,
                        style: TextStyle(
                          fontSize: 18,
                          fontWeight: FontWeight.w800,
                          color: AppTheme.inkPrimary(context),
                          height: 1.3,
                        ),
                      ),
                      const SizedBox(height: 12),
                      Container(
                        padding: const EdgeInsets.all(14),
                        decoration: BoxDecoration(
                          color: AppTheme.elevatedSurfaceColor(context),
                          borderRadius: BorderRadius.circular(14),
                          border: Border.all(
                            color: AppTheme.hairlineBorder(context),
                          ),
                        ),
                        child: Text(
                          item.message,
                          style: TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.w500,
                            color: AppTheme.inkPrimary(context),
                            height: 1.5,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 20),
              if (action != null && onPrimaryAction != null) ...[
                ElevatedButton(
                  onPressed: onPrimaryAction,
                  style: ElevatedButton.styleFrom(
                    backgroundColor: AppTheme.cobalt(context),
                    foregroundColor: Colors.white,
                    minimumSize: const Size.fromHeight(48),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(14),
                    ),
                  ),
                  child: Text(
                    action!.label,
                    style: const TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
                const SizedBox(height: 10),
                OutlinedButton(
                  onPressed: () => Navigator.of(context).pop(),
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size.fromHeight(48),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(14),
                    ),
                  ),
                  child: const Text(
                    'Close',
                    style: TextStyle(fontWeight: FontWeight.w600),
                  ),
                ),
              ] else
                ElevatedButton(
                  onPressed: () => Navigator.of(context).pop(),
                  style: ElevatedButton.styleFrom(
                    backgroundColor: AppTheme.cobalt(context),
                    foregroundColor: Colors.white,
                    minimumSize: const Size.fromHeight(48),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(14),
                    ),
                  ),
                  child: const Text(
                    'Close',
                    style: TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
            ],
          ),
        ),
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
    final config = _notificationConfigFor(context, item.type);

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
                        const SizedBox(width: 6),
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
              const SizedBox(width: 8),
              Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  if (!item.isRead)
                    Container(
                      width: 8,
                      height: 8,
                      margin: const EdgeInsets.only(top: 4, bottom: 8),
                      decoration: BoxDecoration(
                        color: AppTheme.cobalt(context),
                        shape: BoxShape.circle,
                      ),
                    )
                  else
                    const SizedBox(height: 16),
                  Icon(
                    Icons.chevron_right_rounded,
                    size: 16,
                    color: AppTheme.inkSecondary(context),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  String _timeAgo(DateTime dt) {
    final diff = DateTime.now().difference(dt);
    if (diff.inMinutes < 1) return 'Now';
    if (diff.inMinutes < 60) return '${diff.inMinutes}m';
    if (diff.inHours < 24) return '${diff.inHours}h';
    if (diff.inDays == 1) return 'Yesterday';
    if (diff.inDays < 7) return '${diff.inDays}d';
    return DateFormat('MMM d').format(dt);
  }
}

_NotifConfig _notificationConfigFor(BuildContext context, String rawType) {
  final isDark = AppTheme.isDark(context);
  final type = rawType.trim().toUpperCase();
  switch (type) {
    case 'LEASE_EXPIRED':
      return _NotifConfig(
        bgColor: AppTheme.statusBg(context, AppTheme.dangerColor),
        iconColor: AppTheme.dangerInk(context),
        icon: Icons.event_busy_rounded,
        categoryLabel: 'Lease Expired',
      );
    case 'LEASE_EXPIRING':
    case 'LEASE_EXPIRING_SOON':
    case 'TENANT_LEASE_EXPIRING':
      return _NotifConfig(
        bgColor: AppTheme.statusBg(context, AppTheme.warningColor),
        iconColor: AppTheme.warningInk(context),
        icon: Icons.schedule_rounded,
        categoryLabel: 'Lease Expiring',
      );
    case 'LEASE_RENEWAL_OFFER':
      return _NotifConfig(
        bgColor: AppTheme.statusBg(context, AppTheme.brandCobalt),
        iconColor: AppTheme.cobalt(context),
        icon: Icons.autorenew_rounded,
        categoryLabel: 'Renewal Offer',
      );
    case 'LEASE_RENEWAL_APPROVAL_NEEDED':
      return _NotifConfig(
        bgColor: AppTheme.statusBg(context, AppTheme.warningColor),
        iconColor: AppTheme.warningInk(context),
        icon: Icons.pending_actions_rounded,
        categoryLabel: 'Approval Needed',
      );
    case 'LEASE_RENEWAL_LANDLORD_APPROVED':
      return _NotifConfig(
        bgColor: AppTheme.statusBg(context, AppTheme.successColor),
        iconColor: AppTheme.successInk(context),
        icon: Icons.verified_rounded,
        categoryLabel: 'Renewal Approved',
      );
    case 'LEASE_RENEWED':
      return _NotifConfig(
        bgColor: AppTheme.statusBg(context, AppTheme.successColor),
        iconColor: AppTheme.successInk(context),
        icon: Icons.check_circle_rounded,
        categoryLabel: 'Lease Renewed',
      );
    case 'LEASE_RENEWAL_LANDLORD_REJECTED':
    case 'LEASE_RENEWAL_REJECTED':
      return _NotifConfig(
        bgColor: AppTheme.statusBg(context, AppTheme.dangerColor),
        iconColor: AppTheme.dangerInk(context),
        icon: Icons.cancel_outlined,
        categoryLabel: 'Renewal Declined',
      );
    case 'PAYMENT_RECEIVED':
    case 'PAYMENT_APPROVED':
    case 'UPGRADE_APPROVED':
      return _NotifConfig(
        bgColor: AppTheme.statusBg(context, AppTheme.successColor),
        iconColor: AppTheme.successInk(context),
        icon: type == 'UPGRADE_APPROVED'
            ? Icons.workspace_premium_rounded
            : Icons.payments_rounded,
        categoryLabel: type == 'UPGRADE_APPROVED' ? 'Subscription' : 'Payment',
      );
    case 'RENT_OVERDUE':
    case 'OVERDUE':
    case 'UPGRADE_REJECTED':
    case 'SUBSCRIPTION_EXPIRED':
      return _NotifConfig(
        bgColor: AppTheme.statusBg(context, AppTheme.dangerColor),
        iconColor: AppTheme.dangerInk(context),
        icon: Icons.warning_amber_rounded,
        categoryLabel:
            type.contains('SUBSCRIPTION') || type.contains('UPGRADE')
                ? 'Subscription'
                : 'Overdue Alert',
      );
    case 'SUBSCRIPTION_EXPIRING_7D':
    case 'SUBSCRIPTION_EXPIRING_1D':
      return _NotifConfig(
        bgColor: AppTheme.statusBg(context, AppTheme.warningColor),
        iconColor: AppTheme.warningInk(context),
        icon: Icons.schedule_rounded,
        categoryLabel: 'Subscription',
      );
    case 'MAINTENANCE_LOGGED':
    case 'MAINTENANCE_COMPLETED':
    case 'MAINTENANCE_UPDATED':
    case 'PLUMBING_REQUEST':
      return _NotifConfig(
        bgColor: AppTheme.statusBg(context, AppTheme.brandCobalt),
        iconColor: AppTheme.cobalt(context),
        icon: Icons.home_repair_service_rounded,
        categoryLabel: 'Maintenance',
      );
    case 'TENANT_APPLICATION':
    case 'NEW_TENANT_APPLICATION':
      return _NotifConfig(
        bgColor: AppTheme.statusBg(context, const Color(0xFF0D9488)),
        iconColor: isDark ? const Color(0xFF2DD4BF) : const Color(0xFF0D9488),
        icon: Icons.person_add_rounded,
        categoryLabel: 'Tenant',
      );
    default:
      if (type.contains('MAINTENANCE')) {
        return _NotifConfig(
          bgColor: AppTheme.statusBg(context, AppTheme.brandCobalt),
          iconColor: AppTheme.cobalt(context),
          icon: Icons.home_repair_service_rounded,
          categoryLabel: 'Maintenance',
        );
      }
      return _NotifConfig(
        bgColor: AppTheme.elevatedSurfaceColor(context),
        iconColor: AppTheme.inkSecondary(context),
        icon: Icons.notifications_rounded,
        categoryLabel: 'Notification',
      );
  }
}

class _NotifConfig {
  final Color bgColor;
  final Color iconColor;
  final IconData icon;
  final String categoryLabel;

  const _NotifConfig({
    required this.bgColor,
    required this.iconColor,
    required this.icon,
    required this.categoryLabel,
  });
}
