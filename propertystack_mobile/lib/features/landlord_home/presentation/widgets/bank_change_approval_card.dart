import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';
import '../../../../core/utils/nigerian_banks.dart';
import '../../../auth/presentation/auth_notifier.dart';
import '../../../owners/data/bank_change_requests_repository.dart';
import '../../../owners/presentation/bank_change_requests_notifier.dart';

class BankChangeApprovalCard extends ConsumerStatefulWidget {
  const BankChangeApprovalCard({super.key});

  @override
  ConsumerState<BankChangeApprovalCard> createState() =>
      _BankChangeApprovalCardState();
}

class _BankChangeApprovalCardState
    extends ConsumerState<BankChangeApprovalCard> {
  String? _processingId;

  Future<void> _handleApprove(BankChangeRequestModel req) async {
    setState(() => _processingId = req.id);
    try {
      await ref.read(bankChangeRequestsProvider.notifier).approve(req.id);
      await ref.read(authStateProvider.notifier).checkAuth();
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Bank account change approved! Tenants now see the updated account.',
          ),
          backgroundColor: Color(0xFF16A34A),
          behavior: SnackBarBehavior.floating,
        ),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(e.toString().replaceFirst('Exception: ', '')),
          backgroundColor: const Color(0xFFDC2626),
          behavior: SnackBarBehavior.floating,
        ),
      );
    } finally {
      if (mounted) setState(() => _processingId = null);
    }
  }

  Future<void> _handleReject(BankChangeRequestModel req) async {
    final reasonController = TextEditingController();
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
        title: Text(
          'Reject Bank Change?',
          style: TextStyle(
            fontSize: 18,
            fontWeight: FontWeight.w800,
            color: AppTheme.inkPrimary(ctx),
          ),
        ),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'Your current active bank account will continue showing to tenants.',
              style: TextStyle(fontSize: 13, color: AppTheme.inkSecondary(ctx)),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: reasonController,
              maxLines: 2,
              decoration: InputDecoration(
                labelText: 'Reason (Optional)',
                hintText: 'Tell your manager why you declined...',
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(10),
                ),
              ),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          ElevatedButton(
            onPressed: () => Navigator.pop(ctx, true),
            style: ElevatedButton.styleFrom(
              backgroundColor: const Color(0xFFDC2626),
              foregroundColor: Colors.white,
              minimumSize: const Size(0, 40),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(10),
              ),
            ),
            child: const Text('Reject Change'),
          ),
        ],
      ),
    );

    if (confirmed != true) return;

    setState(() => _processingId = req.id);
    try {
      await ref
          .read(bankChangeRequestsProvider.notifier)
          .reject(req.id, reason: reasonController.text.trim());
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Bank change rejected. Your current account remains active.',
          ),
          behavior: SnackBarBehavior.floating,
        ),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(e.toString().replaceFirst('Exception: ', '')),
          backgroundColor: const Color(0xFFDC2626),
          behavior: SnackBarBehavior.floating,
        ),
      );
    } finally {
      if (mounted) setState(() => _processingId = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(bankChangeRequestsProvider);
    final pending = (state.valueOrNull ?? [])
        .where((r) => r.status == 'PENDING')
        .toList();

    if (pending.isEmpty) return const SizedBox.shrink();

    final surface = AppTheme.surfaceColor(context);
    final elevated = AppTheme.elevatedSurfaceColor(context);
    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);
    final hairline = AppTheme.hairlineBorder(context);
    final cobalt = AppTheme.cobalt(context);
    final dangerInk = AppTheme.dangerInk(context);
    final warningInk = AppTheme.warningInk(context);

    return Column(
      children: pending.map((req) {
        final isProcessing = _processingId == req.id;
        final currentBank = NigerianBanks.getBankName(req.currentBankCode);
        final proposedBank = NigerianBanks.getBankName(req.proposedBankCode);

        return Container(
          width: double.infinity,
          margin: const EdgeInsets.only(bottom: 16),
          decoration: BoxDecoration(
            color: surface,
            borderRadius: BorderRadius.circular(18),
            border: Border.all(
              color: AppTheme.statusBorder(context, AppTheme.warningColor),
              width: 1.2,
            ),
            boxShadow: AppTheme.cardShadow(context),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                width: double.infinity,
                padding:
                    const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                decoration: BoxDecoration(
                  color: AppTheme.statusBg(context, AppTheme.warningColor),
                  borderRadius: const BorderRadius.vertical(top: Radius.circular(17)),
                  border: Border(
                    bottom: BorderSide(
                      color: AppTheme.statusBorder(context, AppTheme.warningColor),
                    ),
                  ),
                ),
                child: Row(
                  children: [
                    Icon(
                      Icons.verified_user_outlined,
                      color: warningInk,
                      size: 18,
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'Bank Account Change Approval Required',
                            style: TextStyle(
                              fontSize: 13,
                              fontWeight: FontWeight.w800,
                              color: inkPrimary,
                            ),
                          ),
                          if (req.requesterName != null)
                            Text(
                              'Requested by ${req.requesterName}',
                              style: TextStyle(
                                fontSize: 11,
                                fontWeight: FontWeight.w500,
                                color: inkSecondary,
                              ),
                            ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Container(
                      width: double.infinity,
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: elevated,
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: hairline),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'CURRENT ACTIVE ACCOUNT',
                            style: TextStyle(
                              fontSize: 10,
                              fontWeight: FontWeight.w800,
                              letterSpacing: 0.5,
                              color: inkSecondary,
                            ),
                          ),
                          const SizedBox(height: 4),
                          Text(
                            req.currentAccountNumber ?? '—',
                            style: TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w800,
                              color: inkPrimary,
                            ),
                          ),
                          Text(
                            '${currentBank != 'N/A' ? currentBank : 'Bank'}${req.currentAccountName?.isNotEmpty == true ? ' · ${req.currentAccountName}' : ''}',
                            style: TextStyle(
                              fontSize: 12,
                              color: inkSecondary,
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 10),
                    Container(
                      width: double.infinity,
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: AppTheme.statusBg(context, AppTheme.brandCobalt),
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(
                          color: AppTheme.statusBorder(context, AppTheme.brandCobalt),
                        ),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'PROPOSED NEW ACCOUNT',
                            style: TextStyle(
                              fontSize: 10,
                              fontWeight: FontWeight.w800,
                              letterSpacing: 0.5,
                              color: cobalt,
                            ),
                          ),
                          const SizedBox(height: 4),
                          Text(
                            req.proposedAccountNumber,
                            style: TextStyle(
                              fontSize: 15,
                              fontWeight: FontWeight.w800,
                              color: inkPrimary,
                            ),
                          ),
                          Text(
                            '${proposedBank != 'N/A' ? proposedBank : 'Bank'} · ${req.proposedAccountName}',
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w600,
                              color: inkSecondary,
                            ),
                          ),
                        ],
                      ),
                    ),
                    if (req.reason != null && req.reason!.isNotEmpty) ...[
                      const SizedBox(height: 10),
                      Text(
                        'Reason: ${req.reason}',
                        style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w500,
                          color: inkSecondary,
                        ),
                      ),
                    ],
                    const SizedBox(height: 14),
                    Row(
                      children: [
                        Expanded(
                          child: OutlinedButton(
                            onPressed:
                                isProcessing ? null : () => _handleReject(req),
                            style: OutlinedButton.styleFrom(
                              minimumSize: const Size(0, 44),
                              foregroundColor: dangerInk,
                              side: BorderSide(
                                color: AppTheme.statusBorder(
                                  context,
                                  AppTheme.dangerColor,
                                ),
                              ),
                              shape: RoundedRectangleBorder(
                                borderRadius: BorderRadius.circular(10),
                              ),
                            ),
                            child: const Text(
                              'Reject',
                              style: TextStyle(fontWeight: FontWeight.w700),
                            ),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: ElevatedButton(
                            onPressed:
                                isProcessing ? null : () => _handleApprove(req),
                            style: ElevatedButton.styleFrom(
                              minimumSize: const Size(0, 44),
                              backgroundColor: AppTheme.brandCobalt,
                              foregroundColor: Colors.white,
                              elevation: 0,
                              shape: RoundedRectangleBorder(
                                borderRadius: BorderRadius.circular(10),
                              ),
                            ),
                            child: isProcessing
                                ? const SizedBox(
                                    width: 18,
                                    height: 18,
                                    child: CircularProgressIndicator(
                                      color: Colors.white,
                                      strokeWidth: 2,
                                    ),
                                  )
                                : const Text(
                                    'Approve',
                                    style:
                                        TextStyle(fontWeight: FontWeight.w700),
                                  ),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ],
          ),
        );
      }).toList(),
    );
  }
}
