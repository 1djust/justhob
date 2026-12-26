import 'dart:async';
import 'dart:io' show Platform;

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';

import '../network/api_client.dart';

/// Fire-and-forget global crash & uncaught async error reporter for Flutter.
///
/// Sends sanitized telemetry (`source: "mobile"`) to `POST /api/public/logs`
/// without creating persistent background timers so integration tests settle cleanly.
class MobileErrorReporter {
  MobileErrorReporter._();

  static const int maxReportsPerSession = 15;
  static const Duration dedupeWindow = Duration(seconds: 60);
  static const int maxMessageChars = 1800;
  static const int maxStackChars = 4500;

  static final RegExp _controlCharsPattern = RegExp(
    r'[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]',
  );
  static final RegExp _bearerTokenPattern = RegExp(
    r'Bearer\s+[A-Za-z0-9\-._~+/]+=*',
    caseSensitive: false,
  );
  static final RegExp _jwtPattern = RegExp(
    r'eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}(?:\.[A-Za-z0-9_-]+)?',
  );
  static final RegExp _pathTraversalPattern = RegExp(r'\.\.[\\/]');

  static final Map<String, DateTime> _recentMessages = <String, DateTime>{};
  static int _sessionReportCount = 0;

  static String _scrubText(String input) {
    return input
        .replaceAll(_controlCharsPattern, '')
        .replaceAll(_bearerTokenPattern, 'Bearer [REDACTED]')
        .replaceAll(_jwtPattern, '[REDACTED]')
        .replaceAll(_pathTraversalPattern, '[up]/');
  }

  /// Strips control chars, Bearer/JWT secrets, and `../` segments so reports
  /// never trip API path-traversal WAF rules, then clamps to [maxMessageChars].
  @visibleForTesting
  static String sanitizeMessage(String raw) {
    final cleaned = _scrubText(raw).trim();
    if (cleaned.isEmpty) return 'Unknown mobile error';
    if (cleaned.length <= maxMessageChars) return cleaned;
    return cleaned.substring(0, maxMessageChars);
  }

  /// Sanitizes and clamps a stack trace to [maxStackChars], or returns null if empty.
  @visibleForTesting
  static String? sanitizeStackTrace(StackTrace? stackTrace) {
    if (stackTrace == null) return null;
    final cleaned = _scrubText(stackTrace.toString()).trim();
    if (cleaned.isEmpty) return null;
    if (cleaned.length <= maxStackChars) return cleaned;
    return cleaned.substring(0, maxStackChars);
  }

  /// Deduplicates identical messages inside [dedupeWindow] and enforces [maxReportsPerSession].
  @visibleForTesting
  static bool shouldReport(String cleanMessage, {DateTime? now}) {
    final currentTime = now ?? DateTime.now();

    _recentMessages.removeWhere(
      (_, timestamp) => currentTime.difference(timestamp) >= dedupeWindow,
    );

    if (_sessionReportCount >= maxReportsPerSession) {
      return false;
    }

    final previous = _recentMessages[cleanMessage];
    if (previous != null && currentTime.difference(previous) < dedupeWindow) {
      return false;
    }

    _recentMessages[cleanMessage] = currentTime;
    _sessionReportCount += 1;
    return true;
  }

  @visibleForTesting
  static void resetForTesting() {
    _recentMessages.clear();
    _sessionReportCount = 0;
  }

  /// Reports an uncaught error to `POST /api/public/logs`. Never throws.
  static Future<void> reportError(
    Object error, {
    StackTrace? stackTrace,
    Map<String, dynamic>? context,
    Dio? dioOverride,
    bool allowInDebug = false,
  }) async {
    try {
      // Prevent infinite recursion if reporting itself fails
      if (error is DioException &&
          error.requestOptions.path.contains('/public/logs')) {
        return;
      }

      if (dioOverride == null) {
        if (kDebugMode && !allowInDebug) return;
        if (!kIsWeb && Platform.environment.containsKey('FLUTTER_TEST')) {
          return;
        }
        if (!ApiClient().isInitialized) return;
      }

      final cleanMessage = sanitizeMessage(error.toString());
      if (!shouldReport(cleanMessage)) return;

      final cleanStack = sanitizeStackTrace(stackTrace);
      final safeContext = <String, dynamic>{
        'platform': kIsWeb ? 'web' : Platform.operatingSystem,
        if (context != null) ...context,
      }..remove('user');

      final dio = dioOverride ?? ApiClient().dio;
      final payload = <String, dynamic>{
        'level': 'error',
        'message': cleanMessage,
        'source': 'mobile',
        if (cleanStack != null) 'stack': cleanStack,
        'context': safeContext,
      };

      await dio.post<dynamic>(
        '/public/logs',
        data: payload,
        options: Options(
          sendTimeout: const Duration(seconds: 6),
          receiveTimeout: const Duration(seconds: 6),
        ),
      );
    } catch (_) {
      // Telemetry must never crash or interfere with app execution
    }
  }
}
