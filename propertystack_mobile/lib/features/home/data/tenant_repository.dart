import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import '../../../../core/network/api_client.dart';
import '../../../../shared/domain/tenant.dart';
import '../../../../shared/domain/maintenance_request.dart';
import '../../../../shared/domain/payment.dart';
import '../../../../shared/domain/maintenance_message.dart';

class TenantRepository {
  final ApiClient _apiClient;

  TenantRepository(this._apiClient);

  Future<Tenant> getTenantProfile() async {
    final response = await _apiClient.dio.get('/tenant/dashboard');

    // --- LAYER 2: DEFENSIVE DATA PARSING ---
    // If the API returns unexpected/malformed data, fromJson will throw.
    // We catch it here so the error surfaces cleanly as AsyncValue.error
    // in the Riverpod state, instead of propagating as an unhandled exception
    // that can crash the widget tree and produce a blank screen.
    try {
      return Tenant.fromJson(response.data['tenant']);
    } catch (e, stack) {
      debugPrint('[TenantRepository] Failed to parse tenant profile: $e\n$stack');
      rethrow;
    }
  }

  Future<List<MaintenanceRequest>> getMaintenanceRequests() async {
    final response = await _apiClient.dio.get('/tenant/maintenance');
    final List data = response.data['requests'];
    return data.map((json) => MaintenanceRequest.fromJson(json)).toList();
  }

  Future<List<MaintenanceRequest>> getManagerMaintenanceRequests(String workspaceId) async {
    final response = await _apiClient.dio.get('/workspaces/$workspaceId/maintenance');
    final List data = response.data['requests'];
    return data.map((json) => MaintenanceRequest.fromJson(json)).toList();
  }

  Future<void> updateMaintenanceStatus({
    required String workspaceId,
    required String requestId,
    String? status,
    String? priority,
  }) async {
    await _apiClient.dio.put(
      '/workspaces/$workspaceId/maintenance/$requestId',
      data: {
        if (status != null) 'status': status,
        if (priority != null) 'priority': priority,
      },
    );
  }

  Future<MaintenanceRequest> createMaintenanceRequest({
    required String propertyId,
    required String description,
    String? imageUrl,
  }) async {
    try {
      final response = await _apiClient.dio.post(
        '/tenant/maintenance',
        data: {
          'propertyId': propertyId,
          'description': description,
          'imageUrl': imageUrl,
        },
      );
      return MaintenanceRequest.fromJson(response.data['request']);
    } on DioException catch (e) {
      debugPrint('Caught error: $e');
      String message = 'Failed to create request.';
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.receiveTimeout) {
        message = 'Server is taking too long to respond. Please try again.';
      } else if (e.type == DioExceptionType.connectionError) {
        message = 'Cannot reach the server. Please check your internet connection.';
      } else if (e.response != null) {
        // Check for known status codes first
        if (e.response?.statusCode == 402) {
          message = 'Free plan limit reached. Please upgrade to submit more maintenance requests.';
        } else {
          // Try to parse a user-friendly message from the response body
          final data = e.response?.data;
          if (data is Map) {
            if (data['message'] != null) {
              message = data['message'].toString();
            } else if (data['error'] != null) {
              message = data['error'].toString();
            }
          } else if (data is String && data.isNotEmpty) {
            message = data;
          }
        }
      }
      throw Exception(message);
    } catch (e) {
      throw Exception('An unexpected error occurred: ${e.toString()}');
    }
  }

  Future<List<Payment>> getPayments() async {
    final response = await _apiClient.dio.get('/tenant/payments');
    final List data = response.data['payments'];
    return data.map((json) => Payment.fromJson(json)).toList();
  }

  Future<String> createPayment({
    required double amount,
    required String leaseId,
    String? note,
  }) async {
    final response = await _apiClient.dio.post(
      '/tenant/payments',
      data: {
        'amount': amount,
        'leaseId': leaseId,
        'note': note,
      },
    );
    return response.data['paymentUrl'] as String;
  }

  /// Creates a payment record and returns the payment ID.
  /// Used for the submit-proof flow where we need the ID to attach proof to.
  Future<String> createPaymentRecord({
    required double amount,
    required String leaseId,
    String? note,
    double? amountPaid,
    String? promiseDate,
  }) async {
    final response = await _apiClient.dio.post(
      '/tenant/payments',
      data: {
        'amount': amount,
        'leaseId': leaseId,
        'note': note,
        if (amountPaid != null) 'amountPaid': amountPaid,
        if (promiseDate != null) 'promiseDate': promiseDate,
      },
    );
    return response.data['paymentId'] as String;
  }

  Future<Payment> uploadPaymentProof({
    required String paymentId,
    required String base64Image,
    String? note,
    double? amountPaid,
    String? promiseDate,
  }) async {
    final response = await _apiClient.dio.post(
      '/tenant/payments/$paymentId/submit-proof',
      data: {
        'proofUrl': 'data:image/jpeg;base64,$base64Image',
        if (note != null) 'note': note,
        if (amountPaid != null) 'amountPaid': amountPaid,
        if (promiseDate != null) 'promiseDate': promiseDate,
      },
    );
    return Payment.fromJson(response.data['payment']);
  }

  Future<Payment> requestPaymentPlan({
    required String paymentId,
    required String proposal,
  }) async {
    final response = await _apiClient.dio.post(
      '/tenant/payments/$paymentId/request-payment-plan',
      data: {
        'proposal': proposal,
      },
    );
    return Payment.fromJson(response.data['payment']);
  }

  Future<List<MaintenanceMessage>> getMaintenanceMessages(String requestId) async {
    final response = await _apiClient.dio.get('/tenant/maintenance/$requestId/messages');
    final List data = response.data['messages'];
    return data.map((json) => MaintenanceMessage.fromJson(json)).toList();
  }

  Future<MaintenanceMessage> sendMaintenanceMessage(String requestId, String content) async {
    final response = await _apiClient.dio.post(
      '/tenant/maintenance/$requestId/messages',
      data: {'content': content},
    );
    return MaintenanceMessage.fromJson(response.data['message']);
  }

  Future<void> respondToRenewalOffer(String leaseId, String offerId, bool accept) async {
    await _apiClient.dio.put(
      '/tenant/leases/$leaseId/renewal-offers/$offerId/respond',
      data: {'accept': accept},
    );
  }

  Future<void> approveLease(
    String leaseId,
    String signatureUrl, {
    String? passportPhotoUrl,
    String? signedDocUrl,
  }) async {
    await _apiClient.dio.post(
      '/tenant/leases/$leaseId/approve',
      data: {
        'signatureUrl': signatureUrl,
        if (passportPhotoUrl != null && passportPhotoUrl.isNotEmpty)
          'passportPhotoUrl': passportPhotoUrl,
        if (signedDocUrl != null && signedDocUrl.isNotEmpty)
          'signedDocUrl': signedDocUrl,
      },
    );
  }

  Future<void> rejectLease(String leaseId, String reason) async {
    await _apiClient.dio.post(
      '/tenant/leases/$leaseId/reject',
      data: {'reason': reason},
    );
  }
}
