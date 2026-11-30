import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../../../core/network/api_client.dart';
import '../../auth/presentation/auth_notifier.dart';
import '../data/bank_change_requests_repository.dart';

final bankChangeRequestsRepositoryProvider =
    Provider<BankChangeRequestsRepository>((ref) {
  return BankChangeRequestsRepository(ApiClient());
});

class BankChangeRequestsNotifier
    extends StateNotifier<AsyncValue<List<BankChangeRequestModel>>> {
  final BankChangeRequestsRepository _repository;
  final String? workspaceId;

  BankChangeRequestsNotifier(this._repository, this.workspaceId)
      : super(const AsyncValue.data([])) {
    if (workspaceId != null && workspaceId!.isNotEmpty) {
      loadRequests();
    }
  }

  Future<void> loadRequests() async {
    final wsId = workspaceId;
    if (wsId == null || wsId.isEmpty) return;

    state = const AsyncValue.loading();
    try {
      final list = await _repository.fetchRequests(wsId);
      state = AsyncValue.data(list);
    } catch (e, stack) {
      debugPrint('[BankChangeRequestsNotifier] loadRequests error: $e');
      state = AsyncValue.error(e, stack);
    }
  }

  Future<void> approve(String requestId) async {
    final wsId = workspaceId;
    if (wsId == null || wsId.isEmpty) return;
    await _repository.approveRequest(wsId, requestId);
    await loadRequests();
  }

  Future<void> reject(String requestId, {String? reason}) async {
    final wsId = workspaceId;
    if (wsId == null || wsId.isEmpty) return;
    await _repository.rejectRequest(wsId, requestId, reason: reason);
    await loadRequests();
  }

  Future<void> cancel(String requestId) async {
    final wsId = workspaceId;
    if (wsId == null || wsId.isEmpty) return;
    await _repository.cancelRequest(wsId, requestId);
    await loadRequests();
  }
}

final bankChangeRequestsProvider = StateNotifierProvider<
    BankChangeRequestsNotifier,
    AsyncValue<List<BankChangeRequestModel>>>((ref) {
  final authUser = ref.watch(authStateProvider).valueOrNull;
  final role = authUser?.role ?? authUser?.workspaces.firstOrNull?.role;
  final workspaceId = (role == 'LANDLORD' || role == 'PROPERTY_MANAGER')
      ? (authUser?.workspaceId ??
          authUser?.workspaces.firstOrNull?.workspaceId)
      : null;
  return BankChangeRequestsNotifier(
    ref.watch(bankChangeRequestsRepositoryProvider),
    workspaceId,
  );
});
