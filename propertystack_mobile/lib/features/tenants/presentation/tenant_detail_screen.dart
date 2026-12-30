import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../../../core/theme/app_theme.dart';
import '../../../../core/utils/lease_date_utils.dart';
import '../../../../core/utils/signed_asset_url.dart';
import '../../auth/presentation/auth_notifier.dart';
import '../../landlord_home/presentation/landlord_home_notifier.dart';
import '../../renewals/domain/expiry_pipeline_model.dart';
import '../../renewals/presentation/renewals_notifier.dart';
import '../../renewals/presentation/widgets/send_renewal_offer_sheet.dart';
import '../data/tenants_repository.dart';
import '../domain/tenant_profile_model.dart';
import 'tenants_notifier.dart';

class TenantDetailScreen extends ConsumerWidget {
  final String tenantId;

  const TenantDetailScreen({super.key, required this.tenantId});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final profileAsync = ref.watch(tenantProfileProvider(tenantId));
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
        title: Text(
          'Tenant Profile',
          style: TextStyle(
            fontSize: 18,
            fontWeight: FontWeight.w800,
            color: inkPrimary,
          ),
        ),
      ),
      body: RefreshIndicator(
        onRefresh: () async {
          ref.invalidate(tenantProfileProvider(tenantId));
        },
        child: profileAsync.when(
          loading: () => const Center(
            child: CircularProgressIndicator(color: AppTheme.brandCobalt),
          ),
          error: (err, _) => ListView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.all(24),
            children: [
              const SizedBox(height: 64),
              Icon(
                Icons.error_outline_rounded,
                size: 48,
                color: AppTheme.dangerInk(context),
              ),
              const SizedBox(height: 12),
              Text(
                'Unable to load tenant profile',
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
                  onPressed: () =>
                      ref.invalidate(tenantProfileProvider(tenantId)),
                  style: ElevatedButton.styleFrom(
                    backgroundColor: AppTheme.brandCobalt,
                    foregroundColor: Colors.white,
                  ),
                  child: const Text('Retry'),
                ),
              ),
            ],
          ),
          data: (profile) {
            final primaryLease = profile.primaryLease;
            final otherLeases = primaryLease == null
                ? profile.leases
                : profile.leases
                    .where((l) => l.id != primaryLease.id)
                    .toList();

            return ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 36),
              children: [
                _HeaderCard(profile: profile),
                const SizedBox(height: 16),
                if (primaryLease != null) ...[
                  _CurrentLeaseCard(
                    profile: profile,
                    lease: primaryLease,
                    isManager: isManager,
                    currentUserId: user?.id,
                  ),
                  const SizedBox(height: 16),
                ] else ...[
                  _EmptySectionCard(
                    icon: Icons.home_work_outlined,
                    title: 'No Lease Assigned',
                    subtitle: isManager
                        ? 'Assign a property unit and lease agreement from the Tenants list.'
                        : 'This tenant does not currently have an active lease in your portfolio.',
                  ),
                  const SizedBox(height: 16),
                ],
                _PaymentHistoryCard(profile: profile),
                const SizedBox(height: 16),
                if (otherLeases.isNotEmpty) ...[
                  _LeaseHistoryCard(leases: otherLeases),
                  const SizedBox(height: 16),
                ],
                _MaintenanceRequestsCard(requests: profile.maintenanceRequests),
              ],
            );
          },
        ),
      ),
    );
  }
}

class _HeaderCard extends StatelessWidget {
  final TenantProfileModel profile;

  const _HeaderCard({required this.profile});

  @override
  Widget build(BuildContext context) {
    final surface = AppTheme.surfaceColor(context);
    final hairline = AppTheme.hairlineBorder(context);
    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);

