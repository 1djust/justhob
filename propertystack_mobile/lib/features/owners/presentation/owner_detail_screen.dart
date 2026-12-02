import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';
import '../../../../core/utils/nigerian_banks.dart';
import '../domain/owner_model.dart';
import 'bank_change_requests_notifier.dart';
import 'owners_notifier.dart';

class OwnerDetailScreen extends ConsumerStatefulWidget {
  final OwnerModel owner;

  const OwnerDetailScreen({super.key, required this.owner});

  @override
  ConsumerState<OwnerDetailScreen> createState() => _OwnerDetailScreenState();
}

class _OwnerDetailScreenState extends ConsumerState<OwnerDetailScreen> {
  late OwnerModel _owner;
  bool _isResending = false;
  bool _isCancellingPending = false;
  int _cooldownSeconds = 0;
  Timer? _cooldownTimer;

  @override
  void initState() {
    super.initState();
    _owner = widget.owner;
  }

  @override
  void dispose() {
    _cooldownTimer?.cancel();
    super.dispose();
  }

  void _startCooldown() {
    setState(() => _cooldownSeconds = 60);
    _cooldownTimer?.cancel();
    _cooldownTimer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted) {
        timer.cancel();
        return;
      }
      if (_cooldownSeconds <= 1) {
        timer.cancel();
        setState(() => _cooldownSeconds = 0);
      } else {
        setState(() => _cooldownSeconds--);
      }
    });
  }

  Future<void> _handleResendInvite(OwnerModel owner) async {
    if (_isResending || _cooldownSeconds > 0) return;

    setState(() => _isResending = true);
    try {
      final res =
          await ref.read(ownersProvider.notifier).resendInvite(owner.id);
      if (mounted) {
        _startCooldown();
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              res['message']?.toString() ??
                  'Invitation email resent successfully to ${owner.email}!',
            ),
            backgroundColor: const Color(0xFF16A34A),
          ),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              'Failed to resend invitation: ${e.toString().replaceFirst("Exception: ", "")}',
            ),
            backgroundColor: const Color(0xFFDC2626),
          ),
        );
      }
    } finally {
      if (mounted) {
        setState(() => _isResending = false);
      }
    }
  }

  Future<void> _handleCancelPendingBankChange(OwnerModel owner) async {
    final pending = owner.pendingBankChange;
    if (pending == null || _isCancellingPending) return;

    setState(() => _isCancellingPending = true);
    final messenger = ScaffoldMessenger.of(context);
    try {
      await ref.read(bankChangeRequestsProvider.notifier).cancel(pending.id);
      await ref.read(ownersProvider.notifier).loadOwners();
      if (!mounted) return;
      setState(() {
        _owner = owner.copyWith(clearPendingBankChange: true);
      });
      messenger.showSnackBar(
        const SnackBar(
          content: Text('Pending bank account change request cancelled.'),
          backgroundColor: Color(0xFF16A34A),
        ),
      );
    } catch (e) {
      if (!mounted) return;
      messenger.showSnackBar(
        SnackBar(
          content: Text(e.toString().replaceFirst('Exception: ', '')),
          backgroundColor: const Color(0xFFDC2626),
        ),
      );
    } finally {
      if (mounted) {
        setState(() => _isCancellingPending = false);
      }
    }
  }

  Future<void> _showEditProfileModal(OwnerModel owner) async {
    final updated = await showModalBottomSheet<OwnerModel>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (_) => _EditOwnerProfileSheet(owner: owner),
    );
    if (updated != null && mounted) {
      setState(() => _owner = updated);
    }
  }

  Future<void> _showBankAccountModal(OwnerModel owner) async {
    final updated = await showModalBottomSheet<OwnerModel>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (_) => _RentBankAccountSheet(owner: owner),
    );
    if (updated != null && mounted) {
      setState(() => _owner = updated);
    }
  }

  void _showDeleteOwnerDialog(OwnerModel owner) {
    showDialog<void>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text(
          'Remove Landlord',
          style: TextStyle(fontWeight: FontWeight.w800),
        ),
        content: Text(
          'Are you sure you want to remove ${owner.name}? This action is permanent. All associated properties will become unassigned.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext),
            child: const Text(
              'Cancel',
              style: TextStyle(fontWeight: FontWeight.w600),
            ),
          ),
          ElevatedButton(
            onPressed: () async {
              try {
                await ref.read(ownersProvider.notifier).deleteOwner(owner.id);
                if (dialogContext.mounted) Navigator.pop(dialogContext);
                if (mounted) {
                  if (context.canPop()) {
                    context.pop();
                  } else {
                    context.go('/landlord/owners');
                  }
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(
                      content: Text('Landlord removed successfully.'),
                      backgroundColor: Color(0xFFEF4444),
                    ),
                  );
                }
              } catch (e) {
                if (mounted) {
                  ScaffoldMessenger.of(context).showSnackBar(
                    SnackBar(
                      content: Text(
                        e.toString().replaceFirst('Exception: ', ''),
                      ),
                    ),
                  );
                }
              }
            },
            style: ElevatedButton.styleFrom(
              backgroundColor: const Color(0xFFEF4444),
            ),
            child: const Text(
              'Confirm',
              style: TextStyle(
                color: Colors.white,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final currentOwnersState = ref.watch(ownersProvider);
    final owner = currentOwnersState.owners.firstWhere(
      (o) => o.id == _owner.id,
      orElse: () => _owner,
    );

    final initialLetter =
        owner.name.isNotEmpty ? owner.name[0].toUpperCase() : 'O';

    final Color avatarBg;
    final Color avatarText;
    if (initialLetter == 'S') {
      avatarBg = const Color(0xFFEFF6FF);
      avatarText = AppTheme.brandCobalt;
    } else if (initialLetter == 'J') {
      avatarBg = const Color(0xFFFEF3C7);
      avatarText = const Color(0xFFD97706);
    } else {
      avatarBg = const Color(0xFFFEF9C3);
      avatarText = const Color(0xFFCA8A04);
    }

    return Scaffold(
      backgroundColor: const Color(0xFFF8FAFC),
      body: SafeArea(
        child: SingleChildScrollView(
          physics: const BouncingScrollPhysics(),
          padding: const EdgeInsets.symmetric(horizontal: 20.0, vertical: 16.0),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // Navigation Header
              Row(
                children: [
                  SizedBox(
                    width: 48,
                    height: 48,
                    child: IconButton(
                      tooltip: 'Back',
                      onPressed: () {
                        if (context.canPop()) {
                          context.pop();
                        } else {
                          context.go('/landlord/owners');
                        }
                      },
                      icon: const Icon(
                        Icons.arrow_back_ios_new_rounded,
                        color: AppTheme.brandNavy,
                        size: 20,
                      ),
                    ),
                  ),
                  const Expanded(
                    child: Text(
                      'Landlord Settings',
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        fontSize: 20,
                        fontWeight: FontWeight.w800,
                        color: AppTheme.brandNavy,
                      ),
                    ),
                  ),
                  const SizedBox(width: 48),
                ],
              ),
              const SizedBox(height: 16),

              // Identity Summary Card
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(20.0),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(20),
                  border: Border.all(color: const Color(0xFFE2E8F0)),
                  boxShadow: [
                    BoxShadow(
                      color: Colors.black.withValues(alpha: 0.015),
                      blurRadius: 10,
                      offset: const Offset(0, 4),
                    ),
                  ],
                ),
                child: Column(
                  children: [
                    Container(
                      width: 64,
                      height: 64,
                      decoration: BoxDecoration(
                        color: avatarBg,
                        shape: BoxShape.circle,
                      ),
                      alignment: Alignment.center,
                      child: Text(
                        initialLetter,
                        style: TextStyle(
                          fontSize: 24,
                          fontWeight: FontWeight.w800,
                          color: avatarText,
                        ),
                      ),
                    ),
                    const SizedBox(height: 12),
                    Text(
                      owner.name,
                      textAlign: TextAlign.center,
                      style: const TextStyle(
                        fontSize: 20,
                        fontWeight: FontWeight.w800,
                        color: AppTheme.brandNavy,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      owner.email,
                      textAlign: TextAlign.center,
                      style: const TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w500,
                        color: Color(0xFF64748B),
                      ),
                    ),
                    const SizedBox(height: 10),
                    Text(
                      'Changes here apply strictly to ${owner.name} and their assigned properties.',
                      textAlign: TextAlign.center,
                      style: const TextStyle(
                        fontSize: 12,
                        color: Color(0xFF64748B),
                        height: 1.4,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 24),

              // Section 1: Profile & Contact Details (Matches Web Section 1)
              _buildSectionHeader('PROFILE & CONTACT DETAILS'),
              const SizedBox(height: 8),
              Container(
                padding: const EdgeInsets.all(16.0),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(color: const Color(0xFFE2E8F0)),
                ),
                child: Column(
                  children: [
                    _buildInfoRow('Full Name', owner.name),
                    const SizedBox(height: 12),
                    _buildInfoRow('Email Address', owner.email),
                    const SizedBox(height: 12),
                    _buildInfoRow(
                      'House Address',
                      owner.address?.trim().isNotEmpty == true
                          ? owner.address!.trim()
                          : 'Not set',
                    ),
                    const SizedBox(height: 12),
                    _buildInfoRow(
                      'Occupation',
                      owner.occupation?.trim().isNotEmpty == true
                          ? owner.occupation!.trim()
                          : 'Not set',
                    ),
                    const SizedBox(height: 16),
                    SizedBox(
                      width: double.infinity,
                      height: 48,
                      child: OutlinedButton.icon(
                        onPressed: () => _showEditProfileModal(owner),
                        icon: const Icon(
                          Icons.edit_outlined,
                          size: 18,
                          color: AppTheme.brandCobalt,
                        ),
                        label: const Text(
                          'Edit Profile',
                          style: TextStyle(
                            fontSize: 15,
                            fontWeight: FontWeight.w700,
                            color: AppTheme.brandCobalt,
                          ),
                        ),
                        style: OutlinedButton.styleFrom(
                          side: const BorderSide(
                            color: AppTheme.brandCobalt,
                            width: 1.5,
                          ),
                          shape: const StadiumBorder(),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 24),

              // Section 2: Rent Payment Bank Account (Matches Web Section 2)
              _buildSectionHeader('RENT PAYMENT BANK ACCOUNT'),
              const SizedBox(height: 8),
              Container(
                padding: const EdgeInsets.all(16.0),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(color: const Color(0xFFE2E8F0)),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (owner.hasBankAccount) ...[
                      Container(
                        width: double.infinity,
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: const Color(0xFFEFF6FF),
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(color: const Color(0xFFBFDBFE)),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Text(
                              'Current Active Account (Shown to Tenants)',
                              style: TextStyle(
                                fontSize: 11,
                                fontWeight: FontWeight.w700,
                                color: Color(0xFF0052CC),
                              ),
                            ),
                            const SizedBox(height: 4),
                            Text(
                              '${owner.accountNumber} · ${OwnerModel.resolveBankName(owner.bankCode)} · ${owner.accountName?.trim().isNotEmpty == true ? owner.accountName!.trim() : '—'}',
                              style: const TextStyle(
                                fontSize: 13,
                                fontWeight: FontWeight.w700,
                                color: AppTheme.brandNavy,
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 14),
                      _buildInfoRow(
                        'Settlement Bank',
                        OwnerModel.resolveBankName(owner.bankCode),
                      ),
                      const SizedBox(height: 10),
                      _buildInfoRow(
                        'Account Number (NUBAN)',
                        owner.accountNumber ?? '—',
                        isMonospace: true,
                      ),
                      const SizedBox(height: 10),
                      _buildInfoRow(
                        'Account Name',
                        owner.accountName?.trim().isNotEmpty == true
                            ? owner.accountName!.trim()
                            : '—',
                      ),
                    ] else ...[
                      Container(
                        width: double.infinity,
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: const Color(0xFFF8FAFC),
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(color: const Color(0xFFE2E8F0)),
                        ),
                        child: const Text(
                          'No rent payment bank account configured yet.',
                          style: TextStyle(
                            fontSize: 13,
                            color: Color(0xFF64748B),
                          ),
                        ),
                      ),
                    ],
                    if (owner.pendingBankChange != null) ...[
                      const SizedBox(height: 14),
                      _buildPendingBankChangeCard(owner),
                    ],
                    if (owner.hasBankAccount) ...[
                      const SizedBox(height: 12),
                      Container(
                        width: double.infinity,
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: const Color(0xFFFFFBEB),
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(color: const Color(0xFFFDE68A)),
                        ),
                        child: Text(
                          'Changing ${owner.name}\'s existing bank account sends an approval request strictly to ${owner.name}. The current account stays active until ${owner.name} approves.',
                          style: const TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w500,
                            color: Color(0xFF92400E),
                            height: 1.4,
                          ),
                        ),
                      ),
                    ],
                    const SizedBox(height: 16),
                    SizedBox(
                      width: double.infinity,
                      height: 48,
                      child: OutlinedButton(
                        onPressed: () => _showBankAccountModal(owner),
                        style: OutlinedButton.styleFrom(
                          side: const BorderSide(
                            color: AppTheme.brandCobalt,
                            width: 1.5,
                          ),
                          shape: const StadiumBorder(),
                        ),
                        child: Text(
                          owner.hasBankAccount
                              ? 'Edit Bank Details'
                              : 'Set Up Bank Account',
                          style: const TextStyle(
                            fontSize: 15,
                            fontWeight: FontWeight.w700,
                            color: AppTheme.brandCobalt,
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 24),

              // Section 3: Assigned Properties (Matches Web Section 3 — Read-only)
              _buildSectionHeader(
                'ASSIGNED PROPERTIES (${owner.assignedProperties.length})',
              ),
              const SizedBox(height: 8),
              if (owner.assignedProperties.isEmpty)
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(18),
                  decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius: BorderRadius.circular(16),
                    border: Border.all(color: const Color(0xFFE2E8F0)),
                  ),
                  child: const Text(
                    'No properties assigned to this landlord yet.',
                    textAlign: TextAlign.center,
                    style: TextStyle(color: Color(0xFF64748B), fontSize: 13),
                  ),
                )
              else
                ...owner.assignedProperties.map(
                  (prop) {
                    final subtitle = prop.unitInfo.trim().isNotEmpty
                        ? prop.unitInfo.trim()
                        : (prop.address?.trim().isNotEmpty == true
                            ? prop.address!.trim()
                            : 'Assigned');
                    return Padding(
                      padding: const EdgeInsets.only(bottom: 8.0),
                      child: Container(
                        padding: const EdgeInsets.all(14),
                        decoration: BoxDecoration(
                          color: Colors.white,
                          borderRadius: BorderRadius.circular(16),
                          border: Border.all(color: const Color(0xFFE2E8F0)),
                        ),
                        child: Row(
                          children: [
                            Container(
                              padding: const EdgeInsets.all(10),
                              decoration: BoxDecoration(
                                color: const Color(0xFFEFF6FF),
                                borderRadius: BorderRadius.circular(12),
                              ),
                              child: const Icon(
                                Icons.apartment_rounded,
                                color: AppTheme.brandCobalt,
                                size: 22,
                              ),
                            ),
                            const SizedBox(width: 14),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    prop.name,
                                    style: const TextStyle(
                                      fontSize: 15,
                                      fontWeight: FontWeight.w800,
                                      color: AppTheme.brandNavy,
                                    ),
                                  ),
                                  const SizedBox(height: 2),
                                  Text(
                                    subtitle,
                                    style: const TextStyle(
                                      fontSize: 13,
                                      color: Color(0xFF64748B),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                      ),
                    );
                  },
                ),

              // Section 4: Bank Change History (Matches Web Section 4 — up to 5 items with Account Name)
              if (owner.bankChangeHistory.isNotEmpty) ...[
                const SizedBox(height: 24),
                _buildSectionHeader('BANK CHANGE HISTORY'),
                const SizedBox(height: 8),
                Container(
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius: BorderRadius.circular(16),
                    border: Border.all(color: const Color(0xFFE2E8F0)),
                  ),
                  child: Column(
                    children: owner.bankChangeHistory.take(5).map((item) {
                      return _buildHistoryItem(item);
                    }).toList(),
                  ),
                ),
              ],
              const SizedBox(height: 24),

              // Account Invitation (Accessible here since Mobile list cards don't have inline row buttons)
              _buildSectionHeader('ACCOUNT INVITATION'),
              const SizedBox(height: 8),
              Container(
                padding: const EdgeInsets.all(16.0),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(color: const Color(0xFFE2E8F0)),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        const Text(
                          'Invite Status',
                          style: TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.w600,
                            color: Color(0xFF475569),
                          ),
                        ),
                        Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 10,
                            vertical: 4,
                          ),
                          decoration: BoxDecoration(
                            color: owner.isInvitePending
                                ? const Color(0xFFFEF3C7)
                                : const Color(0xFFDCFCE7),
                            borderRadius: BorderRadius.circular(8),
                            border: Border.all(
                              color: owner.isInvitePending
                                  ? const Color(0xFFFDE68A)
                                  : const Color(0xFFBBF7D0),
                            ),
                          ),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Icon(
                                owner.isInvitePending
                                    ? Icons.schedule_rounded
                                    : Icons.check_circle_rounded,
                                size: 14,
                                color: owner.isInvitePending
                                    ? const Color(0xFFB45309)
                                    : const Color(0xFF16A34A),
                              ),
                              const SizedBox(width: 4),
                              Text(
                                owner.isInvitePending
                                    ? 'Invite Pending'
                                    : 'Active',
                                style: TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w800,
                                  color: owner.isInvitePending
                                      ? const Color(0xFFB45309)
                                      : const Color(0xFF16A34A),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    Text(
                      owner.isInvitePending
                          ? 'This landlord has not signed in with their temporary credentials or changed their password yet.'
                          : 'This landlord has accepted their invitation and activated their account on PropertyStack.',
                      style: const TextStyle(
                        fontSize: 12,
                        color: Color(0xFF64748B),
                        height: 1.4,
                      ),
                    ),
                    const SizedBox(height: 14),
                    SizedBox(
                      width: double.infinity,
                      height: 48,
                      child: ElevatedButton.icon(
                        onPressed: owner.isInvitePending &&
                                !_isResending &&
                                _cooldownSeconds == 0
                            ? () => _handleResendInvite(owner)
                            : null,
                        icon: _isResending
                            ? const SizedBox(
                                width: 18,
                                height: 18,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                  color: Colors.white,
                                ),
                              )
                            : Icon(
                                owner.isInvitePending
                                    ? Icons.send_rounded
                                    : Icons.check_rounded,
                                size: 18,
                              ),
                        label: Text(
                          owner.isInvitePending
                              ? (_cooldownSeconds > 0
                                  ? 'Wait ${_cooldownSeconds}s to resend'
                                  : 'Resend Invitation Email')
                              : 'Invitation Accepted',
                          style: const TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                        style: ElevatedButton.styleFrom(
                          backgroundColor: owner.isInvitePending
                              ? AppTheme.brandNavy
                              : const Color(0xFFF1F5F9),
                          foregroundColor: owner.isInvitePending
                              ? Colors.white
                              : const Color(0xFF94A3B8),
                          elevation: 0,
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(12),
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 28),

              // Danger Action: Remove Landlord (Accessible here since Mobile list cards don't have inline delete)
              InkWell(
                onTap: () => _showDeleteOwnerDialog(owner),
                borderRadius: BorderRadius.circular(16),
                child: Container(
                  width: double.infinity,
                  height: 52,
                  decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius: BorderRadius.circular(16),
                    border: Border.all(color: const Color(0xFFFECACA)),
                  ),
                  alignment: Alignment.center,
                  child: const Text(
                    'Remove Landlord',
                    style: TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w800,
                      color: Color(0xFFEF4444),
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 32),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildPendingBankChangeCard(OwnerModel owner) {
    final pending = owner.pendingBankChange!;
    final bankName = OwnerModel.resolveBankName(pending.proposedBankCode);
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: const Color(0xFFFFFBEB),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: const Color(0xFFFCD34D)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'Pending Approval from ${owner.name}',
            style: const TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w800,
              color: Color(0xFFB45309),
            ),
          ),
          const SizedBox(height: 4),
          Text(
            'Proposed: ${pending.proposedAccountNumber} · $bankName (${pending.proposedAccountName})',
            style: const TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w700,
              color: AppTheme.brandNavy,
            ),
          ),
          if (pending.reason != null && pending.reason!.trim().isNotEmpty) ...[
            const SizedBox(height: 4),
            Text(
              'Reason: ${pending.reason!.trim()}',
              style: const TextStyle(
                fontSize: 11,
                color: Color(0xFF64748B),
              ),
            ),
          ],
          const SizedBox(height: 8),
          Align(
            alignment: Alignment.centerRight,
            child: OutlinedButton(
              onPressed: _isCancellingPending
                  ? null
                  : () => _handleCancelPendingBankChange(owner),
              style: OutlinedButton.styleFrom(
                foregroundColor: const Color(0xFFDC2626),
                side: const BorderSide(color: Color(0xFFFECACA)),
                backgroundColor: Colors.white,
                minimumSize: const Size(0, 36),
                padding:
                    const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(8),
                ),
              ),
              child: Text(
                _isCancellingPending ? 'Cancelling...' : 'Cancel Request',
                style: const TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildHistoryItem(Map<String, dynamic> item) {
    final st = (item['status'] as String? ?? 'PENDING').toUpperCase();
    final propNum = (item['proposedAccountNumber'] as String? ?? '').trim();
    final propBank = (item['proposedBankCode'] as String? ?? '').trim();
    final propAccName = (item['proposedAccountName'] as String? ?? '').trim();
    final rejReason = (item['rejectionReason'] as String?)?.trim();

    final Color bgColor;
    final Color borderColor;
    final Color textColor;
    if (st == 'APPROVED') {
      bgColor = const Color(0xFFECFDF5);
      borderColor = const Color(0xFFA7F3D0);
      textColor = const Color(0xFF047857);
    } else if (st == 'REJECTED') {
      bgColor = const Color(0xFFFFF1F2);
      borderColor = const Color(0xFFFECDD3);
      textColor = const Color(0xFFBE123C);
    } else if (st == 'PENDING') {
      bgColor = const Color(0xFFFFFBEB);
      borderColor = const Color(0xFFFDE68A);
      textColor = const Color(0xFFB45309);
    } else {
      bgColor = const Color(0xFFF1F5F9);
      borderColor = const Color(0xFFE2E8F0);
      textColor = const Color(0xFF475569);
    }

    final summary =
        '${OwnerModel.resolveBankName(propBank)} · $propNum${propAccName.isNotEmpty ? ' ($propAccName)' : ''}';

    return Container(
      width: double.infinity,
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: const Color(0xFFF8FAFC),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: const Color(0xFFE2E8F0)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  summary,
                  style: const TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w700,
                    color: AppTheme.brandNavy,
                  ),
                ),
                if (rejReason != null && rejReason.isNotEmpty) ...[
                  const SizedBox(height: 3),
                  Text(
                    'Reason: $rejReason',
                    style: const TextStyle(
                      fontSize: 11,
                      color: Color(0xFFDC2626),
                    ),
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(width: 8),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
            decoration: BoxDecoration(
              color: bgColor,
              borderRadius: BorderRadius.circular(6),
              border: Border.all(color: borderColor),
            ),
            child: Text(
              st,
              style: TextStyle(
                fontSize: 10,
                fontWeight: FontWeight.w800,
                color: textColor,
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildSectionHeader(String title) {
    return Text(
      title,
      style: const TextStyle(
        fontSize: 12,
        fontWeight: FontWeight.w800,
        color: Color(0xFF64748B),
        letterSpacing: 0.8,
      ),
    );
  }

  Widget _buildInfoRow(
    String label,
    String value, {
    bool isMonospace = false,
  }) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          label,
          style: const TextStyle(
            fontSize: 14,
            fontWeight: FontWeight.w500,
            color: Color(0xFF64748B),
          ),
        ),
        const SizedBox(width: 16),
        Expanded(
          child: Text(
            value,
            textAlign: TextAlign.end,
            style: TextStyle(
              fontSize: 14,
              fontWeight: FontWeight.w700,
              color: AppTheme.brandNavy,
              fontFamily: isMonospace ? 'monospace' : null,
            ),
          ),
        ),
      ],
    );
  }
}

class _EditOwnerProfileSheet extends ConsumerStatefulWidget {
  final OwnerModel owner;

  const _EditOwnerProfileSheet({required this.owner});

  @override
  ConsumerState<_EditOwnerProfileSheet> createState() =>
      _EditOwnerProfileSheetState();
}

class _EditOwnerProfileSheetState
    extends ConsumerState<_EditOwnerProfileSheet> {
  late final TextEditingController _nameController;
  late final TextEditingController _emailController;
  late final TextEditingController _addressController;
  late final TextEditingController _occupationController;
  bool _isSaving = false;

  @override
  void initState() {
    super.initState();
    _nameController = TextEditingController(text: widget.owner.name);
    _emailController = TextEditingController(text: widget.owner.email);
    _addressController = TextEditingController(text: widget.owner.address ?? '');
    _occupationController =
        TextEditingController(text: widget.owner.occupation ?? '');
  }

  @override
  void dispose() {
    _nameController.dispose();
    _emailController.dispose();
    _addressController.dispose();
    _occupationController.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final messenger = ScaffoldMessenger.of(context);
    final newName = _nameController.text.trim();
    final newAddress = _addressController.text.trim();
    final newOccupation = _occupationController.text.trim();

    if (newName.isEmpty) {
      messenger.showSnackBar(
        const SnackBar(content: Text('Full name is required.')),
      );
      return;
    }

    setState(() => _isSaving = true);
    try {
      await ref.read(ownersProvider.notifier).updateOwnerBankDetails(
            ownerId: widget.owner.id,
            name: newName,
            address: newAddress,
            occupation: newOccupation,
          );
      if (!mounted) return;
      final updated = widget.owner.copyWith(
        name: newName,
        address: newAddress,
        occupation: newOccupation,
      );
      Navigator.pop(context, updated);
      messenger.showSnackBar(
        const SnackBar(
          content: Text('Landlord profile updated successfully!'),
          backgroundColor: Color(0xFF16A34A),
        ),
      );
    } catch (e) {
      if (!mounted) return;
      setState(() => _isSaving = false);
      messenger.showSnackBar(
        SnackBar(
          content: Text(e.toString().replaceFirst('Exception: ', '')),
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.only(
        left: 24,
        right: 24,
        top: 24,
        bottom: MediaQuery.of(context).viewInsets.bottom + 24,
      ),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'Edit ${widget.owner.name} Profile',
              style: const TextStyle(
                fontSize: 20,
                fontWeight: FontWeight.w800,
                color: AppTheme.brandNavy,
              ),
            ),
            const SizedBox(height: 4),
            Text(
              'Changes here apply strictly to ${widget.owner.name} and their assigned properties.',
              style: const TextStyle(fontSize: 12, color: Color(0xFF64748B)),
            ),
            const SizedBox(height: 16),
            TextField(
              controller: _nameController,
              decoration: InputDecoration(
                labelText: 'Full Name',
                prefixIcon: const Icon(Icons.person_outline_rounded),
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(12),
                ),
              ),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _emailController,
              enabled: false,
              decoration: InputDecoration(
                labelText: 'Email Address',
                prefixIcon: const Icon(Icons.email_outlined),
                filled: true,
                fillColor: const Color(0xFFF1F5F9),
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(12),
                ),
              ),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _addressController,
              decoration: InputDecoration(
                labelText: 'House Address',
                hintText: 'Optional residential/office address',
                prefixIcon: const Icon(Icons.location_on_outlined),
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(12),
                ),
              ),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _occupationController,
              decoration: InputDecoration(
                labelText: 'Occupation',
                hintText: 'Optional occupation',
                prefixIcon: const Icon(Icons.work_outline_rounded),
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(12),
                ),
              ),
            ),
            const SizedBox(height: 20),
            SizedBox(
              width: double.infinity,
              height: 48,
              child: ElevatedButton(
                onPressed: _isSaving ? null : _submit,
                style: ElevatedButton.styleFrom(
                  backgroundColor: AppTheme.brandCobalt,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(12),
                  ),
                ),
                child: _isSaving
                    ? const SizedBox(
                        width: 22,
                        height: 22,
                        child: CircularProgressIndicator(
                          color: Colors.white,
                          strokeWidth: 2.5,
                        ),
                      )
                    : const Text(
                        'Save Profile',
                        style: TextStyle(
                          fontSize: 16,
                          fontWeight: FontWeight.w700,
                          color: Colors.white,
                        ),
                      ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _RentBankAccountSheet extends ConsumerStatefulWidget {
  final OwnerModel owner;

  const _RentBankAccountSheet({required this.owner});

  @override
  ConsumerState<_RentBankAccountSheet> createState() =>
      _RentBankAccountSheetState();
}

class _RentBankAccountSheetState extends ConsumerState<_RentBankAccountSheet> {
  String? _selectedBankCode;
  late final String? _initialBankCode;
  late final TextEditingController _accNumController;
  late final TextEditingController _accNameController;
  late final TextEditingController _reasonController;
  bool _isSubmitting = false;

  bool get _hasExistingBank => widget.owner.hasBankAccount;

  @override
  void initState() {
    super.initState();
    final normalized = NigerianBanks.normalizeBankCode(widget.owner.bankCode);
    _initialBankCode =
        (normalized != null && nigerianBankMap.containsKey(normalized))
            ? normalized
            : null;
    _selectedBankCode = _initialBankCode;
    _accNumController =
        TextEditingController(text: widget.owner.accountNumber ?? '');
    _accNameController =
        TextEditingController(text: widget.owner.accountName ?? '');
    _reasonController = TextEditingController();
  }

  @override
  void dispose() {
    _accNumController.dispose();
    _accNameController.dispose();
    _reasonController.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final messenger = ScaffoldMessenger.of(context);
    final accNum = _accNumController.text.trim();
    final accName = _accNameController.text.trim();

    if (_selectedBankCode == null || accNum.length != 10 || accName.isEmpty) {
      messenger.showSnackBar(
        const SnackBar(
          content: Text(
            'Please select a bank and enter a valid 10-digit account number and account name.',
          ),
        ),
      );
      return;
    }

    if (_hasExistingBank &&
        _selectedBankCode == _initialBankCode &&
        accNum == (widget.owner.accountNumber ?? '').trim() &&
        accName == (widget.owner.accountName ?? '').trim()) {
      messenger.showSnackBar(
        const SnackBar(
          content: Text('No changes made to the bank account details.'),
        ),
      );
      return;
    }

    setState(() => _isSubmitting = true);
    try {
      final res =
          await ref.read(ownersProvider.notifier).updateOwnerBankDetails(
                ownerId: widget.owner.id,
                payoutStrategy: 'MANAGER_COLLECTS',
                bankCode: _selectedBankCode,
                accountNumber: accNum,
                accountName: accName,
                reason: _reasonController.text.trim(),
              );

      final requiresApproval = res['requiresApproval'] == true;
      OwnerModel updated = widget.owner;
      if (requiresApproval) {
        final changeReqJson = res['changeRequest'];
        if (changeReqJson is Map<String, dynamic>) {
          updated = widget.owner.copyWith(
            pendingBankChange: PendingBankChange.fromJson(changeReqJson),
          );
        }
      } else {
        updated = widget.owner.copyWith(
          payoutStrategy: 'MANAGER_COLLECTS',
          bankCode: _selectedBankCode,
          bankName: OwnerModel.resolveBankName(_selectedBankCode),
          accountNumber: accNum,
          accountName: accName,
          setupStatus: 'Configured',
          accountStatus: 'Active',
          kycStatus: 'Verified',
          clearPendingBankChange: true,
        );
      }

      if (!mounted) return;
      Navigator.pop(context, updated);
      messenger.showSnackBar(
        SnackBar(
          content: Text(
            res['message']?.toString() ??
                (requiresApproval
                    ? 'Bank change request sent to ${widget.owner.name} for approval. Current account remains active until approved.'
                    : 'Landlord settings updated successfully!'),
          ),
          backgroundColor: requiresApproval
              ? AppTheme.brandCobalt
              : const Color(0xFF16A34A),
        ),
      );
    } catch (e) {
      if (!mounted) return;
      setState(() => _isSubmitting = false);
      messenger.showSnackBar(
        SnackBar(
          content: Text(e.toString().replaceFirst('Exception: ', '')),
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.only(
        left: 24,
        right: 24,
        top: 24,
        bottom: MediaQuery.of(context).viewInsets.bottom + 24,
      ),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'Rent Payment Bank Account (${widget.owner.name})',
              style: const TextStyle(
                fontSize: 18,
                fontWeight: FontWeight.w800,
                color: AppTheme.brandNavy,
              ),
            ),
            const SizedBox(height: 10),
            if (_hasExistingBank) ...[
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: const Color(0xFFEFF6FF),
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: const Color(0xFFBFDBFE)),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'Current Active Account (Shown to Tenants)',
                      style: TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                        color: Color(0xFF0052CC),
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      '${widget.owner.accountNumber} · ${OwnerModel.resolveBankName(widget.owner.bankCode)} · ${widget.owner.accountName ?? '—'}',
                      style: const TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w700,
                        color: AppTheme.brandNavy,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 10),
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: const Color(0xFFFFFBEB),
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: const Color(0xFFFDE68A)),
                ),
                child: Text(
                  'Changing ${widget.owner.name}\'s existing bank account sends an approval request strictly to ${widget.owner.name}. The current account stays active until ${widget.owner.name} approves.',
                  style: const TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    color: Color(0xFF92400E),
                  ),
                ),
              ),
            ] else ...[
              const Text(
                'Set the rent payment bank account tenants will use for this landlord\'s properties.',
                style: TextStyle(fontSize: 13, color: Color(0xFF64748B)),
              ),
            ],
            const SizedBox(height: 16),
            DropdownButtonFormField<String>(
              initialValue: _selectedBankCode,
              isExpanded: true,
              hint: const Text('Select Settlement Bank'),
              decoration: InputDecoration(
                labelText: 'Settlement Bank',
                prefixIcon: const Icon(Icons.account_balance_rounded),
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(12),
                ),
              ),
              items: nigerianBankMap.entries
                  .map(
                    (e) => DropdownMenuItem(
                      value: e.key,
                      child: Text(
                        e.value,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                  )
                  .toList(),
              onChanged: (val) {
                if (val != null) setState(() => _selectedBankCode = val);
              },
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _accNumController,
              keyboardType: TextInputType.number,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly],
              maxLength: 10,
              decoration: InputDecoration(
                labelText: 'Account Number (NUBAN)',
                hintText: '10-digit Account Number',
                prefixIcon: const Icon(Icons.pin_rounded),
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(12),
                ),
                counterText: '',
              ),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _accNameController,
              decoration: InputDecoration(
                labelText: 'Account Name',
                hintText: 'Beneficiary Account Name',
                prefixIcon: const Icon(Icons.person_outline_rounded),
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(12),
                ),
              ),
            ),
            if (_hasExistingBank) ...[
              const SizedBox(height: 12),
              TextField(
                controller: _reasonController,
                maxLines: 2,
                decoration: InputDecoration(
                  labelText:
                      'Reason for Change (Optional — sent to ${widget.owner.name})',
                  hintText: 'e.g. Switching collection account as discussed',
                  prefixIcon: const Icon(Icons.notes_rounded),
                  border: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(12),
                  ),
                ),
              ),
            ],
            const SizedBox(height: 20),
            SizedBox(
              width: double.infinity,
              height: 48,
              child: ElevatedButton(
                onPressed: _isSubmitting ? null : _submit,
                style: ElevatedButton.styleFrom(
                  backgroundColor: AppTheme.brandCobalt,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(12),
                  ),
                ),
                child: _isSubmitting
                    ? const SizedBox(
                        width: 24,
                        height: 24,
                        child: CircularProgressIndicator(
                          color: Colors.white,
                          strokeWidth: 2.5,
                        ),
                      )
                    : Text(
                        _hasExistingBank
                            ? 'Request Bank Change'
                            : 'Save Bank Account',
                        style: const TextStyle(
                          fontSize: 16,
                          fontWeight: FontWeight.w700,
                          color: Colors.white,
                        ),
                      ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
