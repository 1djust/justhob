import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../../../core/network/api_client.dart';
import '../../../../core/utils/error_message.dart';
import '../domain/tenant_model.dart';
import '../domain/tenant_profile_model.dart';

final tenantsRepositoryProvider = Provider<TenantsRepository>((ref) {
  return TenantsRepository(ApiClient());
});

class TenantsRepository {
  final ApiClient _apiClient;

  TenantsRepository(this._apiClient);

  /// Fetch all tenants for a workspace
  Future<List<TenantModel>> getTenants(String workspaceId) async {
    try {
      final response = await _apiClient.dio.get('/workspaces/$workspaceId/tenants');
      final List data = response.data['tenants'] ?? [];
      return data.map((json) => TenantModel.fromJson(json)).toList();
    } on DioException catch (e) {
      debugPrint('[TenantsRepository] getTenants error: $e');
      throw Exception(_parseErrorMessage(e));
    } catch (e) {
      throw Exception('Failed to load tenants: ${e.toString()}');
    }
  }

  /// Fetch single tenant profile for management views
  Future<TenantProfileModel> getTenantProfile(
    String workspaceId,
    String tenantId,
  ) async {
    try {
      final response = await _apiClient.dio.get(
        '/workspaces/$workspaceId/tenants/$tenantId',
      );
      final raw = response.data is Map ? response.data['tenant'] : null;
      if (raw is! Map) {
        throw Exception('Tenant profile payload was empty.');
      }
      return TenantProfileModel.fromJson(Map<String, dynamic>.from(raw));
    } on DioException catch (e) {
      debugPrint('[TenantsRepository] getTenantProfile error: $e');
      throw Exception(_parseErrorMessage(e));
    } catch (e) {
      throw Exception('Failed to load tenant profile: ${e.toString()}');
    }
  }

  /// Create a new tenant
  Future<Map<String, dynamic>> createTenant(
    String workspaceId, {
    required String name,
    String? email,
    String? phone,
  }) async {
    try {
      final body = <String, dynamic>{'name': name};
      if (email != null && email.isNotEmpty) body['email'] = email;
      if (phone != null && phone.isNotEmpty) body['phone'] = phone;

      final response = await _apiClient.dio.post(
        '/workspaces/$workspaceId/tenants',
        data: body,
      );
      return response.data as Map<String, dynamic>;
    } on DioException catch (e) {
      debugPrint('[TenantsRepository] createTenant error: $e');
      throw Exception(_parseErrorMessage(e));
    } catch (e) {
      throw Exception('Failed to create tenant: ${e.toString()}');
    }
  }

  /// Update tenant details (including partial payment override)
  Future<void> updateTenant(
    String workspaceId,
    String tenantId, {
    required String name,
    String? email,
    String? phone,
    bool? allowPartialPayments,
  }) async {
    try {
      final body = <String, dynamic>{'name': name};
      if (email != null) body['email'] = email;
      if (phone != null) body['phone'] = phone;
      body['allowPartialPayments'] = allowPartialPayments;

      await _apiClient.dio.put(
        '/workspaces/$workspaceId/tenants/$tenantId',
        data: body,
      );
    } on DioException catch (e) {
      debugPrint('[TenantsRepository] updateTenant error: $e');
      throw Exception(_parseErrorMessage(e));
    } catch (e) {
      throw Exception('Failed to update tenant: ${e.toString()}');
    }
  }

  /// Delete / archive a tenant
  Future<void> deleteTenant(String workspaceId, String tenantId) async {
    try {
      await _apiClient.dio.delete(
        '/workspaces/$workspaceId/tenants/$tenantId',
      );
    } on DioException catch (e) {
      debugPrint('[TenantsRepository] deleteTenant error: $e');
      throw Exception(_parseErrorMessage(e));
    } catch (e) {
      throw Exception('Failed to delete tenant: ${e.toString()}');
    }
  }