    return Container(
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        color: surface,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: hairline),
        boxShadow: AppTheme.cardShadow(context),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              _ProfileAvatar(
                url: profile.passportPhotoUrl,
                name: profile.name,
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            profile.name,
                            style: TextStyle(
                              fontSize: 19,
                              fontWeight: FontWeight.w800,
                              color: inkPrimary,
                              letterSpacing: -0.4,
                            ),
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                        const SizedBox(width: 8),
                        Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 10,
                            vertical: 4,
                          ),
                          decoration: BoxDecoration(
                            color: profile.statusBgColor(context),
                            borderRadius: BorderRadius.circular(10),
                          ),
                          child: Text(
                            profile.displayStatus,
                            style: TextStyle(
                              fontSize: 11,
                              fontWeight: FontWeight.w800,
                              color: profile.statusInkColor(context),
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    Text(
                      'ID: ${profile.shortId}',
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: inkSecondary,
                      ),
                    ),
                    if (profile.primaryLease != null) ...[
                      const SizedBox(height: 2),
                      Text(
                        profile.primaryLease!.propertyLabel,
                        style: TextStyle(
                          fontSize: 13,
                          color: inkSecondary,
                        ),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ],
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 14),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              if (profile.phone.trim().isNotEmpty) ...[
                _ContactChip(
                  icon: Icons.call_rounded,
                  label: 'Call',
                  onTap: () => _launchExternal('tel:${profile.phone.trim()}'),
                ),
                _ContactChip(
                  icon: Icons.chat_bubble_outline_rounded,
                  label: 'SMS',
                  onTap: () => _launchExternal('sms:${profile.phone.trim()}'),
                ),
              ],
              if (profile.email.trim().isNotEmpty)
                _ContactChip(
                  icon: Icons.mail_outline_rounded,
                  label: 'Email',
                  onTap: () => _launchExternal('mailto:${profile.email.trim()}'),
                ),
            ],
          ),
          if (profile.email.trim().isNotEmpty ||
              profile.phone.trim().isNotEmpty) ...[
            const SizedBox(height: 12),
            Divider(height: 1, color: hairline),
            const SizedBox(height: 10),
            if (profile.email.trim().isNotEmpty)
              _KeyValueLine(label: 'Email', value: profile.email.trim()),
            if (profile.phone.trim().isNotEmpty) ...[
              const SizedBox(height: 4),
              _KeyValueLine(label: 'Phone', value: profile.phone.trim()),
            ],
          ],
        ],
      ),
    );
  }

  Future<void> _launchExternal(String uriString) async {
    final uri = Uri.tryParse(uriString);
    if (uri != null && await canLaunchUrl(uri)) {
      await launchUrl(uri);
    }
  }
}

class _ProfileAvatar extends StatelessWidget {
  final String? url;
  final String name;

  const _ProfileAvatar({required this.url, required this.name});

  @override
  Widget build(BuildContext context) {
    final fallback = Container(
      width: 60,
      height: 60,
      decoration: BoxDecoration(
        color: AppTheme.softTint(context, AppTheme.brandCobalt),
        borderRadius: BorderRadius.circular(18),
      ),
      alignment: Alignment.center,
      child: Text(
        name.trim().isNotEmpty ? name.trim()[0].toUpperCase() : 'T',
        style: TextStyle(
          fontSize: 22,
          fontWeight: FontWeight.w800,
          color: AppTheme.cobalt(context),
        ),
      ),
    );

    final raw = url?.trim() ?? '';
    if (raw.isEmpty) return fallback;

    if (raw.startsWith('data:image/')) {
      try {
        final commaIdx = raw.indexOf(',');
        final bytes = base64Decode(
          commaIdx >= 0 ? raw.substring(commaIdx + 1) : raw,
        );
        return ClipRRect(
          borderRadius: BorderRadius.circular(18),
          child: Image.memory(
            bytes,
            width: 60,
            height: 60,
            fit: BoxFit.cover,
            errorBuilder: (_, __, ___) => fallback,
          ),
        );
      } catch (_) {
        return fallback;
      }
    }

    if (!raw.startsWith('http://') && !raw.startsWith('https://')) {
      return fallback;
    }

    if (!isSupabaseUploadsUrl(raw)) {
      return ClipRRect(
        borderRadius: BorderRadius.circular(18),
        child: Image.network(
          raw,
          width: 60,
          height: 60,
          fit: BoxFit.cover,
          errorBuilder: (_, __, ___) => fallback,
        ),
      );
    }

    return FutureBuilder<String>(
      future: resolveSignedAssetUrl(raw),
      builder: (context, snapshot) {
        final resolved = snapshot.data;
        if (resolved == null || resolved.isEmpty) return fallback;
        return ClipRRect(
          borderRadius: BorderRadius.circular(18),
          child: Image.network(
            resolved,
            width: 60,
            height: 60,
            fit: BoxFit.cover,
            errorBuilder: (_, __, ___) => fallback,
          ),
        );
      },
    );
  }
}

