import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../../../core/network/socket_service.dart';
import '../../auth/presentation/auth_notifier.dart';
import '../data/tenants_repository.dart';
import '../domain/tenant_model.dart';
import '../domain/tenant_profile_model.dart';

/// Active workspace ID provider for landlord/manager users
final activeWorkspaceIdProvider = Provider<String?>((ref) {
  final authState = ref.watch(authStateProvider);
  final user = authState.valueOrNull;
  if (user == null) return null;

  final landlordWorkspaces = user.workspaces
      .where((m) => m.role == 'LANDLORD' || m.role == 'PROPERTY_MANAGER')
      .toList();

  if (landlordWorkspaces.isEmpty) return null;
  return landlordWorkspaces.first.workspaceId;
});

/// Tenants list provider
final tenantsProvider = FutureProvider<List<TenantModel>>((ref) async {
  final workspaceId = ref.watch(activeWorkspaceIdProvider);
  if (workspaceId == null) return [];

  SocketService().joinWorkspace(workspaceId);
  final sub = SocketService().eventStream.listen((event) {
    final type = event['type'];
    if (leaseLifecycleSocketEvents.contains(type)) {
      ref.invalidateSelf();
    }
  });
  ref.onDispose(sub.cancel);

  final repository = ref.watch(tenantsRepositoryProvider);
  return repository.getTenants(workspaceId);
});

/// Single tenant profile provider (Manager & assigned Landlord)
final tenantProfileProvider = FutureProvider.autoDispose
    .family<TenantProfileModel, String>((ref, tenantId) async {
  final workspaceId = ref.watch(activeWorkspaceIdProvider);
  if (workspaceId == null || workspaceId.isEmpty) {
    throw Exception('No active workspace selected.');
  }

  SocketService().joinWorkspace(workspaceId);
  final sub = SocketService().eventStream.listen((event) {
    final type = event['type'];
    if (leaseLifecycleSocketEvents.contains(type) ||
        type == 'PAYMENT_UPDATED' ||
        type == 'MAINTENANCE_UPDATED') {
      ref.invalidateSelf();
    }
  });
  ref.onDispose(sub.cancel);

  final repository = ref.watch(tenantsRepositoryProvider);
  return repository.getTenantProfile(workspaceId, tenantId);
});

/// Workspace-level global partial payments setting
final workspacePartialPaymentsProvider = FutureProvider<bool>((ref) async {
  final workspaceId = ref.watch(activeWorkspaceIdProvider);
  if (workspaceId == null) return true;

  final repository = ref.watch(tenantsRepositoryProvider);
  return repository.getWorkspacePartialPayments(workspaceId);
});
