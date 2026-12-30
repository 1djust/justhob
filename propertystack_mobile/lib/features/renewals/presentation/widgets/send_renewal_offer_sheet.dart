import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';
import '../renewals_notifier.dart';

class SendRenewalOfferSheet extends ConsumerStatefulWidget {
  final String leaseId;
  final String tenantName;
  final String propertyLabel;
  final double currentRent;
  final DateTime? currentEndDate;
  final bool requireLandlordApproval;

  const SendRenewalOfferSheet({
    super.key,
    required this.leaseId,
    required this.tenantName,
    required this.propertyLabel,
    required this.currentRent,
    this.currentEndDate,
    this.requireLandlordApproval = true,
  });

  static Future<bool?> show(
    BuildContext context, {
    required String leaseId,
    required String tenantName,
    required String propertyLabel,
    required double currentRent,
    DateTime? currentEndDate,
    bool requireLandlordApproval = true,
  }) {
    return showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => SendRenewalOfferSheet(
        leaseId: leaseId,
        tenantName: tenantName,
        propertyLabel: propertyLabel,
        currentRent: currentRent,
        currentEndDate: currentEndDate,
        requireLandlordApproval: requireLandlordApproval,
      ),
    );
  }

  @override
  ConsumerState<SendRenewalOfferSheet> createState() =>
      _SendRenewalOfferSheetState();
}

class _SendRenewalOfferSheetState extends ConsumerState<SendRenewalOfferSheet> {
  final _formKey = GlobalKey<FormState>();
  late final TextEditingController _rentController;
  final TextEditingController _termsController = TextEditingController();
  late DateTime _startDate;
  late DateTime _endDate;
  bool _isSubmitting = false;

  @override
  void initState() {
    super.initState();
    _rentController = TextEditingController(
      text: widget.currentRent > 0 ? widget.currentRent.toStringAsFixed(0) : '',
    );
    final baseEnd = widget.currentEndDate ?? DateTime.now();
    _startDate = DateTime(baseEnd.year, baseEnd.month, baseEnd.day)
        .add(const Duration(days: 1));
    _endDate = DateTime(_startDate.year + 1, _startDate.month, _startDate.day)
        .subtract(const Duration(days: 1));
  }

  @override
  void dispose() {
    _rentController.dispose();
    _termsController.dispose();
    super.dispose();
  }

  Future<void> _pickDate({required bool isStart}) async {
    final initial = isStart ? _startDate : _endDate;
    final picked = await showDatePicker(
      context: context,
      initialDate: initial,
      firstDate: DateTime(2020),
      lastDate: DateTime(2040),
    );
    if (picked == null) return;
    setState(() {
      if (isStart) {
        _startDate = picked;
        if (!_endDate.isAfter(_startDate)) {
          _endDate = DateTime(picked.year + 1, picked.month, picked.day)
              .subtract(const Duration(days: 1));
        }
      } else {
        _endDate = picked;
      }
    });
  }

