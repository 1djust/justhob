import 'package:flutter/material.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';
import 'package:package_info_plus/package_info_plus.dart';

class HelpSupportScreen extends StatefulWidget {
  const HelpSupportScreen({super.key});

  @override
  State<HelpSupportScreen> createState() => _HelpSupportScreenState();
}

class _HelpSupportScreenState extends State<HelpSupportScreen> {
  String _appVersion = 'Loading...';

  @override
  void initState() {
    super.initState();
    _loadAppVersion();
  }

  Future<void> _loadAppVersion() async {
    try {
      final info = await PackageInfo.fromPlatform();
      if (mounted) {
        setState(() {
          _appVersion = 'v${info.version}+${info.buildNumber}';
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _appVersion = 'v0.2.0';
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return Scaffold(
      backgroundColor: AppTheme.scaffoldColor(context),
      appBar: AppBar(
        title: const Text('Help & Support'),
        backgroundColor: AppTheme.surfaceColor(context),
        elevation: 0,
        scrolledUnderElevation: 0,
        iconTheme: IconThemeData(color: AppTheme.inkPrimary(context)),
        titleTextStyle: theme.textTheme.titleLarge?.copyWith(
          color: AppTheme.inkPrimary(context),
          fontWeight: FontWeight.bold,
        ),
      ),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            _buildSectionHeader(context, 'Contact Us'),
            _buildActionCard(
              context: context,
              icon: Icons.support_agent_rounded,
              title: 'Contact Property Manager',
              subtitle: 'Send a message directly to your property management team.',
              onTap: () {
                ScaffoldMessenger.of(context).showSnackBar(
                  const SnackBar(content: Text('Opening messaging portal...')),
                );
              },
            ),
            const SizedBox(height: 16),
            _buildActionCard(
              context: context,
              icon: Icons.bug_report_outlined,
              title: 'Report an Issue',
              subtitle: 'Experiencing technical difficulties with the app?',
              onTap: () {
                ScaffoldMessenger.of(context).showSnackBar(
                  const SnackBar(content: Text('Opening bug report form...')),
                );
              },
            ),
            const SizedBox(height: 32),
            _buildSectionHeader(context, 'Resources'),
            ListTile(
              onTap: () {
                ScaffoldMessenger.of(context).showSnackBar(
                  const SnackBar(content: Text('Opening FAQ...')),
                );
              },
              contentPadding: EdgeInsets.zero,
              leading: Icon(Icons.help_outline_rounded, color: AppTheme.inkPrimary(context)),
              title: Text(
                'Frequently Asked Questions',
                style: TextStyle(
                  fontWeight: FontWeight.w600,
                  fontSize: 16,
                  color: AppTheme.inkPrimary(context),
                ),
              ),
              trailing: Icon(Icons.chevron_right_rounded, color: AppTheme.inkSecondary(context)),
            ),
            Divider(height: 32, color: AppTheme.hairlineBorder(context)),
            ListTile(
              onTap: () {
                ScaffoldMessenger.of(context).showSnackBar(
                  const SnackBar(content: Text('Opening User Guide...')),
                );
              },
              contentPadding: EdgeInsets.zero,
              leading: Icon(Icons.menu_book_rounded, color: AppTheme.inkPrimary(context)),
              title: Text(
                'Tenant User Guide',
                style: TextStyle(
                  fontWeight: FontWeight.w600,
                  fontSize: 16,
                  color: AppTheme.inkPrimary(context),
                ),
              ),
              trailing: Icon(Icons.chevron_right_rounded, color: AppTheme.inkSecondary(context)),
            ),
            const SizedBox(height: 64),
            Center(
              child: Column(
                children: [
                  Image.asset(
                    'assets/icon/app_icon.png',
                    height: 48,
                  ),
                  const SizedBox(height: 8),
                  Text(
                    'PropertyStack Tenant App',
                    style: TextStyle(
                      fontWeight: FontWeight.bold,
                      color: AppTheme.inkSecondary(context),
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    'Version $_appVersion',
                    style: TextStyle(
                      color: AppTheme.inkSecondary(context),
                      fontSize: 13,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildSectionHeader(BuildContext context, String title) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: Text(
        title.toUpperCase(),
        style: TextStyle(
          fontSize: 13,
          fontWeight: FontWeight.bold,
          color: AppTheme.inkSecondary(context),
          letterSpacing: 1.2,
        ),
      ),
    );
  }

  Widget _buildActionCard({
    required BuildContext context,
    required IconData icon,
    required String title,
    required String subtitle,
    required VoidCallback onTap,
  }) {
    return Material(
      color: AppTheme.surfaceColor(context),
      borderRadius: BorderRadius.circular(16),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(16),
        child: Container(
          padding: const EdgeInsets.all(20),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: AppTheme.hairlineBorder(context)),
          ),
          child: Row(
            children: [
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: AppTheme.elevatedSurfaceColor(context),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Icon(icon, color: AppTheme.inkPrimary(context), size: 28),
              ),
              const SizedBox(width: 16),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title,
                      style: TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w600,
                        color: AppTheme.inkPrimary(context),
                      ),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      subtitle,
                      style: TextStyle(
                        fontSize: 13,
                        color: AppTheme.inkSecondary(context),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Icon(Icons.chevron_right_rounded, color: AppTheme.inkSecondary(context)),
            ],
          ),
        ),
      ),
    );
  }
}