  /// End a tenant's tenancy
  Future<void> endTenancy(
    String workspaceId,
    String tenantId, {
    required String leaseId,
    required String reason,
    String? note,
  }) async {
    try {
      final normalizedReason = reason.toUpperCase() == 'VOLUNTARY' ? 'VOLUNTARY_LEAVE' : reason.toUpperCase();
      await _apiClient.dio.post(
        '/workspaces/$workspaceId/tenants/$tenantId/end-tenancy',
        data: {
          'leaseId': leaseId,
          'reason': normalizedReason,
          'note': note ?? 'Ended from mobile app',
        },
      );
    } on DioException catch (e) {
      debugPrint('[TenantsRepository] endTenancy error: $e');
      throw Exception(_parseErrorMessage(e));
    } catch (e) {
      throw Exception('Failed to end tenancy: ${e.toString()}');
    }
  }

  /// Create a lease agreement for a tenant
  Future<Map<String, dynamic>> createLease(
    String workspaceId,
    String tenantId, {
    required String propertyId,
    String? unitId,
    required String startDate,
    String? endDate,
    required double yearlyRent,
    String? agreementText,
    String? managerSignature,
    String? legalDocUrl,
  }) async {
    try {
      final response = await _apiClient.dio.post(
        '/workspaces/$workspaceId/tenants/$tenantId/leases',
        data: {
          'propertyId': propertyId,
          if (unitId != null && unitId.isNotEmpty) 'unitId': unitId,
          'startDate': startDate,
          if (endDate != null && endDate.isNotEmpty) 'endDate': endDate,
          'yearlyRent': yearlyRent,
          if (agreementText != null && agreementText.isNotEmpty) 'agreementText': agreementText,
          if (managerSignature != null && managerSignature.isNotEmpty) 'managerSignature': managerSignature,
          if (legalDocUrl != null && legalDocUrl.isNotEmpty) 'legalDocUrl': legalDocUrl,
        },
      );
      return response.data as Map<String, dynamic>;
    } on DioException catch (e) {
      debugPrint('[TenantsRepository] createLease error: $e');
      throw Exception(_parseErrorMessage(e));
    } catch (e) {
      throw Exception('Failed to create lease: ${e.toString()}');
    }
  }

  /// Get workspace partial payment setting
  Future<bool> getWorkspacePartialPayments(String workspaceId) async {
    try {
      final response = await _apiClient.dio.get('/workspaces');
      final workspaces = (response.data['workspaces'] as List?) ?? [];
      for (final wm in workspaces) {
        final ws = wm['workspace'];
        if (ws != null && ws['id'] == workspaceId) {
          return ws['allowPartialPayments'] as bool? ?? true;
        }
      }
      return true; // Default to enabled
    } on DioException catch (e) {
      debugPrint('[TenantsRepository] getWorkspacePartialPayments error: $e');
      throw Exception(_parseErrorMessage(e));
    } catch (e) {
      throw Exception('Failed to fetch workspace settings: ${e.toString()}');
    }
  }

  /// Update workspace global partial payment setting
  Future<void> updateWorkspacePartialPayments(
    String workspaceId, {
    required bool allowPartialPayments,
  }) async {
    try {
      await _apiClient.dio.patch(
        '/workspaces/$workspaceId',
        data: {'allowPartialPayments': allowPartialPayments},
      );
    } on DioException catch (e) {
      debugPrint('[TenantsRepository] updateWorkspacePartialPayments error: $e');
      throw Exception(_parseErrorMessage(e));
    } catch (e) {
      throw Exception('Failed to update workspace settings: ${e.toString()}');
    }
  }

  /// Resend lease agreement email to tenant
  Future<void> resendLeaseAgreement(
    String workspaceId,
    String tenantId,
    String leaseId,
  ) async {
    try {
      await _apiClient.dio.post(
        '/workspaces/$workspaceId/tenants/$tenantId/leases/$leaseId/resend-agreement',
      );
    } on DioException catch (e) {
      debugPrint('[TenantsRepository] resendLeaseAgreement error: $e');
      throw Exception(_parseErrorMessage(e));
    } catch (e) {
      throw Exception('Failed to resend agreement email: ${e.toString()}');
    }
  }

