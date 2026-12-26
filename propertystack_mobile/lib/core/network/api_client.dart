import 'dart:convert';
import 'package:dio/dio.dart';
import 'package:path_provider/path_provider.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter/foundation.dart';
import 'dart:io' show Directory, Platform;

class ApiConfig {
  static const String _env = String.fromEnvironment('ENVIRONMENT', defaultValue: '');
  static bool get isProduction => _env == 'production' || kReleaseMode;

  static const String prodUrl = 'https://propertystack.onrender.com/api';
  static const String devUrl = 'http://10.0.2.2:3002/api'; // Android Emulator alias

  static String get baseUrl {
    if (isProduction) return prodUrl;
    if (Platform.isAndroid) return devUrl;
    return 'http://127.0.0.1:3002/api';
  }
}

class ApiClient {
  static final ApiClient _instance = ApiClient._internal();
  factory ApiClient() => _instance;

  late final Dio dio;
  late final FlutterSecureStorage storage;
  String? inMemoryToken;
  void Function()? onUnauthorized;

  bool _initialized = false;
  bool get isInitialized => _initialized;

  ApiClient._internal();

  /// Returns true only when [targetUri] matches the exact scheme, host, and port
  /// of [trustedBaseUrl], preventing Bearer token leakage to third-party origins.
  @visibleForTesting
  static bool isTrustedApiOrigin(Uri targetUri, String trustedBaseUrl) {
    try {
      final apiOrigin = Uri.parse(trustedBaseUrl);
      return targetUri.scheme.toLowerCase() == apiOrigin.scheme.toLowerCase() &&
          targetUri.host.toLowerCase() == apiOrigin.host.toLowerCase() &&
          targetUri.port == apiOrigin.port;
    } catch (_) {
      return false;
    }
  }

  /// Returns true only when the target request resolves to our own trusted API origin.
  bool _isTrustedApiTarget(RequestOptions options) {
    return isTrustedApiOrigin(options.uri, ApiConfig.baseUrl);
  }

  /// Returns true when an HTTP 401 from [uri] indicates an expired/invalid session
  /// (and should log the user out) rather than wrong credentials on an auth endpoint.
  @visibleForTesting
  static bool shouldClearSessionOn401(
    Uri uri,
    String trustedBaseUrl,
    dynamic responseData,
  ) {
    if (!isTrustedApiOrigin(uri, trustedBaseUrl)) {
      return false;
    }

    final path = uri.path.toLowerCase();
    const publicCredentialPaths = <String>[
      '/auth/login',
      '/auth/register',
      '/auth/verify-otp',
      '/auth/resend-otp',
      '/auth/reset-password-request',
    ];
    for (final suffix in publicCredentialPaths) {
      if (path.endsWith(suffix)) {
        return false;
      }
    }

    if (path.endsWith('/auth/change-password')) {
      final message = _extractErrorMessageFromBody(responseData)?.toLowerCase() ?? '';
      if (message.contains('current password')) {
        return false;
      }
    }

    return true;
  }

  static String? _extractErrorMessageFromBody(dynamic responseData) {
    dynamic data = responseData;
    if (data is String) {
      try {
        data = jsonDecode(data);
      } catch (_) {
        return data;
      }
    }
    if (data is Map) {
      final error = data['error'];
      if (error is Map && error['message'] != null) {
        return error['message'].toString();
      }
      if (error is String) {
        return error;
      }
      if (data['message'] != null) {
        return data['message'].toString();
      }
    }
    return null;
  }

  /// Removes any legacy plaintext cookie jar directory from older app builds.
  Future<void> _purgeLegacyCookies() async {
    try {
      final appDocDir = await getApplicationDocumentsDirectory();
      final cookieDir = Directory('${appDocDir.path}/.cookies');
      if (await cookieDir.exists()) {
        await cookieDir.delete(recursive: true);
      }
    } catch (e) {
      debugPrint('[ApiClient] Legacy cookie cleanup skipped: $e');
    }
  }

