import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';
import 'package:intl/intl.dart';
import '../../features/tenants/data/tenants_repository.dart';
import '../../features/tenants/presentation/tenants_notifier.dart';
import '../../features/properties/data/properties_repository.dart';
import '../../features/properties/domain/property_model.dart';
import '../../features/auth/presentation/auth_notifier.dart';
import '../services/lifecycle_service.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';

class CreateLeaseBottomSheet extends ConsumerStatefulWidget {
  final String tenantId;
  final String tenantName;

  const CreateLeaseBottomSheet({
    super.key,
    required this.tenantId,
    required this.tenantName,
  });

  @override
  ConsumerState<CreateLeaseBottomSheet> createState() => _CreateLeaseBottomSheetState();
}

class _CreateLeaseBottomSheetState extends ConsumerState<CreateLeaseBottomSheet> {
  final _formKey = GlobalKey<FormState>();
  final _picker = ImagePicker();
  int _selectedMode = 0; // 0 = Draft Terms (Free), 1 = Request Legal Drafting (10% Fee)
  String? _selectedPropertyId;
  String? _selectedUnitId;
  DateTime? _startDate = DateTime.now();
  DateTime? _endDate = DateTime.now().add(const Duration(days: 365));
  final _rentController = TextEditingController();
  final _agreementTextController = TextEditingController();
  final _tenantAddressController = TextEditingController(text: 'Assigned Unit');
  final _landlordNameController = TextEditingController();
  final _landlordAddressController = TextEditingController();
  final _landlordOccupationController = TextEditingController();
  final _peculiarClausesController = TextEditingController();
  final _managerSignatureController = TextEditingController();
  final _managerAddressController = TextEditingController();
  final _managerOccupationController = TextEditingController();
  final _paymentReferenceController = TextEditingController();
  String? _attachedDocBase64;
  String? _attachedDocFileName;
  String? _propertyMasterDocUrl;
  String? _managerSignatureUrl;
  String? _managerSignatureFileName;
  bool _uploadingSignature = false;
  String? _proofUrl;
  String? _proofFileName;
  bool _uploadingProof = false;
  String _legalBankName = 'Providus Bank';
  String _legalAccountNumber = '0100293847';
  String _legalAccountName = 'PropertyStack Legal Escrow';
  bool _isLoading = false;
  String? _submitError;
  List<PropertyModel> _properties = [];
  List<UnitModel> _units = [];
  bool _fetchingProperties = true;

  @override
  void initState() {
    super.initState();
    _loadProperties();
  }

  @override
  void dispose() {
    _rentController.dispose();
    _agreementTextController.dispose();
    _tenantAddressController.dispose();
    _landlordNameController.dispose();
    _landlordAddressController.dispose();
    _landlordOccupationController.dispose();
    _peculiarClausesController.dispose();
    _managerSignatureController.dispose();
    _managerAddressController.dispose();
    _managerOccupationController.dispose();
    _paymentReferenceController.dispose();
    super.dispose();
  }

  Future<void> _loadProperties() async {
    try {
      final user = ref.read(authStateProvider).valueOrNull;
      final workspaceId = ref.read(activeWorkspaceIdProvider);
      if (user == null || workspaceId == null) {
        if (mounted) setState(() => _fetchingProperties = false);
        return;
      }

      final props = await ref
          .read(propertiesRepositoryProvider)
          .getProperties(workspaceId);

      if (_hasPropertyManagerRole(user, workspaceId)) {
        try {
          final config = await ref
              .read(tenantsRepositoryProvider)
              .getLegalDraftingConfig(workspaceId);
          if (mounted) {
            setState(() {
              _legalBankName =
                  (config['bankName'] as String?) ?? _legalBankName;
              _legalAccountNumber =
                  (config['accountNumber'] as String?) ?? _legalAccountNumber;
              _legalAccountName =
                  (config['accountName'] as String?) ?? _legalAccountName;
            });
          }
        } catch (e) {
          debugPrint('[CreateLeaseBottomSheet] Config load fallback: $e');
        }
      }

      if (mounted) {
        setState(() {
          _properties = props;
          _fetchingProperties = false;
          if (_managerSignatureController.text.isEmpty) {
            _managerSignatureController.text = user.name ?? 'Authorized Manager';
          }
          if (_managerAddressController.text.isEmpty && user.address != null) {
            _managerAddressController.text = user.address!;
          }
          if (_managerOccupationController.text.isEmpty && user.occupation != null) {
            _managerOccupationController.text = user.occupation!;
          }
          if (_managerSignatureUrl == null &&
              user.signatureUrl != null &&
              user.signatureUrl!.trim().isNotEmpty) {
            _managerSignatureUrl = user.signatureUrl!.trim();
            _managerSignatureFileName = 'Saved Signature On File';
          }
        });
      }
    } catch (e) {
      debugPrint('[CreateLeaseBottomSheet] Failed to load properties: $e');
      if (mounted) {
        setState(() => _fetchingProperties = false);
      }
    }
  }

  /// Parses the rent input, tolerating thousand separators such as "1,500,000".
  double? get _parsedRent =>
      double.tryParse(_rentController.text.replaceAll(RegExp(r'[,\s]'), ''));

  /// Mirrors the API: 10% of yearly rent, rounded to the nearest kobo.
  double get _legalFee => ((_parsedRent ?? 0) * 10).round() / 100;

  /// Legal drafting is restricted to property managers of the active workspace.
  bool _hasPropertyManagerRole(dynamic user, String? workspaceId) {
    if (user == null || workspaceId == null) return false;
    return user.workspaces.any(
      (m) => m.workspaceId == workspaceId && m.role == 'PROPERTY_MANAGER',
    );
  }