  /// Resend tenant credentials / invitation email
  Future<String?> resendTenantInvite(
    String workspaceId,
    String tenantId,
  ) async {
    try {
      final response = await _apiClient.dio.post(
        '/workspaces/$workspaceId/tenants/$tenantId/resend-invite',
      );
      return response.data['tempPassword'] as String?;
    } on DioException catch (e) {
      debugPrint('[TenantsRepository] resendTenantInvite error: $e');
      throw Exception(_parseErrorMessage(e));
    } catch (e) {
      throw Exception('Failed to resend tenant invitation: ${e.toString()}');
    }
  }

  /// Upload final legal agreement document for a lease in PENDING_LEGAL_UPLOAD
  Future<void> uploadLegalDocument(
    String workspaceId,
    String tenantId,
    String leaseId, {
    required String legalDocUrl,
  }) async {
    try {
      await _apiClient.dio.post(
        '/workspaces/$workspaceId/tenants/$tenantId/leases/$leaseId/upload-legal-document',
        data: {'legalDocUrl': legalDocUrl},
      );
    } on DioException catch (e) {
      debugPrint('[TenantsRepository] uploadLegalDocument error: $e');
      throw Exception(_parseErrorMessage(e));
    } catch (e) {
      throw Exception('Failed to upload legal document: ${e.toString()}');
    }
  }

  /// Fetch shared legal drafting escrow bank details
  Future<Map<String, dynamic>> getLegalDraftingConfig(String workspaceId) async {
    try {
      final response = await _apiClient.dio.get(
        '/workspaces/$workspaceId/tenants/legal-drafting-config',
      );
      return response.data as Map<String, dynamic>;
    } on DioException catch (e) {
      debugPrint('[TenantsRepository] getLegalDraftingConfig error: $e');
      throw Exception(_parseErrorMessage(e));
    } catch (e) {
      throw Exception('Failed to load legal drafting config: ${e.toString()}');
    }
  }

