import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';
import 'package:propertystack_mobile/core/network/api_client.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';
import 'package:propertystack_mobile/features/auth/domain/user.dart';
import 'package:propertystack_mobile/features/auth/domain/workspace.dart';
import 'package:propertystack_mobile/features/auth/presentation/auth_notifier.dart';
import 'package:propertystack_mobile/features/profile/presentation/billing_subscription_screen.dart';
import 'package:propertystack_mobile/main.dart';

const Duration kExpiryWarning7Days = Duration(days: 7);
const Duration kExpiryWarning1Day = Duration(hours: 24);
const Duration kPendingReceiptGrace = Duration(hours: 48);

enum MobileExpiryBannerKind {
  hidden,
  pendingReview,
  expiring1d,
  expiring7d,
}

class MobileExpiryBannerStage {
  final MobileExpiryBannerKind kind;
  final bool isGracePeriod;
  final int hoursRemaining;
  final int daysRemaining;
  final String cycleAnchor;
  final String formattedExpiry;

  const MobileExpiryBannerStage._({
    required this.kind,
    this.isGracePeriod = false,
    this.hoursRemaining = 0,
    this.daysRemaining = 0,
    this.cycleAnchor = '',
    this.formattedExpiry = '',
  });

  const MobileExpiryBannerStage.hidden()
      : this._(kind: MobileExpiryBannerKind.hidden);

  const MobileExpiryBannerStage.pendingReview({
    required bool isGracePeriod,
    required String cycleAnchor,
    required String formattedExpiry,
  }) : this._(
          kind: MobileExpiryBannerKind.pendingReview,
          isGracePeriod: isGracePeriod,
          cycleAnchor: cycleAnchor,
          formattedExpiry: formattedExpiry,
        );

  const MobileExpiryBannerStage.expiring1d({
    required int hoursRemaining,
    required String cycleAnchor,
    required String formattedExpiry,
  }) : this._(
          kind: MobileExpiryBannerKind.expiring1d,
          hoursRemaining: hoursRemaining,
          cycleAnchor: cycleAnchor,
          formattedExpiry: formattedExpiry,
        );

  const MobileExpiryBannerStage.expiring7d({
    required int daysRemaining,
    required String cycleAnchor,
    required String formattedExpiry,
  }) : this._(
          kind: MobileExpiryBannerKind.expiring7d,
          daysRemaining: daysRemaining,
          cycleAnchor: cycleAnchor,
          formattedExpiry: formattedExpiry,
        );
}

bool isWithinExpiryBannerWindow({
  required String? plan,
  required String? subscriptionExpiresAt,
  DateTime? now,
}) {
  final normalizedPlan = (plan ?? 'FREE').toUpperCase();
  if ((normalizedPlan != 'PRO' && normalizedPlan != 'ENTERPRISE') ||
      subscriptionExpiresAt == null ||
      subscriptionExpiresAt.isEmpty) {
    return false;
  }
  final expiryDate = DateTime.tryParse(subscriptionExpiresAt);
  if (expiryDate == null) return false;

  final referenceNow = now ?? DateTime.now();
  final diffMs =
      expiryDate.millisecondsSinceEpoch - referenceNow.millisecondsSinceEpoch;
  return diffMs <= kExpiryWarning7Days.inMilliseconds &&
      diffMs > -kPendingReceiptGrace.inMilliseconds;
}

