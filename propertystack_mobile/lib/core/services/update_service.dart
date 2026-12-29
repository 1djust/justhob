import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:path_provider/path_provider.dart';

class UpdateException implements Exception {
  final String message;

  const UpdateException(this.message);

  @override
  String toString() => message;
}

class UpdateInfo {
  final String latestVersion;
  final int latestBuildNumber;
  final bool isMandatory;
  final String downloadUrl;
  final String releaseNotes;
  final String? sha256;
  final List<String> highlights;

  UpdateInfo({
    required this.latestVersion,
    required this.latestBuildNumber,
    required this.isMandatory,
    required this.downloadUrl,
    required this.releaseNotes,
    this.sha256,
    this.highlights = const <String>[],
  });

  static const Set<String> allowedDownloadHosts = {
    'propertystack.vercel.app',
    'justhob.vercel.app',
    'github.com',
    'objects.githubusercontent.com',
  };

  static final RegExp _sha256Regex = RegExp(r'^[a-fA-F0-9]{64}$');

  static bool isValidSha256(String? value) {
    if (value == null) return false;
    return _sha256Regex.hasMatch(value.trim());
  }

  static bool isTrustedDownloadUrl(String rawUrl) {
    try {
      final uri = Uri.parse(rawUrl);
      return uri.scheme == 'https' &&
          allowedDownloadHosts.contains(uri.host.toLowerCase());
    } catch (_) {
      return false;
    }
  }

  bool get isDirectApkDownload {
    if (!isTrustedDownloadUrl(downloadUrl)) return false;
    return Uri.parse(downloadUrl).path.toLowerCase().endsWith('.apk');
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

    final rawSha = json['sha256'] as String?;
    final normalizedSha =
        isValidSha256(rawSha) ? rawSha!.trim().toLowerCase() : null;

    final rawHighlights = json['highlights'];
    final highlights = rawHighlights is List
        ? rawHighlights
            .map((item) => item.toString().trim())
            .where((item) => item.isNotEmpty)
            .toList(growable: false)
        : const <String>[];

    final rawBuild = json['latestBuildNumber'];
    final parsedBuild = rawBuild is int
        ? rawBuild
        : rawBuild is num
            ? rawBuild.toInt()
            : int.tryParse(rawBuild?.toString().trim() ?? '') ?? 1;

    return UpdateInfo(
      latestVersion: json['latestVersion']?.toString() ?? '1.0.0',
      latestBuildNumber: parsedBuild,
      isMandatory: json['isMandatory'] ?? false,
      downloadUrl: safeDownloadUrl,
      releaseNotes: json['releaseNotes'] ?? 'A new update is available.',
      sha256: normalizedSha,
      highlights: highlights,
    );
  }
}

/// Platform bridge for checking Android unknown-app install permission and launching
/// the native Package Installer sheet via a path-confined `FileProvider`.
abstract class ApkInstallerBridge {
  bool get supportsInAppApkInstall;
  Future<bool> canRequestPackageInstalls();
  Future<bool> openInstallPermissionSettings();
  Future<bool> installApk(String filePath);
}

class MethodChannelApkInstallerBridge implements ApkInstallerBridge {
  static const MethodChannel _channel =
      MethodChannel('com.propertystack.mobile/app_updater');

  const MethodChannelApkInstallerBridge();

  @override
  bool get supportsInAppApkInstall => !kIsWeb && Platform.isAndroid;

  @override
  Future<bool> canRequestPackageInstalls() async {
    if (!supportsInAppApkInstall) return false;
    try {
      final allowed = await _channel.invokeMethod<bool>(
        'canRequestPackageInstalls',
      );
      return allowed ?? false;
    } on MissingPluginException {
      return false;
    } catch (e) {
      debugPrint('[ApkInstallerBridge] canRequestPackageInstalls error: $e');
      return false;
    }
  }

  @override
  Future<bool> openInstallPermissionSettings() async {
    if (!supportsInAppApkInstall) return false;
    try {
      final opened = await _channel.invokeMethod<bool>(
        'openInstallPermissionSettings',
      );
      return opened ?? false;
    } on MissingPluginException {
      return false;
    } catch (e) {
      debugPrint(
        '[ApkInstallerBridge] openInstallPermissionSettings error: $e',
      );
      return false;
    }
  }

