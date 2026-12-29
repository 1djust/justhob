import 'dart:async';
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../features/auth/presentation/widgets/auth_watermark_background.dart';
import '../services/lifecycle_service.dart';
import '../services/update_service.dart';
import '../theme/app_theme.dart';

enum _UpdatePhase {
  idle,
  downloading,
  verifying,
  needsPermission,
  readyToInstall,
  error,
}

typedef ExternalUrlLaunchFn = Future<bool> Function(Uri url);

class AppUpdateDialog extends StatefulWidget {
  final UpdateInfo updateInfo;
  final UpdateService? updateService;
  final ExternalUrlLaunchFn? externalUrlLauncher;

  const AppUpdateDialog({
    super.key,
    required this.updateInfo,
    this.updateService,
    this.externalUrlLauncher,
  });

  static bool _isShowing = false;
  static String? _dismissedVersionKey;

  static String _versionKey(UpdateInfo info) =>
      '${info.latestVersion}+${info.latestBuildNumber}';

  @visibleForTesting
  static void resetSessionState() {
    _isShowing = false;
    _dismissedVersionKey = null;
  }

  static Future<void> show(
    BuildContext context,
    UpdateInfo updateInfo, {
    UpdateService? updateService,
    ExternalUrlLaunchFn? externalUrlLauncher,
  }) async {
    if (_isShowing) return;
    if (!updateInfo.isMandatory &&
        _dismissedVersionKey == _versionKey(updateInfo)) {
      return;
    }

    _isShowing = true;
    try {
      await Navigator.of(context, rootNavigator: true).push<void>(
        MaterialPageRoute<void>(
          fullscreenDialog: true,
          builder: (_) => PopScope(
            canPop: !updateInfo.isMandatory,
            child: AppUpdateDialog(
              updateInfo: updateInfo,
              updateService: updateService,
              externalUrlLauncher: externalUrlLauncher,
            ),
          ),
        ),
      );
    } finally {
      _isShowing = false;
    }
  }

  @override
  State<AppUpdateDialog> createState() => _AppUpdateDialogState();
}

