import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:image_picker/image_picker.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';
import '../../../core/services/lifecycle_service.dart';
import '../../../core/theme/theme_mode_provider.dart';
import '../../../core/utils/nigerian_banks.dart';
import '../../../core/widgets/app_loading_indicator.dart';
import '../../auth/presentation/auth_notifier.dart';
import 'billing_subscription_screen.dart';
import 'notification_settings_screen.dart';
import 'privacy_security_screen.dart';

class ProfileScreen extends ConsumerStatefulWidget {
  const ProfileScreen({super.key});

  @override
  ConsumerState<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends ConsumerState<ProfileScreen> {
  static const String _operatingCurrency = 'NGN ₦';
  String _appVersion = '0.3.9';
  File? _profileImageFile;
  final ImagePicker _picker = ImagePicker();

  @override
  void initState() {
    super.initState();
    _loadAppVersion();
  }

  Future<void> _loadAppVersion() async {
    try {
      final info = await PackageInfo.fromPlatform();
      if (mounted && info.version.isNotEmpty) {
        setState(() => _appVersion = info.version);
      }
    } catch (_) {}
  }

  Future<void> _pickProfileImage(ImageSource source) async {
    try {
      final XFile? pickedFile = await LifecycleService.wrapSystemPicker(
        () => _picker.pickImage(
          source: source,
          maxWidth: 800,
          maxHeight: 800,
          imageQuality: 85,
        ),
      );
      if (pickedFile != null) {
        setState(() {
          _profileImageFile = File(pickedFile.path);
        });
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
              content: Text('Profile picture updated successfully!'),
              backgroundColor: Color(0xFF16A34A),
              behavior: SnackBarBehavior.floating,
            ),
          );
        }
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Failed to pick image: $e'),
            backgroundColor: const Color(0xFFEF4444),
          ),
        );
      }
    }
  }

  void _showProfileImagePickerModal() {
    showModalBottomSheet(
      context: context,
      backgroundColor: AppTheme.surfaceColor(context),
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (modalContext) {
        final inkPrimary = AppTheme.inkPrimary(modalContext);
        final isDark = AppTheme.isDark(modalContext);
        return Container(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Change Profile Picture',
                style: TextStyle(
                  fontSize: 20,
                  fontWeight: FontWeight.w800,
                  color: inkPrimary,
                ),
              ),
              const SizedBox(height: 16),
              ListTile(
                leading: Container(
                  padding: const EdgeInsets.all(8),
                  decoration: BoxDecoration(
                    color: isDark
                        ? AppTheme.brandCobalt.withValues(alpha: 0.16)
                        : const Color(0xFFEFF6FF),
                    shape: BoxShape.circle,
                  ),
                  child: const Icon(
                    Icons.photo_camera_rounded,
                    color: AppTheme.brandCobalt,
                  ),
                ),
                title: Text(
                  'Take Photo',
                  style: TextStyle(
                    fontWeight: FontWeight.w700,
                    color: inkPrimary,
                  ),
                ),
                onTap: () {
                  Navigator.pop(modalContext);
                  _pickProfileImage(ImageSource.camera);
                },
              ),
              ListTile(
                leading: Container(
                  padding: const EdgeInsets.all(8),
                  decoration: BoxDecoration(
                    color: isDark
                        ? AppTheme.brandCobalt.withValues(alpha: 0.16)
                        : const Color(0xFFEFF6FF),
                    shape: BoxShape.circle,
                  ),
                  child: const Icon(
                    Icons.photo_library_rounded,
                    color: AppTheme.brandCobalt,
                  ),
                ),
                title: Text(
                  'Choose from Gallery',
                  style: TextStyle(
                    fontWeight: FontWeight.w700,
                    color: inkPrimary,
                  ),
                ),
                onTap: () {
                  Navigator.pop(modalContext);
                  _pickProfileImage(ImageSource.gallery);
                },
              ),
              if (_profileImageFile != null)
                ListTile(
                  leading: Container(
                    padding: const EdgeInsets.all(8),
                    decoration: BoxDecoration(
                      color: const Color(0xFFEF4444).withValues(alpha: 0.14),
                      shape: BoxShape.circle,
                    ),
                    child: const Icon(
                      Icons.delete_outline_rounded,
                      color: Color(0xFFEF4444),
                    ),
                  ),
                  title: const Text(
                    'Remove Photo',
                    style: TextStyle(
                      fontWeight: FontWeight.w700,
                      color: Color(0xFFEF4444),
                    ),
                  ),
                  onTap: () {
                    Navigator.pop(modalContext);
                    setState(() {
                      _profileImageFile = null;
                    });
                    ScaffoldMessenger.of(context).showSnackBar(
                      const SnackBar(content: Text('Profile picture removed.')),
                    );
                  },
                ),
            ],
          ),
        );
      },
    );
  }

  void _showEditWorkspaceNameModal({
    required String workspaceId,
    required String currentWorkspaceName,
  }) {
    final nameController = TextEditingController(text: currentWorkspaceName);
    bool isSaving = false;
    String? errorText;

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: AppTheme.surfaceColor(context),
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (modalContext) => StatefulBuilder(
        builder: (modalContext, setModalState) {
          final inkPrimary = AppTheme.inkPrimary(modalContext);
          final inkSecondary = AppTheme.inkSecondary(modalContext);
          return SingleChildScrollView(
            padding: EdgeInsets.only(
              left: 24,
              right: 24,
              top: 24,
              bottom: MediaQuery.of(modalContext).viewInsets.bottom + 24,
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text(
                      'General Settings',
                      style: TextStyle(
                        fontSize: 20,
                        fontWeight: FontWeight.w800,
                        color: inkPrimary,
                      ),
                    ),
                    IconButton(
                      icon: Icon(Icons.close_rounded, color: inkSecondary),
                      onPressed: () => Navigator.pop(modalContext),
                    ),
                  ],
                ),
                const SizedBox(height: 4),
                Text(
                  'Update your management agency or workspace name across web and mobile.',
                  style: TextStyle(fontSize: 13, color: inkSecondary),
                ),
                const SizedBox(height: 18),
                TextField(
                  controller: nameController,
                  textCapitalization: TextCapitalization.words,
                  style: TextStyle(color: inkPrimary),
                  decoration: InputDecoration(
                    labelText: 'Workspace Name',
                    prefixIcon: const Icon(
                      Icons.apartment_rounded,
                      color: AppTheme.brandCobalt,
                    ),
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(12),
                    ),
                    contentPadding: const EdgeInsets.symmetric(
                      horizontal: 14,
                      vertical: 14,
                    ),
                  ),
                ),
                if (errorText != null) ...[
                  const SizedBox(height: 12),
                  Text(
                    errorText!,
                    style: const TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                      color: Color(0xFFEF4444),
                    ),
                  ),
                ],
                const SizedBox(height: 22),
                SizedBox(
                  width: double.infinity,
                  height: 48,
                  child: ElevatedButton(
                    onPressed: isSaving
                        ? null
                        : () async {
                            final trimmed = nameController.text.trim();
                            if (trimmed.length < 2) {
                              setModalState(() {
                                errorText =
                                    'Workspace name must be at least 2 characters.';
                              });
                              return;
                            }
                            final messenger = ScaffoldMessenger.of(context);
                            final navigator = Navigator.of(modalContext);
                            setModalState(() {
                              isSaving = true;
                              errorText = null;
                            });
                            try {
                              await ref
                                  .read(authRepositoryProvider)
                                  .renameWorkspace(
                                    workspaceId: workspaceId,
                                    name: trimmed,
                                  );
                              await ref
                                  .read(authStateProvider.notifier)
                                  .refreshUserSilently();
                              if (!mounted) return;
                              navigator.pop();
                              messenger.showSnackBar(
                                const SnackBar(
                                  content: Text(
                                    'Workspace name updated successfully!',
                                  ),
                                  backgroundColor: Color(0xFF16A34A),
                                  behavior: SnackBarBehavior.floating,
                                ),
                              );
                            } catch (e) {
                              setModalState(() {
                                isSaving = false;
                                errorText = e
                                    .toString()
                                    .replaceFirst('Exception: ', '');
                              });
                            }
                          },
                    style: ElevatedButton.styleFrom(
                      backgroundColor: AppTheme.brandCobalt,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(12),
                      ),
                    ),
                    child: isSaving
                        ? const SizedBox(
                            width: 20,
                            height: 20,
                            child: CircularProgressIndicator(
                              color: Colors.white,
                              strokeWidth: 2,
                            ),
                          )
                        : const Text(
                            'Save Workspace Name',
                            style: TextStyle(
                              fontSize: 16,
                              fontWeight: FontWeight.w700,
                              color: Colors.white,
                            ),
                          ),
                  ),
                ),
              ],
            ),
          );
        },
      ),
    );
  }

  void _showEditPersonalInfoModal(String currentName) {
    final user = ref.read(authStateProvider).valueOrNull;
    final role = user?.role ?? (user?.workspaces.firstOrNull?.role ?? 'TENANT');
    final isLandlord = role == 'LANDLORD';
    final nameController = TextEditingController(text: currentName);
    final addressController = TextEditingController(text: user?.address ?? '');
    final occupationController = TextEditingController(
      text: user?.occupation ?? '',
    );
    bool isSaving = false;
    String? errorText;

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: AppTheme.surfaceColor(context),
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (modalContext) => StatefulBuilder(
        builder: (modalContext, setModalState) {
          final inkPrimary = AppTheme.inkPrimary(modalContext);
          final inkSecondary = AppTheme.inkSecondary(modalContext);
          final elevatedBg = AppTheme.elevatedSurfaceColor(modalContext);
          final borderColor = AppTheme.hairlineBorder(modalContext);

          return SingleChildScrollView(
            padding: EdgeInsets.only(
              left: 24,
              right: 24,
              top: 24,
              bottom: MediaQuery.of(modalContext).viewInsets.bottom + 24,
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text(
                      isLandlord
                          ? 'Edit Landlord Profile'
                          : 'Edit Personal Details',
                      style: TextStyle(
                        fontSize: 20,
                        fontWeight: FontWeight.w800,
                        color: inkPrimary,
                      ),
                    ),
                    IconButton(
                      icon: Icon(Icons.close_rounded, color: inkSecondary),
                      onPressed: () => Navigator.pop(modalContext),
                    ),
                  ],
                ),
                const SizedBox(height: 4),
                Text(
                  isLandlord
                      ? 'Your legal details recognized on property records & disbursements.'
                      : 'Manage your verified personal account information across web and mobile.',
                  style: TextStyle(fontSize: 13, color: inkSecondary),
                ),
                const SizedBox(height: 18),
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 14,
                    vertical: 12,
                  ),
                  decoration: BoxDecoration(
                    color: elevatedBg,
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: borderColor),
                  ),
                  child: Row(
                    children: [
                      Icon(
                        Icons.email_outlined,
                        color: inkSecondary,
                        size: 20,
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'Email Address',
                              style: TextStyle(
                                fontSize: 11,
                                fontWeight: FontWeight.w600,
                                color: inkSecondary,
                              ),
                            ),
                            Text(
                              user?.email ?? '',
                              style: TextStyle(
                                fontSize: 14,
                                fontWeight: FontWeight.w600,
                                color: inkPrimary,
                              ),
                            ),
                          ],
                        ),
                      ),
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 8,
                          vertical: 2,
                        ),
                        decoration: BoxDecoration(
                          color: const Color(0xFF10B981).withValues(alpha: 0.14),
                          borderRadius: BorderRadius.circular(6),
                          border: Border.all(
                            color:
                                const Color(0xFF10B981).withValues(alpha: 0.35),
                          ),
                        ),
                        child: const Text(
                          'Verified',
                          style: TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w700,
                            color: Color(0xFF059669),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 14),
                TextField(
                  controller: nameController,
                  textCapitalization: TextCapitalization.words,
                  style: TextStyle(color: inkPrimary),
                  decoration: InputDecoration(
                    labelText: 'Full Name',
                    prefixIcon: const Icon(
                      Icons.person_outline_rounded,
                      color: AppTheme.brandCobalt,
                    ),
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(12),
                    ),
                    contentPadding: const EdgeInsets.symmetric(
                      horizontal: 14,
                      vertical: 14,
                    ),
                  ),
                ),
                const SizedBox(height: 14),
                TextField(
                  controller: addressController,
                  textCapitalization: TextCapitalization.sentences,
                  style: TextStyle(color: inkPrimary),
                  decoration: InputDecoration(
                    labelText: 'Current House Address',
                    prefixIcon: const Icon(
                      Icons.location_on_outlined,
                      color: AppTheme.brandCobalt,
                    ),
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(12),
                    ),
                    contentPadding: const EdgeInsets.symmetric(
                      horizontal: 14,
                      vertical: 14,
                    ),
                  ),
                ),
                const SizedBox(height: 14),
                TextField(
                  controller: occupationController,
                  textCapitalization: TextCapitalization.words,
                  style: TextStyle(color: inkPrimary),
                  decoration: InputDecoration(
                    labelText: 'Occupation',
                    prefixIcon: const Icon(
                      Icons.work_outline_rounded,
                      color: AppTheme.brandCobalt,
                    ),
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(12),
                    ),
                    contentPadding: const EdgeInsets.symmetric(
                      horizontal: 14,
                      vertical: 14,
                    ),
                  ),
                ),
                if (errorText != null) ...[
                  const SizedBox(height: 12),
                  Text(
                    errorText!,
                    style: const TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                      color: Color(0xFFEF4444),
                    ),
                  ),
                ],
                const SizedBox(height: 22),
                SizedBox(
                  width: double.infinity,
                  height: 48,
                  child: ElevatedButton(
                    onPressed: isSaving
                        ? null
                        : () async {
                            final newName = nameController.text.trim();
                            final newAddress = addressController.text.trim();
                            final newOccupation =
                                occupationController.text.trim();
                            if (newName.length < 2) {
                              setModalState(() {
                                errorText =
                                    'Full Name must be at least 2 characters.';
                              });
                              return;
                            }
                            if (newAddress.isNotEmpty &&
                                newAddress.length < 3) {
                              setModalState(() {
                                errorText =
                                    'Address must be at least 3 characters.';
                              });
                              return;
                            }
                            if (newOccupation.isNotEmpty &&
                                newOccupation.length < 2) {
                              setModalState(() {
                                errorText =
                                    'Occupation must be at least 2 characters.';
                              });
                              return;
                            }
                            final messenger = ScaffoldMessenger.of(context);
                            final navigator = Navigator.of(modalContext);
                            setModalState(() {
                              isSaving = true;
                              errorText = null;
                            });
                            try {
                              final updated = await ref
                                  .read(authRepositoryProvider)
                                  .updateProfile(
                                    name: newName,
                                    address:
                                        newAddress.isNotEmpty ? newAddress : null,
                                    occupation: newOccupation.isNotEmpty
                                        ? newOccupation
                                        : null,
                                  );
                              if (updated != null) {
                                ref
                                    .read(authStateProvider.notifier)
                                    .setUser(updated);
                              } else {
                                await ref
                                    .read(authStateProvider.notifier)
                                    .checkAuth();
                              }
                              if (!mounted) return;
                              navigator.pop();
                              messenger.showSnackBar(
                                const SnackBar(
                                  content: Text('Profile updated successfully!'),
                                  backgroundColor: Color(0xFF16A34A),
                                  behavior: SnackBarBehavior.floating,
                                ),
                              );
                            } catch (e) {
                              setModalState(() {
                                isSaving = false;
                                errorText = e
                                    .toString()
                                    .replaceFirst('Exception: ', '');
                              });
                            }
                          },
                    style: ElevatedButton.styleFrom(
                      backgroundColor: AppTheme.brandCobalt,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(12),
                      ),
                    ),
                    child: isSaving
                        ? const SizedBox(
                            width: 20,
                            height: 20,
                            child: CircularProgressIndicator(
                              color: Colors.white,
                              strokeWidth: 2,
                            ),
                          )
                        : const Text(
                            'Save Changes',
                            style: TextStyle(
                              fontSize: 16,
                              fontWeight: FontWeight.w700,
                              color: Colors.white,
                            ),
                          ),
                  ),
                ),
              ],
            ),
          );
        },
      ),
    );
  }

  void _showReadOnlyRentAccountModal() {
    final user = ref.read(authStateProvider).valueOrNull;
    final accNum = user?.accountNumber;
    final accName = user?.accountName;
    final bankName = NigerianBanks.getBankName(user?.bankCode);
    final hasAccount = accNum != null && accNum.trim().isNotEmpty;

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: AppTheme.surfaceColor(context),
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (modalContext) {
        final inkPrimary = AppTheme.inkPrimary(modalContext);
        final inkSecondary = AppTheme.inkSecondary(modalContext);
        final isDark = AppTheme.isDark(modalContext);
        return Padding(
          padding: EdgeInsets.only(
            left: 24,
            right: 24,
            top: 24,
            bottom: MediaQuery.of(modalContext).viewInsets.bottom + 24,
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text(
                    'Rent Payment Account',
                    style: TextStyle(
                      fontSize: 20,
                      fontWeight: FontWeight.w800,
                      color: inkPrimary,
                    ),
                  ),
                  IconButton(
                    icon: Icon(Icons.close_rounded, color: inkSecondary),
                    onPressed: () => Navigator.pop(modalContext),
                  ),
                ],
              ),
              const SizedBox(height: 4),
              Text(
                'Tenants transfer rent for your properties into this landlord account. Only your Property Manager can propose updates, and changes require your approval.',
                style: TextStyle(fontSize: 13, color: inkSecondary, height: 1.4),
              ),
              const SizedBox(height: 18),
              if (hasAccount)
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(16),
                  decoration: BoxDecoration(
                    color: isDark
                        ? AppTheme.brandCobalt.withValues(alpha: 0.12)
                        : AppTheme.brandSkyTint,
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(
                      color: isDark
                          ? AppTheme.brandCobalt.withValues(alpha: 0.35)
                          : AppTheme.brandSkyBorder,
                    ),
                  ),
                  child: Column(
                    children: [
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Text(
                            'Bank',
                            style: TextStyle(
                              fontSize: 13,
                              fontWeight: FontWeight.w500,
                              color: inkSecondary,
                            ),
                          ),
                          Text(
                            bankName != 'N/A' ? bankName : 'Bank',
                            style: TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w700,
                              color: inkPrimary,
                            ),
                          ),
                        ],
                      ),
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 10),
                        child: Divider(
                          height: 1,
                          color: AppTheme.hairlineBorder(modalContext),
                        ),
                      ),
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Text(
                            'Account Number',
                            style: TextStyle(
                              fontSize: 13,
                              fontWeight: FontWeight.w500,
                              color: inkSecondary,
                            ),
                          ),
                          Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Text(
                                accNum,
                                style: TextStyle(
                                  fontSize: 15,
                                  fontWeight: FontWeight.w800,
                                  letterSpacing: 0.6,
                                  color: inkPrimary,
                                ),
                              ),
                              const SizedBox(width: 6),
                              InkWell(
                                onTap: () {
                                  Clipboard.setData(ClipboardData(text: accNum));
                                  HapticFeedback.lightImpact();
                                  ScaffoldMessenger.of(context).showSnackBar(
                                    const SnackBar(
                                      content: Text(
                                        'Account number copied to clipboard',
                                      ),
                                      behavior: SnackBarBehavior.floating,
                                      duration: Duration(seconds: 2),
                                    ),
                                  );
                                },
                                borderRadius: BorderRadius.circular(6),
                                child: const Padding(
                                  padding: EdgeInsets.all(4),
                                  child: Icon(
                                    Icons.copy_rounded,
                                    size: 16,
                                    color: AppTheme.brandCobalt,
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 10),
                        child: Divider(
                          height: 1,
                          color: AppTheme.hairlineBorder(modalContext),
                        ),
                      ),
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Text(
                            'Account Name',
                            style: TextStyle(
                              fontSize: 13,
                              fontWeight: FontWeight.w500,
                              color: inkSecondary,
                            ),
                          ),
                          Flexible(
                            child: Text(
                              accName?.isNotEmpty == true ? accName! : '—',
                              textAlign: TextAlign.right,
                              style: TextStyle(
                                fontSize: 14,
                                fontWeight: FontWeight.w700,
                                color: inkPrimary,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                )
              else
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(16),
                  decoration: BoxDecoration(
                    color: AppTheme.elevatedSurfaceColor(modalContext),
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(
                      color: AppTheme.hairlineBorder(modalContext),
                    ),
                  ),
                  child: Text(
                    'Your Property Manager has not configured your landlord rent payment bank account yet.',
                    style: TextStyle(fontSize: 13, color: inkSecondary),
                  ),
                ),
            ],
          ),
        );
      },
    );
  }

  void _showChangePasswordModal() {
    final user = ref.read(authStateProvider).valueOrNull;
    final requiresCurrentPassword = !(user?.mustChangePassword ?? false);
    final currentPassController = TextEditingController();
    final newPassController = TextEditingController();
    final confirmPassController = TextEditingController();
    bool showCurrent = false;
    bool showNew = false;
    bool showConfirm = false;
    bool isSaving = false;
    String? errorText;

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: AppTheme.surfaceColor(context),
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (modalContext) => StatefulBuilder(
        builder: (modalContext, setModalState) {
          final inkPrimary = AppTheme.inkPrimary(modalContext);
          final inkSecondary = AppTheme.inkSecondary(modalContext);
          return SingleChildScrollView(
            padding: EdgeInsets.only(
              left: 24,
              right: 24,
              top: 24,
              bottom: MediaQuery.of(modalContext).viewInsets.bottom + 24,
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text(
                      'Change Password',
                      style: TextStyle(
                        fontSize: 20,
                        fontWeight: FontWeight.w800,
                        color: inkPrimary,
                      ),
                    ),
                    IconButton(
                      icon: Icon(Icons.close_rounded, color: inkSecondary),
                      onPressed: () => Navigator.pop(modalContext),
                    ),
                  ],
                ),
                const SizedBox(height: 4),
                Text(
                  'Use at least 8 characters including uppercase, lowercase, a number, and a special character.',
                  style: TextStyle(fontSize: 13, color: inkSecondary),
                ),
                const SizedBox(height: 18),
                if (requiresCurrentPassword) ...[
                  TextField(
                    controller: currentPassController,
                    obscureText: !showCurrent,
                    style: TextStyle(color: inkPrimary),
                    decoration: InputDecoration(
                      labelText: 'Current Password',
                      prefixIcon: const Icon(
                        Icons.key_rounded,
                        color: AppTheme.brandCobalt,
                      ),
                      suffixIcon: IconButton(
                        icon: Icon(
                          showCurrent
                              ? Icons.visibility_off_outlined
                              : Icons.visibility_outlined,
                          color: inkSecondary,
                        ),
                        onPressed: () =>
                            setModalState(() => showCurrent = !showCurrent),
                      ),
                      border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(12),
                      ),
                    ),
                  ),
                  const SizedBox(height: 12),
                ],
                TextField(
                  controller: newPassController,
                  obscureText: !showNew,
                  style: TextStyle(color: inkPrimary),
                  decoration: InputDecoration(
                    labelText: 'New Password',
                    prefixIcon: const Icon(
                      Icons.lock_outline_rounded,
                      color: AppTheme.brandCobalt,
                    ),
                    suffixIcon: IconButton(
                      icon: Icon(
                        showNew
                            ? Icons.visibility_off_outlined
                            : Icons.visibility_outlined,
                        color: inkSecondary,
                      ),
                      onPressed: () => setModalState(() => showNew = !showNew),
                    ),
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(12),
                    ),
                  ),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: confirmPassController,
                  obscureText: !showConfirm,
                  style: TextStyle(color: inkPrimary),
                  decoration: InputDecoration(
                    labelText: 'Confirm New Password',
                    prefixIcon: const Icon(
                      Icons.lock_reset_rounded,
                      color: AppTheme.brandCobalt,
                    ),
                    suffixIcon: IconButton(
                      icon: Icon(
                        showConfirm
                            ? Icons.visibility_off_outlined
                            : Icons.visibility_outlined,
                        color: inkSecondary,
                      ),
                      onPressed: () =>
                          setModalState(() => showConfirm = !showConfirm),
                    ),
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(12),
                    ),
                  ),
                ),
                if (errorText != null) ...[
                  const SizedBox(height: 12),
                  Text(
                    errorText!,
                    style: const TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                      color: Color(0xFFEF4444),
                    ),
                  ),
                ],
                const SizedBox(height: 20),
                SizedBox(
                  width: double.infinity,
                  height: 48,
                  child: ElevatedButton(
                    onPressed: isSaving
                        ? null
                        : () async {
                            final currentPass = currentPassController.text;
                            final pass = newPassController.text;
                            if (requiresCurrentPassword &&
                                currentPass.isEmpty) {
                              setModalState(() {
                                errorText =
                                    'Please enter your current password.';
                              });
                              return;
                            }
                            if (pass.length < 8) {
                              setModalState(() {
                                errorText =
                                    'New password must be at least 8 characters long.';
                              });
                              return;
                            }
                            if (pass != confirmPassController.text) {
                              setModalState(() {
                                errorText = 'Passwords do not match.';
                              });
                              return;
                            }
                            final messenger = ScaffoldMessenger.of(context);
                            final navigator = Navigator.of(modalContext);
                            setModalState(() {
                              isSaving = true;
                              errorText = null;
                            });
                            final success = await ref
                                .read(authStateProvider.notifier)
                                .changePassword(
                                  pass,
                                  currentPassword: requiresCurrentPassword
                                      ? currentPass
                                      : null,
                                );
                            if (!mounted) return;
                            if (success) {
                              navigator.pop();
                              messenger.showSnackBar(
                                const SnackBar(
                                  content: Text(
                                    'Password updated successfully!',
                                  ),
                                  backgroundColor: Color(0xFF16A34A),
                                  behavior: SnackBarBehavior.floating,
                                ),
                              );
                            } else {
                              setModalState(() {
                                isSaving = false;
                                errorText = ref
                                        .read(authStateProvider.notifier)
                                        .lastError ??
                                    'Failed to update password.';
                              });
                            }
                          },
                    style: ElevatedButton.styleFrom(
                      backgroundColor: AppTheme.brandCobalt,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(12),
                      ),
                    ),
                    child: isSaving
                        ? const SizedBox(
                            width: 20,
                            height: 20,
                            child: CircularProgressIndicator(
                              color: Colors.white,
                              strokeWidth: 2,
                            ),
                          )
                        : const Text(
                            'Update Password',
                            style: TextStyle(
                              fontSize: 16,
                              fontWeight: FontWeight.w700,
                              color: Colors.white,
                            ),
                          ),
                  ),
                ),
              ],
            ),
          );
        },
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final authState = ref.watch(authStateProvider);
    final themeMode = ref.watch(themeModeProvider);
    final user = authState.value;

    final userName = user?.name?.isNotEmpty == true
        ? user!.name!
        : (user?.email.isNotEmpty == true
            ? user!.email.split('@').first
            : 'User');
    final userEmail = user?.email ?? '';
    final role = user?.role ?? (user?.workspaces.firstOrNull?.role ?? 'TENANT');
    final isLandlord = role == 'LANDLORD';
    final isManager = role == 'PROPERTY_MANAGER' || role == 'SUPER_ADMIN';

    final activeMember = user?.workspaces
            .where((m) => m.workspaceId == user.workspaceId)
            .firstOrNull ??
        user?.workspaces
            .where((m) => m.role == 'PROPERTY_MANAGER')
            .firstOrNull ??
        user?.workspaces.firstOrNull;
    final activeWorkspaceId = activeMember?.workspaceId ?? user?.workspaceId;
    final activeWorkspaceName = activeMember?.workspace.name ?? 'Workspace';
    final activeWorkspacePlan =
        (activeMember?.workspace.plan ?? 'FREE').toUpperCase();

    final roleLabel = isLandlord
        ? 'Landlord / Property Owner'
        : (isManager ? 'Property Manager' : 'Tenant');

    final isDark = AppTheme.isDark(context);
    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);
    final surface = AppTheme.surfaceColor(context);
    final border = AppTheme.hairlineBorder(context);

    final roleBadgeColor = isLandlord
        ? const Color(0xFF059669)
        : (isManager ? AppTheme.cobalt(context) : inkSecondary);

    final roleBadgeBg = isLandlord
        ? const Color(0xFF10B981).withValues(alpha: isDark ? 0.16 : 0.10)
        : (isManager
            ? AppTheme.brandCobalt.withValues(alpha: isDark ? 0.18 : 0.10)
            : AppTheme.elevatedSurfaceColor(context));

    final roleBadgeBorder = isLandlord
        ? const Color(0xFF10B981).withValues(alpha: 0.35)
        : (isManager
            ? AppTheme.brandCobalt.withValues(alpha: 0.35)
            : border);

    final currentBankCode = user?.bankCode;
    final currentAccNum = user?.accountNumber;
    final bankName = NigerianBanks.getBankName(currentBankCode);
    final hasBankConfigured = currentAccNum != null && currentAccNum.isNotEmpty;

    return Scaffold(
      backgroundColor: AppTheme.scaffoldColor(context),
      body: SafeArea(
        child: user == null && authState.isLoading
            ? const AppLoadingIndicator()
            : SingleChildScrollView(
                physics: const BouncingScrollPhysics(),
                padding: const EdgeInsets.symmetric(
                  horizontal: 20.0,
                  vertical: 16.0,
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        if (Navigator.canPop(context)) ...[
                          IconButton(
                            onPressed: () {
                              if (Navigator.canPop(context)) {
                                Navigator.pop(context);
                              } else {
                                context.go('/landlord');
                              }
                            },
                            icon: Icon(
                              Icons.arrow_back_ios_new_rounded,
                              color: inkPrimary,
                              size: 20,
                            ),
                            padding: EdgeInsets.zero,
                            constraints: const BoxConstraints(
                              minWidth: 36,
                              minHeight: 36,
                            ),
                          ),
                          const SizedBox(width: 8),
                        ],
                        Text(
                          'Account Settings',
                          style: TextStyle(
                            fontSize: 28,
                            fontWeight: FontWeight.w900,
                            color: inkPrimary,
                            letterSpacing: -0.8,
                          ),
                        ),
                        const Spacer(),
                        IconButton(
                          onPressed: () => _confirmLogout(context),
                          icon: const Icon(
                            Icons.logout_rounded,
                            color: Color(0xFFEF4444),
                          ),
                          tooltip: 'Log Out',
                        ),
                      ],
                    ),
                    const SizedBox(height: 20),

                    // User Profile Header Card
                    Container(
                      padding: const EdgeInsets.all(16.0),
                      decoration: BoxDecoration(
                        color: surface,
                        borderRadius: BorderRadius.circular(20),
                        border: Border.all(color: border),
                        boxShadow: [
                          if (!isDark)
                            BoxShadow(
                              color: Colors.black.withValues(alpha: 0.02),
                              blurRadius: 10,
                              offset: const Offset(0, 4),
                            ),
                        ],
                      ),
                      child: Row(
                        children: [
                          InkWell(
                            onTap: _showProfileImagePickerModal,
                            borderRadius: BorderRadius.circular(34),
                            child: Stack(
                              children: [
                                Container(
                                  width: 68,
                                  height: 68,
                                  decoration: BoxDecoration(
                                    color: isDark
                                        ? AppTheme.brandCobalt
                                            .withValues(alpha: 0.18)
                                        : const Color(0xFFEFF6FF),
                                    shape: BoxShape.circle,
                                    border: Border.all(
                                      color: isDark
                                          ? AppTheme.brandCobalt
                                              .withValues(alpha: 0.4)
                                          : const Color(0xFFDBEAFE),
                                      width: 2,
                                    ),
                                  ),
                                  child: ClipRRect(
                                    borderRadius: BorderRadius.circular(34),
                                    child: _profileImageFile != null
                                        ? Image.file(
                                            _profileImageFile!,
                                            width: 68,
                                            height: 68,
                                            fit: BoxFit.cover,
                                          )
                                        : Center(
                                            child: Text(
                                              userName.isNotEmpty
                                                  ? userName
                                                      .trim()[0]
                                                      .toUpperCase()
                                                  : 'U',
                                              style: TextStyle(
                                                fontSize: 26,
                                                fontWeight: FontWeight.w800,
                                                color: AppTheme.cobalt(context),
                                              ),
                                            ),
                                          ),
                                  ),
                                ),
                                Positioned(
                                  right: 0,
                                  bottom: 0,
                                  child: Container(
                                    width: 24,
                                    height: 24,
                                    decoration: BoxDecoration(
                                      color: AppTheme.brandCobalt,
                                      shape: BoxShape.circle,
                                      border: Border.all(
                                        color: surface,
                                        width: 2,
                                      ),
                                    ),
                                    child: const Icon(
                                      Icons.camera_alt_rounded,
                                      size: 12,
                                      color: Colors.white,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(width: 16),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  userName,
                                  style: TextStyle(
                                    fontSize: 20,
                                    fontWeight: FontWeight.w800,
                                    color: inkPrimary,
                                    letterSpacing: -0.4,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  userEmail,
                                  style: TextStyle(
                                    fontSize: 13,
                                    fontWeight: FontWeight.w500,
                                    color: inkSecondary,
                                  ),
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                ),
                                const SizedBox(height: 8),
                                Container(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 10,
                                    vertical: 4,
                                  ),
                                  decoration: BoxDecoration(
                                    color: roleBadgeBg,
                                    borderRadius: BorderRadius.circular(10),
                                    border: Border.all(color: roleBadgeBorder),
                                  ),
                                  child: Row(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Icon(
                                        isLandlord
                                            ? Icons.real_estate_agent_rounded
                                            : (isManager
                                                ? Icons.business_center_rounded
                                                : Icons.home_rounded),
                                        size: 13,
                                        color: roleBadgeColor,
                                      ),
                                      const SizedBox(width: 5),
                                      Text(
                                        roleLabel,
                                        style: TextStyle(
                                          fontSize: 11,
                                          fontWeight: FontWeight.w700,
                                          color: roleBadgeColor,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 24),

                    // WORKSPACE & BILLING SECTION (Property Managers)
                    if (isManager) ...[
                      if (activeWorkspacePlan == 'FREE') ...[
                        _buildFreePlanUpgradeBanner(
                          isDark: isDark,
                          onTap: () => _openBillingScreen(
                            activeWorkspaceId: activeWorkspaceId,
                            activeWorkspaceName: activeWorkspaceName,
                          ),
                        ),
                        const SizedBox(height: 22),
                      ],
                      _buildSectionHeader('WORKSPACE & BILLING'),
                      const SizedBox(height: 8),
                      _buildSettingsCard([
                        _SettingsRow(
                          icon: Icons.apartment_rounded,
                          title: 'Workspace General Settings',
                          trailingText: activeWorkspaceName,
                          onTap: () {
                            if (activeWorkspaceId == null ||
                                activeWorkspaceId.isEmpty) {
                              ScaffoldMessenger.of(context).showSnackBar(
                                const SnackBar(
                                  content: Text('No active workspace found.'),
                                ),
                              );
                              return;
                            }
                            _showEditWorkspaceNameModal(
                              workspaceId: activeWorkspaceId,
                              currentWorkspaceName: activeWorkspaceName,
                            );
                          },
                        ),
                        _SettingsRow(
                          icon: Icons.workspace_premium_outlined,
                          title: 'Billing & Subscriptions',
                          trailingText: '$activeWorkspacePlan Plan',
                          trailingColor: activeWorkspacePlan == 'FREE'
                              ? inkSecondary
                              : AppTheme.cobalt(context),
                          isLast: true,
                          onTap: () => _openBillingScreen(
                            activeWorkspaceId: activeWorkspaceId,
                            activeWorkspaceName: activeWorkspaceName,
                          ),
                        ),
                      ]),
                      const SizedBox(height: 24),
                    ],

                    // PERSONAL PROFILE SECTION
                    _buildSectionHeader('PERSONAL PROFILE'),
                    const SizedBox(height: 8),
                    _buildSettingsCard([
                      _SettingsRow(
                        icon: Icons.person_outline_rounded,
                        title: isLandlord
                            ? 'Edit Landlord Details'
                            : 'Edit Personal Details',
                        isLast: !isLandlord,
                        onTap: () => _showEditPersonalInfoModal(userName),
                      ),
                      if (isLandlord)
                        _SettingsRow(
                          icon: Icons.account_balance_outlined,
                          title: 'Rent Collection Bank',
                          trailingText: hasBankConfigured
                              ? (bankName != 'N/A' ? bankName : 'Configured')
                              : 'Not Configured',
                          trailingColor: hasBankConfigured
                              ? const Color(0xFF16A34A)
                              : inkSecondary,
                          isLast: true,
                          onTap: _showReadOnlyRentAccountModal,
                        ),
                    ]),
                    const SizedBox(height: 24),

                    // ACCOUNT & SECURITY SECTION
                    _buildSectionHeader('ACCOUNT & SECURITY'),
                    const SizedBox(height: 8),
                    _buildSettingsCard([
                      _SettingsRow(
                        icon: Icons.lock_outline_rounded,
                        title: 'Change Password',
                        onTap: _showChangePasswordModal,
                      ),
                      _SettingsRow(
                        icon: Icons.shield_outlined,
                        title: 'Privacy & Security',
                        isLast: true,
                        onTap: () {
                          Navigator.push(
                            context,
                            MaterialPageRoute(
                              builder: (_) => const PrivacySecurityScreen(),
                            ),
                          );
                        },
                      ),
                    ]),
                    const SizedBox(height: 24),

                    // PREFERENCES SECTION
                    _buildSectionHeader('PREFERENCES'),
                    const SizedBox(height: 8),
                    _buildSettingsCard([
                      _SettingsRow(
                        icon: Icons.notifications_none_rounded,
                        title: 'Notification Settings',
                        trailingText: 'Enabled',
                        onTap: () {
                          Navigator.push(
                            context,
                            MaterialPageRoute(
                              builder: (_) =>
                                  const NotificationSettingsScreen(),
                            ),
                          );
                        },
                      ),
                      _SettingsRow(
                        icon: Icons.brightness_6_outlined,
                        title: 'Appearance',
                        trailingText: ThemeModeService.labelFor(themeMode),
                        onTap: _showAppearancePicker,
                      ),
                      _SettingsRow(
                        icon: Icons.payments_outlined,
                        title: 'Currency',
                        trailingText: _operatingCurrency,
                        isLast: true,
                        onTap: _showCurrencyPicker,
                      ),
                    ]),
                    const SizedBox(height: 24),

                    // LOGOUT SECTION
                    _buildSettingsCard([
                      _SettingsRow(
                        icon: Icons.logout_rounded,
                        iconColor: const Color(0xFFEF4444),
                        title: 'Log Out',
                        titleColor: const Color(0xFFEF4444),
                        isLast: true,
                        onTap: () => _confirmLogout(context),
                      ),
                    ]),
                    const SizedBox(height: 24),

                    Center(
                      child: Text(
                        'PropertyStack v$_appVersion',
                        style: TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w500,
                          color: inkSecondary,
                        ),
                      ),
                    ),
                    const SizedBox(height: 24),
                  ],
                ),
              ),
      ),
    );
  }

  void _openBillingScreen({
    required String? activeWorkspaceId,
    required String activeWorkspaceName,
  }) {
    if (activeWorkspaceId == null || activeWorkspaceId.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('No active workspace found.'),
        ),
      );
      return;
    }
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => BillingSubscriptionScreen(
          workspaceId: activeWorkspaceId,
          initialWorkspaceName: activeWorkspaceName,
        ),
      ),
    ).then((_) {
      if (mounted) {
        ref.read(authStateProvider.notifier).refreshUserSilently();
      }
    });
  }

  Widget _buildFreePlanUpgradeBanner({
    required bool isDark,
    required VoidCallback onTap,
  }) {
    final gradient = isDark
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

    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(20),
      child: Container(
        padding: const EdgeInsets.all(18),
        decoration: BoxDecoration(
          gradient: gradient,
          borderRadius: BorderRadius.circular(20),
          border: Border.all(color: borderColor),
        ),
        child: Row(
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
                Icons.diamond_outlined,
                color: Color(0xFFD97706),
                size: 24,
              ),
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Upgrade Your Workspace',
                    style: TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w800,
                      color: titleColor,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    'More properties. More power. Subscribe now and take your management to the next level.',
                    style: TextStyle(
                      fontSize: 12.5,
                      height: 1.35,
                      fontWeight: FontWeight.w600,
                      color: bodyColor,
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(width: 8),
            Icon(
              Icons.chevron_right_rounded,
              color: titleColor,
              size: 22,
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildSectionHeader(String title) {
    return Padding(
      padding: const EdgeInsets.only(left: 4.0),
      child: Text(
        title,
        style: TextStyle(
          fontSize: 12,
          fontWeight: FontWeight.w800,
          color: AppTheme.inkSecondary(context),
          letterSpacing: 0.8,
        ),
      ),
    );
  }

  Widget _buildSettingsCard(List<Widget> children) {
    final isDark = AppTheme.isDark(context);
    return Container(
      decoration: BoxDecoration(
        color: AppTheme.surfaceColor(context),
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: AppTheme.hairlineBorder(context)),
        boxShadow: [
          if (!isDark)
            BoxShadow(
              color: Colors.black.withValues(alpha: 0.015),
              blurRadius: 8,
              offset: const Offset(0, 2),
            ),
        ],
      ),
      child: Column(children: children),
    );
  }

  void _showAppearancePicker() {
    final currentMode = ref.read(themeModeProvider);
    final options = <(ThemeMode, String, IconData)>[
      (ThemeMode.light, 'Light Mode', Icons.light_mode_outlined),
      (ThemeMode.dark, 'Dark Mode', Icons.dark_mode_outlined),
      (ThemeMode.system, 'System Default', Icons.brightness_auto_outlined),
    ];

    showModalBottomSheet(
      context: context,
      backgroundColor: AppTheme.surfaceColor(context),
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (modalContext) {
        final inkPrimary = AppTheme.inkPrimary(modalContext);
        final inkSecondary = AppTheme.inkSecondary(modalContext);
        final border = AppTheme.hairlineBorder(modalContext);
        final isDark = AppTheme.isDark(modalContext);

        return Container(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Appearance',
                style: TextStyle(
                  fontSize: 20,
                  fontWeight: FontWeight.w800,
                  color: inkPrimary,
                ),
              ),
              const SizedBox(height: 4),
              Text(
                'Choose how PropertyStack looks across your device.',
                style: TextStyle(fontSize: 13, color: inkSecondary),
              ),
              const SizedBox(height: 16),
              ...options.map((entry) {
                final (mode, label, icon) = entry;
                final isSelected = mode == currentMode;
                return Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: InkWell(
                    onTap: () {
                      ref.read(themeModeProvider.notifier).setThemeMode(mode);
                      Navigator.pop(modalContext);
                    },
                    borderRadius: BorderRadius.circular(14),
                    child: Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 16,
                        vertical: 14,
                      ),
                      decoration: BoxDecoration(
                        color: isSelected
                            ? AppTheme.brandCobalt
                                .withValues(alpha: isDark ? 0.18 : 0.08)
                            : Colors.transparent,
                        borderRadius: BorderRadius.circular(14),
                        border: Border.all(
                          color: isSelected ? AppTheme.brandCobalt : border,
                          width: isSelected ? 1.5 : 1,
                        ),
                      ),
                      child: Row(
                        children: [
                          Icon(
                            icon,
                            size: 20,
                            color: isSelected
                                ? AppTheme.cobalt(modalContext)
                                : inkSecondary,
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Text(
                              label,
                              style: TextStyle(
                                fontSize: 15,
                                fontWeight: isSelected
                                    ? FontWeight.w700
                                    : FontWeight.w600,
                                color: inkPrimary,
                              ),
                            ),
                          ),
                          Icon(
                            isSelected
                                ? Icons.check_circle_rounded
                                : Icons.circle_outlined,
                            size: 20,
                            color: isSelected
                                ? AppTheme.cobalt(modalContext)
                                : inkSecondary,
                          ),
                        ],
                      ),
                    ),
                  ),
                );
              }),
            ],
          ),
        );
      },
    );
  }

  void _showCurrencyPicker() {
    showModalBottomSheet(
      context: context,
      backgroundColor: AppTheme.surfaceColor(context),
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (modalContext) {
        final inkPrimary = AppTheme.inkPrimary(modalContext);
        final inkSecondary = AppTheme.inkSecondary(modalContext);
        final isDark = AppTheme.isDark(modalContext);
        return Container(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Operating Currency',
                style: TextStyle(
                  fontSize: 20,
                  fontWeight: FontWeight.w800,
                  color: inkPrimary,
                ),
              ),
              const SizedBox(height: 8),
              Text(
                'PropertyStack currently processes all rental invoices, automated disbursements, and bank transfers exclusively in Nigerian Naira (NGN).',
                style: TextStyle(
                  fontSize: 13,
                  height: 1.4,
                  color: inkSecondary,
                ),
              ),
              const SizedBox(height: 16),
              Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 16,
                  vertical: 14,
                ),
                decoration: BoxDecoration(
                  color: isDark
                      ? AppTheme.brandCobalt.withValues(alpha: 0.16)
                      : const Color(0xFFEFF6FF),
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(
                    color: isDark
                        ? AppTheme.brandCobalt.withValues(alpha: 0.4)
                        : const Color(0xFFBFDBFE),
                  ),
                ),
                child: Row(
                  children: [
                    Icon(
                      Icons.check_circle_rounded,
                      color: AppTheme.cobalt(modalContext),
                      size: 22,
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'NGN ₦ (Nigerian Naira)',
                            style: TextStyle(
                              fontWeight: FontWeight.w800,
                              color: inkPrimary,
                              fontSize: 14,
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            'Active currency for all transactions',
                            style: TextStyle(
                              color: AppTheme.cobalt(modalContext),
                              fontWeight: FontWeight.w500,
                              fontSize: 12,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 16),
              SizedBox(
                width: double.infinity,
                height: 46,
                child: ElevatedButton(
                  onPressed: () => Navigator.pop(modalContext),
                  style: ElevatedButton.styleFrom(
                    backgroundColor: AppTheme.brandCobalt,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(12),
                    ),
                  ),
                  child: const Text(
                    'Got it',
                    style: TextStyle(
                      fontWeight: FontWeight.w700,
                      color: Colors.white,
                    ),
                  ),
                ),
              ),
            ],
          ),
        );
      },
    );
  }

  void _confirmLogout(BuildContext context) {
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: AppTheme.surfaceColor(ctx),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
        title: Text(
          'Log Out?',
          style: TextStyle(
            fontWeight: FontWeight.w800,
            color: AppTheme.inkPrimary(ctx),
          ),
        ),
        content: Text(
          'Are you sure you want to sign out of your account on this device?',
          style: TextStyle(color: AppTheme.inkSecondary(ctx)),
        ),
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
              minimumSize: const Size(96, 42),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(12),
              ),
            ),
            child: const Text(
              'Log Out',
              style: TextStyle(fontWeight: FontWeight.w700),
            ),
          ),
        ],
      ),
    );
  }
}

