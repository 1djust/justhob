import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../domain/owner_model.dart';
import 'owners_notifier.dart';
import 'bank_change_requests_notifier.dart';
import '../../../../core/utils/nigerian_banks.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';

class OwnerDetailScreen extends ConsumerStatefulWidget {
  final OwnerModel owner;

  const OwnerDetailScreen({super.key, required this.owner});

  @override
  ConsumerState<OwnerDetailScreen> createState() => _OwnerDetailScreenState();
}

class _OwnerDetailScreenState extends ConsumerState<OwnerDetailScreen> {
  late OwnerModel _owner;
  bool _isResending = false;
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

  Future<void> _handleResendInvite() async {
    if (_isResending || _cooldownSeconds > 0) return;

    setState(() => _isResending = true);
    try {
      final res = await ref.read(ownersProvider.notifier).resendInvite(_owner.id);
      if (mounted) {
        _startCooldown();
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(res['message']?.toString() ?? 'Invitation email resent successfully to ${_owner.email}!'),
            backgroundColor: const Color(0xFF16A34A),
          ),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Failed to resend invitation: ${e.toString().replaceFirst("Exception: ", "")}'),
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

  void _showEditProfileModal() {
    final nameController = TextEditingController(text: _owner.name);
    final addressController = TextEditingController(text: _owner.address ?? '');
    final occupationController =
        TextEditingController(text: _owner.occupation ?? '');
    bool isSaving = false;

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (modalContext) => StatefulBuilder(
        builder: (modalContext, setModalState) => Padding(
          padding: EdgeInsets.only(
            left: 24,
            right: 24,
            top: 24,
            bottom: MediaQuery.of(modalContext).viewInsets.bottom + 24,
          ),
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Edit ${_owner.name} Profile',
                  style: const TextStyle(
                    fontSize: 20,
                    fontWeight: FontWeight.w800,
                    color: AppTheme.brandNavy,
                  ),
                ),
                const SizedBox(height: 4),
                const Text(
                  'Updates apply strictly to this landlord.',
                  style: TextStyle(fontSize: 12, color: Color(0xFF64748B)),
                ),
                const SizedBox(height: 16),
                TextField(
                  controller: nameController,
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
                  controller: addressController,
                  decoration: InputDecoration(
                    labelText: 'House Address',
                    prefixIcon: const Icon(Icons.location_on_outlined),
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(12),
                    ),
                  ),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: occupationController,
                  decoration: InputDecoration(
                    labelText: 'Occupation',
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
                    onPressed: isSaving
                        ? null
                        : () async {
                            final newName = nameController.text.trim();
                            final newAddress = addressController.text.trim();
                            final newOccupation =
                                occupationController.text.trim();
                            if (newName.isEmpty) {
                              ScaffoldMessenger.of(modalContext).showSnackBar(
                                const SnackBar(
                                  content: Text('Full name is required.'),
                                ),
                              );
                              return;
                            }

                            setModalState(() => isSaving = true);
                            try {
                              await ref
                                  .read(ownersProvider.notifier)
                                  .updateOwnerBankDetails(
                                    ownerId: _owner.id,
                                    name: newName,
                                    address: newAddress,
                                    occupation: newOccupation,
                                  );
                              if (!modalContext.mounted) return;
                              setState(() {
                                _owner = _owner.copyWith(
                                  name: newName,
                                  address: newAddress,
                                  occupation: newOccupation,
                                );
                              });
                              Navigator.pop(modalContext);
                              if (!mounted) return;
                              ScaffoldMessenger.of(context).showSnackBar(
                                const SnackBar(
                                  content: Text(
                                    'Landlord profile updated successfully!',
                                  ),
                                  backgroundColor: Color(0xFF16A34A),
                                ),
                              );
                            } catch (e) {
                              setModalState(() => isSaving = false);
                              if (!mounted) return;
                              ScaffoldMessenger.of(context).showSnackBar(
                                SnackBar(
                                  content: Text(
                                    e.toString().replaceFirst('Exception: ', ''),
                                  ),
                                ),
                              );
                            }
                          },
                    style: ElevatedButton.styleFrom(
                      backgroundColor: AppTheme.brandCobalt,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(12),
                      ),
                    ),
                    child: isSaving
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
        ),
      ),
    );
  }

