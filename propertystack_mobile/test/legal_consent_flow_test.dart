import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:propertystack_mobile/core/utils/legal_url_launcher.dart';
import 'package:propertystack_mobile/features/auth/presentation/register_screen.dart';
import 'package:url_launcher/url_launcher.dart';

bool _tapSpanWithText(WidgetTester tester, String targetText) {
  final richTexts = tester.widgetList<RichText>(find.byType(RichText));
  for (final richText in richTexts) {
    final span = richText.text;
    if (span is TextSpan) {
      bool tapped = false;
      span.visitChildren((inlineSpan) {
        if (inlineSpan is TextSpan &&
            inlineSpan.text == targetText &&
            inlineSpan.recognizer is TapGestureRecognizer) {
          (inlineSpan.recognizer as TapGestureRecognizer).onTap?.call();
          tapped = true;
          return false;
        }
        return true;
      });
      if (tapped) return true;
    }
  }
  return false;
}

String _collectRichTexts(WidgetTester tester) {
  return tester
      .widgetList<RichText>(find.byType(RichText))
      .map((rt) => rt.text.toPlainText())
      .join('\n');
}

void main() {
  testWidgets(
    'RegisterScreen opens web Terms & Privacy in in-app browser tab, preserves form fields, and enforces consent checkbox',
    (tester) async {
      final launchedRequests = <({Uri url, LaunchMode mode})>[];

      final router = GoRouter(
        initialLocation: '/register',
        routes: [
          GoRoute(
            path: '/register',
            builder: (context, state) => RegisterScreen(
              legalUrlLauncher: (url, {required mode}) async {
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

      // 1. Enter registration details
      final fields = find.byType(TextFormField);
      expect(fields, findsNWidgets(4));

      await tester.enterText(fields.at(0), 'Adaobi Okafor');
      await tester.enterText(fields.at(1), 'adaobi@djusttech.ng');
      await tester.enterText(fields.at(2), 'StrongPass#2026');
      await tester.enterText(fields.at(3), 'StrongPass#2026');
      await tester.pump();

      // 2. Verify Create Account button is disabled before ticking checkbox
      ElevatedButton submitButton = tester.widget<ElevatedButton>(
        find.widgetWithText(ElevatedButton, 'Create Account'),
      );
      expect(submitButton.onPressed, isNull);

      // 3. Tap "Terms" link -> verify web URL opened in inAppBrowserView & form preserved
      expect(_tapSpanWithText(tester, 'Terms'), isTrue);
      await tester.pumpAndSettle();

      expect(launchedRequests.length, 1);
      expect(launchedRequests[0].url, LegalUrls.terms);
      expect(launchedRequests[0].mode, LaunchMode.inAppBrowserView);
      expect(_collectRichTexts(tester), contains('Terms (Read)'));
      expect(find.text('Adaobi Okafor'), findsOneWidget);
      expect(find.text('adaobi@djusttech.ng'), findsOneWidget);

      // 4. Tap "Privacy Policy" link -> verify web URL opened in inAppBrowserView & form preserved
      expect(_tapSpanWithText(tester, 'Privacy Policy'), isTrue);
      await tester.pumpAndSettle();

      expect(launchedRequests.length, 2);
      expect(launchedRequests[1].url, LegalUrls.privacy);
      expect(launchedRequests[1].mode, LaunchMode.inAppBrowserView);
      expect(_collectRichTexts(tester), contains('Privacy Policy (Read)'));
      expect(find.text('Adaobi Okafor'), findsOneWidget);
      expect(find.text('adaobi@djusttech.ng'), findsOneWidget);

      // 5. Tick consent checkbox -> verify Create Account button becomes enabled
      await tester.ensureVisible(find.byType(Checkbox));
      await tester.tap(find.byType(Checkbox));
      await tester.pump();

      submitButton = tester.widget<ElevatedButton>(
        find.widgetWithText(ElevatedButton, 'Create Account'),
      );
      expect(submitButton.onPressed, isNotNull);
    },
  );
}