MobileExpiryBannerStage evaluateMobileExpiryBannerStage({
  required String? plan,
  required String? subscriptionExpiresAt,
  required bool hasPendingUpgradeRequest,
  DateTime? now,
}) {
  final normalizedPlan = (plan ?? 'FREE').toUpperCase();
  if ((normalizedPlan != 'PRO' && normalizedPlan != 'ENTERPRISE') ||
      subscriptionExpiresAt == null ||
      subscriptionExpiresAt.isEmpty) {
    return const MobileExpiryBannerStage.hidden();
  }

  final expiryDate = DateTime.tryParse(subscriptionExpiresAt);
  if (expiryDate == null) {
    return const MobileExpiryBannerStage.hidden();
  }

  final referenceNow = now ?? DateTime.now();
  final remainingMs =
      expiryDate.millisecondsSinceEpoch - referenceNow.millisecondsSinceEpoch;
  final cycleAnchor = DateFormat('yyyy-MM-dd').format(expiryDate.toUtc());
  final formattedExpiry = DateFormat('MMM d, yyyy').format(expiryDate.toLocal());

  if (remainingMs <= 0) {
    final elapsedPastMs =
        referenceNow.millisecondsSinceEpoch - expiryDate.millisecondsSinceEpoch;
    if (hasPendingUpgradeRequest &&
        elapsedPastMs < kPendingReceiptGrace.inMilliseconds) {
      return MobileExpiryBannerStage.pendingReview(
        isGracePeriod: true,
        cycleAnchor: cycleAnchor,
        formattedExpiry: formattedExpiry,
      );
    }
    return const MobileExpiryBannerStage.hidden();
  }

  if (remainingMs > kExpiryWarning7Days.inMilliseconds) {
    return const MobileExpiryBannerStage.hidden();
  }

  if (hasPendingUpgradeRequest) {
    return MobileExpiryBannerStage.pendingReview(
      isGracePeriod: false,
      cycleAnchor: cycleAnchor,
      formattedExpiry: formattedExpiry,
    );
  }

  if (remainingMs <= kExpiryWarning1Day.inMilliseconds) {
    final hoursRemaining =
        (remainingMs / (60 * 60 * 1000)).ceil().clamp(1, 24);
    return MobileExpiryBannerStage.expiring1d(
      hoursRemaining: hoursRemaining,
      cycleAnchor: cycleAnchor,
      formattedExpiry: formattedExpiry,
    );
  }

  final daysRemaining =
      (remainingMs / (24 * 60 * 60 * 1000)).ceil().clamp(2, 7);
  return MobileExpiryBannerStage.expiring7d(
    daysRemaining: daysRemaining,
    cycleAnchor: cycleAnchor,
    formattedExpiry: formattedExpiry,
  );
}

String buildMobileDailySnoozeKey(
  String workspaceId,
  String cycleAnchor, {
  DateTime? now,
}) {
  final todayIso =
      DateFormat('yyyy-MM-dd').format((now ?? DateTime.now()).toUtc());
  return 'ps_sub_expiry_snooze_${workspaceId}_${cycleAnchor}_$todayIso';
}

final workspaceUpgradeRequestsProvider = FutureProvider.autoDispose
    .family<List<Map<String, dynamic>>, String>((ref, workspaceId) async {
  final res = await ApiClient().dio.get(
        '/workspaces/$workspaceId/upgrade-requests',
      );
  final data = res.data;
  final rawList = (data is Map ? data['upgradeRequests'] : null)
          as List<dynamic>? ??
      const [];
  return rawList
      .whereType<Map<String, dynamic>>()
      .map(Map<String, dynamic>.from)
      .toList();
});

class SubscriptionExpiryBannerCard extends ConsumerStatefulWidget {
  final List<Map<String, dynamic>>? debugUpgradeRequests;
  final DateTime? debugNow;

  const SubscriptionExpiryBannerCard({
    super.key,
    this.debugUpgradeRequests,
    this.debugNow,
  });

  static final Set<String> _sessionSnoozedKeys = <String>{};

  @visibleForTesting
  static void clearSessionSnoozesForTesting() {
    _sessionSnoozedKeys.clear();
  }

  @override
  ConsumerState<SubscriptionExpiryBannerCard> createState() =>
      _SubscriptionExpiryBannerCardState();
}