  void _showConfigurePayoutModal() {
    final hasExistingBank = _owner.accountNumber?.trim().isNotEmpty == true;
    String? selectedBankCode = NigerianBanks.normalizeBankCode(_owner.bankCode);
    final accNumController = TextEditingController(text: _owner.accountNumber ?? '');
    final accNameController = TextEditingController(text: _owner.accountName ?? '');
    final reasonController = TextEditingController();
    bool isSubmitting = false;

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (sheetContext) => StatefulBuilder(
        builder: (modalContext, setModalState) => Padding(
          padding: EdgeInsets.only(
            left: 24,
            right: 24,
            top: 24,
            bottom: MediaQuery.of(modalContext).viewInsets.bottom + 24,
          ),
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'Rent Payment Bank Account',
                  style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800, color: AppTheme.brandNavy),
                ),
                const SizedBox(height: 6),
                Text(
                  hasExistingBank
                      ? 'Changing an existing bank account requires the landlord\'s approval before tenants see the new account.'
                      : 'Set the rent payment bank account tenants will use for this landlord\'s properties.',
                  style: const TextStyle(fontSize: 13, color: Color(0xFF64748B)),
                ),
                if (hasExistingBank) ...[
                  const SizedBox(height: 12),
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: const Color(0xFFFFFBEB),
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(color: const Color(0xFFFDE68A)),
                    ),
                    child: const Text(
                      'The current bank account remains active for tenants until the landlord approves this change.',
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: Color(0xFF92400E),
                      ),
                    ),
                  ),
                ],
                const SizedBox(height: 16),
                DropdownButtonFormField<String>(
                  initialValue: (selectedBankCode != null && nigerianBankMap.containsKey(selectedBankCode)) ? selectedBankCode : null,
                  hint: const Text('Select Settlement Bank'),
                  decoration: InputDecoration(
                    labelText: 'Settlement Bank',
                    prefixIcon: const Icon(Icons.account_balance_rounded),
                    border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                  ),
                  items: nigerianBankMap.entries
                      .map((e) => DropdownMenuItem(value: e.key, child: Text(e.value)))
                      .toList(),
                  onChanged: (val) {
                    if (val != null) setModalState(() => selectedBankCode = val);
                  },
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: accNumController,
                  keyboardType: TextInputType.number,
                  maxLength: 10,
                  decoration: InputDecoration(
                    labelText: 'NUBAN Account Number',
                    prefixIcon: const Icon(Icons.pin_rounded),
                    border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                    counterText: '',
                  ),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: accNameController,
                  decoration: InputDecoration(
                    labelText: 'Account Holder Name',
                    prefixIcon: const Icon(Icons.person_outline_rounded),
                    border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                  ),
                ),
                if (hasExistingBank) ...[
                  const SizedBox(height: 12),
                  TextField(
                    controller: reasonController,
                    maxLines: 2,
                    decoration: InputDecoration(
                      labelText: 'Reason for Change (Optional)',
                      hintText: 'Note shown to the landlord...',
                      prefixIcon: const Icon(Icons.notes_rounded),
                      border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                    ),
                  ),
                ],
                const SizedBox(height: 20),
                SizedBox(
                  width: double.infinity,
                  height: 48,
                  child: ElevatedButton(
                    onPressed: isSubmitting
                        ? null
                        : () async {
                            final accNum = accNumController.text.trim();
                            final accName = accNameController.text.trim();
                            if (selectedBankCode == null || accNum.length != 10 || accName.isEmpty) {
                              ScaffoldMessenger.of(modalContext).showSnackBar(
                                const SnackBar(content: Text('Please select a bank and enter a valid 10-digit account number and account name.')),
                              );
                              return;
                            }

                            setModalState(() => isSubmitting = true);
                            try {
                              final res = await ref.read(ownersProvider.notifier).updateOwnerBankDetails(
                                    ownerId: _owner.id,
                                    payoutStrategy: 'MANAGER_COLLECTS',
                                    bankCode: selectedBankCode,
                                    accountNumber: accNum,
                                    accountName: accName,
                                    reason: reasonController.text.trim(),
                                  );

                              final requiresApproval = res['requiresApproval'] == true;
                              if (requiresApproval) {
                                final changeReqJson = res['changeRequest'];
                                if (changeReqJson is Map<String, dynamic>) {
                                  setState(() {
                                    _owner = _owner.copyWith(
                                      pendingBankChange: PendingBankChange.fromJson(changeReqJson),
                                    );
                                  });
                                }
                              } else {
                                final bankNameStr = nigerianBankMap[selectedBankCode] ?? selectedBankCode;
                                setState(() {
                                  _owner = _owner.copyWith(
                                    payoutStrategy: 'MANAGER_COLLECTS',
                                    bankCode: selectedBankCode,
                                    bankName: bankNameStr,
                                    accountNumber: accNum,
                                    accountName: accName,
                                    setupStatus: 'Configured',
                                    accountStatus: 'Active',
                                    kycStatus: 'Verified',
                                    clearPendingBankChange: true,
                                  );
                                });
                              }

                              if (!modalContext.mounted) return;
                              Navigator.pop(modalContext);
                              if (!mounted) return;
                              ScaffoldMessenger.of(context).showSnackBar(
                                SnackBar(
                                  content: Text(
                                    res['message']?.toString() ??
                                        (requiresApproval
                                            ? 'Bank change request sent to landlord for approval.'
                                            : 'Bank details updated successfully!'),
                                  ),
                                  backgroundColor: requiresApproval
                                      ? AppTheme.brandCobalt
                                      : const Color(0xFF16A34A),
                                ),
                              );
                            } catch (e) {
                              setModalState(() => isSubmitting = false);
                              if (!mounted) return;
                              ScaffoldMessenger.of(context).showSnackBar(
                                SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
                              );
                            }
                          },
                    style: ElevatedButton.styleFrom(
                      backgroundColor: AppTheme.brandCobalt,
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                    ),
                    child: isSubmitting
                        ? const SizedBox(
                            width: 24,
                            height: 24,
                            child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2.5),
                          )
                        : Text(
                            hasExistingBank ? 'Request Bank Change' : 'Save Bank Account',
                            style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: Colors.white),
                          ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  void _showAssignPropertyModal() {
    final propNameController = TextEditingController();
    final unitInfoController = TextEditingController();

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (context) => Padding(
        padding: EdgeInsets.only(
          left: 24,
          right: 24,
          top: 24,
          bottom: MediaQuery.of(context).viewInsets.bottom + 24,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Assign Property',
              style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800, color: AppTheme.brandNavy),
            ),
            const SizedBox(height: 16),
            TextField(
              controller: propNameController,
              decoration: InputDecoration(
                labelText: 'Property Name',
                hintText: 'e.g. Sunrise Apartments',
                prefixIcon: const Icon(Icons.apartment_rounded),
                border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
              ),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: unitInfoController,
              decoration: InputDecoration(
                labelText: 'Unit Details',
                hintText: 'e.g. Unit 1A, Unit 2B',
                prefixIcon: const Icon(Icons.meeting_room_rounded),
                border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
              ),
            ),
            const SizedBox(height: 20),
            SizedBox(
              width: double.infinity,
              height: 48,
              child: ElevatedButton(
                onPressed: () {
                  final propName = propNameController.text.trim();
                  if (propName.isEmpty) return;

                  setState(() => _owner = _owner.copyWith(
                    assignedProperties: [
                      ..._owner.assignedProperties,
                      OwnerPropertyInfo(
                        id: 'prop_${DateTime.now().millisecondsSinceEpoch}',
                        name: propName,
                        unitInfo: unitInfoController.text.trim(),
                      ),
                    ],
                  ));

                  Navigator.pop(context);
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(
                      content: Text('Property assigned successfully!'),
                      backgroundColor: Color(0xFF16A34A),
                    ),
                  );
                },
                style: ElevatedButton.styleFrom(
                  backgroundColor: AppTheme.brandCobalt,
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                ),
                child: const Text(
                  'Assign Property',
                  style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: Colors.white),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  void _showDeleteOwnerDialog() {
    showDialog(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Delete Owner?', style: TextStyle(fontWeight: FontWeight.w800)),
        content: Text(
          'Are you sure you want to delete ${_owner.name}? This will unassign all their properties and remove their payout configurations.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Cancel', style: TextStyle(fontWeight: FontWeight.w600)),
          ),
          ElevatedButton(
            onPressed: () async {
              try {
                await ref.read(ownersProvider.notifier).deleteOwner(_owner.id);
                if (context.mounted) Navigator.pop(context);
                if (context.mounted) {
                  if (context.canPop()) {
                    context.pop();
                  } else {
                    context.go('/landlord/owners');
                  }
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(
                      content: Text('Owner deleted successfully.'),
                      backgroundColor: Color(0xFFEF4444),
                    ),
                  );
                }
              } catch (e) {
                if (context.mounted) {
                  ScaffoldMessenger.of(context).showSnackBar(
                    SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
                  );
                }
              }
            },
            style: ElevatedButton.styleFrom(
              backgroundColor: const Color(0xFFEF4444),
            ),
            child: const Text('Delete', style: TextStyle(color: Colors.white, fontWeight: FontWeight.w700)),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    // Keep local owner updated from global state if needed
    final currentOwnersState = ref.watch(ownersProvider);
    final freshOwner = currentOwnersState.owners.firstWhere(
      (o) => o.id == _owner.id,
      orElse: () => _owner,
    );
    _owner = freshOwner;

    final initialLetter = _owner.name.isNotEmpty ? _owner.name[0].toUpperCase() : 'O';
    final isConfigured = _owner.setupStatus == 'Configured';

    Color avatarBg;
    Color avatarText;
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
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  IconButton(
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
                    padding: EdgeInsets.zero,
                    constraints: const BoxConstraints(minWidth: 36, minHeight: 36),
                  ),
                  const Text(
                    'Landlord Settings',
                    style: TextStyle(
                      fontSize: 20,
                      fontWeight: FontWeight.w800,
                      color: AppTheme.brandNavy,
                    ),
                  ),
                  IconButton(
                    onPressed: _showEditProfileModal,
                    icon: const Icon(
                      Icons.circle_outlined,
                      color: AppTheme.brandNavy,
                      size: 22,
                    ),
                    padding: EdgeInsets.zero,
                    constraints: const BoxConstraints(minWidth: 36, minHeight: 36),
                  ),
                ],
              ),
              const SizedBox(height: 20),

              // 1. Owner Profile Card
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(24.0),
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
                    // Avatar Circle
                    Container(
                      width: 68,
                      height: 68,
                      decoration: BoxDecoration(
                        color: avatarBg,
                        shape: BoxShape.circle,
                      ),
                      alignment: Alignment.center,
                      child: Text(
                        initialLetter,
                        style: TextStyle(
                          fontSize: 26,
                          fontWeight: FontWeight.w800,
                          color: avatarText,
                        ),
                      ),
                    ),
                    const SizedBox(height: 14),

                    // Owner Name
                    Text(
                      _owner.name,
                      style: const TextStyle(
                        fontSize: 20,
                        fontWeight: FontWeight.w800,
                        color: AppTheme.brandNavy,
                      ),
                    ),
                    const SizedBox(height: 2),

                    // Email
                    Text(
                      _owner.email,
                      style: const TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w500,
                        color: Color(0xFF64748B),
                      ),
                    ),
                    const SizedBox(height: 16),

                    // Edit Profile Button
                    OutlinedButton(
                      onPressed: _showEditProfileModal,
                      style: OutlinedButton.styleFrom(
                        side: const BorderSide(color: AppTheme.brandCobalt, width: 1.5),
                        shape: const StadiumBorder(),
                        padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 8),
                      ),
                      child: const Text(
                        'Edit Profile',
                        style: TextStyle(
                          fontSize: 14,
                          fontWeight: FontWeight.w700,
                          color: AppTheme.brandCobalt,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 24),

              // PROFILE DETAILS Section
              _buildSectionHeader('PROFILE DETAILS'),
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
                    _buildInfoRow('Email', _owner.email),
                    const SizedBox(height: 10),
                    _buildInfoRow(
                      'House Address',
                      _owner.address?.isNotEmpty == true
                          ? _owner.address!
                          : 'Not set',
                    ),
                    const SizedBox(height: 10),
                    _buildInfoRow(
                      'Occupation',
                      _owner.occupation?.isNotEmpty == true
                          ? _owner.occupation!
                          : 'Not set',
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 24),

              // 1. ACCOUNT INVITATION Section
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
                          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                          decoration: BoxDecoration(
                            color: _owner.isInvitePending ? const Color(0xFFFEF3C7) : const Color(0xFFDCFCE7),
                            borderRadius: BorderRadius.circular(8),
                            border: Border.all(
                              color: _owner.isInvitePending ? const Color(0xFFFDE68A) : const Color(0xFFBBF7D0),
                            ),
                          ),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Icon(
                                _owner.isInvitePending ? Icons.schedule_rounded : Icons.check_circle_rounded,
                                size: 14,
                                color: _owner.isInvitePending ? const Color(0xFFB45309) : const Color(0xFF16A34A),
                              ),
                              const SizedBox(width: 4),
                              Text(
                                _owner.isInvitePending ? 'Invite Pending' : 'Active & Accepted',
                                style: TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w800,
                                  color: _owner.isInvitePending ? const Color(0xFFB45309) : const Color(0xFF16A34A),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    Text(
                      _owner.isInvitePending
                          ? 'This landlord has not signed in with their temporary credentials or changed their password yet.'
                          : 'This landlord has activated their account on the PropertyStack Mobile App.',
                      style: const TextStyle(
                        fontSize: 12,
                        color: Color(0xFF64748B),
                        height: 1.4,
                      ),
                    ),
                    const SizedBox(height: 14),
                    SizedBox(
                      width: double.infinity,
                      height: 44,
                      child: ElevatedButton.icon(
                        onPressed: _owner.isInvitePending && !_isResending && _cooldownSeconds == 0
                            ? _handleResendInvite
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
                                _owner.isInvitePending ? Icons.send_rounded : Icons.check_rounded,
                                size: 18,
                              ),
                        label: Text(
                          _owner.isInvitePending
                              ? (_cooldownSeconds > 0 ? 'Wait ${_cooldownSeconds}s to resend' : 'Resend Invitation Email')
                              : 'Invitation Accepted',
                          style: const TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                        style: ElevatedButton.styleFrom(
                          backgroundColor: _owner.isInvitePending ? AppTheme.brandNavy : const Color(0xFFF1F5F9),
                          foregroundColor: _owner.isInvitePending ? Colors.white : const Color(0xFF94A3B8),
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
              const SizedBox(height: 24),

              // 2. PAYOUT STRATEGY Section
              _buildSectionHeader('PAYOUT STRATEGY'),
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
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        const Text(
                          'Setup Status',
                          style: TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.w600,
                            color: Color(0xFF475569),
                          ),
                        ),
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                          decoration: BoxDecoration(
                            color: isConfigured ? const Color(0xFFDCFCE7) : const Color(0xFFFEF3C7),
                            borderRadius: BorderRadius.circular(6),
                          ),
                          child: Text(
                            _owner.setupStatus,
                            style: TextStyle(
                              fontSize: 11,
                              fontWeight: FontWeight.w800,
                              color: isConfigured ? const Color(0xFF16A34A) : const Color(0xFFD97706),
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 16),
                    SizedBox(
                      width: double.infinity,
                      height: 46,
                      child: OutlinedButton(
                        onPressed: _showConfigurePayoutModal,
                        style: OutlinedButton.styleFrom(
                          side: const BorderSide(color: AppTheme.brandCobalt, width: 1.5),
                          shape: const StadiumBorder(),
                        ),
                        child: const Text(
                          'Configure Payout',
                          style: TextStyle(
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

              // 3. BANK SETTLEMENT Section
              _buildSectionHeader('BANK SETTLEMENT'),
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
                    _buildInfoRow('Bank Name', _owner.bankName ?? '—'),
                    const SizedBox(height: 10),
                    _buildInfoRow('Account Name', _owner.accountName ?? '—'),
                    const SizedBox(height: 10),
                    _buildInfoRow('Account Number', _owner.accountNumber ?? '—'),
                    const SizedBox(height: 10),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        const Text(
                          'KYC Status',
                          style: TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.w500,
                            color: Color(0xFF64748B),
                          ),
                        ),
                        Text(
                          _owner.kycStatus,
                          style: TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.w700,
                            color: _owner.kycStatus == 'Verified'
                                ? const Color(0xFF16A34A)
                                : const Color(0xFFD97706),
                          ),
                        ),
                      ],
                    ),
                    if (_owner.pendingBankChange != null) ...[
                      const SizedBox(height: 14),
                      Container(
                        width: double.infinity,
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: const Color(0xFFFFFBEB),
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(color: const Color(0xFFFDE68A)),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Text(
                              'PENDING LANDLORD APPROVAL',
                              style: TextStyle(
                                fontSize: 10,
                                fontWeight: FontWeight.w800,
                                letterSpacing: 0.5,
                                color: Color(0xFFB45309),
                              ),
                            ),
                            const SizedBox(height: 4),
                            Text(
                              '${nigerianBankMap[_owner.pendingBankChange!.proposedBankCode] ?? _owner.pendingBankChange!.proposedBankCode} · ${_owner.pendingBankChange!.proposedAccountNumber} (${_owner.pendingBankChange!.proposedAccountName})',
                              style: const TextStyle(
                                fontSize: 12,
                                fontWeight: FontWeight.w700,
                                color: AppTheme.brandNavy,
                              ),
                            ),
                            const SizedBox(height: 8),
                            Align(
                              alignment: Alignment.centerRight,
                              child: TextButton(
                                onPressed: () async {
                                  final messenger = ScaffoldMessenger.of(context);
                                  try {
                                    await ref
                                        .read(bankChangeRequestsProvider.notifier)
                                        .cancel(_owner.pendingBankChange!.id);
                                    await ref.read(ownersProvider.notifier).loadOwners();
                                    if (!mounted) return;
                                    setState(() {
                                      _owner = _owner.copyWith(clearPendingBankChange: true);
                                    });
                                    messenger.showSnackBar(
                                      const SnackBar(
                                        content: Text('Pending bank change request cancelled.'),
                                      ),
                                    );
                                  } catch (e) {
                                    if (!mounted) return;
                                    messenger.showSnackBar(
                                      SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
                                    );
                                  }
                                },
                                style: TextButton.styleFrom(
                                  foregroundColor: const Color(0xFFDC2626),
                                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                                  minimumSize: Size.zero,
                                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                                ),
                                child: const Text(
                                  'Cancel Request',
                                  style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                    const SizedBox(height: 16),
                    if (_owner.bankChangeHistory.isNotEmpty) ...[
                      const Align(
                        alignment: Alignment.centerLeft,
                        child: Text(
                          'RECENT BANK CHANGE HISTORY',
                          style: TextStyle(
                            fontSize: 10,
                            fontWeight: FontWeight.w800,
                            letterSpacing: 0.5,
                            color: Color(0xFF94A3B8),
                          ),
                        ),
                      ),
                      const SizedBox(height: 8),
                      ..._owner.bankChangeHistory.take(3).map((item) {
                        final st = (item['status'] as String? ?? 'PENDING').toUpperCase();
                        final propNum = item['proposedAccountNumber'] as String? ?? '';
                        final propBank = item['proposedBankCode'] as String? ?? '';
                        final rejReason = item['rejectionReason'] as String?;
                        final badgeColor = st == 'APPROVED'
                            ? const Color(0xFF16A34A)
                            : st == 'REJECTED'
                                ? const Color(0xFFDC2626)
                                : st == 'PENDING'
                                    ? const Color(0xFFD97706)
                                    : const Color(0xFF64748B);
                        return Container(
                          width: double.infinity,
                          margin: const EdgeInsets.only(bottom: 6),
                          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                          decoration: BoxDecoration(
                            color: const Color(0xFFF8FAFC),
                            borderRadius: BorderRadius.circular(10),
                            border: Border.all(color: const Color(0xFFE2E8F0)),
                          ),
                          child: Row(
                            children: [
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      '${NigerianBanks.getBankName(propBank)} · $propNum',
                                      style: const TextStyle(
                                        fontSize: 12,
                                        fontWeight: FontWeight.w700,
                                        color: AppTheme.brandNavy,
                                      ),
                                    ),
                                    if (rejReason != null && rejReason.isNotEmpty)
                                      Text(
                                        'Reason: $rejReason',
                                        style: const TextStyle(
                                          fontSize: 11,
                                          color: Color(0xFFDC2626),
                                        ),
                                      ),
                                  ],
                                ),
                              ),
                              Text(
                                st,
                                style: TextStyle(
                                  fontSize: 10,
                                  fontWeight: FontWeight.w800,
                                  color: badgeColor,
                                ),
                              ),
                            ],
                          ),
                        );
                      }),
                      const SizedBox(height: 10),
                    ],
                    SizedBox(
                      width: double.infinity,
                      height: 46,
                      child: OutlinedButton(
                        onPressed: _showConfigurePayoutModal,
                        style: OutlinedButton.styleFrom(
                          side: const BorderSide(color: AppTheme.brandCobalt, width: 1.5),
                          shape: const StadiumBorder(),
                        ),
                        child: Text(
                          (_owner.accountNumber?.isNotEmpty == true)
                              ? 'Edit Bank Details'
                              : 'Add Bank Details',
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

              // 4. ASSIGNED PROPERTIES Section
              _buildSectionHeader('ASSIGNED PROPERTIES'),
              const SizedBox(height: 8),
              if (_owner.assignedProperties.isEmpty)
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(20),
                  decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius: BorderRadius.circular(16),
                    border: Border.all(color: const Color(0xFFE2E8F0)),
                  ),
                  child: const Center(
                    child: Text(
                      'No properties assigned yet.',
                      style: TextStyle(color: Color(0xFF94A3B8), fontSize: 14),
                    ),
                  ),
                )
              else
                ..._owner.assignedProperties.map(
                  (prop) => Padding(
                    padding: const EdgeInsets.only(bottom: 8.0),
                    child: Container(
                      padding: const EdgeInsets.all(16),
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
                                    fontSize: 16,
                                    fontWeight: FontWeight.w800,
                                    color: AppTheme.brandNavy,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  prop.unitInfo,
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
                  ),
                ),
              const SizedBox(height: 10),

              // + Assign Property Text Button
              GestureDetector(
                onTap: _showAssignPropertyModal,
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6.0),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: const [
                      Text(
                        '+ Assign Property',
                        style: TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w700,
                          color: AppTheme.brandCobalt,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 28),

              // 5. Bottom Danger Action: Delete Owner
              InkWell(
                onTap: _showDeleteOwnerDialog,
                borderRadius: BorderRadius.circular(16),
                child: Container(
                  width: double.infinity,
                  height: 52,
                  decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius: BorderRadius.circular(16),
                    border: Border.all(color: const Color(0xFFE2E8F0)),
                  ),
                  alignment: Alignment.center,
                  child: const Text(
                    'Delete Owner',
                    style: TextStyle(
                      fontSize: 16,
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

  Widget _buildInfoRow(String label, String value) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Text(
          label,
          style: const TextStyle(
            fontSize: 14,
            fontWeight: FontWeight.w500,
            color: Color(0xFF64748B),
          ),
        ),
        Text(
          value,
          style: const TextStyle(
            fontSize: 14,
            fontWeight: FontWeight.w700,
            color: AppTheme.brandNavy,
          ),
        ),
      ],
    );
  }
}
