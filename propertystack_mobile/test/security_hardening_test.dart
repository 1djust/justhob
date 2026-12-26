import 'package:flutter_test/flutter_test.dart';
import 'package:propertystack_mobile/core/network/api_client.dart';
import 'package:propertystack_mobile/core/services/update_service.dart';
import 'package:propertystack_mobile/features/auth/data/auth_repository.dart';
import 'package:propertystack_mobile/features/auth/domain/user.dart';
import 'package:propertystack_mobile/features/auth/presentation/auth_notifier.dart';

class _SpyAuthRepository extends AuthRepository {
  int getMeCallCount = 0;

  _SpyAuthRepository() : super(ApiClient());

  @override
  Future<User?> getMe() async {
    getMeCallCount++;
    return const User(
      id: 'leaked-session-user',
      email: 'user@example.com',
      name: 'Should Not Auto Login',
      mustChangePassword: false,
      workspaces: [],
    );
  }
}

void main() {
  group('Mobile Security Hardening Unit Tests', () {
    group('UpdateInfo downloadUrl allowlist', () {
      test('allows official HTTPS release hosts', () {
        expect(
          UpdateInfo.isTrustedDownloadUrl(
            'https://propertystack.vercel.app/downloads/app-release.apk',
          ),
          isTrue,
        );
        expect(
          UpdateInfo.isTrustedDownloadUrl(
            'https://justhob.vercel.app/downloads/app-release.apk',
          ),
          isTrue,
        );
        expect(
          UpdateInfo.isTrustedDownloadUrl(
            'https://github.com/org/repo/releases/download/v1.0.0/app.apk',
          ),
          isTrue,
        );
        expect(
          UpdateInfo.isTrustedDownloadUrl(
            'https://objects.githubusercontent.com/some-release/app.apk',
          ),
          isTrue,
        );
      });

      test('blocks HTTP, javascript:, data:, and untrusted hosts', () {
        expect(
          UpdateInfo.isTrustedDownloadUrl(
            'http://propertystack.vercel.app/downloads/app-release.apk',
          ),
          isFalse,
        );
        expect(
          UpdateInfo.isTrustedDownloadUrl('javascript:alert(1)'),
          isFalse,
        );
        expect(
          UpdateInfo.isTrustedDownloadUrl('https://evil.example.com/malware.apk'),
          isFalse,
        );
        expect(
          UpdateInfo.isTrustedDownloadUrl(
            'https://propertystack.vercel.app.evil.com/app.apk',
          ),
          isFalse,
        );
      });

      test('UpdateInfo.fromJson falls back to official download page on malicious URL', () {
        final info = UpdateInfo.fromJson({
          'latestVersion': '1.2.3',
          'latestBuildNumber': 99,
          'isMandatory': true,
          'downloadUrl': 'https://attacker.tld/trojan.apk',
          'releaseNotes': 'Malicious payload',
        });

        expect(info.downloadUrl, equals('https://propertystack.vercel.app/download'));
      });

      test('UpdateInfo.fromJson resolves relative paths safely to official HTTPS host', () {
        final info = UpdateInfo.fromJson({
          'latestVersion': '1.2.3',
          'latestBuildNumber': 99,
          'isMandatory': false,
          'downloadUrl': '/downloads/propertystack.apk',
          'releaseNotes': 'Official build',
        });

        expect(
          info.downloadUrl,
          equals('https://propertystack.vercel.app/downloads/propertystack.apk'),
        );
      });
    });

    group('ApiClient origin-pinned Authorization check', () {
      const prodApi = 'https://propertystack.onrender.com/api';

      test('matches exact trusted API scheme, host, and port', () {
        expect(
          ApiClient.isTrustedApiOrigin(
            Uri.parse('https://propertystack.onrender.com/api/auth/me'),
            prodApi,
          ),
          isTrue,
        );
        expect(
          ApiClient.isTrustedApiOrigin(
            Uri.parse('https://PROPERTYSTACK.ONRENDER.COM/api/leases'),
            prodApi,
          ),
          isTrue,
        );
      });

      test('rejects third-party storage URLs, protocol downgrades, and spoofed subdomains', () {
        expect(
          ApiClient.isTrustedApiOrigin(
            Uri.parse('https://abc.supabase.co/storage/v1/object/upload/sign/uploads/test.png'),
            prodApi,
          ),
          isFalse,
        );
        expect(
          ApiClient.isTrustedApiOrigin(
            Uri.parse('http://propertystack.onrender.com/api/auth/me'),
            prodApi,
          ),
          isFalse,
        );
        expect(
          ApiClient.isTrustedApiOrigin(
            Uri.parse('https://propertystack.onrender.com.evil.tld/api/auth/me'),
            prodApi,
          ),
          isFalse,
        );
        expect(
          ApiClient.isTrustedApiOrigin(
            Uri.parse('https://propertystack.onrender.com:8443/api/auth/me'),
            prodApi,
          ),
          isFalse,
        );
      });

      test('shouldClearSessionOn401 ignores credential errors and logs out expired sessions', () {
        expect(
          ApiClient.shouldClearSessionOn401(
            Uri.parse('https://propertystack.onrender.com/api/auth/login'),
            prodApi,
            {'error': {'message': 'Invalid email or password.'}},
          ),
          isFalse,
        );
        expect(
          ApiClient.shouldClearSessionOn401(
            Uri.parse('https://propertystack.onrender.com/api/auth/register'),
            prodApi,
            {'message': 'Unauthorized'},
          ),
          isFalse,
        );
        expect(
          ApiClient.shouldClearSessionOn401(
            Uri.parse('https://propertystack.onrender.com/api/auth/verify-otp'),
            prodApi,
            {'error': 'Invalid code'},
          ),
          isFalse,
        );
        expect(
          ApiClient.shouldClearSessionOn401(
            Uri.parse('https://propertystack.onrender.com/api/auth/change-password'),
            prodApi,
            {'error': {'message': 'Current password is incorrect.'}},
          ),
          isFalse,
        );
        expect(
          ApiClient.shouldClearSessionOn401(
            Uri.parse('https://propertystack.onrender.com/api/auth/change-password'),
            prodApi,
            {'error': {'message': 'Invalid session'}},
          ),
          isTrue,
        );
        expect(
          ApiClient.shouldClearSessionOn401(
            Uri.parse('https://propertystack.onrender.com/api/auth/me'),
            prodApi,
            {'error': {'message': 'Unauthorized'}},
          ),
          isTrue,
        );
        expect(
          ApiClient.shouldClearSessionOn401(
            Uri.parse('https://propertystack.onrender.com/api/leases'),
            prodApi,
            null,
          ),
          isTrue,
        );
      });
    });

    group('AuthNotifier cold-start session lock', () {
      test('starts unauthenticated and never silently auto-logs in via getMe()', () async {
        final spyRepo = _SpyAuthRepository();
        final notifier = AuthNotifier(spyRepo);

        await pumpEventQueue();

        expect(spyRepo.getMeCallCount, equals(0));
        expect(notifier.state.hasValue, isTrue);
        expect(notifier.state.value, isNull);
        notifier.dispose();
      });
    });
  });
}