class _CurrentLeaseCard extends ConsumerWidget {
  final TenantProfileModel profile;
  final TenantProfileLease lease;
  final bool isManager;
  final String? currentUserId;

  const _CurrentLeaseCard({
    required this.profile,
    required this.lease,
    required this.isManager,
    required this.currentUserId,
  });

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final currency = NumberFormat.currency(symbol: '₦', decimalDigits: 0);
    final dateFmt = DateFormat('dd MMM yyyy');
    final surface = AppTheme.surfaceColor(context);
    final hairline = AppTheme.hairlineBorder(context);
    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);
    final offer = lease.latestOffer;
    final daysLeft = lease.daysRemaining;
    final canLandlordReview = offer != null &&
        offer.status == 'PENDING_LANDLORD_APPROVAL' &&
        lease.property.ownerId != null &&
        lease.property.ownerId == currentUserId;

    return Container(
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        color: surface,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: hairline),
        boxShadow: AppTheme.cardShadow(context),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(
                Icons.description_outlined,
                size: 18,
                color: AppTheme.cobalt(context),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  'Current Lease & Expiry',
                  style: TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w800,
                    color: inkPrimary,
                  ),
                ),
              ),
              if (lease.isHoldoverExpired)
                _StatusBadge(
                  label: 'Holdover',
                  bg: AppTheme.statusBg(context, AppTheme.dangerColor),
                  fg: AppTheme.dangerInk(context),
                )
              else if (lease.unit?.status == 'OCCUPIED')
                _StatusBadge(
                  label: 'Unit Occupied',
                  bg: AppTheme.statusBg(context, AppTheme.successColor),
                  fg: AppTheme.successInk(context),
                ),
            ],
          ),
          const SizedBox(height: 12),
          Text(
            lease.propertyLabel,
            style: TextStyle(
              fontSize: 16,
              fontWeight: FontWeight.w800,
              color: inkPrimary,
            ),
          ),
          if (lease.property.address.trim().isNotEmpty) ...[
            const SizedBox(height: 2),
            Text(
              lease.property.address,
              style: TextStyle(fontSize: 12.5, color: inkSecondary),
            ),
          ],
          const SizedBox(height: 14),
          Wrap(
            spacing: 16,
            runSpacing: 10,
            children: [
              _MiniMetric(
                label: 'Yearly Rent',
                value: currency.format(lease.yearlyRent),
              ),
              _MiniMetric(
                label: 'Start Date',
                value: lease.startDate != null
                    ? dateFmt.format(lease.startDate!)
                    : '—',
              ),
              _MiniMetric(
                label: 'End Date',
                value: lease.endDate != null
                    ? dateFmt.format(lease.endDate!)
                    : '—',
              ),
            ],
          ),
          if (lease.endDate != null) ...[
            const SizedBox(height: 12),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              decoration: BoxDecoration(
                color: AppTheme.statusBg(
                  context,
                  (daysLeft ?? 0) < 0 || lease.isHoldoverExpired
                      ? AppTheme.dangerColor
                      : (daysLeft ?? 999) <= 30
                          ? AppTheme.warningColor
                          : AppTheme.successColor,
                ),
                borderRadius: BorderRadius.circular(12),
              ),
              child: Row(
                children: [
                  Icon(
                    (daysLeft ?? 0) < 0 || lease.isHoldoverExpired
                        ? Icons.error_outline_rounded
                        : Icons.schedule_rounded,
                    size: 16,
                    color: (daysLeft ?? 0) < 0 || lease.isHoldoverExpired
                        ? AppTheme.dangerInk(context)
                        : (daysLeft ?? 999) <= 30
                            ? AppTheme.warningInk(context)
                            : AppTheme.successInk(context),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      lease.isHoldoverExpired
                          ? '${formatLeaseCountdown(lease.endDate!)} · Holdover — Unit Occupied'
                          : formatLeaseCountdown(lease.endDate!),
                      style: TextStyle(
                        fontSize: 12.5,
                        fontWeight: FontWeight.w700,
                        color: (daysLeft ?? 0) < 0 || lease.isHoldoverExpired
                            ? AppTheme.dangerInk(context)
                            : (daysLeft ?? 999) <= 30
                                ? AppTheme.warningInk(context)
                                : AppTheme.successInk(context),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
          if (offer != null) ...[
            const SizedBox(height: 14),
            _RenewalOfferBox(offer: offer),
          ],
          if (canLandlordReview) ...[
            const SizedBox(height: 14),
            Row(
              children: [
                Expanded(
                  child: OutlinedButton(
                    onPressed: () =>
                        _promptDecline(context, ref, lease, offer),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: AppTheme.dangerInk(context),
                      side: BorderSide(
                        color: AppTheme.statusBorder(
                          context,
                          AppTheme.dangerColor,
                        ),
                      ),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(12),
                      ),
                    ),
                    child: const Text(
                      'Decline',
                      style: TextStyle(fontWeight: FontWeight.w700),
                    ),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: ElevatedButton(
                    onPressed: () =>
                        _approveOffer(context, ref, lease, offer),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: AppTheme.successColor,
                      foregroundColor: Colors.white,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(12),
                      ),
                    ),
                    child: const Text(
                      'Approve & Send',
                      style: TextStyle(fontWeight: FontWeight.w700),
                    ),
                  ),
                ),
              ],
            ),
          ] else if (isManager &&
              (lease.canRenewLease || lease.canEndTenancy)) ...[
            const SizedBox(height: 14),
            Row(
              children: [
                if (lease.canRenewLease)
                  Expanded(
                    child: ElevatedButton.icon(
                      onPressed: () async {
                        final submitted = await SendRenewalOfferSheet.show(
                          context,
                          leaseId: lease.id,
                          tenantName: profile.name,
                          propertyLabel: lease.propertyLabel,
                          currentRent: lease.yearlyRent,
                          currentEndDate: lease.endDate,
                          requireLandlordApproval: profile
                              .workspaceSettings.requireLandlordRenewalApproval,
                        );
                        if (submitted == true) {
                          ref.invalidate(tenantProfileProvider(profile.id));
                        }
                      },
                      icon: const Icon(Icons.autorenew_rounded, size: 17),
                      label: const Text(
                        'Renew Lease',
                        style: TextStyle(fontWeight: FontWeight.w700),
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
                if (lease.canRenewLease && lease.canEndTenancy)
                  const SizedBox(width: 10),
                if (lease.canEndTenancy)
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: () => _confirmEndTenancy(context, ref, lease),
                      icon: const Icon(Icons.logout_rounded, size: 17),
                      label: const Text(
                        'End Tenancy',
                        style: TextStyle(fontWeight: FontWeight.w700),
                      ),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: AppTheme.dangerInk(context),
                        side: BorderSide(
                          color: AppTheme.statusBorder(
                            context,
                            AppTheme.dangerColor,
                          ),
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

  void _invalidateAll(WidgetRef ref) {
    ref.invalidate(tenantProfileProvider(profile.id));
    ref.invalidate(tenantsProvider);
    ref.invalidate(expiryPipelineProvider);
    ref.invalidate(landlordStatsProvider);
  }

  Future<void> _approveOffer(
    BuildContext context,
    WidgetRef ref,
    TenantProfileLease lease,
    RenewalOfferItem offer,
  ) async {
    final messenger = ScaffoldMessenger.of(context);
    try {
      await ref.read(renewalsActionsProvider).landlordReviewOffer(
            leaseId: lease.id,
            offerId: offer.id,
            approve: true,
          );
      _invalidateAll(ref);
      messenger.showSnackBar(
        SnackBar(
          content: Text('Renewal approved and sent to ${profile.name}.'),
          behavior: SnackBarBehavior.floating,
          backgroundColor: AppTheme.successColor,
        ),
      );
    } catch (e) {
      messenger.showSnackBar(
        SnackBar(
          content: Text(e.toString().replaceFirst('Exception: ', '')),
          backgroundColor: const Color(0xFFEF4444),
        ),
      );
    }
  }

  Future<void> _promptDecline(
    BuildContext context,
    WidgetRef ref,
    TenantProfileLease lease,
    RenewalOfferItem offer,
  ) async {
    final messenger = ScaffoldMessenger.of(context);
    final result = await showDialog<({bool confirmed, String reason})>(
      context: context,
      builder: (_) => _DeclineReasonDialog(tenantName: profile.name),
    );
    if (result == null || !result.confirmed) return;

    try {
      await ref.read(renewalsActionsProvider).landlordReviewOffer(
            leaseId: lease.id,
            offerId: offer.id,
            approve: false,
            reason: result.reason,
          );
      _invalidateAll(ref);
      messenger.showSnackBar(
        const SnackBar(
          content: Text('Proposal declined and manager notified.'),
          behavior: SnackBarBehavior.floating,
        ),
      );
    } catch (e) {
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
    WidgetRef ref,
    TenantProfileLease lease,
  ) async {
    final messenger = ScaffoldMessenger.of(context);
    final workspaceId = ref.read(activeWorkspaceIdProvider);
    if (workspaceId == null || workspaceId.isEmpty) return;

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text(
          'End Tenancy & Vacate Unit?',
          style: TextStyle(fontWeight: FontWeight.w800),
        ),
        content: Text(
          'This will mark ${profile.name}\'s lease as TERMINATED and mark the unit as VACANT.',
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
            profile.id,
            leaseId: lease.id,
            reason: lease.status == 'EXPIRED' ? 'LEASE_EXPIRED' : 'VOLUNTARY',
            note: 'Ended from Tenant Profile screen',
          );
      _invalidateAll(ref);
      messenger.showSnackBar(
        SnackBar(
          content: Text('Tenancy ended for ${profile.name}.'),
          behavior: SnackBarBehavior.floating,
        ),
      );
    } catch (e) {
      messenger.showSnackBar(
        SnackBar(
          content: Text(e.toString().replaceFirst('Exception: ', '')),
          backgroundColor: const Color(0xFFEF4444),
        ),
      );
    }
  }
}

class _RenewalOfferBox extends StatelessWidget {
  final RenewalOfferItem offer;

  const _RenewalOfferBox({required this.offer});

  @override
  Widget build(BuildContext context) {
    final currency = NumberFormat.currency(symbol: '₦', decimalDigits: 0);
    final dateFmt = DateFormat('dd MMM yyyy');
    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);

    final statusVisual = switch (offer.status) {
      'PENDING_LANDLORD_APPROVAL' => (
          label: 'Awaiting Landlord Approval',
          bg: AppTheme.statusBg(context, AppTheme.warningColor),
          fg: AppTheme.warningInk(context),
        ),
      'LANDLORD_REJECTED' => (
          label: 'Declined by Landlord',
          bg: AppTheme.statusBg(context, AppTheme.dangerColor),
          fg: AppTheme.dangerInk(context),
        ),
      'PENDING' => (
          label: 'Sent to Tenant',
          bg: AppTheme.statusBg(context, AppTheme.brandCobalt),
          fg: AppTheme.cobalt(context),
        ),
      'ACCEPTED' => (
          label: 'Accepted',
          bg: AppTheme.statusBg(context, AppTheme.successColor),
          fg: AppTheme.successInk(context),
        ),
      _ => (
          label: offer.status.replaceAll('_', ' '),
          bg: AppTheme.elevatedSurfaceColor(context),
          fg: inkSecondary,
        ),
    };

    return Container(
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
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text(
                'LATEST RENEWAL OFFER',
                style: TextStyle(
                  fontSize: 10,
                  fontWeight: FontWeight.w800,
                  letterSpacing: 0.7,
                  color: inkSecondary,
                ),
              ),
              _StatusBadge(
                label: statusVisual.label,
                bg: statusVisual.bg,
                fg: statusVisual.fg,
              ),
            ],
          ),
          const SizedBox(height: 8),
          Text(
            '${currency.format(offer.newRent)}/yr',
            style: TextStyle(
              fontSize: 16,
              fontWeight: FontWeight.w800,
              color: inkPrimary,
            ),
          ),
          const SizedBox(height: 2),
          Text(
            '${dateFmt.format(offer.newStartDate)} → ${dateFmt.format(offer.newEndDate)}',
            style: TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w600,
              color: inkSecondary,
            ),
          ),
          if ((offer.terms ?? '').trim().isNotEmpty) ...[
            const SizedBox(height: 6),
            Text(
              offer.terms!,
              style: TextStyle(fontSize: 12, color: inkSecondary),
            ),
          ],
          if (offer.status == 'LANDLORD_REJECTED' &&
              (offer.landlordRejectionReason ?? '').trim().isNotEmpty) ...[
            const SizedBox(height: 6),
            Text(
              'Reason: ${offer.landlordRejectionReason!}',
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w700,
                color: AppTheme.dangerInk(context),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class _PaymentHistoryCard extends StatelessWidget {
  final TenantProfileModel profile;

  const _PaymentHistoryCard({required this.profile});

  @override
  Widget build(BuildContext context) {
    final currency = NumberFormat.currency(symbol: '₦', decimalDigits: 0);
    final dateFmt = DateFormat('dd MMM yyyy');
    final payments = profile.allPayments;
    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);

    return Container(
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        color: AppTheme.surfaceColor(context),
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: AppTheme.hairlineBorder(context)),
        boxShadow: AppTheme.cardShadow(context),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(
                Icons.payments_outlined,
                size: 18,
                color: AppTheme.cobalt(context),
              ),
              const SizedBox(width: 8),
              Text(
                'Payment History',
                style: TextStyle(
                  fontSize: 15,
                  fontWeight: FontWeight.w800,
                  color: inkPrimary,
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(
                child: _SummaryBox(
                  label: 'Total Paid',
                  value: currency.format(profile.totalPaid),
                  color: AppTheme.successInk(context),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: _SummaryBox(
                  label: 'Outstanding',
                  value: currency.format(profile.totalOutstanding),
                  color: profile.totalOutstanding > 0
                      ? AppTheme.dangerInk(context)
                      : inkPrimary,
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: _SummaryBox(
                  label: 'Overdue',
                  value: '${profile.overduePaymentsCount}',
                  color: profile.overduePaymentsCount > 0
                      ? AppTheme.dangerInk(context)
                      : inkPrimary,
                ),
              ),
            ],
          ),
          const SizedBox(height: 14),
          if (payments.isEmpty)
            Text(
              'No payments recorded yet.',
              style: TextStyle(fontSize: 13, color: inkSecondary),
            )
          else
            ...payments.take(10).map((payment) {
              final badge = _paymentBadge(context, payment);
              return Container(
                margin: const EdgeInsets.only(bottom: 8),
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: AppTheme.elevatedSurfaceColor(context),
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: AppTheme.hairlineBorder(context)),
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            currency.format(payment.amount),
                            style: TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w800,
                              color: inkPrimary,
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            payment.dueDate != null
                                ? 'Due ${dateFmt.format(payment.dueDate!)}'
                                : 'No due date',
                            style: TextStyle(
                              fontSize: 12,
                              color: inkSecondary,
                            ),
                          ),
                        ],
                      ),
                    ),
                    _StatusBadge(
                      label: badge.label,
                      bg: badge.bg,
                      fg: badge.fg,
                    ),
                  ],
                ),
              );
            }),
        ],
      ),
    );
  }

  ({String label, Color bg, Color fg}) _paymentBadge(
    BuildContext context,
    TenantProfilePayment payment,
  ) {
    if (payment.status == 'PAID') {
      return (
        label: 'Paid',
        bg: AppTheme.statusBg(context, AppTheme.successColor),
        fg: AppTheme.successInk(context),
      );
    }
    if (payment.status == 'PARTIALLY_PAID') {
      return (
        label: 'Partial',
        bg: AppTheme.statusBg(context, AppTheme.warningColor),
        fg: AppTheme.warningInk(context),
      );
    }
    if (payment.status == 'UNDER_REVIEW') {
      return (
        label: 'Under Review',
        bg: AppTheme.statusBg(context, AppTheme.brandCobalt),
        fg: AppTheme.cobalt(context),
      );
    }
    if (payment.isOverdue) {
      return (
        label: 'Overdue',
        bg: AppTheme.statusBg(context, AppTheme.dangerColor),
        fg: AppTheme.dangerInk(context),
      );
    }
    return (
      label: payment.status.replaceAll('_', ' '),
      bg: AppTheme.statusBg(context, AppTheme.warningColor),
      fg: AppTheme.warningInk(context),
    );
  }
}

