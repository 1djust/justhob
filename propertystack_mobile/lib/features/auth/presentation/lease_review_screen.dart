import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';
import 'package:path_provider/path_provider.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../../core/services/lifecycle_service.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/widgets/app_loading_indicator.dart';
import '../../../core/widgets/document_signature_editor_screen.dart';
import '../../home/presentation/home_notifier.dart';
import 'auth_notifier.dart';

class LeaseReviewScreen extends ConsumerStatefulWidget {
  const LeaseReviewScreen({super.key});

  @override
  ConsumerState<LeaseReviewScreen> createState() => _LeaseReviewScreenState();
}

class _LeaseReviewScreenState extends ConsumerState<LeaseReviewScreen> {
  final _signatureController = TextEditingController();
  final _reasonController = TextEditingController();
  final _formKey = GlobalKey<FormState>();
  final ImagePicker _picker = ImagePicker();
  File? _passportImageFile;
  String? _passportPhotoBase64;
  String? _signedDocUrl;
  bool _isSubmitting = false;
  String? _errorMessage;

  Future<void> _openDocumentEditor(String docUrl) async {
    final result = await Navigator.of(context).push<String?>(
      MaterialPageRoute<String?>(
        builder: (_) => DocumentSignatureEditorScreen(
          docUrl: _signedDocUrl ?? docUrl,
          title: 'Sign & Type on Lease Agreement',
        ),
      ),
    );
    if (result != null && result.isNotEmpty && mounted) {
      setState(() {
        _signedDocUrl = result;
        _errorMessage = null;
      });
    }
  }

  Uint8List? _getMemoryImage(String dataUrl) {
    try {
      final commaIndex = dataUrl.indexOf(',');
      if (commaIndex != -1) {
        final base64Str = dataUrl.substring(commaIndex + 1);
        return base64Decode(base64Str);
      }
    } catch (_) {}
    return null;
  }

