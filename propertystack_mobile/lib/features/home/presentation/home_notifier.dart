import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../auth/domain/user.dart';
import '../../auth/presentation/auth_notifier.dart';
import '../data/tenant_repository.dart';
import '../../../../shared/domain/tenant.dart';
import '../../../../core/network/api_client.dart';
import '../../../../core/network/socket_service.dart';

final tenantRepositoryProvider = Provider<TenantRepository>((ref) {
  return TenantRepository(ApiClient());
});

final homeStateProvider = StateNotifierProvider<HomeNotifier, AsyncValue<Tenant?>>((ref) {
  return HomeNotifier(
    ref.watch(tenantRepositoryProvider),
    ref,
  );
});

class HomeNotifier extends StateNotifier<AsyncValue<Tenant?>> {
  final TenantRepository _repository;
  final Ref _ref;
  StreamSubscription? _socketSubscription;
  Timer? _pollTimer;
  int _requestVersion = 0;

  HomeNotifier(this._repository, this._ref) : super(const AsyncValue.loading()) {
    // Listen to auth state changes. When a user logs in, trigger _init().
    // Using listen() instead of watch() means this notifier is NOT recreated
    // when authState changes — only _init() is called.
    _ref.listen<AsyncValue<User?>>(authStateProvider, (prev, next) {
      if (next.isLoading) {
        if (state.valueOrNull == null) {
          state = const AsyncValue.loading();
        }
        return;
      }

      final user = next.valueOrNull;
      if (user != null) {
        final isNewSession =
            prev?.valueOrNull?.id != user.id || state.valueOrNull == null;
        if (isNewSession) {
          state = const AsyncValue.loading();
        }
        _init(showLoading: isNewSession);
      } else if (next.hasValue && user == null) {
        // Logged out — invalidate in-flight fetches and reset to loading so
        // the next login never flashes stale AsyncValue.data(null).
        _requestVersion++;
        state = const AsyncValue.loading();
      }
    }, fireImmediately: true);
    _listenToSocket();
    _startPolling();
  }

  /// Periodic polling every 15 seconds as a guaranteed fallback.
  /// This ensures the dashboard updates even if the socket connection
  /// is broken, the token is stale, or events are missed.
  void _startPolling() {
    _pollTimer?.cancel();
    _pollTimer = Timer.periodic(const Duration(seconds: 15), (_) {
      final user = _ref.read(authStateProvider).valueOrNull;
      if (user == null) return;
      debugPrint('[HomeNotifier] Periodic poll: refreshing dashboard...');
      _init();
    });
  }

  void _listenToSocket() {
    _socketSubscription?.cancel();
    _socketSubscription = SocketService().eventStream.listen((event) {
      final type = event['type'];

      if (type == 'socket-connected') {
        debugPrint('[HomeNotifier] Socket re-connected: Syncing data...');
        _init();
        return;
      }

      if (type == 'PAYMENT_UPDATED' ||
          type == 'MAINTENANCE_UPDATED' ||
          type == 'LEASE_UPDATED' ||
          type == 'LEASE_RENEWAL_OFFER' ||
          type == 'LEASE_RENEWED' ||
          type == 'LEASE_RENEWAL_REJECTED' ||
          type == 'NOTIFICATION_CREATED') {
        debugPrint('[HomeNotifier] Socket event ($type): Refreshing dashboard...');
        _init();
      }
    });
  }

  @override
  void dispose() {
    _socketSubscription?.cancel();
    _pollTimer?.cancel();
    super.dispose();
  }

  Future<void> refresh() async {
    await _init();
  }

  Future<void> _init({bool showLoading = false}) async {
    final requestVersion = ++_requestVersion;
    try {
      // Read current auth user without watching (avoids rebuilding the notifier)
      final authState = _ref.read(authStateProvider);
      final user = authState.valueOrNull;

      debugPrint("[HomeNotifier] auth user: ${user?.email}, workspaces: ${user?.workspaces.length}");
      if (user == null) {
        state = const AsyncValue.loading();
        return;
      }

      // Find the first TENANT role in user's workspaces
      final tenantMembers = user.workspaces.where((m) => m.role == 'TENANT');
      debugPrint("[HomeNotifier] tenantMembers count: ${tenantMembers.length}");
      final tenantMember = tenantMembers.isNotEmpty ? tenantMembers.first : null;

      debugPrint("[HomeNotifier] tenantMember found: ${tenantMember != null}");
      if (tenantMember != null) {
        if (showLoading || state.valueOrNull == null) {
          state = const AsyncValue.loading();
        }
        final tenant = await _repository.getTenantProfile();
        if (!mounted || requestVersion != _requestVersion) return;
        SocketService().joinWorkspace(tenant.workspaceId);
        state = AsyncValue.data(tenant);
      } else {
        if (!mounted || requestVersion != _requestVersion) return;
        state = const AsyncValue.data(null);
      }
    } catch (e, stack) {
      debugPrint('Caught error: $stack');
      if (!mounted || requestVersion != _requestVersion) return;
      state = AsyncValue.error(e, stack);
    }
  }

  Future<void> respondToRenewalOffer(String leaseId, String offerId, bool accept) async {
    try {
      await _repository.respondToRenewalOffer(leaseId, offerId, accept);
      await _init(); // Refresh data
    } catch (e) {
      debugPrint('Error responding to renewal: $e');
      rethrow;
    }
  }
}
