import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';
import '../../auth/presentation/auth_notifier.dart';
import '../../landlord_home/presentation/landlord_home_notifier.dart';
import '../../tenants/data/tenants_repository.dart';
import '../../tenants/presentation/tenants_notifier.dart';
import '../domain/expiry_pipeline_model.dart';
import 'renewals_notifier.dart';
import 'widgets/send_renewal_offer_sheet.dart';

class LeaseRenewalsScreen extends ConsumerStatefulWidget {
  const LeaseRenewalsScreen({super.key});

  @override
  ConsumerState<LeaseRenewalsScreen> createState() =>
      _LeaseRenewalsScreenState();
}

class _LeaseRenewalsScreenState extends ConsumerState<LeaseRenewalsScreen> {
  String _selectedStage = 'ALL';

  @override
  Widget build(BuildContext context) {
    final pipelineAsync = ref.watch(expiryPipelineProvider);
    final user = ref.watch(authStateProvider).valueOrNull;
    final isManager = user?.role == 'PROPERTY_MANAGER' ||
        user?.globalRole == 'PROPERTY_MANAGER' ||
        (user?.workspaces.any((m) => m.role == 'PROPERTY_MANAGER') ?? false);

    final scaffold = AppTheme.scaffoldColor(context);
    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);

    return Scaffold(
      backgroundColor: scaffold,
      appBar: AppBar(
        backgroundColor: scaffold,
        elevation: 0,
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'Lease Expiries & Renewals',
              style: TextStyle(
                fontSize: 18,
                fontWeight: FontWeight.w800,
                color: inkPrimary,
              ),
            ),
            Text(
              isManager
                  ? 'Track holdovers, send offers & manage approvals'
                  : 'Track expiries & approve proposed renewal terms',
              style: TextStyle(fontSize: 11, color: inkSecondary),
            ),
          ],
        ),
      ),
      body: RefreshIndicator(
        onRefresh: () async {
          ref.invalidate(expiryPipelineProvider);
        },
        child: pipelineAsync.when(
          loading: () => const Center(
            child: CircularProgressIndicator(color: AppTheme.brandCobalt),
          ),
          error: (err, _) => ListView(
            padding: const EdgeInsets.all(24),
            children: [
              const SizedBox(height: 60),
              Icon(Icons.error_outline,
                  size: 48, color: AppTheme.dangerInk(context)),
              const SizedBox(height: 12),
              Text(
                'Unable to load lease expiries',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w700,
                  color: inkPrimary,
                ),
              ),
              const SizedBox(height: 6),
              Text(
                err.toString().replaceFirst('Exception: ', ''),
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 13, color: inkSecondary),
              ),
              const SizedBox(height: 16),
              Center(
                child: ElevatedButton(
                  onPressed: () => ref.invalidate(expiryPipelineProvider),
                  child: const Text('Retry'),
                ),
              ),
            ],
          ),
          data: (pipeline) {
            final filtered = _filterItems(pipeline.items);
            return ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
              children: [
                if (isManager) ...[
                  _buildApprovalToggleCard(
                    context,
                    requireApproval: pipeline.requireLandlordRenewalApproval,
                  ),
                  const SizedBox(height: 14),
                ],
                _buildSummaryStrip(context, pipeline.summary),
                const SizedBox(height: 14),
                _buildFilterChips(context, pipeline.summary),
                const SizedBox(height: 16),
                if (filtered.isEmpty)
                  _buildEmptyState(context)
                else
                  ...filtered.map(
                    (item) => Padding(
                      padding: const EdgeInsets.only(bottom: 14),
                      child: _buildLeaseCard(
                        context,
                        item: item,
                        isManager: isManager,
                        requireLandlordApproval:
                            pipeline.requireLandlordRenewalApproval,
                      ),
                    ),
                  ),
              ],
            );
          },
        ),
      ),
    );
  }

  List<ExpiryLeaseItem> _filterItems(List<ExpiryLeaseItem> items) {
    if (_selectedStage == 'ALL') return items;
    if (_selectedStage == 'EXPIRED_HOLDOVER') {
      return items
          .where(
            (item) =>
                item.stage == 'EXPIRED_HOLDOVER' ||
                item.isExpired ||
                item.leaseStatus.toUpperCase() == 'EXPIRED' ||
                item.daysRemaining < 0,
          )
          .toList();
    }
    return items.where((item) => item.stage == _selectedStage).toList();
  }

  Widget _buildApprovalToggleCard(
    BuildContext context, {
    required bool requireApproval,
  }) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      decoration: BoxDecoration(
        color: AppTheme.surfaceColor(context),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: AppTheme.hairlineBorder(context)),
      ),
      child: Row(
        children: [
          Container(
            width: 38,
            height: 38,
            decoration: BoxDecoration(
              color: AppTheme.softTint(context, AppTheme.brandCobalt),
              borderRadius: BorderRadius.circular(10),
            ),
            child: Icon(
              Icons.verified_user_outlined,
              color: AppTheme.cobalt(context),
              size: 20,
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Require Landlord Approval',
                  style: TextStyle(
                    fontSize: 13.5,
                    fontWeight: FontWeight.w800,
                    color: AppTheme.inkPrimary(context),
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  requireApproval
                      ? 'Proposed renewals go to the landlord before the tenant.'
                      : 'Full mandate active: offers go straight to tenants.',
                  style: TextStyle(
                    fontSize: 11.5,
                    color: AppTheme.inkSecondary(context),
                  ),
                ),
              ],
            ),
          ),
          Switch.adaptive(
            value: requireApproval,
            activeThumbColor: AppTheme.cobalt(context),
            onChanged: (val) async {
              final messenger = ScaffoldMessenger.of(context);
              try {
                await ref
                    .read(renewalsActionsProvider)
                    .updateRenewalApprovalSetting(val);
                if (!mounted) return;
                messenger.showSnackBar(
                  SnackBar(
                    content: Text(
                      val
                          ? 'Landlord approval enabled for lease renewals.'
                          : 'Landlord approval bypassed. Offers go directly to tenants.',
                    ),
                    behavior: SnackBarBehavior.floating,
                  ),
                );
              } catch (e) {
                if (!mounted) return;
                messenger.showSnackBar(
                  SnackBar(
                    content:
                        Text(e.toString().replaceFirst('Exception: ', '')),
                    backgroundColor: const Color(0xFFEF4444),
                  ),
                );
              }
            },
          ),
        ],
      ),
    );
  }

  Widget _buildSummaryStrip(
    BuildContext context,
    ExpiryPipelineSummary summary,
  ) {
    void toggleStage(String stage) {
      setState(() {
        _selectedStage = _selectedStage == stage ? 'ALL' : stage;
      });
    }

    return Row(
      children: [
        Expanded(
          child: _SummaryMiniCard(
            label: 'Expired',
            count: summary.expiredHoldover,
            color: AppTheme.dangerColor,
            selected: _selectedStage == 'EXPIRED_HOLDOVER',
            onTap: () => toggleStage('EXPIRED_HOLDOVER'),
          ),
        ),
        const SizedBox(width: 6),
        Expanded(
          child: _SummaryMiniCard(
            label: '≤30d',
            count: summary.urgent30Days,
            color: AppTheme.warningColor,
            selected: _selectedStage == 'URGENT_30D',
            onTap: () => toggleStage('URGENT_30D'),
          ),
        ),
        const SizedBox(width: 6),
        Expanded(
          child: _SummaryMiniCard(
            label: '31–90d',
            count: summary.upcoming90Days,
            color: AppTheme.brandCobalt,
            selected: _selectedStage == 'UPCOMING_90D',
            onTap: () => toggleStage('UPCOMING_90D'),
          ),
        ),
        const SizedBox(width: 6),
        Expanded(
          child: _SummaryMiniCard(
            label: 'Approval',
            count: summary.awaitingLandlordApproval,
            color: AppTheme.brandCobalt,
            selected: _selectedStage == 'AWAITING_LANDLORD_APPROVAL',
            onTap: () => toggleStage('AWAITING_LANDLORD_APPROVAL'),
          ),
        ),
        const SizedBox(width: 6),
        Expanded(
          child: _SummaryMiniCard(
            label: 'Sent',
            count: summary.awaitingTenantResponse,
            color: AppTheme.successColor,
            selected: _selectedStage == 'AWAITING_TENANT_RESPONSE',
            onTap: () => toggleStage('AWAITING_TENANT_RESPONSE'),
          ),
        ),
      ],
    );
  }

  Widget _buildFilterChips(
    BuildContext context,
    ExpiryPipelineSummary summary,
  ) {
    final filters = [
      ('ALL', 'All (${summary.totalActionable})'),
      ('EXPIRED_HOLDOVER', 'Expired (${summary.expiredHoldover})'),
      ('URGENT_30D', '≤30d (${summary.urgent30Days})'),
      ('UPCOMING_90D', '31–90d (${summary.upcoming90Days})'),
      (
        'AWAITING_LANDLORD_APPROVAL',
        'Approval (${summary.awaitingLandlordApproval})'
      ),
      ('AWAITING_TENANT_RESPONSE', 'Sent (${summary.awaitingTenantResponse})'),
      ('DECLINED', 'Declined (${summary.declined})'),
    ];

    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: Row(
        children: filters.map((entry) {
          final isSelected = _selectedStage == entry.$1;
          return Padding(
            padding: const EdgeInsets.only(right: 8),
            child: ChoiceChip(
              label: Text(entry.$2),
              selected: isSelected,
              onSelected: (_) => setState(() => _selectedStage = entry.$1),
              selectedColor: AppTheme.brandCobalt,
              backgroundColor: AppTheme.surfaceColor(context),
              labelStyle: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w700,
                color:
                    isSelected ? Colors.white : AppTheme.inkPrimary(context),
              ),
              side: BorderSide(
                color: isSelected
                    ? AppTheme.brandCobalt
                    : AppTheme.hairlineBorder(context),
              ),
            ),
          );
        }).toList(),
      ),
    );
  }

  Widget _buildEmptyState(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(28),
      decoration: BoxDecoration(
        color: AppTheme.surfaceColor(context),
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: AppTheme.hairlineBorder(context)),
      ),
      child: Column(
        children: [
          Icon(Icons.check_circle_outline_rounded,
              size: 44, color: AppTheme.successInk(context)),
          const SizedBox(height: 12),
          Text(
            'All caught up',
            style: TextStyle(
              fontSize: 16,
              fontWeight: FontWeight.w800,
              color: AppTheme.inkPrimary(context),
            ),
          ),
          const SizedBox(height: 4),
          Text(
            _selectedStage == 'ALL'
                ? 'No leases expiring in the next 90 days or awaiting renewal.'
                : 'No leases in this stage right now.',
            textAlign: TextAlign.center,
            style: TextStyle(fontSize: 13, color: AppTheme.inkSecondary(context)),
          ),
        ],
      ),
    );
  }

  Widget _buildLeaseCard(
    BuildContext context, {
    required ExpiryLeaseItem item,
    required bool isManager,
    required bool requireLandlordApproval,
  }) {
    final currency = NumberFormat.currency(symbol: '₦', decimalDigits: 0);
    final dateFmt = DateFormat('dd MMM yyyy');
    final stageStyle = _stageVisual(context, item.stage);
    final propertyLabel = item.unitNumber != null
        ? '${item.propertyName}, Unit ${item.unitNumber}'
        : item.propertyName;

    final countdown = item.daysRemaining < -1
        ? 'Expired ${item.daysRemaining.abs()} days ago'
        : item.daysRemaining == -1
            ? 'Expired 1 day ago'
            : item.daysRemaining == 0
                ? 'Expires today'
                : item.daysRemaining == 1
                    ? '1 day left'
                    : '${item.daysRemaining} days left';

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppTheme.surfaceColor(context),
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: AppTheme.hairlineBorder(context)),
        boxShadow: AppTheme.cardShadow(context),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: InkWell(
                  onTap: item.tenantId.isNotEmpty
                      ? () => context.push('/landlord/tenants/${item.tenantId}')
                      : null,
                  borderRadius: BorderRadius.circular(8),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Flexible(
                            child: Text(
                              item.tenantName,
                              style: TextStyle(
                                fontSize: 16,
                                fontWeight: FontWeight.w800,
                                color: AppTheme.inkPrimary(context),
                              ),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                          if (item.tenantId.isNotEmpty) ...[
                            const SizedBox(width: 2),
                            Icon(
                              Icons.chevron_right_rounded,
                              size: 18,
                              color: AppTheme.inkSecondary(context),
                            ),
                          ],
                        ],
                      ),
                      const SizedBox(height: 2),
                      Text(
                        propertyLabel,
                        style: TextStyle(
                          fontSize: 12.5,
                          color: AppTheme.inkSecondary(context),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              Container(
                padding:
                    const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                decoration: BoxDecoration(
                  color: stageStyle.bg,
                  borderRadius: BorderRadius.circular(10),
                ),
                child: Text(
                  stageStyle.label,
                  style: TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w800,
                    color: stageStyle.fg,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Wrap(
            spacing: 12,
            runSpacing: 6,
            children: [
              _InfoChip(
                icon: Icons.event_outlined,
                text: '${dateFmt.format(item.endDate)} · $countdown',
              ),
              _InfoChip(
                icon: Icons.payments_outlined,
                text: '${currency.format(item.yearlyRent)}/yr',
              ),
              if (item.unitStatus != null)
                _InfoChip(
                  icon: Icons.meeting_room_outlined,
                  text: item.unitStatus == 'OCCUPIED'
                      ? ((item.stage == 'EXPIRED_HOLDOVER' ||
                              item.leaseStatus == 'EXPIRED')
                          ? 'Unit Occupied (Holdover)'
                          : 'Unit Occupied')
                      : item.unitStatus!,
                ),
            ],
          ),
          if (item.latestOffer != null) ...[
            const SizedBox(height: 12),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: AppTheme.elevatedSurfaceColor(context),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: AppTheme.hairlineBorder(context)),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'PROPOSED RENEWAL OFFER',
                    style: TextStyle(
                      fontSize: 10,
                      fontWeight: FontWeight.w800,
                      letterSpacing: 0.7,
                      color: AppTheme.inkSecondary(context),
                    ),
                  ),
                  const SizedBox(height: 6),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text(
                        '${currency.format(item.latestOffer!.newRent)}/yr',
                        style: TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w800,
                          color: AppTheme.inkPrimary(context),
                        ),
                      ),
                      Text(
                        '${dateFmt.format(item.latestOffer!.newStartDate)} → ${dateFmt.format(item.latestOffer!.newEndDate)}',
                        style: TextStyle(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w600,
                          color: AppTheme.inkSecondary(context),
                        ),
                      ),
                    ],
                  ),
                  if ((item.latestOffer!.terms ?? '').trim().isNotEmpty) ...[
                    const SizedBox(height: 6),
                    Text(
                      item.latestOffer!.terms!,
                      style: TextStyle(
                        fontSize: 12,
                        color: AppTheme.inkSecondary(context),
                      ),
                    ),
                  ],
                  if (item.latestOffer!.status == 'LANDLORD_REJECTED' &&
                      (item.latestOffer!.landlordRejectionReason ?? '')
                          .isNotEmpty) ...[
                    const SizedBox(height: 8),
                    Text(
                      'Landlord declined: ${item.latestOffer!.landlordRejectionReason}',
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w700,
                        color: AppTheme.dangerInk(context),
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ],
          if (item.canLandlordReview && item.latestOffer != null) ...[
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(
                  child: OutlinedButton(
                    onPressed: () =>
                        _promptLandlordDecline(context, item, item.latestOffer!),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: AppTheme.dangerInk(context),
                      side: BorderSide(
                          color: AppTheme.statusBorder(
                              context, AppTheme.dangerColor)),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(12),
                      ),
                    ),
                    child: const Text('Decline',
                        style: TextStyle(fontWeight: FontWeight.w700)),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: ElevatedButton(
                    onPressed: () =>
                        _approveOffer(context, item, item.latestOffer!),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: AppTheme.successColor,
                      foregroundColor: Colors.white,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(12),
                      ),
                    ),
                    child: const Text('Approve & Send',
                        style: TextStyle(fontWeight: FontWeight.w700)),
                  ),
                ),
              ],
            ),
          ] else if (isManager &&
              (item.canRenew ||
                  (item.canEndTenancy &&
                      (item.isExpired ||
                          item.leaseStatus.toUpperCase() == 'EXPIRED' ||
                          item.daysRemaining < 0)))) ...[
            const SizedBox(height: 12),
            Row(
              children: [
                if (item.canRenew)
                  Expanded(
                    child: ElevatedButton.icon(
                      onPressed: () => SendRenewalOfferSheet.show(
                        context,
                        leaseId: item.leaseId,
                        tenantName: item.tenantName,
                        propertyLabel: propertyLabel,
                        currentRent: item.yearlyRent,
                        currentEndDate: item.endDate,
                        requireLandlordApproval: requireLandlordApproval,
                      ),
                      icon: const Icon(Icons.autorenew_rounded, size: 18),
                      label: Text(
                        item.stage == 'DECLINED'
                            ? 'Revise & Resend'
                            : 'Send Renewal',
                        style: const TextStyle(fontWeight: FontWeight.w700),
                      ),
                      style: ElevatedButton.styleFrom(
                        backgroundColor: AppTheme.brandCobalt,
                        foregroundColor: Colors.white,
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(12),
                        ),
                      ),
                    ),
                  ),
                if (item.canRenew &&
                    item.canEndTenancy &&
                    (item.isExpired ||
                        item.leaseStatus.toUpperCase() == 'EXPIRED' ||
                        item.daysRemaining < 0))
                  const SizedBox(width: 10),
                if (item.canEndTenancy &&
                    (item.isExpired ||
                        item.leaseStatus.toUpperCase() == 'EXPIRED' ||
                        item.daysRemaining < 0))
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: () => _confirmEndTenancy(context, item),
                      icon: const Icon(Icons.logout_rounded, size: 17),
                      label: const Text(
                        'End Tenancy',
                        style: TextStyle(fontWeight: FontWeight.w700),
                      ),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: AppTheme.dangerInk(context),
                        side: BorderSide(
                          color: AppTheme.statusBorder(
                              context, AppTheme.dangerColor),
                        ),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(12),
                        ),
                      ),
                    ),
                  ),
              ],
            ),
          ],
        ],
      ),
    );
  }

  Future<void> _approveOffer(
    BuildContext context,
    ExpiryLeaseItem item,
    RenewalOfferItem offer,
  ) async {
    final messenger = ScaffoldMessenger.of(context);
    try {
      await ref.read(renewalsActionsProvider).landlordReviewOffer(
            leaseId: item.leaseId,
            offerId: offer.id,
            approve: true,
          );
      if (!mounted) return;
      messenger.showSnackBar(
        SnackBar(
          content: Text(
            'Renewal approved and sent to ${item.tenantName}.',
          ),
          behavior: SnackBarBehavior.floating,
          backgroundColor: AppTheme.successColor,
        ),
      );
    } catch (e) {
      if (!mounted) return;
      messenger.showSnackBar(
        SnackBar(
          content: Text(e.toString().replaceFirst('Exception: ', '')),
          backgroundColor: const Color(0xFFEF4444),
        ),
      );
    }
  }

  Future<void> _promptLandlordDecline(
    BuildContext context,
    ExpiryLeaseItem item,
    RenewalOfferItem offer,
  ) async {
    final messenger = ScaffoldMessenger.of(context);
    final result = await showDialog<({bool confirmed, String reason})>(
      context: context,
      builder: (_) => _DeclineReasonDialog(tenantName: item.tenantName),
    );
    if (result == null || !result.confirmed) return;

    try {
      await ref.read(renewalsActionsProvider).landlordReviewOffer(
            leaseId: item.leaseId,
            offerId: offer.id,
            approve: false,
            reason: result.reason,
          );
      if (!mounted) return;
      messenger.showSnackBar(
        const SnackBar(
          content: Text('Proposal declined and manager notified.'),
          behavior: SnackBarBehavior.floating,
        ),
      );
    } catch (e) {
      if (!mounted) return;
      messenger.showSnackBar(
        SnackBar(
          content: Text(e.toString().replaceFirst('Exception: ', '')),
          backgroundColor: const Color(0xFFEF4444),
        ),
      );
    }
  }

  Future<void> _confirmEndTenancy(
    BuildContext context,
    ExpiryLeaseItem item,
  ) async {
    final messenger = ScaffoldMessenger.of(context);
    final workspaceId = ref.read(activeWorkspaceIdProvider);
    if (workspaceId == null) return;

    final unitDesc = item.unitNumber != null && item.unitNumber!.isNotEmpty
        ? ' (${item.propertyName}, ${item.unitNumber})'
        : ' (${item.propertyName})';

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('End Expired Holdover Tenancy?',
            style: TextStyle(fontWeight: FontWeight.w800)),
        content: Text(
          '${item.tenantName}\'s expired lease$unitDesc will be closed as non-renewal. This marks the lease as TERMINATED, closes any open renewal offers, and marks the unit as VACANT.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          ElevatedButton(
            onPressed: () => Navigator.pop(ctx, true),
            style: ElevatedButton.styleFrom(
              backgroundColor: AppTheme.dangerColor,
              foregroundColor: Colors.white,
            ),
            child: const Text('End Tenancy'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;

    try {
      await ref.read(tenantsRepositoryProvider).endTenancy(
            workspaceId,
            item.tenantId,
            leaseId: item.leaseId,
            reason: 'NON_RENEWAL',
            note:
                'Expired holdover tenancy ended (non-renewal) from Lease Expiries & Renewals screen',
          );
      ref.invalidate(expiryPipelineProvider);
      ref.invalidate(landlordStatsProvider);
      ref.invalidate(tenantsProvider);
      if (!mounted) return;
      messenger.showSnackBar(
        SnackBar(
          content: Text('Tenancy ended for ${item.tenantName}.'),
          behavior: SnackBarBehavior.floating,
        ),
      );
    } catch (e) {
      if (!mounted) return;
      messenger.showSnackBar(
        SnackBar(
          content: Text(e.toString().replaceFirst('Exception: ', '')),
          backgroundColor: const Color(0xFFEF4444),
        ),
      );
    }
  }

  ({String label, Color bg, Color fg}) _stageVisual(
    BuildContext context,
    String stage,
  ) {
    switch (stage) {
      case 'EXPIRED_HOLDOVER':
        return (
          label: 'Expired',
          bg: AppTheme.statusBg(context, AppTheme.dangerColor),
          fg: AppTheme.dangerInk(context),
        );
      case 'URGENT_30D':
        return (
          label: '≤30 Days',
          bg: AppTheme.statusBg(context, AppTheme.warningColor),
          fg: AppTheme.warningInk(context),
        );
      case 'AWAITING_LANDLORD_APPROVAL':
        return (
          label: 'Needs Approval',
          bg: AppTheme.statusBg(context, AppTheme.brandCobalt),
          fg: AppTheme.cobalt(context),
        );
      case 'AWAITING_TENANT_RESPONSE':
        return (
          label: 'Offer Sent',
          bg: AppTheme.statusBg(context, AppTheme.successColor),
          fg: AppTheme.successInk(context),
        );
      case 'DECLINED':
        return (
          label: 'Declined',
          bg: AppTheme.statusBg(context, AppTheme.dangerColor),
          fg: AppTheme.dangerInk(context),
        );
      case 'UPCOMING_90D':
      default:
        return (
          label: '31–90 Days',
          bg: AppTheme.statusBg(context, AppTheme.brandCobalt),
          fg: AppTheme.cobalt(context),
        );
    }
  }
}

class _SummaryMiniCard extends StatelessWidget {
  final String label;
  final int count;
  final Color color;
  final bool selected;
  final VoidCallback? onTap;

  const _SummaryMiniCard({
    required this.label,
    required this.count,
    required this.color,
    this.selected = false,
    this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(14),
        child: Container(
          padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 4),
          decoration: BoxDecoration(
            color: selected
                ? AppTheme.statusBg(context, color)
                : AppTheme.surfaceColor(context),
            borderRadius: BorderRadius.circular(14),
            border: Border.all(
              color: selected
                  ? AppTheme.statusBorder(context, color)
                  : AppTheme.hairlineBorder(context),
              width: selected ? 1.5 : 1,
            ),
          ),
          child: Column(
            children: [
              Text(
                '$count',
                style: TextStyle(
                  fontSize: 17,
                  fontWeight: FontWeight.w900,
                  color: count > 0 || selected
                      ? color
                      : AppTheme.inkPrimary(context),
                ),
              ),
              const SizedBox(height: 2),
              FittedBox(
                fit: BoxFit.scaleDown,
                child: Text(
                  label,
                  style: TextStyle(
                    fontSize: 10,
                    fontWeight: FontWeight.w700,
                    color: AppTheme.inkSecondary(context),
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

class _InfoChip extends StatelessWidget {
  final IconData icon;
  final String text;

  const _InfoChip({required this.icon, required this.text});

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(icon, size: 14, color: AppTheme.inkSecondary(context)),
        const SizedBox(width: 4),
        Text(
          text,
          style: TextStyle(
            fontSize: 12,
            fontWeight: FontWeight.w600,
            color: AppTheme.inkSecondary(context),
          ),
        ),
      ],
    );
  }
}

class _DeclineReasonDialog extends StatefulWidget {
  final String tenantName;

  const _DeclineReasonDialog({required this.tenantName});

  @override
  State<_DeclineReasonDialog> createState() => _DeclineReasonDialogState();
}

class _DeclineReasonDialogState extends State<_DeclineReasonDialog> {
  final TextEditingController _controller = TextEditingController();

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Decline Renewal Proposal',
          style: TextStyle(fontWeight: FontWeight.w800)),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'Share a brief reason so your manager can revise the offer for ${widget.tenantName}.',
            style: const TextStyle(fontSize: 13),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _controller,
            maxLines: 3,
            decoration: const InputDecoration(
              hintText: 'e.g. Proposed rent should be ₦1,500,000',
              border: OutlineInputBorder(),
            ),
          ),
        ],
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Cancel'),
        ),
        ElevatedButton(
          onPressed: () => Navigator.pop(
            context,
            (confirmed: true, reason: _controller.text),
          ),
          style: ElevatedButton.styleFrom(
            backgroundColor: AppTheme.dangerColor,
            foregroundColor: Colors.white,
          ),
          child: const Text('Decline'),
        ),
      ],
    );
  }
}
