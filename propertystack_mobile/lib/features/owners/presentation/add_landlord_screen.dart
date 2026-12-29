import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../domain/owner_model.dart';
import 'owners_notifier.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';

class AddLandlordScreen extends ConsumerStatefulWidget {
  const AddLandlordScreen({super.key});

  @override
  ConsumerState<AddLandlordScreen> createState() => _AddLandlordScreenState();
}

class _AddLandlordScreenState extends ConsumerState<AddLandlordScreen> {
  final _formKey = GlobalKey<FormState>();
  final _nameController = TextEditingController();
  final _emailController = TextEditingController();
  final _addressController = TextEditingController();
  final _occupationController = TextEditingController();
  final _passwordController = TextEditingController();
  final _accountNumberController = TextEditingController();
  final _accountNameController = TextEditingController();

  bool _obscurePassword = true;
  String? _selectedBankCode;
  bool _isSubmitting = false;

  @override
  void dispose() {
    _nameController.dispose();
    _emailController.dispose();
    _addressController.dispose();
    _occupationController.dispose();
    _passwordController.dispose();
    _accountNumberController.dispose();
    _accountNameController.dispose();
    super.dispose();
  }

  Future<void> _submitForm() async {
    final name = _nameController.text.trim();
    final email = _emailController.text.trim();
    final accountNumber = _accountNumberController.text.trim();

    if (name.isEmpty || email.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Please fill in required fields (Name and Email).')),
      );
      return;
    }

