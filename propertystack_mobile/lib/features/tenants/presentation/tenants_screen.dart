import 'dart:convert';
import 'dart:typed_data';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:image_picker/image_picker.dart';
import 'package:intl/intl.dart';
import 'package:printing/printing.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../../../core/utils/lease_date_utils.dart';
import '../../../../core/widgets/add_tenant_bottom_sheet.dart';
import '../../renewals/presentation/renewals_notifier.dart';
import '../../renewals/presentation/widgets/send_renewal_offer_sheet.dart';
import '../../landlord_home/presentation/landlord_home_notifier.dart';
import '../../../../core/widgets/tenant_filter_bottom_sheet.dart';
import '../../../../core/widgets/create_lease_bottom_sheet.dart';
import '../../../../core/widgets/landlord_bottom_nav_bar.dart';
import '../../../../core/widgets/header_action_icons.dart';
import '../../auth/presentation/auth_notifier.dart';
import '../data/tenants_repository.dart';
import '../domain/tenant_model.dart';
import 'tenants_notifier.dart';
import '../../../../core/services/lifecycle_service.dart';
import '../../../../core/utils/signed_asset_url.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';

class TenantsScreen extends ConsumerStatefulWidget {
  const TenantsScreen({super.key});

  @override
  ConsumerState<TenantsScreen> createState() => _TenantsScreenState();
}

class _TenantsScreenState extends ConsumerState<TenantsScreen> {
  final TextEditingController _searchController = TextEditingController();
  String _searchQuery = '';
  String _selectedTypeFilter = 'All Types';
  String _selectedLocationFilter = 'All';



  @override
  void dispose() {
    _searchController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tenantsAsync = ref.watch(tenantsProvider);
    final globalPartialAsync = ref.watch(workspacePartialPaymentsProvider);
    final globalPartialPayments = globalPartialAsync.valueOrNull ?? true;
    // Keep workspace renewal approval setting loaded for SendRenewalOfferSheet.
    ref.watch(expiryPipelineProvider);
    final user = ref.watch(authStateProvider).valueOrNull;
    final isManager = user?.role == 'PROPERTY_MANAGER' ||
        user?.globalRole == 'PROPERTY_MANAGER' ||
        (user?.workspaces.any((m) => m.role == 'PROPERTY_MANAGER') ?? false);

    return Scaffold(
      backgroundColor: AppTheme.scaffoldColor(context),
      body: SafeArea(
        child: RefreshIndicator(
          onRefresh: () async {
            ref.invalidate(tenantsProvider);
            ref.invalidate(workspacePartialPaymentsProvider);
          },
          child: SingleChildScrollView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.symmetric(horizontal: 20.0, vertical: 16.0),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                // 1. Header Bar
                _buildHeader(context, isManager: isManager),
                const SizedBox(height: 20),

                // 2. Search & Filter Bar
                _buildSearchAndFilterBar(context),
                const SizedBox(height: 16),

                // 3. Global Partial Payments Toggle (Only for Property Managers)
                if (isManager) ...[
                  _buildGlobalPartialPaymentsCard(globalPartialPayments),
                  const SizedBox(height: 20),
                ],

                // 4. Tenants List
                tenantsAsync.when(
                  data: (tenantsList) {
                    final filteredList = _filterTenants(tenantsList);

                    if (filteredList.isEmpty) {
                      return _buildEmptyState();
                    }

                    return ListView.separated(
                      shrinkWrap: true,
                      physics: const NeverScrollableScrollPhysics(),
                      itemCount: filteredList.length,
                      separatorBuilder: (context, index) => const SizedBox(height: 16),
                      itemBuilder: (context, index) {
                        return _buildTenantCard(context, filteredList[index], globalPartialPayments, isManager: isManager);
                      },
                    );
                  },
                  loading: () => const Padding(
                    padding: EdgeInsets.symmetric(vertical: 40),
                    child: Center(child: CircularProgressIndicator(color: AppTheme.brandCobalt)),
                  ),
                  error: (err, stack) => Padding(
                    padding: const EdgeInsets.symmetric(vertical: 40),
                    child: Center(
                      child: Text(
                        'Failed to load tenants. Swipe down to refresh.',
                        style: TextStyle(color: AppTheme.dangerInk(context), fontSize: 14),
                        textAlign: TextAlign.center,
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 40),
              ],
            ),
          ),
        ),
      ),
      bottomNavigationBar: const LandlordBottomNavBar(currentIndex: 2),
    );
  }

  List<TenantModel> _filterTenants(List<TenantModel> list) {
    return list.where((t) {
      final matchesSearch = _searchQuery.isEmpty ||
          t.name.toLowerCase().contains(_searchQuery.toLowerCase()) ||
          t.locationSubtitle.toLowerCase().contains(_searchQuery.toLowerCase()) ||
          t.email.toLowerCase().contains(_searchQuery.toLowerCase());

      bool matchesType = true;
      if (_selectedTypeFilter == 'New Tenants') {
        matchesType = t.status.toLowerCase() == 'active';
      } else if (_selectedTypeFilter == 'Renewals') {
        matchesType = t.status.toLowerCase() == 'expiring' ||
            t.status.toLowerCase() == 'expired' ||
            t.leaseStatus == 'PENDING_RENEWAL' ||
            t.isHoldoverExpired;
      } else if (_selectedTypeFilter == 'Past Tenants') {
        matchesType = t.status.toLowerCase() == 'overdue' ||
            t.status.toLowerCase() == 'expired' ||
            t.leaseStatus == 'TERMINATED' ||
            t.leaseStatus == 'EXPIRED';
      }

      bool matchesLocation = true;
      if (_selectedLocationFilter != 'All') {
        matchesLocation = t.propertyName.toLowerCase().contains(_selectedLocationFilter.toLowerCase()) ||
            t.locationSubtitle.toLowerCase().contains(_selectedLocationFilter.toLowerCase());
      }

      return matchesSearch && matchesType && matchesLocation;
    }).toList();
  }

