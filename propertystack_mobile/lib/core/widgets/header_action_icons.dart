import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../features/home/presentation/notifications_notifier.dart';
import '../theme/app_theme.dart';

class HeaderActionIcons extends ConsumerWidget {
  final bool? hasUnreadNotifications;

  const HeaderActionIcons({
    super.key,
    this.hasUnreadNotifications,
  });

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final unreadCount = ref.watch(unreadNotificationsCountProvider);
    final showFallbackDot =
        unreadCount == 0 && (hasUnreadNotifications ?? false);
    final badgeText = unreadCount > 99 ? '99+' : '$unreadCount';
    final iconColor = AppTheme.inkSecondary(context);

    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        // 1. Help Center Icon
        InkWell(
          onTap: () {
            ScaffoldMessenger.of(context).showSnackBar(
              const SnackBar(content: Text('Opening Help Center...')),
            );
          },
          borderRadius: BorderRadius.circular(20),
          child: Padding(
            padding: const EdgeInsets.all(5.0),
            child: Icon(
              Icons.help_outline_rounded,
              color: iconColor,
              size: 22,
            ),
          ),
        ),
        const SizedBox(width: 2),

        // 2. Notifications Icon with Numeric Unread Badge
        Tooltip(
          message: unreadCount > 0
              ? 'Notifications ($unreadCount unread)'
              : 'Notifications',
          child: InkWell(
            onTap: () => context.push('/notifications'),
            borderRadius: BorderRadius.circular(20),
            child: Padding(
              padding: const EdgeInsets.all(5.0),
              child: Stack(
                clipBehavior: Clip.none,
                children: [
                  Icon(
                    Icons.notifications_none_rounded,
                    color: iconColor,
                    size: 22,
                  ),
                  if (unreadCount > 0)
                    Positioned(
                      top: -4,
                      right: -5,
                      child: Container(
                        constraints: const BoxConstraints(
                          minWidth: 16,
                          minHeight: 16,
                        ),
                        padding: const EdgeInsets.symmetric(
                          horizontal: 4,
                          vertical: 1.5,
                        ),
                        alignment: Alignment.center,
                        decoration: BoxDecoration(
                          color: const Color(0xFFEF4444),
                          borderRadius: BorderRadius.circular(10),
                          border: Border.all(
                            color: AppTheme.scaffoldColor(context),
                            width: 1.5,
                          ),
                        ),
                        child: Text(
                          badgeText,
                          textAlign: TextAlign.center,
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 9.5,
                            fontWeight: FontWeight.w800,
                            height: 1.0,
                            fontFeatures: [FontFeature.tabularFigures()],
                          ),
                        ),
                      ),
                    )
                  else if (showFallbackDot)
                    Positioned(
                      top: 1,
                      right: 2,
                      child: Container(
                        width: 7,
                        height: 7,
                        decoration: BoxDecoration(
                          color: const Color(0xFFEF4444),
                          shape: BoxShape.circle,
                          border: Border.all(
                            color: AppTheme.scaffoldColor(context),
                            width: 1,
                          ),
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ),
        const SizedBox(width: 2),

        // 3. User Profile Icon
        InkWell(
          onTap: () => context.push('/profile'),
          borderRadius: BorderRadius.circular(20),
          child: Padding(
            padding: const EdgeInsets.all(5.0),
            child: Icon(
              Icons.person_outline_rounded,
              color: iconColor,
              size: 22,
            ),
          ),
        ),
      ],
    );
  }
}
