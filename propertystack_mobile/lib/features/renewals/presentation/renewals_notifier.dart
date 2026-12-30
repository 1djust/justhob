import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../../../core/network/socket_service.dart';
import '../../landlord_home/presentation/landlord_home_notifier.dart';
import '../../tenants/presentation/tenants_notifier.dart';
import '../data/renewals_repository.dart';
import '../domain/expiry_pipeline_model.dart';

final expiryPipelineProvider =
    FutureProvider.autoDispose<ExpiryPipelineResponse>((ref) async {
  final workspaceId = ref.watch(activeWorkspaceIdProvider);
  if (workspaceId == null || workspaceId.isEmpty) {
    return const ExpiryPipelineResponse(
      requireLandlordRenewalApproval: true,
      summary: ExpiryPipelineSummary(
        expiredHoldover: 0,
        urgent30Days: 0,
        upcoming90Days: 0,
        awaitingLandlordApproval: 0,
        awaitingTenantResponse: 0,
        declined: 0,
        totalActionable: 0,
      ),
      items: [],
    );
  }
  SocketService().joinWorkspace(workspaceId);
  final sub = SocketService().eventStream.listen((event) {
    final type = event['type'];
    if (leaseLifecycleSocketEvents.contains(type)) {
      ref.invalidateSelf();
    }
  });
  ref.onDispose(sub.cancel);

  final repository = ref.watch(renewalsRepositoryProvider);
  return repository.getExpiryPipeline(workspaceId);
});

final renewalsActionsProvider = Provider<RenewalsActions>((ref) {
  return RenewalsActions(ref);
});

class RenewalsActions {
  final Ref _ref;

  RenewalsActions(this._ref);

  void _invalidateAll() {
    _ref.invalidate(expiryPipelineProvider);
    _ref.invalidate(landlordStatsProvider);
    _ref.invalidate(tenantsProvider);
  }

  Future<bool> sendRenewalOffer({
    required String leaseId,
    required double newRent,
    required String newStartDate,
    required String newEndDate,
    String? terms,
  }) async {
    final workspaceId = _ref.read(activeWorkspaceIdProvider);
    if (workspaceId == null || workspaceId.isEmpty) {
      throw Exception('No active workspace selected.');
    }
    final awaitingApproval =
        await _ref.read(renewalsRepositoryProvider).sendRenewalOffer(
              workspaceId,
              leaseId,
              newRent: newRent,
              newStartDate: newStartDate,
              newEndDate: newEndDate,
              terms: terms,
            );
    _invalidateAll();
    return awaitingApproval;
  }

  Future<void> landlordReviewOffer({
    required String leaseId,
    required String offerId,
    required bool approve,
    String? reason,
  }) async {
    final workspaceId = _ref.read(activeWorkspaceIdProvider);
    if (workspaceId == null || workspaceId.isEmpty) {
      throw Exception('No active workspace selected.');
    }
    await _ref.read(renewalsRepositoryProvider).landlordReviewOffer(
          workspaceId,
          leaseId,
          offerId,
          approve: approve,
          reason: reason,
        );
    _invalidateAll();
  }

  Future<void> updateRenewalApprovalSetting(
    bool requireLandlordApproval,
  ) async {
    final workspaceId = _ref.read(activeWorkspaceIdProvider);
    if (workspaceId == null || workspaceId.isEmpty) {
      throw Exception('No active workspace selected.');
    }
    await _ref.read(renewalsRepositoryProvider).updateRenewalApprovalSetting(
          workspaceId,
          requireLandlordApproval: requireLandlordApproval,
        );
    _invalidateAll();
  }
}
