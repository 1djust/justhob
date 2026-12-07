import 'dart:convert';
import 'package:dio/dio.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:flutter/foundation.dart';

class UpdateInfo {
  final String latestVersion;
  final int latestBuildNumber;
  final bool isMandatory;
  final String downloadUrl;
  final String releaseNotes;

  UpdateInfo({
    required this.latestVersion,
    required this.latestBuildNumber,
    required this.isMandatory,
    required this.downloadUrl,
    required this.releaseNotes,
  });

  static const Set<String> allowedDownloadHosts = {
    'propertystack.vercel.app',
    'justhob.vercel.app',
    'github.com',
    'objects.githubusercontent.com',
  };

  static bool isTrustedDownloadUrl(String rawUrl) {
    try {
      final uri = Uri.parse(rawUrl);
      return uri.scheme == 'https' &&
          allowedDownloadHosts.contains(uri.host.toLowerCase());
    } catch (_) {
      return false;
    }
  }

  /// Strips Flutter's `--split-per-abi` architecture multiplier (+1000 armeabi-v7a,
  /// +2000 arm64-v8a, +3000 x86, +4000 x86_64) so base pubspec build numbers
  /// compare consistently across all CPU architectures and non-split builds.
  static int normalizeBuildNumber(int rawBuild) {
    if (rawBuild >= 1000 && rawBuild < 10000 && rawBuild % 1000 != 0) {
      return rawBuild % 1000;
    }
    return rawBuild;
  }

  static int _compareSemver(String a, String b) {
    List<int> parseParts(String version) {
      final core = version.trim().split(RegExp(r'[-+]')).first;
      return core
          .split('.')
          .map((part) => int.tryParse(part.trim()) ?? 0)
          .toList();
    }

    final aParts = parseParts(a);
    final bParts = parseParts(b);
    final maxLen = aParts.length > bParts.length ? aParts.length : bParts.length;

    for (var i = 0; i < maxLen; i++) {
      final aVal = i < aParts.length ? aParts[i] : 0;
      final bVal = i < bParts.length ? bParts[i] : 0;
      if (aVal != bVal) {
        return aVal.compareTo(bVal);
      }
    }
    return 0;
  }

  static bool isServerUpdateNewer({
    required String serverVersion,
    required int serverBuild,
    required String localVersion,
    required int localBuild,
  }) {
    final versionCmp = _compareSemver(serverVersion, localVersion);
    if (versionCmp > 0) return true;
    if (versionCmp < 0) return false;
    return normalizeBuildNumber(serverBuild) > normalizeBuildNumber(localBuild);
  }

  factory UpdateInfo.fromJson(Map<String, dynamic> json) {
    final rawUrl = (json['downloadUrl'] as String?) ?? '';
    final candidateUrl = rawUrl.startsWith('http')
        ? rawUrl
        : 'https://propertystack.vercel.app$rawUrl';
    final safeDownloadUrl = isTrustedDownloadUrl(candidateUrl)
        ? candidateUrl
        : 'https://propertystack.vercel.app/download';

    return UpdateInfo(
      latestVersion: json['latestVersion'] ?? '1.0.0',
      latestBuildNumber: json['latestBuildNumber'] ?? 1,
      isMandatory: json['isMandatory'] ?? false,
      downloadUrl: safeDownloadUrl,
      releaseNotes: json['releaseNotes'] ?? 'A new update is available.',
    );
  }
}

class UpdateService {
  final Dio _dio = Dio(BaseOptions(
    connectTimeout: const Duration(seconds: 15),
    receiveTimeout: const Duration(seconds: 15),
  ));

  Future<UpdateInfo?> checkForUpdate({bool skipInDebug = true}) async {
    if (skipInDebug && kDebugMode) {
      debugPrint('Update check skipped in debug mode.');
      return null;
    }

    final timestamp = DateTime.now().millisecondsSinceEpoch;
    final urls = [
      'https://propertystack.vercel.app/downloads/version.json?t=$timestamp',
      'https://justhob.vercel.app/downloads/version.json?t=$timestamp',
    ];

    for (final url in urls) {
      try {
        final response = await _dio.get(
          url,
          options: Options(
            responseType: ResponseType.plain,
            followRedirects: true,
            headers: {
              'Cache-Control': 'no-cache, no-store, must-revalidate',
              'Pragma': 'no-cache',
            },
            validateStatus: (status) => status != null && status < 400,
          ),
        );

        if (response.data != null) {
          final dynamic rawData = response.data;
          final Map<String, dynamic> data = rawData is String
              ? jsonDecode(rawData) as Map<String, dynamic>
              : rawData as Map<String, dynamic>;

          final serverInfo = UpdateInfo.fromJson(data);

          final packageInfo = await PackageInfo.fromPlatform();
          final localVersion = packageInfo.version;
          final localBuildNumber = int.tryParse(packageInfo.buildNumber) ?? 0;

          debugPrint(
            'Update check: server=${serverInfo.latestVersion}+${serverInfo.latestBuildNumber} '
            '(norm ${UpdateInfo.normalizeBuildNumber(serverInfo.latestBuildNumber)}), '
            'local=$localVersion+$localBuildNumber '
            '(norm ${UpdateInfo.normalizeBuildNumber(localBuildNumber)})',
          );

          if (UpdateInfo.isServerUpdateNewer(
            serverVersion: serverInfo.latestVersion,
            serverBuild: serverInfo.latestBuildNumber,
            localVersion: localVersion,
            localBuild: localBuildNumber,
          )) {
            return serverInfo;
          }
        }
      } catch (e) {
        debugPrint('Failed to check for updates from $url: $e');
      }
    }
    return null;
  }
}