class _AppUpdateDialogState extends State<AppUpdateDialog>
    with WidgetsBindingObserver {
  late final UpdateService _updateService =
      widget.updateService ?? UpdateService();

  _UpdatePhase _phase = _UpdatePhase.idle;
  double _progress = 0.0;
  int _receivedBytes = 0;
  int _totalBytes = 0;
  bool _hasDeterminateProgress = false;
  bool _isHoldingSystemPickerLock = false;
  String? _errorMessage;
  File? _downloadedApk;
  CancelToken? _cancelToken;
  StreamSubscription<BackgroundDownloadSnapshot>? _bgSubscription;
  bool _usingBackgroundDownload = false;

  void _acquireExternalHandoffLock() {
    _isHoldingSystemPickerLock = true;
    LifecycleService.setSystemPickerActive(true);
  }

  void _releaseExternalHandoffLock() {
    if (!_isHoldingSystemPickerLock) return;
    _isHoldingSystemPickerLock = false;
    LifecycleService.setSystemPickerActive(false);
  }

  String _formatMb(int bytes) => (bytes / (1024 * 1024)).toStringAsFixed(1);

  bool get _canInstallInApp =>
      _updateService.installerBridge.supportsInAppApkInstall &&
      widget.updateInfo.isDirectApkDownload;

  bool get _canDismiss =>
      !widget.updateInfo.isMandatory &&
      (_usingBackgroundDownload ||
          (_phase != _UpdatePhase.downloading &&
              _phase != _UpdatePhase.verifying));

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    if (_updateService.supportsBackgroundDownload) {
      _bgSubscription =
          _updateService.backgroundDownloadEvents.listen((snapshot) {
        if (!mounted || !snapshot.matches(widget.updateInfo)) return;
        final wasInFlight = _phase == _UpdatePhase.downloading ||
            _phase == _UpdatePhase.verifying;
        _applyBackgroundSnapshot(snapshot, autoLaunchOnComplete: wasInFlight);
      });
      unawaited(_syncBackgroundDownloadState());
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _bgSubscription?.cancel();
    _bgSubscription = null;
    if (!_usingBackgroundDownload) {
      _cancelToken?.cancel('disposed');
    }
    _releaseExternalHandoffLock();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed) return;

    if (_updateService.supportsBackgroundDownload) {
      unawaited(_syncBackgroundDownloadState());
    }

    if (_phase == _UpdatePhase.needsPermission && _downloadedApk != null) {
      _checkPermissionAfterResume();
    } else if (_isHoldingSystemPickerLock) {
      _releaseExternalHandoffLock();
    }
  }

  Future<void> _syncBackgroundDownloadState() async {
    final snapshot =
        await _updateService.getBackgroundDownloadState(widget.updateInfo);
    if (!mounted || snapshot == null || !snapshot.matches(widget.updateInfo)) {
      return;
    }
    if (snapshot.status == 'idle' && _phase == _UpdatePhase.idle) {
      return;
    }
    _applyBackgroundSnapshot(snapshot, autoLaunchOnComplete: false);
  }

  void _applyBackgroundSnapshot(
    BackgroundDownloadSnapshot snapshot, {
    required bool autoLaunchOnComplete,
  }) {
    if (!mounted) return;
    switch (snapshot.status) {
      case 'downloading':
        final total = snapshot.totalBytes;
        final received = snapshot.receivedBytes;
        setState(() {
          _usingBackgroundDownload = true;
          _phase = _UpdatePhase.downloading;
          _receivedBytes = received;
          _totalBytes = total;
          _hasDeterminateProgress = total > 0;
          _progress = total > 0 ? (received / total).clamp(0.0, 1.0) : 0.0;
          _errorMessage = null;
        });
      case 'verifying':
        setState(() {
          _usingBackgroundDownload = true;
          _phase = _UpdatePhase.verifying;
          _receivedBytes = snapshot.receivedBytes;
          _totalBytes = snapshot.totalBytes;
          _progress = 1.0;
          _hasDeterminateProgress = true;
          _errorMessage = null;
        });
      case 'completed':
        final path = snapshot.filePath;
        if (path == null || path.isEmpty) return;
        _downloadedApk = File(path);
        unawaited(
          _finalizeDownloadedApk(autoLaunch: autoLaunchOnComplete),
        );
      case 'error':
        setState(() {
          _usingBackgroundDownload = true;
          _phase = _UpdatePhase.error;
          _receivedBytes = snapshot.receivedBytes;
          _totalBytes = snapshot.totalBytes;
          _errorMessage = snapshot.errorMessage ??
              'Download paused due to a network error. Tap Retry Download to resume.';
        });
      case 'idle':
        if (_usingBackgroundDownload &&
            (_phase == _UpdatePhase.downloading ||
                _phase == _UpdatePhase.verifying)) {
          setState(() {
            _usingBackgroundDownload = false;
            _phase = _UpdatePhase.idle;
            _progress = 0.0;
            _receivedBytes = 0;
            _totalBytes = 0;
            _hasDeterminateProgress = false;
            _errorMessage = null;
          });
        }
    }
  }

  Future<void> _finalizeDownloadedApk({required bool autoLaunch}) async {
    if (autoLaunch) {
      HapticFeedback.mediumImpact();
    }
    final canInstall =
        await _updateService.installerBridge.canRequestPackageInstalls();
    if (!mounted) return;

    if (canInstall) {
      setState(() {
        _progress = 1.0;
        _hasDeterminateProgress = true;
        _phase = _UpdatePhase.readyToInstall;
        _errorMessage = null;
      });
      if (autoLaunch) {
        await _launchInstaller();
      }
    } else {
      setState(() {
        _progress = 1.0;
        _hasDeterminateProgress = true;
        _phase = _UpdatePhase.needsPermission;
        _errorMessage = null;
      });
    }
  }

  Future<void> _checkPermissionAfterResume() async {
    final allowed =
        await _updateService.installerBridge.canRequestPackageInstalls();
    if (!mounted) {
      _releaseExternalHandoffLock();
      return;
    }
    if (!allowed || _downloadedApk == null) {
      _releaseExternalHandoffLock();
      return;
    }
    setState(() {
      _phase = _UpdatePhase.readyToInstall;
      _errorMessage = null;
    });
    await _launchInstaller();
  }

  Future<void> _openInstallSettings() async {
    _acquireExternalHandoffLock();
    final opened =
        await _updateService.installerBridge.openInstallPermissionSettings();
    if (!opened) {
      _releaseExternalHandoffLock();
    }
  }

  void _dismissOptionalUpdate() {
    if (!_canDismiss) return;
    // Do not suppress future prompts while a background download is still active
    if (!_usingBackgroundDownload ||
        (_phase != _UpdatePhase.downloading &&
            _phase != _UpdatePhase.verifying)) {
      AppUpdateDialog._dismissedVersionKey =
          AppUpdateDialog._versionKey(widget.updateInfo);
    }
    Navigator.of(context).pop();
  }

  Future<void> _handlePrimaryAction() async {
    if (!_canInstallInApp) {
      await _launchExternalBrowser();
      return;
    }

    switch (_phase) {
      case _UpdatePhase.idle:
      case _UpdatePhase.error:
        await _startInAppDownload();
      case _UpdatePhase.needsPermission:
        await _openInstallSettings();
      case _UpdatePhase.readyToInstall:
        await _launchInstaller();
      case _UpdatePhase.downloading:
      case _UpdatePhase.verifying:
        return;
    }
  }

  Future<void> _startInAppDownload() async {
    if (_updateService.supportsBackgroundDownload) {
      setState(() {
        _usingBackgroundDownload = true;
        _phase = _UpdatePhase.downloading;
        _progress = 0.0;
        _receivedBytes = 0;
        _totalBytes = 0;
        _hasDeterminateProgress = false;
        _errorMessage = null;
        _cancelToken = null;
      });
      try {
        final started =
            await _updateService.startBackgroundDownload(widget.updateInfo);
        if (!mounted) return;
        if (!started) {
          // Fall back to direct Dart download if native service could not start
          _usingBackgroundDownload = false;
          await _startDirectDartDownload();
        }
      } on UpdateException catch (e) {
        if (!mounted) return;
        setState(() {
          _phase = _UpdatePhase.error;
          _errorMessage = e.message;
        });
      } catch (e) {
        debugPrint('[AppUpdateDialog] Failed starting background download: $e');
        if (!mounted) return;
        _usingBackgroundDownload = false;
        await _startDirectDartDownload();
      }
      return;
    }

    await _startDirectDartDownload();
  }

  Future<void> _startDirectDartDownload() async {
    final cancelToken = CancelToken();
    setState(() {
      _usingBackgroundDownload = false;
      _phase = _UpdatePhase.downloading;
      _progress = 0.0;
      _receivedBytes = 0;
      _totalBytes = 0;
      _hasDeterminateProgress = false;
      _errorMessage = null;
      _cancelToken = cancelToken;
    });

    try {
      final apkFile = await _updateService.downloadUpdateApk(
        widget.updateInfo,
        cancelToken: cancelToken,
        onProgress: (received, total) {
          if (!mounted) return;
          if (total > 0) {
            final fraction = (received / total).clamp(0.0, 1.0);
            setState(() {
              _receivedBytes = received;
              _totalBytes = total;
              _hasDeterminateProgress = true;
              _progress = fraction;
              if (received >= total) {
                _phase = _UpdatePhase.verifying;
              }
            });
          } else {
            setState(() {
              _receivedBytes = received;
              _totalBytes = 0;
              _hasDeterminateProgress = false;
            });
          }
        },
      );
      if (!mounted) return;

      _cancelToken = null;
      _downloadedApk = apkFile;
      HapticFeedback.mediumImpact();

      final canInstall =
          await _updateService.installerBridge.canRequestPackageInstalls();
      if (!mounted) return;

      if (canInstall) {
        setState(() {
          _progress = 1.0;
          _hasDeterminateProgress = true;
          _phase = _UpdatePhase.readyToInstall;
        });
        await _launchInstaller();
      } else {
        setState(() {
          _progress = 1.0;
          _hasDeterminateProgress = true;
          _phase = _UpdatePhase.needsPermission;
        });
      }
    } on DioException catch (e) {
      _cancelToken = null;
      if (!mounted) return;
      if (CancelToken.isCancel(e)) {
        setState(() {
          _phase = _UpdatePhase.idle;
          _progress = 0.0;
          _hasDeterminateProgress = false;
          _errorMessage = null;
        });
        return;
      }
      setState(() {
        _phase = _UpdatePhase.error;
        _errorMessage =
            'Failed to download the update package. Please try again.';
      });
    } on UpdateException catch (e) {
      _cancelToken = null;
      if (!mounted) return;
      setState(() {
        _phase = _UpdatePhase.error;
        _errorMessage = e.message;
      });
    } catch (e) {
      _cancelToken = null;
      debugPrint('[AppUpdateDialog] Unexpected download error: $e');
      if (!mounted) return;
      setState(() {
        _phase = _UpdatePhase.error;
        _errorMessage = 'Something went wrong while downloading the update.';
      });
    }
  }

  Future<void> _launchInstaller() async {
    final apkFile = _downloadedApk;
    if (apkFile == null) return;
    _acquireExternalHandoffLock();
    try {
      final launched =
          await _updateService.installerBridge.installApk(apkFile.path);
      if (!launched) {
        _releaseExternalHandoffLock();
        if (mounted) {
          setState(() {
            _phase = _UpdatePhase.error;
            _errorMessage =
                'Could not open the Android installer. You can retry or download in your browser.';
          });
        }
      }
    } on UpdateException catch (e) {
      _releaseExternalHandoffLock();
      if (!mounted) return;
      setState(() {
        _phase = _UpdatePhase.error;
        _errorMessage = e.message;
      });
    } catch (e) {
      _releaseExternalHandoffLock();
      debugPrint('[AppUpdateDialog] Installer launch failed: $e');
      if (!mounted) return;
      setState(() {
        _phase = _UpdatePhase.error;
        _errorMessage =
            'Could not open the Android installer. You can retry or download in your browser.';
      });
    }
  }

  Future<void> _launchExternalBrowser() async {
    if (!UpdateInfo.isTrustedDownloadUrl(widget.updateInfo.downloadUrl)) {
      debugPrint('[AppUpdateDialog] Refused to launch untrusted update URL');
      return;
    }
    final uri = Uri.parse(widget.updateInfo.downloadUrl);
    try {
      if (widget.externalUrlLauncher != null) {
        await widget.externalUrlLauncher!(uri);
      } else {
        await launchUrl(uri, mode: LaunchMode.externalApplication);
      }
    } catch (e) {
      debugPrint('[AppUpdateDialog] Could not launch $uri: $e');
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Could not open download link. Please try again.'),
          behavior: SnackBarBehavior.floating,
        ),
      );
    }
  }

  String _headingText() {
    switch (_phase) {
      case _UpdatePhase.idle:
        return widget.updateInfo.isMandatory
            ? 'New update is available'
            : 'An update is available';
      case _UpdatePhase.downloading:
        return 'Downloading update';
      case _UpdatePhase.verifying:
        return 'Verifying update';
      case _UpdatePhase.needsPermission:
        return 'Allow app installs';
      case _UpdatePhase.readyToInstall:
        return 'Update ready to install';
      case _UpdatePhase.error:
        return 'Update could not complete';
    }
  }

  String _primaryButtonLabel() {
    switch (_phase) {
      case _UpdatePhase.idle:
        return 'Update Now';
      case _UpdatePhase.downloading:
        if (_hasDeterminateProgress) {
          return 'Downloading ${(_progress * 100).round()}%';
        }
        return _receivedBytes > 0
            ? 'Downloading ${_formatMb(_receivedBytes)} MB...'
            : 'Downloading...';
      case _UpdatePhase.verifying:
        return 'Verifying...';
      case _UpdatePhase.needsPermission:
        return 'Open Install Settings';
      case _UpdatePhase.readyToInstall:
        return 'Install Update';
      case _UpdatePhase.error:
        return 'Retry Download';
    }
  }

  @override
  Widget build(BuildContext context) {
    final info = widget.updateInfo;
    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);
    final hairline = AppTheme.hairlineBorder(context);
    final cobalt = AppTheme.cobalt(context);

    return Scaffold(
      backgroundColor: AppTheme.scaffoldColor(context),
      body: Stack(
        children: [
          const Positioned(
            top: 0,
            left: 0,
            right: 0,
            child: AuthWatermarkBackground(height: 260),
          ),
          SafeArea(
            child: Column(
              children: [
                _buildTopBar(context, inkPrimary),
                Expanded(
                  child: SingleChildScrollView(
                    padding: const EdgeInsets.fromLTRB(24, 12, 24, 24),
                    child: Column(
                      children: [
                        const SizedBox(height: 12),
                        _HeroBadge(phase: _phase, isMandatory: info.isMandatory),
                        const SizedBox(height: 24),
                        Text(
                          _headingText(),
                          textAlign: TextAlign.center,
                          style: TextStyle(
                            fontSize: 24,
                            fontWeight: FontWeight.w800,
                            letterSpacing: -0.5,
                            color: inkPrimary,
                          ),
                        ),
                        const SizedBox(height: 10),
                        Wrap(
                          alignment: WrapAlignment.center,
                          spacing: 8,
                          runSpacing: 8,
                          children: [
                            _VersionPill(
                              label: 'Version ${info.latestVersion}',
                              color: cobalt,
                            ),
                            if (info.isMandatory)
                              const _VersionPill(
                                label: 'Required update',
                                color: AppTheme.dangerColor,
                              ),
                          ],
                        ),
                        if (info.isMandatory &&
                            _phase == _UpdatePhase.idle) ...[
                          const SizedBox(height: 14),
                          Text(
                            'This version of PropertyStack is no longer supported. Update now to continue.',
                            textAlign: TextAlign.center,
                            style: TextStyle(
                              fontSize: 14,
                              height: 1.45,
                              color: inkSecondary,
                            ),
                          ),
                        ],
                        const SizedBox(height: 28),
                        Divider(height: 1, color: hairline),
                        const SizedBox(height: 24),
                        Align(
                          alignment: Alignment.centerLeft,
                          child: Text(
                            "What's new in ${info.latestVersion}",
                            style: TextStyle(
                              fontSize: 16,
                              fontWeight: FontWeight.w700,
                              color: inkPrimary,
                            ),
                          ),
                        ),
                        const SizedBox(height: 14),
                        if (info.highlights.isNotEmpty)
                          ...info.highlights.map(
                            (highlight) => _HighlightRow(
                              text: highlight,
                              cobalt: cobalt,
                              inkSecondary: inkSecondary,
                            ),
                          )
                        else
                          Align(
                            alignment: Alignment.centerLeft,
                            child: Text(
                              info.releaseNotes,
                              style: TextStyle(
                                fontSize: 14.5,
                                height: 1.55,
                                color: inkSecondary,
                              ),
                            ),
                          ),
                        if (_phase == _UpdatePhase.needsPermission) ...[
                          const SizedBox(height: 20),
                          const _InfoBanner(
                            icon: Icons.admin_panel_settings_outlined,
                            color: AppTheme.warningColor,
                            text:
                                'Turn on "Allow from this source" for PropertyStack once in Settings, then return here to finish installing.',
                          ),
                        ],
                        if (_phase == _UpdatePhase.error &&
                            _errorMessage != null) ...[
                          const SizedBox(height: 20),
                          _InfoBanner(
                            icon: Icons.error_outline_rounded,
                            color: AppTheme.dangerColor,
                            text: _errorMessage!,
                          ),
                        ],
                      ],
                    ),
                  ),
                ),
                _buildBottomActions(context, inkSecondary),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildTopBar(BuildContext context, Color inkPrimary) {
    return SizedBox(
      height: 56,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 8),
        child: Row(
          children: [
            if (_canDismiss)
              IconButton(
                tooltip: 'Close',
                onPressed: _dismissOptionalUpdate,
                style: IconButton.styleFrom(
                  minimumSize: const Size(48, 48),
                ),
                icon: Icon(Icons.close_rounded, color: inkPrimary),
              )
            else
              const SizedBox(width: 48),
            Expanded(
              child: Text(
                'App Update',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w700,
                  color: inkPrimary,
                ),
              ),
            ),
            const SizedBox(width: 48),
          ],
        ),
      ),
    );
  }

  String _downloadHelperText() {
    if (_usingBackgroundDownload) {
      if (_phase == _UpdatePhase.downloading) {
        if (_hasDeterminateProgress && _totalBytes > 0) {
          return '${_formatMb(_receivedBytes)} / ${_formatMb(_totalBytes)} MB • Continues if screen locks';
        }
        if (_receivedBytes > 0) {
          return '${_formatMb(_receivedBytes)} MB downloaded • Continues if screen locks';
        }
      }
      return 'Download continues in the background even if your screen locks.';
    }
    if (_phase == _UpdatePhase.downloading) {
      if (_hasDeterminateProgress && _totalBytes > 0) {
        return '${_formatMb(_receivedBytes)} / ${_formatMb(_totalBytes)} MB • Keep the app open';
      }
      if (_receivedBytes > 0) {
        return '${_formatMb(_receivedBytes)} MB downloaded • Keep the app open';
      }
    }
    return 'Keep the app open while the update downloads.';
  }

  Widget _buildBottomActions(BuildContext context, Color inkSecondary) {
    final showHelperNote =
        _phase == _UpdatePhase.downloading || _phase == _UpdatePhase.verifying;
    final showBrowserFallback = _canInstallInApp &&
        (_phase == _UpdatePhase.error ||
            _phase == _UpdatePhase.needsPermission ||
            _phase == _UpdatePhase.readyToInstall);

    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(24, 8, 24, 20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (showHelperNote) ...[
              Text(
                _downloadHelperText(),
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 12.5, color: inkSecondary),
              ),
              const SizedBox(height: 12),
            ],
            _buildPrimaryButton(context),
            const SizedBox(height: 8),
            if (_phase == _UpdatePhase.downloading &&
                !widget.updateInfo.isMandatory)
              TextButton(
                key: const ValueKey('cancel_download_btn'),
                onPressed: () {
                  if (_usingBackgroundDownload) {
                    unawaited(_cancelNativeDownload());
                  } else {
                    _cancelToken?.cancel('user_cancelled');
                  }
                },
                style: TextButton.styleFrom(
                  foregroundColor: inkSecondary,
                  minimumSize: const Size(88, 48),
                ),
                child: const Text('Cancel download'),
              )
            else if (_canDismiss)
              TextButton(
                key: const ValueKey('not_now_btn'),
                onPressed: _dismissOptionalUpdate,
                style: TextButton.styleFrom(
                  foregroundColor: inkSecondary,
                  minimumSize: const Size(88, 48),
                ),
                child: const Text('Not now'),
              ),
            if (showBrowserFallback)
              TextButton(
                key: const ValueKey('browser_fallback_btn'),
                onPressed: _launchExternalBrowser,
                style: TextButton.styleFrom(
                  foregroundColor: AppTheme.cobalt(context),
                  minimumSize: const Size(88, 44),
                  textStyle: const TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                child: const Text('Download in browser instead'),
              ),
          ],
        ),
      ),
    );
  }

  Future<void> _cancelNativeDownload() async {
    await _updateService.cancelBackgroundDownload();
    if (!mounted) return;
    setState(() {
      _usingBackgroundDownload = false;
      _phase = _UpdatePhase.idle;
      _progress = 0.0;
      _receivedBytes = 0;
      _totalBytes = 0;
      _hasDeterminateProgress = false;
      _errorMessage = null;
    });
  }

  Widget _buildPrimaryButton(BuildContext context) {
    final label = _primaryButtonLabel();

    if (_phase == _UpdatePhase.downloading) {
      return _ProgressActionButton(
        label: label,
        progress: _progress,
        isIndeterminate: !_hasDeterminateProgress,
      );
    }

    final isVerifying = _phase == _UpdatePhase.verifying;
    final backgroundColor = _phase == _UpdatePhase.readyToInstall
        ? AppTheme.successColor
        : AppTheme.cobalt(context);

    return SizedBox(
      width: double.infinity,
      height: 56,
      child: ElevatedButton(
        onPressed: isVerifying ? null : _handlePrimaryAction,
        style: ElevatedButton.styleFrom(
          backgroundColor: backgroundColor,
          disabledBackgroundColor: backgroundColor.withValues(alpha: 0.75),
          foregroundColor: Colors.white,
          disabledForegroundColor: Colors.white,
          elevation: 0,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(28),
          ),
          textStyle: const TextStyle(
            fontSize: 16,
            fontWeight: FontWeight.w700,
            letterSpacing: 0.1,
          ),
        ),
        child: isVerifying
            ? const Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(
                      strokeWidth: 2.2,
                      color: Colors.white,
                    ),
                  ),
                  SizedBox(width: 10),
                  Text('Verifying...'),
                ],
              )
            : Text(label),
      ),
    );
  }
}

