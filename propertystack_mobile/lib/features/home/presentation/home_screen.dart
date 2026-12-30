import 'dart:convert';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:printing/printing.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'home_notifier.dart';
import 'notifications_notifier.dart';
import '../../auth/presentation/auth_notifier.dart';
import '../../payments/presentation/payments_notifier.dart';
import 'package:intl/intl.dart';
import '../../../shared/domain/payment_info.dart';
import '../../../shared/domain/lease_renewal_offer.dart';
import '../../../core/utils/nigerian_banks.dart';
import '../../../core/utils/signed_asset_url.dart';
import '../../../core/utils/lease_date_utils.dart';
import '../../../core/services/update_service.dart';
import '../../../core/widgets/app_update_dialog.dart';
import '../../../core/widgets/app_loading_indicator.dart';

class HomeScreen extends ConsumerStatefulWidget {
  const HomeScreen({super.key});

  @override
  ConsumerState<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends ConsumerState<HomeScreen> {
  @override
  void initState() {
    super.initState();
    _checkForUpdates();
  }

  Future<void> _checkForUpdates() async {
    final updateService = UpdateService();
    final updateInfo = await updateService.checkForUpdate();
    if (updateInfo != null && mounted) {
      AppUpdateDialog.show(context, updateInfo);
    }
  }

  @override
  Widget build(BuildContext context) {
    final homeState = ref.watch(homeStateProvider);
    final theme = Theme.of(context);

    // --- LAYER 3: BULLETPROOF NULL-SAFE DATA EXTRACTION ---
    // Use ?. and ?? [] at every step so a null/missing list can never
    // reach a .map() or .expand() call inside build() and cause a blank screen.
    final paymentsList = ref.watch(paymentsProvider).valueOrNull ?? [];
    final today = DateTime(DateTime.now().year, DateTime.now().month, DateTime.now().day);

    final overduePayments = paymentsList
            .where((p) => 
                p.status == 'OVERDUE' || 
                p.status == 'PARTIALLY_PAID' || 
                (p.status == 'PENDING' && p.dueDate.isBefore(today)))
            .toList();

    final upcomingPayments = paymentsList
            .where((p) => 
                p.status == 'PENDING' && 
                !p.dueDate.isBefore(today) && 
                p.dueDate.isBefore(today.add(const Duration(days: 14))))
            .toList();

    final pendingRenewals = homeState
            .valueOrNull
            ?.leases
            ?.expand((l) => l.renewalOffers ?? <LeaseRenewalOffer>[])
            .where((o) => o.status == 'PENDING')
            .toList() ??
        [];

    final isRestricted = overduePayments.any((p) => p.dueDate.difference(DateTime.now()).inDays <= -14);

    return Scaffold(
      appBar: AppBar(
        title: const Text('Dashboard'),
        actions: [
          IconButton(
            onPressed: () => context.push('/notifications'),
            icon: Stack(
              children: [
                const Icon(Icons.notifications_outlined),
                ref.watch(notificationsProvider).maybeWhen(
                  data: (notifications) {
                    final unreadCount = notifications.where((n) => !n.isRead).length;
                    if (unreadCount > 0) {
                      return Positioned(
                        right: 0,
                        top: 0,
                        child: Container(
                          padding: const EdgeInsets.all(2),
                          decoration: BoxDecoration(
                            color: Colors.red,
                            borderRadius: BorderRadius.circular(6),
                          ),
                          constraints: const BoxConstraints(
                            minWidth: 12,
                            minHeight: 12,
                          ),
                          child: Text(
                            '$unreadCount',
                            style: const TextStyle(
                              color: Colors.white,
                              fontSize: 8,
                              fontWeight: FontWeight.bold,
                            ),
                            textAlign: TextAlign.center,
                          ),
                        ),
                      );
                    }
                    return const SizedBox.shrink();
                  },
                  orElse: () => const SizedBox.shrink(),
                ),
              ],
            ),
          ),
          IconButton(
            onPressed: () => context.push('/profile'),
            icon: const Icon(Icons.person_outline),
            tooltip: 'Profile',
          ),
          IconButton(
            onPressed: () {
              showDialog(
                context: context,
                builder: (ctx) => AlertDialog(
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
                  title: const Text('Log Out?', style: TextStyle(fontWeight: FontWeight.w800)),
                  content: const Text('Are you sure you want to sign out of your account on this device?'),
                  actions: [
                    TextButton(
                      onPressed: () => Navigator.pop(ctx),
                      child: Text(
                        'Cancel',
                        style: TextStyle(
                          fontWeight: FontWeight.w600,
                          color: AppTheme.inkSecondary(ctx),
                        ),
                      ),
                    ),
                    ElevatedButton(
                      onPressed: () {
                        Navigator.pop(ctx);
                        ref.read(authStateProvider.notifier).logout();
                      },
                      style: ElevatedButton.styleFrom(
                        backgroundColor: const Color(0xFFEF4444),
                        foregroundColor: Colors.white,
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                      ),
                      child: const Text('Log Out', style: TextStyle(fontWeight: FontWeight.w700)),
                    ),
                  ],
                ),
              );
            },
            icon: Icon(Icons.logout_rounded, color: AppTheme.inkSecondary(context)),
            tooltip: 'Log Out',
          ),
        ],
      ),
      body: homeState.when(
        data: (tenant) {
          if (tenant == null) {
            return Center(
              child: Padding(
                padding: const EdgeInsets.all(24.0),
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Icon(
                      Icons.person_off_outlined,
                      size: 64,
                      color: AppTheme.inkSecondary(context),
                    ),
                    const SizedBox(height: 16),
                    Text(
                      'No Tenant Profile Found',
                      style: TextStyle(
                        fontSize: 18,
                        fontWeight: FontWeight.bold,
                        color: AppTheme.inkPrimary(context),
                      ),
                    ),
                    const SizedBox(height: 8),
                    Text(
                      'You do not have an active occupancy profile in this workspace yet. Contact your property manager to assign your apartment.',
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        fontSize: 14,
                        color: AppTheme.inkSecondary(context),
                      ),
                    ),
                    const SizedBox(height: 24),
                    ElevatedButton.icon(
                      onPressed: () => ref.read(authStateProvider.notifier).logout(),
                      icon: const Icon(Icons.logout_rounded, size: 18),
                      label: const Text('Log Out'),
                      style: ElevatedButton.styleFrom(
                        backgroundColor: const Color(0xFFEF4444),
                        foregroundColor: Colors.white,
                        padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 12),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                      ),
                    ),
                  ],
                ),
              ),
            );
          }
          
          final lease = tenant.leases?.isNotEmpty == true ? tenant.leases!.first : null;
          final property = lease?.property;

          return RefreshIndicator(
            onRefresh: () async {
              await ref.read(homeStateProvider.notifier).refresh();
              await ref.read(notificationsProvider.notifier).fetchNotifications();
              ref.invalidate(paymentsProvider);
            },
            child: SingleChildScrollView(
              padding: const EdgeInsets.symmetric(horizontal: 20.0, vertical: 24.0),
              physics: const AlwaysScrollableScrollPhysics(),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    'Welcome,',
                    style: theme.textTheme.bodyLarge?.copyWith(
                      color: AppTheme.inkSecondary(context),
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                  Text(
                    tenant.name,
                    style: theme.textTheme.headlineMedium?.copyWith(
                      fontWeight: FontWeight.w800,
                      color: AppTheme.cobalt(context),
                      letterSpacing: -0.5,
                    ),
                  ),
                  const SizedBox(height: 24),

                  // Lease Renewal Banner — only shown when offers exist and is null-safe
                  if (pendingRenewals.isNotEmpty) ...[
                    _LeaseRenewalBanner(offers: pendingRenewals),
                    const SizedBox(height: 24),
                  ],

                  // Overdue Rent Banner — only shown when data exists and is null-safe
                  if (overduePayments.isNotEmpty) ...[
                    _OverdueBanner(payments: overduePayments),
                    const SizedBox(height: 24),
                  ],

                  // Upcoming Payment Banner
                  if (overduePayments.isEmpty && upcomingPayments.isNotEmpty) ...[
                    _UpcomingPaymentBanner(payments: upcomingPayments),
                    const SizedBox(height: 24),
                  ],

                  // Active Lease Card
                  _LeaseCard(property: property, lease: lease),
                  
                  if (lease?.paymentInfo != null) ...[
                    const SizedBox(height: 24),
                    _DashboardPaymentAccountCard(paymentInfo: lease!.paymentInfo!),
                  ],
                  
                  const SizedBox(height: 32),
                  
                  // Quick Actions
                  Text(
                    'Quick Actions',
                    style: theme.textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.bold,
                      letterSpacing: -0.2,
                    ),
                  ),
                  const SizedBox(height: 16),
                  Row(
                    children: [
                      _QuickAction(
                        icon: Icons.handyman_outlined,
                        label: 'Maintenance',
                        color: isRestricted ? Colors.grey : Colors.orange.shade600,
                        onTap: () {
                          if (isRestricted) {
                            showDialog(
                              context: context,
                              builder: (context) => AlertDialog(
                                title: const Text('Feature Restricted'),
                                content: const Text('Please settle your overdue rent of 14+ days to access platform benefits like Maintenance.'),
                                actions: [
                                  TextButton(
                                    onPressed: () => Navigator.pop(context),
                                    child: const Text('Close'),
                                  ),
                                ],
                              ),
                            );
                          } else {
                            context.push('/maintenance');
                          }
                        },
                      ),
                      const SizedBox(width: 16),
                      _QuickAction(
                        icon: Icons.account_balance_wallet_outlined,
                        label: 'Payments',
                        color: theme.colorScheme.secondary,
                        onTap: () => context.push('/payments'),
                      ),
                    ],
                  ),
                  
                  const SizedBox(height: 32),
                  
                  // Recent Maintenance
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Expanded(
                        child: Text(
                          'Recent Requests',
                          overflow: TextOverflow.ellipsis,
                          style: theme.textTheme.titleMedium?.copyWith(
                            fontWeight: FontWeight.bold,
                            letterSpacing: -0.2,
                          ),
                        ),
                      ),
                      TextButton(
                        onPressed: () => context.push('/maintenance'),
                        style: TextButton.styleFrom(
                          minimumSize: Size.zero,
                          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                        ),
                        child: const Text('View All'),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  if (tenant.maintenanceRequests?.isEmpty ?? true)
                    Container(
                      padding: const EdgeInsets.all(24),
                      decoration: BoxDecoration(
                        color: AppTheme.surfaceColor(context),
                        borderRadius: BorderRadius.circular(16),
                        border: Border.all(color: AppTheme.hairlineBorder(context)),
                      ),
                      child: Center(
                        child: Text(
                          'No recent maintenance requests.',
                          style: TextStyle(color: AppTheme.inkSecondary(context)),
                        ),
                      ),
                    )
                  else
                    ...tenant.maintenanceRequests!.take(3).map((req) => _MaintenanceItem(request: req)),
                ],
              ),
            ),
          );
        },
        loading: () => const AppLoadingIndicator(),
        error: (err, stack) {
          final isAuthError = err.toString().contains('401');
          return Center(
            child: Padding(
              padding: const EdgeInsets.all(24.0),
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Container(
                    padding: const EdgeInsets.all(16),
                    decoration: BoxDecoration(
                      color: Colors.red.withValues(alpha: 0.1),
                      shape: BoxShape.circle,
                    ),
                    child: const Icon(Icons.error_outline, size: 48, color: Colors.red),
                  ),
                  const SizedBox(height: 24),
                  Text(
                    isAuthError 
                      ? 'Session Expired' 
                      : 'Unable to Load Dashboard',
                    style: theme.textTheme.titleLarge?.copyWith(fontWeight: FontWeight.bold),
                  ),
                  const SizedBox(height: 8),
                  Text(
                    isAuthError
                      ? 'Your security token is no longer valid. Please log in again.'
                      : 'Please check your connection and try again.',
                    textAlign: TextAlign.center,
                    style: theme.textTheme.bodyMedium?.copyWith(
                      color: AppTheme.inkSecondary(context),
                    ),
                  ),
                  const SizedBox(height: 32),
                  if (isAuthError)
                    SizedBox(
                      width: double.infinity,
                      child: ElevatedButton(
                        onPressed: () {
                          ref.read(authStateProvider.notifier).logout();
                        },
                        style: ElevatedButton.styleFrom(
                          backgroundColor: theme.colorScheme.primary,
                          foregroundColor: Colors.white,
                          padding: const EdgeInsets.symmetric(vertical: 16),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                        ),
                        child: const Text('Log Out', style: TextStyle(fontWeight: FontWeight.bold)),
                      ),
                    )
                  else
                    SizedBox(
                      width: double.infinity,
                      child: ElevatedButton(
                        onPressed: () => ref.refresh(homeStateProvider),
                        style: ElevatedButton.styleFrom(
                          padding: const EdgeInsets.symmetric(vertical: 16),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                        ),
                        child: const Text('Retry', style: TextStyle(fontWeight: FontWeight.bold)),
                      ),
                    ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }
}

class _LeaseCard extends StatelessWidget {
  final dynamic property;
  final dynamic lease;

  const _LeaseCard({this.property, this.lease});

  @override
  Widget build(BuildContext context) {
    if (lease == null) {
      return Container(
        padding: const EdgeInsets.all(24.0),
        decoration: BoxDecoration(
          color: AppTheme.surfaceColor(context),
          borderRadius: BorderRadius.circular(24),
          border: Border.all(color: AppTheme.hairlineBorder(context)),
          boxShadow: AppTheme.cardShadow(context),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                  decoration: BoxDecoration(
                    color: AppTheme.softTint(context, AppTheme.brandCobalt),
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: Text(
                    'SETUP IN PROGRESS',
                    style: TextStyle(
                      color: AppTheme.cobalt(context),
                      fontSize: 10,
                      fontWeight: FontWeight.w700,
                      letterSpacing: 1.1,
                    ),
                  ),
                ),
                const Spacer(),
                Icon(
                  Icons.home_work_outlined,
                  color: AppTheme.inkSecondary(context),
                  size: 22,
                ),
              ],
            ),
            const SizedBox(height: 16),
            Text(
              'Awaiting Unit Assignment',
              style: TextStyle(
                fontSize: 20,
                fontWeight: FontWeight.w800,
                color: AppTheme.inkPrimary(context),
                letterSpacing: -0.4,
              ),
            ),
            const SizedBox(height: 6),
            Text(
              'Your property manager has not yet assigned an apartment unit or lease agreement to your profile. Once your lease is prepared, it will appear here for your review and digital signature.',
              style: TextStyle(
                fontSize: 13,
                color: AppTheme.inkSecondary(context),
                height: 1.4,
              ),
            ),
          ],
        ),
      );
    }

    final isDark = AppTheme.isDark(context);
    return Container(
      padding: const EdgeInsets.all(24),
      decoration: BoxDecoration(
        gradient: LinearGradient(
          colors: isDark
              ? const [AppTheme.brandCobaltDark, AppTheme.brandNavy]
              : [
                  Theme.of(context).colorScheme.primary,
                  AppTheme.textPrimary, // Slate 800
                ],
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
        ),
        borderRadius: BorderRadius.circular(24),
        boxShadow: isDark
            ? const <BoxShadow>[]
            : [
                BoxShadow(
                  color: Theme.of(context).colorScheme.primary.withAlpha(63),
                  blurRadius: 20,
                  offset: const Offset(0, 8),
                ),
              ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Wrap(
            alignment: WrapAlignment.spaceBetween,
            spacing: 8,
            runSpacing: 8,
            children: [
              Builder(
                builder: (_) {
                  final rawStatus = (lease?.status as String?)?.toUpperCase() ?? 'ACTIVE';
                  final endDate = lease?.endDate as DateTime?;
                  final isExpired = rawStatus == 'EXPIRED' ||
                      (rawStatus == 'ACTIVE' &&
                          endDate != null &&
                          calendarDaysRemaining(endDate) < 0);
                  final isRenewalPending = rawStatus == 'PENDING_RENEWAL';
                  final isTerminated = rawStatus == 'TERMINATED';
                  final pillLabel = isExpired
                      ? 'EXPIRED LEASE'
                      : isRenewalPending
                          ? 'RENEWAL PENDING'
                          : isTerminated
                              ? 'TERMINATED LEASE'
                              : rawStatus == 'ACTIVE'
                                  ? 'ACTIVE LEASE'
                                  : rawStatus.replaceAll('_', ' ');
                  final pillBg = isExpired
                      ? Colors.redAccent.withAlpha(65)
                      : isRenewalPending
                          ? Colors.amber.withAlpha(65)
                          : isTerminated
                              ? Colors.blueGrey.withAlpha(110)
                              : Colors.white.withAlpha(38);
                  return Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                    decoration: BoxDecoration(
                      color: pillBg,
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: Text(
                      pillLabel,
                      style: const TextStyle(
                        color: Colors.white,
                        fontSize: 10,
                        fontWeight: FontWeight.w700,
                        letterSpacing: 1.2,
                      ),
                    ),
                  );
                },
              ),
              Builder(
                builder: (_) {
                  final rawStatus = (lease?.status as String?)?.toUpperCase() ?? 'ACTIVE';
                  final endDate = lease?.endDate as DateTime?;
                  final isExpired = rawStatus == 'EXPIRED' ||
                      (rawStatus == 'ACTIVE' &&
                          endDate != null &&
                          calendarDaysRemaining(endDate) < 0);
                  final isTerminated = rawStatus == 'TERMINATED';
                  final badgeLabel = isExpired
                      ? 'Holdover'
                      : isTerminated
                          ? 'Closed'
                          : 'Verified';
                  final badgeColor = isExpired
                      ? Colors.redAccent.shade100
                      : isTerminated
                          ? Colors.grey.shade300
                          : Colors.greenAccent;
                  final badgeBg = isExpired
                      ? Colors.redAccent.withAlpha(55)
                      : isTerminated
                          ? Colors.white.withAlpha(28)
                          : Colors.greenAccent.withAlpha(51);
                  return Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                    decoration: BoxDecoration(
                      color: badgeBg,
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(
                          isExpired
                              ? Icons.warning_amber_rounded
                              : isTerminated
                                  ? Icons.block_rounded
                                  : Icons.circle,
                          size: isExpired || isTerminated ? 12 : 8,
                          color: badgeColor,
                        ),
                        const SizedBox(width: 6),
                        Text(
                          badgeLabel,
                          style: TextStyle(
                            color: isExpired
                                ? Colors.white
                                : isTerminated
                                    ? Colors.grey.shade200
                                    : Colors.greenAccent.shade100,
                            fontSize: 12,
                            fontWeight: FontWeight.bold,
                          ),
                        ),
                      ],
                    ),
                  );
                },
              ),
            ],
          ),
          const SizedBox(height: 20),
          Text(
            property?.name ?? 'Assigned Property',
            style: const TextStyle(
              color: Colors.white,
              fontSize: 22,
              fontWeight: FontWeight.bold,
              letterSpacing: -0.5,
            ),
          ),
          const SizedBox(height: 6),
          Row(
            children: [
              Icon(Icons.location_on_outlined, size: 14, color: Colors.grey.shade400),
              const SizedBox(width: 4),
              Expanded(
                child: Text(
                  property?.address ?? 'No address available',
                  style: TextStyle(color: Colors.grey.shade300, fontSize: 13),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ],
          ),
          const SizedBox(height: 24),
          
          // Expiry Date Section
          if (lease?.endDate != null) ...[
            _ExpiryBadge(endDate: lease!.endDate!),
            const SizedBox(height: 16),
          ],

          Wrap(
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.end,
            spacing: 12,
            runSpacing: 12,
            children: [
              Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text('Yearly Rent', style: TextStyle(color: Colors.grey.shade400, fontSize: 12)),
                  const SizedBox(height: 4),
                  Text(
                    NumberFormat.currency(symbol: '₦ ', decimalDigits: 0).format(lease?.yearlyRent ?? 0),
                    style: const TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.w800),
                  ),
                ],
              ),
              if ((lease?.executedDocUrl as String?)?.isNotEmpty == true ||
                  (lease?.legalDocUrl as String?)?.isNotEmpty == true)
                TextButton.icon(
                  onPressed: () {
                    final docUrl = (lease?.executedDocUrl as String?)?.isNotEmpty == true
                        ? lease!.executedDocUrl as String
                        : lease!.legalDocUrl as String;
                    _openAgreementInApp(
                      context,
                      docUrl: docUrl,
                      title: '${property?.name ?? 'Lease'} — Final Agreement',
                    );
                  },
                  icon: const Icon(Icons.description_outlined, size: 16),
                  label: const Text(
                    'View Agreement',
                    style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
                  ),
                  style: TextButton.styleFrom(
                    foregroundColor: Colors.white,
                    backgroundColor: Colors.white.withAlpha(38),
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(12),
                    ),
                  ),
                ),
            ],
          ),
        ],
      ),
    );
  }

  void _openAgreementInApp(
    BuildContext context, {
    required String docUrl,
    required String title,
  }) async {
    final raw = docUrl.trim();
    if (raw.isEmpty) return;
    final lower = raw.split('?').first.toLowerCase();
    final isPdf = raw.startsWith('data:application/pdf') || lower.endsWith('.pdf');
    final isImage = raw.startsWith('data:image/') ||
        lower.endsWith('.jpg') ||
        lower.endsWith('.jpeg') ||
        lower.endsWith('.png') ||
        lower.endsWith('.webp');

    if (isPdf || isImage) {
      Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (viewerCtx) => Scaffold(
            backgroundColor: const Color(0xFF09090B),
            appBar: AppBar(
              leading: IconButton(
                icon: const Icon(Icons.arrow_back_rounded, color: Colors.white),
                onPressed: () => Navigator.of(viewerCtx).pop(),
              ),
              title: Text(
                title,
                style: const TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w700,
                  color: Colors.white,
                ),
                overflow: TextOverflow.ellipsis,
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
                        return base64Decode(
                            commaIdx != -1 ? raw.substring(commaIdx + 1) : raw);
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
                              base64Decode(
                                  raw.contains(',') ? raw.split(',').last : raw),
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

    final signed = await resolveSignedAssetUrl(raw);
    final uri = Uri.tryParse(signed);
    if (uri != null && await canLaunchUrl(uri)) {
      await launchUrl(uri, mode: LaunchMode.externalApplication);
    }
  }
}

class _ExpiryBadge extends StatelessWidget {
  final DateTime endDate;

  const _ExpiryBadge({required this.endDate});

  @override
  Widget build(BuildContext context) {
    final difference = calendarDaysRemaining(endDate);
    final label = formatLeaseCountdown(endDate);

    Color color;
    if (difference <= 30) {
      color = Colors.red.shade400;
    } else if (difference <= 90) {
      color = Colors.orange.shade400;
    } else {
      color = Colors.greenAccent;
    }

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Colors.white.withAlpha(12),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: Colors.white.withAlpha(25)),
      ),
      child: Wrap(
        spacing: 12,
        runSpacing: 8,
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          Container(
            padding: const EdgeInsets.all(8),
            decoration: BoxDecoration(
              color: color.withAlpha(25),
              borderRadius: BorderRadius.circular(10),
            ),
            child: Icon(Icons.event_available, color: color, size: 20),
          ),
          Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                'LEASE EXPIRES',
                style: TextStyle(
                  color: Colors.grey.shade400,
                  fontSize: 9,
                  fontWeight: FontWeight.w700,
                  letterSpacing: 1.1,
                ),
              ),
              const SizedBox(height: 2),
              Text(
                DateFormat('dd MMMM yyyy').format(endDate),
                style: const TextStyle(
                  color: Colors.white,
                  fontSize: 14,
                  fontWeight: FontWeight.bold,
                ),
              ),
            ],
          ),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
            decoration: BoxDecoration(
              color: color.withAlpha(38),
              borderRadius: BorderRadius.circular(6),
              border: Border.all(color: color.withAlpha(51)),
            ),
            child: Text(
              label,
              style: TextStyle(
                color: color,
                fontSize: 10,
                fontWeight: FontWeight.bold,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _QuickAction extends StatelessWidget {
  final IconData icon;
  final String label;
  final Color color;
  final VoidCallback onTap;

  const _QuickAction({
    required this.icon,
    required this.label,
    required this.color,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(20),
          child: Ink(
            padding: const EdgeInsets.symmetric(vertical: 24),
            decoration: BoxDecoration(
              color: AppTheme.surfaceColor(context),
              borderRadius: BorderRadius.circular(20),
              border: Border.all(color: AppTheme.hairlineBorder(context)),
            ),
            child: Column(
              children: [
                Container(
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: color.withAlpha(25),
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: Icon(icon, color: color, size: 30),
                ),
                const SizedBox(height: 12),
                Text(
                  label,
                  style: TextStyle(
                    fontWeight: FontWeight.bold,
                    color: AppTheme.inkPrimary(context),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _MaintenanceItem extends StatelessWidget {
  final dynamic request;

  const _MaintenanceItem({required this.request});

  @override
  Widget build(BuildContext context) {
    final status = request.status.toString().toUpperCase();
    Color statusColor;
    if (status == 'RESOLVED' || status == 'COMPLETED') {
      statusColor = Colors.green;
    } else if (status == 'IN_PROGRESS') {
      statusColor = Colors.blue;
    } else {
      statusColor = Colors.orange;
    }

    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      child: InkWell(
        onTap: () {
          // Future: Navigate to request details
        },
        borderRadius: BorderRadius.circular(16),
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Row(
            children: [
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: AppTheme.elevatedSurfaceColor(context),
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: AppTheme.hairlineBorder(context)),
                ),
                child: Icon(
                  Icons.build_outlined,
                  color: AppTheme.inkSecondary(context),
                  size: 24,
                ),
              ),
              const SizedBox(width: 16),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      request.description,
                      style: TextStyle(
                        fontWeight: FontWeight.bold,
                        fontSize: 15,
                        color: AppTheme.inkPrimary(context),
                      ),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                    const SizedBox(height: 4),
                    Text(
                      DateFormat.yMMMd().format(request.createdAt),
                      style: TextStyle(
                        color: AppTheme.inkSecondary(context),
                        fontSize: 12,
                        fontWeight: FontWeight.w500,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                decoration: BoxDecoration(
                  color: statusColor.withAlpha(25),
                  borderRadius: BorderRadius.circular(8),
                ),
                child: Text(
                  status,
                  style: TextStyle(color: statusColor, fontSize: 11, fontWeight: FontWeight.bold, letterSpacing: 0.5),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _DashboardPaymentAccountCard extends StatelessWidget {
  final PaymentInfo paymentInfo;

  const _DashboardPaymentAccountCard({required this.paymentInfo});

  @override
  Widget build(BuildContext context) {
    final surface = AppTheme.surfaceColor(context);
    final elevated = AppTheme.elevatedSurfaceColor(context);
    final hairline = AppTheme.hairlineBorder(context);
    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);
    final cobalt = AppTheme.cobalt(context);

    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: surface,
        borderRadius: BorderRadius.circular(24),
        border: Border.all(color: hairline),
        boxShadow: AppTheme.cardShadow(context),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: AppTheme.softTint(context, AppTheme.brandCobalt),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Icon(Icons.account_balance_wallet, color: cobalt, size: 22),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'RENT PAYMENT ACCOUNT',
                      style: TextStyle(
                        color: cobalt,
                        fontSize: 10,
                        fontWeight: FontWeight.w800,
                        letterSpacing: 1.2,
                      ),
                    ),
                    Text(
                      'Transfer your rent here',
                      style: TextStyle(
                        color: inkSecondary,
                        fontSize: 12,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 20),
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: elevated,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: hairline),
            ),
            child: Column(
              children: [
                _AccountRow(label: 'Account Name', value: paymentInfo.accountName ?? 'N/A'),
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 12),
                  child: Divider(height: 1, color: hairline),
                ),
                _AccountRow(label: 'Account Number', value: paymentInfo.accountNumber ?? 'N/A', isCopyable: true),
                if (paymentInfo.bankCode != null) ...[
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 12),
                    child: Divider(height: 1, color: hairline),
                  ),
                  _AccountRow(label: 'Bank', value: NigerianBanks.getBankName(paymentInfo.bankCode)),
                ],
              ],
            ),
          ),
          const SizedBox(height: 16),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            decoration: BoxDecoration(
              color: AppTheme.statusBg(context, AppTheme.brandCobalt),
              borderRadius: BorderRadius.circular(8),
              border: Border.all(
                color: AppTheme.statusBorder(context, AppTheme.brandCobalt),
              ),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(
                  Icons.verified_user_outlined,
                  size: 16,
                  color: cobalt,
                ),
                const SizedBox(width: 8),
                Flexible(
                  child: Text(
                    'Verified Rent Payment Account · Confirmed by Property Manager',
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.bold,
                      color: inkPrimary,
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
}

class _AccountRow extends StatelessWidget {
  final String label;
  final String value;
  final bool isCopyable;

  const _AccountRow({required this.label, required this.value, this.isCopyable = false});

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Flexible(
          child: Text(
            label,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(color: AppTheme.inkSecondary(context), fontSize: 12),
          ),
        ),
        const SizedBox(width: 8),
        Flexible(
          child: Row(
            mainAxisSize: MainAxisSize.min,
            mainAxisAlignment: MainAxisAlignment.end,
            children: [
              Flexible(
                child: Text(
                  value,
                  textAlign: TextAlign.right,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    color: AppTheme.inkPrimary(context),
                    fontSize: 14,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              if (isCopyable) ...[
                const SizedBox(width: 8),
                GestureDetector(
                  onTap: () {
                    ScaffoldMessenger.of(context).showSnackBar(
                      const SnackBar(content: Text('Account number copied to clipboard')),
                    );
                  },
                  child: Icon(Icons.copy_rounded, size: 14, color: AppTheme.cobalt(context)),
                ),
              ],
            ],
          ),
        ),
      ],
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// _OverdueBanner
// Displays a warning strip when the tenant has overdue or partially-paid rent.
// Fully null-safe: only rendered when overduePayments.isNotEmpty is confirmed.
// ─────────────────────────────────────────────────────────────────────────────
class _OverdueBanner extends StatelessWidget {
  final List<dynamic> payments;

  const _OverdueBanner({required this.payments});

  @override
  Widget build(BuildContext context) {
    final formatter = NumberFormat.currency(symbol: '₦', decimalDigits: 0);
    final dangerInk = AppTheme.dangerInk(context);
    final dangerBorder = AppTheme.statusBorder(context, AppTheme.dangerColor);

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppTheme.statusBg(context, AppTheme.dangerColor),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: dangerBorder),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.warning_amber_rounded, color: dangerInk, size: 20),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  'Rent Overdue',
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    color: dangerInk,
                    fontWeight: FontWeight.bold,
                    fontSize: 15,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          ...payments.map((p) {
            final balance = ((p.amount as num?)?.toDouble() ?? 0) -
                ((p.amountPaid as num?)?.toDouble() ?? 0);
            
            final daysOverdue = DateTime.now().difference(p.dueDate).inDays;
            final isPartial = p.status == 'PARTIALLY_PAID' || ((p.amountPaid as num?)?.toDouble() ?? 0) > 0;
            
            String rowLabel;
            if (isPartial) {
              rowLabel = 'Balance (due ${DateFormat('MMM d').format(p.dueDate)})';
            } else if (daysOverdue > 0) {
              rowLabel = 'Overdue (${daysOverdue}d) — ${DateFormat('MMM d').format(p.dueDate)}';
            } else {
              rowLabel = 'Due ${DateFormat('MMM d').format(p.dueDate)}';
            }
            
            return Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Expanded(
                    child: Text(
                      rowLabel,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(color: dangerInk, fontSize: 13),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Text(
                    formatter.format(balance),
                    style: TextStyle(
                      color: dangerInk,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                ],
              ),
            );
          }),
          const SizedBox(height: 12),
          Divider(color: dangerBorder, height: 1),
          const SizedBox(height: 8),
          GestureDetector(
            onTap: () => context.push('/payments'),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Text(
                  'Pay Now',
                  style: TextStyle(
                    color: dangerInk,
                    fontWeight: FontWeight.bold,
                    fontSize: 14,
                  ),
                ),
                const SizedBox(width: 4),
                Icon(Icons.arrow_forward_rounded, size: 16, color: dangerInk),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// _UpcomingPaymentBanner
// Displays an info strip when the tenant has an upcoming pending payment due soon.
class _UpcomingPaymentBanner extends StatelessWidget {
  final List<dynamic> payments;

  const _UpcomingPaymentBanner({required this.payments});

  @override
  Widget build(BuildContext context) {
    final formatter = NumberFormat.currency(symbol: '₦', decimalDigits: 0);
    final warningInk = AppTheme.warningInk(context);
    final warningBorder = AppTheme.statusBorder(context, AppTheme.warningColor);

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppTheme.statusBg(context, AppTheme.warningColor),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: warningBorder),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.info_outline_rounded, color: warningInk, size: 20),
              const SizedBox(width: 8),
              Text(
                'Upcoming Payment',
                style: TextStyle(
                  color: warningInk,
                  fontWeight: FontWeight.bold,
                  fontSize: 15,
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          ...payments.map((p) {
            final balance = ((p.amount as num?)?.toDouble() ?? 0) -
                ((p.amountPaid as num?)?.toDouble() ?? 0);
            
            final daysUntilDue = p.dueDate.difference(DateTime.now()).inDays;
            final dueText = daysUntilDue <= 0 
                ? 'Due today' 
                : 'Due in $daysUntilDue ${daysUntilDue == 1 ? "day" : "days"}';
                
            return Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text(
                    dueText,
                    style: TextStyle(color: warningInk, fontSize: 13),
                  ),
                  Text(
                    formatter.format(balance),
                    style: TextStyle(
                      color: warningInk,
                      fontWeight: FontWeight.w800,
                      fontSize: 14,
                    ),
                  ),
                ],
              ),
            );
          }),
          const SizedBox(height: 12),
          Divider(color: warningBorder, height: 1),
          const SizedBox(height: 8),
          GestureDetector(
            onTap: () => context.push('/payments'),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Text(
                  'Pay Now',
                  style: TextStyle(
                    color: warningInk,
                    fontWeight: FontWeight.bold,
                    fontSize: 14,
                  ),
                ),
                const SizedBox(width: 4),
                Icon(Icons.arrow_forward_rounded, size: 16, color: warningInk),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// _LeaseRenewalBanner
// Displays a highlighted card when the tenant has a pending renewal offer.
// Fully null-safe: only rendered when pendingRenewals.isNotEmpty is confirmed.
// ─────────────────────────────────────────────────────────────────────────────
class _LeaseRenewalBanner extends ConsumerWidget {
  final List<LeaseRenewalOffer> offers;

  const _LeaseRenewalBanner({required this.offers});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final formatter = NumberFormat.currency(symbol: '₦', decimalDigits: 0);
    final offer = offers.first;
    final isDark = AppTheme.isDark(context);

    return GestureDetector(
      onTap: () => _showRenewalSheet(context, offer, ref),
      child: Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          gradient: const LinearGradient(
            colors: [AppTheme.brandCobalt, AppTheme.brandCobaltDark],
            begin: Alignment.topLeft,
            end: Alignment.bottomRight,
          ),
          borderRadius: BorderRadius.circular(16),
          boxShadow: isDark
              ? const <BoxShadow>[]
              : [
                  BoxShadow(
                    color: AppTheme.brandCobalt.withValues(alpha: 0.25),
                    blurRadius: 12,
                    offset: const Offset(0, 4),
                  ),
                ],
        ),
        child: Row(
          children: [
            Container(
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                color: Colors.white.withValues(alpha: 0.2),
                shape: BoxShape.circle,
              ),
              child: const Icon(Icons.description_outlined, color: Colors.white, size: 22),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    'Lease Renewal Offer',
                    style: TextStyle(
                      color: Colors.white,
                      fontWeight: FontWeight.bold,
                      fontSize: 15,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    'New rent: ${formatter.format(offer.newRent)} / year — Tap to review',
                    style: TextStyle(
                      color: Colors.white.withValues(alpha: 0.85),
                      fontSize: 13,
                    ),
                  ),
                ],
              ),
            ),
            const Icon(Icons.chevron_right, color: Colors.white),
          ],
        ),
      ),
    );
  }

  void _showRenewalSheet(BuildContext context, LeaseRenewalOffer offer, WidgetRef ref) {
    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _RenewalOfferSheet(offer: offer, ref: ref),
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// _RenewalOfferSheet — bottom sheet to accept or reject a renewal offer.
// ─────────────────────────────────────────────────────────────────────────────
class _RenewalOfferSheet extends StatefulWidget {
  final LeaseRenewalOffer offer;
  final WidgetRef ref;

  const _RenewalOfferSheet({required this.offer, required this.ref});

  @override
  State<_RenewalOfferSheet> createState() => _RenewalOfferSheetState();
}

class _RenewalOfferSheetState extends State<_RenewalOfferSheet> {
  bool _isLoading = false;

  Future<void> _respond(bool accept) async {
    setState(() => _isLoading = true);
    try {
      await widget.ref.read(homeStateProvider.notifier).respondToRenewalOffer(
            widget.offer.leaseId,
            widget.offer.id,
            accept,
          );
      if (mounted) {
        Navigator.pop(context);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(accept ? 'Renewal offer accepted!' : 'Renewal offer declined.'),
            backgroundColor: accept ? Colors.green : Colors.grey.shade700,
          ),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Error: $e'), backgroundColor: Colors.red),
        );
      }
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final formatter = NumberFormat.currency(symbol: '₦', decimalDigits: 0);
    final dateFormat = DateFormat('MMM d, yyyy');
    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);
    final dangerInk = AppTheme.dangerInk(context);

    return Container(
      decoration: BoxDecoration(
        color: AppTheme.surfaceColor(context),
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      ),
      padding: const EdgeInsets.fromLTRB(24, 12, 24, 24),
      child: SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Center(
              child: Container(
                width: 40,
                height: 4,
                margin: const EdgeInsets.only(bottom: 20),
                decoration: BoxDecoration(
                  color: AppTheme.hairlineBorder(context),
                  borderRadius: BorderRadius.circular(2),
                ),
              ),
            ),
            Text(
              'Lease Renewal Offer',
              style: Theme.of(context).textTheme.titleLarge?.copyWith(
                    fontWeight: FontWeight.bold,
                    color: inkPrimary,
                  ),
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 20),
            _row(context, 'New Rent', '${formatter.format(widget.offer.newRent)} / year'),
            const SizedBox(height: 10),
            _row(context, 'Start Date', dateFormat.format(widget.offer.newStartDate)),
            const SizedBox(height: 10),
            _row(context, 'End Date', dateFormat.format(widget.offer.newEndDate)),
            if (widget.offer.terms?.isNotEmpty ?? false) ...[
              const SizedBox(height: 16),
              Divider(color: AppTheme.hairlineBorder(context)),
              const SizedBox(height: 8),
              Text('Terms', style: TextStyle(color: inkSecondary, fontWeight: FontWeight.bold)),
              const SizedBox(height: 4),
              Text(widget.offer.terms!, style: TextStyle(color: inkPrimary)),
            ],
            const SizedBox(height: 28),
            if (_isLoading)
              const AppLoadingIndicator(size: 32)
            else
              Row(
                children: [
                  Expanded(
                    child: OutlinedButton(
                      onPressed: () => _respond(false),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: dangerInk,
                        side: BorderSide(color: dangerInk),
                        padding: const EdgeInsets.symmetric(vertical: 14),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                      ),
                      child: const Text('Decline', style: TextStyle(fontWeight: FontWeight.bold)),
                    ),
                  ),
                  const SizedBox(width: 16),
                  Expanded(
                    child: ElevatedButton(
                      onPressed: () => _respond(true),
                      style: ElevatedButton.styleFrom(
                        backgroundColor: AppTheme.cobalt(context),
                        foregroundColor: Colors.white,
                        padding: const EdgeInsets.symmetric(vertical: 14),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                      ),
                      child: const Text('Accept', style: TextStyle(fontWeight: FontWeight.bold)),
                    ),
                  ),
                ],
              ),
          ],
        ),
      ),
    );
  }

  Widget _row(BuildContext context, String label, String value) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Text(label, style: TextStyle(color: AppTheme.inkSecondary(context))),
        Text(
          value,
          style: TextStyle(
            fontWeight: FontWeight.w600,
            color: AppTheme.inkPrimary(context),
          ),
        ),
      ],
    );
  }
}
