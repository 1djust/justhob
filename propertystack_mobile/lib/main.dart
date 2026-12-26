import 'dart:async' show unawaited;
import 'dart:ui' show PlatformDispatcher;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'core/network/api_client.dart';
import 'core/network/socket_service.dart';
import 'core/routing/app_router.dart';
import 'core/theme/app_theme.dart';
import 'core/theme/theme_mode_provider.dart';
import 'core/services/lifecycle_service.dart';
import 'core/services/mobile_error_reporter.dart';
import 'core/services/quick_unlock_service.dart';
import 'core/services/update_service.dart';
import 'features/auth/presentation/auth_notifier.dart';
import 'features/home/presentation/notifications_notifier.dart';

void main() async {
  WidgetsFlutterBinding.ensureInitialized();

  // --- LAYER 1: GLOBAL ERROR BOUNDARY ---
  // Override Flutter's default blank-screen crash behavior.
  // If any widget's build() method throws an unhandled exception,
  // instead of showing a blank/white screen in release mode, Flutter
  // will now render a graceful fallback UI (a red error card in debug,
  // or a silent grey card in release so the app keeps running).
  FlutterError.onError = (FlutterErrorDetails details) {
    FlutterError.presentError(details);
    debugPrint('[GlobalErrorBoundary] Flutter error caught: ${details.exceptionAsString()}');
    debugPrint('[GlobalErrorBoundary] Stack trace:\n${details.stack}');
    unawaited(
      MobileErrorReporter.reportError(
        details.exceptionAsString(),
        stackTrace: details.stack,
        context: <String, dynamic>{
          'origin': 'FlutterError.onError',
          if (details.library != null) 'library': details.library,
        },
      ),
    );
  };

  PlatformDispatcher.instance.onError = (Object error, StackTrace stack) {
    debugPrint('[GlobalErrorBoundary] Uncaught platform/async error: $error');
    debugPrint('[GlobalErrorBoundary] Stack trace:\n$stack');
    unawaited(
      MobileErrorReporter.reportError(
        error,
        stackTrace: stack,
        context: const <String, dynamic>{
          'origin': 'PlatformDispatcher.onError',
        },
      ),
    );
    return true;
  };

  ErrorWidget.builder = (FlutterErrorDetails details) {
    // In release mode, show a small, non-intrusive fallback card
    // instead of the red error screen or blank white page.
    if (const bool.fromEnvironment('dart.vm.product')) {
      return Container(
        margin: const EdgeInsets.all(8),
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: Colors.grey.shade100,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: Colors.grey.shade300),
        ),
        child: Row(
          children: [
            Icon(Icons.warning_amber_outlined, color: Colors.grey.shade400),
            const SizedBox(width: 12),
            const Expanded(
              child: Text(
                'This section could not be loaded. Please pull to refresh.',
                style: TextStyle(color: Colors.grey),
              ),
            ),
          ],
        ),
      );
    }
    // In debug mode, keep the full red error screen so we can see stack traces.
    return ErrorWidget(details.exception);
  };

  // Initialize nested dependencies
  await ApiClient().init();
  await ThemeModeService().init();
  await QuickUnlockService().init();
  unawaited(UpdateService().cleanupOldUpdateApks());
  await SocketService().init();

  runApp(
    const ProviderScope(
      child: MainApp(),
    ),
  );
}

final socketEventStreamProvider = StreamProvider<Map<String, dynamic>>((ref) {
  return SocketService().eventStream;
});

class MainApp extends ConsumerWidget {
  const MainApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final router = ref.watch(routerProvider);
    final themeMode = ref.watch(themeModeProvider);

    // Initialize lifecycle observer for security (logout on background)
    ref.watch(lifecycleServiceProvider);

    // Listen for socket events and refresh global state if needed
    ref.listen(socketEventStreamProvider, (prev, next) {
      if (next.hasValue) {
        final type = next.value!['type'];
        debugPrint('[MainApp] Global Socket Event: $type');

        // Trigger refresh for notifications count globally
        if (type == 'NOTIFICATION_CREATED' || type == 'LEASE_RENEWAL_OFFER') {
          ref.read(notificationsProvider.notifier).fetchNotifications();
        }
        if (type == 'WORKSPACE_UPDATED' || type == 'UPGRADE_REQUEST_UPDATED') {
          ref.read(authStateProvider.notifier).refreshUserSilently();
        }
        if (type == 'NOTIFICATION_CREATED') {
          final payload = next.value!['data'];
          final notifType = payload is Map
              ? (payload['type']?.toString() ?? '')
              : '';
          if (notifType.startsWith('UPGRADE_') ||
              notifType.startsWith('SUBSCRIPTION_')) {
            ref.read(authStateProvider.notifier).refreshUserSilently();
          }
        }
      }
    });

    return MaterialApp.router(
      title: 'PropertyStack Tenant',
      debugShowCheckedModeBanner: false,
      theme: AppTheme.lightTheme,
      darkTheme: AppTheme.darkTheme,
      themeMode: themeMode,
      routerConfig: router,
      builder: (context, child) => AnnotatedRegion<SystemUiOverlayStyle>(
        value: AppTheme.systemOverlayStyle(context),
        child: child ?? const SizedBox.shrink(),
      ),
    );
  }
}