class _HeroBadge extends StatelessWidget {
  final _UpdatePhase phase;
  final bool isMandatory;

  const _HeroBadge({
    required this.phase,
    required this.isMandatory,
  });

  @override
  Widget build(BuildContext context) {
    final cobalt = AppTheme.cobalt(context);
    final List<Color> gradientColors;
    final IconData icon;
    final Color shadowColor;

    switch (phase) {
      case _UpdatePhase.readyToInstall:
        gradientColors = const [AppTheme.successColor, Color(0xFF047857)];
        icon = Icons.check_rounded;
        shadowColor = AppTheme.successColor;
      case _UpdatePhase.error:
        gradientColors = const [AppTheme.dangerColor, Color(0xFFB91C1C)];
        icon = Icons.error_outline_rounded;
        shadowColor = AppTheme.dangerColor;
      case _UpdatePhase.needsPermission:
        gradientColors = const [AppTheme.warningColor, Color(0xFFB45309)];
        icon = Icons.admin_panel_settings_outlined;
        shadowColor = AppTheme.warningColor;
      case _UpdatePhase.idle:
      case _UpdatePhase.downloading:
      case _UpdatePhase.verifying:
        gradientColors = [cobalt, AppTheme.brandCobaltDark];
        icon = isMandatory
            ? Icons.rocket_launch_rounded
            : Icons.arrow_upward_rounded;
        shadowColor = cobalt;
    }

    return Container(
      width: 84,
      height: 84,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: gradientColors,
        ),
        boxShadow: [
          BoxShadow(
            color: shadowColor.withValues(alpha: 0.28),
            blurRadius: 20,
            offset: const Offset(0, 10),
          ),
        ],
      ),
      child: Icon(icon, color: Colors.white, size: 42),
    );
  }
}

