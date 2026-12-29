import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';
import 'package:collection/collection.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';
import '../../auth/presentation/auth_notifier.dart';
import 'payments_notifier.dart';
import '../../../shared/domain/payment.dart';

class LockoutScreen extends ConsumerStatefulWidget {
  const LockoutScreen({super.key});

  @override
  ConsumerState<LockoutScreen> createState() => _LockoutScreenState();
}

class _LockoutScreenState extends ConsumerState<LockoutScreen> {
  bool _isSubmitting = false;

  void _showPaymentPlanSheet(Payment payment) {
    final controller = TextEditingController();
    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: AppTheme.surfaceColor(context),
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (ctx) {
        return Padding(
          padding: EdgeInsets.only(
            bottom: MediaQuery.of(ctx).viewInsets.bottom,
            left: 24,
            right: 24,
            top: 24,
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Request Payment Plan',
                style: TextStyle(
                  fontSize: 20,
                  fontWeight: FontWeight.bold,
                  color: AppTheme.inkPrimary(ctx),
                ),
              ),
              const SizedBox(height: 16),
              Text(
                'Propose a realistic installment plan to clear your overdue balance. Your Property Manager will review your request.',
                style: TextStyle(color: AppTheme.inkSecondary(ctx)),
              ),
              const SizedBox(height: 24),
              TextField(
                controller: controller,
                maxLines: 4,
                style: TextStyle(color: AppTheme.inkPrimary(ctx)),
                decoration: InputDecoration(
                  hintText: 'E.g., I can pay 50% this Friday, and the rest on the 15th...',
                  hintStyle: TextStyle(color: AppTheme.inkSecondary(ctx)),
                  filled: true,
                  fillColor: AppTheme.elevatedSurfaceColor(ctx),
                  border: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(12),
                    borderSide: BorderSide(color: AppTheme.hairlineBorder(ctx)),
                  ),
                  enabledBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(12),
                    borderSide: BorderSide(color: AppTheme.hairlineBorder(ctx)),
                  ),
                  focusedBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(12),
                    borderSide: BorderSide(color: AppTheme.cobalt(ctx), width: 1.5),
                  ),
                ),
              ),
              const SizedBox(height: 24),
              SizedBox(
                width: double.infinity,
                height: 50,
                child: ElevatedButton(
                  onPressed: () async {
                    if (controller.text.trim().isEmpty) return;
                    Navigator.pop(ctx);
                    setState(() => _isSubmitting = true);
                    final messenger = ScaffoldMessenger.of(context);
                    try {
                      await ref.read(paymentsProvider.notifier).requestPaymentPlan(
                            payment.id,
                            controller.text.trim(),
                          );
                      if (mounted) {
                        messenger.showSnackBar(
                          const SnackBar(content: Text('Payment plan requested successfully.')),
                        );
                      }
                    } catch (e) {
                      if (mounted) {
                        messenger.showSnackBar(
                          SnackBar(content: Text(e.toString())),
                        );
                      }
                    } finally {
                      if (mounted) setState(() => _isSubmitting = false);
                    }
                  },
                  style: ElevatedButton.styleFrom(
                    backgroundColor: AppTheme.navyOrCobalt(ctx),
                    foregroundColor: Colors.white,
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                  ),
                  child: const Text('Submit Request'),
                ),
              ),
              const SizedBox(height: 32),
            ],
          ),
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final paymentsState = ref.watch(paymentsProvider);
    final payments = paymentsState.valueOrNull ?? [];

    // Find the payment causing the lockout
    final lockoutPayment = payments.firstWhereOrNull(
      (p) => (p.status == 'OVERDUE' || p.status == 'PARTIALLY_PAID') && 
             p.dueDate.difference(DateTime.now()).inDays <= -30 &&
             p.paymentPlanStatus != 'APPROVED'
    );

    return Scaffold(
      backgroundColor: AppTheme.scaffoldColor(context),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24.0),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const SizedBox(height: 40),
              Icon(Icons.gavel_rounded, size: 72, color: AppTheme.dangerInk(context)),
              const SizedBox(height: 24),
              Text(
                'Eviction Notice Served',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 26,
                  fontWeight: FontWeight.bold,
                  color: AppTheme.inkPrimary(context),
                ),
              ),
              const SizedBox(height: 12),
              Text(
                'Your account has been locked due to rent being overdue by 30+ days. Legal proceedings have been initiated.',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 16,
                  color: AppTheme.inkSecondary(context),
                  height: 1.5,
                ),
              ),
              const SizedBox(height: 40),

              // Legal Tracker Section
              if (lockoutPayment?.evictionDate != null) ...[
                Container(
                  padding: const EdgeInsets.all(20),
                  decoration: BoxDecoration(
                    color: AppTheme.statusBg(context, AppTheme.dangerColor),
                    borderRadius: BorderRadius.circular(16),
                    border: Border.all(
                      color: AppTheme.statusBorder(context, AppTheme.dangerColor),
                    ),
                  ),
                  child: Column(
                    children: [
                      Text(
                        'LEGAL DEADLINE TO VACATE',
                        style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.bold,
                          color: AppTheme.dangerInk(context),
                          letterSpacing: 1.2,
                        ),
                      ),
                      const SizedBox(height: 8),
                      Text(
                        DateFormat('MMMM d, yyyy').format(lockoutPayment!.evictionDate!),
                        style: TextStyle(
                          fontSize: 24,
                          fontWeight: FontWeight.w900,
                          color: AppTheme.dangerInk(context),
                        ),
                      ),
                      const SizedBox(height: 8),
                      Text(
                        () {
                          final daysLeft = lockoutPayment.evictionDate!
                              .difference(DateTime.now())
                              .inDays;
                          if (daysLeft < 0) return 'Deadline Passed';
                          if (daysLeft == 0) return 'Due Today';
                          return '$daysLeft Days Remaining';
                        }(),
                        style: TextStyle(
                          fontSize: 16,
                          fontWeight: FontWeight.bold,
                          color: AppTheme.dangerInk(context),
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 40),
              ],

              // Actions Section
              Text(
                'Actions Required',
                style: TextStyle(
                  fontSize: 18,
                  fontWeight: FontWeight.bold,
                  color: AppTheme.inkPrimary(context),
                ),
              ),
              const SizedBox(height: 16),
              
              ElevatedButton.icon(
                onPressed: () => context.push('/payments'),
                icon: const Icon(Icons.payment),
                label: const Text('Pay Full Balance Now'),
                style: ElevatedButton.styleFrom(
                  backgroundColor: AppTheme.navyOrCobalt(context),
                  foregroundColor: Colors.white,
                  padding: const EdgeInsets.symmetric(vertical: 16),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                ),
              ),
              const SizedBox(height: 12),

              if (lockoutPayment != null) ...[
                if (lockoutPayment.paymentPlanStatus == 'PENDING')
                  Container(
                    padding: const EdgeInsets.symmetric(vertical: 16),
                    decoration: BoxDecoration(
                      color: AppTheme.statusBg(context, AppTheme.warningColor),
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(
                        color: AppTheme.statusBorder(context, AppTheme.warningColor),
                      ),
                    ),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        Icon(Icons.hourglass_top, color: AppTheme.warningInk(context)),
                        const SizedBox(width: 8),
                        Flexible(
                          child: Text(
                            'Payment Plan Under Review',
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              color: AppTheme.warningInk(context),
                              fontWeight: FontWeight.bold,
                            ),
                          ),
                        ),
                      ],
                    ),
                  )
                else if (lockoutPayment.paymentPlanStatus == 'REJECTED')
                  Container(
                    padding: const EdgeInsets.symmetric(vertical: 16),
                    decoration: BoxDecoration(
                      color: AppTheme.statusBg(context, AppTheme.dangerColor),
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(
                        color: AppTheme.statusBorder(context, AppTheme.dangerColor),
                      ),
                    ),
                    child: Column(
                      children: [
                        Row(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            Icon(Icons.cancel, color: AppTheme.dangerInk(context)),
                            const SizedBox(width: 8),
                            Flexible(
                              child: Text(
                                'Payment Plan Rejected',
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  color: AppTheme.dangerInk(context),
                                  fontWeight: FontWeight.bold,
                                ),
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 12),
                        OutlinedButton(
                          onPressed: _isSubmitting ? null : () => _showPaymentPlanSheet(lockoutPayment),
                          style: OutlinedButton.styleFrom(
                            foregroundColor: AppTheme.dangerInk(context),
                            side: BorderSide(
                              color: AppTheme.statusBorder(context, AppTheme.dangerColor),
                            ),
                          ),
                          child: const Text('Propose New Plan'),
                        ),
                      ],
                    ),
                  )
                else
                  OutlinedButton.icon(
                    onPressed: _isSubmitting ? null : () => _showPaymentPlanSheet(lockoutPayment),
                    icon: _isSubmitting 
                        ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2))
                        : const Icon(Icons.handshake_outlined),
                    label: const Text('Request Payment Plan'),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: AppTheme.inkPrimary(context),
                      padding: const EdgeInsets.symmetric(vertical: 16),
                      side: BorderSide(color: AppTheme.hairlineBorder(context)),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                    ),
                  ),
                const SizedBox(height: 12),
              ],

              TextButton(
                onPressed: () {
                  ref.read(authStateProvider.notifier).logout();
                },
                child: Text(
                  'Log Out',
                  style: TextStyle(color: AppTheme.inkSecondary(context)),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
