import 'dart:async';
import 'dart:convert';
import 'package:dio/dio.dart';

/// Safely extracts a human-readable error message from either the structured API
/// envelope (`{ error: { message, code } }`) or legacy formats (`{ error: "..." }`,
/// `{ message: "..." }`). Never returns raw Dart Map strings.
String extractApiErrorMessage(
  Object? rawData, {
  int? statusCode,
  String fallback = 'Request could not be completed. Please try again.',
}) {
  dynamic data = rawData;
  if (data is String && data.trim().startsWith('{')) {
    try {
      data = jsonDecode(data);
    } catch (_) {
      // Non-JSON payload; fall through to status/fallback handling
    }
  }

  if (data is Map) {
    final err = data['error'];
    if (err is Map && err['message'] != null) {
      final msg = err['message'].toString().trim();
      if (msg.isNotEmpty) return msg;
    } else if (err is String && err.trim().isNotEmpty) {
      return err.trim();
    }

    if (data['message'] != null) {
      final msg = data['message'].toString().trim();
      if (msg.isNotEmpty) return msg;
    }
  }

  if (statusCode == 502 || statusCode == 503 || statusCode == 504) {
    return 'Service is temporarily unavailable. Please try again shortly.';
  }

  return fallback;
}

String getFriendlyErrorMessage(
  Object error, {
  String fallback = 'An unexpected error occurred. Please try again.',
}) {
  if (error is DioException) {
    if (error.response?.statusCode == 401) {
      return 'Your session has expired. Please log in again.';
    } else if (error.type == DioExceptionType.connectionTimeout ||
        error.type == DioExceptionType.sendTimeout ||
        error.type == DioExceptionType.receiveTimeout) {
      return 'The service took too long to respond. Please try again.';
    } else if (error.type == DioExceptionType.connectionError) {
      return 'Unable to reach PropertyStack right now. Please check your internet connection or try again shortly.';
    } else if (error.response != null) {
      return extractApiErrorMessage(
        error.response?.data,
        statusCode: error.response?.statusCode,
        fallback:
            'Server error (${error.response?.statusCode}). Please try again shortly.',
      );
    }
    return 'Unable to reach PropertyStack right now. Please try again.';
  }
  return fallback;
}

String getStorageUploadErrorMessage(Object error) {
  if (error is DioException && error.response?.statusCode == 413) {
    return 'This file exceeds the maximum allowed upload size.';
  }
  return 'File storage is temporarily unavailable right now. Please try again shortly.';
}

Future<void> reportMobileStorageUploadFailure(Dio apiDio, Object error) async {
  final int? statusCode =
      error is DioException ? error.response?.statusCode : null;
  unawaited(
    apiDio
        .post(
          '/uploads/report-failure',
          data: {
            'statusCode': statusCode ?? 0,
            'operation': 'upload',
            'reason': 'Mobile direct storage PUT failed',
          },
        )
        .then((_) {}, onError: (_) {}),
  );
}