  @override
  Future<bool> installApk(String filePath) async {
    if (!supportsInAppApkInstall) return false;
    try {
      final launched = await _channel.invokeMethod<bool>(
        'installApk',
        <String, dynamic>{'filePath': filePath},
      );
      return launched ?? false;
    } on PlatformException catch (e) {
      debugPrint('[ApkInstallerBridge] installApk PlatformException: $e');
      throw UpdateException(
        e.message ?? 'Unable to launch the Android installer.',
      );
    } on MissingPluginException {
      return false;
    }
  }
}

class BackgroundDownloadSnapshot {
  final String status;
  final String? version;
  final int? buildNumber;
  final int receivedBytes;
  final int totalBytes;
  final String? filePath;
  final String? errorMessage;

  const BackgroundDownloadSnapshot({
    required this.status,
    this.version,
    this.buildNumber,
    this.receivedBytes = 0,
    this.totalBytes = 0,
    this.filePath,
    this.errorMessage,
  });

  bool matches(UpdateInfo info) {
    return version == info.latestVersion &&
        buildNumber == info.latestBuildNumber;
  }

  factory BackgroundDownloadSnapshot.fromMap(Map<dynamic, dynamic> map) {
    int parseInt(dynamic raw) {
      if (raw is int) return raw;
      if (raw is num) return raw.toInt();
      return int.tryParse(raw?.toString() ?? '') ?? 0;
    }

    final rawBuild = map['buildNumber'];
    return BackgroundDownloadSnapshot(
      status: (map['status'] ?? 'idle').toString(),
      version: map['version']?.toString(),
      buildNumber: rawBuild == null ? null : parseInt(rawBuild),
      receivedBytes: parseInt(map['receivedBytes']),
      totalBytes: parseInt(map['totalBytes']),
      filePath: map['filePath']?.toString(),
      errorMessage: map['errorMessage']?.toString(),
    );
  }
}

abstract class BackgroundApkDownloadBridge {
  bool get supportsBackgroundDownload;
  Future<bool> startBackgroundDownload(UpdateInfo info);
  Future<BackgroundDownloadSnapshot?> getBackgroundDownloadState(
    UpdateInfo info,
  );
  Future<void> cancelBackgroundDownload();
  Stream<BackgroundDownloadSnapshot> get downloadEvents;
}

class MethodChannelBackgroundDownloadBridge
    implements BackgroundApkDownloadBridge {
  static const MethodChannel _channel =
      MethodChannel('com.propertystack.mobile/app_updater');
  static const EventChannel _eventsChannel =
      EventChannel('com.propertystack.mobile/app_updater_events');

  const MethodChannelBackgroundDownloadBridge();

  @override
  bool get supportsBackgroundDownload => !kIsWeb && Platform.isAndroid;

  @override
  Future<bool> startBackgroundDownload(UpdateInfo info) async {
    if (!supportsBackgroundDownload) return false;
    try {
      final started = await _channel.invokeMethod<bool>(
        'startBackgroundDownload',
        <String, dynamic>{
          'url': info.downloadUrl,
          'version': info.latestVersion,
          'buildNumber': info.latestBuildNumber,
          'sha256': info.sha256,
        },
      );
      return started ?? false;
    } on PlatformException catch (e) {
      debugPrint(
        '[BackgroundDownloadBridge] startBackgroundDownload error: $e',
      );
      throw UpdateException(
        e.message ?? 'Unable to start background update download.',
      );
    } on MissingPluginException {
      return false;
    }
  }

  @override
  Future<BackgroundDownloadSnapshot?> getBackgroundDownloadState(
    UpdateInfo info,
  ) async {
    if (!supportsBackgroundDownload) return null;
    try {
      final result = await _channel.invokeMapMethod<dynamic, dynamic>(
        'getBackgroundDownloadState',
        <String, dynamic>{
          'version': info.latestVersion,
          'buildNumber': info.latestBuildNumber,
          'sha256': info.sha256,
        },
      );
      if (result == null) return null;
      return BackgroundDownloadSnapshot.fromMap(result);
    } on MissingPluginException {
      return null;
    } catch (e) {
      debugPrint(
        '[BackgroundDownloadBridge] getBackgroundDownloadState error: $e',
      );
      return null;
    }
  }

  @override
  Future<void> cancelBackgroundDownload() async {
    if (!supportsBackgroundDownload) return;
    try {
      await _channel.invokeMethod<bool>('cancelBackgroundDownload');
    } on MissingPluginException {
      return;
    } catch (e) {
      debugPrint(
        '[BackgroundDownloadBridge] cancelBackgroundDownload error: $e',
      );
    }
  }

  @override
  Stream<BackgroundDownloadSnapshot> get downloadEvents {
    if (!supportsBackgroundDownload) {
      return const Stream<BackgroundDownloadSnapshot>.empty();
    }
    return _eventsChannel.receiveBroadcastStream().where((event) {
      return event is Map;
    }).map((event) {
      return BackgroundDownloadSnapshot.fromMap(event as Map<dynamic, dynamic>);
    });
  }
}