    final emailRegex = RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$');
    if (!emailRegex.hasMatch(email)) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Please enter a valid email address.')),
      );
      return;
    }

    if (accountNumber.isNotEmpty && !RegExp(r'^\d{10}$').hasMatch(accountNumber)) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('NUBAN account number must be exactly 10 digits.')),
      );
      return;
    }

    setState(() => _isSubmitting = true);

    try {
      await ref.read(ownersProvider.notifier).addOwner(
            name: name,
            email: email,
            address: _addressController.text.trim(),
            occupation: _occupationController.text.trim(),
            password: _passwordController.text.trim().isEmpty
                ? null
                : _passwordController.text.trim(),
            payoutStrategy: 'MANAGER_COLLECTS',
            bankCode: _selectedBankCode,
            accountNumber: _accountNumberController.text.trim().isEmpty
                ? null
                : _accountNumberController.text.trim(),
            accountName: _accountNameController.text.trim().isEmpty
                ? null
                : _accountNameController.text.trim(),
          );

      if (!mounted) return;
      setState(() => _isSubmitting = false);
      _showSuccessDialog(email);
    } catch (e) {
      if (!mounted) return;
      setState(() => _isSubmitting = false);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(e.toString().replaceFirst('Exception: ', '')),
          backgroundColor: const Color(0xFFEF4444),
        ),
      );
    }
  }

  void _showSuccessDialog(String recipientEmail) {
    showDialog(
      context: context,
      barrierDismissible: false,
      builder: (dialogCtx) => AlertDialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
        title: Row(
          children: [
            Icon(Icons.mark_email_read_rounded, color: AppTheme.successInk(dialogCtx), size: 28),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                'Landlord Added!',
                style: TextStyle(
                  fontSize: 18,
                  fontWeight: FontWeight.w800,
                  color: AppTheme.inkPrimary(dialogCtx),
                ),
              ),
            ),
          ],
        ),
        content: Text(
          'Onboarding and sign-in instructions have been sent securely to $recipientEmail.',
          style: TextStyle(fontSize: 13, color: AppTheme.inkSecondary(dialogCtx), height: 1.5),
        ),
        actions: [
          ElevatedButton(
            onPressed: () {
              Navigator.pop(dialogCtx);
              if (mounted) context.pop();
            },
            style: ElevatedButton.styleFrom(backgroundColor: AppTheme.brandCobalt),
            child: const Text('Done', style: TextStyle(color: Colors.white, fontWeight: FontWeight.w700)),
          ),
        ],
      ),
    );
  }

  InputDecoration _fieldDecoration(
    BuildContext context, {
    required String hintText,
    String? counterText,
    Widget? suffixIcon,
  }) {
    final hairline = AppTheme.hairlineBorder(context);
    return InputDecoration(
      hintText: hintText,
      hintStyle: TextStyle(color: AppTheme.inkSecondary(context).withValues(alpha: 0.7), fontSize: 14),
      fillColor: AppTheme.surfaceColor(context),
      filled: true,
      counterText: counterText,
      suffixIcon: suffixIcon,
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(12),
        borderSide: BorderSide(color: hairline),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(12),
        borderSide: BorderSide(color: hairline),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(12),
        borderSide: BorderSide(color: AppTheme.cobalt(context), width: 1.5),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    const infoText =
        'Tenants assigned to this landlord\'s properties will transfer rent to the bank account provided here (or your workspace default account). You confirm receipt and approve payments.';
    final scaffold = AppTheme.scaffoldColor(context);
    final surface = AppTheme.surfaceColor(context);
    final hairline = AppTheme.hairlineBorder(context);
    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);
    final cobalt = AppTheme.cobalt(context);

    final labelStyle = TextStyle(
      fontSize: 13,
      fontWeight: FontWeight.w700,
      color: inkPrimary,
    );
    final smallLabelStyle = TextStyle(
      fontSize: 12,
      fontWeight: FontWeight.w700,
      color: inkPrimary,
    );
    final sectionStyle = TextStyle(
      fontSize: 11,
      fontWeight: FontWeight.w900,
      color: inkSecondary,
      letterSpacing: 1.1,
    );

    return Scaffold(
      backgroundColor: scaffold,
      appBar: AppBar(
        backgroundColor: scaffold,
        elevation: 0,
        leading: IconButton(
          icon: Icon(Icons.arrow_back_rounded, color: inkPrimary),
          onPressed: () => context.pop(),
        ),
        title: Column(
          children: [
            Text(
              'New Landlord',
              style: TextStyle(
                fontSize: 18,
                fontWeight: FontWeight.w800,
                color: inkPrimary,
              ),
            ),
            const SizedBox(height: 2),
            Text(
              'Configure owner details and payment agreements',
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w500,
                color: inkSecondary,
              ),
            ),
          ],
        ),
        centerTitle: true,
      ),
      body: SafeArea(
        child: SingleChildScrollView(
          physics: const BouncingScrollPhysics(),
          padding: const EdgeInsets.all(20.0),
          child: Form(
            key: _formKey,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                // Section 1: OWNER IDENTITY
                Text('OWNER IDENTITY', style: sectionStyle),
                const SizedBox(height: 12),

                // Full Name
                Text('Full Name', style: labelStyle),
                const SizedBox(height: 6),
                TextFormField(
                  controller: _nameController,
                  decoration: _fieldDecoration(context, hintText: 'e.g. Johnathan Doe'),
                ),
                const SizedBox(height: 16),

                // Communication Email
                Text('Communication Email', style: labelStyle),
                const SizedBox(height: 6),
                TextFormField(
                  controller: _emailController,
                  keyboardType: TextInputType.emailAddress,
                  decoration: _fieldDecoration(context, hintText: 'landlord@example.com'),
                ),
                const SizedBox(height: 16),

                Text(
                  'Residential / House Address (Optional — landlord completes on 1st login if blank)',
                  style: smallLabelStyle,
                ),
                const SizedBox(height: 6),
                TextFormField(
                  controller: _addressController,
                  textCapitalization: TextCapitalization.sentences,
                  decoration: _fieldDecoration(context, hintText: 'e.g. 12 Marina Boulevard, Lagos'),
                ),
                const SizedBox(height: 16),

                Text(
                  'Occupation (Optional — landlord completes on 1st login if blank)',
                  style: smallLabelStyle,
                ),
                const SizedBox(height: 6),
                TextFormField(
                  controller: _occupationController,
                  textCapitalization: TextCapitalization.words,
                  decoration: _fieldDecoration(context, hintText: 'e.g. Business Owner, Civil Engineer'),
                ),
                const SizedBox(height: 16),

                // Temporary Password
                Text('Temporary Password', style: labelStyle),
                const SizedBox(height: 6),
                TextFormField(
                  controller: _passwordController,
                  obscureText: _obscurePassword,
                  decoration: _fieldDecoration(
                    context,
                    hintText: '••••••••',
                    suffixIcon: IconButton(
                      icon: Icon(
                        _obscurePassword ? Icons.visibility_outlined : Icons.visibility_off_outlined,
                        color: inkSecondary,
                        size: 20,
                      ),
                      onPressed: () {
                        setState(() => _obscurePassword = !_obscurePassword);
                      },
                    ),
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  'Leave blank to auto-generate a secure password and email it to the landlord.',
                  style: TextStyle(fontSize: 11, color: inkSecondary),
                ),
                const SizedBox(height: 28),

                // Section 2: RENT PAYMENT BANK ACCOUNT
                Text('RENT PAYMENT BANK ACCOUNT', style: sectionStyle),
                const SizedBox(height: 12),

                // Receiving Bank
                Text('Receiving Bank', style: labelStyle),
                const SizedBox(height: 6),
                DropdownButtonFormField<String>(
                  value: _selectedBankCode,
                  isExpanded: true,
                  dropdownColor: AppTheme.isDark(context) ? AppTheme.darkSurfaceElevated : Colors.white,
                  hint: Text('Select bank...', style: TextStyle(color: inkSecondary, fontSize: 14)),
                  decoration: _fieldDecoration(context, hintText: 'Select bank...'),
                  items: nigerianBankMap.entries
                      .map(
                        (e) => DropdownMenuItem(
                          value: e.key,
                          child: Text(e.value, overflow: TextOverflow.ellipsis),
                        ),
                      )
                      .toList(),
                  onChanged: (val) {
                    setState(() => _selectedBankCode = val);
                  },
                ),
                const SizedBox(height: 16),

                // NUBAN Account Number
                Text('NUBAN Account Number', style: labelStyle),
                const SizedBox(height: 6),
                TextFormField(
                  controller: _accountNumberController,
                  keyboardType: TextInputType.number,
                  maxLength: 10,
                  decoration: _fieldDecoration(
                    context,
                    hintText: '0000000000',
                    counterText: '',
                  ),
                ),
                const SizedBox(height: 16),

                // Account Holder Name
                Text('Account Holder Name', style: labelStyle),
                const SizedBox(height: 6),
                TextFormField(
                  controller: _accountNameController,
                  decoration: _fieldDecoration(context, hintText: 'As seen on bank records'),
                ),
                const SizedBox(height: 24),

                // Info Box Card
                Container(
                  padding: const EdgeInsets.all(16),
                  decoration: BoxDecoration(
                    color: AppTheme.statusBg(context, AppTheme.brandCobalt),
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(color: AppTheme.statusBorder(context, AppTheme.brandCobalt)),
                  ),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Icon(Icons.info_outline_rounded, color: cobalt, size: 20),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Text(
                          infoText,
                          style: TextStyle(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w500,
                            color: AppTheme.infoInk(context),
                            height: 1.4,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 32),
              ],
            ),
          ),
        ),
      ),

      // Bottom Bar Action Buttons
      bottomNavigationBar: Container(
        padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 16),
        decoration: BoxDecoration(
          color: surface,
          border: Border(top: BorderSide(color: hairline, width: 1)),
        ),
        child: Row(
          children: [
            Expanded(
              child: TextButton(
                onPressed: _isSubmitting ? null : () => context.pop(),
                child: Text(
                  'Cancel',
                  style: TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w700,
                    color: inkSecondary,
                  ),
                ),
              ),
            ),
            const SizedBox(width: 16),
            Expanded(
              flex: 2,
              child: SizedBox(
                height: 48,
                child: ElevatedButton(
                  onPressed: _isSubmitting ? null : _submitForm,
                  style: ElevatedButton.styleFrom(
                    backgroundColor: AppTheme.brandCobalt,
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                  ),
                  child: _isSubmitting
                      ? const SizedBox(
                          width: 22,
                          height: 22,
                          child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2.5),
                        )
                      : const Text(
                          'Authorize Add',
                          style: TextStyle(
                            fontSize: 16,
                            fontWeight: FontWeight.w700,
                            color: Colors.white,
                          ),
                        ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
