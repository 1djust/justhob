import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';
import '../../../core/services/biometric_service.dart';
import '../../../core/services/quick_unlock_service.dart';
import '../../../core/utils/legal_url_launcher.dart';
import '../../auth/presentation/auth_notifier.dart';
import '../../auth/presentation/widgets/pin_setup_sheet.dart';
import '../../auth/presentation/widgets/verify_password_sheet.dart';

class PrivacySecurityScreen extends ConsumerStatefulWidget {
  const PrivacySecurityScreen({super.key});

  @override
  ConsumerState<PrivacySecurityScreen> createState() => _PrivacySecurityScreenState();
}

class _PrivacySecurityScreenState extends ConsumerState<PrivacySecurityScreen> {
  bool _isLoadingBiometric = true;
  bool _biometricAvailable = false;
  bool _biometricEnabled = false;

  @override
  void initState() {
    super.initState();
    _loadBiometricState();
  }

  Future<void> _loadBiometricState() async {
    final bio = BiometricService();
    final readiness = await bio.checkBiometricReadiness();
    final supported = readiness.hasEnrolledBiometrics;
    final enabled = supported && await bio.isBiometricEnabled();

    if (mounted) {
      setState(() {
        _biometricAvailable = supported;
        _biometricEnabled = enabled;
        _isLoadingBiometric = false;
      });
    }
  }

