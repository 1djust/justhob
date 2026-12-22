import 'package:flutter/material.dart';
import '../network/api_client.dart';

class _CachedSignedUrl {
  final String url;
  final DateTime expiresAt;
  const _CachedSignedUrl(this.url, this.expiresAt);
}

final Map<String, _CachedSignedUrl> _signedUrlCache = {};

bool isSupabaseUploadsUrl(String rawUrl) {
  return RegExp(
    r'/storage/v1/object/(public|sign|authenticated)/uploads/',
    caseSensitive: false,
  ).hasMatch(rawUrl);
}

/// Resolves a stored Supabase Storage asset URL to a short-lived signed URL
/// via the authenticated `/api/uploads/signed-url` endpoint.
/// Falls back gracefully to [rawUrl] while legacy public bucket URLs remain readable.
Future<String> resolveSignedAssetUrl(String rawUrl) async {
  final trimmed = rawUrl.trim();
  if (trimmed.isEmpty ||
      trimmed.startsWith('data:') ||
      !isSupabaseUploadsUrl(trimmed)) {
    return trimmed;
  }

  final now = DateTime.now();
  final cached = _signedUrlCache[trimmed];
  if (cached != null && cached.expiresAt.isAfter(now)) {
    return cached.url;
  }

  try {
    final res = await ApiClient().dio.get<Map<String, dynamic>>(
      '/uploads/signed-url',
      queryParameters: {'url': trimmed},
    );
    final signedUrl = res.data?['signedUrl']?.toString();
    final expiresIn = (res.data?['expiresIn'] as num?)?.toInt() ?? 300;
    if (signedUrl != null && signedUrl.isNotEmpty) {
      final ttlSec = expiresIn > 60 ? expiresIn - 60 : 30;
      _signedUrlCache[trimmed] = _CachedSignedUrl(
        signedUrl,
        now.add(Duration(seconds: ttlSec)),
      );
      return signedUrl;
    }
  } catch (e) {
    debugPrint('[SignedAssetUrl] Fallback to stored URL: $e');
  }

  return trimmed;
}