  Future<void> _openPdf(String dataUrl) async {
    try {
      final uri = Uri.parse(dataUrl);
      if (uri.scheme == 'https' && await canLaunchUrl(uri)) {
        await launchUrl(uri, mode: LaunchMode.externalApplication);
        return;
      }
    } catch (_) {}

    try {
      final commaIndex = dataUrl.indexOf(',');
      if (commaIndex != -1) {
        final base64Str = dataUrl.substring(commaIndex + 1);
        final bytes = base64Decode(base64Str);
        final tempDir = await getTemporaryDirectory();
        final file = File('${tempDir.path}/lease_agreement.pdf');
        await file.writeAsBytes(bytes);
        
        final uri = Uri.file(file.path);
        await launchUrl(uri, mode: LaunchMode.externalApplication);
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Could not open PDF: $e')),
        );
      }
    }
  }

  Future<void> _pickPassportImage(ImageSource source) async {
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
        final bytes = await pickedFile.readAsBytes();
        final base64String = 'data:image/jpeg;base64,${base64Encode(bytes)}';
        setState(() {
          _passportImageFile = File(pickedFile.path);
          _passportPhotoBase64 = base64String;
          _errorMessage = null;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _errorMessage = 'Failed to select passport photo: $e';
        });
      }
    }
  }

  void _showImagePickerSheet() {
    showModalBottomSheet(
      context: context,
      backgroundColor: AppTheme.surfaceColor(context),
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 20, horizontal: 16),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                child: Text(
                  'Upload Passport Photograph',
                  style: TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.bold,
                    color: AppTheme.inkPrimary(ctx),
                  ),
                ),
              ),
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                child: Text(
                  'Please provide a clear facial passport photograph (2x2 headshot) for verification and tenancy records.',
                  style: TextStyle(
                    fontSize: 13,
                    color: AppTheme.inkSecondary(ctx),
                  ),
                ),
              ),
              const SizedBox(height: 16),
              ListTile(
                leading: Container(
                  padding: const EdgeInsets.all(8),
                  decoration: BoxDecoration(
                    color: AppTheme.softTint(ctx, AppTheme.brandCobalt),
                    shape: BoxShape.circle,
                  ),
                  child: Icon(Icons.camera_alt_rounded, color: AppTheme.cobalt(ctx)),
                ),
                title: Text(
                  'Take Photo with Camera',
                  style: TextStyle(fontWeight: FontWeight.w600, color: AppTheme.inkPrimary(ctx)),
                ),
                onTap: () {
                  Navigator.pop(ctx);
                  _pickPassportImage(ImageSource.camera);
                },
              ),
              ListTile(
                leading: Container(
                  padding: const EdgeInsets.all(8),
                  decoration: BoxDecoration(
                    color: AppTheme.softTint(ctx, const Color(0xFF0284C7)),
                    shape: BoxShape.circle,
                  ),
                  child: Icon(
                    Icons.photo_library_rounded,
                    color: AppTheme.isDark(ctx) ? const Color(0xFF38BDF8) : const Color(0xFF0284C7),
                  ),
                ),
                title: Text(
                  'Choose from Gallery',
                  style: TextStyle(fontWeight: FontWeight.w600, color: AppTheme.inkPrimary(ctx)),
                ),
                onTap: () {
                  Navigator.pop(ctx);
                  _pickPassportImage(ImageSource.gallery);
                },
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildLeasePreview(dynamic activeLease, String agreementText) {
    final url = activeLease.legalDocUrl as String?;
    if (url == null || url.isEmpty) {
      return Card(
        elevation: 0,
        color: AppTheme.surfaceColor(context),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: BorderSide(color: AppTheme.hairlineBorder(context)),
        ),
        child: Padding(
          padding: const EdgeInsets.all(16.0),
          child: SizedBox(
            height: 220,
            child: SingleChildScrollView(
              child: Text(
                agreementText,
                style: TextStyle(
                  fontSize: 14,
                  height: 1.5,
                  color: AppTheme.inkPrimary(context),
                ),
              ),
            ),
          ),
        ),
      );
    }

    Widget content;
    if (url.startsWith('data:image') || url.contains('.png') || url.contains('.jpg') || url.contains('.jpeg') || (url.startsWith('http') && !url.contains('.pdf'))) {
      final previewUrl = _signedDocUrl ?? url;
      Widget imgWidget;
      if (previewUrl.startsWith('data:image')) {
        final imageBytes = _getMemoryImage(previewUrl);
        if (imageBytes != null) {
          imgWidget = SizedBox(
            height: 260,
            child: InteractiveViewer(
              maxScale: 4.0,
              child: Image.memory(
                imageBytes,
                fit: BoxFit.contain,
              ),
            ),
          );
        } else {
          imgWidget = const SizedBox(
            height: 120,
            child: Center(child: Text('Invalid image format')),
          );
        }
      } else {
        imgWidget = SizedBox(
          height: 260,
          child: InteractiveViewer(
            maxScale: 4.0,
            child: Image.network(
              previewUrl,
              fit: BoxFit.contain,
              errorBuilder: (context, error, stackTrace) => const Center(
                child: Text('Failed to load agreement image.'),
              ),
            ),
          ),
        );
      }
      content = Column(
        children: [
          imgWidget,
          const SizedBox(height: 14),
          if (_signedDocUrl != null) ...[
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
              decoration: BoxDecoration(
                color: AppTheme.statusBg(context, AppTheme.successColor),
                borderRadius: BorderRadius.circular(999),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(Icons.check_circle, size: 15, color: AppTheme.successInk(context)),
                  const SizedBox(width: 6),
                  Text(
                    'Signed & Ready to Submit',
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                      color: AppTheme.successInk(context),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 10),
          ],
          ElevatedButton.icon(
            onPressed: () => _openDocumentEditor(url),
            icon: const Icon(Icons.draw_outlined, size: 18),
            label: Text(
              _signedDocUrl != null
                  ? 'View / Re-edit Signed Document'
                  : 'Open & Sign Agreement',
            ),
            style: ElevatedButton.styleFrom(
              minimumSize: const Size(210, 44),
              backgroundColor: AppTheme.brandCobalt,
              foregroundColor: Colors.white,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(22),
              ),
            ),
          ),
        ],
      );
    } else {
      // PDF or other format
      content = Padding(
        padding: const EdgeInsets.symmetric(vertical: 12),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          crossAxisAlignment: CrossAxisAlignment.center,
          children: [
            Icon(
              Icons.picture_as_pdf,
              color: AppTheme.dangerInk(context),
              size: 56,
            ),
            const SizedBox(height: 12),
            Text(
              'Official Legal Lease Agreement',
              style: TextStyle(
                fontSize: 15,
                fontWeight: FontWeight.bold,
                color: AppTheme.inkPrimary(context),
              ),
            ),
            const SizedBox(height: 6),
            Text(
              'Please open and review the drafted PDF lease document before signing.',
              textAlign: TextAlign.center,
              style: TextStyle(
                fontSize: 12,
                color: AppTheme.inkSecondary(context),
              ),
            ),
            const SizedBox(height: 16),
            if (_signedDocUrl != null) ...[
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                decoration: BoxDecoration(
                  color: AppTheme.statusBg(context, AppTheme.successColor),
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(Icons.check_circle, size: 15, color: AppTheme.successInk(context)),
                    const SizedBox(width: 6),
                    Text(
                      'Signed & Ready to Submit',
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w700,
                        color: AppTheme.successInk(context),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 10),
            ],
            ElevatedButton.icon(
              onPressed: () => _openDocumentEditor(url),
              icon: const Icon(Icons.draw_outlined, size: 18),
              label: Text(
                _signedDocUrl != null
                    ? 'View / Re-edit Signed PDF'
                    : 'Open & Sign Agreement',
              ),
              style: ElevatedButton.styleFrom(
                minimumSize: const Size(210, 44),
                backgroundColor: AppTheme.brandCobalt,
                foregroundColor: Colors.white,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(22),
                ),
              ),
            ),
            const SizedBox(height: 6),
            TextButton.icon(
              onPressed: () => _openPdf(_signedDocUrl ?? url),
              icon: const Icon(Icons.open_in_new, size: 14),
              label: const Text(
                'Open Externally',
                style: TextStyle(fontSize: 12),
              ),
            ),
          ],
        ),
      );
    }

    return Card(
      elevation: 0,
      color: AppTheme.surfaceColor(context),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(color: AppTheme.hairlineBorder(context)),
      ),
      child: Padding(
        padding: const EdgeInsets.all(16.0),
        child: Center(child: content),
      ),
    );
  }

  Widget _buildPassportUploadCard() {
    final hasPhoto = _passportPhotoBase64 != null;

    return Card(
      elevation: 0,
      color: AppTheme.surfaceColor(context),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(
          color: hasPhoto ? AppTheme.successColor : AppTheme.hairlineBorder(context),
          width: hasPhoto ? 1.5 : 1,
        ),
      ),
      child: Padding(
        padding: const EdgeInsets.all(16.0),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Container(
                  padding: const EdgeInsets.all(6),
                  decoration: BoxDecoration(
                    color: hasPhoto
                        ? AppTheme.softTint(context, AppTheme.successColor)
                        : AppTheme.softTint(context, AppTheme.brandCobalt),
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: Icon(
                    hasPhoto ? Icons.verified_user_rounded : Icons.badge_outlined,
                    color: hasPhoto ? AppTheme.successInk(context) : AppTheme.cobalt(context),
                    size: 20,
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Text(
                            'Passport Photograph',
                            style: TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.bold,
                              color: AppTheme.inkPrimary(context),
                            ),
                          ),
                          const SizedBox(width: 8),
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                            decoration: BoxDecoration(
                              color: AppTheme.statusBg(context, AppTheme.dangerColor),
                              borderRadius: BorderRadius.circular(4),
                            ),
                            child: Text(
                              'REQUIRED',
                              style: TextStyle(
                                fontSize: 9,
                                fontWeight: FontWeight.bold,
                                color: AppTheme.dangerInk(context),
                                letterSpacing: 0.5,
                              ),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 2),
                      Text(
                        'Will be reflected on landlord and manager records',
                        style: TextStyle(
                          fontSize: 11,
                          color: AppTheme.inkSecondary(context),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 14),
            if (hasPhoto)
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: AppTheme.statusBg(context, AppTheme.successColor),
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: AppTheme.statusBorder(context, AppTheme.successColor)),
                ),
                child: Row(
                  children: [
                    ClipRRect(
                      borderRadius: BorderRadius.circular(10),
                      child: SizedBox(
                        width: 64,
                        height: 64,
                        child: _passportImageFile != null
                            ? Image.file(_passportImageFile!, fit: BoxFit.cover)
                            : (_getMemoryImage(_passportPhotoBase64!) != null
                                ? Image.memory(_getMemoryImage(_passportPhotoBase64!)!, fit: BoxFit.cover)
                                : const Icon(Icons.person, size: 40)),
                      ),
                    ),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              Icon(Icons.check_circle_rounded, color: AppTheme.successInk(context), size: 16),
                              const SizedBox(width: 4),
                              Text(
                                'Photo Attached',
                                style: TextStyle(
                                  fontWeight: FontWeight.w700,
                                  fontSize: 13,
                                  color: AppTheme.successInk(context),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 4),
                          Text(
                            'Ready to attach to your signed tenancy agreement.',
                            style: TextStyle(fontSize: 11, color: AppTheme.inkSecondary(context)),
                          ),
                          const SizedBox(height: 8),
                          Row(
                            children: [
                              InkWell(
                                onTap: _showImagePickerSheet,
                                child: Text(
                                  'Change Photo',
                                  style: TextStyle(
                                    fontSize: 12,
                                    fontWeight: FontWeight.w600,
                                    color: AppTheme.cobalt(context),
                                    decoration: TextDecoration.underline,
                                  ),
                                ),
                              ),
                              const SizedBox(width: 16),
                              InkWell(
                                onTap: () {
                                  setState(() {
                                    _passportImageFile = null;
                                    _passportPhotoBase64 = null;
                                  });
                                },
                                child: Text(
                                  'Remove',
                                  style: TextStyle(
                                    fontSize: 12,
                                    fontWeight: FontWeight.w600,
                                    color: AppTheme.dangerInk(context),
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              )
            else
              InkWell(
                onTap: _showImagePickerSheet,
                borderRadius: BorderRadius.circular(12),
                child: Container(
                  width: double.infinity,
                  padding: const EdgeInsets.symmetric(vertical: 20, horizontal: 16),
                  decoration: BoxDecoration(
                    color: AppTheme.elevatedSurfaceColor(context),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(
                      color: AppTheme.hairlineBorder(context),
                      style: BorderStyle.solid,
                    ),
                  ),
                  child: Column(
                    children: [
                      Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: AppTheme.softTint(context, AppTheme.brandCobalt),
                          shape: BoxShape.circle,
                        ),
                        child: Icon(
                          Icons.add_a_photo_outlined,
                          size: 28,
                          color: AppTheme.cobalt(context),
                        ),
                      ),
                      const SizedBox(height: 10),
                      Text(
                        'Tap to Upload Passport Photo',
                        style: TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w700,
                          color: AppTheme.inkPrimary(context),
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        'Take a photo or choose from gallery (JPG or PNG)',
                        style: TextStyle(
                          fontSize: 11,
                          color: AppTheme.inkSecondary(context),
                        ),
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

  @override
  void dispose() {
    _signatureController.dispose();
    _reasonController.dispose();
    super.dispose();
  }

  Future<void> _handleApprove(
    String leaseId, {
    required bool hasLegalDoc,
    required String tenantName,
  }) async {
    if (_passportPhotoBase64 == null) {
      setState(() => _errorMessage = 'Please upload your passport photograph before signing the agreement.');
      return;
    }
    if (hasLegalDoc) {
      if (_signedDocUrl == null || _signedDocUrl!.isEmpty) {
        setState(() => _errorMessage = 'Please open and sign the agreement document before approving.');
        return;
      }
    } else if (_signatureController.text.trim().isEmpty) {
      setState(() => _errorMessage = 'Please type your name to sign the agreement.');
      return;
    }
    setState(() {
      _isSubmitting = true;
      _errorMessage = null;
    });

    try {
      final repo = ref.read(tenantRepositoryProvider);
      await repo.approveLease(
        leaseId,
        hasLegalDoc ? tenantName : _signatureController.text.trim(),
        passportPhotoUrl: _passportPhotoBase64,
        signedDocUrl: _signedDocUrl,
      );
      
      // Refresh the home notifier state to trigger router redirect back to '/'
      await ref.read(homeStateProvider.notifier).refresh();
    } catch (e) {
      if (mounted) {
        setState(() {
          _isSubmitting = false;
          _errorMessage = e.toString().replaceFirst('Exception: ', '');
        });
      }
    }
  }

  Future<void> _handleReject(String leaseId) async {
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Reject Lease Agreement'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'Please provide a brief reason for rejecting the lease agreement terms. This will be shared with the manager.',
              style: TextStyle(fontSize: 13, color: AppTheme.inkSecondary(ctx)),
            ),
            const SizedBox(height: 16),
            TextField(
              controller: _reasonController,
              decoration: const InputDecoration(
                hintText: 'e.g. Rent amount is incorrect...',
                border: OutlineInputBorder(),
              ),
              maxLines: 3,
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () {
              _reasonController.clear();
              Navigator.pop(ctx);
            },
            child: const Text('Cancel'),
          ),
          ElevatedButton(
            onPressed: () async {
              final reason = _reasonController.text.trim();
              if (reason.isEmpty) {
                return;
              }
              Navigator.pop(ctx);
              setState(() {
                _isSubmitting = true;
                _errorMessage = null;
              });

              try {
                final repo = ref.read(tenantRepositoryProvider);
                await repo.rejectLease(leaseId, reason);
                
                // Refresh homeState to trigger router redirect or show REJECTED state
                await ref.read(homeStateProvider.notifier).refresh();
              } catch (e) {
                if (mounted) {
                  setState(() {
                    _isSubmitting = false;
                    _errorMessage = e.toString().replaceFirst('Exception: ', '');
                  });
                }
              }
            },
            style: ElevatedButton.styleFrom(
              backgroundColor: Colors.red,
              minimumSize: const Size(100, 45),
            ),
            child: const Text('Reject'),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final tenantState = ref.watch(homeStateProvider);
    
    return Scaffold(
      appBar: AppBar(
        title: const Text('Lease Agreement'),
        actions: [
          IconButton(
            icon: const Icon(Icons.logout),
            tooltip: 'Log Out',
            onPressed: () async {
              await ref.read(authStateProvider.notifier).logout();
            },
          ),
        ],
      ),
      body: tenantState.when(
        loading: () => const Center(child: AppLoadingIndicator()),
        error: (err, stack) => Center(
          child: Padding(
            padding: const EdgeInsets.all(24.0),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                const Icon(Icons.error_outline, color: Colors.red, size: 48),
                const SizedBox(height: 16),
                Text('Failed to load profile: $err'),
                const SizedBox(height: 16),
                ElevatedButton(
                  onPressed: () => ref.read(homeStateProvider.notifier).refresh(),
                  child: const Text('Retry'),
                ),
              ],
            ),
          ),
        ),
        data: (tenant) {
          final activeLease = tenant?.leases?.isNotEmpty == true ? tenant!.leases!.first : null;
          if (activeLease == null) {
            return const Center(
              child: Text('No lease agreement found for your account.'),
            );
          }

          final isRejected = activeLease.status == 'REJECTED';
          final agreementText = activeLease.agreementText ?? 'No agreement text provided.';

          return SafeArea(
            child: Form(
              key: _formKey,
              child: SingleChildScrollView(
                physics: const BouncingScrollPhysics(),
                padding: const EdgeInsets.all(16.0),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (isRejected) ...[
                      Card(
                        color: AppTheme.statusBg(context, AppTheme.dangerColor),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(12),
                          side: BorderSide(color: AppTheme.statusBorder(context, AppTheme.dangerColor)),
                        ),
                        child: Padding(
                          padding: const EdgeInsets.all(16.0),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                children: [
                                  Icon(Icons.warning_amber_rounded, color: AppTheme.dangerInk(context)),
                                  const SizedBox(width: 8),
                                  Text(
                                    'Lease Agreement Rejected',
                                    style: TextStyle(
                                      color: AppTheme.dangerInk(context),
                                      fontWeight: FontWeight.bold,
                                      fontSize: 15,
                                    ),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 8),
                              Text(
                                'You rejected the agreement. Your feedback was: "${activeLease.rejectionReason ?? 'None'}"',
                                style: TextStyle(color: AppTheme.inkPrimary(context), fontSize: 13),
                              ),
                              const SizedBox(height: 8),
                              Text(
                                'Waiting for the property manager to modify terms and resubmit a new lease draft.',
                                style: TextStyle(color: AppTheme.inkSecondary(context), fontSize: 13, fontWeight: FontWeight.w500),
                              ),
                            ],
                          ),
                        ),
                      ),
                      const SizedBox(height: 16),
                    ],
                    _buildLeasePreview(activeLease, agreementText),
                    const SizedBox(height: 16),
                    Card(
                      elevation: 0,
                      color: AppTheme.surfaceColor(context),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(16),
                        side: BorderSide(color: AppTheme.hairlineBorder(context)),
                      ),
                      child: Padding(
                        padding: const EdgeInsets.all(16.0),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        'MANAGER (WITNESS)',
                                        style: TextStyle(
                                          fontSize: 9,
                                          fontWeight: FontWeight.bold,
                                          color: AppTheme.inkSecondary(context),
                                        ),
                                      ),
                                      const SizedBox(height: 6),
                                      if (activeLease.managerSignature != null &&
                                          activeLease.managerSignature!.isNotEmpty)
                                        Text(
                                          activeLease.managerSignature!,
                                          style: TextStyle(
                                            fontFamily: 'Caveat',
                                            fontSize: 20,
                                            fontStyle: FontStyle.italic,
                                            color: AppTheme.cobalt(context),
                                            fontWeight: FontWeight.w500,
                                          ),
                                        )
                                      else
                                        Text(
                                          'Not Signed',
                                          style: TextStyle(
                                            fontSize: 12,
                                            fontStyle: FontStyle.italic,
                                            color: AppTheme.inkSecondary(context),
                                          ),
                                        ),
                                    ],
                                  ),
                                ),
                                Container(
                                  width: 1,
                                  height: 40,
                                  color: AppTheme.hairlineBorder(context),
                                  margin: const EdgeInsets.symmetric(horizontal: 12),
                                ),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        'LANDLORD',
                                        style: TextStyle(
                                          fontSize: 9,
                                          fontWeight: FontWeight.bold,
                                          color: AppTheme.inkSecondary(context),
                                        ),
                                      ),
                                      const SizedBox(height: 6),
                                      if (activeLease.landlordSignature != null &&
                                          activeLease.landlordSignature!.trim().isNotEmpty)
                                        (activeLease.landlordSignature!.startsWith('http') ||
                                                activeLease.landlordSignature!.startsWith('data:'))
                                            ? Text(
                                                'Signed on Document',
                                                style: TextStyle(
                                                  fontSize: 12,
                                                  fontWeight: FontWeight.w600,
                                                  color: AppTheme.successInk(context),
                                                ),
                                              )
                                            : Text(
                                                activeLease.landlordSignature!,
                                                style: TextStyle(
                                                  fontFamily: 'Caveat',
                                                  fontSize: 20,
                                                  fontStyle: FontStyle.italic,
                                                  color: AppTheme.cobalt(context),
                                                  fontWeight: FontWeight.w500,
                                                ),
                                              )
                                      else if (activeLease.landlordSignedAt != null)
                                        Text(
                                          'Signed',
                                          style: TextStyle(
                                            fontSize: 12,
                                            fontWeight: FontWeight.w600,
                                            color: AppTheme.successInk(context),
                                          ),
                                        )
                                      else
                                        Text(
                                          'Pending Landlord Signature',
                                          style: TextStyle(
                                            fontSize: 12,
                                            fontStyle: FontStyle.italic,
                                            color: AppTheme.inkSecondary(context),
                                          ),
                                        ),
                                    ],
                                  ),
                                ),
                              ],
                            ),
                            Divider(height: 24, color: AppTheme.hairlineBorder(context)),
                            Text(
                              'TENANT',
                              style: TextStyle(
                                fontSize: 9,
                                fontWeight: FontWeight.bold,
                                color: AppTheme.inkSecondary(context),
                              ),
                            ),
                            const SizedBox(height: 6),
                            if (activeLease.signatureUrl != null &&
                                activeLease.signatureUrl!.isNotEmpty)
                              Text(
                                activeLease.signatureUrl!,
                                style: TextStyle(
                                  fontFamily: 'Caveat',
                                  fontSize: 22,
                                  fontStyle: FontStyle.italic,
                                  color: AppTheme.cobalt(context),
                                  fontWeight: FontWeight.w500,
                                ),
                              )
                            else
                              Text(
                                'Pending Signature',
                                style: TextStyle(
                                  fontSize: 12,
                                  fontStyle: FontStyle.italic,
                                  color: AppTheme.inkSecondary(context),
                                ),
                              ),
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(height: 16),
                    if (!isRejected) ...[
                      _buildPassportUploadCard(),
                      const SizedBox(height: 16),
                      if (_errorMessage != null) ...[
                        Container(
                          padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 12),
                          decoration: BoxDecoration(
                            color: AppTheme.statusBg(context, AppTheme.dangerColor),
                            borderRadius: BorderRadius.circular(8),
                            border: Border.all(color: AppTheme.statusBorder(context, AppTheme.dangerColor)),
                          ),
                          child: Row(
                            children: [
                              Icon(Icons.error_outline, color: AppTheme.dangerInk(context), size: 18),
                              const SizedBox(width: 8),
                              Expanded(
                                child: Text(
                                  _errorMessage!,
                                  style: TextStyle(color: AppTheme.dangerInk(context), fontSize: 12),
                                ),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(height: 12),
                      ],
                      if (activeLease.legalDocUrl == null ||
                          activeLease.legalDocUrl!.isEmpty) ...[
                        Card(
                          elevation: 0,
                          color: AppTheme.surfaceColor(context),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(16),
                            side: BorderSide(color: AppTheme.hairlineBorder(context)),
                          ),
                          child: Padding(
                            padding: const EdgeInsets.all(16.0),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  'Type Full Name to Sign Digitally',
                                  style: TextStyle(
                                    fontSize: 12,
                                    fontWeight: FontWeight.bold,
                                    color: AppTheme.inkSecondary(context),
                                  ),
                                ),
                                const SizedBox(height: 8),
                                TextFormField(
                                  controller: _signatureController,
                                  decoration: const InputDecoration(
                                    hintText: 'Type your name exactly...',
                                    border: OutlineInputBorder(),
                                    isDense: true,
                                  ),
                                  onChanged: (val) => setState(() {}),
                                ),
                                if (_signatureController.text.isNotEmpty) ...[
                                  const SizedBox(height: 12),
                                  Container(
                                    width: double.infinity,
                                    padding: const EdgeInsets.all(12),
                                    decoration: BoxDecoration(
                                      color: AppTheme.elevatedSurfaceColor(context),
                                      borderRadius: BorderRadius.circular(8),
                                      border: Border.all(color: AppTheme.hairlineBorder(context)),
                                    ),
                                    alignment: Alignment.center,
                                    child: Text(
                                      _signatureController.text,
                                      style: TextStyle(
                                        fontFamily: 'Caveat',
                                        fontSize: 22,
                                        fontStyle: FontStyle.italic,
                                        color: AppTheme.cobalt(context),
                                        fontWeight: FontWeight.w500,
                                      ),
                                    ),
                                  ),
                                ],
                              ],
                            ),
                          ),
                        ),
                        const SizedBox(height: 16),
                      ],
                      Builder(
                        builder: (context) {
                          final hasLegalDoc = activeLease.legalDocUrl != null &&
                              activeLease.legalDocUrl!.isNotEmpty;
                          final isAgreementSigned = hasLegalDoc
                              ? (_signedDocUrl != null && _signedDocUrl!.isNotEmpty)
                              : _signatureController.text.trim().isNotEmpty;
                          final isPassportUploaded = _passportPhotoBase64 != null &&
                              _passportPhotoBase64!.isNotEmpty;
                          final canApprove = !_isSubmitting &&
                              isAgreementSigned &&
                              isPassportUploaded;

                          return Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              if (!canApprove && !_isSubmitting) ...[
                                Container(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 12,
                                    vertical: 10,
                                  ),
                                  decoration: BoxDecoration(
                                    color: AppTheme.elevatedSurfaceColor(context),
                                    borderRadius: BorderRadius.circular(10),
                                    border: Border.all(
                                      color: AppTheme.hairlineBorder(context),
                                    ),
                                  ),
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        'Complete before approving:',
                                        style: TextStyle(
                                          fontSize: 11,
                                          fontWeight: FontWeight.w700,
                                          color: AppTheme.inkSecondary(context),
                                        ),
                                      ),
                                      const SizedBox(height: 4),
                                      Row(
                                        children: [
                                          Icon(
                                            isAgreementSigned
                                                ? Icons.check_circle
                                                : Icons.radio_button_unchecked,
                                            size: 14,
                                            color: isAgreementSigned
                                                ? AppTheme.successInk(context)
                                                : AppTheme.inkSecondary(context),
                                          ),
                                          const SizedBox(width: 6),
                                          Text(
                                            hasLegalDoc
                                                ? 'Open, sign & save the agreement document'
                                                : 'Type your full name to sign digitally',
                                            style: TextStyle(
                                              fontSize: 11,
                                              color: isAgreementSigned
                                                  ? AppTheme.successInk(context)
                                                  : AppTheme.inkSecondary(context),
                                            ),
                                          ),
                                        ],
                                      ),
                                      const SizedBox(height: 3),
                                      Row(
                                        children: [
                                          Icon(
                                            isPassportUploaded
                                                ? Icons.check_circle
                                                : Icons.radio_button_unchecked,
                                            size: 14,
                                            color: isPassportUploaded
                                                ? AppTheme.successInk(context)
                                                : AppTheme.inkSecondary(context),
                                          ),
                                          const SizedBox(width: 6),
                                          Text(
                                            'Upload passport photograph',
                                            style: TextStyle(
                                              fontSize: 11,
                                              color: isPassportUploaded
                                                  ? AppTheme.successInk(context)
                                                  : AppTheme.inkSecondary(context),
                                            ),
                                          ),
                                        ],
                                      ),
                                    ],
                                  ),
                                ),
                                const SizedBox(height: 12),
                              ],
                              Row(
                                children: [
                                  Expanded(
                                    child: OutlinedButton(
                                      onPressed: _isSubmitting
                                          ? null
                                          : () => _handleReject(activeLease.id),
                                      style: OutlinedButton.styleFrom(
                                        side: BorderSide(color: AppTheme.dangerInk(context)),
                                        foregroundColor: AppTheme.dangerInk(context),
                                        minimumSize: const Size.fromHeight(56),
                                        shape: RoundedRectangleBorder(
                                          borderRadius: BorderRadius.circular(12),
                                        ),
                                      ),
                                      child: const Text('Reject terms'),
                                    ),
                                  ),
                                  const SizedBox(width: 12),
                                  Expanded(
                                    child: ElevatedButton(
                                      onPressed: canApprove
                                          ? () => _handleApprove(
                                                activeLease.id,
                                                hasLegalDoc: hasLegalDoc,
                                                tenantName:
                                                    tenant?.name ?? 'Tenant',
                                              )
                                          : null,
                                      style: ElevatedButton.styleFrom(
                                        minimumSize: const Size.fromHeight(56),
                                        shape: RoundedRectangleBorder(
                                          borderRadius: BorderRadius.circular(12),
                                        ),
                                      ),
                                      child: _isSubmitting
                                          ? const SizedBox(
                                              height: 24,
                                              width: 24,
                                              child: CircularProgressIndicator(
                                                color: Colors.white,
                                                strokeWidth: 2,
                                              ),
                                            )
                                          : const Text('Approve & Sign'),
                                    ),
                                  ),
                                ],
                              ),
                            ],
                          );
                        },
                      ),
                      const SizedBox(height: 24),
                    ],
                  ],
                ),
              ),
            ),
          );
        },
      ),
    );
  }
}