class _LeaseHistoryCard extends StatelessWidget {
  final List<TenantProfileLease> leases;

  const _LeaseHistoryCard({required this.leases});

  @override
  Widget build(BuildContext context) {
    final currency = NumberFormat.currency(symbol: '₦', decimalDigits: 0);
    final dateFmt = DateFormat('dd MMM yyyy');
    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);

    return Container(
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        color: AppTheme.surfaceColor(context),
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: AppTheme.hairlineBorder(context)),
        boxShadow: AppTheme.cardShadow(context),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(
                Icons.history_rounded,
                size: 18,
                color: AppTheme.cobalt(context),
              ),
              const SizedBox(width: 8),
              Text(
                'Lease History',
                style: TextStyle(
                  fontSize: 15,
                  fontWeight: FontWeight.w800,
                  color: inkPrimary,
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          ...leases.map((lease) {
            final label = lease.isSuperseded
                ? 'Renewed'
                : lease.status.replaceAll('_', ' ');
            final isExpiredOrTerminated =
                lease.status == 'EXPIRED' || lease.status == 'TERMINATED';
            return Container(
              margin: const EdgeInsets.only(bottom: 8),
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: AppTheme.elevatedSurfaceColor(context),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: AppTheme.hairlineBorder(context)),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          lease.propertyLabel,
                          style: TextStyle(
                            fontSize: 13.5,
                            fontWeight: FontWeight.w700,
                            color: inkPrimary,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          '${lease.startDate != null ? dateFmt.format(lease.startDate!) : '—'} → ${lease.endDate != null ? dateFmt.format(lease.endDate!) : '—'} · ${currency.format(lease.yearlyRent)}/yr',
                          style: TextStyle(fontSize: 12, color: inkSecondary),
                        ),
                      ],
                    ),
                  ),
                  _StatusBadge(
                    label: label,
                    bg: isExpiredOrTerminated
                        ? AppTheme.surfaceColor(context)
                        : AppTheme.statusBg(context, AppTheme.brandCobalt),
                    fg: isExpiredOrTerminated
                        ? inkSecondary
                        : AppTheme.cobalt(context),
                  ),
                ],
              ),
            );
          }),
        ],
      ),
    );
  }
}