class _SettingsRow extends StatelessWidget {
  final IconData icon;
  final Color? iconColor;
  final String title;
  final Color? titleColor;
  final String? trailingText;
  final Color? trailingColor;
  final bool isLast;
  final VoidCallback onTap;

  const _SettingsRow({
    required this.icon,
    this.iconColor,
    required this.title,
    this.titleColor,
    this.trailingText,
    this.trailingColor,
    this.isLast = false,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);
    final border = AppTheme.hairlineBorder(context);

    return Column(
      children: [
        InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(20),
          child: Padding(
            padding: const EdgeInsets.symmetric(
              horizontal: 16.0,
              vertical: 14.0,
            ),
            child: Row(
              children: [
                Icon(icon, color: iconColor ?? inkSecondary, size: 22),
                const SizedBox(width: 14),
                Expanded(
                  child: Text(
                    title,
                    style: TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w600,
                      color: titleColor ?? inkPrimary,
                    ),
                  ),
                ),
                if (trailingText != null)
                  Flexible(
                    child: Text(
                      trailingText!,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      textAlign: TextAlign.right,
                      style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w500,
                        color: trailingColor ?? inkSecondary,
                      ),
                    ),
                  ),
                const SizedBox(width: 6),
                Icon(
                  Icons.chevron_right_rounded,
                  color: trailingColor ?? inkSecondary,
                  size: 20,
                ),
              ],
            ),
          ),
        ),
        if (!isLast)
          Divider(
            height: 1,
            thickness: 1,
            indent: 52,
            endIndent: 16,
            color: border,
          ),
      ],
    );
  }
}