  /// Upload an image (e.g. payment proof) to Supabase Storage via presigned URL
  Future<String> uploadImageToStorage({
    required Uint8List bytes,
    required String fileName,
    String contentType = 'image/jpeg',
  }) async {
    try {
      final presignRes = await _apiClient.dio.post(
        '/uploads/presigned-url',
        data: {
          'fileName': fileName,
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
        throw Exception(getStorageUploadErrorMessage(uploadErr));
      }
      return publicUrl;
    } on DioException catch (e) {
      debugPrint('[TenantsRepository] uploadImageToStorage error: $e');
      throw Exception(_parseErrorMessage(e));
    } catch (e) {
      throw Exception('Failed to upload image: ${e.toString()}');
    }
  }

  /// Submit a legal lease drafting request for PropertyStack legal team
  Future<Map<String, dynamic>> requestLegalLease(
    String workspaceId,
    String tenantId, {
    required String propertyId,
    String? unitId,
    required String startDate,
    String? endDate,
    required double yearlyRent,
    required String managerSignature,
    required String tenantName,
    required String tenantAddress,
    required String landlordName,
    required String landlordAddress,
    String? landlordOccupation,
    String? managerAddress,
    String? managerOccupation,
    String? managerSignatureUrl,
    String? peculiarClauses,
    required String proofUrl,
    String? paymentReference,
  }) async {
    try {
      final response = await _apiClient.dio.post(
        '/workspaces/$workspaceId/tenants/$tenantId/legal-lease-request',
        data: {
          'propertyId': propertyId,
          if (unitId != null && unitId.isNotEmpty) 'unitId': unitId,
          'startDate': startDate,
          if (endDate != null && endDate.isNotEmpty) 'endDate': endDate,
          'yearlyRent': yearlyRent,
          'managerSignature': managerSignature,
          'tenantName': tenantName,
          'tenantAddress': tenantAddress,
          'landlordName': landlordName,
          'landlordAddress': landlordAddress,
          if (landlordOccupation != null && landlordOccupation.trim().isNotEmpty)
            'landlordOccupation': landlordOccupation.trim(),
          if (managerAddress != null && managerAddress.trim().isNotEmpty)
            'managerAddress': managerAddress.trim(),
          if (managerOccupation != null && managerOccupation.trim().isNotEmpty)
            'managerOccupation': managerOccupation.trim(),
          if (managerSignatureUrl != null && managerSignatureUrl.trim().isNotEmpty)
            'managerSignatureUrl': managerSignatureUrl.trim(),
          if (peculiarClauses != null && peculiarClauses.trim().isNotEmpty)
            'peculiarClauses': peculiarClauses.trim(),
          'proofUrl': proofUrl,
          if (paymentReference != null && paymentReference.trim().isNotEmpty)
            'paymentReference': paymentReference.trim(),
        },
      );
      return response.data as Map<String, dynamic>;
    } on DioException catch (e) {
      debugPrint('[TenantsRepository] requestLegalLease error: $e');
      throw Exception(_parseErrorMessage(e));
    } catch (e) {
      throw Exception('Failed to submit legal lease request: ${e.toString()}');
    }
  }

  /// Cancel a pending legal lease drafting request to unblock the tenant
  Future<void> cancelLegalLeaseRequest(
    String workspaceId,
    String tenantId,
    String leaseId,
  ) async {
    try {
      await _apiClient.dio.post(
        '/workspaces/$workspaceId/tenants/$tenantId/leases/$leaseId/cancel-legal-request',
      );
    } on DioException catch (e) {
      debugPrint('[TenantsRepository] cancelLegalLeaseRequest error: $e');
      throw Exception(_parseErrorMessage(e));
    } catch (e) {
      throw Exception('Failed to cancel legal lease request: ${e.toString()}');
    }
  }

  /// Manager reviews and sends the locked legal draft to the landlord/tenant for digital signature
  Future<void> sendLegalAgreementToTenant(
    String workspaceId,
    String tenantId,
    String leaseId,
  ) async {
    try {
      await _apiClient.dio.post(
        '/workspaces/$workspaceId/tenants/$tenantId/leases/$leaseId/send-legal-agreement',
      );
    } on DioException catch (e) {
      debugPrint('[TenantsRepository] sendLegalAgreementToTenant error: $e');
      throw Exception(_parseErrorMessage(e));
    } catch (e) {
      throw Exception('Failed to send legal agreement: ${e.toString()}');
    }
  }

  /// Landlord signs a lease awaiting landlord signature, then forwards it to the tenant
  Future<void> landlordSignLease(
    String workspaceId,
    String leaseId, {
    required String signatureUrl,
  }) async {
    try {
      await _apiClient.dio.post(
        '/workspaces/$workspaceId/leases/$leaseId/landlord-sign',
        data: {'signatureUrl': signatureUrl},
      );
    } on DioException catch (e) {
      debugPrint('[TenantsRepository] landlordSignLease error: $e');
      throw Exception(_parseErrorMessage(e));
    } catch (e) {
      throw Exception('Failed to sign lease agreement: ${e.toString()}');
    }
  }

  String _parseErrorMessage(DioException e) {
    if (e.response != null && e.response?.data is Map) {
      final data = e.response?.data as Map;
      if (data['message'] != null) return data['message'].toString();
      if (data['error'] != null) {
        final err = data['error'];
        if (err is Map && err['message'] != null) return err['message'].toString();
        return err.toString();
      }
    }
    if (e.type == DioExceptionType.connectionTimeout || e.type == DioExceptionType.receiveTimeout) {
      return 'Server connection timed out.';
    }
    if (e.type == DioExceptionType.connectionError) {
      return 'Cannot reach server.';
    }
    return 'An error occurred while processing request.';
  }
}
