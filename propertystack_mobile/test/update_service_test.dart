import 'package:flutter_test/flutter_test.dart';
import 'package:propertystack_mobile/core/services/update_service.dart';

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
}
