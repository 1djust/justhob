import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import '../../../../core/network/api_client.dart';

class BankChangeRequestModel {
  final String id;
  final String workspaceId;
  final String landlordId;
  final String? currentBankCode;
  final String? currentAccountNumber;
  final String? currentAccountName;
  final String proposedBankCode;
  final String proposedAccountNumber;
  final String proposedAccountName;
  final String? reason;
  final String status;
  final String? rejectionReason;
  final DateTime createdAt;
  final String? requesterName;
  final String? landlordName;

  const BankChangeRequestModel({
    required this.id,
    required this.workspaceId,
    required this.landlordId,
    this.currentBankCode,
    this.currentAccountNumber,
    this.currentAccountName,
    required this.proposedBankCode,
    required this.proposedAccountNumber,
    required this.proposedAccountName,
    this.reason,
    required this.status,
    this.rejectionReason,
    required this.createdAt,
    this.requesterName,
    this.landlordName,
  });

  factory BankChangeRequestModel.fromJson(Map<String, dynamic> json) {
    final requestedBy = json['requestedBy'] as Map<String, dynamic>?;
    final landlord = json['landlord'] as Map<String, dynamic>?;
    return BankChangeRequestModel(
      id: json['id'] as String? ?? '',
      workspaceId: json['workspaceId'] as String? ?? '',
      landlordId: json['landlordId'] as String? ?? '',
      currentBankCode: json['currentBankCode'] as String?,
      currentAccountNumber: json['currentAccountNumber'] as String?,
      currentAccountName: json['currentAccountName'] as String?,
      proposedBankCode: json['proposedBankCode'] as String? ?? '',
      proposedAccountNumber: json['proposedAccountNumber'] as String? ?? '',
      proposedAccountName: json['proposedAccountName'] as String? ?? '',
      reason: json['reason'] as String?,
      status: json['status'] as String? ?? 'PENDING',
      rejectionReason: json['rejectionReason'] as String?,
      createdAt: DateTime.tryParse(json['createdAt'] as String? ?? '') ??
          DateTime.now(),
      requesterName: (requestedBy?['name'] as String?)?.isNotEmpty == true
          ? requestedBy!['name'] as String
          : requestedBy?['email'] as String?,
      landlordName: (landlord?['name'] as String?)?.isNotEmpty == true
          ? landlord!['name'] as String
          : landlord?['email'] as String?,
    );
  }
}

class BankChangeRequestsRepository {
  final ApiClient _apiClient;

  BankChangeRequestsRepository(this._apiClient);

  Future<List<BankChangeRequestModel>> fetchRequests(String workspaceId) async {
    try {
      final response = await _apiClient.dio.get(
        '/workspaces/$workspaceId/bank-change-requests',
      );
      if (response.statusCode == 200) {
        final List<dynamic> list = response.data['requests'] ?? [];
        return list
            .map((e) =>
                BankChangeRequestModel.fromJson(e as Map<String, dynamic>))
            .toList();
      }
      return [];
    } on DioException catch (e) {
      debugPrint('[BankChangeRequestsRepo] fetchRequests error: $e');
      String message = 'Failed to load bank change requests.';
      if (e.response?.data is Map && e.response?.data['error'] != null) {
        message = e.response!.data['error'].toString();
      }
      throw Exception(message);
    }
  }

  Future<void> approveRequest(String workspaceId, String requestId) async {
    try {
      await _apiClient.dio.post(
        '/workspaces/$workspaceId/bank-change-requests/$requestId/approve',
        data: {},
      );
    } on DioException catch (e) {
      String message = 'Failed to approve bank change request.';
      if (e.response?.data is Map && e.response?.data['error'] != null) {
        message = e.response!.data['error'].toString();
      }
      throw Exception(message);
    }
  }

  Future<void> rejectRequest(
    String workspaceId,
    String requestId, {
    String? reason,
  }) async {
    try {
      await _apiClient.dio.post(
        '/workspaces/$workspaceId/bank-change-requests/$requestId/reject',
        data: {
          if (reason != null && reason.trim().isNotEmpty)
            'rejectionReason': reason.trim(),
        },
      );
    } on DioException catch (e) {
      String message = 'Failed to reject bank change request.';
      if (e.response?.data is Map && e.response?.data['error'] != null) {
        message = e.response!.data['error'].toString();
      }
      throw Exception(message);
    }
  }

  Future<void> cancelRequest(String workspaceId, String requestId) async {
    try {
      await _apiClient.dio.post(
        '/workspaces/$workspaceId/bank-change-requests/$requestId/cancel',
        data: {},
      );
    } on DioException catch (e) {
      String message = 'Failed to cancel bank change request.';
      if (e.response?.data is Map && e.response?.data['error'] != null) {
        message = e.response!.data['error'].toString();
      }
      throw Exception(message);
    }
  }
}