class UpdateService {
  static const String _updatesSubdir = 'app_updates';
  static final RegExp _cachedApkNameRegex =
      RegExp(r'^propertystack-(.+)-(\d+)\.apk$');
  static const Duration _pendingApkMaxAge = Duration(hours: 24);

  final Dio _dio;
  final ApkInstallerBridge installerBridge;
  final BackgroundApkDownloadBridge? backgroundDownloadBridge;

  UpdateService({
    Dio? dio,
    ApkInstallerBridge? installerBridge,
    BackgroundApkDownloadBridge? backgroundDownloadBridge,
  })  : _dio = dio ??
            Dio(BaseOptions(
              connectTimeout: const Duration(seconds: 15),
              receiveTimeout: const Duration(seconds: 15),
            )),
        installerBridge =
            installerBridge ?? const MethodChannelApkInstallerBridge(),
        backgroundDownloadBridge = backgroundDownloadBridge ??
            (installerBridge == null ||
                    installerBridge is MethodChannelApkInstallerBridge
                ? const MethodChannelBackgroundDownloadBridge()
                : null);

  bool get supportsBackgroundDownload =>
      backgroundDownloadBridge?.supportsBackgroundDownload ?? false;

  Future<bool> startBackgroundDownload(UpdateInfo info) {
    final bridge = backgroundDownloadBridge;
    if (bridge == null) return Future<bool>.value(false);
    return bridge.startBackgroundDownload(info);
  }

  Future<BackgroundDownloadSnapshot?> getBackgroundDownloadState(
    UpdateInfo info,
  ) {
    final bridge = backgroundDownloadBridge;
    if (bridge == null) {
      return Future<BackgroundDownloadSnapshot?>.value(null);
    }
    return bridge.getBackgroundDownloadState(info);
  }

  Future<void> cancelBackgroundDownload() async {
    final bridge = backgroundDownloadBridge;
    if (bridge == null) return;
    await bridge.cancelBackgroundDownload();
  }

  Stream<BackgroundDownloadSnapshot> get backgroundDownloadEvents =>
      backgroundDownloadBridge?.downloadEvents ??
      const Stream<BackgroundDownloadSnapshot>.empty();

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

  Future<File> downloadUpdateApk(
    UpdateInfo info, {
    required void Function(int received, int total) onProgress,
    CancelToken? cancelToken,
    Directory? targetDirectory,
  }) async {
    if (!UpdateInfo.isTrustedDownloadUrl(info.downloadUrl)) {
      throw const UpdateException(
        'Update download source is not trusted. Please update from the official PropertyStack website.',
      );
    }

    final baseDir = targetDirectory ?? await getTemporaryDirectory();
    final updatesDir = Directory('${baseDir.path}/$_updatesSubdir');
    if (!await updatesDir.exists()) {
      await updatesDir.create(recursive: true);
    }

    final safeVersion = info.latestVersion
        .replaceAll('..', '_')
        .replaceAll(RegExp(r'[^0-9a-zA-Z._-]'), '_')
        .replaceAll(RegExp(r'_+'), '_');
    final finalFile = File(
      '${updatesDir.path}/propertystack-$safeVersion-${info.latestBuildNumber}.apk',
    );
    final partFile = File('${finalFile.path}.part');

    // Reuse an already-downloaded, verified APK (e.g., if Android 11+ restarted
    // the app after the user toggled "Allow from this source").
    if (info.sha256 != null && await finalFile.exists()) {
      final isValidCached = await _hasApkMagicBytes(finalFile) &&
          await _verifySha256(finalFile, info.sha256!);
      if (isValidCached) {
        final size = await finalFile.length();
        onProgress(size, size);
        return finalFile;
      }
      await _safeDeleteFile(finalFile);
    }

    await _safeDeleteFile(partFile);

    try {
      await _dio.download(
        info.downloadUrl,
        partFile.path,
        onReceiveProgress: onProgress,
        cancelToken: cancelToken,
        deleteOnError: true,
        options: Options(
          receiveTimeout: const Duration(minutes: 5),
          followRedirects: true,
          headers: const {
            'Cache-Control': 'no-cache, no-store, must-revalidate',
          },
        ),
      );
    } on DioException catch (e) {
      await _safeDeleteFile(partFile);
      if (CancelToken.isCancel(e)) {
        rethrow;
      }
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.receiveTimeout) {
        throw const UpdateException(
          'Download timed out. Please check your connection and try again.',
        );
      }
      if (e.type == DioExceptionType.connectionError) {
        throw const UpdateException(
          'Unable to download update. Please check your internet connection.',
        );
      }
      throw const UpdateException(
        'Failed to download the update package. Please try again.',
      );
    }

