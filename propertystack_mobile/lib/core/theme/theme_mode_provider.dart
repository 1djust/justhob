import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../services/quick_unlock_service.dart';

class ThemeModeService {
  static final ThemeModeService _instance = ThemeModeService._internal();
  factory ThemeModeService() => _instance;
  ThemeModeService._internal();

  static const String _themeKey = 'app_theme_mode';
  final QuickUnlockStorage _storage = const SecureQuickUnlockStorage();
  ThemeMode _cachedMode = ThemeMode.system;

  ThemeMode get cachedMode => _cachedMode;

  Future<ThemeMode> init() async {
    final raw = await _storage.read(_themeKey);
    _cachedMode = _parse(raw);
    return _cachedMode;
  }

  Future<void> save(ThemeMode mode) async {
    _cachedMode = mode;
    await _storage.write(_themeKey, mode.name);
  }

  static ThemeMode _parse(String? raw) {
    switch (raw) {
      case 'light':
        return ThemeMode.light;
      case 'dark':
        return ThemeMode.dark;
      default:
        return ThemeMode.system;
    }
  }

  static String labelFor(ThemeMode mode) {
    switch (mode) {
      case ThemeMode.light:
        return 'Light Mode';
      case ThemeMode.dark:
        return 'Dark Mode';
      case ThemeMode.system:
        return 'System Default';
    }
  }
}

class ThemeModeNotifier extends StateNotifier<ThemeMode> {
  ThemeModeNotifier() : super(ThemeModeService().cachedMode);

  Future<void> setThemeMode(ThemeMode mode) async {
    state = mode;
    await ThemeModeService().save(mode);
  }
}

final themeModeProvider =
    StateNotifierProvider<ThemeModeNotifier, ThemeMode>((ref) {
  return ThemeModeNotifier();
});