class _MaintenanceRequestsCard extends StatelessWidget {
  final List<TenantProfileMaintenanceRequest> requests;

  const _MaintenanceRequestsCard({required this.requests});

  @override
  Widget build(BuildContext context) {
    final dateFmt = DateFormat('dd MMM yyyy');
    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);

    return Container(
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        color: AppTheme.surfaceColor(context),
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: AppTheme.hairlineBorder(context)),
        boxShadow: AppTheme.cardShadow(context),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(
                Icons.handyman_outlined,
                size: 18,
                color: AppTheme.cobalt(context),
              ),
              const SizedBox(width: 8),
              Text(
                'Maintenance Requests',
                style: TextStyle(
                  fontSize: 15,
                  fontWeight: FontWeight.w800,
                  color: inkPrimary,
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          if (requests.isEmpty)
            Text(
              'No maintenance requests submitted.',
              style: TextStyle(fontSize: 13, color: inkSecondary),
            )
          else
            ...requests.map((req) {
              final isDone =
                  req.status == 'COMPLETED' || req.status == 'RESOLVED';
              final isInProgress = req.status == 'IN_PROGRESS';
              return Container(
                margin: const EdgeInsets.only(bottom: 8),
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: AppTheme.elevatedSurfaceColor(context),
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: AppTheme.hairlineBorder(context)),
                ),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            req.description,
                            style: TextStyle(
                              fontSize: 13.5,
                              fontWeight: FontWeight.w700,
                              color: inkPrimary,
                            ),
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                          ),
                          const SizedBox(height: 2),
                          Text(
                            [
                              if (req.propertyName != null) req.propertyName!,
                              if (req.createdAt != null)
                                dateFmt.format(req.createdAt!),
                            ].join(' · '),
                            style: TextStyle(fontSize: 12, color: inkSecondary),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 8),
                    _StatusBadge(
                      label: req.status.replaceAll('_', ' '),
                      bg: AppTheme.statusBg(
                        context,
                        isDone
                            ? AppTheme.successColor
                            : isInProgress
                                ? AppTheme.brandCobalt
                                : AppTheme.warningColor,
                      ),
                      fg: isDone
                          ? AppTheme.successInk(context)
                          : isInProgress
                              ? AppTheme.cobalt(context)
                              : AppTheme.warningInk(context),
                    ),
                  ],
                ),
              );
            }),
        ],
      ),
    );
  }
}

