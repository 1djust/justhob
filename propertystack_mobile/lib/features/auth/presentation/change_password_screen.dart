import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/services/quick_unlock_service.dart';
import '../../../core/theme/app_theme.dart';
import '../domain/user.dart';
import 'auth_notifier.dart';
import 'widgets/pin_setup_sheet.dart';

class ChangePasswordScreen extends ConsumerStatefulWidget {
  const ChangePasswordScreen({super.key});

  @override
  ConsumerState<ChangePasswordScreen> createState() => _ChangePasswordScreenState();
}

class _ChangePasswordScreenState extends ConsumerState<ChangePasswordScreen> {
  final _currentPasswordController = TextEditingController();
  final _passwordController = TextEditingController();
  final _confirmPasswordController = TextEditingController();
  bool _isLoading = false;
  String? _error;

  @override
  void dispose() {
    _currentPasswordController.dispose();
    _passwordController.dispose();
    _confirmPasswordController.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final user = ref.read(authStateProvider).valueOrNull;
    final isForcedChange = user?.mustChangePassword == true;
    final requiresCurrentPassword = !isForcedChange;

    if (requiresCurrentPassword && _currentPasswordController.text.isEmpty) {
      setState(() => _error = 'Please enter your current password');
      return;
    }
    if (_passwordController.text.length < 8) {
      setState(() => _error = 'Password must be at least 8 characters');
      return;
    }
    if (_passwordController.text != _confirmPasswordController.text) {
      setState(() => _error = 'Passwords do not match');
      return;
    }

    setState(() {
      _isLoading = true;
      _error = null;
    });

    try {
      User? updatedUser;
      final newPassword = _passwordController.text;

      if (isForcedChange) {
        // Call the repository directly so authStateProvider does NOT change yet
        // (changing authStateProvider would make GoRouter unmount this screen
        // before the user completes their 4-digit PIN setup).
        updatedUser = await ref
            .read(authRepositoryProvider)
            .changePassword(newPassword);
        if (user != null) {
          await QuickUnlockService().syncUpdatedPassword(
            email: user.email,
            newPassword: newPassword,
          );
        }
      } else {
        final success = await ref.read(authStateProvider.notifier).changePassword(
          newPassword,
          currentPassword: _currentPasswordController.text,
        );
        if (!mounted) return;
        if (!success) {
          final notifier = ref.read(authStateProvider.notifier);
          setState(() {
            _error = notifier.lastError ?? 'Failed to update password. Please try again.';
          });
          return;
        }
        updatedUser = ref.read(authStateProvider).valueOrNull;
      }

      if (!mounted) return;

      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Password updated successfully!'),
        ),
      );

      final targetUser = updatedUser ?? user;
      final quickUnlock = QuickUnlockService();
      if (targetUser != null &&
          !(await quickUnlock.hasPinForEmail(targetUser.email)) &&
          mounted) {
        setState(() => _isLoading = false);
        final pin = await showPinSetupSheet(
          context,
          firstName: ReturningUserProfile.deriveFirstName(
            fullName: targetUser.name,
            email: targetUser.email,
          ),
          isDismissible: !isForcedChange,
        );
        if (pin != null) {
          await quickUnlock.savePinAndUser(
            email: targetUser.email,
            password: newPassword,
            pin: pin,
            fullName: targetUser.name,
          );
        }
      }

      if (!mounted) return;
      if (isForcedChange) {
        if (updatedUser != null) {
          ref.read(authStateProvider.notifier).setUser(updatedUser);
        } else {
          await ref.read(authStateProvider.notifier).checkAuth();
        }
        if (!mounted) return;
      }