  /// 1. Header Bar with Title, + Add Tenant Button, & Top Right Icons
  Widget _buildHeader(BuildContext context, {required bool isManager}) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                isManager ? 'Tenants' : 'My Tenants',
                style: TextStyle(
                  fontSize: 26,
                  fontWeight: FontWeight.w800,
                  color: AppTheme.inkPrimary(context),
                  letterSpacing: -0.5,
                ),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
              const SizedBox(height: 4),
              Text(
                isManager
                    ? 'Manage property occupancies'
                    : 'Occupants residing in your properties',
                style: TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w400,
                  color: AppTheme.inkSecondary(context),
                ),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
            ],
          ),
        ),
        if (isManager) ...[
          const SizedBox(width: 8),
          Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              // + Add Tenant button
              Material(
                color: AppTheme.brandCobalt,
                borderRadius: BorderRadius.circular(12),
                child: InkWell(
                  borderRadius: BorderRadius.circular(12),
                  onTap: () => _showAddTenantSheet(context),
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                    child: const Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(Icons.add_rounded, color: Colors.white, size: 18),
                        SizedBox(width: 4),
                        Text(
                          'Add',
                          style: TextStyle(
                            color: Colors.white,
                            fontSize: 13,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              const HeaderActionIcons(),
            ],
          ),
        ] else ...[
          const HeaderActionIcons(),
        ],
      ],
    );
  }

  void _showAddTenantSheet(BuildContext context) async {
    final workspaceId = ref.read(activeWorkspaceIdProvider);
    if (workspaceId == null) return;

    final repository = ref.read(tenantsRepositoryProvider);

    final created = await AddTenantBottomSheet.show(
      context,
      onSubmit: (name, email, phone) async {
        return repository.createTenant(workspaceId, name: name, email: email, phone: phone);
      },
    );

    if (created == true && mounted) {
      ref.invalidate(tenantsProvider);
    }
  }

  /// 2. Search & Filter Bar
  Widget _buildSearchAndFilterBar(BuildContext context) {
    return Row(
      children: [
        // Search Input
        Expanded(
          child: Container(
            height: 48,
            decoration: BoxDecoration(
              color: AppTheme.surfaceColor(context),
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: AppTheme.hairlineBorder(context)),
              boxShadow: AppTheme.cardShadow(context),
            ),
            child: TextField(
              controller: _searchController,
              onChanged: (val) {
                setState(() {
                  _searchQuery = val;
                });
              },
              style: TextStyle(fontSize: 14, color: AppTheme.inkPrimary(context)),
              decoration: InputDecoration(
                hintText: 'Search tenants...',
                hintStyle: TextStyle(color: AppTheme.inkSecondary(context), fontSize: 14),
                prefixIcon: Icon(Icons.search_rounded, color: AppTheme.inkSecondary(context), size: 20),
                border: InputBorder.none,
                enabledBorder: InputBorder.none,
                focusedBorder: InputBorder.none,
                filled: false,
                contentPadding: const EdgeInsets.symmetric(vertical: 12),
              ),
            ),
          ),
        ),
        const SizedBox(width: 12),

        // Square Filter Button
        Container(
          width: 48,
          height: 48,
          decoration: BoxDecoration(
            color: AppTheme.surfaceColor(context),
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: AppTheme.hairlineBorder(context)),
            boxShadow: AppTheme.cardShadow(context),
          ),
          child: IconButton(
            onPressed: () async {
              final result = await TenantFilterBottomSheet.show(
                context,
                selectedType: _selectedTypeFilter,
                selectedLocation: _selectedLocationFilter,
              );
              if (result != null) {
                setState(() {
                  _selectedTypeFilter = result.type;
                  _selectedLocationFilter = result.location;
                });
              }
            },
            icon: Icon(
              Icons.tune_rounded,
              color: (_selectedTypeFilter != 'All Types' || _selectedLocationFilter != 'All')
                  ? AppTheme.cobalt(context)
                  : AppTheme.inkPrimary(context),
              size: 20,
            ),
          ),
        ),
      ],
    );
  }

  /// 3. Global Partial Payments Toggle Card
  Widget _buildGlobalPartialPaymentsCard(bool isEnabled) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 16),
      decoration: BoxDecoration(
        color: AppTheme.surfaceColor(context),
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: AppTheme.hairlineBorder(context)),
        boxShadow: AppTheme.cardShadow(context),
      ),
      child: Row(
        children: [
          // Shield icon
          Container(
            width: 40,
            height: 40,
            decoration: BoxDecoration(
              color: AppTheme.softTint(context, AppTheme.brandCobalt),
              borderRadius: BorderRadius.circular(12),
            ),
            child: Icon(
              Icons.shield_outlined,
              color: AppTheme.cobalt(context),
              size: 20,
            ),
          ),
          const SizedBox(width: 14),
          // Label & description
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Global Partial Payments',
                  style: TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w800,
                    color: AppTheme.inkPrimary(context),
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  'Enable or disable partial payments for all tenants by default.',
                  style: TextStyle(
                    fontSize: 12,
                    color: AppTheme.inkSecondary(context),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(width: 10),
          // Toggle switch
          Switch.adaptive(
            value: isEnabled,
            onChanged: (val) => _toggleGlobalPartialPayments(val),
            activeColor: AppTheme.cobalt(context),
            activeTrackColor: AppTheme.statusBorder(context, AppTheme.brandCobalt),
            inactiveThumbColor: AppTheme.inkSecondary(context),
            inactiveTrackColor: AppTheme.hairlineBorder(context),
          ),
        ],
      ),
    );
  }

  Future<void> _toggleGlobalPartialPayments(bool value) async {
    final workspaceId = ref.read(activeWorkspaceIdProvider);
    if (workspaceId == null) return;

    final repository = ref.read(tenantsRepositoryProvider);
    try {
      await repository.updateWorkspacePartialPayments(workspaceId, allowPartialPayments: value);
      ref.invalidate(workspacePartialPaymentsProvider);
      ref.invalidate(tenantsProvider);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Global partial payments ${value ? 'enabled' : 'disabled'}'),
            behavior: SnackBarBehavior.floating,
            duration: const Duration(seconds: 2),
          ),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Failed: ${e.toString().replaceFirst("Exception: ", "")}'),
            behavior: SnackBarBehavior.floating,
            backgroundColor: const Color(0xFFEF4444),
          ),
        );
      }
    }
  }

  /// 4. Tenant Card Widget with all web parity features
  Widget _buildTenantCard(BuildContext context, TenantModel tenant, bool globalPartialPayments, {required bool isManager}) {
    return Container(
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        color: AppTheme.surfaceColor(context),
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: AppTheme.hairlineBorder(context)),
        boxShadow: AppTheme.cardShadow(context),
      ),
      child: Column(
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // Avatar Image
              ClipRRect(
                borderRadius: BorderRadius.circular(28),
                child: SizedBox(
                  width: 56,
                  height: 56,
                  child: _buildAvatarImage(tenant.avatarUrl, tenant.name),
                ),
              ),
              const SizedBox(width: 14),

              // Name, Property Unit Subtitle, and Status
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    // Header Row: Tenant Name + Status Badge + Actions Menu
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Expanded(
                          child: InkWell(
                            onTap: () => context.push('/landlord/tenants/${tenant.id}'),
                            borderRadius: BorderRadius.circular(8),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Flexible(
                                  child: Text(
                                    tenant.name,
                                    style: TextStyle(
                                      fontSize: 17,
                                      fontWeight: FontWeight.w800,
                                      color: AppTheme.inkPrimary(context),
                                      letterSpacing: -0.4,
                                    ),
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ),
                                const SizedBox(width: 2),
                                Icon(
                                  Icons.chevron_right_rounded,
                                  size: 18,
                                  color: AppTheme.inkSecondary(context),
                                ),
                              ],
                            ),
                          ),
                        ),
                        const SizedBox(width: 6),
                        // Status Badge
                        Flexible(
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                            decoration: BoxDecoration(
                              color: tenant.statusBackgroundColorFor(context),
                              borderRadius: BorderRadius.circular(12),
                            ),
                            child: Text(
                              tenant.displayLeaseStatus,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 11,
                                fontWeight: FontWeight.w700,
                                color: tenant.statusTextColorFor(context),
                              ),
                            ),
                          ),
                        ),
                        if (isManager || tenant.hasLease) ...[
                          const SizedBox(width: 4),
                          // ⋮ Actions Menu Button
                          _buildActionsMenuButton(context, tenant, isManager: isManager),
                        ],
                      ],
                    ),
                    const SizedBox(height: 4),

                    // Property & Unit Subtitle
                    Text(
                      tenant.locationSubtitle,
                      style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w400,
                        color: AppTheme.inkSecondary(context),
                      ),
                    ),

                    // Tenant Short ID
                    const SizedBox(height: 2),
                    Text(
                      'ID: ${tenant.shortId}',
                      style: TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w500,
                        color: AppTheme.inkSecondary(context),
                      ),
                    ),
                    // Lease Expiry & Renewal Pill
                    if (tenant.endDate != null &&
                        (tenant.leaseStatus == 'ACTIVE' ||
                            tenant.leaseStatus == 'PENDING_RENEWAL' ||
                            tenant.isHoldoverExpired)) ...[
                      const SizedBox(height: 8),
                      _buildLeaseExpiryPill(context, tenant),
                    ],
                    const SizedBox(height: 12),

                    // Action Buttons (Call, Message, Assign Lease, Attachment)
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: [
                        // Call Button
                        _buildActionChip(
                          icon: Icons.call_rounded,
                          label: 'Call',
                          onTap: () => _makePhoneCall(tenant.phone),
                        ),

                        // Message Button
                        _buildActionChip(
                          icon: Icons.chat_bubble_outline_rounded,
                          label: 'Message',
                          onTap: () => _sendMessage(tenant.phone),
                        ),

                        // Assign Lease Button (Manager only, and only if tenant has no active or pending lease)
                        if (isManager && tenant.canAssignLease)
                          _buildActionChip(
                            icon: Icons.assignment_add,
                            label: 'Assign Lease',
                            onTap: () {
                              showModalBottomSheet(
                                context: context,
                                isScrollControlled: true,
                                backgroundColor: Colors.transparent,
                                builder: (context) => CreateLeaseBottomSheet(
                                  tenantId: tenant.id,
                                  tenantName: tenant.name,
                                ),
                              );
                            },
                          ),

                        // View Agreement Button (if lease is assigned/active/pending)
                        if (tenant.hasLease)
                          _buildActionChip(
                            icon: Icons.description_outlined,
                            label: 'View Agreement',
                            onTap: () => _showAgreementDialog(tenant),
                          ),

                        // Renew Lease Button (Manager only, for ACTIVE or holdover EXPIRED leases)
                        if (isManager && tenant.canRenewLease)
                          _buildActionChip(
                            icon: Icons.autorenew_rounded,
                            label: 'Renew Lease',
                            onTap: () => SendRenewalOfferSheet.show(
                              context,
                              leaseId: tenant.leaseId!,
                              tenantName: tenant.name,
                              propertyLabel: tenant.locationSubtitle,
                              currentRent: tenant.yearlyRent ?? 0,
                              currentEndDate: tenant.endDate != null
                                  ? DateTime.tryParse(tenant.endDate!)
                                  : null,
                              requireLandlordApproval: ref
                                      .read(expiryPipelineProvider)
                                      .valueOrNull
                                      ?.requireLandlordRenewalApproval ??
                                  true,
                            ),
                          ),

                        // Landlord Review Renewal Button
                        if (!isManager &&
                            tenant.latestRenewalStatus == 'PENDING_LANDLORD_APPROVAL')
                          _buildActionChip(
                            icon: Icons.verified_user_outlined,
                            label: 'Review Renewal',
                            onTap: () => context.push('/landlord/renewals'),
                          ),

                        // Landlord Sign Agreement Button (when awaiting landlord signature)
                        if (!isManager &&
                            tenant.leaseStatus == 'PENDING_LANDLORD_SIGNATURE' &&
                            tenant.leaseId != null)
                          _buildActionChip(
                            icon: Icons.draw_outlined,
                            label: 'Sign Agreement',
                            onTap: () => _showLandlordSignSheet(context, tenant),
                          ),

                        // Send Legal Draft to Landlord (first) or to Tenant (after Landlord signs)
                        if (isManager &&
                            (tenant.leaseStatus == 'PENDING_LEGAL_UPLOAD' ||
                                tenant.leaseStatus == 'LANDLORD_SIGNED') &&
                            tenant.leaseId != null &&
                            (tenant.legalDocUrl?.isNotEmpty ?? false))
                          _buildActionChip(
                            icon: Icons.send_rounded,
                            label: tenant.leaseStatus == 'LANDLORD_SIGNED'
                                ? 'Send to Tenant'
                                : 'Send to Landlord',
                            onTap: () => _confirmSendLegalToTenant(context, tenant),
                          ),

                        // Cancel Pending Legal Request Button (Manager only)
                        if (isManager && tenant.leaseStatus == 'PENDING_LEGAL_VERIFICATION' && tenant.leaseId != null)
                          _buildActionChip(
                            icon: Icons.cancel_outlined,
                            label: 'Cancel Request',
                            onTap: () => _confirmCancelLegalRequest(context, tenant),
                          ),

                        // Resend Agreement Button (Manager only)
                        if (isManager && tenant.leaseStatus == 'PENDING_SIGNATURE' && tenant.leaseId != null)
                          _buildActionChip(
                            icon: Icons.mark_email_read_outlined,
                            label: 'Resend Agreement',
                            onTap: () => _resendAgreement(tenant),
                          ),

                        // Resend Login Credentials (if invited or hasn't accepted yet)
                        if (tenant.accountStatus == 'INVITED' || !tenant.inviteAccepted)
                          _buildActionChip(
                            icon: Icons.vpn_key_outlined,
                            label: 'Resend Credentials',
                            onTap: () => _resendInvite(tenant),
                          ),

                        // Attachment Button (if available)
                        if (tenant.hasAttachment)
                          _buildActionChip(
                            icon: Icons.attach_file_rounded,
                            label: tenant.attachmentName,
                            onTap: () => _viewAttachment(tenant),
                          ),
                      ],
                    ),
                  ],
                ),
              ),
            ],
          ),

          // Rejection Reason Banner (if rejected)
          if (tenant.leaseStatus == 'REJECTED' && tenant.rejectionReason != null) ...[
            const SizedBox(height: 14),
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: AppTheme.statusBg(context, AppTheme.dangerColor),
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: AppTheme.statusBorder(context, AppTheme.dangerColor)),
              ),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Icon(Icons.warning_amber_rounded, color: AppTheme.dangerInk(context), size: 18),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'REJECTION REASON',
                          style: TextStyle(
                            fontSize: 10,
                            fontWeight: FontWeight.w800,
                            color: AppTheme.dangerInk(context),
                            letterSpacing: 0.8,
                          ),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          tenant.rejectionReason!,
                          style: TextStyle(
                            fontSize: 13,
                            fontWeight: FontWeight.w500,
                            color: AppTheme.inkPrimary(context),
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ],

          // Per-Tenant Partial Payment Toggle
          const SizedBox(height: 14),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            decoration: BoxDecoration(
              color: AppTheme.elevatedSurfaceColor(context),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: AppTheme.hairlineBorder(context)),
            ),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Expanded(
                  child: Text(
                    'Allow Partial Payment',
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                      color: AppTheme.inkPrimary(context),
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                SizedBox(
                  height: 28,
                  child: Switch.adaptive(
                    value: globalPartialPayments || tenant.allowPartialPayments == true,
                    onChanged: globalPartialPayments
                        ? null // Disabled when global is ON
                        : (val) => _toggleTenantPartialPayments(tenant, val),
                    activeColor: AppTheme.cobalt(context),
                    activeTrackColor: AppTheme.statusBorder(context, AppTheme.brandCobalt),
                    inactiveThumbColor: AppTheme.inkSecondary(context),
                    inactiveTrackColor: AppTheme.hairlineBorder(context),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildLeaseExpiryPill(BuildContext context, TenantModel tenant) {
    final parsedEnd = DateTime.tryParse(tenant.endDate ?? '');
    if (parsedEnd == null) return const SizedBox.shrink();

    final daysLeft = calendarDaysRemaining(parsedEnd);
    final dateText = DateFormat('dd MMM yyyy').format(parsedEnd);
    final renewalStatus = tenant.latestRenewalStatus;

    String text;
    Color baseColor;
    Color inkColor;
    IconData icon;

    if (renewalStatus == 'PENDING_LANDLORD_APPROVAL') {
      text = 'Awaiting Landlord Approval · $dateText';
      baseColor = AppTheme.brandCobalt;
      inkColor = AppTheme.cobalt(context);
      icon = Icons.verified_user_outlined;
    } else if (renewalStatus == 'PENDING') {
      text = 'Renewal Sent · $dateText';
      baseColor = AppTheme.successColor;
      inkColor = AppTheme.successInk(context);
      icon = Icons.mark_email_read_outlined;
    } else if (daysLeft < 0 || tenant.isHoldoverExpired) {
      text = '${formatLeaseCountdown(parsedEnd)} · Holdover';
      baseColor = AppTheme.dangerColor;
      inkColor = AppTheme.dangerInk(context);
      icon = Icons.error_outline_rounded;
    } else if (daysLeft <= 30) {
      text = 'Expires $dateText · ${formatLeaseCountdown(parsedEnd)}';
      baseColor = AppTheme.dangerColor;
      inkColor = AppTheme.dangerInk(context);
      icon = Icons.schedule_rounded;
    } else if (daysLeft <= 90) {
      text = 'Expires $dateText · ${formatLeaseCountdown(parsedEnd)}';
      baseColor = AppTheme.warningColor;
      inkColor = AppTheme.warningInk(context);
      icon = Icons.schedule_rounded;
    } else {
      text = 'Expires $dateText · ${formatLeaseCountdown(parsedEnd)}';
      baseColor = AppTheme.successColor;
      inkColor = AppTheme.successInk(context);
      icon = Icons.event_available_outlined;
    }

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      decoration: BoxDecoration(
        color: AppTheme.statusBg(context, baseColor),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: AppTheme.statusBorder(context, baseColor)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 13, color: inkColor),
          const SizedBox(width: 5),
          Flexible(
            child: Text(
              text,
              style: TextStyle(
                fontSize: 11,
                fontWeight: FontWeight.w700,
                color: inkColor,
              ),
              overflow: TextOverflow.ellipsis,
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildActionChip({
    required IconData icon,
    required String label,
    required VoidCallback onTap,
  }) {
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
            Icon(icon, color: AppTheme.cobalt(context), size: 14),
            const SizedBox(width: 5),
            Flexible(
              child: Text(
                label,
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w700,
                  color: AppTheme.cobalt(context),
                ),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
            ),
          ],
        ),
      ),
    );
  }

  /// Actions Menu (⋮) Button
  Widget _buildActionsMenuButton(BuildContext context, TenantModel tenant, {required bool isManager}) {
    return SizedBox(
      width: 28,
      height: 28,
      child: PopupMenuButton<String>(
        icon: Icon(Icons.more_vert_rounded, size: 18, color: AppTheme.inkSecondary(context)),
        padding: EdgeInsets.zero,
        splashRadius: 18,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(14),
          side: BorderSide(color: AppTheme.hairlineBorder(context)),
        ),
        color: AppTheme.surfaceColor(context),
        elevation: 8,
        onSelected: (value) => _handleMenuAction(context, tenant, value),
        itemBuilder: (context) => [
          if (isManager)
            _buildMenuItem(
              value: 'payment_settings',
              icon: Icons.shield_outlined,
              label: 'Payment Settings',
            ),
          if (isManager && tenant.canAssignLease)
            _buildMenuItem(
              value: 'assign_lease',
              icon: Icons.assignment_add,
              label: 'Assign Lease',
            ),
          if (tenant.hasLease)
            _buildMenuItem(
              value: 'view_agreement',
              icon: Icons.description_outlined,
              label: 'View Lease Agreement',
            ),
          if (isManager &&
              (tenant.leaseStatus == 'PENDING_LEGAL_UPLOAD' ||
                  tenant.leaseStatus == 'LANDLORD_SIGNED') &&
              tenant.leaseId != null &&
              (tenant.legalDocUrl?.isNotEmpty ?? false))
            _buildMenuItem(
              value: 'send_legal_to_tenant',
              icon: Icons.send_rounded,
              label: tenant.leaseStatus == 'LANDLORD_SIGNED'
                  ? 'Send to Tenant'
                  : 'Send to Landlord',
            ),
          if (isManager && tenant.leaseStatus == 'PENDING_LEGAL_VERIFICATION' && tenant.leaseId != null)
            _buildMenuItem(
              value: 'cancel_legal_request',
              icon: Icons.cancel_outlined,
              label: 'Cancel Legal Request',
              isDestructive: true,
            ),
          if (isManager && tenant.leaseStatus == 'PENDING_SIGNATURE' && tenant.leaseId != null)
            _buildMenuItem(
              value: 'resend_agreement',
              icon: Icons.mark_email_read_outlined,
              label: 'Resend Agreement Email',
            ),
          if (isManager && (tenant.accountStatus == 'INVITED' || !tenant.inviteAccepted))
            _buildMenuItem(
              value: 'resend_invite',
              icon: Icons.vpn_key_outlined,
              label: 'Resend Credentials',
            ),
          if (isManager && tenant.canRenewLease)
            _buildMenuItem(
              value: 'renew_lease',
              icon: Icons.autorenew_rounded,
              label: 'Renew Lease',
            ),
          if (isManager && tenant.canEndTenancy)
            _buildMenuItem(
              value: 'end_tenancy',
              icon: Icons.block_rounded,
              label: 'End Tenancy',
              isDestructive: true,
            ),
          if (isManager)
            _buildMenuItem(
              value: 'delete',
              icon: Icons.delete_outline_rounded,
              label: 'Delete Tenant',
              isDestructive: true,
            ),
        ],
      ),
    );
  }

  PopupMenuItem<String> _buildMenuItem({
    required String value,
    required IconData icon,
    required String label,
    bool isDestructive = false,
  }) {
    return PopupMenuItem<String>(
      value: value,
      height: 44,
      child: Row(
        children: [
          Icon(
            icon,
            size: 18,
            color: isDestructive ? AppTheme.dangerInk(context) : AppTheme.inkPrimary(context),
          ),
          const SizedBox(width: 10),
          Text(
            label,
            style: TextStyle(
              fontSize: 13,
              fontWeight: FontWeight.w600,
              color: isDestructive ? AppTheme.dangerInk(context) : AppTheme.inkPrimary(context),
            ),
          ),
        ],
      ),
    );
  }

  void _handleMenuAction(BuildContext context, TenantModel tenant, String action) {
    switch (action) {
      case 'assign_lease':
        showModalBottomSheet(
          context: context,
          isScrollControlled: true,
          backgroundColor: Colors.transparent,
          builder: (context) => CreateLeaseBottomSheet(
            tenantId: tenant.id,
            tenantName: tenant.name,
          ),
        );
        break;
      case 'view_agreement':
        _showAgreementDialog(tenant);
        break;
      case 'renew_lease':
        if (tenant.leaseId != null) {
          SendRenewalOfferSheet.show(
            context,
            leaseId: tenant.leaseId!,
            tenantName: tenant.name,
            propertyLabel: tenant.locationSubtitle,
            currentRent: tenant.yearlyRent ?? 0,
            currentEndDate: tenant.endDate != null
                ? DateTime.tryParse(tenant.endDate!)
                : null,
            requireLandlordApproval: ref
                    .read(expiryPipelineProvider)
                    .valueOrNull
                    ?.requireLandlordRenewalApproval ??
                true,
          );
        }
        break;
      case 'upload_agreement':
        _showUploadAgreementSheet(context, tenant);
        break;
      case 'cancel_legal_request':
        _confirmCancelLegalRequest(context, tenant);
        break;
      case 'send_legal_to_tenant':
        _confirmSendLegalToTenant(context, tenant);
        break;
      case 'resend_agreement':
        _resendAgreement(tenant);
        break;
      case 'resend_invite':
        _resendInvite(tenant);
        break;
      case 'payment_settings':
        _showPaymentSettingsSheet(context, tenant);
        break;
      case 'end_tenancy':
        _showEndTenancyDialog(context, tenant);
        break;
      case 'delete':
        _showDeleteDialog(context, tenant);
        break;
    }
  }

  Future<void> _showLandlordSignSheet(BuildContext context, TenantModel tenant) async {
    final workspaceId = ref.read(activeWorkspaceIdProvider);
    final leaseId = tenant.leaseId;
    if (workspaceId == null || leaseId == null) return;

    final picker = ImagePicker();
    String? signatureUrl;
    String? fileName;
    bool isUploading = false;
    bool isSubmitting = false;

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSheetState) {
          Future<void> pickSignature(ImageSource source) async {
            try {
              final XFile? file = await LifecycleService.wrapSystemPicker(
                () => picker.pickImage(
                  source: source,
                  maxWidth: 1600,
                  maxHeight: 1600,
                  imageQuality: 85,
                ),
              );
              if (file == null) return;
              setSheetState(() => isUploading = true);
              final bytes = await file.readAsBytes();
              final lower = file.name.toLowerCase();
              final isPng = lower.endsWith('.png');
              final url = await ref.read(tenantsRepositoryProvider).uploadImageToStorage(
                    bytes: bytes,
                    fileName: (lower.endsWith('.png') || lower.endsWith('.jpg') || lower.endsWith('.jpeg'))
                        ? file.name
                        : '${file.name}.jpg',
                    contentType: isPng ? 'image/png' : 'image/jpeg',
                  );
              if (ctx.mounted) {
                setSheetState(() {
                  signatureUrl = url;
                  fileName = file.name;
                  isUploading = false;
                });
              }
            } catch (e) {
              if (ctx.mounted) {
                setSheetState(() => isUploading = false);
                ScaffoldMessenger.of(ctx).showSnackBar(
                  SnackBar(content: Text('Failed to upload signature: $e')),
                );
              }
            }
          }

          return Container(
            decoration: BoxDecoration(
              color: AppTheme.surfaceColor(ctx),
              borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
            ),
            padding: const EdgeInsets.fromLTRB(24, 16, 24, 32),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Center(
                  child: Container(
                    width: 40,
                    height: 4,
                    margin: const EdgeInsets.only(bottom: 16),
                    decoration: BoxDecoration(
                      color: AppTheme.hairlineBorder(ctx),
                      borderRadius: BorderRadius.circular(2),
                    ),
                  ),
                ),
                Text(
                  'Upload Signed Agreement (${tenant.name})',
                  style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800, color: AppTheme.inkPrimary(ctx)),
                ),
                const SizedBox(height: 6),
                Text(
                  'Upload the signed lease agreement document. Once uploaded, it will be returned to the Property Manager to forward to the tenant.',
                  style: TextStyle(fontSize: 13, color: AppTheme.inkSecondary(ctx), height: 1.4),
                ),
                const SizedBox(height: 16),
                if (isUploading)
                  Row(
                    children: [
                      const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)),
                      const SizedBox(width: 10),
                      Text('Uploading signature...', style: TextStyle(fontSize: 13, color: AppTheme.inkSecondary(ctx))),
                    ],
                  )
                else if (signatureUrl != null)
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                    decoration: BoxDecoration(
                      color: AppTheme.statusBg(ctx, AppTheme.successColor),
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: AppTheme.statusBorder(ctx, AppTheme.successColor)),
                    ),
                    child: Row(
                      children: [
                        Icon(Icons.check_circle_rounded, color: AppTheme.successInk(ctx), size: 18),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            fileName ?? 'Signature Uploaded',
                            style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: AppTheme.successInk(ctx)),
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                        IconButton(
                          icon: Icon(Icons.close_rounded, size: 18, color: AppTheme.dangerInk(ctx)),
                          onPressed: () => setSheetState(() {
                            signatureUrl = null;
                            fileName = null;
                          }),
                        ),
                      ],
                    ),
                  )
                else
                  Row(
                    children: [
                      Expanded(
                        child: OutlinedButton.icon(
                          onPressed: () => pickSignature(ImageSource.gallery),
                          icon: const Icon(Icons.draw_outlined, size: 16),
                          label: const Text('Upload Signature'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: OutlinedButton.icon(
                          onPressed: () => pickSignature(ImageSource.camera),
                          icon: const Icon(Icons.camera_alt_outlined, size: 16),
                          label: const Text('Take Photo'),
                        ),
                      ),
                    ],
                  ),
                const SizedBox(height: 20),
                SizedBox(
                  width: double.infinity,
                  height: 48,
                  child: ElevatedButton(
                    onPressed: (signatureUrl == null || isUploading || isSubmitting)
                        ? null
                        : () async {
                            setSheetState(() => isSubmitting = true);
                            try {
                              await ref.read(tenantsRepositoryProvider).landlordSignLease(
                                    workspaceId,
                                    leaseId,
                                    signatureUrl: signatureUrl!,
                                  );
                              ref.invalidate(tenantsProvider);
                              if (ctx.mounted) Navigator.pop(ctx);
                              if (context.mounted) {
                                ScaffoldMessenger.of(context).showSnackBar(
                                  const SnackBar(
                                    content: Text('Signed! Returned to Property Manager to send to the tenant.'),
                                    backgroundColor: Color(0xFF16A34A),
                                  ),
                                );
                              }
                            } catch (e) {
                              if (ctx.mounted) {
                                setSheetState(() => isSubmitting = false);
                                ScaffoldMessenger.of(ctx).showSnackBar(
                                  SnackBar(
                                    content: Text(e.toString().replaceFirst('Exception: ', '')),
                                    backgroundColor: const Color(0xFFDC2626),
                                  ),
                                );
                              }
                            }
                          },
                    style: ElevatedButton.styleFrom(
                      backgroundColor: AppTheme.brandCobalt,
                      foregroundColor: Colors.white,
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                    ),
                    child: isSubmitting
                        ? const CircularProgressIndicator(color: Colors.white)
                        : const Text('Sign & Return to Manager', style: TextStyle(fontWeight: FontWeight.w700)),
                  ),
                ),
              ],
            ),
          );
        },
      ),
    );
  }

  void _showAgreementDialog(TenantModel tenant) {
    if (tenant.legalDocUrl != null && tenant.legalDocUrl!.trim().isNotEmpty) {
      _viewAttachment(tenant);
      return;
    }

    showModalBottomSheet(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (ctx) {
        final rentFormatted = tenant.yearlyRent != null
            ? '₦${NumberFormat('#,###').format(tenant.yearlyRent)}'
            : '₦1,000,000';

        return Container(
          decoration: BoxDecoration(
            color: AppTheme.surfaceColor(ctx),
            borderRadius: const BorderRadius.only(
              topLeft: Radius.circular(28),
              topRight: Radius.circular(28),
            ),
          ),
          padding: const EdgeInsets.fromLTRB(24, 16, 24, 32),
          constraints: BoxConstraints(
            maxHeight: MediaQuery.of(context).size.height * 0.88,
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // Handle
              Center(
                child: Container(
                  width: 40,
                  height: 4,
                  margin: const EdgeInsets.only(bottom: 16),
                  decoration: BoxDecoration(
                    color: AppTheme.hairlineBorder(ctx),
                    borderRadius: BorderRadius.circular(2),
                  ),
                ),
              ),

              // Title Header
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Expanded(
                    child: Row(
                      children: [
                        Container(
                          width: 44,
                          height: 44,
                          decoration: BoxDecoration(
                            color: AppTheme.softTint(ctx, AppTheme.brandCobalt),
                            borderRadius: BorderRadius.circular(14),
                          ),
                          child: Icon(Icons.description_outlined, color: AppTheme.cobalt(ctx), size: 22),
                        ),
                        const SizedBox(width: 14),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                'Lease Agreement',
                                style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800, color: AppTheme.inkPrimary(ctx)),
                              ),
                              Text(
                                tenant.locationSubtitle,
                                style: TextStyle(fontSize: 12, color: AppTheme.inkSecondary(ctx)),
                                overflow: TextOverflow.ellipsis,
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                    decoration: BoxDecoration(
                      color: tenant.statusBackgroundColorFor(ctx),
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Text(
                      tenant.displayLeaseStatus,
                      style: TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                        color: tenant.statusTextColorFor(ctx),
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 16),

              Expanded(
                child: SingleChildScrollView(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      // Overview Summary Box
                      Container(
                        padding: const EdgeInsets.all(14),
                        decoration: BoxDecoration(
                          color: AppTheme.elevatedSurfaceColor(ctx),
                          borderRadius: BorderRadius.circular(14),
                          border: Border.all(color: AppTheme.hairlineBorder(ctx)),
                        ),
                        child: Column(
                          children: [
                            Row(
                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                              children: [
                                Text('Yearly Rent:', style: TextStyle(fontSize: 13, color: AppTheme.inkSecondary(ctx))),
                                Text(
                                  rentFormatted,
                                  style: TextStyle(fontSize: 14, fontWeight: FontWeight.w800, color: AppTheme.inkPrimary(ctx)),
                                ),
                              ],
                            ),
                            if (tenant.startDate != null) ...[
                              const SizedBox(height: 8),
                              Row(
                                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                children: [
                                  Text('Lease Period:', style: TextStyle(fontSize: 13, color: AppTheme.inkSecondary(ctx))),
                                  Text(
                                    '${tenant.startDate!.split('T').first} to ${tenant.endDate != null ? tenant.endDate!.split('T').first : 'Ongoing'}',
                                    style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: AppTheme.inkPrimary(ctx)),
                                  ),
                                ],
                              ),
                            ],
                          ],
                        ),
                      ),
                      const SizedBox(height: 16),

                      // Verified Tenant KYC Passport Photo
                      if (tenant.passportPhotoUrl != null && tenant.passportPhotoUrl!.isNotEmpty) ...[
                        Container(
                          padding: const EdgeInsets.all(14),
                          decoration: BoxDecoration(
                            color: AppTheme.statusBg(ctx, AppTheme.successColor),
                            borderRadius: BorderRadius.circular(14),
                            border: Border.all(color: AppTheme.statusBorder(ctx, AppTheme.successColor)),
                          ),
                          child: Row(
                            children: [
                              ClipRRect(
                                borderRadius: BorderRadius.circular(12),
                                child: SizedBox(
                                  width: 64,
                                  height: 64,
                                  child: _buildAvatarImage(tenant.passportPhotoUrl, tenant.name),
                                ),
                              ),
                              const SizedBox(width: 14),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Row(
                                      children: [
                                        Icon(Icons.verified_rounded, size: 16, color: AppTheme.successInk(ctx)),
                                        const SizedBox(width: 4),
                                        Text(
                                          'TENANT IDENTITY (KYC)',
                                          style: TextStyle(fontSize: 10, fontWeight: FontWeight.w800, color: AppTheme.successInk(ctx), letterSpacing: 0.5),
                                        ),
                                      ],
                                    ),
                                    const SizedBox(height: 2),
                                    Text(
                                      'Verified Passport Photograph',
                                      style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700, color: AppTheme.inkPrimary(ctx)),
                                    ),
                                    const SizedBox(height: 2),
                                    Text(
                                      'Uploaded by tenant during agreement signing',
                                      style: TextStyle(fontSize: 11, color: AppTheme.successInk(ctx)),
                                    ),
                                  ],
                                ),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(height: 16),
                      ],

                      if (tenant.legalDocUrl != null && tenant.legalDocUrl!.trim().isNotEmpty) ...[
                        _buildAttachedAgreementSection(tenant),
                      ] else ...[
                        // Tenancy Agreement Terms Document Text (only shown when no document file is attached)
                        Text(
                          'Tenancy Agreement Terms',
                          style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: AppTheme.inkPrimary(ctx)),
                        ),
                        const SizedBox(height: 8),
                        Container(
                          width: double.infinity,
                          padding: const EdgeInsets.all(14),
                          decoration: BoxDecoration(
                            color: AppTheme.elevatedSurfaceColor(ctx),
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(color: AppTheme.hairlineBorder(ctx)),
                          ),
                          child: Text(
                            (tenant.agreementText != null && tenant.agreementText!.trim().isNotEmpty)
                                ? tenant.agreementText!
                                : 'Standard lease agreement terms agreed by parties upon assignment.',
                            style: TextStyle(fontSize: 13, height: 1.5, color: AppTheme.inkPrimary(ctx)),
                          ),
                        ),
                        const SizedBox(height: 16),
                      ],

                      // Signatures Box
                      Text(
                        'Digital Signatures',
                        style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: AppTheme.inkPrimary(ctx)),
                      ),
                      const SizedBox(height: 8),
                      Row(
                        children: [
                          Expanded(
                            child: Container(
                              padding: const EdgeInsets.all(12),
                              decoration: BoxDecoration(
                                color: AppTheme.elevatedSurfaceColor(ctx),
                                borderRadius: BorderRadius.circular(12),
                                border: Border.all(color: AppTheme.hairlineBorder(ctx)),
                              ),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text('Manager Signature', style: TextStyle(fontSize: 11, color: AppTheme.inkSecondary(ctx))),
                                  const SizedBox(height: 6),
                                  Text(
                                    tenant.managerSignature ?? 'Authorized',
                                    style: TextStyle(fontSize: 15, fontStyle: FontStyle.italic, fontWeight: FontWeight.w600, color: AppTheme.inkPrimary(ctx)),
                                  ),
                                ],
                              ),
                            ),
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Container(
                              padding: const EdgeInsets.all(12),
                              decoration: BoxDecoration(
                                color: AppTheme.statusBg(
                                  ctx,
                                  tenant.signatureUrl != null ? AppTheme.successColor : AppTheme.warningColor,
                                ),
                                borderRadius: BorderRadius.circular(12),
                                border: Border.all(
                                  color: AppTheme.statusBorder(
                                    ctx,
                                    tenant.signatureUrl != null ? AppTheme.successColor : AppTheme.warningColor,
                                  ),
                                ),
                              ),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    'Tenant Signature',
                                    style: TextStyle(
                                      fontSize: 11,
                                      color: tenant.signatureUrl != null ? AppTheme.successInk(ctx) : AppTheme.warningInk(ctx),
                                    ),
                                  ),
                                  const SizedBox(height: 6),
                                  if (tenant.signatureUrl != null)
                                    Row(
                                      children: [
                                        Icon(Icons.check_circle_rounded, size: 16, color: AppTheme.successInk(ctx)),
                                        const SizedBox(width: 4),
                                        Expanded(
                                          child: Text(
                                            tenant.signatureUrl!.startsWith('http') ? 'Digitally Signed' : tenant.signatureUrl!,
                                            style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700, color: AppTheme.successInk(ctx)),
                                            overflow: TextOverflow.ellipsis,
                                          ),
                                        ),
                                      ],
                                    )
                                  else
                                    Row(
                                      children: [
                                        Icon(Icons.hourglass_top_rounded, size: 14, color: AppTheme.warningInk(ctx)),
                                        const SizedBox(width: 4),
                                        Text(
                                          'Pending Signature',
                                          style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: AppTheme.warningInk(ctx)),
                                        ),
                                      ],
                                    ),
                                ],
                              ),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 20),
                    ],
                  ),
                ),
              ),

              const SizedBox(height: 12),
              SizedBox(
                width: double.infinity,
                height: 46,
                child: ElevatedButton(
                  onPressed: () => Navigator.pop(ctx),
                  style: ElevatedButton.styleFrom(
                    backgroundColor: AppTheme.brandCobalt,
                    foregroundColor: Colors.white,
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                  ),
                  child: const Text('Close', style: TextStyle(fontWeight: FontWeight.w700)),
                ),
              ),
            ],
          ),
        );
      },
    );
  }

  Future<void> _confirmSendLegalToTenant(BuildContext context, TenantModel tenant) async {
    final workspaceId = ref.read(activeWorkspaceIdProvider);
    final leaseId = tenant.leaseId;
    if (workspaceId == null || leaseId == null) return;

    final isForwardToTenant = tenant.leaseStatus == 'LANDLORD_SIGNED';

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(
          isForwardToTenant
              ? 'Send Legal Agreement to Tenant?'
              : 'Send Legal Agreement to Landlord?',
        ),
        content: Text(
          isForwardToTenant
              ? 'The landlord has signed this agreement. Send it to ${tenant.name} for their digital signature?'
              : 'Send the legal-drafted agreement to the landlord first to sign? Once the landlord signs, it will return to you to send to ${tenant.name}.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: const Text('Cancel'),
          ),
          ElevatedButton(
            onPressed: () => Navigator.pop(dialogContext, true),
            child: Text(isForwardToTenant ? 'Send to Tenant' : 'Send to Landlord'),
          ),
        ],
      ),
    );

    if (confirmed != true) return;

    try {
      await ref
          .read(tenantsRepositoryProvider)
          .sendLegalAgreementToTenant(workspaceId, tenant.id, leaseId);
      ref.invalidate(tenantsProvider);
      if (mounted) {
        ScaffoldMessenger.of(this.context).showSnackBar(
          SnackBar(
            content: Text(
              isForwardToTenant
                  ? 'Legal agreement sent to tenant for signature!'
                  : 'Legal agreement sent to landlord for signature!',
            ),
            behavior: SnackBarBehavior.floating,
          ),
        );
      }
    } catch (e) {
      if (mounted) {
        final msg = e.toString().replaceFirst('Exception: ', '');
        ScaffoldMessenger.of(this.context).showSnackBar(
          SnackBar(
            content: Text('Failed: $msg'),
            backgroundColor: const Color(0xFFDC2626),
            behavior: SnackBarBehavior.floating,
          ),
        );
      }
    }
  }

  Future<void> _confirmCancelLegalRequest(BuildContext context, TenantModel tenant) async {
    final workspaceId = ref.read(activeWorkspaceIdProvider);
    final leaseId = tenant.leaseId;
    if (workspaceId == null || leaseId == null) return;

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('Cancel Legal Drafting Request?'),
        content: Text(
          'Cancel the pending legal drafting request for ${tenant.name}? This will unblock the tenant so you can assign a new lease.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: const Text('Keep Request'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, true),
            style: TextButton.styleFrom(foregroundColor: const Color(0xFFDC2626)),
            child: const Text('Cancel Request'),
          ),
        ],
      ),
    );

    if (confirmed != true) return;

    try {
      await ref
          .read(tenantsRepositoryProvider)
          .cancelLegalLeaseRequest(workspaceId, tenant.id, leaseId);
      ref.invalidate(tenantsProvider);
      if (mounted) {
        ScaffoldMessenger.of(this.context).showSnackBar(
          const SnackBar(
            content: Text('Pending legal drafting request cancelled.'),
            behavior: SnackBarBehavior.floating,
          ),
        );
      }
    } catch (e) {
      if (mounted) {
        final msg = e.toString().replaceFirst('Exception: ', '');
        ScaffoldMessenger.of(this.context).showSnackBar(
          SnackBar(
            content: Text('Failed: $msg'),
            backgroundColor: const Color(0xFFDC2626),
            behavior: SnackBarBehavior.floating,
          ),
        );
      }
    }
  }

  void _showUploadAgreementSheet(BuildContext context, TenantModel tenant) {
    final picker = ImagePicker();
    String? pickedBase64;
    String? pickedFileName;
    bool isSubmitting = false;

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSheetState) {
          return Container(
            decoration: BoxDecoration(
              color: AppTheme.surfaceColor(ctx),
              borderRadius: const BorderRadius.only(
                topLeft: Radius.circular(28),
                topRight: Radius.circular(28),
              ),
            ),
            padding: EdgeInsets.fromLTRB(
              24,
              16,
              24,
              MediaQuery.of(ctx).viewInsets.bottom + 32,
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Center(
                  child: Container(
                    width: 40,
                    height: 4,
                    margin: const EdgeInsets.only(bottom: 20),
                    decoration: BoxDecoration(
                      color: AppTheme.hairlineBorder(ctx),
                      borderRadius: BorderRadius.circular(2),
                    ),
                  ),
                ),
                Row(
                  children: [
                    Container(
                      width: 44,
                      height: 44,
                      decoration: BoxDecoration(
                        color: AppTheme.softTint(ctx, AppTheme.brandCobalt),
                        borderRadius: BorderRadius.circular(14),
                      ),
                      child: Icon(Icons.cloud_upload_outlined, color: AppTheme.cobalt(ctx), size: 24),
                    ),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'Upload Final Agreement',
                            style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800, color: AppTheme.inkPrimary(ctx)),
                          ),
                          Text(
                            'Tenant: ${tenant.name} (${tenant.locationSubtitle})',
                            style: TextStyle(fontSize: 12, color: AppTheme.inkSecondary(ctx)),
                            overflow: TextOverflow.ellipsis,
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 14),
                Text(
                  'Upload the completed legal tenancy agreement document. Once submitted, the agreement will be sent directly to the tenant to digitally sign and verify with their passport photograph.',
                  style: TextStyle(fontSize: 13, height: 1.4, color: AppTheme.inkSecondary(ctx)),
                ),
                const SizedBox(height: 20),
                if (pickedBase64 != null)
                  Container(
                    padding: const EdgeInsets.all(14),
                    decoration: BoxDecoration(
                      color: AppTheme.statusBg(ctx, AppTheme.successColor),
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(color: AppTheme.statusBorder(ctx, AppTheme.successColor)),
                    ),
                    child: Row(
                      children: [
                        Icon(Icons.check_circle_rounded, color: AppTheme.successInk(ctx), size: 24),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                pickedFileName ?? 'Document Selected',
                                style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700, color: AppTheme.successInk(ctx)),
                                overflow: TextOverflow.ellipsis,
                              ),
                              const SizedBox(height: 2),
                              Text(
                                'Ready to submit to tenant',
                                style: TextStyle(fontSize: 11, color: AppTheme.successInk(ctx)),
                              ),
                            ],
                          ),
                        ),
                        IconButton(
                          icon: Icon(Icons.close_rounded, color: AppTheme.dangerInk(ctx)),
                          onPressed: () {
                            setSheetState(() {
                              pickedBase64 = null;
                              pickedFileName = null;
                            });
                          },
                        ),
                      ],
                    ),
                  )
                else
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.symmetric(vertical: 24, horizontal: 16),
                    decoration: BoxDecoration(
                      color: AppTheme.elevatedSurfaceColor(ctx),
                      borderRadius: BorderRadius.circular(16),
                      border: Border.all(color: AppTheme.hairlineBorder(ctx)),
                    ),
                    child: Column(
                      children: [
                        Icon(Icons.file_upload_outlined, size: 36, color: AppTheme.inkSecondary(ctx)),
                        const SizedBox(height: 10),
                        Text(
                          'Choose Document or Photo',
                          style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: AppTheme.inkPrimary(ctx)),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          'Supports PDF or clear photo of document',
                          style: TextStyle(fontSize: 12, color: AppTheme.inkSecondary(ctx)),
                        ),
                        const SizedBox(height: 16),
                        Row(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            OutlinedButton.icon(
                              onPressed: () async {
                                final file = await LifecycleService.wrapSystemPicker(
                                  () => picker.pickImage(source: ImageSource.gallery, imageQuality: 85),
                                );
                                if (file != null) {
                                  final bytes = await file.readAsBytes();
                                  setSheetState(() {
                                    pickedBase64 = 'data:image/jpeg;base64,${base64Encode(bytes)}';
                                    pickedFileName = file.name;
                                  });
                                }
                              },
                              icon: const Icon(Icons.photo_library_outlined, size: 16),
                              label: const Text('Choose File'),
                              style: OutlinedButton.styleFrom(
                                foregroundColor: AppTheme.cobalt(ctx),
                                side: BorderSide(color: AppTheme.statusBorder(ctx, AppTheme.brandCobalt)),
                                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                              ),
                            ),
                            const SizedBox(width: 12),
                            OutlinedButton.icon(
                              onPressed: () async {
                                final file = await LifecycleService.wrapSystemPicker(
                                  () => picker.pickImage(source: ImageSource.camera, imageQuality: 85),
                                );
                                if (file != null) {
                                  final bytes = await file.readAsBytes();
                                  setSheetState(() {
                                    pickedBase64 = 'data:image/jpeg;base64,${base64Encode(bytes)}';
                                    pickedFileName = file.name;
                                  });
                                }
                              },
                              icon: const Icon(Icons.camera_alt_outlined, size: 16),
                              label: const Text('Take Photo'),
                              style: OutlinedButton.styleFrom(
                                foregroundColor: AppTheme.inkPrimary(ctx),
                                side: BorderSide(color: AppTheme.hairlineBorder(ctx)),
                                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                const SizedBox(height: 24),
                SizedBox(
                  width: double.infinity,
                  height: 48,
                  child: ElevatedButton(
                    onPressed: (pickedBase64 == null || isSubmitting)
                        ? null
                        : () async {
                            setSheetState(() => isSubmitting = true);
                            final authState = ref.read(authStateProvider);
                            final user = authState.valueOrNull;
                            if (user == null || tenant.leaseId == null) return;
                            final managerWorkspace = user.workspaces.firstWhere(
                              (m) => m.role == 'LANDLORD' || m.role == 'PROPERTY_MANAGER',
                            );

                            try {
                              await ref.read(tenantsRepositoryProvider).uploadLegalDocument(
                                    managerWorkspace.workspaceId,
                                    tenant.id,
                                    tenant.leaseId!,
                                    legalDocUrl: pickedBase64!,
                                  );

                              ref.invalidate(tenantsProvider);
                              if (ctx.mounted) {
                                Navigator.pop(ctx);
                              }
                              if (mounted) {
                                ScaffoldMessenger.of(context).showSnackBar(
                                  SnackBar(
                                    content: Text('Legal agreement uploaded! Notification sent to ${tenant.name} to sign.'),
                                    backgroundColor: const Color(0xFF16A34A),
                                    behavior: SnackBarBehavior.floating,
                                  ),
                                );
                              }
                            } catch (e) {
                              setSheetState(() => isSubmitting = false);
                              if (mounted) {
                                ScaffoldMessenger.of(context).showSnackBar(
                                  SnackBar(
                                    content: Text('Failed to upload agreement: $e'),
                                    backgroundColor: const Color(0xFFEF4444),
                                    behavior: SnackBarBehavior.floating,
                                  ),
                                );
                              }
                            }
                          },
                    style: ElevatedButton.styleFrom(
                      backgroundColor: AppTheme.brandCobalt,
                      foregroundColor: Colors.white,
                      disabledBackgroundColor: const Color(0xFF94A3B8),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                    ),
                    child: isSubmitting
                        ? const SizedBox(
                            width: 20,
                            height: 20,
                            child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                          )
                        : const Text(
                            'Submit Agreement',
                            style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700),
                          ),
                  ),
                ),
              ],
            ),
          );
        },
      ),
    );
  }

  Future<void> _resendAgreement(TenantModel tenant) async {
    final authState = ref.read(authStateProvider);
    final user = authState.valueOrNull;
    if (user == null || tenant.leaseId == null) return;

    final managerWorkspace = user.workspaces.firstWhere(
      (m) => m.role == 'LANDLORD' || m.role == 'PROPERTY_MANAGER',
    );

    try {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Sending lease agreement email to ${tenant.email}...')),
      );

      await ref.read(tenantsRepositoryProvider).resendLeaseAgreement(
            managerWorkspace.workspaceId,
            tenant.id,
            tenant.leaseId!,
          );

      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Agreement email successfully delivered to ${tenant.email}!')),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to resend agreement: $e')),
        );
      }
    }
  }

  Future<void> _resendInvite(TenantModel tenant) async {
    final authState = ref.read(authStateProvider);
    final user = authState.valueOrNull;
    if (user == null) return;

    final managerWorkspace = user.workspaces.firstWhere(
      (m) => m.role == 'LANDLORD' || m.role == 'PROPERTY_MANAGER',
    );

    try {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Resending credentials to ${tenant.email}...')),
      );

      final newPass = await ref.read(tenantsRepositoryProvider).resendTenantInvite(
            managerWorkspace.workspaceId,
            tenant.id,
          );

      ref.invalidate(tenantsProvider);

      if (mounted) {
        showDialog(
          context: context,
          builder: (ctx) => AlertDialog(
            title: const Text('Credentials Resent'),
            content: Text(
              'A new temporary password was generated and sent to ${tenant.email}.\n\n'
              'Temporary Password: ${newPass ?? "Sent via email"}',
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx),
                child: const Text('Done'),
              ),
            ],
          ),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to resend credentials: $e')),
        );
      }
    }
  }

  void _showPaymentSettingsSheet(BuildContext context, TenantModel tenant) {
    final globalPartialAsync = ref.read(workspacePartialPaymentsProvider);
    final isGlobalEnabled = globalPartialAsync.valueOrNull ?? true;

    showModalBottomSheet(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (ctx) {
        bool localValue = isGlobalEnabled || tenant.allowPartialPayments == true;
        return StatefulBuilder(
          builder: (ctx, setSheetState) {
            return Container(
              decoration: BoxDecoration(
                color: AppTheme.surfaceColor(ctx),
                borderRadius: const BorderRadius.only(
                  topLeft: Radius.circular(28),
                  topRight: Radius.circular(28),
                ),
              ),
              padding: const EdgeInsets.fromLTRB(24, 16, 24, 32),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  // Handle
                  Center(
                    child: Container(
                      width: 40,
                      height: 4,
                      margin: const EdgeInsets.only(bottom: 20),
                      decoration: BoxDecoration(
                        color: AppTheme.hairlineBorder(ctx),
                        borderRadius: BorderRadius.circular(2),
                      ),
                    ),
                  ),
                  // Title
                  Row(
                    children: [
                      Container(
                        width: 44,
                        height: 44,
                        decoration: BoxDecoration(
                          color: AppTheme.softTint(ctx, AppTheme.brandCobalt),
                          borderRadius: BorderRadius.circular(14),
                        ),
                        child: Icon(Icons.shield_outlined, color: AppTheme.cobalt(ctx), size: 22),
                      ),
                      const SizedBox(width: 14),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'Payment Settings',
                              style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800, color: AppTheme.inkPrimary(ctx)),
                            ),
                            Text(
                              tenant.name,
                              style: TextStyle(fontSize: 13, color: AppTheme.inkSecondary(ctx)),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 24),

                  // Partial Payment Toggle
                  Container(
                    padding: const EdgeInsets.all(16),
                    decoration: BoxDecoration(
                      color: AppTheme.elevatedSurfaceColor(ctx),
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(color: AppTheme.hairlineBorder(ctx)),
                    ),
                    child: Row(
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                'Allow Partial Payments',
                                style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: AppTheme.inkPrimary(ctx)),
                              ),
                              const SizedBox(height: 4),
                              Text(
                                isGlobalEnabled
                                    ? 'Inherited from workspace settings (globally enabled).'
                                    : 'Override workspace settings for this tenant.',
                                style: TextStyle(fontSize: 12, color: AppTheme.inkSecondary(ctx)),
                              ),
                            ],
                          ),
                        ),
                        Switch.adaptive(
                          value: localValue,
                          onChanged: isGlobalEnabled
                              ? null
                              : (val) {
                                  setSheetState(() => localValue = val);
                                },
                          activeColor: AppTheme.cobalt(ctx),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 24),

                  // Save Button
                  SizedBox(
                    width: double.infinity,
                    height: 52,
                    child: ElevatedButton(
                      onPressed: isGlobalEnabled
                          ? null
                          : () async {
                              await _toggleTenantPartialPayments(tenant, localValue);
                              if (ctx.mounted) Navigator.of(ctx).pop();
                            },
                      style: ElevatedButton.styleFrom(
                        backgroundColor: AppTheme.brandCobalt,
                        foregroundColor: Colors.white,
                        elevation: 0,
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                        disabledBackgroundColor: AppTheme.isDark(ctx)
                            ? AppTheme.darkSurfaceElevated
                            : const Color(0xFFCBD5E1),
                        disabledForegroundColor: AppTheme.inkSecondary(ctx),
                      ),
                      child: const Row(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          Icon(Icons.save_rounded, size: 18),
                          SizedBox(width: 8),
                          Text('Save Settings', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
            );
          },
        );
      },
    );
  }

  void _showEndTenancyDialog(BuildContext context, TenantModel tenant) {
    String selectedReason = 'VOLUNTARY';
    final reasons = ['VOLUNTARY', 'EVICTION', 'LEASE_EXPIRED', 'OTHER'];

    showModalBottomSheet(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (ctx) {
        return StatefulBuilder(
          builder: (ctx, setSheetState) {
            return Container(
              decoration: BoxDecoration(
                color: AppTheme.surfaceColor(ctx),
                borderRadius: const BorderRadius.only(
                  topLeft: Radius.circular(28),
                  topRight: Radius.circular(28),
                ),
              ),
              padding: const EdgeInsets.fromLTRB(24, 16, 24, 32),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  // Handle
                  Center(
                    child: Container(
                      width: 40,
                      height: 4,
                      margin: const EdgeInsets.only(bottom: 20),
                      decoration: BoxDecoration(
                        color: AppTheme.hairlineBorder(ctx),
                        borderRadius: BorderRadius.circular(2),
                      ),
                    ),
                  ),
                  Text(
                    'End Tenancy',
                    style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800, color: AppTheme.inkPrimary(ctx)),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    'End tenancy for ${tenant.name}',
                    style: TextStyle(fontSize: 14, color: AppTheme.inkSecondary(ctx)),
                  ),
                  const SizedBox(height: 20),
                  Text(
                    'Select Reason',
                    style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700, color: AppTheme.inkSecondary(ctx)),
                  ),
                  const SizedBox(height: 10),
                  ...reasons.map((reason) => GestureDetector(
                        onTap: () => setSheetState(() => selectedReason = reason),
                        child: Container(
                          margin: const EdgeInsets.only(bottom: 8),
                          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
                          decoration: BoxDecoration(
                            color: selectedReason == reason
                                ? AppTheme.statusBg(ctx, AppTheme.brandCobalt)
                                : AppTheme.elevatedSurfaceColor(ctx),
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(
                              color: selectedReason == reason
                                  ? AppTheme.cobalt(ctx)
                                  : AppTheme.hairlineBorder(ctx),
                              width: selectedReason == reason ? 1.5 : 1,
                            ),
                          ),
                          child: Row(
                            children: [
                              Icon(
                                selectedReason == reason
                                    ? Icons.radio_button_checked_rounded
                                    : Icons.radio_button_off_rounded,
                                color: selectedReason == reason
                                    ? AppTheme.cobalt(ctx)
                                    : AppTheme.inkSecondary(ctx),
                                size: 20,
                              ),
                              const SizedBox(width: 12),
                              Text(
                                reason.replaceAll('_', ' '),
                                style: TextStyle(
                                  fontSize: 14,
                                  fontWeight: selectedReason == reason ? FontWeight.w700 : FontWeight.w500,
                                  color: AppTheme.inkPrimary(ctx),
                                ),
                              ),
                            ],
                          ),
                        ),
                      )),
                  const SizedBox(height: 16),
                  SizedBox(
                    width: double.infinity,
                    height: 52,
                    child: ElevatedButton(
                      onPressed: () async {
                        Navigator.of(ctx).pop();
                        await _performEndTenancy(tenant, selectedReason);
                      },
                      style: ElevatedButton.styleFrom(
                        backgroundColor: const Color(0xFFEF4444),
                        foregroundColor: Colors.white,
                        elevation: 0,
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                      ),
                      child: const Text(
                        'End Tenancy',
                        style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
                      ),
                    ),
                  ),
                ],
              ),
            );
          },
        );
      },
    );
  }

  Future<void> _performEndTenancy(TenantModel tenant, String reason) async {
    final workspaceId = ref.read(activeWorkspaceIdProvider);
    if (workspaceId == null) return;

    if (tenant.leaseId == null) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Cannot end tenancy: No lease record found for this tenant.'),
            behavior: SnackBarBehavior.floating,
            backgroundColor: Color(0xFFEF4444),
          ),
        );
      }
      return;
    }

    final repository = ref.read(tenantsRepositoryProvider);
    try {
      await repository.endTenancy(
        workspaceId,
        tenant.id,
        leaseId: tenant.leaseId!,
        reason: reason,
      );
      ref.invalidate(tenantsProvider);
      ref.invalidate(expiryPipelineProvider);
      ref.invalidate(landlordStatsProvider);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Tenancy ended successfully. You can now assign a new unit or lease.'),
            behavior: SnackBarBehavior.floating,
          ),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Failed: ${e.toString().replaceFirst("Exception: ", "")}'),
            behavior: SnackBarBehavior.floating,
            backgroundColor: const Color(0xFFEF4444),
          ),
        );
      }
    }
  }

  void _showDeleteDialog(BuildContext context, TenantModel tenant) {
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
        title: const Text(
          'Delete Tenant',
          style: TextStyle(fontWeight: FontWeight.w800, fontSize: 18),
        ),
        content: Text(
          'Are you sure you want to permanently delete ${tenant.name}? This will remove their account and active leases.\n\nNote: If this tenant has payment history, deletion will be blocked — please end their tenancy instead to preserve financial records.',
          style: TextStyle(fontSize: 14, color: AppTheme.inkSecondary(ctx)),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: const Text('Cancel', style: TextStyle(fontWeight: FontWeight.w600)),
          ),
          TextButton(
            onPressed: () async {
              Navigator.of(ctx).pop();
              await _performDelete(tenant);
            },
            child: const Text(
              'Delete',
              style: TextStyle(color: Color(0xFFEF4444), fontWeight: FontWeight.w700),
            ),
          ),
        ],
      ),
    );
  }

  Future<void> _performDelete(TenantModel tenant) async {

    final workspaceId = ref.read(activeWorkspaceIdProvider);
    if (workspaceId == null) return;

    final repository = ref.read(tenantsRepositoryProvider);
    try {
      await repository.deleteTenant(workspaceId, tenant.id);
      ref.invalidate(tenantsProvider);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Tenant removed successfully'),
            behavior: SnackBarBehavior.floating,
          ),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Failed: ${e.toString().replaceFirst("Exception: ", "")}'),
            behavior: SnackBarBehavior.floating,
            backgroundColor: const Color(0xFFEF4444),
          ),
        );
      }
    }
  }

  Future<void> _toggleTenantPartialPayments(TenantModel tenant, bool value) async {

    final workspaceId = ref.read(activeWorkspaceIdProvider);
    if (workspaceId == null) return;

    final repository = ref.read(tenantsRepositoryProvider);
    try {
      await repository.updateTenant(
        workspaceId,
        tenant.id,
        name: tenant.name,
        email: tenant.email,
        phone: tenant.phone,
        allowPartialPayments: value,
      );
      ref.invalidate(tenantsProvider);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Partial payments for ${tenant.name} ${value ? 'enabled' : 'disabled'}'),
            behavior: SnackBarBehavior.floating,
            duration: const Duration(seconds: 2),
          ),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Failed: ${e.toString().replaceFirst("Exception: ", "")}'),
            behavior: SnackBarBehavior.floating,
            backgroundColor: const Color(0xFFEF4444),
          ),
        );
      }
    }
  }

  Widget _buildAttachedAgreementSection(TenantModel tenant) {
    final rawUrl = tenant.legalDocUrl!.trim();
    final lower = rawUrl.split('?').first.toLowerCase();
    final isImage = rawUrl.startsWith('data:image/') ||
        lower.endsWith('.jpg') ||
        lower.endsWith('.jpeg') ||
        lower.endsWith('.png') ||
        lower.endsWith('.webp');
    final isPdf = rawUrl.startsWith('data:application/pdf') || lower.endsWith('.pdf');
    final isWord = lower.endsWith('.doc') ||
        lower.endsWith('.docx') ||
        rawUrl.contains('msword') ||
        rawUrl.contains('wordprocessingml');

    final formatLabel = isImage
        ? 'Image Agreement'
        : isPdf
            ? 'PDF Agreement Document'
            : isWord
                ? 'Word Agreement Document'
                : 'Attached Agreement Document';

    final IconData formatIcon = isImage
        ? Icons.image_outlined
        : isPdf
            ? Icons.picture_as_pdf_rounded
            : Icons.description_outlined;

    final Color iconColor = isPdf
        ? const Color(0xFFDC2626)
        : isWord
            ? AppTheme.brandCobalt
            : const Color(0xFF0F766E);

    Widget? imagePreview;
    if (isImage) {
      if (rawUrl.startsWith('data:image/')) {
        try {
          final commaIdx = rawUrl.indexOf(',');
          if (commaIdx != -1) {
            final bytes = base64Decode(rawUrl.substring(commaIdx + 1));
            imagePreview = Image.memory(bytes, fit: BoxFit.contain);
          }
        } catch (_) {}
      } else if (rawUrl.startsWith('http')) {
        imagePreview = Image.network(
          rawUrl,
          fit: BoxFit.contain,
          errorBuilder: (_, __, ___) => Padding(
            padding: const EdgeInsets.all(24),
            child: Text('Unable to load image preview', style: TextStyle(color: AppTheme.inkSecondary(context))),
          ),
        );
      }
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          formatLabel,
          style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: AppTheme.inkPrimary(context)),
        ),
        const SizedBox(height: 8),
        if (imagePreview != null)
          Container(
            width: double.infinity,
            constraints: const BoxConstraints(maxHeight: 320),
            decoration: BoxDecoration(
              color: AppTheme.elevatedSurfaceColor(context),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: AppTheme.hairlineBorder(context)),
            ),
            child: ClipRRect(
              borderRadius: BorderRadius.circular(12),
              child: InteractiveViewer(child: imagePreview),
            ),
          )
        else
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: AppTheme.elevatedSurfaceColor(context),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: AppTheme.hairlineBorder(context)),
            ),
            child: Row(
              children: [
                Icon(formatIcon, color: iconColor, size: 28),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(
                    isPdf
                        ? 'Official PDF agreement document attached. Tap below to preview or download.'
                        : isWord
                            ? 'Word agreement document attached. Tap below to preview or download.'
                            : 'Agreement document attached. Tap below to preview or download.',
                    style: TextStyle(fontSize: 12, color: AppTheme.inkSecondary(context), height: 1.4),
                  ),
                ),
              ],
            ),
          ),
        if (rawUrl.startsWith('http')) ...[
          const SizedBox(height: 10),
          SizedBox(
            width: double.infinity,
            child: OutlinedButton.icon(
              icon: Icon(formatIcon, color: iconColor, size: 18),
              label: Text(isImage ? 'Open / Download Image' : 'Open / Download $formatLabel'),
              onPressed: () => _viewAttachment(tenant),
              style: OutlinedButton.styleFrom(
                padding: const EdgeInsets.symmetric(vertical: 12),
                side: BorderSide(color: AppTheme.hairlineBorder(context)),
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
              ),
            ),
          ),
        ],
        const SizedBox(height: 16),
      ],
    );
  }

  void _viewAttachment(TenantModel tenant) async {
    final raw = tenant.legalDocUrl?.trim();
    if (raw == null || raw.isEmpty) return;

    final lower = raw.split('?').first.toLowerCase();
    final isPdf = raw.startsWith('data:application/pdf') || lower.endsWith('.pdf');
    final isImage = raw.startsWith('data:image/') ||
        lower.endsWith('.jpg') ||
        lower.endsWith('.jpeg') ||
        lower.endsWith('.png') ||
        lower.endsWith('.webp');

    if ((isPdf || isImage) && mounted) {
      Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (viewerContext) => Scaffold(
            backgroundColor: const Color(0xFF09090B),
            appBar: AppBar(
              leading: IconButton(
                icon: const Icon(Icons.arrow_back_rounded, color: Colors.white),
                tooltip: 'Back',
                onPressed: () => Navigator.of(viewerContext).pop(),
              ),
              title: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    tenant.locationSubtitle.isNotEmpty
                        ? '${tenant.locationSubtitle} — Lease Agreement'
                        : 'Lease Agreement',
                    style: const TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w700,
                      color: Colors.white,
                    ),
                    overflow: TextOverflow.ellipsis,
                  ),
                  Text(
                    tenant.displayLeaseStatus,
                    style: const TextStyle(fontSize: 11, color: Color(0xFFA1A1AA)),
                  ),
                ],
              ),
              backgroundColor: const Color(0xFF09090B),
              foregroundColor: Colors.white,
              iconTheme: const IconThemeData(color: Colors.white),
              actionsIconTheme: const IconThemeData(color: Colors.white),
              elevation: 0,
              actions: [
                if (raw.startsWith('http'))
                  IconButton(
                    icon: const Icon(Icons.download_rounded, color: Colors.white),
                    tooltip: 'Download / Open Externally',
                    onPressed: () async {
                      final signed = await resolveSignedAssetUrl(raw);
                      final uri = Uri.parse(signed);
                      if (await canLaunchUrl(uri)) {
                        await launchUrl(uri, mode: LaunchMode.externalApplication);
                      }
                    },
                  ),
              ],
            ),
            body: isPdf
                ? PdfPreview(
                    canChangePageFormat: false,
                    canChangeOrientation: false,
                    canDebug: false,
                    pdfPreviewPageDecoration: const BoxDecoration(color: Colors.white),
                    build: (_) async {
                      if (raw.startsWith('data:application/pdf')) {
                        final commaIdx = raw.indexOf(',');
                        return base64Decode(commaIdx != -1 ? raw.substring(commaIdx + 1) : raw);
                      }
                      final signed = await resolveSignedAssetUrl(raw);
                      final res = await Dio().get<List<int>>(
                        signed,
                        options: Options(responseType: ResponseType.bytes),
                      );
                      return Uint8List.fromList(res.data ?? const []);
                    },
                  )
                : Center(
                    child: InteractiveViewer(
                      minScale: 0.5,
                      maxScale: 4.0,
                      child: raw.startsWith('data:image/')
                          ? Image.memory(
                              base64Decode(raw.contains(',') ? raw.split(',').last : raw),
                              fit: BoxFit.contain,
                            )
                          : Image.network(
                              raw,
                              fit: BoxFit.contain,
                              errorBuilder: (_, __, ___) => const Text(
                                'Unable to load agreement image',
                                style: TextStyle(color: Colors.white70),
                              ),
                            ),
                    ),
                  ),
          ),
        ),
      );
      return;
    }

    if (raw.startsWith('http')) {
      final signed = await resolveSignedAssetUrl(raw);
      final uri = Uri.parse(signed);
      if (await canLaunchUrl(uri)) {
        await launchUrl(uri, mode: LaunchMode.externalApplication);
      }
    } else if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Document preview is not available for this file format'),
          behavior: SnackBarBehavior.floating,
        ),
      );
    }
  }

  Widget _buildAvatarImage(String? url, String name) {
    if (url != null && url.isNotEmpty) {
      if (url.startsWith('data:image')) {
        try {
          final commaIndex = url.indexOf(',');
          final base64Str = commaIndex != -1 ? url.substring(commaIndex + 1) : url;
          final bytes = base64Decode(base64Str);
          return Image.memory(bytes, fit: BoxFit.cover);
        } catch (_) {}
      } else if (url.startsWith('http')) {
        return Image.network(
          url,
          fit: BoxFit.cover,
          errorBuilder: (context, error, stackTrace) => _buildAvatarFallback(name),
        );
      }
    }
    return _buildAvatarFallback(name);
  }

  Widget _buildAvatarFallback(String name) {
    final initials = name.isNotEmpty ? name.substring(0, 1).toUpperCase() : 'T';
    return Container(
      color: AppTheme.brandCobalt,
      alignment: Alignment.center,
      child: Text(
        initials,
        style: const TextStyle(
          fontSize: 22,
          fontWeight: FontWeight.w800,
          color: Colors.white,
        ),
      ),
    );
  }

  Widget _buildEmptyState() {
    return Container(
      padding: const EdgeInsets.symmetric(vertical: 40),
      alignment: Alignment.center,
      child: Column(
        children: [
          Icon(Icons.people_outline_rounded, size: 48, color: AppTheme.inkSecondary(context)),
          const SizedBox(height: 12),
          Text(
            'No tenants found',
            style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600, color: AppTheme.inkPrimary(context)),
          ),
          const SizedBox(height: 8),
          Text(
            'Get started by adding your first tenant',
            style: TextStyle(fontSize: 13, color: AppTheme.inkSecondary(context)),
          ),
        ],
      ),
    );
  }

  void _makePhoneCall(String phoneNumber) async {
    final Uri url = Uri.parse('tel:$phoneNumber');
    if (await canLaunchUrl(url)) {
      await launchUrl(url);
    } else {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Calling $phoneNumber')),
        );
      }
    }
  }

  void _sendMessage(String phoneNumber) async {
    final Uri url = Uri.parse('sms:$phoneNumber');
    if (await canLaunchUrl(url)) {
      await launchUrl(url);
    } else {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Messaging $phoneNumber')),
        );
      }
    }
  }

}