  Future<void> _submit() async {
    if (!(_formKey.currentState?.validate() ?? false)) return;
    if (!_endDate.isAfter(_startDate)) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('End date must be after the start date.'),
          backgroundColor: Color(0xFFEF4444),
        ),
      );
      return;
    }

    final parsedRent =
        double.tryParse(_rentController.text.replaceAll(',', '').trim());
    if (parsedRent == null || parsedRent <= 0) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Enter a valid positive yearly rent amount.'),
          backgroundColor: Color(0xFFEF4444),
        ),
      );
      return;
    }

    setState(() => _isSubmitting = true);
    try {
      final dateFmt = DateFormat('yyyy-MM-dd');
      final awaitingApproval =
          await ref.read(renewalsActionsProvider).sendRenewalOffer(
                leaseId: widget.leaseId,
                newRent: parsedRent,
                newStartDate: dateFmt.format(_startDate),
                newEndDate: dateFmt.format(_endDate),
                terms: _termsController.text,
              );
      if (mounted) {
        Navigator.pop(context, true);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              awaitingApproval
                  ? 'Proposal sent to landlord for approval before reaching the tenant.'
                  : 'Renewal offer sent directly to ${widget.tenantName}.',
            ),
            behavior: SnackBarBehavior.floating,
            backgroundColor: AppTheme.successColor,
          ),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(e.toString().replaceFirst('Exception: ', '')),
            behavior: SnackBarBehavior.floating,
            backgroundColor: const Color(0xFFEF4444),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _isSubmitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final surface = AppTheme.surfaceColor(context);
    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);
    final hairline = AppTheme.hairlineBorder(context);
    final cobalt = AppTheme.cobalt(context);
    final displayDate = DateFormat('dd MMM yyyy');

    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
      child: Container(
        decoration: BoxDecoration(
          color: surface,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
        ),
        padding: const EdgeInsets.fromLTRB(20, 12, 20, 24),
        child: SafeArea(
          child: SingleChildScrollView(
            child: Form(
              key: _formKey,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Center(
                    child: Container(
                      width: 38,
                      height: 4,
                      decoration: BoxDecoration(
                        color: hairline,
                        borderRadius: BorderRadius.circular(2),
                      ),
                    ),
                  ),
                  const SizedBox(height: 16),
                  Text(
                    'Renew Lease',
                    style: TextStyle(
                      fontSize: 20,
                      fontWeight: FontWeight.w800,
                      color: inkPrimary,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    '${widget.tenantName} · ${widget.propertyLabel}',
                    style: TextStyle(fontSize: 13, color: inkSecondary),
                  ),
                  const SizedBox(height: 14),
                  Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: AppTheme.statusBg(
                        context,
                        widget.requireLandlordApproval
                            ? AppTheme.warningColor
                            : AppTheme.brandCobalt,
                      ),
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(
                        color: AppTheme.statusBorder(
                          context,
                          widget.requireLandlordApproval
                              ? AppTheme.warningColor
                              : AppTheme.brandCobalt,
                        ),
                      ),
                    ),
                    child: Row(
                      children: [
                        Icon(
                          widget.requireLandlordApproval
                              ? Icons.verified_user_outlined
                              : Icons.send_outlined,
                          size: 18,
                          color: widget.requireLandlordApproval
                              ? AppTheme.warningInk(context)
                              : cobalt,
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Text(
                            widget.requireLandlordApproval
                                ? 'Landlord approval is enabled. The landlord must approve this rent and term proposal before it is sent to the tenant.'
                                : 'Landlord approval is bypassed. This offer will be sent directly to the tenant.',
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w600,
                              color: inkPrimary,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 16),
                  Text(
                    'Proposed Yearly Rent (₦)',
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                      color: inkSecondary,
                    ),
                  ),
                  const SizedBox(height: 6),
                  TextFormField(
                    controller: _rentController,
                    keyboardType:
                        const TextInputType.numberWithOptions(decimal: true),
                    decoration: InputDecoration(
                      prefixText: '₦ ',
                      hintText: 'e.g. 1200000',
                      border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(12),
                        borderSide: BorderSide(color: hairline),
                      ),
                    ),
                    validator: (val) {
                      final parsed = double.tryParse(
                        (val ?? '').replaceAll(',', '').trim(),
                      );
                      if (parsed == null || parsed <= 0) {
                        return 'Enter a valid yearly rent amount';
                      }
                      return null;
                    },
                  ),
                  const SizedBox(height: 16),
                  Row(
                    children: [
                      Expanded(
                        child: _DateField(
                          label: 'New Start Date',
                          value: displayDate.format(_startDate),
                          onTap: () => _pickDate(isStart: true),
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: _DateField(
                          label: 'New End Date',
                          value: displayDate.format(_endDate),
                          onTap: () => _pickDate(isStart: false),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 16),
                  Text(
                    'Updated Terms / Notes (Optional)',
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                      color: inkSecondary,
                    ),
                  ),
                  const SizedBox(height: 6),
                  TextFormField(
                    controller: _termsController,
                    maxLines: 3,
                    decoration: InputDecoration(
                      hintText:
                          'Add service charge notes, payment schedule, or renewal conditions...',
                      border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(12),
                        borderSide: BorderSide(color: hairline),
                      ),
                    ),
                  ),
                  const SizedBox(height: 20),
                  SizedBox(
                    height: 48,
                    child: ElevatedButton(
                      onPressed: _isSubmitting ? null : _submit,
                      style: ElevatedButton.styleFrom(
                        backgroundColor: AppTheme.brandCobalt,
                        foregroundColor: Colors.white,
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(14),
                        ),
                      ),
                      child: _isSubmitting
                          ? const SizedBox(
                              width: 20,
                              height: 20,
                              child: CircularProgressIndicator(
                                strokeWidth: 2,
                                color: Colors.white,
                              ),
                            )
                          : Text(
                              widget.requireLandlordApproval
                                  ? 'Send for Landlord Approval'
                                  : 'Send Renewal Offer',
                              style: const TextStyle(
                                fontSize: 14,
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _DateField extends StatelessWidget {
  final String label;
  final String value;
  final VoidCallback onTap;

  const _DateField({
    required this.label,
    required this.value,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final hairline = AppTheme.hairlineBorder(context);
    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          label,
          style: TextStyle(
            fontSize: 12,
            fontWeight: FontWeight.w700,
            color: inkSecondary,
          ),
        ),
        const SizedBox(height: 6),
        InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(12),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 14),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: hairline),
            ),
            child: Row(
              children: [
                Icon(Icons.calendar_today_outlined,
                    size: 16, color: AppTheme.cobalt(context)),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    value,
                    style: TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                      color: inkPrimary,
                    ),
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}
