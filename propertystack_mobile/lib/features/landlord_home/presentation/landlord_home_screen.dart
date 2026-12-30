import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';
import '../../auth/presentation/auth_notifier.dart';
import '../../auth/domain/user.dart';
import '../../../../core/utils/nigerian_banks.dart';
import '../../../../core/widgets/timeframe_bottom_sheet.dart';
import '../../../../core/widgets/landlord_bottom_nav_bar.dart';
import '../../../../core/widgets/header_action_icons.dart';
import '../../../../core/services/update_service.dart';
import '../../../../core/widgets/app_update_dialog.dart';
import '../data/landlord_stats.dart';
import 'landlord_home_notifier.dart';
import 'widgets/bank_change_approval_card.dart';
import 'widgets/subscription_expiry_banner_card.dart';
import '../../owners/presentation/bank_change_requests_notifier.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';

class LandlordHomeScreen extends ConsumerStatefulWidget {
  const LandlordHomeScreen({super.key});

  @override
  ConsumerState<LandlordHomeScreen> createState() => _LandlordHomeScreenState();
}

class _LandlordHomeScreenState extends ConsumerState<LandlordHomeScreen> {
  String _selectedTimeframe = 'This Month';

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
    final authState = ref.watch(authStateProvider);
    final statsState = ref.watch(landlordStatsProvider);

    final user = authState.valueOrNull;
    final isManager = user?.role == 'PROPERTY_MANAGER' ||
        user?.globalRole == 'PROPERTY_MANAGER' ||
        (user?.workspaces.any((m) => m.role == 'PROPERTY_MANAGER') ?? false);
    final userName = user?.name?.isNotEmpty == true ? user!.name!.split(' ').first : user?.email ?? 'User';
    final stats = statsState.valueOrNull;

