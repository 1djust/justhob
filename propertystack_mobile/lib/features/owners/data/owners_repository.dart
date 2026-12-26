import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import '../../../../core/network/api_client.dart';
import '../../../../core/utils/error_message.dart';
import '../domain/owner_model.dart';

class OwnersRepository {
  final ApiClient _apiClient;

  OwnersRepository(this._apiClient);

  /// Fetch all owners/landlords for a given workspace
  Future<List<OwnerModel>> fetchOwners(String workspaceId) async {
    try {
      final response = await _apiClient.dio.get(
        '/workspaces/$workspaceId/owners',
      );

      if (response.statusCode == 200) {
        final List<dynamic> list = response.data['owners'] ?? [];
        return list
            .map((json) => OwnerModel.fromApiJson(json as Map<String, dynamic>))
            .toList();
      }
      return [];
    } on DioException catch (e) {
      debugPrint('[OwnersRepository] fetchOwners error: $e');
      final message = extractApiErrorMessage(
        e.response?.data,
        statusCode: e.response?.statusCode,
        fallback: 'Failed to load owners.',
      );
      throw Exception(message);
    } catch (e) {
      debugPrint('[OwnersRepository] fetchOwners unexpected error: $e');
      throw Exception('Failed to load owners: ${e.toString()}');
    }
  }

  /// Add a new owner/landlord to the workspace
  Future<Map<String, dynamic>> addOwner(
    String workspaceId, {
    required String name,
    required String email,
    String? address,
    String? occupation,
    String? password,
    String? payoutStrategy,
    String? bankCode,
    String? accountNumber,
    String? accountName,
  }) async {
    try {
      final response = await _apiClient.dio.post(
        '/workspaces/$workspaceId/owners',
        data: {
          'name': name,
          'email': email,
          if (address != null && address.trim().isNotEmpty)
            'address': address.trim(),
          if (occupation != null && occupation.trim().isNotEmpty)
            'occupation': occupation.trim(),
          if (password != null && password.isNotEmpty) 'password': password,
          if (payoutStrategy != null) 'payoutStrategy': payoutStrategy,
          if (bankCode != null) 'bankCode': bankCode,
          if (accountNumber != null) 'accountNumber': accountNumber,
          if (accountName != null) 'accountName': accountName,
        },
      );

      if (response.statusCode == 201 || response.statusCode == 200) {
        return {
          'owner': response.data['owner'],
          'inviteSent': response.data['inviteSent'] == true,
        };
      }
      throw Exception('Unexpected response code: ${response.statusCode}');
    } on DioException catch (e) {
      debugPrint('[OwnersRepository] addOwner error: $e');
      final message = extractApiErrorMessage(
        e.response?.data,
        statusCode: e.response?.statusCode,
        fallback: 'Failed to add owner.',
      );
      throw Exception(message);
    } catch (e) {
      throw Exception('Failed to add owner: ${e.toString()}');
    }
  }

  /// Update owner details (profile metadata, bank settlement, payout strategy)
  Future<Map<String, dynamic>> updateOwner(
    String workspaceId,
    String ownerId, {
    String? name,
    String? address,
    String? occupation,
    String? payoutStrategy,
    String? bankCode,
    String? accountNumber,
    String? accountName,
    String? reason,
  }) async {
    try {
      final response = await _apiClient.dio.put(
        '/workspaces/$workspaceId/owners/$ownerId',
        data: {
          if (name != null && name.trim().isNotEmpty) 'name': name.trim(),
          if (address != null) 'address': address.trim(),
          if (occupation != null) 'occupation': occupation.trim(),
          if (payoutStrategy != null) 'payoutStrategy': payoutStrategy,
          if (bankCode != null) 'bankCode': bankCode,
          if (accountNumber != null) 'accountNumber': accountNumber,
          if (accountName != null) 'accountName': accountName,
          if (reason != null && reason.trim().isNotEmpty)
            'reason': reason.trim(),
        },
      );

      if (response.statusCode != 200) {
        throw Exception('Failed to update owner settings.');
      }
      if (response.data is Map<String, dynamic>) {
        return response.data as Map<String, dynamic>;
      }
      return {'success': true, 'requiresApproval': false};
    } on DioException catch (e) {
      debugPrint('[OwnersRepository] updateOwner error: $e');
      final message = extractApiErrorMessage(
        e.response?.data,
        statusCode: e.response?.statusCode,
        fallback: 'Failed to update owner settings.',
      );
      throw Exception(message);
    } catch (e) {
      throw Exception('Failed to update owner: ${e.toString()}');
    }
  }

  /// Delete an owner from the workspace
  Future<void> deleteOwner(String workspaceId, String ownerId) async {
    try {
      final response = await _apiClient.dio.delete(
        '/workspaces/$workspaceId/owners/$ownerId',
      );

      if (response.statusCode != 200) {
        throw Exception('Failed to delete owner.');
      }
    } on DioException catch (e) {
      debugPrint('[OwnersRepository] deleteOwner error: $e');
      final message = extractApiErrorMessage(
        e.response?.data,
        statusCode: e.response?.statusCode,
        fallback: 'Failed to remove owner.',
      );
      throw Exception(message);
    } catch (e) {
      throw Exception('Failed to delete owner: ${e.toString()}');
    }
  }

  /// Resend invitation email to an owner
  Future<Map<String, dynamic>> resendInvite(
    String workspaceId,
    String ownerId,
  ) async {
    try {
      final response = await _apiClient.dio.post(
        '/workspaces/$workspaceId/owners/$ownerId/resend-invite',
        data: {},
      );

      if (response.statusCode == 200 && response.data is Map) {
        return response.data as Map<String, dynamic>;
      }
      throw Exception('Unexpected response code: ${response.statusCode}');
    } on DioException catch (e) {
      debugPrint('[OwnersRepository] resendInvite error: $e');
      final message = extractApiErrorMessage(
        e.response?.data,
        statusCode: e.response?.statusCode,
        fallback: 'Failed to resend invitation.',
      );
      throw Exception(message);
    } catch (e) {
      throw Exception('Failed to resend invitation: ${e.toString()}');
    }
  }
}