  void _onPropertySelected(String? propId) {
    setState(() {
      _selectedPropertyId = propId;
      _selectedUnitId = null;
      _units = [];
    });

    if (propId != null) {
      final matches = _properties.where((p) => p.id == propId);
      final prop = matches.isNotEmpty ? matches.first : null;
      if (prop != null) {
        setState(() {
          _units = prop.units.where((u) => u.status == 'VACANT').toList();
          _propertyMasterDocUrl = prop.agreementDocUrl;
        });
        final ownerName = prop.ownerName?.trim();
        if (ownerName != null && ownerName.isNotEmpty) {
          _landlordNameController.text = ownerName;
        }
        final ownerAddr = prop.ownerAddress?.trim();
        if (ownerAddr != null && ownerAddr.isNotEmpty) {
          _landlordAddressController.text = ownerAddr;
        }
        final ownerOcc = prop.ownerOccupation?.trim();
        if (ownerOcc != null && ownerOcc.isNotEmpty) {
          _landlordOccupationController.text = ownerOcc;
        }
        if (_agreementTextController.text.trim().isEmpty) {
          _agreementTextController.text =
              'Standard Tenancy Agreement for ${prop.name}.\n\n'
              '1. Rent is payable yearly as stated.\n'
              '2. The tenant agrees to keep the premises in good condition.\n'
              '3. Subletting without written permission is prohibited.\n'
              '4. Both parties agree to standard statutory notice periods prior to lease termination.';
        }
      }
    }
  }