class _ContactChip extends StatelessWidget {
  final IconData icon;
  final String label;
  final VoidCallback onTap;

  const _ContactChip({
    required this.icon,
    required this.label,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(10),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
        decoration: BoxDecoration(
          color: AppTheme.softTint(context, AppTheme.brandCobalt),
          borderRadius: BorderRadius.circular(10),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 14, color: AppTheme.cobalt(context)),
            const SizedBox(width: 5),
            Text(
              label,
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w700,
                color: AppTheme.cobalt(context),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _KeyValueLine extends StatelessWidget {
  final String label;
  final String value;

  const _KeyValueLine({required this.label, required this.value});

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        SizedBox(
          width: 52,
          child: Text(
            label,
            style: TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w600,
              color: AppTheme.inkSecondary(context),
            ),
          ),
        ),
        Expanded(
          child: Text(
            value,
            style: TextStyle(
              fontSize: 12.5,
              fontWeight: FontWeight.w600,
              color: AppTheme.inkPrimary(context),
            ),
            overflow: TextOverflow.ellipsis,
          ),
        ),
      ],
    );
  }
}

class _MiniMetric extends StatelessWidget {
  final String label;
  final String value;

  const _MiniMetric({required this.label, required this.value});

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          label,
          style: TextStyle(
            fontSize: 11,
            fontWeight: FontWeight.w600,
            color: AppTheme.inkSecondary(context),
          ),
        ),
        const SizedBox(height: 2),
        Text(
          value,
          style: TextStyle(
            fontSize: 13.5,
            fontWeight: FontWeight.w800,
            color: AppTheme.inkPrimary(context),
          ),
        ),
      ],
    );
  }
}

