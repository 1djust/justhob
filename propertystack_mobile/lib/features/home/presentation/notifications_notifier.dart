import 'dart:async';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter/foundation.dart';
import '../data/notification_repository.dart';
import '../../../../shared/domain/notification.dart';
import '../../../../core/network/api_client.dart';
import '../../../../core/network/socket_service.dart';

final notificationsProvider = StateNotifierProvider<NotificationsNotifier, AsyncValue<List<NotificationItem>>>((ref) {
  return NotificationsNotifier(NotificationRepository(ApiClient()));
});

final unreadNotificationsCountProvider = Provider<int>((ref) {
  final notifications = ref.watch(notificationsProvider).valueOrNull ?? [];
  return notifications.where((n) => !n.isRead).length;
});

class NotificationsNotifier extends StateNotifier<AsyncValue<List<NotificationItem>>> {
  final NotificationRepository _repository;
  StreamSubscription? _socketSubscription;
  Timer? _pollTimer;
  final Set<String> _pendingReadIds = <String>{};
  bool _pendingMarkAllRead = false;

  NotificationsNotifier(this._repository) : super(const AsyncValue.loading()) {
    fetchNotifications();
    _listenToSocket();
    _startPolling();
  }

  void _startPolling() {
    _pollTimer?.cancel();
    _pollTimer = Timer.periodic(const Duration(seconds: 15), (_) {
      fetchNotifications();
    });
  }

  void _listenToSocket() {
    _socketSubscription?.cancel();
    _socketSubscription = SocketService().eventStream.listen((event) {
      final type = event['type'];
      if (type == 'socket-connected' || type == 'NOTIFICATION_CREATED' || type == 'LEASE_RENEWAL_OFFER') {
        debugPrint('[NotificationsNotifier] Socket update ($type): Refreshing notifications...');
        fetchNotifications();
      }
    });
  }

  @override
  void dispose() {
    _socketSubscription?.cancel();
    _pollTimer?.cancel();
    super.dispose();
  }

  Future<void> fetchNotifications() async {
    try {
      final notifications = await _repository.getNotifications();
      // Sort by creation date descending and preserve in-flight optimistic reads
      notifications.sort((a, b) => b.createdAt.compareTo(a.createdAt));
      final merged = notifications
          .map(
            (n) => (_pendingMarkAllRead || _pendingReadIds.contains(n.id))
                ? n.copyWith(isRead: true)
                : n,
          )
          .toList();
      if (mounted) {
        state = AsyncValue.data(merged);
      }
    } catch (e, stack) {
      debugPrint('Caught error: $stack');
      if (mounted) {
        state = AsyncValue.error(e, stack);
      }
    }
  }

  Future<void> markAllAsRead() async {
    final previousData = state.value;
    _pendingMarkAllRead = true;
    if (previousData != null && mounted) {
      state = AsyncValue.data(
        previousData.map((n) => n.copyWith(isRead: true)).toList(),
      );
    }
    try {
      await _repository.markAllAsRead();
      _pendingMarkAllRead = false;
    } catch (e, stack) {
      _pendingMarkAllRead = false;
      if (previousData != null && mounted) {
        state = AsyncValue.data(previousData);
      }
      debugPrint('Error marking all as read: $e\n$stack');
      rethrow;
    }
  }

  Future<void> markAsRead(String id) async {
    final currentData = state.value;
    NotificationItem? target;
    if (currentData != null) {
      for (final n in currentData) {
        if (n.id == id) {
          target = n;
          break;
        }
      }
    }
    if (target != null && target.isRead) {
      return;
    }
    final previousIsRead = target?.isRead ?? false;

    _pendingReadIds.add(id);
    if (currentData != null && mounted) {
      state = AsyncValue.data(
        currentData
            .map((n) => n.id == id ? n.copyWith(isRead: true) : n)
            .toList(),
      );
    }

    try {
      await _repository.markAsRead(id);
      _pendingReadIds.remove(id);
    } catch (e, stack) {
      _pendingReadIds.remove(id);
      final latestData = state.value;
      if (latestData != null && mounted) {
        state = AsyncValue.data(
          latestData
              .map((n) => n.id == id ? n.copyWith(isRead: previousIsRead) : n)
              .toList(),
        );
      }
      debugPrint('Error marking as read: $e\n$stack');
      rethrow;
    }
  }

  int get unreadCount {
    return state.value?.where((n) => !n.isRead).length ?? 0;
  }
}
