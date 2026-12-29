import 'dart:async';
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:propertystack_mobile/core/services/lifecycle_service.dart';
import 'package:propertystack_mobile/core/services/update_service.dart';
import 'package:propertystack_mobile/core/widgets/app_update_dialog.dart';

class _FakeApkInstallerBridge implements ApkInstallerBridge {
  @override
  bool supportsInAppApkInstall;

  bool canInstall;
  final List<String> installedPaths = <String>[];
  int settingsOpenCount = 0;

  _FakeApkInstallerBridge({
    this.supportsInAppApkInstall = true,
    this.canInstall = true,
  });

  @override
  Future<bool> canRequestPackageInstalls() async => canInstall;

  @override
  Future<bool> openInstallPermissionSettings() async {
    settingsOpenCount++;
    return true;
  }

  @override
  Future<bool> installApk(String filePath) async {
    installedPaths.add(filePath);
    return true;
  }
}

class _FakeBackgroundDownloadBridge implements BackgroundApkDownloadBridge {
  @override
  bool supportsBackgroundDownload;

  BackgroundDownloadSnapshot? currentState;
  int startCount = 0;
  int cancelCount = 0;
  final StreamController<BackgroundDownloadSnapshot> controller =
      StreamController<BackgroundDownloadSnapshot>.broadcast();

  _FakeBackgroundDownloadBridge({
    this.currentState,
  }) : supportsBackgroundDownload = true;

  @override
  Future<bool> startBackgroundDownload(UpdateInfo info) async {
    startCount++;
    return true;
  }

  @override
  Future<BackgroundDownloadSnapshot?> getBackgroundDownloadState(
    UpdateInfo info,
  ) async =>
      currentState;

  @override
  Future<void> cancelBackgroundDownload() async {
    cancelCount++;
    currentState = const BackgroundDownloadSnapshot(status: 'idle');
  }

  @override
  Stream<BackgroundDownloadSnapshot> get downloadEvents => controller.stream;

  void emit(BackgroundDownloadSnapshot snapshot) {
    currentState = snapshot;
    controller.add(snapshot);
  }

  Future<void> dispose() => controller.close();
}

class _FakeUpdateService extends UpdateService {
  final Future<File> Function(
    UpdateInfo info,
    void Function(int received, int total) onProgress,
  ) onDownload;

  _FakeUpdateService({
    required super.installerBridge,
    super.backgroundDownloadBridge,
    required this.onDownload,
  });

  @override
  Future<File> downloadUpdateApk(
    UpdateInfo info, {
    required void Function(int received, int total) onProgress,
    CancelToken? cancelToken,
    Directory? targetDirectory,
  }) {
    return onDownload(info, onProgress);
  }
}