class _SubscriptionExpiryBannerCardState
    extends ConsumerState<SubscriptionExpiryBannerCard> {
  String? _checkedSnoozeKey;

  WorkspaceMember? _resolveManagerMembership(User? user) {
    if (user == null) return null;
    final managerMemberships = user.workspaces
        .where((m) => m.role == 'PROPERTY_MANAGER')
        .toList();
    if (managerMemberships.isEmpty) return null;
    if (user.workspaceId != null) {
      for (final m in managerMemberships) {
        if (m.workspaceId == user.workspaceId ||
            m.workspace.id == user.workspaceId) {
          return m;
        }
      }
    }
    return managerMemberships.first;
  }

  Future<void> _loadPersistedSnoozeIfNeeded(String snoozeKey) async {
    if (_checkedSnoozeKey == snoozeKey) return;
    _checkedSnoozeKey = snoozeKey;
    if (widget.debugUpgradeRequests != null || widget.debugNow != null) {
      return;
    }
    try {
      final stored = await ApiClient().storage.read(key: snoozeKey);
      if (stored == '1' && mounted) {
        setState(() {
          SubscriptionExpiryBannerCard._sessionSnoozedKeys.add(snoozeKey);
        });
      }
    } catch (_) {
      // Ignore secure storage plugin unavailability in headless environments.
    }
  }

  Future<void> _snoozeForToday(String snoozeKey) async {
    HapticFeedback.lightImpact();
    setState(() {
      SubscriptionExpiryBannerCard._sessionSnoozedKeys.add(snoozeKey);
    });
    if (widget.debugUpgradeRequests != null || widget.debugNow != null) {
      return;
    }
    try {
      await ApiClient().storage.write(key: snoozeKey, value: '1');
    } catch (_) {
      // Session snooze already applied in memory.
    }
  }

  Future<void> _openBilling(Workspace ws) async {
    HapticFeedback.lightImpact();
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => BillingSubscriptionScreen(
          workspaceId: ws.id,
          initialWorkspaceName: ws.name,
        ),
      ),
    );
    if (!mounted) return;
    await ref.read(authStateProvider.notifier).refreshUserSilently();
    if (widget.debugUpgradeRequests == null) {
      ref.invalidate(workspaceUpgradeRequestsProvider(ws.id));
    }
  }

  @override
  Widget build(BuildContext context) {
    final user = ref.watch(authStateProvider).valueOrNull;
    final membership = _resolveManagerMembership(user);
    if (membership == null) return const SizedBox.shrink();

    final ws = membership.workspace;
    final normalizedPlan = ws.plan.toUpperCase();
    final withinWindow = isWithinExpiryBannerWindow(
      plan: normalizedPlan,
      subscriptionExpiresAt: ws.subscriptionExpiresAt,
      now: widget.debugNow,
    );

    if (!withinWindow) {
      return const SizedBox.shrink();
    }

    if (widget.debugUpgradeRequests == null) {
      ref.listen(socketEventStreamProvider, (prev, next) {
        if (!next.hasValue) return;
        final type = next.value!['type']?.toString() ?? '';
        if (type == 'WORKSPACE_UPDATED' ||
            type == 'UPGRADE_REQUEST_UPDATED' ||
            type == 'NOTIFICATION_CREATED') {
          ref.invalidate(workspaceUpgradeRequestsProvider(ws.id));
        }
      });
    }

    List<Map<String, dynamic>> requests;
    if (widget.debugUpgradeRequests != null) {
      requests = widget.debugUpgradeRequests!;
    } else {
      final requestsAsync = ref.watch(workspaceUpgradeRequestsProvider(ws.id));
      if (requestsAsync.isLoading && !requestsAsync.hasValue) {
        return const SizedBox.shrink();
      }
      requests = requestsAsync.valueOrNull ?? const <Map<String, dynamic>>[];
    }

    final hasPendingUpgradeRequest = requests.any(
      (r) => r['status']?.toString().toUpperCase() == 'PENDING',
    );

    final stage = evaluateMobileExpiryBannerStage(
      plan: normalizedPlan,
      subscriptionExpiresAt: ws.subscriptionExpiresAt,
      hasPendingUpgradeRequest: hasPendingUpgradeRequest,
      now: widget.debugNow,
    );

    if (stage.kind == MobileExpiryBannerKind.hidden) {
      return const SizedBox.shrink();
    }

    final snoozeKey = buildMobileDailySnoozeKey(
      ws.id,
      stage.cycleAnchor,
      now: widget.debugNow,
    );
    if (stage.kind == MobileExpiryBannerKind.expiring7d) {
      _loadPersistedSnoozeIfNeeded(snoozeKey);
      if (SubscriptionExpiryBannerCard._sessionSnoozedKeys.contains(snoozeKey)) {
        return const SizedBox.shrink();
      }
    }

    final isDark = Theme.of(context).brightness == Brightness.dark;
    final wsLabel = ws.name.isNotEmpty ? '"${ws.name}"' : 'your workspace';

    if (stage.kind == MobileExpiryBannerKind.pendingReview) {
      return _buildPendingReviewCard(
        ws: ws,
        wsLabel: wsLabel,
        normalizedPlan: normalizedPlan,
        isGracePeriod: stage.isGracePeriod,
        isDark: isDark,
      );
    }

    if (stage.kind == MobileExpiryBannerKind.expiring1d) {
      return _buildUrgent1DayCard(
        ws: ws,
        wsLabel: wsLabel,
        normalizedPlan: normalizedPlan,
        hoursRemaining: stage.hoursRemaining,
        formattedExpiry: stage.formattedExpiry,
        isDark: isDark,
      );
    }

    return _buildReminder7DayCard(
      ws: ws,
      wsLabel: wsLabel,
      normalizedPlan: normalizedPlan,
      daysRemaining: stage.daysRemaining,
      formattedExpiry: stage.formattedExpiry,
      snoozeKey: snoozeKey,
      isDark: isDark,
    );
  }

  Widget _buildPendingReviewCard({
    required Workspace ws,
    required String wsLabel,
    required String normalizedPlan,
    required bool isGracePeriod,
    required bool isDark,
  }) {
    final bgColor =
        isDark ? const Color(0xFF0D1829) : const Color(0xFFEFF6FF);
    final borderColor = AppTheme.brandCobalt.withValues(alpha: 0.30);
    final titleColor = isDark ? Colors.white : AppTheme.brandNavy;
    final bodyColor =
        isDark ? const Color(0xFFCBD5E1) : const Color(0xFF334155);

    return Container(
      width: double.infinity,
      margin: const EdgeInsets.only(bottom: 20),
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: bgColor,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: borderColor, width: 1.2),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.03),
            blurRadius: 10,
            offset: const Offset(0, 4),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                width: 40,
                height: 40,
                decoration: BoxDecoration(
                  color: AppTheme.brandCobalt.withValues(alpha: 0.14),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: const Icon(
                  Icons.verified_user_rounded,
                  color: AppTheme.brandCobalt,
                  size: 20,
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      isGracePeriod
                          ? '48-Hour Verification Grace Active — Renewal Under Review'
                          : 'Renewal Receipt Under Verification',
                      style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w800,
                        color: titleColor,
                        height: 1.25,
                      ),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      'Your uploaded renewal receipt for $wsLabel is awaiting Super Admin verification. Your $normalizedPlan features remain active without interruption.',
                      style: TextStyle(
                        fontSize: 12.5,
                        color: bodyColor,
                        height: 1.4,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 14),
          SizedBox(
            width: double.infinity,
            child: ElevatedButton.icon(
              onPressed: () => _openBilling(ws),
              icon: const Icon(Icons.arrow_forward_rounded, size: 16),
              label: const Text('View Billing'),
              style: ElevatedButton.styleFrom(
                backgroundColor: AppTheme.brandCobalt,
                foregroundColor: Colors.white,
                minimumSize: const Size(double.infinity, 44),
                elevation: 0,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(12),
                ),
                textStyle: const TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildUrgent1DayCard({
    required Workspace ws,
    required String wsLabel,
    required String normalizedPlan,
    required int hoursRemaining,
    required String formattedExpiry,
    required bool isDark,
  }) {
    final bgColor =
        isDark ? const Color(0xFF2A0E17) : const Color(0xFFFFF1F2);
    final borderColor =
        isDark ? const Color(0xFF9F1239) : const Color(0xFFFDA4AF);
    final titleColor =
        isDark ? const Color(0xFFFFE4E6) : const Color(0xFF4C0519);
    final bodyColor =
        isDark ? const Color(0xFFFECDD3) : const Color(0xFF881337);
    final unitLabel = hoursRemaining == 1 ? 'Hour' : 'Hours';

    return Container(
      width: double.infinity,
      margin: const EdgeInsets.only(bottom: 20),
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: bgColor,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: borderColor, width: 1.2),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.03),
            blurRadius: 10,
            offset: const Offset(0, 4),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                width: 40,
                height: 40,
                decoration: BoxDecoration(
                  color: const Color(0xFFE11D48).withValues(alpha: 0.15),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: const Icon(
                  Icons.warning_amber_rounded,
                  color: Color(0xFFE11D48),
                  size: 21,
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Wrap(
                      spacing: 8,
                      runSpacing: 6,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        Text(
                          '$normalizedPlan Subscription Expires Within $hoursRemaining $unitLabel',
                          style: TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.w800,
                            color: titleColor,
                            height: 1.25,
                          ),
                        ),
                        Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 8,
                            vertical: 3,
                          ),
                          decoration: BoxDecoration(
                            color: const Color(0xFFE11D48)
                                .withValues(alpha: 0.14),
                            borderRadius: BorderRadius.circular(999),
                            border: Border.all(
                              color: const Color(0xFFE11D48)
                                  .withValues(alpha: 0.30),
                            ),
                          ),
                          child: Text(
                            'FINAL REMINDER',
                            style: TextStyle(
                              fontSize: 10,
                              fontWeight: FontWeight.w800,
                              letterSpacing: 0.5,
                              color: isDark
                                  ? const Color(0xFFFDA4AF)
                                  : const Color(0xFFBE123C),
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 6),
                    Text(
                      'Your $normalizedPlan plan for $wsLabel expires on $formattedExpiry. Upload your renewal receipt now to enjoy uninterrupted $normalizedPlan access (including a 48-hour verification grace window).',
                      style: TextStyle(
                        fontSize: 12.5,
                        color: bodyColor,
                        height: 1.4,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 14),
          SizedBox(
            width: double.infinity,
            child: ElevatedButton.icon(
              onPressed: () => _openBilling(ws),
              icon: const Icon(Icons.arrow_forward_rounded, size: 16),
              label: const Text('Renew Now'),
              style: ElevatedButton.styleFrom(
                backgroundColor: const Color(0xFFE11D48),
                foregroundColor: Colors.white,
                minimumSize: const Size(double.infinity, 44),
                elevation: 0,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(12),
                ),
                textStyle: const TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildReminder7DayCard({
    required Workspace ws,
    required String wsLabel,
    required String normalizedPlan,
    required int daysRemaining,
    required String formattedExpiry,
    required String snoozeKey,
    required bool isDark,
  }) {
    final bgColor =
        isDark ? const Color(0xFF271C09) : const Color(0xFFFFFBEB);
    final borderColor =
        isDark ? const Color(0xFFB45309) : const Color(0xFFFCD34D);
    final titleColor =
        isDark ? const Color(0xFFFEF3C7) : const Color(0xFF451A03);
    final bodyColor =
        isDark ? const Color(0xFFFDE68A) : const Color(0xFF78350F);

    return Container(
      width: double.infinity,
      margin: const EdgeInsets.only(bottom: 20),
      padding: const EdgeInsets.fromLTRB(16, 12, 8, 16),
      decoration: BoxDecoration(
        color: bgColor,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: borderColor, width: 1.2),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.03),
            blurRadius: 10,
            offset: const Offset(0, 4),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Container(
                  width: 40,
                  height: 40,
                  decoration: BoxDecoration(
                    color: const Color(0xFFF59E0B).withValues(alpha: 0.16),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Icon(
                    Icons.schedule_rounded,
                    color: isDark
                        ? const Color(0xFFFBBF24)
                        : const Color(0xFFB45309),
                    size: 20,
                  ),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.only(top: 4),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Wrap(
                        spacing: 8,
                        runSpacing: 6,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: [
                          Text(
                            '$normalizedPlan Subscription Expiring in $daysRemaining Days',
                            style: TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w800,
                              color: titleColor,
                              height: 1.25,
                            ),
                          ),
                          Container(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 8,
                              vertical: 3,
                            ),
                            decoration: BoxDecoration(
                              color: const Color(0xFFF59E0B)
                                  .withValues(alpha: 0.16),
                              borderRadius: BorderRadius.circular(999),
                              border: Border.all(
                                color: const Color(0xFFF59E0B)
                                    .withValues(alpha: 0.35),
                              ),
                            ),
                            child: Text(
                              'SAVE 10% YEARLY',
                              style: TextStyle(
                                fontSize: 10,
                                fontWeight: FontWeight.w800,
                                letterSpacing: 0.5,
                                color: isDark
                                    ? const Color(0xFFFCD34D)
                                    : const Color(0xFF92400E),
                              ),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 6),
                      Text(
                        'Your $normalizedPlan subscription for $wsLabel ends on $formattedExpiry. Renew early with zero lost days — new Monthly or Yearly validity stacks directly onto your current expiry date.',
                        style: TextStyle(
                          fontSize: 12.5,
                          color: bodyColor,
                          height: 1.4,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              IconButton(
                onPressed: () => _snoozeForToday(snoozeKey),
                tooltip: 'Remind me tomorrow',
                constraints: const BoxConstraints(
                  minWidth: 44,
                  minHeight: 44,
                ),
                icon: Icon(
                  Icons.close_rounded,
                  size: 18,
                  color: isDark
                      ? const Color(0xFFFCD34D)
                      : const Color(0xFF92400E),
                ),
              ),
            ],
          ),
          const SizedBox(height: 14),
          Padding(
            padding: const EdgeInsets.only(right: 8),
            child: SizedBox(
              width: double.infinity,
              child: ElevatedButton.icon(
                onPressed: () => _openBilling(ws),
                icon: const Icon(Icons.arrow_forward_rounded, size: 16),
                label: const Text('Renew Subscription'),
                style: ElevatedButton.styleFrom(
                  backgroundColor:
                      isDark ? AppTheme.brandCobalt : AppTheme.brandNavy,
                  foregroundColor: Colors.white,
                  minimumSize: const Size(double.infinity, 44),
                  elevation: 0,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(12),
                  ),
                  textStyle: const TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