  Future<void> _pickAgreementDocument(ImageSource source) async {
    try {
      final XFile? file = await LifecycleService.wrapSystemPicker(
        () => _picker.pickImage(
          source: source,
          maxWidth: 1600,
          maxHeight: 1600,
          imageQuality: 85,
        ),
      );
      if (file != null) {
        final bytes = await file.readAsBytes();
        setState(() {
          _attachedDocBase64 = 'data:image/jpeg;base64,${base64Encode(bytes)}';
          _attachedDocFileName = file.name;
        });
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to pick document: $e')),
        );
      }
    }
  }

  Future<void> _pickAndUploadImage({
    required ImageSource source,
    required String errorLabel,
    required ValueChanged<bool> setUploading,
    required void Function(String url, String fileName) onSuccess,
  }) async {
    try {
      final XFile? file = await LifecycleService.wrapSystemPicker(
        () => _picker.pickImage(
          source: source,
          maxWidth: 1600,
          maxHeight: 1600,
          imageQuality: 85,
        ),
      );
      if (file == null) return;
      if (mounted) setState(() => setUploading(true));
      final bytes = await file.readAsBytes();
      final lowerName = file.name.toLowerCase();
      final isPng = lowerName.endsWith('.png');
      final contentType = isPng ? 'image/png' : 'image/jpeg';
      final safeName = (lowerName.endsWith('.png') ||
              lowerName.endsWith('.jpg') ||
              lowerName.endsWith('.jpeg'))
          ? file.name
          : '${file.name}.jpg';

      final publicUrl = await ref
          .read(tenantsRepositoryProvider)
          .uploadImageToStorage(
            bytes: bytes,
            fileName: safeName,
            contentType: contentType,
          );

      if (mounted) {
        setState(() {
          onSuccess(publicUrl, file.name);
          setUploading(false);
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() => setUploading(false));
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to upload $errorLabel: $e')),
        );
      }
    }
  }

  Future<void> _pickProofDocument(ImageSource source) => _pickAndUploadImage(
        source: source,
        errorLabel: 'proof receipt',
        setUploading: (v) => _uploadingProof = v,
        onSuccess: (url, name) {
          _proofUrl = url;
          _proofFileName = name;
        },
      );

  Future<void> _pickSignatureImage(ImageSource source) => _pickAndUploadImage(
        source: source,
        errorLabel: 'signature',
        setUploading: (v) => _uploadingSignature = v,
        onSuccess: (url, name) {
          _managerSignatureUrl = url;
          _managerSignatureFileName = name;
        },
      );

  Future<void> _submitLease() async {
    if (!_formKey.currentState!.validate() || _selectedPropertyId == null || _startDate == null) {
      final msg = _selectedPropertyId == null
          ? 'Please select a property.'
          : _startDate == null
              ? 'Please select a start date.'
              : 'Please fill all required fields.';
      setState(() => _submitError = msg);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(msg), behavior: SnackBarBehavior.floating),
      );
      return;
    }

    if (_endDate != null && !_endDate!.isAfter(_startDate!)) {
      const msg = 'End date must be after the start date.';
      setState(() => _submitError = msg);
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text(msg), behavior: SnackBarBehavior.floating),
      );
      return;
    }

    final user = ref.read(authStateProvider).valueOrNull;
    final workspaceId = ref.read(activeWorkspaceIdProvider);
    final canRequestLegalDraft = _hasPropertyManagerRole(user, workspaceId);
    final effectiveMode = canRequestLegalDraft ? _selectedMode : 0;

    if (_selectedMode == 1 && !canRequestLegalDraft) {
      const msg = 'Only property managers can request legal drafting.';
      setState(() => _submitError = msg);
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text(msg), behavior: SnackBarBehavior.floating),
      );
      return;
    }

    if (effectiveMode == 1 && _managerSignatureUrl == null) {
      const msg = 'Please upload your signature image as the landlord\'s witness.';
      setState(() => _submitError = msg);
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text(msg), behavior: SnackBarBehavior.floating),
      );
      return;
    }

    if (effectiveMode == 1 && _proofUrl == null) {
      const msg = 'Please attach proof of payment for the legal drafting service.';
      setState(() => _submitError = msg);
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text(msg), behavior: SnackBarBehavior.floating),
      );
      return;
    }

    setState(() {
      _isLoading = true;
      _submitError = null;
    });

    try {
      if (user == null) {
        setState(() => _submitError = 'User session not found. Please log in again.');
        return;
      }

      if (workspaceId == null) {
        setState(() => _submitError = 'No manager workspace found.');
        return;
      }

      final rent = _parsedRent ?? 0.0;

      if (effectiveMode == 1) {
        // Request Legal Department Drafting
        await ref.read(tenantsRepositoryProvider).requestLegalLease(
              workspaceId,
              widget.tenantId,
              propertyId: _selectedPropertyId!,
              unitId: _selectedUnitId,
              startDate: DateFormat('yyyy-MM-dd').format(_startDate!),
              endDate: _endDate != null ? DateFormat('yyyy-MM-dd').format(_endDate!) : null,
              yearlyRent: rent,
              managerSignature: _managerSignatureController.text.trim().isNotEmpty
                  ? _managerSignatureController.text.trim()
                  : (user.name ?? 'Property Manager'),
              tenantName: widget.tenantName,
              tenantAddress: _tenantAddressController.text.trim().isNotEmpty
                  ? _tenantAddressController.text.trim()
                  : 'Assigned Unit',
              landlordName: _landlordNameController.text.trim().isNotEmpty
                  ? _landlordNameController.text.trim()
                  : (user.name ?? 'Property Manager'),
              landlordAddress: _landlordAddressController.text.trim().isNotEmpty
                  ? _landlordAddressController.text.trim()
                  : 'Property Management Office',
              landlordOccupation: _landlordOccupationController.text.trim(),
              managerAddress: _managerAddressController.text.trim(),
              managerOccupation: _managerOccupationController.text.trim(),
              managerSignatureUrl: _managerSignatureUrl,
              peculiarClauses: _peculiarClausesController.text.trim(),
              proofUrl: _proofUrl!,
              paymentReference: _paymentReferenceController.text.trim(),
            );

        if (_managerSignatureUrl != null && _managerSignatureUrl != user.signatureUrl) {
          ref.read(authStateProvider.notifier).setUser(
                user.copyWith(signatureUrl: _managerSignatureUrl),
              );
        }

        ref.invalidate(tenantsProvider);

        if (mounted) {
          final messenger = ScaffoldMessenger.of(context);
          Navigator.pop(context, true);
          messenger.showSnackBar(
            SnackBar(
              content: Text('Legal drafting request submitted for ${widget.tenantName}! Verification pending.'),
              backgroundColor: AppTheme.brandCobalt,
              behavior: SnackBarBehavior.floating,
            ),
          );
        }
      } else {
        // Direct Lease Agreement Creation
        await ref.read(tenantsRepositoryProvider).createLease(
              workspaceId,
              widget.tenantId,
              propertyId: _selectedPropertyId!,
              unitId: _selectedUnitId,
              startDate: DateFormat('yyyy-MM-dd').format(_startDate!),
              endDate: _endDate != null ? DateFormat('yyyy-MM-dd').format(_endDate!) : null,
              yearlyRent: rent,
              agreementText: _agreementTextController.text.trim(),
              legalDocUrl: _attachedDocBase64 ?? _propertyMasterDocUrl,
            );

        if (_managerSignatureUrl != null && _managerSignatureUrl != user.signatureUrl) {
          ref.read(authStateProvider.notifier).setUser(
                user.copyWith(signatureUrl: _managerSignatureUrl),
              );
        }

        ref.invalidate(tenantsProvider);

        if (mounted) {
          final messenger = ScaffoldMessenger.of(context);
          Navigator.pop(context, true);
          messenger.showSnackBar(
            SnackBar(
              content: Text('Lease agreement created for ${widget.tenantName}!'),
              behavior: SnackBarBehavior.floating,
            ),
          );
        }
      }
    } catch (e) {
      if (mounted) {
        final cleanError = e.toString().replaceFirst('Exception: ', '');
        setState(() => _submitError = cleanError);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Failed: $cleanError'),
            backgroundColor: const Color(0xFFDC2626),
            behavior: SnackBarBehavior.floating,
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final authUser = ref.watch(authStateProvider).valueOrNull;
    final activeWorkspaceId = ref.watch(activeWorkspaceIdProvider);
    final canRequestLegalDraft = _hasPropertyManagerRole(authUser, activeWorkspaceId);
    final effectiveMode = canRequestLegalDraft ? _selectedMode : 0;

    return Container(
      padding: EdgeInsets.only(
        top: 24,
        left: 24,
        right: 24,
        bottom: MediaQuery.of(context).viewInsets.bottom + 24,
      ),
      decoration: BoxDecoration(
        color: AppTheme.surfaceColor(context),
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      ),
      child: SingleChildScrollView(
        child: Form(
          key: _formKey,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Expanded(
                    child: Text(
                      'Assign Lease to ${widget.tenantName}',
                      style: TextStyle(
                        fontSize: 18,
                        fontWeight: FontWeight.bold,
                        color: AppTheme.inkPrimary(context),
                      ),
                    ),
                  ),
                  IconButton(
                    icon: Icon(Icons.close, color: AppTheme.inkSecondary(context)),
                    onPressed: () => Navigator.pop(context),
                  ),
                ],
              ),
              const SizedBox(height: 12),

              // Mode Selector (Draft Terms vs Request Legal Drafting)
              if (canRequestLegalDraft) ...[
                Container(
                  decoration: BoxDecoration(
                    color: AppTheme.elevatedSurfaceColor(context),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  padding: const EdgeInsets.all(4),
                  child: Row(
                    children: [
                      Expanded(
                        child: GestureDetector(
                          onTap: () => setState(() => _selectedMode = 0),
                          child: Container(
                            padding: const EdgeInsets.symmetric(vertical: 9),
                            decoration: BoxDecoration(
                              color: effectiveMode == 0
                                  ? AppTheme.surfaceColor(context)
                                  : Colors.transparent,
                              borderRadius: BorderRadius.circular(9),
                              boxShadow: effectiveMode == 0
                                  ? AppTheme.cardShadow(context)
                                  : null,
                            ),
                            alignment: Alignment.center,
                            child: Text(
                              'Draft Terms (Free)',
                              style: TextStyle(
                                fontSize: 12,
                                fontWeight: effectiveMode == 0 ? FontWeight.w700 : FontWeight.w500,
                                color: effectiveMode == 0
                                    ? AppTheme.inkPrimary(context)
                                    : AppTheme.inkSecondary(context),
                              ),
                            ),
                          ),
                        ),
                      ),
                      Expanded(
                        child: GestureDetector(
                          onTap: () => setState(() => _selectedMode = 1),
                          child: Container(
                            padding: const EdgeInsets.symmetric(vertical: 9),
                            decoration: BoxDecoration(
                              color: effectiveMode == 1
                                  ? AppTheme.surfaceColor(context)
                                  : Colors.transparent,
                              borderRadius: BorderRadius.circular(9),
                              boxShadow: effectiveMode == 1
                                  ? AppTheme.cardShadow(context)
                                  : null,
                            ),
                            alignment: Alignment.center,
                            child: Text(
                              'Request Legal Draft',
                              style: TextStyle(
                                fontSize: 12,
                                fontWeight: effectiveMode == 1 ? FontWeight.w700 : FontWeight.w500,
                                color: effectiveMode == 1
                                    ? AppTheme.cobalt(context)
                                    : AppTheme.inkSecondary(context),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 16),
              ],

              // Property Selector
              if (_fetchingProperties)
                const CircularProgressIndicator()
              else
                DropdownButtonFormField<String>(
                  initialValue: _selectedPropertyId,
                  dropdownColor: AppTheme.surfaceColor(context),
                  decoration: const InputDecoration(
                    labelText: 'Select Property *',
                    border: OutlineInputBorder(),
                  ),
                  items: _properties.map<DropdownMenuItem<String>>((p) {
                    return DropdownMenuItem<String>(
                      value: p.id,
                      child: Text(p.name),
                    );
                  }).toList(),
                  onChanged: _onPropertySelected,
                  validator: (v) => v == null ? 'Property is required' : null,
                ),
              const SizedBox(height: 16),

              // Unit Selector (Optional)
              if (_units.isNotEmpty) ...[
                DropdownButtonFormField<String>(
                  initialValue: _selectedUnitId,
                  dropdownColor: AppTheme.surfaceColor(context),
                  decoration: const InputDecoration(
                    labelText: 'Select Unit (Optional)',
                    border: OutlineInputBorder(),
                  ),
                  items: _units.map<DropdownMenuItem<String>>((u) {
                    return DropdownMenuItem<String>(
                      value: u.id,
                      child: Text('Unit ${u.unitNumber} (${u.type})'),
                    );
                  }).toList(),
                  onChanged: (v) => setState(() => _selectedUnitId = v),
                ),
                const SizedBox(height: 16),
              ],

              // Yearly Rent
              TextFormField(
                controller: _rentController,
                keyboardType: TextInputType.number,
                decoration: const InputDecoration(
                  labelText: 'Yearly Rent (₦) *',
                  prefixText: '₦ ',
                  border: OutlineInputBorder(),
                ),
                onChanged: (_) => setState(() {}),
                validator: (v) {
                  if (v == null || v.trim().isEmpty) return 'Rent amount is required';
                  final rent = _parsedRent;
                  if (rent == null || rent <= 0) return 'Enter a valid rent amount greater than 0';
                  return null;
                },
              ),
              const SizedBox(height: 16),

              // Start & End Date Selectors
              Row(
                children: [
                  Expanded(
                    child: ListTile(
                      contentPadding: EdgeInsets.zero,
                      title: const Text('Start Date', style: TextStyle(fontSize: 12)),
                      subtitle: Text(
                        _startDate != null
                            ? DateFormat('MMM dd, yyyy').format(_startDate!)
                            : 'Select Date',
                        style: const TextStyle(fontWeight: FontWeight.bold),
                      ),
                      trailing: const Icon(Icons.calendar_today, size: 18),
                      onTap: () async {
                        final picked = await showDatePicker(
                          context: context,
                          initialDate: _startDate ?? DateTime.now(),
                          firstDate: DateTime(2020),
                          lastDate: DateTime(2030),
                        );
                        if (picked != null) setState(() => _startDate = picked);
                      },
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: ListTile(
                      contentPadding: EdgeInsets.zero,
                      title: const Text('End Date', style: TextStyle(fontSize: 12)),
                      subtitle: Text(
                        _endDate != null
                            ? DateFormat('MMM dd, yyyy').format(_endDate!)
                            : 'Select Date',
                        style: const TextStyle(fontWeight: FontWeight.bold),
                      ),
                      trailing: const Icon(Icons.calendar_today, size: 18),
                      onTap: () async {
                        final picked = await showDatePicker(
                          context: context,
                          initialDate: _endDate ?? DateTime.now().add(const Duration(days: 365)),
                          firstDate: DateTime(2020),
                          lastDate: DateTime(2030),
                        );
                        if (picked != null) setState(() => _endDate = picked);
                      },
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 16),

              if (effectiveMode == 0) ...[
                // Tenancy Agreement Terms Section (Direct / Self-Draft)
                Container(
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(
                    color: AppTheme.elevatedSurfaceColor(context),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: AppTheme.hairlineBorder(context)),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Icon(Icons.description_outlined, size: 18, color: AppTheme.cobalt(context)),
                          const SizedBox(width: 8),
                          Text(
                            'Tenancy Agreement Terms',
                            style: TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w700,
                              color: AppTheme.inkPrimary(context),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 6),
                      Text(
                        'Terms below will be sent to the tenant to review, upload their passport photo, and digitally sign.',
                        style: TextStyle(fontSize: 12, color: AppTheme.inkSecondary(context)),
                      ),
                      const SizedBox(height: 10),
                      TextFormField(
                        controller: _agreementTextController,
                        maxLines: 4,
                        style: TextStyle(fontSize: 13, height: 1.4, color: AppTheme.inkPrimary(context)),
                        decoration: InputDecoration(
                          hintText: 'Enter agreement terms or clauses...',
                          hintStyle: TextStyle(color: AppTheme.inkSecondary(context)),
                          fillColor: AppTheme.surfaceColor(context),
                          filled: true,
                          border: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(8),
                            borderSide: BorderSide(color: AppTheme.hairlineBorder(context)),
                          ),
                          enabledBorder: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(8),
                            borderSide: BorderSide(color: AppTheme.hairlineBorder(context)),
                          ),
                        ),
                      ),
                      const SizedBox(height: 12),

                      // Attached Document / File
                      if (_attachedDocBase64 != null) ...[
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                          decoration: BoxDecoration(
                            color: AppTheme.statusBg(context, AppTheme.successColor),
                            borderRadius: BorderRadius.circular(10),
                            border: Border.all(color: AppTheme.statusBorder(context, AppTheme.successColor)),
                          ),
                          child: Row(
                            children: [
                              Icon(Icons.check_circle_rounded, color: AppTheme.successInk(context), size: 18),
                              const SizedBox(width: 8),
                              Expanded(
                                child: Text(
                                  _attachedDocFileName ?? 'Agreement Document Attached',
                                  style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: AppTheme.successInk(context)),
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ),
                              IconButton(
                                icon: Icon(Icons.close_rounded, size: 16, color: AppTheme.dangerInk(context)),
                                padding: EdgeInsets.zero,
                                constraints: const BoxConstraints(),
                                onPressed: () {
                                  setState(() {
                                    _attachedDocBase64 = null;
                                    _attachedDocFileName = null;
                                  });
                                },
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(height: 8),
                      ] else if (_propertyMasterDocUrl != null) ...[
                        Container(
                          padding: const EdgeInsets.all(10),
                          decoration: BoxDecoration(
                            color: AppTheme.statusBg(context, AppTheme.brandCobalt),
                            borderRadius: BorderRadius.circular(10),
                            border: Border.all(color: AppTheme.statusBorder(context, AppTheme.brandCobalt)),
                          ),
                          child: Row(
                            children: [
                              Icon(Icons.info_outline_rounded, color: AppTheme.cobalt(context), size: 16),
                              const SizedBox(width: 8),
                              Expanded(
                                child: Text(
                                  'Master Property Agreement attached automatically from building template.',
                                  style: TextStyle(fontSize: 11, color: AppTheme.infoInk(context), fontWeight: FontWeight.w500),
                                ),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(height: 8),
                      ],

                      // Document Upload Buttons
                      Row(
                        children: [
                          Expanded(
                            child: OutlinedButton.icon(
                              onPressed: () => _pickAgreementDocument(ImageSource.gallery),
                              icon: const Icon(Icons.attach_file_rounded, size: 16),
                              label: Text(
                                _attachedDocBase64 != null ? 'Replace File' : 'Attach Document',
                                style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
                              ),
                              style: OutlinedButton.styleFrom(
                                foregroundColor: AppTheme.cobalt(context),
                                side: BorderSide(color: AppTheme.statusBorder(context, AppTheme.brandCobalt)),
                                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                                padding: const EdgeInsets.symmetric(vertical: 10),
                              ),
                            ),
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: OutlinedButton.icon(
                              onPressed: () => _pickAgreementDocument(ImageSource.camera),
                              icon: const Icon(Icons.camera_alt_outlined, size: 16),
                              label: const Text('Take Photo', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600)),
                              style: OutlinedButton.styleFrom(
                                foregroundColor: AppTheme.inkPrimary(context),
                                side: BorderSide(color: AppTheme.hairlineBorder(context)),
                                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                                padding: const EdgeInsets.symmetric(vertical: 10),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              ] else ...[
                // Request Legal Drafting Section (10% Service Fee)
                Container(
                  padding: const EdgeInsets.all(16),
                  decoration: BoxDecoration(
                    color: AppTheme.elevatedSurfaceColor(context),
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(color: AppTheme.hairlineBorder(context)),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Container(
                            padding: const EdgeInsets.all(6),
                            decoration: BoxDecoration(
                              color: AppTheme.softTint(context, AppTheme.brandCobalt),
                              borderRadius: BorderRadius.circular(8),
                            ),
                            child: Icon(Icons.gavel_rounded, size: 18, color: AppTheme.cobalt(context)),
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  'Legal Drafting Service',
                                  style: TextStyle(fontSize: 14, fontWeight: FontWeight.w800, color: AppTheme.inkPrimary(context)),
                                ),
                                Text(
                                  'PropertyStack legal department will prepare an official tenancy contract.',
                                  style: TextStyle(fontSize: 11, color: AppTheme.inkSecondary(context)),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 14),

                      // Service Fee Badge
                      Builder(
                        builder: (context) {
                          final fee = _legalFee;
                          return Container(
                            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                            decoration: BoxDecoration(
                              color: AppTheme.statusBg(context, AppTheme.brandCobalt),
                              borderRadius: BorderRadius.circular(10),
                              border: Border.all(color: AppTheme.statusBorder(context, AppTheme.brandCobalt)),
                            ),
                            child: Row(
                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                              children: [
                                Text(
                                  'Legal Fee (10%):',
                                  style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: AppTheme.infoInk(context)),
                                ),
                                Text(
                                  '₦${NumberFormat('#,##0.##').format(fee)}',
                                  style: TextStyle(fontSize: 14, fontWeight: FontWeight.w800, color: AppTheme.infoInk(context)),
                                ),
                              ],
                            ),
                          );
                        },
                      ),
                      const SizedBox(height: 14),

                      // Landlord Name
                      TextFormField(
                        controller: _landlordNameController,
                        decoration: InputDecoration(
                          labelText: 'Landlord Name *',
                          hintText: 'e.g. Chief John Doe',
                          border: const OutlineInputBorder(),
                          filled: true,
                          fillColor: AppTheme.surfaceColor(context),
                        ),
                        validator: (v) => effectiveMode == 1 && (v == null || v.trim().isEmpty)
                            ? 'Landlord name is required'
                            : null,
                      ),
                      const SizedBox(height: 12),

                      // Landlord Address
                      TextFormField(
                        controller: _landlordAddressController,
                        decoration: InputDecoration(
                          labelText: 'Landlord Address *',
                          hintText: 'e.g. 12 Marina Boulevard, Lagos',
                          border: const OutlineInputBorder(),
                          filled: true,
                          fillColor: AppTheme.surfaceColor(context),
                        ),
                        validator: (v) => effectiveMode == 1 && (v == null || v.trim().isEmpty)
                            ? 'Landlord address is required'
                            : null,
                      ),
                      const SizedBox(height: 12),

                      // Landlord Occupation
                      TextFormField(
                        controller: _landlordOccupationController,
                        decoration: InputDecoration(
                          labelText: 'Landlord Occupation *',
                          hintText: 'e.g. Business Owner, Civil Engineer',
                          border: const OutlineInputBorder(),
                          filled: true,
                          fillColor: AppTheme.surfaceColor(context),
                        ),
                        validator: (v) => effectiveMode == 1 && (v == null || v.trim().isEmpty)
                            ? 'Landlord occupation is required'
                            : null,
                      ),
                      const SizedBox(height: 12),

                      // Tenant Current Address
                      TextFormField(
                        controller: _tenantAddressController,
                        decoration: InputDecoration(
                          labelText: 'Tenant Current Address *',
                          hintText: 'e.g. Current residence or office',
                          border: const OutlineInputBorder(),
                          filled: true,
                          fillColor: AppTheme.surfaceColor(context),
                        ),
                        validator: (v) => effectiveMode == 1 && (v == null || v.trim().isEmpty)
                            ? 'Tenant address is required'
                            : null,
                      ),
                      const SizedBox(height: 12),

                      // Peculiar Clauses (Optional)
                      TextFormField(
                        controller: _peculiarClausesController,
                        maxLines: 3,
                        maxLength: 3000,
                        decoration: InputDecoration(
                          labelText: 'Peculiar Clauses (Optional)',
                          hintText:
                              'e.g. No pets, generator curfew, service charge or maintenance terms...',
                          border: const OutlineInputBorder(),
                          filled: true,
                          fillColor: AppTheme.surfaceColor(context),
                          alignLabelWithHint: true,
                        ),
                      ),
                      const SizedBox(height: 12),

                      // Witness Notice Banner
                      Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: AppTheme.statusBg(context, AppTheme.brandCobalt),
                          borderRadius: BorderRadius.circular(10),
                          border: Border.all(color: AppTheme.statusBorder(context, AppTheme.brandCobalt)),
                        ),
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Icon(Icons.verified_user_outlined, color: AppTheme.cobalt(context), size: 18),
                            const SizedBox(width: 8),
                            Expanded(
                              child: Text(
                                'You are automatically listed as the Landlord\'s Witness on this agreement. Please provide your current house address and upload your signature.',
                                style: TextStyle(fontSize: 12, color: AppTheme.inkPrimary(context), height: 1.35),
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 12),

                      // Manager / Witness Full Name
                      TextFormField(
                        controller: _managerSignatureController,
                        decoration: InputDecoration(
                          labelText: 'Manager / Witness Full Name *',
                          hintText: 'Type your full legal name',
                          border: const OutlineInputBorder(),
                          filled: true,
                          fillColor: AppTheme.surfaceColor(context),
                        ),
                        validator: (v) => effectiveMode == 1 && (v == null || v.trim().isEmpty)
                            ? 'Witness full name is required'
                            : null,
                      ),
                      const SizedBox(height: 12),

                      // Manager / Witness Current House Address
                      TextFormField(
                        controller: _managerAddressController,
                        decoration: InputDecoration(
                          labelText: 'Your Current House Address *',
                          hintText: 'e.g. 15 Admiralty Way, Lekki, Lagos',
                          border: const OutlineInputBorder(),
                          filled: true,
                          fillColor: AppTheme.surfaceColor(context),
                        ),
                        validator: (v) => effectiveMode == 1 && (v == null || v.trim().isEmpty)
                            ? 'Current house address is required'
                            : null,
                      ),
                      const SizedBox(height: 12),

                      // Manager / Witness Occupation
                      TextFormField(
                        controller: _managerOccupationController,
                        decoration: InputDecoration(
                          labelText: 'Your Occupation (Witness) *',
                          hintText: 'e.g. Property Manager, Estate Surveyor',
                          border: const OutlineInputBorder(),
                          filled: true,
                          fillColor: AppTheme.surfaceColor(context),
                        ),
                        validator: (v) => effectiveMode == 1 && (v == null || v.trim().isEmpty)
                            ? 'Witness occupation is required'
                            : null,
                      ),
                      const SizedBox(height: 12),

                      // Manager / Witness Signature Image Upload
                      ..._buildImageUploadField(
                        title: 'Upload Your Signature (Witness) *',
                        uploadingText: 'Uploading signature...',
                        defaultAttachedText: 'Signature Attached',
                        attachButtonLabel: 'Upload Signature',
                        attachIcon: Icons.draw_outlined,
                        isUploading: _uploadingSignature,
                        uploadedUrl: _managerSignatureUrl,
                        uploadedFileName: _managerSignatureFileName,
                        onPick: _pickSignatureImage,
                        onClear: () => setState(() {
                          _managerSignatureUrl = null;
                          _managerSignatureFileName = null;
                        }),
                      ),
                      const SizedBox(height: 16),

                      // Payment Instructions Card
                      Builder(
                        builder: (context) {
                          final fee = _legalFee;
                          final accountNumber = _legalAccountNumber;
                          final bankName = _legalBankName;
                          final accountName = _legalAccountName;

                          return Container(
                            padding: const EdgeInsets.all(14),
                            decoration: BoxDecoration(
                              color: AppTheme.surfaceColor(context),
                              borderRadius: BorderRadius.circular(12),
                              border: Border.all(color: AppTheme.hairlineBorder(context)),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    Container(
                                      padding: const EdgeInsets.all(6),
                                      decoration: BoxDecoration(
                                        color: AppTheme.softTint(context, AppTheme.brandCobalt),
                                        borderRadius: BorderRadius.circular(8),
                                      ),
                                      child: Icon(Icons.account_balance_outlined, size: 16, color: AppTheme.cobalt(context)),
                                    ),
                                    const SizedBox(width: 8),
                                    Expanded(
                                      child: Text(
                                        'Payment Instructions',
                                        style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700, color: AppTheme.inkPrimary(context)),
                                      ),
                                    ),
                                    Container(
                                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                                      decoration: BoxDecoration(
                                        color: AppTheme.statusBg(context, AppTheme.brandCobalt),
                                        borderRadius: BorderRadius.circular(6),
                                        border: Border.all(color: AppTheme.statusBorder(context, AppTheme.brandCobalt)),
                                      ),
                                      child: Text(
                                        '₦${NumberFormat('#,##0.##').format(fee)}',
                                        style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: AppTheme.infoInk(context)),
                                      ),
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 12),
                                Divider(height: 1, color: AppTheme.hairlineBorder(context)),
                                const SizedBox(height: 10),

                                // Bank Name & Account Name
                                Row(
                                  children: [
                                    Expanded(
                                      child: Column(
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        children: [
                                          Text(
                                            'BANK NAME',
                                            style: TextStyle(fontSize: 10, fontWeight: FontWeight.w700, color: AppTheme.inkSecondary(context), letterSpacing: 0.5),
                                          ),
                                          const SizedBox(height: 2),
                                          Text(
                                            bankName,
                                            style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: AppTheme.inkPrimary(context)),
                                          ),
                                        ],
                                      ),
                                    ),
                                    Expanded(
                                      child: Column(
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        children: [
                                          Text(
                                            'ACCOUNT NAME',
                                            style: TextStyle(fontSize: 10, fontWeight: FontWeight.w700, color: AppTheme.inkSecondary(context), letterSpacing: 0.5),
                                          ),
                                          const SizedBox(height: 2),
                                          Text(
                                            accountName,
                                            style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: AppTheme.inkPrimary(context)),
                                            overflow: TextOverflow.ellipsis,
                                          ),
                                        ],
                                      ),
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 10),

                                // Account Number with Copy Button
                                Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                                  decoration: BoxDecoration(
                                    color: AppTheme.elevatedSurfaceColor(context),
                                    borderRadius: BorderRadius.circular(8),
                                    border: Border.all(color: AppTheme.hairlineBorder(context)),
                                  ),
                                  child: Row(
                                    children: [
                                      Column(
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        children: [
                                          Text(
                                            'ACCOUNT NUMBER',
                                            style: TextStyle(fontSize: 9, fontWeight: FontWeight.w700, color: AppTheme.inkSecondary(context), letterSpacing: 0.5),
                                          ),
                                          const SizedBox(height: 2),
                                          Text(
                                            accountNumber,
                                            style: TextStyle(
                                              fontSize: 15,
                                              fontWeight: FontWeight.w800,
                                              color: AppTheme.inkPrimary(context),
                                              letterSpacing: 1.0,
                                            ),
                                          ),
                                        ],
                                      ),
                                      const Spacer(),
                                      Material(
                                        color: Colors.transparent,
                                        child: InkWell(
                                          onTap: () {
                                            Clipboard.setData(ClipboardData(text: accountNumber));
                                            HapticFeedback.lightImpact();
                                            ScaffoldMessenger.of(context).showSnackBar(
                                              const SnackBar(
                                                content: Text('Account number copied to clipboard!'),
                                                behavior: SnackBarBehavior.floating,
                                                duration: Duration(seconds: 2),
                                              ),
                                            );
                                          },
                                          borderRadius: BorderRadius.circular(6),
                                          child: Container(
                                            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                                            decoration: BoxDecoration(
                                              color: AppTheme.statusBg(context, AppTheme.brandCobalt),
                                              borderRadius: BorderRadius.circular(6),
                                              border: Border.all(color: AppTheme.statusBorder(context, AppTheme.brandCobalt)),
                                            ),
                                            child: Row(
                                              mainAxisSize: MainAxisSize.min,
                                              children: [
                                                Icon(Icons.copy_rounded, size: 13, color: AppTheme.cobalt(context)),
                                                const SizedBox(width: 4),
                                                Text(
                                                  'Copy',
                                                  style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: AppTheme.cobalt(context)),
                                                ),
                                              ],
                                            ),
                                          ),
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                                const SizedBox(height: 8),
                                Row(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Icon(Icons.info_outline_rounded, size: 13, color: AppTheme.inkSecondary(context)),
                                    const SizedBox(width: 5),
                                    Expanded(
                                      child: Text(
                                        'Make the transfer above, then upload your payment screenshot/receipt below.',
                                        style: TextStyle(fontSize: 11, color: AppTheme.inkSecondary(context), height: 1.25),
                                      ),
                                    ),
                                  ],
                                ),
                              ],
                            ),
                          );
                        },
                      ),
                      const SizedBox(height: 16),

                      // Transfer Reference (Optional)
                      TextFormField(
                        controller: _paymentReferenceController,
                        decoration: InputDecoration(
                          labelText: 'Transfer Reference / Session ID (Optional)',
                          hintText: 'e.g. NIP/20261120/0048291',
                          border: const OutlineInputBorder(),
                          filled: true,
                          fillColor: AppTheme.surfaceColor(context),
                        ),
                      ),
                      const SizedBox(height: 16),

                      // Proof of Payment Upload Box
                      ..._buildImageUploadField(
                        title: 'Upload Service Fee Payment Receipt *',
                        uploadingText: 'Uploading payment receipt...',
                        defaultAttachedText: 'Payment Receipt Attached',
                        attachButtonLabel: 'Attach Receipt',
                        attachIcon: Icons.receipt_long_outlined,
                        isUploading: _uploadingProof,
                        uploadedUrl: _proofUrl,
                        uploadedFileName: _proofFileName,
                        onPick: _pickProofDocument,
                        onClear: () => setState(() {
                          _proofUrl = null;
                          _proofFileName = null;
                        }),
                      ),
                    ],
                  ),
                ),
              ],
              if (_submitError != null) ...[
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: AppTheme.statusBg(context, AppTheme.dangerColor),
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: AppTheme.statusBorder(context, AppTheme.dangerColor)),
                  ),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Icon(Icons.error_outline, color: AppTheme.dangerInk(context), size: 18),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          _submitError!,
                          style: TextStyle(
                            color: AppTheme.dangerInk(context),
                            fontSize: 13,
                            fontWeight: FontWeight.w500,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 12),
              ],
              const SizedBox(height: 20),

              // Submit Button
              SizedBox(
                width: double.infinity,
                height: 48,
                child: ElevatedButton(
                  onPressed: (_isLoading || _uploadingProof || _uploadingSignature) ? null : _submitLease,
                  style: ElevatedButton.styleFrom(
                    backgroundColor: AppTheme.brandCobalt,
                    foregroundColor: Colors.white,
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                  ),
                  child: _isLoading
                      ? const CircularProgressIndicator(color: Colors.white)
                      : Text(
                          effectiveMode == 1 ? 'Submit Legal Drafting Request' : 'Create Lease Agreement',
                          style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
                        ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  List<Widget> _buildImageUploadField({
    required String title,
    required String uploadingText,
    required String defaultAttachedText,
    required String attachButtonLabel,
    required IconData attachIcon,
    required bool isUploading,
    required String? uploadedUrl,
    required String? uploadedFileName,
    required ValueChanged<ImageSource> onPick,
    required VoidCallback onClear,
  }) {
    return [
      Text(
        title,
        style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: AppTheme.inkPrimary(context)),
      ),
      const SizedBox(height: 6),
      if (isUploading)
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 10),
          child: Row(
            children: [
              const SizedBox(
                width: 16,
                height: 16,
                child: CircularProgressIndicator(strokeWidth: 2),
              ),
              const SizedBox(width: 10),
              Text(
                uploadingText,
                style: TextStyle(fontSize: 12, color: AppTheme.inkSecondary(context)),
              ),
            ],
          ),
        )
      else if (uploadedUrl != null)
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
          decoration: BoxDecoration(
            color: AppTheme.statusBg(context, AppTheme.successColor),
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: AppTheme.statusBorder(context, AppTheme.successColor)),
          ),
          child: Row(
            children: [
              Icon(Icons.check_circle_rounded, color: AppTheme.successInk(context), size: 18),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  uploadedFileName ?? defaultAttachedText,
                  style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: AppTheme.successInk(context)),
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              IconButton(
                icon: Icon(Icons.close_rounded, size: 16, color: AppTheme.dangerInk(context)),
                padding: EdgeInsets.zero,
                constraints: const BoxConstraints(),
                onPressed: onClear,
              ),
            ],
          ),
        )
      else
        Row(
          children: [
            Expanded(
              child: OutlinedButton.icon(
                onPressed: () => onPick(ImageSource.gallery),
                icon: Icon(attachIcon, size: 16),
                label: Text(attachButtonLabel, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600)),
                style: OutlinedButton.styleFrom(
                  foregroundColor: AppTheme.cobalt(context),
                  side: BorderSide(color: AppTheme.statusBorder(context, AppTheme.brandCobalt)),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                  padding: const EdgeInsets.symmetric(vertical: 10),
                ),
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: OutlinedButton.icon(
                onPressed: () => onPick(ImageSource.camera),
                icon: const Icon(Icons.camera_alt_outlined, size: 16),
                label: const Text('Take Photo', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600)),
                style: OutlinedButton.styleFrom(
                  foregroundColor: AppTheme.inkPrimary(context),
                  side: BorderSide(color: AppTheme.hairlineBorder(context)),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                  padding: const EdgeInsets.symmetric(vertical: 10),
                ),
              ),
            ),
          ],
        ),
    ];
  }
}
