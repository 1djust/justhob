import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:propertystack_mobile/core/services/mobile_error_reporter.dart';

class _RecordingAdapter implements HttpClientAdapter {
  final List<RequestOptions> requests = <RequestOptions>[];

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    requests.add(options);
    return ResponseBody.fromString(
      jsonEncode(<String, dynamic>{'success': true, 'id': 'log-1'}),
      201,
      headers: <String, List<String>>{
        Headers.contentTypeHeader: <String>['application/json'],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  setUp(() {
    MobileErrorReporter.resetForTesting();
  });

  group('MobileErrorReporter sanitization', () {
    test('normalizes path traversal segments and redacts Bearer/JWT secrets', () {
      const fakeJwt =
          'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEyMyJ9.signaturePartXYZ';
      final raw =
          'Error ../../src/auth.dart ..\\secret.dart Bearer mySecretToken123 $fakeJwt\x00';

      final msg = MobileErrorReporter.sanitizeMessage(raw);
      expect(msg, isNot(contains('../')));
      expect(msg, isNot(contains(r'..\')));
      expect(msg, contains('[up]/'));
      expect(msg, isNot(contains('mySecretToken123')));
      expect(msg, contains('Bearer [REDACTED]'));
      expect(msg, isNot(contains('signaturePartXYZ')));
      expect(msg, isNot(contains('\x00')));

      final stack = MobileErrorReporter.sanitizeStackTrace(
        StackTrace.fromString(
          '#0   foo (package:app/../../widgets/a.dart:10:5)\n#1   bar ($fakeJwt)',
        ),
      );
      expect(stack, isNotNull);
      expect(stack, isNot(contains('../')));
      expect(stack, contains('[up]/'));
      expect(stack, isNot(contains('signaturePartXYZ')));
    });

    test('clamps message to 1800 chars and stack trace to 4500 chars', () {
      final longMsg = MobileErrorReporter.sanitizeMessage('A' * 2500);
      expect(longMsg.length, MobileErrorReporter.maxMessageChars);

      final longStack = MobileErrorReporter.sanitizeStackTrace(
        StackTrace.fromString('S' * 6000),
      );
      expect(longStack, isNotNull);
      expect(longStack!.length, MobileErrorReporter.maxStackChars);
    });
  });

  group('MobileErrorReporter deduplication and session cap', () {
    test('deduplicates identical messages within 60 seconds', () {
      final t0 = DateTime(2026, 12, 26, 12, 0, 0);
      expect(MobileErrorReporter.shouldReport('Null check error', now: t0), isTrue);
      expect(
        MobileErrorReporter.shouldReport(
          'Null check error',
          now: t0.add(const Duration(seconds: 30)),
        ),
        isFalse,
      );
      expect(
        MobileErrorReporter.shouldReport(
          'Null check error',
          now: t0.add(const Duration(seconds: 61)),
        ),
        isTrue,
      );
    });

    test('caps reports at maxReportsPerSession (15)', () {
      final t0 = DateTime(2026, 12, 26, 12, 0, 0);
      for (var i = 0; i < MobileErrorReporter.maxReportsPerSession; i++) {
        expect(MobileErrorReporter.shouldReport('Error #$i', now: t0), isTrue);
      }
      expect(MobileErrorReporter.shouldReport('Error #overflow', now: t0), isFalse);
    });
  });

  group('MobileErrorReporter.reportError', () {
    test('posts sanitized mobile payload, strips user from context, and guards recursion', () async {
      final adapter = _RecordingAdapter();
      final dio = Dio(BaseOptions(baseUrl: 'https://example.test/api'))
        ..httpClientAdapter = adapter;

      await MobileErrorReporter.reportError(
        'Widget build failed ../foo.dart',
        stackTrace: StackTrace.fromString('#0 build (../screen.dart:12:4)'),
        context: <String, dynamic>{
          'origin': 'FlutterError.onError',
          'user': <String, dynamic>{'id': 'spoofed-id'},
        },
        dioOverride: dio,
        allowInDebug: true,
      );

      expect(adapter.requests, hasLength(1));
      final req = adapter.requests.first;
      expect(req.path, '/public/logs');
      expect(req.method, 'POST');
      final body = req.data as Map<String, dynamic>;
      expect(body['source'], 'mobile');
      expect(body['level'], 'error');
      expect(body['message'], contains('[up]/foo.dart'));
      expect(body['stack'], contains('[up]/screen.dart'));
      final ctx = body['context'] as Map<String, dynamic>;
      expect(ctx['origin'], 'FlutterError.onError');
      expect(ctx.containsKey('user'), isFalse);

      // Recursion guard: DioException originating from /public/logs is ignored
      await MobileErrorReporter.reportError(
        DioException(
          requestOptions: RequestOptions(path: '/public/logs'),
          type: DioExceptionType.connectionError,
        ),
        dioOverride: dio,
        allowInDebug: true,
      );
      expect(adapter.requests, hasLength(1));
    });
  });
}
