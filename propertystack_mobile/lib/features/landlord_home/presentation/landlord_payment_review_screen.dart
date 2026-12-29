import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';
import 'package:printing/printing.dart';
import '../../../../core/services/receipt_service.dart';
import '../../../../core/services/lifecycle_service.dart';
import '../../../../shared/domain/tenant.dart';
import '../../../../shared/domain/property.dart';
import 'landlord_payments_notifier.dart';
import '../../auth/presentation/auth_notifier.dart';
import '../data/landlord_payments_repository.dart';
import '../../tenants/presentation/tenants_notifier.dart';
import '../../../../shared/domain/payment.dart';
import '../../../../core/utils/nigerian_banks.dart';
import '../../auth/domain/user.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';

class LandlordPaymentReviewScreen extends ConsumerStatefulWidget {
  final Payment payment;

  const LandlordPaymentReviewScreen({
    super.key,
    required this.payment,
  });

  @override
  ConsumerState<LandlordPaymentReviewScreen> createState() => _LandlordPaymentReviewScreenState();
}

class _LandlordPaymentReviewScreenState extends ConsumerState<LandlordPaymentReviewScreen> {
  bool _isActionLoading = false;

  @override
  Widget build(BuildContext context) {
    final paymentsAsync = ref.watch(landlordPaymentsProvider);
    final authUser = ref.watch(authStateProvider).valueOrNull;
    final isManager = authUser != null &&
        (authUser.role == 'PROPERTY_MANAGER' ||
            authUser.globalRole == 'PROPERTY_MANAGER' ||
            authUser.workspaces.any((m) => m.role == 'PROPERTY_MANAGER'));
    final payment = paymentsAsync.maybeWhen(
      data: (list) => list.firstWhere(
        (p) => p.id == widget.payment.id,
        orElse: () => widget.payment,
      ),
      orElse: () => widget.payment,
    );

    final currencyFormatter = NumberFormat.currency(symbol: '₦', decimalDigits: 2);
    final dateFormatter = DateFormat('MMM dd, yyyy');

    final leaseMap = payment.lease;
    final tenantName = leaseMap?['tenant']?['name'] ?? 'Tenant';
    final propertyName = leaseMap?['property']?['name'] != null
        ? "${leaseMap!['property']['name']}${leaseMap['unit']?['unitNumber'] != null ? ', Unit ${leaseMap['unit']['unitNumber']}' : ''}"
        : "Assigned Property";

    final formattedDueDate = dateFormatter.format(payment.dueDate);
    final categoryName = payment.note != null && payment.note!.isNotEmpty
        ? payment.note!
        : 'Monthly Rent';

    // Status mapping
    Color statusColor;
    Color statusBg;
    String statusLabel;

    switch (payment.status) {
      case 'PAID':
        statusColor = AppTheme.successInk(context);
        statusBg = AppTheme.statusBg(context, AppTheme.successColor);
        statusLabel = 'Paid';
        break;
      case 'PARTIALLY_PAID':
        statusColor = AppTheme.cobalt(context);
        statusBg = AppTheme.statusBg(context, AppTheme.brandCobalt);
        statusLabel = 'Partially Paid';
        break;
      case 'REJECTED':
        statusColor = AppTheme.dangerInk(context);
        statusBg = AppTheme.statusBg(context, AppTheme.dangerColor);
        statusLabel = 'Rejected';
        break;
      case 'OVERDUE':
        statusColor = AppTheme.dangerInk(context);
        statusBg = AppTheme.statusBg(context, AppTheme.dangerColor);
        statusLabel = 'Overdue';
        break;
      case 'UNDER_REVIEW':
        statusColor = AppTheme.warningInk(context);
        statusBg = AppTheme.statusBg(context, AppTheme.warningColor);
        statusLabel = 'Pending Review';
        break;
      case 'PENDING':
      default:
        statusColor = AppTheme.warningInk(context);
        statusBg = AppTheme.statusBg(context, AppTheme.warningColor);
        statusLabel = 'Pending';
        break;
    }

    // Proof image parsing
    ImageProvider? proofImage;
    if (payment.proofUrl != null && payment.proofUrl!.isNotEmpty) {
      final urlStr = payment.proofUrl!;
      if (urlStr.startsWith('data:image')) {
        try {
          final commaIndex = urlStr.indexOf(',');
          if (commaIndex != -1) {
            final base64Str = urlStr.substring(commaIndex + 1);
            proofImage = MemoryImage(base64Decode(base64Str));
          }
        } catch (e) {
          debugPrint('[LandlordPaymentReviewScreen] Base64 error: $e');
        }
      } else if (urlStr.startsWith('http')) {
        proofImage = NetworkImage(urlStr);
      } else if (urlStr.startsWith('/')) {
        // Relative API URL (e.g. /uploads/proof.jpg)
        proofImage = NetworkImage('http://10.0.2.2:3001$urlStr');
      }
    }

    return Scaffold(
      backgroundColor: AppTheme.scaffoldColor(context),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.symmetric(horizontal: 20.0, vertical: 16.0),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // 1. Top Header Bar
              _buildTopHeader(context),
              const SizedBox(height: 24),

              // 2. Main Payment Record Card
              _buildPaymentRecordCard(
                payment: payment,
                tenantName: tenantName,
                propertyName: propertyName,
                formattedDueDate: formattedDueDate,
                categoryName: categoryName,
                statusLabel: statusLabel,
                statusColor: statusColor,
                statusBg: statusBg,
                currencyFormatter: currencyFormatter,
              ),
              const SizedBox(height: 16),

              // Tenant Receiving Rent Payment Account
              _buildReceivingAccountCard(context, authUser, isManager: isManager),
              const SizedBox(height: 24),              // Proof Image Preview / Submitted Receipt Box / Overdue Banner
              if (payment.status == 'OVERDUE') ...[
                Text(
                  'Invoice & Proof Status',
                  style: TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w800,
                    color: AppTheme.inkPrimary(context),
                  ),
                ),
                const SizedBox(height: 10),
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(18),
                  decoration: BoxDecoration(
                    color: AppTheme.statusBg(context, AppTheme.dangerColor),
                    borderRadius: BorderRadius.circular(20),
                    border: Border.all(
                        color: AppTheme.statusBorder(
                            context, AppTheme.dangerColor)),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Container(
                            width: 40,
                            height: 40,
                            decoration: BoxDecoration(
                              color: AppTheme.dangerColor,
                              borderRadius: BorderRadius.circular(12),
                            ),
                            child: const Icon(Icons.error_outline_rounded,
                                color: Colors.white, size: 22),
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  'Overdue Invoice — No Proof Submitted',
                                  style: TextStyle(
                                      fontSize: 14,
                                      fontWeight: FontWeight.w800,
                                      color: AppTheme.dangerInk(context)),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  'Due Date: $formattedDueDate | Balance: ${currencyFormatter.format(payment.amount - (payment.amountPaid ?? 0))}',
                                  style: TextStyle(
                                      fontSize: 12,
                                      color: AppTheme.dangerInk(context),
                                      fontWeight: FontWeight.w600),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 12),
                      Text(
                        'This invoice is past due. The resident has not uploaded or submitted any proof of payment.',
                        style: TextStyle(
                            fontSize: 12,
                            color: AppTheme.inkPrimary(context),
                            fontWeight: FontWeight.w500),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 24),
              ] else if (proofImage != null) ...[
                Text(
                  'Submitted Receipt / Proof',
                  style: TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w800,
                    color: AppTheme.inkPrimary(context),
                  ),
                ),
                const SizedBox(height: 10),
                GestureDetector(
                  onTap: () => _showFullScreenImage(context, proofImage!),
                  child: Container(
                    height: 200,
                    width: double.infinity,
                    decoration: BoxDecoration(
                      color: AppTheme.surfaceColor(context),
                      borderRadius: BorderRadius.circular(18),
                      border:
                          Border.all(color: AppTheme.hairlineBorder(context)),
                      boxShadow: AppTheme.cardShadow(context),
                    ),
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(18),
                      child: Stack(
                        fit: StackFit.expand,
                        children: [
                          Image(image: proofImage, fit: BoxFit.cover),
                          Positioned(
                            right: 12,
                            bottom: 12,
                            child: Container(
                              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                              decoration: BoxDecoration(
                                color: Colors.black.withAlpha(160),
                                borderRadius: BorderRadius.circular(10),
                              ),
                              child: const Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Icon(Icons.zoom_in_rounded, color: Colors.white, size: 14),
                                  SizedBox(width: 4),
                                  Text(
                                    'Tap to expand',
                                    style: TextStyle(color: Colors.white, fontSize: 11, fontWeight: FontWeight.w600),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 24),
              ] else if (payment.status == 'UNDER_REVIEW' || payment.status == 'PENDING') ...[
                Text(
                  'Submitted Receipt / Proof',
                  style: TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w800,
                    color: AppTheme.inkPrimary(context),
                  ),
                ),
                const SizedBox(height: 10),
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(18),
                  decoration: BoxDecoration(
                    color: AppTheme.statusBg(context, AppTheme.brandCobalt),
                    borderRadius: BorderRadius.circular(20),
                    border: Border.all(
                        color: AppTheme.statusBorder(
                            context, AppTheme.brandCobalt)),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Container(
                            width: 40,
                            height: 40,
                            decoration: BoxDecoration(
                              color: AppTheme.brandCobalt,
                              borderRadius: BorderRadius.circular(12),
                            ),
                            child: const Icon(Icons.receipt_long_rounded,
                                color: Colors.white, size: 22),
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  'Bank Transfer Advice — $tenantName',
                                  style: TextStyle(
                                      fontSize: 14,
                                      fontWeight: FontWeight.w800,
                                      color: AppTheme.infoInk(context)),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  payment.receiptId != null
                                      ? 'Ref: ${payment.receiptId}'
                                      : 'Payment ID: #${payment.id.length > 8 ? payment.id.substring(0, 8).toUpperCase() : payment.id.toUpperCase()}',
                                  style: TextStyle(
                                      fontSize: 12,
                                      color: AppTheme.cobalt(context),
                                      fontWeight: FontWeight.w600),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 14),
                      Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: AppTheme.surfaceColor(context),
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(
                              color: AppTheme.statusBorder(
                                  context, AppTheme.brandCobalt)),
                        ),
                        child: Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            Text('Proof Status:',
                                style: TextStyle(
                                    fontSize: 12,
                                    color: AppTheme.inkSecondary(context),
                                    fontWeight: FontWeight.w500)),
                            Container(
                              padding: const EdgeInsets.symmetric(
                                  horizontal: 8, vertical: 3),
                              decoration: BoxDecoration(
                                color: AppTheme.statusBg(
                                    context, AppTheme.warningColor),
                                borderRadius: BorderRadius.circular(8),
                              ),
                              child: Text(
                                'Awaiting Manager Review',
                                style: TextStyle(
                                    fontSize: 11,
                                    fontWeight: FontWeight.w800,
                                    color: AppTheme.warningInk(context)),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 24),
              ],

              // Tenant Note Container (if present)
              if (payment.note != null && payment.note!.isNotEmpty) ...[
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(16),
                  decoration: BoxDecoration(
                    color: AppTheme.surfaceColor(context),
                    borderRadius: BorderRadius.circular(16),
                    border:
                        Border.all(color: AppTheme.hairlineBorder(context)),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'TENANT NOTE',
                        style: TextStyle(
                          fontSize: 10,
                          fontWeight: FontWeight.w800,
                          color: AppTheme.inkSecondary(context),
                          letterSpacing: 0.8,
                        ),
                      ),
                      const SizedBox(height: 6),
                      Text(
                        payment.note!,
                        style: TextStyle(
                            fontSize: 14,
                            color: AppTheme.inkPrimary(context),
                            fontWeight: FontWeight.w500),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 24),
              ],

              // Certified Digital Receipt View (if PAID)
              if (payment.status == 'PAID') ...[
                _buildCertifiedReceiptCard(
                  payment: payment,
                  tenantName: tenantName,
                  propertyName: propertyName,
                  currencyFormatter: currencyFormatter,
                ),
                const SizedBox(height: 24),
              ],

              // Rejection Reason Banner (if rejected)
              if (payment.status == 'REJECTED' && payment.rejectionReason != null) ...[
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(16),
                  decoration: BoxDecoration(
                    color: AppTheme.statusBg(context, AppTheme.dangerColor),
                    borderRadius: BorderRadius.circular(16),
                    border: Border.all(
                        color: AppTheme.statusBorder(
                            context, AppTheme.dangerColor)),
                  ),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Icon(Icons.cancel_rounded,
                          color: AppTheme.dangerInk(context), size: 20),
                      const SizedBox(width: 12),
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
                                  letterSpacing: 0.8),
                            ),
                            const SizedBox(height: 4),
                            Text(
                              payment.rejectionReason!,
                              style: TextStyle(
                                  fontSize: 14,
                                  fontWeight: FontWeight.w600,
                                  color: AppTheme.inkPrimary(context)),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 24),
              ],

              // 3. Payment Timeline Section
              Text(
                'Payment Timeline',
                style: TextStyle(
                  fontSize: 18,
                  fontWeight: FontWeight.w800,
                  color: AppTheme.inkPrimary(context),
                  letterSpacing: -0.4,
                ),
              ),
              const SizedBox(height: 16),
              _buildTimelineSection(tenantName, formattedDueDate, payment.status),
              const SizedBox(height: 32),

              // 4. Actions: Approve, Reject, Send Reminder (Property Manager Only)
              if (isManager && (payment.status == 'UNDER_REVIEW' || payment.status == 'PENDING')) ...[
                Row(
                  children: [
                    // Approve Button
                    Expanded(
                      child: SizedBox(
                        height: 52,
                        child: ElevatedButton.icon(
                          onPressed: _isActionLoading ? null : () => _showApproveBottomSheet(context, payment),
                          icon: const Icon(Icons.check_circle_rounded, size: 20),
                          label: const Text('Approve', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
                          style: ElevatedButton.styleFrom(
                            backgroundColor: const Color(0xFF16A34A), // Emerald
                            foregroundColor: Colors.white,
                            elevation: 0,
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(width: 12),

                    // Reject Button
                    Expanded(
                      child: SizedBox(
                        height: 52,
                        child: ElevatedButton.icon(
                          onPressed: _isActionLoading ? null : () => _showRejectBottomSheet(context, payment),
                          icon: const Icon(Icons.cancel_rounded, size: 20),
                          label: const Text('Reject', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
                          style: ElevatedButton.styleFrom(
                            backgroundColor: const Color(0xFFDC2626), // Red
                            foregroundColor: Colors.white,
                            elevation: 0,
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
              ],

              // Send Reminder Button (Property Manager Only)
              if (isManager && payment.status != 'PAID')
                SizedBox(
                  width: double.infinity,
                  height: 52,
                  child: ElevatedButton(
                    onPressed: _isActionLoading ? null : () => _showSendReminderBottomSheet(context, payment, tenantName),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: AppTheme.brandCobalt,
                      foregroundColor: Colors.white,
                      elevation: 0,
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                    ),
                    child: const Text(
                      'Send Reminder',
                      style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
                    ),
                  ),
                ),

              // Read-only banner for Landlord accounts
              if (!isManager && (payment.status == 'UNDER_REVIEW' || payment.status == 'PENDING'))
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(16),
                  decoration: BoxDecoration(
                    color: AppTheme.statusBg(context, AppTheme.brandCobalt),
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(
                        color: AppTheme.statusBorder(
                            context, AppTheme.brandCobalt)),
                  ),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Icon(Icons.verified_user_outlined,
                          color: AppTheme.cobalt(context), size: 20),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'Pending Property Manager Verification',
                              style: TextStyle(
                                fontSize: 13,
                                fontWeight: FontWeight.w700,
                                color: AppTheme.inkPrimary(context),
                              ),
                            ),
                            const SizedBox(height: 4),
                            Text(
                              'Your property manager will confirm receipt and approve this payment.',
                              style: TextStyle(
                                fontSize: 12,
                                color: AppTheme.inkSecondary(context),
                                height: 1.4,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              const SizedBox(height: 24),
            ],
          ),
        ),
      ),
    );
  }

  /// 1. Top Header with Circular Back Button & Title
  Widget _buildTopHeader(BuildContext context) {
    return Row(
      children: [
        InkWell(
          onTap: () => context.pop(),
          borderRadius: BorderRadius.circular(20),
          child: Container(
            width: 42,
            height: 42,
            decoration: BoxDecoration(
              color: AppTheme.surfaceColor(context),
              shape: BoxShape.circle,
              border: Border.all(color: AppTheme.hairlineBorder(context)),
              boxShadow: AppTheme.cardShadow(context),
            ),
            child: Icon(
              Icons.chevron_left_rounded,
              color: AppTheme.inkPrimary(context),
              size: 26,
            ),
          ),
        ),
        const SizedBox(width: 14),
        Expanded(
          child: Text(
            'Payment Record',
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              fontSize: 22,
              fontWeight: FontWeight.w800,
              color: AppTheme.inkPrimary(context),
              letterSpacing: -0.5,
            ),
          ),
        ),
      ],
    );
  }

  /// 2. Main Payment Record Details Card
  Widget _buildPaymentRecordCard({
    required Payment payment,
    required String tenantName,
    required String propertyName,
    required String formattedDueDate,
    required String categoryName,
    required String statusLabel,
    required Color statusColor,
    required Color statusBg,
    required NumberFormat currencyFormatter,
  }) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(24),
      decoration: BoxDecoration(
        color: AppTheme.surfaceColor(context),
        borderRadius: BorderRadius.circular(24),
        border: Border.all(color: AppTheme.hairlineBorder(context)),
        boxShadow: AppTheme.cardShadow(context),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Wrap(
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: 12,
            runSpacing: 8,
            children: [
              Container(
                width: 48,
                height: 48,
                decoration: BoxDecoration(
                  color: AppTheme.softTint(context, AppTheme.brandCobalt),
                  borderRadius: BorderRadius.circular(14),
                ),
                child: Icon(
                  Icons.article_outlined,
                  color: AppTheme.cobalt(context),
                  size: 24,
                ),
              ),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 5),
                decoration: BoxDecoration(
                  color: statusBg,
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Text(
                  statusLabel,
                  style: TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w700,
                    color: statusColor,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 20),

          Text(
            'Invoice Amount',
            style: TextStyle(
              fontSize: 13,
              fontWeight: FontWeight.w400,
              color: AppTheme.inkSecondary(context),
            ),
          ),
          const SizedBox(height: 6),
          Text(
            currencyFormatter.format(payment.amount),
            style: TextStyle(
              fontSize: 30,
              fontWeight: FontWeight.w800,
              color: AppTheme.inkPrimary(context),
              letterSpacing: -0.8,
            ),
          ),
          const SizedBox(height: 20),

          Divider(color: AppTheme.hairlineBorder(context), height: 1),
          const SizedBox(height: 20),

          _buildDetailRow('Tenant', tenantName),
          const SizedBox(height: 14),
          _buildDetailRow('Property', propertyName),
          const SizedBox(height: 14),
          _buildDetailRow('Due Date', formattedDueDate),
          const SizedBox(height: 14),
          _buildDetailRow('Category', categoryName),
        ],
      ),
    );
  }

  Widget _buildDetailRow(String label, String value) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          label,
          style: TextStyle(
            fontSize: 14,
            fontWeight: FontWeight.w400,
            color: AppTheme.inkSecondary(context),
          ),
        ),
        const SizedBox(width: 16),
        Expanded(
          child: Text(
            value,
            style: TextStyle(
              fontSize: 14,
              fontWeight: FontWeight.w700,
              color: AppTheme.inkPrimary(context),
            ),
            textAlign: TextAlign.end,
          ),
        ),
      ],
    );
  }

  /// 3. Payment Timeline Vertical List
  Widget _buildTimelineSection(String tenantName, String dueDateStr, String status) {
    final firstName = tenantName.split(' ').first;

    return Padding(
      padding: const EdgeInsets.only(left: 4),
      child: Column(
        children: [
          // Step 1: Invoice Sent
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Column(
                children: [
                  Container(
                    width: 12,
                    height: 12,
                    margin: const EdgeInsets.only(top: 4),
                    decoration: const BoxDecoration(
                      color: Color(0xFF10B981), // Emerald Green
                      shape: BoxShape.circle,
                    ),
                  ),
                  Container(
                    width: 2,
                    height: 48,
                    color: AppTheme.hairlineBorder(context),
                  ),
                ],
              ),
              const SizedBox(width: 14),

              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Invoice Sent',
                      style: TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w700,
                          color: AppTheme.inkPrimary(context)),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      'Automatically generated and sent to $firstName',
                      style: TextStyle(
                          fontSize: 13,
                          color: AppTheme.inkSecondary(context)),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      'Oct 01, 2024',
                      style: TextStyle(
                          fontSize: 11,
                          color: AppTheme.inkSecondary(context)),
                    ),
                  ],
                ),
              ),
            ],
          ),

          // Step 2: Reminder or Status Update
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                width: 12,
                height: 12,
                margin: const EdgeInsets.only(top: 4),
                decoration: BoxDecoration(
                  color: status == 'PAID'
                      ? const Color(0xFF10B981)
                      : (status == 'REJECTED' ? const Color(0xFFEF4444) : const Color(0xFFF59E0B)),
                  shape: BoxShape.circle,
                ),
              ),
              const SizedBox(width: 14),

              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      status == 'PAID'
                          ? 'Payment Approved'
                          : (status == 'REJECTED' ? 'Payment Proof Rejected' : 'Reminder Triggered'),
                      style: TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w700,
                          color: AppTheme.inkPrimary(context)),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      status == 'PAID'
                          ? 'Verified and receipt generated'
                          : (status == 'REJECTED'
                              ? 'Rejected by manager'
                              : 'Auto-reminder dispatched'),
                      style: TextStyle(
                          fontSize: 13,
                          color: AppTheme.inkSecondary(context)),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      'Oct 10, 2024',
                      style: TextStyle(
                          fontSize: 11,
                          color: AppTheme.inkSecondary(context)),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  void _showApproveBottomSheet(BuildContext context, Payment payment) {
    HapticFeedback.mediumImpact();
    final currencyFormatter = NumberFormat.currency(symbol: '₦', decimalDigits: 2);
    final totalInvoice = payment.amount;
    final previousPaid = (payment.status == 'PAID' || payment.status == 'PARTIALLY_PAID')
        ? (payment.amountPaid ?? 0)
        : 0.0;
    final remainingBalance = totalInvoice - previousPaid;

    // Amount sent/claimed by tenant (non-editable as requested)
    final double tenantSentAmount = (payment.amountPaid != null && payment.amountPaid! > 0)
        ? payment.amountPaid!
        : remainingBalance;

    final isPartial = tenantSentAmount < remainingBalance;
    final remainingAfter = (remainingBalance - tenantSentAmount).clamp(0.0, totalInvoice);

    showModalBottomSheet(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (ctx) {
        return Padding(
          padding: EdgeInsets.only(bottom: MediaQuery.of(ctx).viewInsets.bottom),
          child: Container(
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
                        color: AppTheme.statusBg(ctx, AppTheme.successColor),
                        borderRadius: BorderRadius.circular(14),
                      ),
                      child: Icon(Icons.check_circle_outline_rounded,
                          color: AppTheme.successInk(ctx), size: 24),
                    ),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'Approve Payment',
                            style: TextStyle(
                                fontSize: 20,
                                fontWeight: FontWeight.w800,
                                color: AppTheme.inkPrimary(ctx)),
                          ),
                          Text(
                            'Verify & confirm tenant\'s submitted payment',
                            style: TextStyle(
                                fontSize: 13,
                                color: AppTheme.inkSecondary(ctx)),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 20),

                // Non-editable Amount Sent Display Box
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text(
                      'AMOUNT SENT BY TENANT',
                      style: TextStyle(
                          fontSize: 11,
                          fontWeight: FontWeight.w800,
                          color: AppTheme.inkSecondary(ctx),
                          letterSpacing: 0.5),
                    ),
                    Container(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 8, vertical: 3),
                      decoration: BoxDecoration(
                        color: AppTheme.elevatedSurfaceColor(ctx),
                        borderRadius: BorderRadius.circular(6),
                        border:
                            Border.all(color: AppTheme.hairlineBorder(ctx)),
                      ),
                      child: Row(
                        children: [
                          Icon(Icons.lock_outline_rounded,
                              size: 12, color: AppTheme.inkSecondary(ctx)),
                          const SizedBox(width: 4),
                          Text(
                            'NON-EDITABLE',
                            style: TextStyle(
                                fontSize: 9,
                                fontWeight: FontWeight.w800,
                                color: AppTheme.inkSecondary(ctx)),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                Container(
                  width: double.infinity,
                  padding:
                      const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
                  decoration: BoxDecoration(
                    color: AppTheme.elevatedSurfaceColor(ctx),
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(color: AppTheme.hairlineBorder(ctx)),
                  ),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text(
                        currencyFormatter.format(tenantSentAmount),
                        style: TextStyle(
                            fontSize: 22,
                            fontWeight: FontWeight.w900,
                            color: AppTheme.inkPrimary(ctx)),
                      ),
                      Icon(Icons.verified_outlined,
                          color: AppTheme.successInk(ctx), size: 22),
                    ],
                  ),
                ),
                const SizedBox(height: 16),

                // Settlement Summary Card (Part Payment vs Full Payment)
                Container(
                  padding: const EdgeInsets.all(16),
                  decoration: BoxDecoration(
                    color: AppTheme.statusBg(
                        ctx,
                        isPartial
                            ? AppTheme.warningColor
                            : AppTheme.successColor),
                    borderRadius: BorderRadius.circular(16),
                    border: Border.all(
                      color: AppTheme.statusBorder(
                          ctx,
                          isPartial
                              ? AppTheme.warningColor
                              : AppTheme.successColor),
                    ),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Text(
                            'PAYMENT CLASSIFICATION',
                            style: TextStyle(
                              fontSize: 10,
                              fontWeight: FontWeight.w900,
                              color: isPartial
                                  ? AppTheme.warningInk(ctx)
                                  : AppTheme.successInk(ctx),
                              letterSpacing: 0.6,
                            ),
                          ),
                          Container(
                            padding: const EdgeInsets.symmetric(
                                horizontal: 10, vertical: 4),
                            decoration: BoxDecoration(
                              color: AppTheme.statusBg(
                                  ctx,
                                  isPartial
                                      ? AppTheme.warningColor
                                      : AppTheme.successColor),
                              borderRadius: BorderRadius.circular(12),
                              border: Border.all(
                                color: AppTheme.statusBorder(
                                    ctx,
                                    isPartial
                                        ? AppTheme.warningColor
                                        : AppTheme.successColor),
                              ),
                            ),
                            child: Text(
                              isPartial
                                  ? 'PART PAYMENT'
                                  : 'FULL PAYMENT AT ONCE',
                              style: TextStyle(
                                fontSize: 11,
                                fontWeight: FontWeight.w900,
                                color: isPartial
                                    ? AppTheme.warningInk(ctx)
                                    : AppTheme.successInk(ctx),
                              ),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 12),
                      Divider(height: 1, color: AppTheme.hairlineBorder(ctx)),
                      const SizedBox(height: 12),

                      _buildSummaryRow(
                          ctx,
                          'Total Invoice Amount',
                          currencyFormatter.format(totalInvoice)),
                      const SizedBox(height: 6),
                      _buildSummaryRow(
                          ctx,
                          'Amount Sent by Tenant',
                          currencyFormatter.format(tenantSentAmount),
                          isHighlighted: true),
                      const SizedBox(height: 6),
                      _buildSummaryRow(
                        ctx,
                        'Remaining Balance After Approval',
                        currencyFormatter.format(remainingAfter),
                        color: remainingAfter > 0
                            ? AppTheme.dangerInk(ctx)
                            : AppTheme.successInk(ctx),
                      ),

                      const SizedBox(height: 12),
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Icon(
                            isPartial
                                ? Icons.warning_amber_rounded
                                : Icons.check_circle_rounded,
                            color: isPartial
                                ? AppTheme.warningInk(ctx)
                                : AppTheme.successInk(ctx),
                            size: 18,
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              isPartial
                                  ? 'This will be recorded as a PARTIAL PAYMENT. Remaining balance of ${currencyFormatter.format(remainingAfter)} will stay outstanding.'
                                  : 'This will clear the total invoice balance. The payment will be marked as FULLY SETTLED.',
                              style: TextStyle(
                                fontSize: 12,
                                color: AppTheme.inkPrimary(ctx),
                                fontWeight: FontWeight.w600,
                              ),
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
                  height: 52,
                  child: ElevatedButton(
                    onPressed: () async {
                      Navigator.of(ctx).pop();
                      await _performApprove(payment, approvedAmount: tenantSentAmount);
                    },
                    style: ElevatedButton.styleFrom(
                      backgroundColor: const Color(0xFF16A34A),
                      foregroundColor: Colors.white,
                      elevation: 0,
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                    ),
                    child: Text(
                      'Confirm Approval (${currencyFormatter.format(tenantSentAmount)})',
                      style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
                    ),
                  ),
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  Future<void> _performApprove(Payment payment, {double? approvedAmount}) async {
    HapticFeedback.heavyImpact();
    final workspaceId = ref.read(activeWorkspaceIdProvider);
    if (workspaceId == null) return;

    setState(() => _isActionLoading = true);
    try {
      await ref.read(landlordPaymentsRepositoryProvider).reviewPayment(
        workspaceId: workspaceId,
        paymentId: payment.id,
        status: 'PAID',
        approvedAmountPaid: approvedAmount,
      );
      ref.invalidate(landlordPaymentsProvider);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Payment approved successfully! Receipt generated.'),
            behavior: SnackBarBehavior.floating,
            backgroundColor: Color(0xFF16A34A),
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
    } finally {
      if (mounted) setState(() => _isActionLoading = false);
    }
  }

  void _showRejectBottomSheet(BuildContext context, Payment payment) {
    final reasonController = TextEditingController();

    showModalBottomSheet(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (ctx) {
        return Padding(
          padding: EdgeInsets.only(bottom: MediaQuery.of(ctx).viewInsets.bottom),
          child: Container(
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
                        color: AppTheme.statusBg(ctx, AppTheme.dangerColor),
                        borderRadius: BorderRadius.circular(14),
                      ),
                      child: Icon(Icons.cancel_outlined,
                          color: AppTheme.dangerInk(ctx), size: 24),
                    ),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'Reject Payment Proof',
                            style: TextStyle(
                                fontSize: 20,
                                fontWeight: FontWeight.w800,
                                color: AppTheme.inkPrimary(ctx)),
                          ),
                          Text(
                            'Provide a reason for rejection',
                            style: TextStyle(
                                fontSize: 13,
                                color: AppTheme.inkSecondary(ctx)),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 24),

                Text(
                  'Rejection Reason *',
                  style: TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w700,
                      color: AppTheme.inkSecondary(ctx)),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: reasonController,
                  maxLines: 3,
                  style: TextStyle(
                      fontSize: 14, color: AppTheme.inkPrimary(ctx)),
                  decoration: InputDecoration(
                    hintText: 'e.g. Amount does not match, receipt is unclear...',
                    hintStyle: TextStyle(
                        color: AppTheme.inkSecondary(ctx), fontSize: 14),
                    filled: true,
                    fillColor: AppTheme.elevatedSurfaceColor(ctx),
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(14),
                      borderSide:
                          BorderSide(color: AppTheme.hairlineBorder(ctx)),
                    ),
                    enabledBorder: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(14),
                      borderSide:
                          BorderSide(color: AppTheme.hairlineBorder(ctx)),
                    ),
                    focusedBorder: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(14),
                      borderSide: BorderSide(
                          color: AppTheme.dangerInk(ctx), width: 1.5),
                    ),
                  ),
                ),
                const SizedBox(height: 24),

                SizedBox(
                  width: double.infinity,
                  height: 52,
                  child: ElevatedButton(
                    onPressed: () async {
                      final reason = reasonController.text.trim();
                      if (reason.isEmpty) {
                        ScaffoldMessenger.of(ctx).showSnackBar(
                          const SnackBar(content: Text('Please enter a rejection reason')),
                        );
                        return;
                      }
                      Navigator.of(ctx).pop();
                      await _performReject(payment, reason: reason);
                    },
                    style: ElevatedButton.styleFrom(
                      backgroundColor: const Color(0xFFDC2626),
                      foregroundColor: Colors.white,
                      elevation: 0,
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                    ),
                    child: const Text('Reject Payment', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
                  ),
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  Future<void> _performReject(Payment payment, {required String reason}) async {
    final workspaceId = ref.read(activeWorkspaceIdProvider);
    if (workspaceId == null) return;

    setState(() => _isActionLoading = true);
    try {
      await ref.read(landlordPaymentsRepositoryProvider).reviewPayment(
        workspaceId: workspaceId,
        paymentId: payment.id,
        status: 'REJECTED',
        rejectionReason: reason,
      );
      ref.invalidate(landlordPaymentsProvider);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Payment proof rejected. Tenant notified.'),
            behavior: SnackBarBehavior.floating,
            backgroundColor: Color(0xFFDC2626),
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
    } finally {
      if (mounted) setState(() => _isActionLoading = false);
    }
  }

  void _showFullScreenImage(BuildContext context, ImageProvider imageProvider) {
    showDialog(
      context: context,
      builder: (ctx) => Dialog(
        backgroundColor: Colors.transparent,
        insetPadding: const EdgeInsets.all(16),
        child: Stack(
          alignment: Alignment.topRight,
          children: [
            InteractiveViewer(
              child: ClipRRect(
                borderRadius: BorderRadius.circular(16),
                child: Image(image: imageProvider, fit: BoxFit.contain),
              ),
            ),
            IconButton(
              onPressed: () => Navigator.of(ctx).pop(),
              icon: const Icon(Icons.close_rounded, color: Colors.white, size: 28),
            ),
          ],
        ),
      ),
    );
  }

  void _showSendReminderBottomSheet(BuildContext context, Payment payment, String tenantName) {
    final currencyFormatter = NumberFormat.currency(symbol: '₦', decimalDigits: 2);
    final isOverdue = payment.status == 'OVERDUE';
    final amountDueStr = currencyFormatter.format(payment.amount - (payment.amountPaid ?? 0));
    final propertyName = payment.lease?['property']?['name'] != null
        ? "${payment.lease!['property']['name']}${payment.lease!['unit']?['unitNumber'] != null ? ', Unit ${payment.lease!['unit']['unitNumber']}' : ''}"
        : "your unit";

    showModalBottomSheet(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (ctx) {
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
                      color: AppTheme.statusBg(
                          ctx,
                          isOverdue
                              ? AppTheme.dangerColor
                              : AppTheme.brandCobalt),
                      borderRadius: BorderRadius.circular(14),
                    ),
                    child: Icon(
                      Icons.send_rounded,
                      color: isOverdue
                          ? AppTheme.dangerInk(ctx)
                          : AppTheme.cobalt(ctx),
                      size: 22,
                    ),
                  ),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          isOverdue
                              ? 'Dispatch Overdue Notice'
                              : 'Send Payment Reminder',
                          style: TextStyle(
                              fontSize: 20,
                              fontWeight: FontWeight.w800,
                              color: AppTheme.inkPrimary(ctx)),
                        ),
                        Text(
                          'Notify $tenantName regarding $amountDueStr balance',
                          style: TextStyle(
                              fontSize: 13,
                              color: AppTheme.inkSecondary(ctx)),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 20),

              // Multi-Channel Notification Badges
              Container(
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(
                  color: AppTheme.elevatedSurfaceColor(ctx),
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(color: AppTheme.hairlineBorder(ctx)),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'DELIVERY CHANNELS',
                      style: TextStyle(
                          fontSize: 10,
                          fontWeight: FontWeight.w900,
                          color: AppTheme.inkSecondary(ctx),
                          letterSpacing: 0.6),
                    ),
                    const SizedBox(height: 10),
                    Row(
                      children: [
                        _buildChannelBadge(
                            ctx, Icons.email_outlined, 'Email Advice'),
                        const SizedBox(width: 8),
                        _buildChannelBadge(
                            ctx,
                            Icons.notifications_active_outlined,
                            'Push Notification'),
                        const SizedBox(width: 8),
                        _buildChannelBadge(
                            ctx,
                            Icons.chat_bubble_outline_rounded,
                            'In-App Alert'),
                      ],
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 16),

              // Live Message Preview Box
              Text(
                'MESSAGE PREVIEW',
                style: TextStyle(
                    fontSize: 10,
                    fontWeight: FontWeight.w900,
                    color: AppTheme.inkSecondary(ctx),
                    letterSpacing: 0.6),
              ),
              const SizedBox(height: 6),
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(
                  color: AppTheme.elevatedSurfaceColor(ctx),
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(color: AppTheme.hairlineBorder(ctx)),
                ),
                child: Text(
                  isOverdue
                      ? 'Dear $tenantName,\nYour rent invoice balance of $amountDueStr for $propertyName is currently OVERDUE. Please log in to PropertyStack to upload your payment receipt or make payment immediately.'
                      : 'Dear $tenantName,\nThis is a friendly reminder regarding your upcoming rent invoice balance of $amountDueStr for $propertyName. Please log in to PropertyStack to submit your payment proof.',
                  style: TextStyle(
                      fontSize: 12,
                      height: 1.5,
                      color: AppTheme.inkPrimary(ctx),
                      fontWeight: FontWeight.w500),
                ),
              ),
              const SizedBox(height: 24),

              SizedBox(
                width: double.infinity,
                height: 52,
                child: ElevatedButton.icon(
                  onPressed: () async {
                    Navigator.of(ctx).pop();
                    await _performSendReminder(payment, tenantName);
                  },
                  icon: const Icon(Icons.send_rounded, size: 18),
                  label: const Text('Dispatch Reminder Now', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
                  style: ElevatedButton.styleFrom(
                    backgroundColor: isOverdue ? const Color(0xFFDC2626) : AppTheme.brandCobalt,
                    foregroundColor: Colors.white,
                    elevation: 0,
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                  ),
                ),
              ),
            ],
          ),
        );
      },
    );
  }

  Future<void> _performSendReminder(Payment payment, String tenantName) async {
    final workspaceId = ref.read(activeWorkspaceIdProvider);
    if (workspaceId == null) return;

    setState(() => _isActionLoading = true);
    try {
      await ref.read(landlordPaymentsRepositoryProvider).sendReminder(
        workspaceId: workspaceId,
        paymentId: payment.id,
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Payment reminder dispatched to $tenantName via Email & Push Notification!'),
            behavior: SnackBarBehavior.floating,
            backgroundColor: AppTheme.brandCobalt,
          ),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Failed to send reminder: ${e.toString().replaceFirst("Exception: ", "")}'),
            behavior: SnackBarBehavior.floating,
            backgroundColor: const Color(0xFFEF4444),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _isActionLoading = false);
    }
  }

  Widget _buildChannelBadge(BuildContext ctx, IconData icon, String label) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(
        color: AppTheme.surfaceColor(ctx),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: AppTheme.hairlineBorder(ctx)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 12, color: AppTheme.cobalt(ctx)),
          const SizedBox(width: 4),
          Text(label,
              style: TextStyle(
                  fontSize: 10,
                  fontWeight: FontWeight.w700,
                  color: AppTheme.inkPrimary(ctx))),
        ],
      ),
    );
  }

  Widget _buildCertifiedReceiptCard({
    required Payment payment,
    required String tenantName,
    required String propertyName,
    required NumberFormat currencyFormatter,
  }) {
    final receiptId = payment.receiptId ?? 'RCPT-${payment.id.split('-').first.toUpperCase()}';
    final paidDateStr = payment.paidDate != null
        ? DateFormat('MMMM dd, yyyy').format(payment.paidDate!)
        : 'October 15, 2024';

    return Container(
      width: double.infinity,
      decoration: BoxDecoration(
        color: AppTheme.surfaceColor(context),
        borderRadius: BorderRadius.circular(24),
        border: Border.all(color: AppTheme.hairlineBorder(context)),
        boxShadow: AppTheme.cardShadow(context),
      ),
      child: Column(
        children: [
          // Top Decorative Bar
          Container(
            height: 6,
            decoration: const BoxDecoration(
              gradient: LinearGradient(
                colors: [Color(0xFF10B981), AppTheme.brandCobalt, Color(0xFF10B981)],
              ),
              borderRadius: BorderRadius.only(
                topLeft: Radius.circular(24),
                topRight: Radius.circular(24),
              ),
            ),
          ),
          Padding(
            padding: const EdgeInsets.all(24.0),
            child: Column(
              children: [
                Container(
                  width: 56,
                  height: 56,
                  decoration: BoxDecoration(
                    color: AppTheme.navyOrCobalt(context),
                    borderRadius: BorderRadius.circular(16),
                  ),
                  child: const Icon(Icons.verified_outlined, color: Colors.white, size: 28),
                ),
                const SizedBox(height: 12),
                Text(
                  'PROPERTYSTACK SETTLEMENT',
                  style: TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w900,
                    color: AppTheme.inkPrimary(context),
                    letterSpacing: -0.3,
                  ),
                ),
                const SizedBox(height: 4),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                  decoration: BoxDecoration(
                    color: AppTheme.statusBg(context, AppTheme.successColor),
                    borderRadius: BorderRadius.circular(20),
                    border: Border.all(
                        color: AppTheme.statusBorder(
                            context, AppTheme.successColor)),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(Icons.check_circle_rounded,
                          color: AppTheme.successInk(context), size: 12),
                      const SizedBox(width: 4),
                      Flexible(
                        child: Text(
                          'CERTIFIED DIGITAL RECEIPT',
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 10,
                            fontWeight: FontWeight.w900,
                            color: AppTheme.successInk(context),
                            letterSpacing: 0.8,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 20),

                // Amount
                Text(
                  currencyFormatter.format(payment.amountPaid ?? payment.amount),
                  style: TextStyle(
                    fontSize: 32,
                    fontWeight: FontWeight.w900,
                    color: AppTheme.inkPrimary(context),
                    letterSpacing: -0.8,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  'Total Amount Paid & Settled',
                  style: TextStyle(
                      fontSize: 12,
                      color: AppTheme.inkSecondary(context),
                      fontWeight: FontWeight.w500),
                ),
                const SizedBox(height: 20),

                Divider(color: AppTheme.hairlineBorder(context), height: 1),
                const SizedBox(height: 16),

                _buildReceiptRow('Tenant', tenantName),
                const SizedBox(height: 10),
                _buildReceiptRow('Property', propertyName),
                const SizedBox(height: 10),
                _buildReceiptRow('Payment Date', paidDateStr),
                const SizedBox(height: 10),
                _buildReceiptRow('Payment Method', 'Manual Verification / Bank'),
                const SizedBox(height: 10),
                _buildReceiptRow('Receipt ID', receiptId),

                const SizedBox(height: 20),
                SizedBox(
                  width: double.infinity,
                  height: 48,
                  child: OutlinedButton.icon(
                    onPressed: () async {
                      try {
                        ScaffoldMessenger.of(context).showSnackBar(
                          const SnackBar(
                            content: Text('Generating official PDF receipt...'),
                            behavior: SnackBarBehavior.floating,
                          ),
                        );

                        final pdfBytes = await ReceiptService.generateReceipt(
                          payment: payment,
                          tenant: Tenant(
                            id: payment.lease?['tenant']?['id'] ?? '',
                            name: tenantName,
                            email: payment.lease?['tenant']?['email'] ?? '',
                            phone: payment.lease?['tenant']?['phone'] ?? '',
                            workspaceId: payment.lease?['workspaceId'] ?? '',
                          ),
                          property: Property(
                            id: payment.lease?['property']?['id'] ?? '',
                            name: propertyName,
                            address: payment.lease?['property']?['address'] ?? '',
                          ),
                        );

                        await LifecycleService.wrapSystemPicker(
                          () => Printing.sharePdf(
                            bytes: pdfBytes,
                            filename: 'Receipt-$receiptId.pdf',
                          ),
                        );
                      } catch (e) {
                        if (!mounted) return;
                        ScaffoldMessenger.of(context).showSnackBar(
                          SnackBar(
                            content: Text('Failed to export PDF receipt: $e'),
                            behavior: SnackBarBehavior.floating,
                          ),
                        );
                      }
                    },
                    icon: const Icon(Icons.picture_as_pdf_rounded, size: 18),
                    label: const Text('Export / Share PDF Receipt', style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700)),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: AppTheme.cobalt(context),
                      side: BorderSide(
                          color: AppTheme.statusBorder(
                              context, AppTheme.brandCobalt),
                          width: 1.5),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildReceiptRow(String label, String value) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Flexible(
          child: Text(
            label.toUpperCase(),
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
                fontSize: 10,
                fontWeight: FontWeight.w800,
                color: AppTheme.inkSecondary(context),
                letterSpacing: 0.6),
          ),
        ),
        const SizedBox(width: 8),
        Flexible(
          child: Text(
            value,
            textAlign: TextAlign.right,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
                fontSize: 13,
                fontWeight: FontWeight.w800,
                color: AppTheme.inkPrimary(context)),
          ),
        ),
      ],
    );
  }

  Widget _buildSummaryRow(BuildContext ctx, String label, String value,
      {bool isHighlighted = false, Color? color}) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Expanded(
          child: Text(
            label,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              fontSize: 12,
              fontWeight: isHighlighted ? FontWeight.w700 : FontWeight.w500,
              color: isHighlighted
                  ? AppTheme.inkPrimary(ctx)
                  : AppTheme.inkSecondary(ctx),
            ),
          ),
        ),
        const SizedBox(width: 8),
        Text(
          value,
          style: TextStyle(
            fontSize: 13,
            fontWeight: isHighlighted ? FontWeight.w900 : FontWeight.w700,
            color: color ??
                (isHighlighted
                    ? AppTheme.successInk(ctx)
                    : AppTheme.inkPrimary(ctx)),
          ),
        ),
      ],
    );
  }

  Widget _buildReceivingAccountCard(
    BuildContext context,
    User? user, {
    required bool isManager,
  }) {
    final accNum = user?.accountNumber;
    final hasAccount = accNum != null && accNum.trim().isNotEmpty;
    final bankName = NigerianBanks.getBankName(user?.bankCode);
    final accName = user?.accountName;

    if (isManager) {
      return Container(
        width: double.infinity,
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: AppTheme.statusBg(context, AppTheme.brandCobalt),
          borderRadius: BorderRadius.circular(14),
          border: Border.all(
              color: AppTheme.statusBorder(context, AppTheme.brandCobalt)),
        ),
        child: Row(
          children: [
            Icon(Icons.account_balance_rounded,
                color: AppTheme.cobalt(context), size: 18),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                'Receiving rent account is configured on this property\'s assigned Landlord (Owners → Landlord Settings).',
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: AppTheme.inkPrimary(context),
                ),
              ),
            ),
          ],
        ),
      );
    }

    if (!hasAccount) {
      return Container(
        width: double.infinity,
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: AppTheme.surfaceColor(context),
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: AppTheme.hairlineBorder(context)),
        ),
        child: Row(
          children: [
            Icon(Icons.account_balance_rounded,
                color: AppTheme.inkSecondary(context), size: 18),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                'Your landlord rent collection bank account is not yet configured by your Property Manager.',
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: AppTheme.inkSecondary(context),
                ),
              ),
            ),
          ],
        ),
      );
    }

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: AppTheme.statusBg(context, AppTheme.brandCobalt),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(
            color: AppTheme.statusBorder(context, AppTheme.brandCobalt)),
      ),
      child: Row(
        children: [
          Container(
            width: 38,
            height: 38,
            decoration: BoxDecoration(
              color: AppTheme.navyOrCobalt(context),
              borderRadius: BorderRadius.circular(10),
            ),
            child: const Icon(
              Icons.account_balance_rounded,
              color: Colors.white,
              size: 18,
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  isManager
                      ? 'TENANT PAYMENT ACCOUNT'
                      : 'TENANT PAYMENT ACCOUNT · MANAGED BY PROPERTY MANAGER',
                  style: TextStyle(
                    fontSize: 10,
                    fontWeight: FontWeight.w800,
                    letterSpacing: 0.4,
                    color: AppTheme.cobalt(context),
                  ),
                ),
                const SizedBox(height: 3),
                Text(
                  accNum,
                  style: TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w800,
                    letterSpacing: 0.5,
                    color: AppTheme.inkPrimary(context),
                  ),
                ),
                Text(
                  '${bankName != 'N/A' ? bankName : 'Bank'}${accName != null && accName.isNotEmpty ? ' · $accName' : ''}',
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    color: AppTheme.inkSecondary(context),
                  ),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ],
            ),
          ),
          IconButton(
            onPressed: () {
              Clipboard.setData(ClipboardData(text: accNum));
              HapticFeedback.lightImpact();
              ScaffoldMessenger.of(context).showSnackBar(
                const SnackBar(
                  content: Text('Account number copied to clipboard'),
                  behavior: SnackBarBehavior.floating,
                  duration: Duration(seconds: 2),
                ),
              );
            },
            icon: Icon(
              Icons.copy_rounded,
              size: 18,
              color: AppTheme.cobalt(context),
            ),
            tooltip: 'Copy account number',
          ),
        ],
      ),
    );
  }
}