      if (context.canPop()) {
        context.pop();
      } else {
        final activeUser = ref.read(authStateProvider).valueOrNull;
        final isLandlord = activeUser?.workspaces.any(
          (m) => m.role == 'LANDLORD' || m.role == 'PROPERTY_MANAGER',
        ) ?? (activeUser?.role == 'LANDLORD' || activeUser?.role == 'PROPERTY_MANAGER');
        context.go(isLandlord ? '/landlord' : '/');
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = e.toString().replaceFirst('Exception: ', '');
        });
      }
    } finally {
      if (mounted) {
        setState(() => _isLoading = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final user = ref.watch(authStateProvider).valueOrNull;
    final requiresCurrentPassword = !(user?.mustChangePassword ?? false);
    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);
    final fieldFill = AppTheme.elevatedSurfaceColor(context);
    final ctaColor = AppTheme.navyOrCobalt(context);

    return Scaffold(
      backgroundColor: AppTheme.scaffoldColor(context),
      appBar: AppBar(
        title: const Text('Security Setup', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 16)),
        centerTitle: true,
        actions: [
          TextButton(
            onPressed: () => ref.read(authStateProvider.notifier).logout(),
            child: Text('Logout', style: TextStyle(color: inkPrimary, fontWeight: FontWeight.bold)),
          ),
        ],
      ),
      body: SafeArea(
        child: CustomScrollView(
          slivers: [
            SliverFillRemaining(
              hasScrollBody: false,
              child: Padding(
                padding: const EdgeInsets.all(24.0),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Icon(Icons.lock_reset, size: 48, color: inkPrimary),
              const SizedBox(height: 24),
              Text(
                'Change Password',
                style: TextStyle(fontSize: 24, fontWeight: FontWeight.w900, letterSpacing: -0.5, color: inkPrimary),
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 8),
              Text(
                'For security, you must create a new password before accessing your dashboard.',
                style: TextStyle(color: inkSecondary),
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 32),
              
              if (_error != null)
                Container(
                  padding: const EdgeInsets.all(12),
                  margin: const EdgeInsets.only(bottom: 24),
                  decoration: BoxDecoration(
                    color: AppTheme.statusBg(context, AppTheme.dangerColor),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(
                      color: AppTheme.statusBorder(context, AppTheme.dangerColor),
                    ),
                  ),
                  child: Row(
                    children: [
                      Icon(Icons.error_outline, color: AppTheme.dangerInk(context), size: 20),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          _error!,
                          style: TextStyle(color: AppTheme.dangerInk(context), fontSize: 13, fontWeight: FontWeight.bold),
                        ),
                      ),
                    ],
                  ),
                ),

              if (requiresCurrentPassword) ...[
                TextField(
                  controller: _currentPasswordController,
                  obscureText: true,
                  decoration: InputDecoration(
                    labelText: 'Current Password',
                    prefixIcon: const Icon(Icons.lock_person_outlined),
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(16),
                      borderSide: BorderSide.none,
                    ),
                    filled: true,
                    fillColor: fieldFill,
                  ),
                ),
                const SizedBox(height: 16),
              ],
              TextField(
                controller: _passwordController,
                obscureText: true,
                decoration: InputDecoration(
                  labelText: 'New Password',
                  helperText: 'Min 8 chars with uppercase, lowercase, number & symbol',
                  prefixIcon: const Icon(Icons.lock_outline),
                  border: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(16),
                    borderSide: BorderSide.none,
                  ),
                  filled: true,
                  fillColor: fieldFill,
                ),
              ),
              const SizedBox(height: 16),
              TextField(
                controller: _confirmPasswordController,
                obscureText: true,
                decoration: InputDecoration(
                  labelText: 'Confirm Password',
                  prefixIcon: const Icon(Icons.lock_outline),
                  border: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(16),
                    borderSide: BorderSide.none,
                  ),
                  filled: true,
                  fillColor: fieldFill,
                ),
              ),
              const Spacer(),
              ElevatedButton(
                onPressed: _isLoading ? null : _submit,
                style: ElevatedButton.styleFrom(
                  backgroundColor: ctaColor,
                  foregroundColor: Colors.white,
                  padding: const EdgeInsets.symmetric(vertical: 16),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(100)),
                  elevation: 0,
                ),
                child: _isLoading
                    ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                    : const Text('Update & Continue', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 16)),
              ),
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
    );
  }
}