    return Scaffold(
      backgroundColor: AppTheme.scaffoldColor(context),
      body: SafeArea(
        child: RefreshIndicator(
                onRefresh: () async {
                  await ref.read(authStateProvider.notifier).checkAuth();
                  ref.invalidate(landlordStatsProvider);
                  ref.invalidate(workspaceUpgradeRequestsProvider);
                  await ref
                      .read(bankChangeRequestsProvider.notifier)
                      .loadRequests();
                },
                child: SingleChildScrollView(
                  physics: const AlwaysScrollableScrollPhysics(),
                  padding: const EdgeInsets.symmetric(horizontal: 20.0, vertical: 16.0),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      // 1. Top Header Bar
                      _buildHeader(context, userName: userName, isManager: isManager),
                      const SizedBox(height: 20),

                      if (!isManager) const BankChangeApprovalCard(),
                      if (isManager) const SubscriptionExpiryBannerCard(),

                      // 2. Timeframe Filter Dropdown
                      _buildTimeframeDropdown(context),
                      const SizedBox(height: 24),

                      // 3. Metrics Summary Grid (2x2)
                      _buildMetricsGrid(context, stats: stats, isManager: isManager),
                      const SizedBox(height: 24),

                      // 4. Next Payout & Cashflow Pipeline Card
                      _buildPayoutPipelineCard(context, stats: stats, user: user, isManager: isManager),
                      const SizedBox(height: 28),

                      // 5. Action Needed Section
                      _buildActionNeededSection(context, userName: userName, stats: stats, isManager: isManager),
                      const SizedBox(height: 24),
                    ],
                  ),
                ),
              ),
      ),

      // 6. Bottom Navigation Bar
      bottomNavigationBar: const LandlordBottomNavBar(currentIndex: 0),
    );
  }

  /// Top Header with Welcome Message & Action Icons (Help, Notifications, Profile)
  Widget _buildHeader(BuildContext context, {required String userName, required bool isManager}) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Welcome back, $userName',
                style: TextStyle(
                  fontSize: 22,
                  fontWeight: FontWeight.w800,
                  color: AppTheme.inkPrimary(context),
                  letterSpacing: -0.4,
                ),
              ),
              const SizedBox(height: 4),
              Text(
                isManager
                    ? "Here's your operations and portfolio summary today."
                    : "Here's your investment and earnings summary today.",
                style: TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w400,
                  color: AppTheme.inkSecondary(context),
                ),
              ),
            ],
          ),
        ),
        const HeaderActionIcons(),
      ],
    );
  }

  /// Timeframe Pill Dropdown
  Widget _buildTimeframeDropdown(BuildContext context) {
    return InkWell(
      onTap: () async {
        final result = await TimeframeBottomSheet.show(
          context,
          selectedTimeframe: _selectedTimeframe,
        );
        if (result != null) {
          setState(() {
            _selectedTimeframe = result;
          });
        }
      },
      borderRadius: BorderRadius.circular(12),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        decoration: BoxDecoration(
          color: AppTheme.surfaceColor(context),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: AppTheme.hairlineBorder(context)),
          boxShadow: AppTheme.cardShadow(context),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            SvgPicture.asset(
              'assets/icon/calendar.svg',
              width: 18,
              height: 18,
              colorFilter: ColorFilter.mode(
                AppTheme.cobalt(context),
                BlendMode.srcIn,
              ),
            ),
            const SizedBox(width: 8),
            Flexible(
              child: Text(
                _selectedTimeframe,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w600,
                  color: AppTheme.inkPrimary(context),
                ),
              ),
            ),
            const SizedBox(width: 8),
            SvgPicture.asset(
              'assets/icon/chevron-down.svg',
              width: 16,
              height: 16,
              colorFilter: ColorFilter.mode(
                AppTheme.inkSecondary(context),
                BlendMode.srcIn,
              ),
            ),
          ],
        ),
      ),
    );
  }

  /// 2x2 Grid of Metrics (Total Properties, Total Tenants, Rent Collected, Pending Fixes)
  Widget _buildMetricsGrid(BuildContext context, {LandlordStats? stats, required bool isManager}) {
    final currencyFormatter = NumberFormat.currency(symbol: '₦', decimalDigits: 2);
    final rentFormatted = currencyFormatter.format(stats?.rentCollected ?? 0.0);

    final totalProperties = stats?.totalProperties ?? 0;
    final totalTenants = stats?.totalTenants ?? 0;
    final rentCollected = stats?.rentCollected ?? 0.0;
    final pendingFixes = stats?.pendingMaintenance ?? 0;

    return Column(
      children: [
        IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Expanded(
                child: _buildMetricCard(
                  context,
                  title: isManager ? 'Total Properties' : 'My Properties',
                  value: '$totalProperties',
                  subtitle: totalProperties > 0 ? '$totalProperties Active' : '0 Active',
                ),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: _buildMetricCard(
                  context,
                  title: isManager ? 'Total Tenants' : 'My Tenants',
                  value: '$totalTenants',
                  subtitle: totalTenants > 0 ? '$totalTenants Active' : '0 Active',
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 14),
        IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Expanded(
                child: _buildMetricCard(
                  context,
                  title: isManager ? 'Rent Collected' : 'Gross Rent',
                  value: rentFormatted,
                  subtitle: rentCollected > 0 ? 'This Month' : 'No collections yet',
                  isCurrency: true,
                ),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: _buildMetricCard(
                  context,
                  title: 'Pending Fixes',
                  value: '$pendingFixes',
                  subtitle: pendingFixes > 0 ? 'Requires attention' : 'All clear',
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _buildMetricCard(
    BuildContext context, {
    required String title,
    required String value,
    required String subtitle,
    bool isCurrency = false,
  }) {
    final inkSecondary = AppTheme.inkSecondary(context);

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppTheme.surfaceColor(context),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: AppTheme.hairlineBorder(context)),
        boxShadow: AppTheme.cardShadow(context),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(
            title,
            style: TextStyle(
              fontSize: 13,
              fontWeight: FontWeight.w600,
              color: inkSecondary,
            ),
          ),
          FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Text(
              value,
              style: TextStyle(
                fontSize: isCurrency ? 22 : 26,
                fontWeight: FontWeight.w800,
                color: AppTheme.inkPrimary(context),
                letterSpacing: -0.5,
              ),
            ),
          ),
          Text(
            subtitle,
            style: TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w400,
              color: inkSecondary,
            ),
          ),
        ],
      ),
    );
  }

  /// Rent Payment Account & Cashflow Pipeline Card
  Widget _buildPayoutPipelineCard(
    BuildContext context, {
    LandlordStats? stats,
    User? user,
    required bool isManager,
  }) {
    final currencyFormatter = NumberFormat.currency(symbol: '₦', decimalDigits: 2);
    final grossRent = stats?.rentCollected ?? 0.0;
    // Typical property management commission is 10%
    final mgmtFee = grossRent > 0 ? (grossRent * 0.10) : 0.0;
    final netPayout = (grossRent - mgmtFee).clamp(0.0, double.infinity);

    final bankCode = user?.bankCode;
    final accNum = user?.accountNumber;
    final accName = user?.accountName;
    final hasBank = accNum != null && accNum.trim().isNotEmpty;
    final bankName = NigerianBanks.getBankName(bankCode);

    final isDark = AppTheme.isDark(context);
    final surface = AppTheme.surfaceColor(context);
    final elevated = AppTheme.elevatedSurfaceColor(context);
    final hairline = AppTheme.hairlineBorder(context);
    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);
    final cobalt = AppTheme.cobalt(context);
    final successInk = AppTheme.successInk(context);
    final warningInk = AppTheme.warningInk(context);
    final statusBase =
        (isManager || hasBank) ? AppTheme.successColor : AppTheme.warningColor;
    final statusInk = (isManager || hasBank) ? successInk : warningInk;

    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: surface,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: hairline),
        boxShadow: AppTheme.cardShadow(context),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // Header Row
          Wrap(
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: 8,
            runSpacing: 8,
            children: [
              Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Container(
                    width: 32,
                    height: 32,
                    decoration: BoxDecoration(
                      color: AppTheme.softTint(context, AppTheme.brandCobalt),
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Icon(
                      Icons.account_balance_wallet_rounded,
                      color: cobalt,
                      size: 18,
                    ),
                  ),
                  const SizedBox(width: 10),
                  Flexible(
                    child: Text(
                      'Payout Pipeline',
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 17,
                        fontWeight: FontWeight.w800,
                        color: inkPrimary,
                        letterSpacing: -0.3,
                      ),
                    ),
                  ),
                ],
              ),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                decoration: BoxDecoration(
                  color: AppTheme.statusBg(context, statusBase),
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(
                    color: AppTheme.statusBorder(context, statusBase),
                  ),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(
                      (isManager || hasBank)
                          ? Icons.check_circle_rounded
                          : Icons.info_outline_rounded,
                      size: 12,
                      color: statusInk,
                    ),
                    const SizedBox(width: 4),
                    Flexible(
                      child: Text(
                        isManager
                            ? 'Per-Landlord Accounts'
                            : (hasBank ? 'Rent Account Active' : 'Rent Account Pending'),
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 11,
                          fontWeight: FontWeight.w700,
                          color: statusInk,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 16),

          // Payout Amount Banner
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              gradient: LinearGradient(
                colors: isDark
                    ? const [AppTheme.darkSurfaceElevated, Color(0xFF0E2342)]
                    : const [Color(0xFFF8FAFC), Color(0xFFEFF6FF)],
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
              ),
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: hairline),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Wrap(
                  alignment: WrapAlignment.spaceBetween,
                  spacing: 8,
                  runSpacing: 4,
                  children: [
                    Text(
                      'ESTIMATED NET PAYOUT',
                      style: TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w800,
                        color: inkSecondary,
                        letterSpacing: 0.8,
                      ),
                    ),
                    Text(
                      grossRent > 0 ? 'Active Cycle' : 'Cleared',
                      style: TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w600,
                        color: grossRent > 0 ? cobalt : inkSecondary,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.centerLeft,
                  child: Text(
                    currencyFormatter.format(netPayout),
                    style: TextStyle(
                      fontSize: 28,
                      fontWeight: FontWeight.w900,
                      color: inkPrimary,
                      letterSpacing: -0.8,
                    ),
                  ),
                ),
                const SizedBox(height: 12),
                if (isManager)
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
                    child: Row(
                      children: [
                        Icon(
                          Icons.account_balance_rounded,
                          size: 18,
                          color: cobalt,
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Text(
                            'Rent payment bank accounts are managed per landlord in Owners → Landlord Settings.',
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w600,
                              color: inkPrimary,
                            ),
                          ),
                        ),
                      ],
                    ),
                  )
                else
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: hasBank
                        ? AppTheme.statusBg(context, AppTheme.brandCobalt)
                        : surface,
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(
                      color: hasBank
                          ? AppTheme.statusBorder(context, AppTheme.brandCobalt)
                          : hairline,
                    ),
                  ),
                  child: hasBank
                      ? Row(
                          children: [
                            Container(
                              width: 34,
                              height: 34,
                              decoration: BoxDecoration(
                                color: AppTheme.navyOrCobalt(context),
                                borderRadius: BorderRadius.circular(9),
                              ),
                              child: const Icon(
                                Icons.account_balance_rounded,
                                color: Colors.white,
                                size: 17,
                              ),
                            ),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    'TENANT RENT PAYMENT ACCOUNT · BY MANAGER',
                                    style: TextStyle(
                                      fontSize: 10,
                                      fontWeight: FontWeight.w800,
                                      letterSpacing: 0.4,
                                      color: cobalt,
                                    ),
                                  ),
                                  const SizedBox(height: 3),
                                  Text(
                                    accNum,
                                    style: TextStyle(
                                      fontSize: 15,
                                      fontWeight: FontWeight.w800,
                                      letterSpacing: 0.5,
                                      color: inkPrimary,
                                    ),
                                  ),
                                  Text(
                                    '${bankName != "N/A" ? bankName : "Bank"}${accName != null && accName.isNotEmpty ? " · $accName" : ""}',
                                    style: TextStyle(
                                      fontSize: 12,
                                      fontWeight: FontWeight.w600,
                                      color: inkSecondary,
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
                                color: cobalt,
                              ),
                              tooltip: 'Copy account number',
                            ),
                          ],
                        )
                      : Row(
                          children: [
                            Icon(
                              Icons.info_outline_rounded,
                              size: 16,
                              color: warningInk,
                            ),
                            const SizedBox(width: 8),
                            Expanded(
                              child: Text(
                                'Your Property Manager has not set the rent payment bank account yet.',
                                style: TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w600,
                                  color: inkSecondary,
                                ),
                              ),
                            ),
                          ],
                        ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),

          // Cashflow Pipeline Breakdown
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
            decoration: BoxDecoration(
              color: elevated,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: hairline),
            ),
            child: Column(
              children: [
                _buildPipelineRow(
                  context,
                  title: 'Gross Rent Collected',
                  amount: currencyFormatter.format(grossRent),
                  amountColor: inkPrimary,
                  prefixIcon: Icons.add_rounded,
                  prefixColor: successInk,
                ),
                const SizedBox(height: 10),
                _buildPipelineRow(
                  context,
                  title: 'Agency Commission (10%)',
                  amount: '- ${currencyFormatter.format(mgmtFee)}',
                  amountColor: inkSecondary,
                  prefixIcon: Icons.remove_rounded,
                  prefixColor: inkSecondary,
                ),
                const SizedBox(height: 10),
                _buildPipelineRow(
                  context,
                  title: 'Maintenance Deductions',
                  amount: '- ₦0.00',
                  amountColor: inkSecondary,
                  prefixIcon: Icons.remove_rounded,
                  prefixColor: inkSecondary,
                ),
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 8),
                  child: Divider(height: 1, color: hairline),
                ),
                _buildPipelineRow(
                  context,
                  title: 'Net Cashflow',
                  amount: currencyFormatter.format(netPayout),
                  amountColor: successInk,
                  isBold: true,
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),

          // Action Button
          SizedBox(
            width: double.infinity,
            height: 46,
            child: ElevatedButton.icon(
              onPressed: () {
                if (isManager) {
                  context.go('/landlord/owners');
                } else {
                  context.go('/landlord/payments');
                }
              },
              icon: Icon(
                isManager
                    ? Icons.manage_accounts_rounded
                    : Icons.receipt_long_rounded,
                color: Colors.white,
                size: 18,
              ),
              label: Text(
                isManager
                    ? 'Manage Landlord Accounts'
                    : 'View Payment Ledger',
                style: const TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w700,
                  color: Colors.white,
                ),
              ),
              style: ElevatedButton.styleFrom(
                backgroundColor: AppTheme.brandCobalt,
                elevation: 0,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(12),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildPipelineRow(
    BuildContext context, {
    required String title,
    required String amount,
    required Color amountColor,
    IconData? prefixIcon,
    Color? prefixColor,
    bool isBold = false,
  }) {
    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);

    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Expanded(
          child: Row(
            children: [
              if (prefixIcon != null) ...[
                Icon(prefixIcon, size: 14, color: prefixColor ?? inkSecondary),
                const SizedBox(width: 6),
              ],
              Expanded(
                child: Text(
                  title,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 13,
                    fontWeight: isBold ? FontWeight.w700 : FontWeight.w500,
                    color: isBold ? inkPrimary : inkSecondary,
                  ),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(width: 8),
        Text(
          amount,
          style: TextStyle(
            fontSize: 13,
            fontWeight: isBold ? FontWeight.w800 : FontWeight.w600,
            color: amountColor,
          ),
        ),
      ],
    );
  }

  /// Action Needed Section (Renewal Approvals, Overdue Payments, Expiring Leases, All Caught Up)
  Widget _buildActionNeededSection(BuildContext context, {required String userName, LandlordStats? stats, required bool isManager}) {
    final overdueCount = stats?.overduePaymentsCount ?? 0;
    final expiringCount = stats?.expiringLeasesCount ?? 0;
    final expiredCount = stats?.expiredLeasesCount ?? 0;
    final pendingApprovalsCount = stats?.pendingLandlordRenewalsCount ?? 0;
    final hasActions = overdueCount > 0 || expiringCount > 0 || pendingApprovalsCount > 0;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          'Action Needed',
          style: TextStyle(
            fontSize: 18,
            fontWeight: FontWeight.w700,
            color: AppTheme.inkPrimary(context),
          ),
        ),
        const SizedBox(height: 14),

        if (hasActions) ...[
          if (pendingApprovalsCount > 0) ...[
            _buildRenewalApprovalsCard(
              context,
              count: pendingApprovalsCount,
              isManager: isManager,
            ),
            if (overdueCount > 0 || expiringCount > 0) const SizedBox(height: 12),
          ],
          if (overdueCount > 0) ...[
            _buildOverduePaymentsCard(context, overdueCount: overdueCount),
            if (expiringCount > 0) const SizedBox(height: 12),
          ],
          if (expiringCount > 0) ...[
            _buildExpiringLeasesCard(
              context,
              expiringCount: expiringCount,
              expiredCount: expiredCount,
            ),
          ],
        ] else ...[
          _buildAllCaughtUpCard(
            context,
            hasProperties: (stats?.totalProperties ?? 0) > 0,
            isManager: isManager,
          ),
        ],
      ],
    );
  }

  Widget _buildRenewalApprovalsCard(BuildContext context, {required int count, required bool isManager}) {
    final cobalt = AppTheme.cobalt(context);
    final cobaltBg = AppTheme.statusBg(context, AppTheme.brandCobalt);

    return InkWell(
      onTap: () => context.push('/landlord/renewals'),
      borderRadius: BorderRadius.circular(16),
      child: Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: AppTheme.surfaceColor(context),
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: AppTheme.statusBorder(context, AppTheme.brandCobalt)),
          boxShadow: AppTheme.cardShadow(context),
        ),
        child: Row(
          children: [
            Container(
              width: 44,
              height: 44,
              decoration: BoxDecoration(
                color: cobaltBg,
                shape: BoxShape.circle,
              ),
              alignment: Alignment.center,
              child: Icon(Icons.verified_user_outlined, color: cobalt, size: 22),
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    isManager ? 'Awaiting Landlord Approval' : 'Renewal Approvals Needed',
                    style: TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w700,
                      color: AppTheme.inkPrimary(context),
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    isManager
                        ? '$count renewal proposal${count == 1 ? '' : 's'} waiting on landlord'
                        : '$count renewal proposal${count == 1 ? '' : 's'} awaiting your review',
                    style: TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w400,
                      color: AppTheme.inkSecondary(context),
                    ),
                  ),
                ],
              ),
            ),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
              decoration: BoxDecoration(
                color: cobaltBg,
                borderRadius: BorderRadius.circular(12),
              ),
              child: Text(
                'Review',
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w700,
                  color: cobalt,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildAllCaughtUpCard(BuildContext context, {required bool hasProperties, required bool isManager}) {
    final successInk = AppTheme.successInk(context);
    final successBg = AppTheme.statusBg(context, AppTheme.successColor);

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppTheme.surfaceColor(context),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: AppTheme.hairlineBorder(context)),
        boxShadow: AppTheme.cardShadow(context),
      ),
      child: Row(
        children: [
          Container(
            width: 44,
            height: 44,
            decoration: BoxDecoration(
              color: successBg,
              shape: BoxShape.circle,
            ),
            alignment: Alignment.center,
            child: Icon(
              Icons.check_circle_outline_rounded,
              color: successInk,
              size: 24,
            ),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'All caught up',
                  style: TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w700,
                    color: AppTheme.inkPrimary(context),
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  hasProperties
                      ? 'No overdue payments or expiring leases right now.'
                      : (isManager
                          ? 'No actions needed. Add properties and tenants to start tracking payments.'
                          : 'Your portfolio is up to date. You will be notified of new rent deposits or approvals.'),
                  style: TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w400,
                    color: AppTheme.inkSecondary(context),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(width: 8),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
            decoration: BoxDecoration(
              color: successBg,
              borderRadius: BorderRadius.circular(12),
            ),
            child: Text(
              'Clear',
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w700,
                color: successInk,
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildOverduePaymentsCard(BuildContext context, {required int overdueCount}) {
    final dangerInk = AppTheme.dangerInk(context);
    final dangerBg = AppTheme.statusBg(context, AppTheme.dangerColor);

    return InkWell(
      onTap: () {
        context.push('/landlord/payments');
      },
      borderRadius: BorderRadius.circular(16),
      child: Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: AppTheme.surfaceColor(context),
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: AppTheme.hairlineBorder(context)),
          boxShadow: AppTheme.cardShadow(context),
        ),
        child: Row(
          children: [
            Container(
              width: 44,
              height: 44,
              decoration: BoxDecoration(
                color: dangerBg,
                shape: BoxShape.circle,
              ),
              padding: const EdgeInsets.all(11),
              child: SvgPicture.asset(
                'assets/icon/alert-triangle.svg',
                colorFilter: ColorFilter.mode(dangerInk, BlendMode.srcIn),
              ),
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Overdue Payments',
                    style: TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w700,
                      color: AppTheme.inkPrimary(context),
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    '$overdueCount invoice${overdueCount == 1 ? ' is' : 's are'} past due',
                    style: TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w400,
                      color: AppTheme.inkSecondary(context),
                    ),
                  ),
                ],
              ),
            ),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
              decoration: BoxDecoration(
                color: dangerBg,
                borderRadius: BorderRadius.circular(12),
              ),
              child: Text(
                'Overdue',
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w700,
                  color: dangerInk,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildExpiringLeasesCard(BuildContext context, {required int expiringCount, int expiredCount = 0}) {
    final warningInk = expiredCount > 0
        ? AppTheme.dangerInk(context)
        : AppTheme.warningInk(context);
    final warningBg = AppTheme.statusBg(
      context,
      expiredCount > 0 ? AppTheme.dangerColor : AppTheme.warningColor,
    );

    final soonCount = (expiringCount - expiredCount).clamp(0, expiringCount);
    final subtitle = expiredCount > 0
        ? '$expiredCount expired holdover, $soonCount expiring within 90 days'
        : '$expiringCount lease${expiringCount == 1 ? ' is' : 's are'} expiring in the next 90 days';

    return InkWell(
      onTap: () {
        context.push('/landlord/renewals');
      },
      borderRadius: BorderRadius.circular(16),
      child: Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: AppTheme.surfaceColor(context),
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: AppTheme.hairlineBorder(context)),
          boxShadow: AppTheme.cardShadow(context),
        ),
        child: Row(
          children: [
            Container(
              width: 44,
              height: 44,
              decoration: BoxDecoration(
                color: warningBg,
                shape: BoxShape.circle,
              ),
              padding: const EdgeInsets.all(11),
              child: SvgPicture.asset(
                'assets/icon/clock.svg',
                colorFilter: ColorFilter.mode(warningInk, BlendMode.srcIn),
              ),
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    expiredCount > 0 ? 'Expired & Expiring Leases' : 'Expiring Leases',
                    style: TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w700,
                      color: AppTheme.inkPrimary(context),
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    subtitle,
                    style: TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w400,
                      color: AppTheme.inkSecondary(context),
                    ),
                  ),
                ],
              ),
            ),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
              decoration: BoxDecoration(
                color: warningBg,
                borderRadius: BorderRadius.circular(12),
              ),
              child: Text(
                'View',
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w700,
                  color: warningInk,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
