import 'package:flutter/material.dart';
import '../../../../core/theme/app_theme.dart';
import '../../domain/user.dart';

typedef VerifiedPassword = ({User user, String password});

/// Asks the saved user to re-enter their password. Returns the verified user and password.
Future<VerifiedPassword?> showVerifyPasswordSheet(
  BuildContext context, {
  required String email,
  required Future<User?> Function(String password) onVerify,
  String title = 'Verify your password',
  String description =
      'Enter your account password to continue. You can then set a new 4-digit PIN.',
  VoidCallback? onForgotPassword,
}) {
  return showModalBottomSheet<VerifiedPassword>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    backgroundColor: AppTheme.surfaceColor(context),
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
    ),
    builder: (_) => _VerifyPasswordSheet(
      email: email,
      onVerify: onVerify,
      title: title,
      description: description,
      onForgotPassword: onForgotPassword,
    ),
  );
}

class _VerifyPasswordSheet extends StatefulWidget {
  final String email;
  final Future<User?> Function(String password) onVerify;
  final String title;
  final String description;
  final VoidCallback? onForgotPassword;

  const _VerifyPasswordSheet({
    required this.email,
    required this.onVerify,
    required this.title,
    required this.description,
    this.onForgotPassword,
  });

  @override
  State<_VerifyPasswordSheet> createState() => _VerifyPasswordSheetState();
}

class _VerifyPasswordSheetState extends State<_VerifyPasswordSheet> {
  final _passwordController = TextEditingController();
  bool _isObscured = true;
  bool _isVerifying = false;
  String? _error;

  @override
  void dispose() {
    _passwordController.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final password = _passwordController.text;
    if (password.isEmpty) {
      setState(() => _error = 'Password is required');
      return;
    }

    setState(() {
      _isVerifying = true;
      _error = null;
    });

    try {
      final user = await widget.onVerify(password);
      if (!mounted) return;
      if (user == null) {
        setState(() {
          _isVerifying = false;
          _error = 'We could not verify your password. Please try again.';
        });
        return;
      }
      Navigator.of(context).pop((user: user, password: password));
    } catch (e) {
      debugPrint('[VerifyPasswordSheet] verification failed: $e');
      if (!mounted) return;
      setState(() {
        _isVerifying = false;
        _error = e.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.only(
        left: 24,
        right: 24,
        top: 24,
        bottom: MediaQuery.of(context).viewInsets.bottom + 24,
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            widget.title,
            style: TextStyle(
              fontSize: 20,
              fontWeight: FontWeight.w800,
              color: AppTheme.inkPrimary(context),
            ),
          ),
          const SizedBox(height: 6),
          Text(
            widget.description,
            style: TextStyle(
              fontSize: 13,
              height: 1.4,
              color: AppTheme.inkSecondary(context),
            ),
          ),
          const SizedBox(height: 18),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
            decoration: BoxDecoration(
              color: AppTheme.elevatedSurfaceColor(context),
              borderRadius: BorderRadius.circular(12),
            ),
            child: Row(
              children: [
                Icon(
                  Icons.mail_outline_rounded,
                  size: 20,
                  color: AppTheme.inkSecondary(context),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    widget.email,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontWeight: FontWeight.w600,
                      color: AppTheme.inkPrimary(context),
                    ),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),
          TextField(
            controller: _passwordController,
            obscureText: _isObscured,
            autofocus: true,
            enabled: !_isVerifying,
            onSubmitted: (_) => _submit(),
            decoration: InputDecoration(
              labelText: 'Password',
              errorText: _error,
              prefixIcon: const Icon(Icons.lock_outline_rounded),
              suffixIcon: IconButton(
                tooltip: _isObscured ? 'Show password' : 'Hide password',
                icon: Icon(
                  _isObscured
                      ? Icons.visibility_off_outlined
                      : Icons.visibility_outlined,
                ),
                onPressed: () => setState(() => _isObscured = !_isObscured),
              ),
            ),
          ),
          if (widget.onForgotPassword != null) ...[
            Align(
              alignment: Alignment.centerRight,
              child: TextButton(
                onPressed: _isVerifying
                    ? null
                    : () {
                        final callback = widget.onForgotPassword;
                        Navigator.of(context).pop();
                        callback?.call();
                      },
                style: TextButton.styleFrom(
                  foregroundColor: AppTheme.cobalt(context),
                  minimumSize: const Size(48, 48),
                  padding: const EdgeInsets.symmetric(horizontal: 4),
                  textStyle: const TextStyle(
                    fontSize: 13.5,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                child: const Text('Forgot password?'),
              ),
            ),
            const SizedBox(height: 8),
          ] else
            const SizedBox(height: 20),
          ElevatedButton(
            onPressed: _isVerifying ? null : _submit,
            child: _isVerifying
                ? const SizedBox(
                    width: 20,
                    height: 20,
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      color: Colors.white,
                    ),
                  )
                : const Text('Continue'),
          ),
        ],
      ),
    );
  }
}
