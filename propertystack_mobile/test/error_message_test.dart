import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:propertystack_mobile/core/utils/error_message.dart';

void main() {
  group('extractApiErrorMessage & getFriendlyErrorMessage', () {
    test('extracts message from structured nested API error envelope', () {
      final result = extractApiErrorMessage({
        'success': false,
        'error': {
          'message': 'Email delivery is temporarily unavailable right now.',
          'code': 'EMAIL_DELIVERY_FAILED',
        },
      });

      expect(result, 'Email delivery is temporarily unavailable right now.');
      expect(result.contains('{'), isFalse);
    });

    test('extracts legacy string error format', () {
      final result = extractApiErrorMessage({'error': 'Invalid credentials'});

      expect(result, 'Invalid credentials');
    });

    test('returns friendly unavailability message for non-JSON 503 DioException', () {
      final requestOptions = RequestOptions(path: '/auth/login');
      final error = DioException(
        requestOptions: requestOptions,
        type: DioExceptionType.badResponse,
        response: Response(
          requestOptions: requestOptions,
          statusCode: 503,
          data: '<html>Bad Gateway</html>',
        ),
      );

      expect(
        getFriendlyErrorMessage(error),
        'Service is temporarily unavailable. Please try again shortly.',
      );
    });

    test('returns clear outage-safe message for connectionError', () {
      final error = DioException(
        requestOptions: RequestOptions(path: '/workspaces'),
        type: DioExceptionType.connectionError,
      );

      expect(
        getFriendlyErrorMessage(error),
        'Unable to reach PropertyStack right now. Please check your internet connection or try again shortly.',
      );
    });
  });
}
