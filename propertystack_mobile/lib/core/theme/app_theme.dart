import 'package:flutter/material.dart';

class AppTheme {
  // Brand Core Palette (sampled from PropertyStack logo & splash)
  static const brandNavy = Color(0xFF0A192F);
  static const brandNavyHover = Color(0xFF112240);
  static const brandCobalt = Color(0xFF0066FF);
  static const brandCobaltDark = Color(0xFF0052CC);
  static const brandCobaltLight = Color(0xFF3B82F6);
  static const brandSkyTint = Color(0xFFEFF6FF);
  static const brandSkyMuted = Color(0xFFDBEAFE);
  static const brandSkyBorder = Color(0xFFBFDBFE);

  // Dark Mode OLED Brand Navy Surfaces
  static const darkBackground = Color(0xFF060B19);
  static const darkSurface = Color(0xFF0D1829);
  static const darkSurfaceElevated = Color(0xFF13223D);
  static const darkBorder = Color(0xFF1E293B);
  static const darkTextPrimary = Color(0xFFE2E8F0);
  static const darkTextSecondary = Color(0xFF94A3B8);

  // Semantic Financial Status Colors
  static const successColor = Color(0xFF059669);
  static const warningColor = Color(0xFFD97706);
  static const dangerColor = Color(0xFFDC2626);

  // Backwards-compatible Light Palette Aliases
  static const primaryColor = brandCobalt;
  static const accentColor = brandNavy;
  static const backgroundColor = Color(0xFFF8FAFC);
  static const cardColor = Colors.white;
  static const textPrimary = brandNavy;
  static const textSecondary = Color(0xFF64748B);
  static const borderColor = Color(0xFFE2E8F0);

  // Adaptive Theme Context Helpers
  static bool isDark(BuildContext context) =>
      Theme.of(context).brightness == Brightness.dark;

  static Color scaffoldColor(BuildContext context) =>
      isDark(context) ? darkBackground : backgroundColor;

  static Color surfaceColor(BuildContext context) =>
      isDark(context) ? darkSurface : cardColor;

  static Color elevatedSurfaceColor(BuildContext context) =>
      isDark(context) ? darkSurfaceElevated : const Color(0xFFF1F5F9);

  static Color inkPrimary(BuildContext context) =>
      isDark(context) ? darkTextPrimary : brandNavy;

  static Color inkSecondary(BuildContext context) =>
      isDark(context) ? darkTextSecondary : textSecondary;

  static Color hairlineBorder(BuildContext context) =>
      isDark(context) ? darkBorder : borderColor;

  static Color cobalt(BuildContext context) =>
      isDark(context) ? brandCobaltLight : brandCobalt;

  static Color navyOrCobalt(BuildContext context) =>
      isDark(context) ? brandCobalt : brandNavy;