  Future<void> init() async {
    if (_initialized) return;
    _initialized = true;

    // Security: Store tokens strictly in platform secure storage (Android Keystore / iOS Keychain,
    // non-iCloud-synced) and never persist session cookies to plaintext disk files.
    storage = const FlutterSecureStorage(
      aOptions: AndroidOptions(encryptedSharedPreferences: true),
      iOptions: IOSOptions(
        accessibility: KeychainAccessibility.first_unlock_this_device,
      ),
    );

    await _purgeLegacyCookies();

    // Security: Never silently resume an old session across a cold app restart
    // (e.g. if the app was force-closed or swiped away before the 3s background
    // auto-logout timer fired). Capture any leftover token to revoke server-side
    // and wipe it locally so every cold launch requires password or biometrics.
    String? staleToken;
    try {
      staleToken = await storage.read(key: 'access_token');
      if (staleToken != null && staleToken.isNotEmpty) {
        await storage.delete(key: 'access_token');
      }
    } catch (e) {
      debugPrint('[ApiClient] Startup stale token cleanup skipped: $e');
    }
    inMemoryToken = null;

    dio = Dio(
      BaseOptions(
        baseUrl: ApiConfig.baseUrl,
        connectTimeout: const Duration(seconds: 30),
        receiveTimeout: const Duration(seconds: 60),
        sendTimeout: const Duration(seconds: 60),
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'X-Client-Type': 'mobile',
        },
      ),
    );

    // Auth Interceptor for JWT (Bearer-only, pinned to trusted API origin)
    dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: (options, handler) async {
          if (_isTrustedApiTarget(options) &&
              !options.headers.containsKey('Authorization')) {
            try {
              String? token = inMemoryToken;
              token ??= await storage.read(key: 'access_token');
              if (token != null && token.isNotEmpty) {
                options.headers['Authorization'] = 'Bearer $token';
              }
            } catch (e) {
              // If secure storage read fails, fallback to inMemoryToken
              if (inMemoryToken != null && inMemoryToken!.isNotEmpty) {
                options.headers['Authorization'] = 'Bearer $inMemoryToken';
              }
              debugPrint('[ApiClient] Secure storage read failed: $e');
            }
          }

          // Fastify / JSON safety: ensure POST/PUT/PATCH with application/json has a non-null body
          if (['POST', 'PUT', 'PATCH'].contains(options.method.toUpperCase())) {
            options.data ??= {};
          }

          return handler.next(options);
        },
        onError: (DioException e, handler) async {
          if (e.response?.statusCode == 401 &&
              shouldClearSessionOn401(
                e.requestOptions.uri,
                ApiConfig.baseUrl,
                e.response?.data,
              )) {
            // Token expired or invalid, purge session data and invoke callback
            await clearSession();
            onUnauthorized?.call();
          }
          return handler.next(e);
        },
      ),
    );

    if (!ApiConfig.isProduction) {
      dio.interceptors.add(
        LogInterceptor(
          requestBody: false,
          responseBody: false,
          requestHeader: false,
        ),
      );
    }

    // Best-effort non-blocking server revocation for any stale token left by a swipe-kill
    if (staleToken != null && staleToken.isNotEmpty) {
      final tokenToRevoke = staleToken;
      Future(() async {
        try {
          await dio.post(
            '/auth/logout',
            options: Options(
              headers: {'Authorization': 'Bearer $tokenToRevoke'},
              receiveTimeout: const Duration(seconds: 3),
              sendTimeout: const Duration(seconds: 3),
            ),
          );
        } catch (e) {
          debugPrint('[ApiClient] Stale startup token revocation skipped: $e');
        }
      });
    }
  }

  /// Security: Purges all stored tokens, legacy cookie files, and in-memory caches
  Future<void> clearSession() async {
    inMemoryToken = null;
    try {
      await storage.delete(key: 'access_token');
    } catch (clearErr) {
      debugPrint('[ApiClient] Failed to clear storage during session purge: $clearErr');
    }
    await _purgeLegacyCookies();
  }
}