void main() {
  setUp(() {
    AppUpdateDialog.resetSessionState();
    LifecycleService.setSystemPickerActive(false);
  });

  tearDown(() {
    LifecycleService.setSystemPickerActive(false);
  });

  UpdateInfo buildInfo({
    bool isMandatory = false,
    String downloadUrl =
        'https://propertystack.vercel.app/downloads/propertystack-tenant.apk',
  }) {
    return UpdateInfo(
      latestVersion: '0.3.12',
      latestBuildNumber: 2030,
      isMandatory: isMandatory,
      downloadUrl: downloadUrl,
      releaseNotes: 'Performance and stability improvements.',
      highlights: const [
        'In-app APK updates with live progress.',
        'SHA-256 package verification before install.',
      ],
    );
  }

  Future<void> pumpHostAndOpenUpdate(
    WidgetTester tester, {
    required UpdateInfo info,
    required UpdateService updateService,
    ExternalUrlLaunchFn? externalUrlLauncher,
  }) async {
    tester.view.physicalSize = const Size(1080, 2340);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => Center(
              child: ElevatedButton(
                onPressed: () => AppUpdateDialog.show(
                  context,
                  info,
                  updateService: updateService,
                  externalUrlLauncher: externalUrlLauncher,
                ),
                child: const Text('OPEN_UPDATE'),
              ),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('OPEN_UPDATE'));
    await tester.pumpAndSettle();
  }

  testWidgets('optional update displays highlights and dismisses with Not now',
      (tester) async {
    final bridge = _FakeApkInstallerBridge();
    final service = _FakeUpdateService(
      installerBridge: bridge,
      onDownload: (_, __) async => File('dummy.apk'),
    );

    await pumpHostAndOpenUpdate(
      tester,
      info: buildInfo(isMandatory: false),
      updateService: service,
    );

    expect(find.text('An update is available'), findsOneWidget);
    expect(find.text('Version 0.3.12'), findsOneWidget);
    expect(find.text('In-app APK updates with live progress.'), findsOneWidget);
    expect(find.text('Update Now'), findsOneWidget);
    expect(find.text('Not now'), findsOneWidget);

    await tester.tap(find.text('Not now'));
    await tester.pumpAndSettle();
    expect(find.text('OPEN_UPDATE'), findsOneWidget);
  });

  testWidgets('mandatory update hides Not now and close button', (tester) async {
    final bridge = _FakeApkInstallerBridge();
    final service = _FakeUpdateService(
      installerBridge: bridge,
      onDownload: (_, __) async => File('dummy.apk'),
    );

    await pumpHostAndOpenUpdate(
      tester,
      info: buildInfo(isMandatory: true),
      updateService: service,
    );

    expect(find.text('New update is available'), findsOneWidget);
    expect(find.text('Required update'), findsOneWidget);
    expect(find.text('Not now'), findsNothing);
    expect(find.byIcon(Icons.close_rounded), findsNothing);
  });

  testWidgets(
      'shows live download progress, transitions to ready state, and invokes installApk',
      (tester) async {
    final bridge = _FakeApkInstallerBridge(canInstall: true);
    final downloadCompleter = Completer<File>();
    final service = _FakeUpdateService(
      installerBridge: bridge,
      onDownload: (_, onProgress) async {
        onProgress(50, 100);
        return downloadCompleter.future;
      },
    );

    await pumpHostAndOpenUpdate(
      tester,
      info: buildInfo(),
      updateService: service,
    );

    await tester.tap(find.text('Update Now'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 220));

    expect(find.text('Downloading update'), findsOneWidget);
    expect(find.text('Downloading 50%'), findsWidgets);

    downloadCompleter.complete(File('/cache/app_updates/propertystack-0.3.12.apk'));
    await tester.pumpAndSettle();

    expect(find.text('Update ready to install'), findsOneWidget);
    expect(find.text('Install Update'), findsOneWidget);
    expect(
      bridge.installedPaths,
      ['/cache/app_updates/propertystack-0.3.12.apk'],
    );
  });

  testWidgets(
      'prompts for unknown-app install permission when not granted yet',
      (tester) async {
    final bridge = _FakeApkInstallerBridge(canInstall: false);
    final service = _FakeUpdateService(
      installerBridge: bridge,
      onDownload: (_, onProgress) async {
        onProgress(100, 100);
        return File('/cache/app_updates/propertystack-0.3.12.apk');
      },
    );

    await pumpHostAndOpenUpdate(
      tester,
      info: buildInfo(),
      updateService: service,
    );

    await tester.tap(find.text('Update Now'));
    await tester.pumpAndSettle();

    expect(find.text('Allow app installs'), findsOneWidget);
    expect(find.text('Open Install Settings'), findsOneWidget);
    expect(bridge.installedPaths, isEmpty);

    await tester.tap(find.text('Open Install Settings'));
    await tester.pumpAndSettle();
    expect(bridge.settingsOpenCount, 1);
  });

  testWidgets('displays error state with Retry and browser fallback on failure',
      (tester) async {
    final bridge = _FakeApkInstallerBridge();
    final service = _FakeUpdateService(
      installerBridge: bridge,
      onDownload: (_, __) async {
        throw const UpdateException(
          'Downloaded update failed security verification. Please try again.',
        );
      },
    );

    await pumpHostAndOpenUpdate(
      tester,
      info: buildInfo(),
      updateService: service,
    );

    await tester.tap(find.text('Update Now'));
    await tester.pumpAndSettle();

    expect(find.text('Update could not complete'), findsOneWidget);
    expect(
      find.text(
        'Downloaded update failed security verification. Please try again.',
      ),
      findsOneWidget,
    );
    expect(find.text('Retry Download'), findsOneWidget);
    expect(find.text('Download in browser instead'), findsOneWidget);
  });

  testWidgets('non-Android platform opens external browser URL on Update Now',
      (tester) async {
    final bridge = _FakeApkInstallerBridge(supportsInAppApkInstall: false);
    final service = _FakeUpdateService(
      installerBridge: bridge,
      onDownload: (_, __) async => throw StateError('Should not download APK'),
    );
    final launched = <Uri>[];

    await pumpHostAndOpenUpdate(
      tester,
      info: buildInfo(),
      updateService: service,
      externalUrlLauncher: (uri) async {
        launched.add(uri);
        return true;
      },
    );

    await tester.tap(find.text('Update Now'));
    await tester.pumpAndSettle();

    expect(launched, [
      Uri.parse(
        'https://propertystack.vercel.app/downloads/propertystack-tenant.apk',
      ),
    ]);
  });

  testWidgets('determinate download shows live MB progress helper text',
      (tester) async {
    final bridge = _FakeApkInstallerBridge(canInstall: true);
    final downloadCompleter = Completer<File>();
    const fiveMb = 5 * 1024 * 1024;
    const tenMb = 10 * 1024 * 1024;
    final service = _FakeUpdateService(
      installerBridge: bridge,
      onDownload: (_, onProgress) async {
        onProgress(fiveMb, tenMb);
        return downloadCompleter.future;
      },
    );

    await pumpHostAndOpenUpdate(
      tester,
      info: buildInfo(),
      updateService: service,
    );

    await tester.tap(find.text('Update Now'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 220));

    expect(find.text('5.0 / 10.0 MB • Keep the app open'), findsOneWidget);
    expect(find.text('Downloading 50%'), findsWidgets);

    downloadCompleter.complete(File('/cache/app_updates/propertystack-0.3.12.apk'));
    await tester.pumpAndSettle();
  });

  testWidgets(
      'indeterminate download renders LinearProgressIndicator and downloaded MB',
      (tester) async {
    final bridge = _FakeApkInstallerBridge(canInstall: true);
    final downloadCompleter = Completer<File>();
    const twoMb = 2 * 1024 * 1024;
    final service = _FakeUpdateService(
      installerBridge: bridge,
      onDownload: (_, onProgress) async {
        onProgress(twoMb, -1);
        return downloadCompleter.future;
      },
    );

    await pumpHostAndOpenUpdate(
      tester,
      info: buildInfo(),
      updateService: service,
    );

    await tester.tap(find.text('Update Now'));
    await tester.pump();

    expect(find.byType(LinearProgressIndicator), findsOneWidget);
    expect(find.text('Downloading 2.0 MB...'), findsOneWidget);
    expect(find.text('2.0 MB downloaded • Keep the app open'), findsOneWidget);

    downloadCompleter.complete(File('/cache/app_updates/propertystack-0.3.12.apk'));
    await tester.pumpAndSettle();
  });

  testWidgets(
      'opening Install Settings holds LifecycleService lock until app resumes',
      (tester) async {
    final bridge = _FakeApkInstallerBridge(canInstall: false);
    final service = _FakeUpdateService(
      installerBridge: bridge,
      onDownload: (_, onProgress) async {
        onProgress(100, 100);
        return File('/cache/app_updates/propertystack-0.3.12.apk');
      },
    );

    await pumpHostAndOpenUpdate(
      tester,
      info: buildInfo(),
      updateService: service,
    );

    await tester.tap(find.text('Update Now'));
    await tester.pumpAndSettle();

    expect(LifecycleService.isSystemPickerActive, isFalse);

    await tester.tap(find.text('Open Install Settings'));
    await tester.pumpAndSettle();

    expect(bridge.settingsOpenCount, 1);
    expect(LifecycleService.isSystemPickerActive, isTrue);

    // User returns to the app without enabling permission -> lock released
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpAndSettle();
    expect(LifecycleService.isSystemPickerActive, isFalse);
  });

  test('BackgroundDownloadSnapshot.fromMap and matches validate update identity', () {
    final info = buildInfo();
    final snap = BackgroundDownloadSnapshot.fromMap({
      'status': 'downloading',
      'version': '0.3.12',
      'buildNumber': 2030,
      'receivedBytes': 1024,
      'totalBytes': 2048,
      'filePath': '/cache/app_updates/propertystack-0.3.12-2030.apk',
    });
    expect(snap.status, 'downloading');
    expect(snap.receivedBytes, 1024);
    expect(snap.totalBytes, 2048);
    expect(snap.matches(info), isTrue);

    final other = BackgroundDownloadSnapshot.fromMap({
      'status': 'downloading',
      'version': '0.3.11',
      'buildNumber': 2029,
    });
    expect(other.matches(info), isFalse);
  });

  testWidgets(
      'background download starts via native bridge, survives dialog close, and auto-installs on completion',
      (tester) async {
    final bridge = _FakeApkInstallerBridge(canInstall: true);
    final bgBridge = _FakeBackgroundDownloadBridge();
    addTearDown(bgBridge.dispose);
    final service = _FakeUpdateService(
      installerBridge: bridge,
      backgroundDownloadBridge: bgBridge,
      onDownload: (_, __) async => throw StateError('Should use native background bridge'),
    );

    await pumpHostAndOpenUpdate(
      tester,
      info: buildInfo(),
      updateService: service,
    );

    await tester.tap(find.text('Update Now'));
    await tester.pump();
    expect(bgBridge.startCount, 1);

    const sixMb = 6 * 1024 * 1024;
    const tenMb = 10 * 1024 * 1024;
    bgBridge.emit(const BackgroundDownloadSnapshot(
      status: 'downloading',
      version: '0.3.12',
      buildNumber: 2030,
      receivedBytes: sixMb,
      totalBytes: tenMb,
    ));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 220));

    expect(find.text('6.0 / 10.0 MB • Continues if screen locks'), findsOneWidget);
    expect(find.text('Downloading 60%'), findsWidgets);

    // Dismissing optional dialog while background download runs does NOT cancel it
    await tester.tap(find.byIcon(Icons.close_rounded));
    await tester.pumpAndSettle();
    expect(bgBridge.cancelCount, 0);

    // Reopen dialog -> immediately re-attaches to live 60% progress
    await tester.tap(find.text('OPEN_UPDATE'));
    await tester.pumpAndSettle();
    expect(find.text('Downloading 60%'), findsWidgets);

    // Background download completes -> transitions to ready and launches installer
    bgBridge.emit(const BackgroundDownloadSnapshot(
      status: 'completed',
      version: '0.3.12',
      buildNumber: 2030,
      receivedBytes: tenMb,
      totalBytes: tenMb,
      filePath: '/cache/app_updates/propertystack-0.3.12-2030.apk',
    ));
    await tester.pumpAndSettle();

    expect(find.text('Update ready to install'), findsOneWidget);
    expect(find.text('Install Update'), findsOneWidget);
    expect(
      bridge.installedPaths,
      ['/cache/app_updates/propertystack-0.3.12-2030.apk'],
    );
  });

  testWidgets(
      'reopening dialog after background download already finished shows Install Update without re-downloading',
      (tester) async {
    final bridge = _FakeApkInstallerBridge(canInstall: true);
    final bgBridge = _FakeBackgroundDownloadBridge(
      currentState: const BackgroundDownloadSnapshot(
        status: 'completed',
        version: '0.3.12',
        buildNumber: 2030,
        receivedBytes: 1000,
        totalBytes: 1000,
        filePath: '/cache/app_updates/propertystack-0.3.12-2030.apk',
      ),
    );
    addTearDown(bgBridge.dispose);
    final service = _FakeUpdateService(
      installerBridge: bridge,
      backgroundDownloadBridge: bgBridge,
      onDownload: (_, __) async => throw StateError('Should not re-download'),
    );

    await pumpHostAndOpenUpdate(
      tester,
      info: buildInfo(),
      updateService: service,
    );

    expect(find.text('Update ready to install'), findsOneWidget);
    expect(find.text('Install Update'), findsOneWidget);
    expect(bgBridge.startCount, 0);
  });

  testWidgets(
      'tapping Cancel download calls native cancelBackgroundDownload and returns to idle',
      (tester) async {
    final bridge = _FakeApkInstallerBridge(canInstall: true);
    final bgBridge = _FakeBackgroundDownloadBridge(
      currentState: const BackgroundDownloadSnapshot(
        status: 'downloading',
        version: '0.3.12',
        buildNumber: 2030,
        receivedBytes: 3 * 1024 * 1024,
        totalBytes: 10 * 1024 * 1024,
      ),
    );
    addTearDown(bgBridge.dispose);
    final service = _FakeUpdateService(
      installerBridge: bridge,
      backgroundDownloadBridge: bgBridge,
      onDownload: (_, __) async => throw StateError('Should use native bridge'),
    );

    await pumpHostAndOpenUpdate(
      tester,
      info: buildInfo(),
      updateService: service,
    );

    expect(find.text('Downloading 30%'), findsWidgets);
    await tester.tap(find.byKey(const ValueKey('cancel_download_btn')));
    await tester.pumpAndSettle();

    expect(bgBridge.cancelCount, 1);
    expect(find.text('Update Now'), findsOneWidget);
  });
}
