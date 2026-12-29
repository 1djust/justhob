import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import '../../../core/network/api_client.dart';
import '../../../core/services/lifecycle_service.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/error_message.dart';

class SubscriptionPlanConfig {
  final String key;
  final String title;
  final String tagline;
  final bool popular;
  final int monthlyPrice;
  final int yearlyPrice;
  final int yearlyOriginalPrice;
  final int yearlyMonthlyEquivalent;
  final List<String> features;

  const SubscriptionPlanConfig({
    required this.key,
    required this.title,
    required this.tagline,
    this.popular = false,
    required this.monthlyPrice,
    required this.yearlyPrice,
    required this.yearlyOriginalPrice,
    required this.yearlyMonthlyEquivalent,
    required this.features,
  });
}

const List<SubscriptionPlanConfig> kSubscriptionPlans = [
  SubscriptionPlanConfig(
    key: 'PRO',
    title: 'Pro',
    tagline: 'For growing managers handling multiple properties',
    popular: true,
    monthlyPrice: 5000,
    yearlyPrice: 54000,
    yearlyOriginalPrice: 60000,
    yearlyMonthlyEquivalent: 4500,
    features: [
      'Up to 10 Properties & 50 Units',
      'Up to 50 Tenants & 3 Landlords',
      'Unlimited Invoices & Maintenance Tickets',
      'Automated Email Notifications',
      'Revenue Charts & Portfolio Analytics',
    ],
  ),
  SubscriptionPlanConfig(
    key: 'ENTERPRISE',
    title: 'Enterprise',
    tagline: 'For property companies and large estate portfolios',
    monthlyPrice: 10000,
    yearlyPrice: 108000,
    yearlyOriginalPrice: 120000,
    yearlyMonthlyEquivalent: 9000,
    features: [
      'Unlimited Properties, Units & Tenants',
      'Unlimited Landlords & Co-Owners',
      'Unlimited Invoices & Maintenance Tickets',
      'Full CSV & PDF Financial Data Export',
      'Revenue Analytics & Priority Support',
    ],
  ),
];

String formatNairaAmount(int amount) {
  final str = amount.toString();
  final buffer = StringBuffer();
  for (int i = 0; i < str.length; i++) {
    final posFromEnd = str.length - i;
    buffer.write(str[i]);
    if (posFromEnd > 1 && posFromEnd % 3 == 1) {
      buffer.write(',');
    }
  }
  return '₦${buffer.toString()}';
}

class BillingSubscriptionScreen extends StatefulWidget {
  final String workspaceId;
  final String initialWorkspaceName;
  final String? debugInitialPlan;
  final List<Map<String, dynamic>>? debugInitialRequests;

  const BillingSubscriptionScreen({
    super.key,
    required this.workspaceId,
    required this.initialWorkspaceName,
    this.debugInitialPlan,
    this.debugInitialRequests,
  });

  @override
  State<BillingSubscriptionScreen> createState() =>
      _BillingSubscriptionScreenState();
}

class _BillingSubscriptionScreenState extends State<BillingSubscriptionScreen> {
  static const String _platformBankName = 'Zenith Bank';
  static const String _platformAccountNumber = '1229088194';
  static const String _platformAccountName = 'PropertyStack Technologies Ltd';

  final ApiClient _apiClient = ApiClient();
  final ImagePicker _picker = ImagePicker();

  bool _isLoading = true;
  String _currentPlan = 'FREE';
  String? _subscriptionExpiresAt;
  List<Map<String, dynamic>> _upgradeRequests = const [];

  String _billingCycle = 'YEARLY'; // 'MONTHLY' | 'YEARLY'
  String _selectedUpgradePlan = 'PRO';
  bool _isCheckoutStep = false;

  String? _proofUrl;
  String? _uploadedFileName;
  bool _isUploadingProof = false;
  bool _isSubmittingUpgrade = false;

  @override
  void initState() {
    super.initState();
    if (widget.debugInitialPlan != null) {
      _currentPlan = widget.debugInitialPlan!.toUpperCase();
      if (_currentPlan == 'PRO' || _currentPlan == 'ENTERPRISE') {
        _selectedUpgradePlan = 'ENTERPRISE';
      }
      _upgradeRequests = widget.debugInitialRequests ?? const [];
      _isLoading = false;
    } else {
      _loadBillingData();
    }
  }

  Future<void> _loadBillingData() async {
    setState(() => _isLoading = true);
    try {
      final results = await Future.wait([
        _apiClient.dio.get('/workspaces'),
        _apiClient.dio
            .get('/workspaces/${widget.workspaceId}/upgrade-requests'),
      ]);

      final wsList =
          (results[0].data['workspaces'] as List<dynamic>? ?? const []);
      for (final raw in wsList) {
        if (raw is Map<String, dynamic>) {
          final nested = raw['workspace'];
          final id = raw['workspaceId']?.toString() ??
              (nested is Map ? nested['id']?.toString() : null);
          if (id == widget.workspaceId && nested is Map<String, dynamic>) {
            _currentPlan = (nested['plan']?.toString() ?? 'FREE').toUpperCase();
            _subscriptionExpiresAt =
                nested['subscriptionExpiresAt']?.toString();
            if (_currentPlan == 'PRO' || _currentPlan == 'ENTERPRISE') {
              _selectedUpgradePlan = 'ENTERPRISE';
            }
            break;
          }
        }
      }

      final reqList =
          (results[1].data['upgradeRequests'] as List<dynamic>? ?? const []);
      _upgradeRequests = reqList
          .whereType<Map<String, dynamic>>()
          .map(Map<String, dynamic>.from)
          .toList();
    } catch (e) {
      debugPrint('[BillingSubscriptionScreen] load error: $e');
    } finally {
      if (mounted) {
        setState(() => _isLoading = false);
      }
    }
  }