  Future<void> _toggleBiometric(bool enable) async {
    final bio = BiometricService();

    if (enable) {
      _showEnableBiometricSheet();
    } else {
      // Disable biometric authentication cleanly
      await bio.disableBiometric();
      if (!mounted) return;
      setState(() {
        _biometricEnabled = false;
      });
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Biometric authentication turned off. You can now use your login credentials.'),
          backgroundColor: AppTheme.brandNavy,
          behavior: SnackBarBehavior.floating,
        ),
      );
    }
  }

  Future<void> _showEnableBiometricSheet() async {
    final user = ref.read(authStateProvider).value;
    if (user == null) return;

    final verified = await showVerifyPasswordSheet(
      context,
      email: user.email,
      title: 'Enable Biometrics',
      description:
          'Enter your account password to securely link fingerprint or Face ID on this device.',
      onVerify: (password) =>
          ref.read(authRepositoryProvider).login(user.email, password),
    );
    if (verified == null || !mounted) return;

    final bio = BiometricService();
    final didAuth = await bio.authenticate(
      allowWhenAlreadyAuthenticated: true,
    );
    if (!mounted) return;

    if (didAuth) {
      await bio.enableBiometric(user.email, verified.password);
      await QuickUnlockService().syncUpdatedPassword(
        email: user.email,
        newPassword: verified.password,
      );
      if (!mounted) return;
      setState(() => _biometricEnabled = true);
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Biometric authentication enabled successfully!'),
          backgroundColor: Color(0xFF16A34A),
          behavior: SnackBarBehavior.floating,
        ),
      );
    } else {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Biometric scan was cancelled.'),
          backgroundColor: AppTheme.brandNavy,
          behavior: SnackBarBehavior.floating,
        ),
      );
    }
  }

  Future<void> _changeAppPin() async {
    final user = ref.read(authStateProvider).value;
    if (user == null) return;

    final verified = await showVerifyPasswordSheet(
      context,
      email: user.email,
      title: 'Change app PIN',
      description: 'Confirm your account password, then choose a new 4-digit PIN.',
      onVerify: (password) =>
          ref.read(authRepositoryProvider).login(user.email, password),
    );
    if (verified == null || !mounted) return;

    final pin = await showPinSetupSheet(
      context,
      firstName: ReturningUserProfile.deriveFirstName(
        fullName: user.name,
        email: user.email,
      ),
      title: 'Set a new 4-digit PIN',
      isDismissible: true,
    );
    if (pin == null || !mounted) return;

    await QuickUnlockService().savePinAndUser(
      email: user.email,
      password: verified.password,
      pin: pin,
      fullName: user.name,
    );
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(
        content: Text('Your app PIN has been updated.'),
        backgroundColor: Color(0xFF16A34A),
        behavior: SnackBarBehavior.floating,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);
    final border = AppTheme.hairlineBorder(context);

    return Scaffold(
      backgroundColor: AppTheme.scaffoldColor(context),
      appBar: AppBar(
        title: const Text('Privacy & Security'),
        backgroundColor: AppTheme.surfaceColor(context),
        elevation: 0,
        scrolledUnderElevation: 0,
        iconTheme: IconThemeData(color: inkPrimary),
        titleTextStyle: theme.textTheme.titleLarge?.copyWith(
          color: inkPrimary,
          fontWeight: FontWeight.bold,
        ),
      ),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            _buildSectionHeader(context, 'Device Security'),
            ListTile(
              onTap: _changeAppPin,
              contentPadding: EdgeInsets.zero,
              leading: Icon(Icons.pin_outlined, color: inkPrimary),
              title: Text(
                'App PIN',
                style: TextStyle(
                  fontWeight: FontWeight.w600,
                  fontSize: 16,
                  color: inkPrimary,
                ),
              ),
              subtitle: Text(
                'Change the 4-digit PIN used to unlock PropertyStack.',
                style: TextStyle(color: inkSecondary),
              ),
              trailing: Icon(Icons.chevron_right_rounded, color: inkSecondary),
            ),
            Divider(height: 32, color: border),
            if (_isLoadingBiometric)
              const Center(
                child: Padding(
                  padding: EdgeInsets.all(12),
                  child: CircularProgressIndicator(),
                ),
              )
            else if (_biometricAvailable)
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(
                  'Biometric Authentication',
                  style: TextStyle(
                    fontWeight: FontWeight.w600,
                    fontSize: 16,
                    color: inkPrimary,
                  ),
                ),
                subtitle: Text(
                  'Use fingerprint or FaceID for fast & secure sign in.',
                  style: TextStyle(color: inkSecondary, fontSize: 13),
                ),
                value: _biometricEnabled,
                onChanged: _toggleBiometric,
                activeTrackColor: AppTheme.brandCobalt,
                secondary: Icon(Icons.fingerprint_rounded, color: inkPrimary),
              )
            else
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: Icon(Icons.fingerprint_rounded, color: inkSecondary),
                title: Text(
                  'Biometric Authentication',
                  style: TextStyle(
                    fontWeight: FontWeight.w600,
                    fontSize: 16,
                    color: inkPrimary,
                  ),
                ),
                subtitle: Text(
                  'Biometric authentication is not supported or not configured on this device.',
                  style: TextStyle(color: inkSecondary, fontSize: 13),
                ),
                trailing: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                  decoration: BoxDecoration(
                    color: AppTheme.elevatedSurfaceColor(context),
                    borderRadius: BorderRadius.circular(6),
                  ),
                  child: Text(
                    'Not Available',
                    style: TextStyle(
                      color: inkSecondary,
                      fontSize: 11,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
              ),
            const SizedBox(height: 32),
            _buildSectionHeader(context, 'Privacy'),
            ListTile(
              onTap: () => openLegalWebPage(context, LegalUrls.privacy),
              contentPadding: EdgeInsets.zero,
              leading: Icon(Icons.policy_outlined, color: inkPrimary),
              title: Text(
                'Privacy Policy',
                style: TextStyle(
                  fontWeight: FontWeight.w600,
                  fontSize: 16,
                  color: inkPrimary,
                ),
              ),
              subtitle: Text(
                'Review how we handle your data.',
                style: TextStyle(color: inkSecondary),
              ),
              trailing: Icon(
                Icons.open_in_new_rounded,
                color: inkSecondary,
                size: 20,
              ),
            ),
            Divider(height: 32, color: border),
            ListTile(
              onTap: () => openLegalWebPage(context, LegalUrls.terms),
              contentPadding: EdgeInsets.zero,
              leading: Icon(Icons.description_outlined, color: inkPrimary),
              title: Text(
                'Terms & Conditions',
                style: TextStyle(
                  fontWeight: FontWeight.w600,
                  fontSize: 16,
                  color: inkPrimary,
                ),
              ),
              subtitle: Text(
                'Read PropertyStack terms of service.',
                style: TextStyle(color: inkSecondary),
              ),
              trailing: Icon(
                Icons.open_in_new_rounded,
                color: inkSecondary,
                size: 20,
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildSectionHeader(BuildContext context, String title) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: Text(
        title.toUpperCase(),
        style: TextStyle(
          fontSize: 13,
          fontWeight: FontWeight.bold,
          color: AppTheme.inkSecondary(context),
          letterSpacing: 1.2,
        ),
      ),
    );
  }
}
