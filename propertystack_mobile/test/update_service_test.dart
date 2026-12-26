import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:propertystack_mobile/core/services/update_service.dart';

class _FakeHttpClientAdapter implements HttpClientAdapter {
  final List<int> bodyBytes;
  int fetchCount = 0;

  _FakeHttpClientAdapter({
    required this.bodyBytes,
  });

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    fetchCount++;
    final half = bodyBytes.length ~/ 2;
    final chunks = <Uint8List>[
      if (half > 0) Uint8List.fromList(bodyBytes.sublist(0, half)),
      Uint8List.fromList(bodyBytes.sublist(half)),
    ];
    return ResponseBody(
      Stream<Uint8List>.fromIterable(chunks),
      200,
      headers: {
        Headers.contentLengthHeader: [bodyBytes.length.toString()],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  group('UpdateInfo ABI & version comparison', () {
    test('normalizes Flutter split-per-abi versionCode offsets', () {
      expect(UpdateInfo.normalizeBuildNumber(27), 27);
      expect(UpdateInfo.normalizeBuildNumber(1027), 27); // armeabi-v7a
      expect(UpdateInfo.normalizeBuildNumber(2027), 27); // arm64-v8a
      expect(UpdateInfo.normalizeBuildNumber(4027), 27); // x86_64
    });

    test('does not trigger false update when emulator build 27 matches server 2027', () {
      expect(
        UpdateInfo.isServerUpdateNewer(
          serverVersion: '0.3.9',
          serverBuild: 2027,
          localVersion: '0.3.9',
          localBuild: 27,
        ),
        isFalse,
      );
    });

    test('does not trigger infinite update loop on 32-bit armeabi-v7a build 1027', () {
      expect(
        UpdateInfo.isServerUpdateNewer(
          serverVersion: '0.3.9',
          serverBuild: 2027,
          localVersion: '0.3.9',
          localBuild: 1027,
        ),
        isFalse,
      );
    });

    test('triggers update when server semantic version or base build is newer', () {
      expect(
        UpdateInfo.isServerUpdateNewer(
          serverVersion: '0.4.0',
          serverBuild: 2028,
          localVersion: '0.3.9',
          localBuild: 2027,
        ),
        isTrue,
      );

      expect(
        UpdateInfo.isServerUpdateNewer(
          serverVersion: '0.3.9',
          serverBuild: 2028,
          localVersion: '0.3.9',
          localBuild: 27,
        ),
        isTrue,
      );
    });

    test('does not downgrade newer local development version', () {
      expect(
        UpdateInfo.isServerUpdateNewer(
          serverVersion: '0.3.9',
          serverBuild: 2027,
          localVersion: '0.4.0',
          localBuild: 28,
        ),
        isFalse,
      );
    });
  });

  group('UpdateInfo metadata & SHA-256 validation', () {
    test('parses sha256, highlights, and direct APK flag', () {
      const validSha =
          '9E2436DC344EE49C32E287CAA480E8DFFF768D9C0039C728C1A35A528C12D7E4';
      final info = UpdateInfo.fromJson({
        'latestVersion': '0.3.12',
        'latestBuildNumber': 2030,
        'isMandatory': false,
        'downloadUrl':
            'https://propertystack.vercel.app/downloads/propertystack-tenant.apk',
        'sha256': validSha,
        'releaseNotes': 'Bug fixes.',
        'highlights': ['  In-app updates  ', '', 'Faster PIN unlock'],
      });

      expect(info.sha256, validSha.toLowerCase());
      expect(info.highlights, ['In-app updates', 'Faster PIN unlock']);
      expect(info.isDirectApkDownload, isTrue);
    });

    test('rejects invalid sha256 and marks non-APK URL as non-direct', () {
      expect(UpdateInfo.isValidSha256('abc123'), isFalse);
      expect(UpdateInfo.isValidSha256('z' * 64), isFalse);
      expect(UpdateInfo.isValidSha256('a' * 64), isTrue);

      final info = UpdateInfo.fromJson({
        'latestVersion': '0.3.12',
        'latestBuildNumber': 2030,
        'isMandatory': true,
        'downloadUrl': 'https://evil.example.com/app.apk',
        'sha256': 'not-a-hash',
      });

      expect(info.sha256, isNull);
      expect(info.downloadUrl, 'https://propertystack.vercel.app/download');
      expect(info.isDirectApkDownload, isFalse);
    });
  });

  group('UpdateService APK download & cleanup', () {
    late Directory tempDir;

    setUp(() async {
      tempDir = await Directory.systemTemp.createTemp('ps_update_test_');
    });

    tearDown(() async {
      if (await tempDir.exists()) {
        await tempDir.delete(recursive: true);
      }
    });

    test('downloads valid APK, reports progress, and verifies SHA-256', () async {
      final apkBytes = <int>[0x50, 0x4B, 0x03, 0x04, ...utf8.encode('propertystack-apk')];
      final expectedSha = sha256.convert(apkBytes).toString();
      final dio = Dio()
        ..httpClientAdapter = _FakeHttpClientAdapter(bodyBytes: apkBytes);
      final service = UpdateService(dio: dio);

      final info = UpdateInfo(
        latestVersion: '0.3.12',
        latestBuildNumber: 2030,
        isMandatory: false,
        downloadUrl:
            'https://propertystack.vercel.app/downloads/propertystack-tenant.apk',
        releaseNotes: 'Test update',
        sha256: expectedSha,
      );

      final progressEvents = <int>[];
      final file = await service.downloadUpdateApk(
        info,
        targetDirectory: tempDir,
        onProgress: (received, _) => progressEvents.add(received),
      );

      expect(await file.exists(), isTrue);
      expect(await file.readAsBytes(), apkBytes);
      expect(progressEvents, isNotEmpty);
      expect(File('${file.path}.part').existsSync(), isFalse);
    });

    test('rejects mismatched SHA-256 and deletes temporary file', () async {
      final apkBytes = <int>[0x50, 0x4B, 0x03, 0x04, 1, 2, 3, 4, 5];
      final dio = Dio()
        ..httpClientAdapter = _FakeHttpClientAdapter(bodyBytes: apkBytes);
      final service = UpdateService(dio: dio);

      final info = UpdateInfo(
        latestVersion: '0.3.12',
        latestBuildNumber: 2030,
        isMandatory: false,
        downloadUrl:
            'https://propertystack.vercel.app/downloads/propertystack-tenant.apk',
        releaseNotes: 'Test update',
        sha256: '0' * 64,
      );

      await expectLater(
        () => service.downloadUpdateApk(
          info,
          targetDirectory: tempDir,
          onProgress: (_, __) {},
        ),
        throwsA(isA<UpdateException>()),
      );

      final updatesDir = Directory('${tempDir.path}/app_updates');
      expect(updatesDir.listSync(), isEmpty);
    });

    test('rejects non-APK HTML payload missing PK magic bytes', () async {
      final htmlBytes = utf8.encode('<!doctype html><html>error</html>');
      final dio = Dio()
        ..httpClientAdapter = _FakeHttpClientAdapter(bodyBytes: htmlBytes);
      final service = UpdateService(dio: dio);

      final info = UpdateInfo(
        latestVersion: '0.3.12',
        latestBuildNumber: 2030,
        isMandatory: false,
        downloadUrl:
            'https://propertystack.vercel.app/downloads/propertystack-tenant.apk',
        releaseNotes: 'Test update',
      );

      await expectLater(
        () => service.downloadUpdateApk(
          info,
          targetDirectory: tempDir,
          onProgress: (_, __) {},
        ),
        throwsA(isA<UpdateException>()),
      );

      final updatesDir = Directory('${tempDir.path}/app_updates');
      expect(updatesDir.listSync(), isEmpty);
    });

    test('rejects untrusted download URL', () async {
      final service = UpdateService();
      final info = UpdateInfo(
        latestVersion: '0.3.12',
        latestBuildNumber: 2030,
        isMandatory: false,
        downloadUrl: 'https://untrusted.example.com/app.apk',
        releaseNotes: 'Test update',
      );

      await expectLater(
        () => service.downloadUpdateApk(
          info,
          targetDirectory: tempDir,
          onProgress: (_, __) {},
        ),
        throwsA(isA<UpdateException>()),
      );
    });

    test('cleanupOldUpdateApks deletes cached .apk and .part files', () async {
      final updatesDir = Directory('${tempDir.path}/app_updates');
      await updatesDir.create(recursive: true);
      final oldApk = File('${updatesDir.path}/old.apk')..writeAsStringSync('apk');
      final oldPart = File('${updatesDir.path}/old.apk.part')
        ..writeAsStringSync('part');

      await UpdateService().cleanupOldUpdateApks(targetDirectory: tempDir);

      expect(await oldApk.exists(), isFalse);
      expect(await oldPart.exists(), isFalse);
    });

    test('downloadUpdateApk reuses verified cached APK without re-downloading',
        () async {
      final apkBytes = <int>[
        0x50,
        0x4B,
        0x03,
        0x04,
        ...utf8.encode('cached-propertystack-apk'),
      ];
      final expectedSha = sha256.convert(apkBytes).toString();
      final adapter = _FakeHttpClientAdapter(bodyBytes: apkBytes);
      final dio = Dio()..httpClientAdapter = adapter;
      final service = UpdateService(dio: dio);

      final info = UpdateInfo(
        latestVersion: '0.3.12',
        latestBuildNumber: 2030,
        isMandatory: false,
        downloadUrl:
            'https://propertystack.vercel.app/downloads/propertystack-tenant.apk',
        releaseNotes: 'Test update',
        sha256: expectedSha,
      );

      final first = await service.downloadUpdateApk(
        info,
        targetDirectory: tempDir,
        onProgress: (_, __) {},
      );
      expect(adapter.fetchCount, 1);
      expect(await first.exists(), isTrue);

      int? reportedReceived;
      int? reportedTotal;
      final second = await service.downloadUpdateApk(
        info,
        targetDirectory: tempDir,
        onProgress: (r, t) {
          reportedReceived = r;
          reportedTotal = t;
        },
      );
      expect(adapter.fetchCount, 1);
      expect(second.path, first.path);
      expect(reportedReceived, apkBytes.length);
      expect(reportedTotal, apkBytes.length);
    });

    test(
        'cleanupOldUpdateApks preserves newer pending APK and removes older or .part files',
        () async {
      final updatesDir = Directory('${tempDir.path}/app_updates');
      await updatesDir.create(recursive: true);

      final pendingNewer = File(
        '${updatesDir.path}/propertystack-0.3.12-2030.apk',
      )..writeAsStringSync('newer');
      final sameInstalled = File(
        '${updatesDir.path}/propertystack-0.3.11-2029.apk',
      )..writeAsStringSync('same');
      final olderInstalled = File(
        '${updatesDir.path}/propertystack-0.3.10-2028.apk',
      )..writeAsStringSync('older');
      final stalePart = File(
        '${updatesDir.path}/propertystack-0.3.12-2030.apk.part',
      )..writeAsStringSync('part');

      await UpdateService().cleanupOldUpdateApks(
        targetDirectory: tempDir,
        currentVersion: '0.3.11',
        currentBuildNumber: 2029,
      );

      expect(await pendingNewer.exists(), isTrue);
      expect(await sameInstalled.exists(), isFalse);
      expect(await olderInstalled.exists(), isFalse);
      expect(await stalePart.exists(), isFalse);
    });
  });
}