  static ThemeData get lightTheme {
    return ThemeData(
      useMaterial3: true,
      brightness: Brightness.light,
      fontFamily: 'Inter',
      colorScheme: const ColorScheme.light(
        primary: brandCobalt,
        onPrimary: Colors.white,
        secondary: brandNavy,
        onSecondary: Colors.white,
        surface: cardColor,
        onSurface: brandNavy,
        outline: borderColor,
        error: dangerColor,
        onError: Colors.white,
      ),
      scaffoldBackgroundColor: backgroundColor,
      dividerColor: borderColor,
      appBarTheme: const AppBarTheme(
        backgroundColor: Colors.white,
        foregroundColor: brandNavy,
        elevation: 0,
        centerTitle: false,
        scrolledUnderElevation: 1,
        surfaceTintColor: Colors.transparent,
        shadowColor: Color(0x0A000000),
        titleTextStyle: TextStyle(
          color: brandNavy,
          fontSize: 20,
          fontWeight: FontWeight.w700,
          letterSpacing: -0.5,
        ),
        iconTheme: IconThemeData(color: brandNavy),
      ),
      cardTheme: CardThemeData(
        color: cardColor,
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(12),
          side: const BorderSide(color: borderColor),
        ),
        margin: EdgeInsets.zero,
      ),
      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ElevatedButton.styleFrom(
          backgroundColor: brandNavy,
          foregroundColor: Colors.white,
          minimumSize: const Size.fromHeight(52),
          elevation: 0,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(10),
          ),
          textStyle: const TextStyle(
            fontSize: 15,
            fontWeight: FontWeight.w600,
            letterSpacing: 0.1,
          ),
        ).copyWith(
          overlayColor: WidgetStateProperty.all(Colors.white.withAlpha(20)),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: brandNavy,
          side: const BorderSide(color: borderColor),
          minimumSize: const Size.fromHeight(48),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(10),
          ),
          textStyle: const TextStyle(
            fontSize: 15,
            fontWeight: FontWeight.w600,
          ),
        ),
      ),
      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(
          foregroundColor: brandCobalt,
          textStyle: const TextStyle(fontWeight: FontWeight.w600),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: cardColor,
        hintStyle: const TextStyle(color: textSecondary),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(10),
          borderSide: const BorderSide(color: borderColor),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(10),
          borderSide: const BorderSide(color: borderColor),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(10),
          borderSide: const BorderSide(color: brandCobalt, width: 1.5),
        ),
        contentPadding:
            const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
      ),
      bottomNavigationBarTheme: const BottomNavigationBarThemeData(
        backgroundColor: Colors.white,
        selectedItemColor: brandCobalt,
        unselectedItemColor: darkTextSecondary,
        elevation: 0,
        type: BottomNavigationBarType.fixed,
      ),
    );
  }

  static ThemeData get darkTheme {
    return ThemeData(
      useMaterial3: true,
      brightness: Brightness.dark,
      fontFamily: 'Inter',
      colorScheme: const ColorScheme.dark(
        primary: brandCobaltLight,
        onPrimary: Colors.white,
        secondary: brandCobalt,
        onSecondary: Colors.white,
        surface: darkSurface,
        onSurface: darkTextPrimary,
        outline: darkBorder,
        error: Color(0xFFF87171),
        onError: darkBackground,
      ),
      scaffoldBackgroundColor: darkBackground,
      dividerColor: darkBorder,
      appBarTheme: const AppBarTheme(
        backgroundColor: darkBackground,
        foregroundColor: darkTextPrimary,
        elevation: 0,
        centerTitle: false,
        scrolledUnderElevation: 1,
        surfaceTintColor: Colors.transparent,
        shadowColor: Color(0x40000000),
        titleTextStyle: TextStyle(
          color: darkTextPrimary,
          fontSize: 20,
          fontWeight: FontWeight.w700,
          letterSpacing: -0.5,
        ),
        iconTheme: IconThemeData(color: darkTextPrimary),
      ),
      cardTheme: CardThemeData(
        color: darkSurface,
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(12),
          side: const BorderSide(color: darkBorder),
        ),
        margin: EdgeInsets.zero,
      ),
      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ElevatedButton.styleFrom(
          backgroundColor: brandCobalt,
          foregroundColor: Colors.white,
          minimumSize: const Size.fromHeight(52),
          elevation: 0,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(10),
          ),
          textStyle: const TextStyle(
            fontSize: 15,
            fontWeight: FontWeight.w600,
            letterSpacing: 0.1,
          ),
        ).copyWith(
          overlayColor: WidgetStateProperty.all(Colors.white.withAlpha(20)),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: darkTextPrimary,
          side: const BorderSide(color: darkBorder),
          minimumSize: const Size.fromHeight(48),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(10),
          ),
          textStyle: const TextStyle(
            fontSize: 15,
            fontWeight: FontWeight.w600,
          ),
        ),
      ),
      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(
          foregroundColor: brandCobaltLight,
          textStyle: const TextStyle(fontWeight: FontWeight.w600),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: darkSurface,
        hintStyle: const TextStyle(color: darkTextSecondary),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(10),
          borderSide: const BorderSide(color: darkBorder),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(10),
          borderSide: const BorderSide(color: darkBorder),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(10),
          borderSide: const BorderSide(color: brandCobaltLight, width: 1.5),
        ),
        contentPadding:
            const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
      ),
      bottomNavigationBarTheme: const BottomNavigationBarThemeData(
        backgroundColor: darkSurface,
        selectedItemColor: brandCobaltLight,
        unselectedItemColor: darkTextSecondary,
        elevation: 0,
        type: BottomNavigationBarType.fixed,
      ),
    );
  }
}
