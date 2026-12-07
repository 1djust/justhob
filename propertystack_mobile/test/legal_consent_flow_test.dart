import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:propertystack_mobile/core/utils/legal_url_launcher.dart';
import 'package:propertystack_mobile/features/auth/presentation/login_screen.dart';
import 'package:url_launcher/url_launcher.dart';

void main() {
  testWidgets(
    'LoginScreen Create Account opens Web onboarding in in-app browser tab and pre-fills email on deep-link return',
    (tester) async {
      final launchedRequests = <({Uri url, LaunchMode mode})>[];

      final router = GoRouter(
        initialLocation: '/login',
        routes: [
          GoRoute(
            path: '/link',
            redirect: (context, state) {
              final email = state.uri.queryParameters['email'];
              final onboarded = state.uri.queryParameters['onboarded'];
              return Uri(
                path: '/login',
                queryParameters: {
                  if (email != null) 'email': email,
                  if (onboarded != null) 'onboarded': onboarded,
                },
              ).toString();
            },
          ),
          GoRoute(
            path: '/login',
            builder: (context, state) => LoginScreen(
              key: ValueKey(
                'login_${state.uri.queryParameters['email']}_${state.uri.queryParameters['onboarded']}',
              ),
              initialEmail: state.uri.queryParameters['email'],
              onboarded: state.uri.queryParameters['onboarded'] == '1',
              webLauncher: (url, {required mode}) async {
                launchedRequests.add((url: url, mode: mode));
                return true;
              },
            ),
          ),
        ],
      );

      await tester.pumpWidget(
        ProviderScope(
          child: MaterialApp.router(routerConfig: router),
        ),
      );
      await tester.pumpAndSettle();

      // 1. Tap "Create Account" on Welcome Back screen -> verify Web onboarding opens in inAppBrowserView
      await tester.ensureVisible(find.text('Create Account'));
      await tester.tap(find.text('Create Account'));
      await tester.pumpAndSettle();

      expect(launchedRequests.length, 1);
      expect(launchedRequests[0].url, LegalUrls.registerFromMobile);
      expect(launchedRequests[0].mode, LaunchMode.inAppBrowserView);

      // 2. Simulate Web onboarding completion deep-linking back into the mobile app
      router.go('/link?action=login&email=adaobi@djusttech.ng&onboarded=1');
      await tester.pumpAndSettle();

      expect(
        find.text(
          'Workspace setup complete! Enter your password below to sign in.',
        ),
        findsOneWidget,
      );
      expect(find.text('adaobi@djusttech.ng'), findsOneWidget);
    },
  );
}
