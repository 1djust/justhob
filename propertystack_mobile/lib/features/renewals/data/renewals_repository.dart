import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../../../core/network/api_client.dart';
import '../../../../core/utils/error_message.dart';
import '../domain/expiry_pipeline_model.dart';

final renewalsRepositoryProvider = Provider<RenewalsRepository>((ref) {
  return RenewalsRepository(ApiClient());
});

class RenewalsRepository {
  final ApiClient _apiClient;

  RenewalsRepository(this._apiClient);

  Future<ExpiryPipelineResponse> getExpiryPipeline(
    String workspaceId, {
    bool includeAll = false,
  }) async {
    try {
      final response = await _apiClient.dio.get(
        '/workspaces/$workspaceId/leases/expiry-pipeline',
        queryParameters: includeAll ? {'includeAll': 'true'} : null,
      );
      return ExpiryPipelineResponse.fromJson(
        Map<String, dynamic>.from(response.data as Map),
      );
    } on DioException catch (e) {
      debugPrint('[RenewalsRepository] getExpiryPipeline error: $e');
      throw Exception(extractApiErrorMessage(e.response?.data, statusCode: e.response?.statusCode));
    }
  }

  Future<bool> sendRenewalOffer(
    String workspaceId,
    String leaseId, {
    required double newRent,
    required String newStartDate,
    required String newEndDate,
    String? terms,
  }) async {
    try {
      final response = await _apiClient.dio.post(
        '/workspaces/$workspaceId/leases/$leaseId/renewal-offer',
        data: {
          'newRent': newRent,
          'newStartDate': newStartDate,
          'newEndDate': newEndDate,
          if (terms != null && terms.trim().isNotEmpty) 'terms': terms.trim(),
        },
      );
      final data = response.data as Map<String, dynamic>?;
      return data?['awaitingLandlordApproval'] == true;
    } on DioException catch (e) {
      debugPrint('[RenewalsRepository] sendRenewalOffer error: $e');
      throw Exception(extractApiErrorMessage(e.response?.data, statusCode: e.response?.statusCode));
    }
  }

  Future<void> landlordReviewOffer(
    String workspaceId,
    String leaseId,
    String offerId, {
    required bool approve,
    String? reason,
  }) async {
    try {
      await _apiClient.dio.put(
        '/workspaces/$workspaceId/leases/$leaseId/renewal-offer/$offerId/landlord-review',
        data: {
          'approve': approve,
          if (reason != null && reason.trim().isNotEmpty) 'reason': reason.trim(),
        },
      );
    } on DioException catch (e) {
      debugPrint('[RenewalsRepository] landlordReviewOffer error: $e');
      throw Exception(extractApiErrorMessage(e.response?.data, statusCode: e.response?.statusCode));
    }
  }

  Future<void> updateRenewalApprovalSetting(
    String workspaceId, {
    required bool requireLandlordApproval,
  }) async {
    try {
      await _apiClient.dio.patch(
        '/workspaces/$workspaceId',
        data: {
          'requireLandlordRenewalApproval': requireLandlordApproval,
        },
      );
    } on DioException catch (e) {
      debugPrint('[RenewalsRepository] updateRenewalApprovalSetting error: $e');
      throw Exception(extractApiErrorMessage(e.response?.data, statusCode: e.response?.statusCode));
    }
  }
}