class _SummaryBox extends StatelessWidget {
  final String label;
  final String value;
  final Color color;

  const _SummaryBox({
    required this.label,
    required this.value,
    required this.color,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 8),
      decoration: BoxDecoration(
        color: AppTheme.elevatedSurfaceColor(context),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: AppTheme.hairlineBorder(context)),
      ),
      child: Column(
        children: [
          FittedBox(
            fit: BoxFit.scaleDown,
            child: Text(
              value,
              style: TextStyle(
                fontSize: 14,
                fontWeight: FontWeight.w900,
                color: color,
              ),
            ),
          ),
          const SizedBox(height: 2),
          Text(
            label,
            style: TextStyle(
              fontSize: 10.5,
              fontWeight: FontWeight.w600,
              color: AppTheme.inkSecondary(context),
            ),
          ),
        ],
      ),
    );
  }
}

class _StatusBadge extends StatelessWidget {
  final String label;
  final Color bg;
  final Color fg;

  const _StatusBadge({
    required this.label,
    required this.bg,
    required this.fg,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(8),
      ),
      child: Text(
        label,
        style: TextStyle(
          fontSize: 10.5,
          fontWeight: FontWeight.w800,
          color: fg,
        ),
      ),
    );
  }
}

class _EmptySectionCard extends StatelessWidget {
  final IconData icon;
  final String title;
  final String subtitle;

  const _EmptySectionCard({
    required this.icon,
    required this.title,
    required this.subtitle,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: AppTheme.surfaceColor(context),
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: AppTheme.hairlineBorder(context)),
      ),
      child: Row(
        children: [
          Icon(icon, size: 28, color: AppTheme.inkSecondary(context)),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w800,
                    color: AppTheme.inkPrimary(context),
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  subtitle,
                  style: TextStyle(
                    fontSize: 12.5,
                    color: AppTheme.inkSecondary(context),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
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
      title: const Text(
        'Decline Renewal Proposal',
        style: TextStyle(fontWeight: FontWeight.w800),
      ),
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
