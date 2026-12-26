import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../domain/property_model.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';

class PropertyDetailScreen extends ConsumerStatefulWidget {
  final PropertyModel property;

  const PropertyDetailScreen({
    super.key,
    required this.property,
  });

  @override
  ConsumerState<PropertyDetailScreen> createState() => _PropertyDetailScreenState();
}

class _PropertyDetailScreenState extends ConsumerState<PropertyDetailScreen> {
  int _selectedTabIndex = 0; // 0: Overview, 1: Units, 2: Finances



  @override
  Widget build(BuildContext context) {
    final property = widget.property;
    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);

    return Scaffold(
      backgroundColor: AppTheme.scaffoldColor(context),
      body: SingleChildScrollView(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            // 1. Full-Bleed Image Header with Overlay Back and Menu Buttons
            _buildHeroImageHeader(context, property),

            // 2. Title & Address Header
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 20, 20, 16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    property.name,
                    style: TextStyle(
                      fontSize: 24,
                      fontWeight: FontWeight.w800,
                      color: inkPrimary,
                      letterSpacing: -0.5,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    property.address,
                    style: TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w400,
                      color: inkSecondary,
                    ),
                  ),
                ],
              ),
            ),

            // 3. Sub-Navigation Tabs (Overview, Units, Finances)
            _buildSubNavTabs(context, totalUnits: property.totalUnits),
            const SizedBox(height: 20),

            // 4. Tab Body Content
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 20.0),
              child: _buildTabContent(context, property),
            ),
            const SizedBox(height: 40),
          ],
        ),
      ),
    );
  }

  /// Hero Image Header with Circular Floating Back & Menu Buttons
  Widget _buildHeroImageHeader(BuildContext context, PropertyModel property) {
    return Stack(
      children: [
        SizedBox(
          height: 270,
          width: double.infinity,
          child: _buildPropertyHeroImage(property.imageUrl),
        ),

        // Gradient overlay for button contrast
        Positioned(
          top: 0,
          left: 0,
          right: 0,
          height: 100,
          child: Container(
            decoration: const BoxDecoration(
              gradient: LinearGradient(
                colors: [Colors.black54, Colors.transparent],
                begin: Alignment.topCenter,
                end: Alignment.bottomCenter,
              ),
            ),
          ),
        ),

        // Floating Action Buttons (Back & Menu)
        SafeArea(
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16.0, vertical: 12.0),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                // Back Button
                GestureDetector(
                  onTap: () => context.pop(),
                  child: Container(
                    width: 40,
                    height: 40,
                    decoration: const BoxDecoration(
                      color: Color(0x73000000), // Semi-transparent dark overlay
                      shape: BoxShape.circle,
                    ),
                    alignment: Alignment.center,
                    child: const Icon(
                      Icons.arrow_back_ios_new_rounded,
                      color: Colors.white,
                      size: 18,
                    ),
                  ),
                ),

                // Options Menu Button (•••)
                GestureDetector(
                  onTap: () {
                    _showPropertyOptionsMenu(context);
                  },
                  child: Container(
                    width: 40,
                    height: 40,
                    decoration: const BoxDecoration(
                      color: Color(0x73000000),
                      shape: BoxShape.circle,
                    ),
                    alignment: Alignment.center,
                    child: const Icon(
                      Icons.more_horiz_rounded,
                      color: Colors.white,
                      size: 22,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _buildPropertyHeroImage(String? imageUrl) {
    if (imageUrl == null || imageUrl.isEmpty) return _buildPlaceholderImage();
    if (imageUrl.startsWith('data:image')) {
      try {
        final base64String = imageUrl.split(',').last;
        return Image.memory(
          base64Decode(base64String),
          fit: BoxFit.cover,
          errorBuilder: (_, __, ___) => _buildPlaceholderImage(),
        );
      } catch (_) {
        return _buildPlaceholderImage();
      }
    }
    return Image.network(
      imageUrl,
      fit: BoxFit.cover,
      errorBuilder: (_, __, ___) => _buildPlaceholderImage(),
    );
  }

  Widget _buildPlaceholderImage() {
    return Container(
      color: AppTheme.isDark(context)
          ? AppTheme.darkSurfaceElevated
          : const Color(0xFFCBD5E1),
      child: Center(
        child: Icon(
          Icons.apartment_rounded,
          size: 64,
          color: AppTheme.isDark(context) ? AppTheme.darkTextSecondary : Colors.white70,
        ),
      ),
    );
  }

  /// 3 Sub-Navigation Tabs (Overview, Units, Finances)
  Widget _buildSubNavTabs(BuildContext context, {required int totalUnits}) {
    final tabs = ['Overview', 'Units ($totalUnits)', 'Finances'];
    final cobalt = AppTheme.cobalt(context);
    final hairline = AppTheme.hairlineBorder(context);
    final inkSecondary = AppTheme.inkSecondary(context);

    return Container(
      decoration: BoxDecoration(
        border: Border(
          bottom: BorderSide(color: hairline, width: 1),
        ),
      ),
      child: Row(
        children: List.generate(tabs.length, (index) {
          final isSelected = _selectedTabIndex == index;
          return Expanded(
            child: GestureDetector(
              onTap: () {
                setState(() {
                  _selectedTabIndex = index;
                });
              },
              child: Container(
                padding: const EdgeInsets.symmetric(vertical: 14),
                decoration: BoxDecoration(
                  border: Border(
                    bottom: BorderSide(
                      color: isSelected ? cobalt : Colors.transparent,
                      width: 2.5,
                    ),
                  ),
                ),
                child: Text(
                  tabs[index],
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    fontSize: 15,
                    fontWeight: isSelected ? FontWeight.w700 : FontWeight.w500,
                    color: isSelected ? cobalt : inkSecondary,
                  ),
                ),
              ),
            ),
          );
        }),
      ),
    );
  }

  /// Tab Content (Overview, Units, Finances)
  Widget _buildTabContent(BuildContext context, PropertyModel property) {
    switch (_selectedTabIndex) {
      case 1:
        return _buildUnitsTab(context, property);
      case 2:
        return _buildFinancesTab(context, property);
      case 0:
      default:
        return _buildOverviewTab(context, property);
    }
  }

  /// 1. Overview Tab
  Widget _buildOverviewTab(BuildContext context, PropertyModel property) {
    final inkPrimary = AppTheme.inkPrimary(context);
    final cobalt = AppTheme.cobalt(context);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        // Metrics Summary Row (3 Cards: Occupancy, Total Units, M/M Revenue)
        Row(
          children: [
            Expanded(
              child: _buildOverviewMetricCard(
                context,
                title: 'Occupancy',
                value: '${property.occupancyPercentage}%',
                valueColor: inkPrimary,
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: _buildOverviewMetricCard(
                context,
                title: 'Total Units',
                value: '${property.totalUnits}',
                valueColor: inkPrimary,
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: _buildOverviewMetricCard(
                context,
                title: 'Active Tenants',
                value: '${property.activeLeasesCount}',
                valueColor: cobalt,
              ),
            ),
          ],
        ),
        const SizedBox(height: 28),

        // Recent Activity Section Title
        _buildRecentActivity(context),
      ],
    );
  }

  Widget _buildRecentActivity(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          'Recent Activity',
          style: TextStyle(
            fontSize: 18,
            fontWeight: FontWeight.w700,
            color: AppTheme.inkPrimary(context),
          ),
        ),
        const SizedBox(height: 16),
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 20),
          child: Center(
            child: Text(
              'No activity recorded yet for this property.',
              style: TextStyle(fontSize: 14, color: AppTheme.inkSecondary(context)),
            ),
          ),
        ),
      ],
    );
  }

  Widget _buildOverviewMetricCard(
    BuildContext context, {
    required String title,
    required String value,
    required Color valueColor,
  }) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 16),
      decoration: BoxDecoration(
        color: AppTheme.surfaceColor(context),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: AppTheme.hairlineBorder(context)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            title,
            style: TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w500,
              color: AppTheme.inkSecondary(context),
            ),
          ),
          const SizedBox(height: 6),
          FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Text(
              value,
              style: TextStyle(
                fontSize: 20,
                fontWeight: FontWeight.w800,
                color: valueColor,
                letterSpacing: -0.4,
              ),
            ),
          ),
        ],
      ),
    );
  }

  /// 2. Units Tab
  Widget _buildUnitsTab(BuildContext context, PropertyModel property) {
    final surface = AppTheme.surfaceColor(context);
    final hairline = AppTheme.hairlineBorder(context);
    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);
    final successInk = AppTheme.successInk(context);

    if (property.units.isEmpty) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 30),
        child: Center(
          child: Text(
            'No units registered for this property yet.',
            style: TextStyle(color: inkSecondary),
          ),
        ),
      );
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: property.units.map((unit) {
        return Container(
          margin: const EdgeInsets.only(bottom: 12),
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: surface,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: hairline),
          ),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Row(
                children: [
                  Container(
                    width: 40,
                    height: 40,
                    decoration: const BoxDecoration(
                      color: AppTheme.brandCobalt,
                      shape: BoxShape.circle,
                    ),
                    alignment: Alignment.center,
                    child: Text(
                      unit.unitNumber,
                      style: const TextStyle(
                        fontSize: 15,
                        fontWeight: FontWeight.w800,
                        color: Colors.white,
                      ),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Unit ${unit.unitNumber}',
                        style: TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w700,
                          color: inkPrimary,
                        ),
                      ),
                      Text(
                        unit.type,
                        style: TextStyle(
                          fontSize: 13,
                          color: inkSecondary,
                        ),
                      ),
                    ],
                  ),
                ],
              ),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                decoration: BoxDecoration(
                  color: AppTheme.statusBg(context, AppTheme.successColor),
                  borderRadius: BorderRadius.circular(10),
                ),
                child: Text(
                  'Occupied',
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w700,
                    color: successInk,
                  ),
                ),
              ),
            ],
          ),
        );
      }).toList(),
    );
  }

  /// 3. Finances Tab
  Widget _buildFinancesTab(BuildContext context, PropertyModel property) {
    final occupiedUnits = property.activeLeasesCount;
    final vacantUnits = property.totalUnits - occupiedUnits;
    final surface = AppTheme.surfaceColor(context);
    final elevated = AppTheme.elevatedSurfaceColor(context);
    final hairline = AppTheme.hairlineBorder(context);
    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Container(
          padding: const EdgeInsets.all(20),
          decoration: BoxDecoration(
            color: surface,
            borderRadius: BorderRadius.circular(20),
            border: Border.all(color: hairline),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Financial & Occupancy Summary',
                style: TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w700,
                  color: inkPrimary,
                ),
              ),
              const SizedBox(height: 16),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text('Occupied Units', style: TextStyle(fontSize: 14, color: inkSecondary)),
                  Text('$occupiedUnits units', style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: AppTheme.successInk(context))),
                ],
              ),
              Divider(height: 24, color: hairline),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text('Vacant Units', style: TextStyle(fontSize: 14, color: inkSecondary)),
                  Text('$vacantUnits units', style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: AppTheme.warningInk(context))),
                ],
              ),
              Divider(height: 24, color: hairline),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text('Total Portfolio Units', style: TextStyle(fontSize: 14, color: inkSecondary)),
                  Text('${property.totalUnits} units', style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: inkPrimary)),
                ],
              ),
              const SizedBox(height: 16),
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: elevated,
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Row(
                  children: [
                    Icon(Icons.info_outline_rounded, size: 18, color: inkSecondary),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        'Revenue figures update automatically as rental invoices and receipts are confirmed.',
                        style: TextStyle(fontSize: 12, color: inkSecondary, height: 1.4),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }

  void _showPropertyOptionsMenu(BuildContext context) {
    showModalBottomSheet(
      context: context,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (context) => Container(
        padding: const EdgeInsets.all(20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(Icons.edit_outlined, color: AppTheme.brandCobalt),
              title: const Text('Edit Property Details'),
              onTap: () {
                Navigator.pop(context);
              },
            ),
            ListTile(
              leading: const Icon(Icons.add_home_work_outlined, color: AppTheme.brandCobalt),
              title: const Text('Manage Units'),
              onTap: () {
                Navigator.pop(context);
              },
            ),
          ],
        ),
      ),
    );
  }
}