    final isValidApk = await _hasApkMagicBytes(partFile);
    if (!isValidApk) {
      await _safeDeleteFile(partFile);
      throw const UpdateException(
        'Downloaded file is not a valid Android update package.',
      );
    }

    final expectedSha256 = info.sha256;
    if (expectedSha256 != null) {
      final isVerified = await _verifySha256(partFile, expectedSha256);
      if (!isVerified) {
        await _safeDeleteFile(partFile);
        throw const UpdateException(
          'Downloaded update failed security verification. Please try again.',
        );
      }
    }

    await _safeDeleteFile(finalFile);
    return partFile.rename(finalFile.path);
  }

  Future<void> cleanupOldUpdateApks({
    Directory? targetDirectory,
    String? currentVersion,
    int? currentBuildNumber,
  }) async {
    try {
      final baseDir = targetDirectory ?? await getTemporaryDirectory();
      final updatesDir = Directory('${baseDir.path}/$_updatesSubdir');
      if (!await updatesDir.exists()) return;

      String? localVersion = currentVersion;
      int? localBuild = currentBuildNumber;
      if (localVersion == null || localBuild == null) {
        try {
          final packageInfo = await PackageInfo.fromPlatform();
          localVersion = packageInfo.version;
          localBuild = int.tryParse(packageInfo.buildNumber);
        } catch (e) {
          debugPrint('[UpdateService] PackageInfo unavailable during cleanup: $e');
        }
      }

      final now = DateTime.now();
      await for (final entity in updatesDir.list(followLinks: false)) {
        if (entity is! File) continue;
        final lowerPath = entity.path.toLowerCase();
        if (lowerPath.endsWith('.part')) {
          await _safeDeleteFile(entity);
          continue;
        }
        if (!lowerPath.endsWith('.apk')) continue;

        final fileName = entity.uri.pathSegments.isNotEmpty
            ? entity.uri.pathSegments.last
            : entity.path.split(Platform.pathSeparator).last;
        final match = _cachedApkNameRegex.firstMatch(fileName);
        if (localVersion != null && localBuild != null && match != null) {
          final cachedVersion = match.group(1)!;
          final cachedBuild = int.tryParse(match.group(2) ?? '');
          if (cachedBuild != null) {
            final isNewer = UpdateInfo.isServerUpdateNewer(
              serverVersion: cachedVersion,
              serverBuild: cachedBuild,
              localVersion: localVersion,
              localBuild: localBuild,
            );
            final age = now.difference(await entity.lastModified());
            if (isNewer && age < _pendingApkMaxAge) {
              continue;
            }
          }
        }

        await _safeDeleteFile(entity);
      }
    } catch (e) {
      debugPrint('[UpdateService] cleanupOldUpdateApks skipped: $e');
    }
  }

  Future<bool> _verifySha256(File file, String expectedSha256) async {
    final digest = await sha256.bind(file.openRead()).first;
    return digest.toString().toLowerCase() == expectedSha256.toLowerCase();
  }

  Future<bool> _hasApkMagicBytes(File file) async {
    if (!await file.exists()) return false;
    final length = await file.length();
    if (length <= 4) return false;

    final raf = await file.open(mode: FileMode.read);
    try {
      final header = await raf.read(2);
      return header.length == 2 && header[0] == 0x50 && header[1] == 0x4B;
    } finally {
      await raf.close();
    }
  }

  Future<void> _safeDeleteFile(File file) async {
    try {
      if (await file.exists()) {
        await file.delete();
      }
    } catch (e) {
      debugPrint('[UpdateService] Failed to delete ${file.path}: $e');
    }
  }
}