  Map<String, dynamic>? get _pendingRequest {
    for (final req in _upgradeRequests) {
      if (req['status'] == 'PENDING') return req;
    }
    return null;
  }

  Map<String, dynamic>? get _rejectedRequest {
    if (_upgradeRequests.isEmpty) return null;
    final latest = _upgradeRequests.first;
    if (latest['status'] == 'REJECTED' && latest['dismissedAt'] == null) {
      return latest;
    }
    return null;
  }

  Future<void> _dismissRejectedRequest(Map<String, dynamic> rejected) async {
    final requestId = rejected['id']?.toString();
    if (requestId == null || requestId.isEmpty) return;
    final nowIso = DateTime.now().toIso8601String();

    setState(() {
      _upgradeRequests = _upgradeRequests
          .map(
            (item) => item['id']?.toString() == requestId
                ? <String, dynamic>{...item, 'dismissedAt': nowIso}
                : item,
          )
          .toList();
    });

    if (widget.debugInitialPlan != null) {
      return;
    }

    try {
      await _apiClient.dio.patch(
        '/workspaces/${widget.workspaceId}/upgrade-requests/$requestId/dismiss',
      );
    } catch (e) {
      debugPrint('[BillingSubscriptionScreen] dismiss declined error: $e');
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Failed to dismiss notice. Please try again.'),
          backgroundColor: Color(0xFFEF4444),
          behavior: SnackBarBehavior.floating,
        ),
      );
      await _loadBillingData();
    }
  }

  SubscriptionPlanConfig get _chosenPlanConfig {
    return kSubscriptionPlans.firstWhere(
      (p) => p.key == _selectedUpgradePlan,
      orElse: () => kSubscriptionPlans.first,
    );
  }

  int get _chosenAmountNgn {
    final plan = _chosenPlanConfig;
    return _billingCycle == 'YEARLY' ? plan.yearlyPrice : plan.monthlyPrice;
  }

  Future<void> _pickAndUploadProof() async {
    if (_isUploadingProof || _isSubmittingUpgrade) return;
    try {
      final XFile? file = await LifecycleService.wrapSystemPicker(
        () => _picker.pickImage(
          source: ImageSource.gallery,
          maxWidth: 1600,
          maxHeight: 1600,
          imageQuality: 85,
        ),
      );
      if (file == null || !mounted) return;

      setState(() => _isUploadingProof = true);
      final bytes = await file.readAsBytes();
      final lower = file.name.toLowerCase();
      final contentType = lower.endsWith('.png') ? 'image/png' : 'image/jpeg';

      final presignRes = await _apiClient.dio.post(
        '/uploads/presigned-url',
        data: {
          'fileName': file.name,
          'contentType': contentType,
          'bucket': 'uploads',
        },
      );
      final data = presignRes.data as Map<String, dynamic>;
      final signedUrl = data['signedUrl'] as String;
      final publicUrl = data['publicUrl'] as String;

      final uploadDio = Dio();
      try {
        await uploadDio.put(
          signedUrl,
          data: Stream.fromIterable([bytes]),
          options: Options(
            headers: {
              'Content-Type': contentType,
              'Content-Length': bytes.length,
            },
          ),
        );
      } on DioException catch (uploadErr) {
        await reportMobileStorageUploadFailure(_apiClient.dio, uploadErr);
        if (!mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(getStorageUploadErrorMessage(uploadErr)),
            backgroundColor: const Color(0xFFEF4444),
            behavior: SnackBarBehavior.floating,
          ),
        );
        return;
      }

      if (!mounted) return;
      setState(() {
        _proofUrl = publicUrl;
        _uploadedFileName = file.name;
      });
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Payment receipt uploaded successfully.'),
          backgroundColor: Color(0xFF16A34A),
          behavior: SnackBarBehavior.floating,
        ),
      );
    } catch (e) {
      debugPrint('[BillingSubscriptionScreen] upload proof error: $e');
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Failed to upload payment receipt. Please try again.'),
          backgroundColor: Color(0xFFEF4444),
          behavior: SnackBarBehavior.floating,
        ),
      );
    } finally {
      if (mounted) {
        setState(() => _isUploadingProof = false);
      }
    }
  }

  Future<void> _submitUpgradeRequest() async {
    final proof = _proofUrl;
    if (proof == null || proof.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Please attach your proof of payment first.'),
          backgroundColor: Color(0xFFEF4444),
          behavior: SnackBarBehavior.floating,
        ),
      );
      return;
    }

    setState(() => _isSubmittingUpgrade = true);
    try {
      await _apiClient.dio.post(
        '/workspaces/${widget.workspaceId}/upgrade-requests',
        data: {
          'requestedPlan': _selectedUpgradePlan,
          'billingCycle': _billingCycle,
          'proofUrl': proof,
        },
      );
      if (!mounted) return;
      setState(() {
        _proofUrl = null;
        _uploadedFileName = null;
        _isCheckoutStep = false;
      });
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Upgrade request submitted for verification!'),
          backgroundColor: Color(0xFF16A34A),
          behavior: SnackBarBehavior.floating,
        ),
      );
      await _loadBillingData();
    } on DioException catch (e) {
      if (!mounted) return;
      final message = extractApiErrorMessage(
        e.response?.data,
        statusCode: e.response?.statusCode,
        fallback: 'Failed to submit upgrade request.',
      );
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(message),
          backgroundColor: const Color(0xFFEF4444),
          behavior: SnackBarBehavior.floating,
        ),
      );
    } catch (_) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Failed to submit upgrade request.'),
          backgroundColor: Color(0xFFEF4444),
          behavior: SnackBarBehavior.floating,
        ),
      );
    } finally {
      if (mounted) {
        setState(() => _isSubmittingUpgrade = false);
      }
    }
  }

  String _formatDate(String? iso) {
    if (iso == null || iso.isEmpty) return '';
    final dt = DateTime.tryParse(iso);
    if (dt == null) return iso;
    const months = [
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
    ];
    return '${months[dt.month - 1]} ${dt.day}, ${dt.year}';
  }

  @override
  Widget build(BuildContext context) {
    final isDark = AppTheme.isDark(context);
    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);
    final surface = AppTheme.surfaceColor(context);
    final border = AppTheme.hairlineBorder(context);
    final pending = _pendingRequest;
    final rejected = _rejectedRequest;

    return Scaffold(
      backgroundColor: AppTheme.scaffoldColor(context),
      appBar: AppBar(
        backgroundColor: surface,
        elevation: 0,
        leading: IconButton(
          icon: Icon(
            Icons.arrow_back_ios_new_rounded,
            color: inkPrimary,
            size: 20,
          ),
          onPressed: () {
            if (_isCheckoutStep) {
              setState(() => _isCheckoutStep = false);
            } else {
              Navigator.pop(context);
            }
          },
        ),
        title: Text(
          _isCheckoutStep ? 'Complete Subscription' : 'Billing & Subscriptions',
          style: TextStyle(
            fontSize: 18,
            fontWeight: FontWeight.w800,
            color: inkPrimary,
          ),
        ),
      ),
      body: _isLoading
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: _loadBillingData,
              color: AppTheme.brandCobalt,
              child: SingleChildScrollView(
                key: ValueKey<bool>(_isCheckoutStep),
                physics: const AlwaysScrollableScrollPhysics(),
                padding: const EdgeInsets.all(20),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (_currentPlan == 'FREE' && pending == null) ...[
                      _buildGoldUpgradeCallout(isDark),
                      const SizedBox(height: 18),
                    ],
                    if (_currentPlan != 'FREE') ...[
                      _buildActivePaidPlanCard(
                        surface: surface,
                        border: border,
                        inkPrimary: inkPrimary,
                        inkSecondary: inkSecondary,
                      ),
                      const SizedBox(height: 18),
                    ],
                    if (pending != null) ...[
                      _buildPendingBanner(pending, isDark),
                      const SizedBox(height: 18),
                    ],
                    if (rejected != null && pending == null) ...[
                      _buildRejectedBanner(rejected, isDark),
                      const SizedBox(height: 18),
                    ],
                    if (pending == null) ...[
                      if (!_isCheckoutStep)
                        _buildStepOneChoosePlan(
                          isDark: isDark,
                          surface: surface,
                          border: border,
                          inkPrimary: inkPrimary,
                          inkSecondary: inkSecondary,
                        )
                      else
                        _buildStepTwoCheckout(
                          isDark: isDark,
                          surface: surface,
                          border: border,
                          inkPrimary: inkPrimary,
                          inkSecondary: inkSecondary,
                        ),
                    ],
                    const SizedBox(height: 28),
                  ],
                ),
              ),
            ),
    );
  }

  Widget _buildGoldUpgradeCallout(bool isDark) {
    final bgGradient = isDark
        ? const LinearGradient(
            colors: [Color(0xFF291F09), Color(0xFF1C1609)],
            begin: Alignment.topLeft,
            end: Alignment.bottomRight,
          )
        : const LinearGradient(
            colors: [Color(0xFFFFFBEB), Color(0xFFFEF3C7)],
            begin: Alignment.topLeft,
            end: Alignment.bottomRight,
          );
    final borderColor =
        isDark ? const Color(0xFF92400E) : const Color(0xFFFCD34D);
    final titleColor =
        isDark ? const Color(0xFFFEF3C7) : const Color(0xFF451A03);
    final bodyColor =
        isDark ? const Color(0xFFFDE68A) : const Color(0xFF78350F);

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        gradient: bgGradient,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: borderColor),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 44,
            height: 44,
            decoration: BoxDecoration(
              color: const Color(0xFFF59E0B).withValues(alpha: 0.2),
              borderRadius: BorderRadius.circular(14),
              border: Border.all(
                color: const Color(0xFFF59E0B).withValues(alpha: 0.45),
              ),
            ),
            child: const Icon(
              Icons.workspace_premium_rounded,
              color: Color(0xFFD97706),
              size: 24,
            ),
          ),
          const SizedBox(width: 14),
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
                      'Upgrade Your Workspace',
                      style: TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w800,
                        color: titleColor,
                      ),
                    ),
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 8,
                        vertical: 3,
                      ),
                      decoration: BoxDecoration(
                        color: const Color(0xFFD97706).withValues(alpha: 0.16),
                        borderRadius: BorderRadius.circular(8),
                      ),
                      child: Text(
                        'FREE TIER',
                        style: TextStyle(
                          fontSize: 10,
                          fontWeight: FontWeight.w900,
                          letterSpacing: 0.5,
                          color: titleColor,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                Text(
                  'More properties. More power. Subscribe now and take your management to the next level.',
                  style: TextStyle(
                    fontSize: 12.5,
                    height: 1.4,
                    fontWeight: FontWeight.w600,
                    color: bodyColor,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildActivePaidPlanCard({
    required Color surface,
    required Color border,
    required Color inkPrimary,
    required Color inkSecondary,
  }) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: surface,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'ACTIVE WORKSPACE SUBSCRIPTION',
            style: TextStyle(
              fontSize: 11,
              fontWeight: FontWeight.w800,
              letterSpacing: 0.9,
              color: inkSecondary,
            ),
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 10,
            runSpacing: 6,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Text(
                '$_currentPlan PLAN',
                style: TextStyle(
                  fontSize: 22,
                  fontWeight: FontWeight.w900,
                  color: inkPrimary,
                ),
              ),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
                decoration: BoxDecoration(
                  color: AppTheme.brandCobalt,
                  borderRadius: BorderRadius.circular(8),
                ),
                child: const Text(
                  'ACTIVE',
                  style: TextStyle(
                    fontSize: 10,
                    fontWeight: FontWeight.w900,
                    letterSpacing: 0.6,
                    color: Colors.white,
                  ),
                ),
              ),
            ],
          ),
          if (_subscriptionExpiresAt != null &&
              _subscriptionExpiresAt!.isNotEmpty) ...[
            const SizedBox(height: 6),
            Text(
              'Valid through ${_formatDate(_subscriptionExpiresAt)}',
              style: TextStyle(
                fontSize: 12.5,
                fontWeight: FontWeight.w600,
                color: inkSecondary,
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildStepOneChoosePlan({
    required bool isDark,
    required Color surface,
    required Color border,
    required Color inkPrimary,
    required Color inkSecondary,
  }) {
    final isYearly = _billingCycle == 'YEARLY';
    final chosenPlan = _chosenPlanConfig;
    final chosenAmount = _chosenAmountNgn;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Center(
          child: RichText(
            text: TextSpan(
              style: TextStyle(
                fontSize: 22,
                fontWeight: FontWeight.w900,
                color: inkPrimary,
                letterSpacing: -0.4,
              ),
              children: [
                const TextSpan(text: 'Choose Your '),
                TextSpan(
                  text: 'Plan',
                  style: TextStyle(color: AppTheme.cobalt(context)),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 14),

        // Segmented Monthly / Yearly (Save 10%) Toggle
        Container(
          padding: const EdgeInsets.all(5),
          decoration: BoxDecoration(
            color: AppTheme.elevatedSurfaceColor(context),
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: border),
          ),
          child: Row(
            children: [
              Expanded(
                child: GestureDetector(
                  onTap: () => setState(() => _billingCycle = 'MONTHLY'),
                  child: Container(
                    padding: const EdgeInsets.symmetric(vertical: 11),
                    decoration: BoxDecoration(
                      color: !isYearly ? surface : Colors.transparent,
                      borderRadius: BorderRadius.circular(12),
                      boxShadow: !isYearly && !isDark
                          ? [
                              BoxShadow(
                                color: Colors.black.withValues(alpha: 0.05),
                                blurRadius: 6,
                                offset: const Offset(0, 2),
                              ),
                            ]
                          : null,
                    ),
                    alignment: Alignment.center,
                    child: Text(
                      'Monthly Billing',
                      style: TextStyle(
                        fontSize: 12.5,
                        fontWeight: FontWeight.w800,
                        color: !isYearly ? inkPrimary : inkSecondary,
                      ),
                    ),
                  ),
                ),
              ),
              Expanded(
                child: GestureDetector(
                  onTap: () => setState(() => _billingCycle = 'YEARLY'),
                  child: Container(
                    padding: const EdgeInsets.symmetric(
                      vertical: 11,
                      horizontal: 6,
                    ),
                    decoration: BoxDecoration(
                      color: isYearly ? surface : Colors.transparent,
                      borderRadius: BorderRadius.circular(12),
                      boxShadow: isYearly && !isDark
                          ? [
                              BoxShadow(
                                color: Colors.black.withValues(alpha: 0.05),
                                blurRadius: 6,
                                offset: const Offset(0, 2),
                              ),
                            ]
                          : null,
                    ),
                    child: Wrap(
                      alignment: WrapAlignment.center,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      spacing: 6,
                      runSpacing: 2,
                      children: [
                        Text(
                          'Yearly',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w800,
                            color: isYearly ? inkPrimary : inkSecondary,
                          ),
                        ),
                        Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 7,
                            vertical: 2,
                          ),
                          decoration: BoxDecoration(
                            color:
                                const Color(0xFF10B981).withValues(alpha: 0.16),
                            borderRadius: BorderRadius.circular(999),
                            border: Border.all(
                              color: const Color(0xFF10B981)
                                  .withValues(alpha: 0.35),
                            ),
                          ),
                          child: const Text(
                            'Save 10%',
                            style: TextStyle(
                              fontSize: 10,
                              fontWeight: FontWeight.w900,
                              color: Color(0xFF059669),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 18),

        // Plan Cards (Pro & Enterprise)
        ...kSubscriptionPlans.map((plan) {
          final isCurrentTier = _currentPlan == plan.key;
          final isLowerTier =
              _currentPlan == 'ENTERPRISE' && plan.key == 'PRO';
          final isSelected = _selectedUpgradePlan == plan.key;
          final isPro = plan.key == 'PRO';
          final activePrice = isYearly ? plan.yearlyPrice : plan.monthlyPrice;

          final headerBg = isSelected
              ? (isPro ? AppTheme.brandCobalt : AppTheme.brandNavy)
              : AppTheme.elevatedSurfaceColor(context);
          final headerTextColor = isSelected ? Colors.white : inkPrimary;

          return Padding(
            padding: const EdgeInsets.only(bottom: 16),
            child: InkWell(
              onTap: isLowerTier
                  ? null
                  : () => setState(() => _selectedUpgradePlan = plan.key),
              borderRadius: BorderRadius.circular(22),
              child: Container(
                decoration: BoxDecoration(
                  color: surface,
                  borderRadius: BorderRadius.circular(22),
                  border: Border.all(
                    color: isSelected ? AppTheme.brandCobalt : border,
                    width: isSelected ? 2 : 1,
                  ),
                  boxShadow: isSelected && !isDark
                      ? [
                          BoxShadow(
                            color: AppTheme.brandCobalt.withValues(alpha: 0.10),
                            blurRadius: 16,
                            offset: const Offset(0, 6),
                          ),
                        ]
                      : null,
                ),
                clipBehavior: Clip.antiAlias,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    // Styled Header Band
                    Container(
                      width: double.infinity,
                      padding: const EdgeInsets.symmetric(
                        horizontal: 18,
                        vertical: 14,
                      ),
                      color: headerBg,
                      child: Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  '${plan.title} ${isYearly ? 'Annually' : 'Monthly'}',
                                  style: TextStyle(
                                    fontSize: 16,
                                    fontWeight: FontWeight.w800,
                                    color: headerTextColor,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  plan.tagline,
                                  style: TextStyle(
                                    fontSize: 11.5,
                                    fontWeight: FontWeight.w500,
                                    color: isSelected
                                        ? Colors.white.withValues(alpha: 0.82)
                                        : inkSecondary,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(width: 8),
                          Container(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 9,
                              vertical: 4,
                            ),
                            decoration: BoxDecoration(
                              color: isSelected
                                  ? Colors.white.withValues(alpha: 0.18)
                                  : AppTheme.brandCobalt
                                      .withValues(alpha: 0.12),
                              borderRadius: BorderRadius.circular(999),
                            ),
                            child: Text(
                              isCurrentTier
                                  ? 'CURRENT'
                                  : (plan.popular ? 'POPULAR' : 'UNLIMITED'),
                              style: TextStyle(
                                fontSize: 9.5,
                                fontWeight: FontWeight.w900,
                                letterSpacing: 0.5,
                                color: isSelected
                                    ? Colors.white
                                    : AppTheme.cobalt(context),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),

                    // Price + Strikethrough + 10% OFF Badge + Feature List
                    Padding(
                      padding: const EdgeInsets.all(18),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Wrap(
                            crossAxisAlignment: WrapCrossAlignment.center,
                            spacing: 8,
                            runSpacing: 6,
                            children: [
                              Text(
                                '${formatNairaAmount(activePrice)}/${isYearly ? 'yr' : 'mo'}',
                                style: TextStyle(
                                  fontSize: 24,
                                  fontWeight: FontWeight.w900,
                                  color: inkPrimary,
                                  letterSpacing: -0.5,
                                ),
                              ),
                              if (isYearly) ...[
                                Text(
                                  formatNairaAmount(plan.yearlyOriginalPrice),
                                  style: TextStyle(
                                    fontSize: 15,
                                    fontWeight: FontWeight.w700,
                                    color: inkSecondary,
                                    decoration: TextDecoration.lineThrough,
                                  ),
                                ),
                                Container(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 9,
                                    vertical: 3,
                                  ),
                                  decoration: BoxDecoration(
                                    color: const Color(0xFF10B981)
                                        .withValues(alpha: 0.16),
                                    borderRadius: BorderRadius.circular(999),
                                  ),
                                  child: const Text(
                                    '10% OFF',
                                    style: TextStyle(
                                      fontSize: 10.5,
                                      fontWeight: FontWeight.w900,
                                      color: Color(0xFF059669),
                                    ),
                                  ),
                                ),
                              ],
                            ],
                          ),
                          const SizedBox(height: 5),
                          Text(
                            isYearly
                                ? '${formatNairaAmount(plan.yearlyMonthlyEquivalent)}/mo equivalent — Save ${formatNairaAmount(plan.yearlyOriginalPrice - plan.yearlyPrice)}/yr'
                                : 'Flexible monthly billing · Save 10% on yearly',
                            style: const TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w700,
                              color: Color(0xFF059669),
                            ),
                          ),
                          Padding(
                            padding: const EdgeInsets.symmetric(vertical: 14),
                            child: Divider(height: 1, color: border),
                          ),
                          ...plan.features.map(
                            (feature) => Padding(
                              padding: const EdgeInsets.only(bottom: 9),
                              child: Row(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  const Padding(
                                    padding: EdgeInsets.only(top: 1),
                                    child: Icon(
                                      Icons.check_rounded,
                                      size: 17,
                                      color: Color(0xFF10B981),
                                    ),
                                  ),
                                  const SizedBox(width: 9),
                                  Expanded(
                                    child: Text(
                                      feature,
                                      style: TextStyle(
                                        fontSize: 13,
                                        fontWeight: FontWeight.w600,
                                        color: inkPrimary,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          );
        }),

        const SizedBox(height: 6),
        SizedBox(
          width: double.infinity,
          height: 52,
          child: ElevatedButton(
            onPressed: (_currentPlan == 'ENTERPRISE' && chosenPlan.key == 'PRO')
                ? null
                : () => setState(() => _isCheckoutStep = true),
            style: ElevatedButton.styleFrom(
              backgroundColor: AppTheme.brandCobalt,
              foregroundColor: Colors.white,
              disabledBackgroundColor: border,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(16),
              ),
            ),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Flexible(
                  child: Text(
                    '${_currentPlan == chosenPlan.key ? 'Renew' : 'Continue with'} ${chosenPlan.title} · ${isYearly ? 'Yearly' : 'Monthly'} (${formatNairaAmount(chosenAmount)})',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 14.5,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
                const SizedBox(width: 6),
                const Icon(Icons.arrow_forward_rounded, size: 18),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _buildStepTwoCheckout({
    required bool isDark,
    required Color surface,
    required Color border,
    required Color inkPrimary,
    required Color inkSecondary,
  }) {
    final chosenPlan = _chosenPlanConfig;
    final chosenAmount = _chosenAmountNgn;
    final isYearly = _billingCycle == 'YEARLY';

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        // Selected Plan Summary + Back Action
        Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            color: surface,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: border),
          ),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              InkWell(
                onTap: () => setState(() => _isCheckoutStep = false),
                borderRadius: BorderRadius.circular(8),
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 4,
                    vertical: 4,
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(
                        Icons.arrow_back_rounded,
                        size: 16,
                        color: AppTheme.cobalt(context),
                      ),
                      const SizedBox(width: 5),
                      Text(
                        'Change Plan',
                        style: TextStyle(
                          fontSize: 12.5,
                          fontWeight: FontWeight.w800,
                          color: AppTheme.cobalt(context),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              Flexible(
                child: Text(
                  '${chosenPlan.title} · ${isYearly ? 'Yearly' : 'Monthly'} (${formatNairaAmount(chosenAmount)})',
                  textAlign: TextAlign.right,
                  style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w800,
                    color: inkPrimary,
                  ),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 20),

        // 1. Bank Transfer Card
        Text(
          '1. TRANSFER SUBSCRIPTION FEE',
          style: TextStyle(
            fontSize: 11.5,
            fontWeight: FontWeight.w800,
            letterSpacing: 0.8,
            color: inkSecondary,
          ),
        ),
        const SizedBox(height: 8),
        Container(
          width: double.infinity,
          padding: const EdgeInsets.all(18),
          decoration: BoxDecoration(
            color: surface,
            borderRadius: BorderRadius.circular(20),
            border: Border.all(color: border),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'EXACT AMOUNT TO TRANSFER',
                style: TextStyle(
                  fontSize: 10,
                  fontWeight: FontWeight.w800,
                  letterSpacing: 0.8,
                  color: inkSecondary,
                ),
              ),
              const SizedBox(height: 4),
              Text(
                formatNairaAmount(chosenAmount),
                style: TextStyle(
                  fontSize: 22,
                  fontWeight: FontWeight.w900,
                  color: AppTheme.cobalt(context),
                ),
              ),
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 12),
                child: Divider(height: 1, color: border),
              ),
              _buildBankDetailRow(
                label: 'FINANCIAL INSTITUTION',
                value: _platformBankName,
                inkPrimary: inkPrimary,
                inkSecondary: inkSecondary,
              ),
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 12),
                child: Divider(height: 1, color: border),
              ),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'ACCOUNT NUMBER',
                        style: TextStyle(
                          fontSize: 10,
                          fontWeight: FontWeight.w800,
                          letterSpacing: 0.8,
                          color: inkSecondary,
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        _platformAccountNumber,
                        style: TextStyle(
                          fontSize: 18,
                          fontWeight: FontWeight.w900,
                          letterSpacing: 1.5,
                          color: AppTheme.cobalt(context),
                        ),
                      ),
                    ],
                  ),
                  IconButton(
                    tooltip: 'Copy account number',
                    onPressed: () {
                      Clipboard.setData(
                        const ClipboardData(text: _platformAccountNumber),
                      );
                      HapticFeedback.lightImpact();
                      ScaffoldMessenger.of(context).showSnackBar(
                        const SnackBar(
                          content: Text('Account number copied'),
                          behavior: SnackBarBehavior.floating,
                          duration: Duration(seconds: 2),
                        ),
                      );
                    },
                    icon: Icon(
                      Icons.copy_rounded,
                      size: 20,
                      color: AppTheme.cobalt(context),
                    ),
                  ),
                ],
              ),
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 12),
                child: Divider(height: 1, color: border),
              ),
              _buildBankDetailRow(
                label: 'BENEFICIARY NAME',
                value: _platformAccountName,
                inkPrimary: inkPrimary,
                inkSecondary: inkSecondary,
              ),
            ],
          ),
        ),
        const SizedBox(height: 22),

        // 2. Upload Receipt Card
        Text(
          '2. UPLOAD PAYMENT RECEIPT',
          style: TextStyle(
            fontSize: 11.5,
            fontWeight: FontWeight.w800,
            letterSpacing: 0.8,
            color: inkSecondary,
          ),
        ),
        const SizedBox(height: 8),
        Container(
          width: double.infinity,
          padding: const EdgeInsets.all(18),
          decoration: BoxDecoration(
            color: surface,
            borderRadius: BorderRadius.circular(20),
            border: Border.all(color: border),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              InkWell(
                onTap: _pickAndUploadProof,
                borderRadius: BorderRadius.circular(16),
                child: Container(
                  width: double.infinity,
                  padding: const EdgeInsets.symmetric(
                    horizontal: 16,
                    vertical: 22,
                  ),
                  decoration: BoxDecoration(
                    color: AppTheme.elevatedSurfaceColor(context),
                    borderRadius: BorderRadius.circular(16),
                    border: Border.all(
                      color: _proofUrl != null
                          ? const Color(0xFF10B981)
                          : border,
                    ),
                  ),
                  child: _isUploadingProof
                      ? Column(
                          children: [
                            const SizedBox(
                              width: 24,
                              height: 24,
                              child: CircularProgressIndicator(strokeWidth: 2.5),
                            ),
                            const SizedBox(height: 10),
                            Text(
                              'Uploading receipt...',
                              style: TextStyle(
                                fontSize: 13,
                                fontWeight: FontWeight.w600,
                                color: inkSecondary,
                              ),
                            ),
                          ],
                        )
                      : _proofUrl != null
                          ? Column(
                              children: [
                                const Icon(
                                  Icons.check_circle_rounded,
                                  color: Color(0xFF10B981),
                                  size: 30,
                                ),
                                const SizedBox(height: 8),
                                const Text(
                                  'Receipt Attached Successfully',
                                  style: TextStyle(
                                    fontSize: 13,
                                    fontWeight: FontWeight.w700,
                                    color: Color(0xFF10B981),
                                  ),
                                ),
                                if (_uploadedFileName != null) ...[
                                  const SizedBox(height: 4),
                                  Text(
                                    _uploadedFileName!,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: TextStyle(
                                      fontSize: 11,
                                      color: inkSecondary,
                                    ),
                                  ),
                                ],
                                const SizedBox(height: 6),
                                Text(
                                  'Tap to replace image',
                                  style: TextStyle(
                                    fontSize: 11,
                                    fontWeight: FontWeight.w600,
                                    color: AppTheme.cobalt(context),
                                  ),
                                ),
                              ],
                            )
                          : Column(
                              children: [
                                Icon(
                                  Icons.cloud_upload_outlined,
                                  size: 32,
                                  color: inkSecondary,
                                ),
                                const SizedBox(height: 8),
                                Text(
                                  'Tap to upload payment receipt',
                                  style: TextStyle(
                                    fontSize: 13,
                                    fontWeight: FontWeight.w700,
                                    color: inkPrimary,
                                  ),
                                ),
                                const SizedBox(height: 4),
                                Text(
                                  'JPEG or PNG screenshot of transfer',
                                  style: TextStyle(
                                    fontSize: 11,
                                    color: inkSecondary,
                                  ),
                                ),
                              ],
                            ),
                ),
              ),
              const SizedBox(height: 18),
              SizedBox(
                width: double.infinity,
                height: 50,
                child: ElevatedButton(
                  onPressed: (_proofUrl == null ||
                          _isUploadingProof ||
                          _isSubmittingUpgrade)
                      ? null
                      : _submitUpgradeRequest,
                  style: ElevatedButton.styleFrom(
                    backgroundColor: AppTheme.brandCobalt,
                    foregroundColor: Colors.white,
                    disabledBackgroundColor: border,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(14),
                    ),
                  ),
                  child: _isSubmittingUpgrade
                      ? const SizedBox(
                          width: 20,
                          height: 20,
                          child: CircularProgressIndicator(
                            color: Colors.white,
                            strokeWidth: 2,
                          ),
                        )
                      : Text(
                          'Submit ${chosenPlan.title} (${isYearly ? 'Yearly' : 'Monthly'}) Request',
                          style: const TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _buildBankDetailRow({
    required String label,
    required String value,
    required Color inkPrimary,
    required Color inkSecondary,
  }) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          label,
          style: TextStyle(
            fontSize: 10,
            fontWeight: FontWeight.w800,
            letterSpacing: 0.8,
            color: inkSecondary,
          ),
        ),
        const SizedBox(height: 4),
        Text(
          value,
          style: TextStyle(
            fontSize: 14,
            fontWeight: FontWeight.w700,
            color: inkPrimary,
          ),
        ),
      ],
    );
  }

  Widget _buildPendingBanner(Map<String, dynamic> pending, bool isDark) {
    final plan = (pending['requestedPlan']?.toString() ?? 'PRO').toUpperCase();
    final cycle = pending['billingCycle']?.toString() == 'MONTHLY'
        ? 'Monthly Billing'
        : 'Yearly Billing';
    final rawAmount = pending['amount'];
    final amountLabel = rawAmount is int
        ? ' · ${formatNairaAmount(rawAmount)}'
        : (rawAmount is num ? ' · ${formatNairaAmount(rawAmount.toInt())}' : '');
    final submitted = _formatDate(pending['createdAt']?.toString());

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: isDark ? const Color(0xFF2B1F0A) : const Color(0xFFFFFBEB),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(
          color: isDark ? const Color(0xFF78350F) : const Color(0xFFFDE68A),
        ),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Icon(
            Icons.schedule_rounded,
            color: Color(0xFFD97706),
            size: 22,
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Upgrade Verification Pending',
                  style: TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w800,
                    color: isDark
                        ? const Color(0xFFFBBF24)
                        : const Color(0xFF92400E),
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  'Your request to upgrade to $plan ($cycle$amountLabel) is under review. Our team will verify your payment receipt shortly.',
                  style: TextStyle(
                    fontSize: 12.5,
                    height: 1.35,
                    color: isDark
                        ? const Color(0xFFFDE68A)
                        : const Color(0xFFB45309),
                  ),
                ),
                if (submitted.isNotEmpty) ...[
                  const SizedBox(height: 6),
                  Text(
                    'Submitted: $submitted',
                    style: const TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w700,
                      color: Color(0xFFD97706),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildRejectedBanner(Map<String, dynamic> rejected, bool isDark) {
    final plan = (rejected['requestedPlan']?.toString() ?? 'PRO').toUpperCase();
    final reason = rejected['rejectionReason']?.toString().trim();

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: isDark ? const Color(0xFF2D1215) : const Color(0xFFFFF1F2),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(
          color: isDark ? const Color(0xFF7F1D1D) : const Color(0xFFFECDD3),
        ),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Icon(
            Icons.error_outline_rounded,
            color: Color(0xFFE11D48),
            size: 22,
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      child: Text(
                        'Upgrade Request Declined',
                        style: TextStyle(
                          fontSize: 14,
                          fontWeight: FontWeight.w800,
                          color: isDark
                              ? const Color(0xFFFB7185)
                              : const Color(0xFF9F1239),
                        ),
                      ),
                    ),
                    InkWell(
                      onTap: () => _dismissRejectedRequest(rejected),
                      borderRadius: BorderRadius.circular(8),
                      child: Padding(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 6,
                          vertical: 2,
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(
                              Icons.close_rounded,
                              size: 14,
                              color: isDark
                                  ? const Color(0xFFFDA4AF)
                                  : const Color(0xFF9F1239),
                            ),
                            const SizedBox(width: 3),
                            Text(
                              'Dismiss',
                              style: TextStyle(
                                fontSize: 11.5,
                                fontWeight: FontWeight.w800,
                                color: isDark
                                    ? const Color(0xFFFDA4AF)
                                    : const Color(0xFF9F1239),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 4),
                Text(
                  'Your request to upgrade to $plan was declined.',
                  style: TextStyle(
                    fontSize: 12.5,
                    color: isDark
                        ? const Color(0xFFFECDD3)
                        : const Color(0xFFBE123C),
                  ),
                ),
                const SizedBox(height: 8),
                Text(
                  'Reason: ${reason != null && reason.isNotEmpty ? reason : 'No explanation provided'}',
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w700,
                    color: isDark
                        ? const Color(0xFFFDA4AF)
                        : const Color(0xFF9F1239),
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
