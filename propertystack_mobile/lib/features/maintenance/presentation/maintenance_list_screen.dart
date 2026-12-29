import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';
import 'maintenance_notifier.dart';
import 'package:intl/intl.dart';
import 'create_maintenance_screen.dart';
import 'maintenance_chat_screen.dart';
import '../../../core/utils/error_message.dart';
import '../../../core/widgets/app_loading_indicator.dart';

import '../../auth/presentation/auth_notifier.dart';

class MaintenanceListScreen extends ConsumerWidget {
  const MaintenanceListScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final requestsState = ref.watch(maintenanceProvider);
    final authState = ref.watch(authStateProvider);
    final user = authState.valueOrNull;
    final isManagerOrLandlord = user?.role == 'LANDLORD' ||
        user?.role == 'PROPERTY_MANAGER' ||
        (user?.workspaces.any(
              (m) => m.role == 'LANDLORD' || m.role == 'PROPERTY_MANAGER',
            ) ??
            false);
    final isTenant = user != null && !isManagerOrLandlord;

    return Scaffold(
      appBar: AppBar(
        title: const Text('Maintenance Requests'),
      ),
      body: requestsState.when(
        data: (requests) {
          if (requests.isEmpty) {
            return const Center(child: Text('No maintenance requests found.'));
          }

          return ListView.separated(
            padding: const EdgeInsets.all(24),
            itemCount: requests.length,
            separatorBuilder: (context, index) => const SizedBox(height: 16),
            itemBuilder: (context, index) {
              final request = requests[index];
              return _MaintenanceCard(request: request);
            },
          );
        },
        loading: () => const AppLoadingIndicator(),
        error: (err, stack) => Center(
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(Icons.error_outline, size: 48, color: AppTheme.dangerInk(context)),
              const SizedBox(height: 16),
              const Text('Failed to load maintenance requests', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 24.0, vertical: 8.0),
                child: Text(
                  getFriendlyErrorMessage(err),
                  style: TextStyle(color: AppTheme.inkSecondary(context)),
                  textAlign: TextAlign.center,
                ),
              ),
              const SizedBox(height: 16),
              ElevatedButton.icon(
                onPressed: () => ref.read(maintenanceProvider.notifier).fetchRequests(),
                icon: const Icon(Icons.refresh),
                label: const Text('Retry'),
              ),
            ],
          ),
        ),
      ),
      floatingActionButton: isTenant
          ? FloatingActionButton.extended(
              onPressed: () => Navigator.push(
                context,
                MaterialPageRoute(builder: (context) => const CreateMaintenanceScreen()),
              ),
              label: const Text('New Request'),
              icon: const Icon(Icons.add),
            )
          : null,
    );
  }
}

class _MaintenanceCard extends StatelessWidget {
  final dynamic request;

  const _MaintenanceCard({required this.request});

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: () => Navigator.push(
        context,
        MaterialPageRoute(
          builder: (context) => MaintenanceChatScreen(
            requestId: request.id,
            description: request.description,
          ),
        ),
      ),
      child: Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: AppTheme.surfaceColor(context),
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: AppTheme.hairlineBorder(context)),
          boxShadow: AppTheme.cardShadow(context),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Expanded(
                  child: Text(
                    'Request #${request.id.toString().length > 8 ? request.id.toString().substring(0, 8) : request.id.toString()}',
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontWeight: FontWeight.bold,
                      color: AppTheme.inkSecondary(context),
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                _StatusChip(status: request.status),
              ],
            ),
            const SizedBox(height: 12),
            Text(
              request.description,
              style: TextStyle(
                fontSize: 16,
                color: AppTheme.inkPrimary(context),
              ),
            ),
            const SizedBox(height: 12),
            Row(
              children: [
                Icon(Icons.calendar_today, size: 14, color: AppTheme.inkSecondary(context)),
                const SizedBox(width: 4),
                Text(
                  DateFormat.yMMMd().format(request.createdAt),
                  style: TextStyle(
                    color: AppTheme.inkSecondary(context),
                    fontSize: 13,
                  ),
                ),
                const Spacer(),
                Icon(Icons.chevron_right, size: 20, color: AppTheme.inkSecondary(context)),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _StatusChip extends StatelessWidget {
  final String status;

  const _StatusChip({required this.status});

  @override
  Widget build(BuildContext context) {
    final Color inkColor;
    final Color bgColor;
    switch (status) {
      case 'PENDING':
        inkColor = AppTheme.warningInk(context);
        bgColor = AppTheme.statusBg(context, AppTheme.warningColor);
        break;
      case 'IN_PROGRESS':
        inkColor = AppTheme.cobalt(context);
        bgColor = AppTheme.statusBg(context, AppTheme.brandCobalt);
        break;
      case 'COMPLETED':
        inkColor = AppTheme.successInk(context);
        bgColor = AppTheme.statusBg(context, AppTheme.successColor);
        break;
      default:
        inkColor = AppTheme.inkSecondary(context);
        bgColor = AppTheme.elevatedSurfaceColor(context);
    }

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(
        color: bgColor,
        borderRadius: BorderRadius.circular(8),
      ),
      child: Text(
        status,
        style: TextStyle(color: inkColor, fontSize: 11, fontWeight: FontWeight.bold),
      ),
    );
  }
}
