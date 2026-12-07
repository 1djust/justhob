import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

class LegalUrls {
  LegalUrls._();

  static final Uri terms = Uri.parse('https://propertystack.vercel.app/terms');
  static final Uri privacy =
      Uri.parse('https://propertystack.vercel.app/privacy');
  static final Uri registerFromMobile =
      Uri.parse('https://propertystack.vercel.app/register?source=mobile');

  static Uri verifyOtpFromMobile(String email) {
    return Uri.https(
      'propertystack.vercel.app',
      '/register',
      <String, String>{
        'source': 'mobile',
        'step': 'otp',
        if (email.trim().isNotEmpty) 'email': email.trim(),
      },
    );
  }
}

typedef LegalUrlLaunchFn = Future<bool> Function(
  Uri url, {
  required LaunchMode mode,
});

/// Opens PropertyStack's live web page in a native in-app browser tab
/// (Chrome Custom Tabs on Android / SFSafariViewController on iOS) so the
/// underlying Flutter screen remains mounted and deep-links cleanly back.
Future<bool> openLegalWebPage(
  BuildContext context,
  Uri url, {
  LegalUrlLaunchFn? launcher,
}) async {
  final effectiveLauncher = launcher ??
      ((Uri uri, {required LaunchMode mode}) => launchUrl(uri, mode: mode));

  for (final mode in const [
    LaunchMode.inAppBrowserView,
    LaunchMode.inAppWebView,
    LaunchMode.externalApplication,
  ]) {
    try {
      final launched = await effectiveLauncher(url, mode: mode);
      if (launched) {
        return true;
      }
    } catch (_) {
      // Try next fallback launch mode
    }
  }

  if (context.mounted) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(
          'Unable to open ${url.toString()}. Please check your internet connection.',
        ),
      ),
    );
  }
  return false;
}