class _VersionPill extends StatelessWidget {
  final String label;
  final Color color;

  const _VersionPill({required this.label, required this.color});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
      decoration: BoxDecoration(
        color: color.withValues(alpha: AppTheme.isDark(context) ? 0.18 : 0.10),
        borderRadius: BorderRadius.circular(999),
        border: Border.all(
          color: color.withValues(alpha: 0.25),
        ),
      ),
      child: Text(
        label,
        style: TextStyle(
          fontSize: 12.5,
          fontWeight: FontWeight.w700,
          color: color,
        ),
      ),
    );
  }
}

class _HighlightRow extends StatelessWidget {
  final String text;
  final Color cobalt;
  final Color inkSecondary;

  const _HighlightRow({
    required this.text,
    required this.cobalt,
    required this.inkSecondary,
  });

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.only(top: 6),
            child: Container(
              width: 7,
              height: 7,
              decoration: BoxDecoration(
                color: cobalt,
                shape: BoxShape.circle,
              ),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Text(
              text,
              style: TextStyle(
                fontSize: 14.5,
                height: 1.5,
                color: inkSecondary,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _InfoBanner extends StatelessWidget {
  final IconData icon;
  final Color color;
  final String text;

  const _InfoBanner({
    required this.icon,
    required this.color,
    required this.text,
  });

  @override
  Widget build(BuildContext context) {
    final isDark = AppTheme.isDark(context);

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: color.withValues(alpha: isDark ? 0.14 : 0.08),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(
          color: color.withValues(alpha: 0.3),
        ),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, color: color, size: 20),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              text,
              style: TextStyle(
                fontSize: 13.5,
                height: 1.45,
                fontWeight: FontWeight.w500,
                color: isDark ? AppTheme.darkTextPrimary : AppTheme.brandNavy,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _ProgressActionButton extends StatelessWidget {
  final String label;
  final double progress;
  final bool isIndeterminate;

  const _ProgressActionButton({
    required this.label,
    required this.progress,
    this.isIndeterminate = false,
  });

  @override
  Widget build(BuildContext context) {
    final cobalt = AppTheme.cobalt(context);
    final clamped = progress.clamp(0.0, 1.0);
    final isDark = AppTheme.isDark(context);
    final trackColor = cobalt.withValues(alpha: isDark ? 0.22 : 0.14);
    final baseTextColor = isDark ? AppTheme.darkTextPrimary : cobalt;

    if (isIndeterminate) {
      return Semantics(
        label: label,
        excludeSemantics: true,
        child: ClipRRect(
          borderRadius: BorderRadius.circular(28),
          child: SizedBox(
            width: double.infinity,
            height: 56,
            child: Stack(
              fit: StackFit.expand,
              children: [
                LinearProgressIndicator(
                  minHeight: 56,
                  backgroundColor: trackColor,
                  valueColor: AlwaysStoppedAnimation<Color>(
                    cobalt.withValues(alpha: 0.45),
                  ),
                ),
                Center(
                  child: Text(
                    label,
                    style: TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w700,
                      color: isDark ? Colors.white : AppTheme.brandNavy,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      );
    }

    return Semantics(
      label: label,
      value: '${(clamped * 100).round()}%',
      excludeSemantics: true,
      child: ClipRRect(
        borderRadius: BorderRadius.circular(28),
        child: SizedBox(
          width: double.infinity,
          height: 56,
          child: Stack(
            fit: StackFit.expand,
            children: [
              ColoredBox(color: trackColor),
              Center(
                child: Text(
                  label,
                  style: TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w700,
                    color: baseTextColor,
                  ),
                ),
              ),
              TweenAnimationBuilder<double>(
                tween: Tween<double>(end: clamped),
                duration: const Duration(milliseconds: 180),
                curve: Curves.easeOut,
                builder: (context, animatedValue, child) {
                  return ClipRect(
                    clipper: _WidthFractionClipper(animatedValue),
                    child: child,
                  );
                },
                child: ColoredBox(
                  color: cobalt,
                  child: Center(
                    child: Text(
                      label,
                      style: const TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w700,
                        color: Colors.white,
                      ),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _WidthFractionClipper extends CustomClipper<Rect> {
  final double fraction;

  const _WidthFractionClipper(this.fraction);

  @override
  Rect getClip(Size size) {
    return Rect.fromLTWH(0, 0, size.width * fraction.clamp(0.0, 1.0), size.height);
  }

  @override
  bool shouldReclip(covariant _WidthFractionClipper oldClipper) {
    return oldClipper.fraction != fraction;
  }
}
