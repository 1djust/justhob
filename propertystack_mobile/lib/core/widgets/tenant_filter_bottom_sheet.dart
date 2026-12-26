import 'package:flutter/material.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';

class TenantFilterResult {
  final String type;
  final String location;

  TenantFilterResult({
    required this.type,
    required this.location,
  });
}

class TenantFilterBottomSheet extends StatefulWidget {
  final String selectedType;
  final String selectedLocation;
  final List<String> availableLocations;

  const TenantFilterBottomSheet({
    super.key,
    this.selectedType = 'All Types',
    this.selectedLocation = 'All',
    this.availableLocations = const ['All'],
  });

  static Future<TenantFilterResult?> show(
    BuildContext context, {
    String selectedType = 'All Types',
    String selectedLocation = 'All',
    List<String> availableLocations = const ['All'],
  }) {
    return showModalBottomSheet<TenantFilterResult>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (context) => TenantFilterBottomSheet(
        selectedType: selectedType,
        selectedLocation: selectedLocation,
        availableLocations: availableLocations,
      ),
    );
  }

  @override
  State<TenantFilterBottomSheet> createState() => _TenantFilterBottomSheetState();
}

class _TenantFilterBottomSheetState extends State<TenantFilterBottomSheet> {
  late String _selectedType;
  late String _selectedLocation;

  bool _isTypeExpanded = true;
  bool _isLocationExpanded = true;

  final List<String> _typeOptions = [
    'All Types',
    'New Tenants',
    'Renewals',
    'Past Tenants',
  ];

  @override
  void initState() {
    super.initState();
    _selectedType = widget.selectedType;
    _selectedLocation = widget.selectedLocation;
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        color: AppTheme.surfaceColor(context),
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      ),
      padding: EdgeInsets.only(
        top: 20,
        left: 20,
        right: 20,
        bottom: MediaQuery.of(context).viewInsets.bottom + 24,
      ),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
          // Header: "Filters" + Close button (X)
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text(
                'Filters',
                style: TextStyle(
                  fontSize: 20,
                  fontWeight: FontWeight.w800,
                  color: AppTheme.inkPrimary(context),
                  letterSpacing: -0.4,
                ),
              ),
              GestureDetector(
                onTap: () => Navigator.of(context).pop(),
                child: Icon(
                  Icons.close_rounded,
                  color: AppTheme.inkSecondary(context),
                  size: 22,
                ),
              ),
            ],
          ),
          const SizedBox(height: 20),

          // 1. TYPE SECTION
          Text(
            'TYPE',
            style: TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w700,
              color: AppTheme.inkSecondary(context),
              letterSpacing: 0.8,
            ),
          ),
          const SizedBox(height: 8),

          // Custom Select Dropdown for TYPE
          Container(
            decoration: BoxDecoration(
              color: AppTheme.elevatedSurfaceColor(context),
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: AppTheme.hairlineBorder(context)),
            ),
            child: Column(
              children: [
                // Header Box
                InkWell(
                  onTap: () {
                    setState(() {
                      _isTypeExpanded = !_isTypeExpanded;
                    });
                  },
                  borderRadius: BorderRadius.circular(14),
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text(
                          _selectedType,
                          style: TextStyle(
                            fontSize: 15,
                            fontWeight: FontWeight.w600,
                            color: AppTheme.inkPrimary(context),
                          ),
                        ),
                        Icon(
                          _isTypeExpanded
                              ? Icons.keyboard_arrow_up_rounded
                              : Icons.keyboard_arrow_down_rounded,
                          color: AppTheme.inkSecondary(context),
                          size: 20,
                        ),
                      ],
                    ),
                  ),
                ),

                // Expanded Dropdown List
                if (_isTypeExpanded)
                  Container(
                    decoration: BoxDecoration(
                      border: Border(
                        top: BorderSide(color: AppTheme.hairlineBorder(context), width: 1),
                      ),
                    ),
                    child: Column(
                      children: _typeOptions.map((option) {
                        final isSelected = option == _selectedType;
                        return InkWell(
                          onTap: () {
                            setState(() {
                              _selectedType = option;
                            });
                          },
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
                            decoration: BoxDecoration(
                              color: isSelected
                                  ? AppTheme.statusBg(context, AppTheme.brandCobalt)
                                  : Colors.transparent,
                              border: Border(
                                bottom: BorderSide(color: AppTheme.hairlineBorder(context), width: 0.5),
                              ),
                            ),
                            child: Row(
                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                              children: [
                                Text(
                                  option,
                                  style: TextStyle(
                                    fontSize: 15,
                                    fontWeight: isSelected ? FontWeight.w700 : FontWeight.w500,
                                    color: isSelected ? AppTheme.cobalt(context) : AppTheme.inkPrimary(context),
                                  ),
                                ),
                                if (isSelected)
                                  Icon(
                                    Icons.check_rounded,
                                    color: AppTheme.cobalt(context),
                                    size: 18,
                                  ),
                              ],
                            ),
                          ),
                        );
                      }).toList(),
                    ),
                  ),
              ],
            ),
          ),
          const SizedBox(height: 20),

          // Divider line
          Divider(height: 1, color: AppTheme.hairlineBorder(context)),
          const SizedBox(height: 20),

          // 2. LOCATION SECTION
          Text(
            'LOCATION',
            style: TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w700,
              color: AppTheme.inkSecondary(context),
              letterSpacing: 0.8,
            ),
          ),
          const SizedBox(height: 8),

          // Custom Select Dropdown for LOCATION
          Container(
            decoration: BoxDecoration(
              color: AppTheme.elevatedSurfaceColor(context),
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: AppTheme.hairlineBorder(context)),
            ),
            child: Column(
              children: [
                // Header Box
                InkWell(
                  onTap: () {
                    setState(() {
                      _isLocationExpanded = !_isLocationExpanded;
                    });
                  },
                  borderRadius: BorderRadius.circular(14),
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text(
                          _selectedLocation,
                          style: TextStyle(
                            fontSize: 15,
                            fontWeight: FontWeight.w600,
                            color: AppTheme.inkPrimary(context),
                          ),
                        ),
                        Icon(
                          _isLocationExpanded
                              ? Icons.keyboard_arrow_up_rounded
                              : Icons.keyboard_arrow_down_rounded,
                          color: AppTheme.inkSecondary(context),
                          size: 20,
                        ),
                      ],
                    ),
                  ),
                ),

                // Expanded Dropdown List
                if (_isLocationExpanded)
                  Container(
                    decoration: BoxDecoration(
                      border: Border(
                        top: BorderSide(color: AppTheme.hairlineBorder(context), width: 1),
                      ),
                    ),
                    child: Column(
                      children: widget.availableLocations.map((loc) {
                        final isSelected = loc == _selectedLocation;
                        return InkWell(
                          onTap: () {
                            setState(() {
                              _selectedLocation = loc;
                            });
                          },
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
                            decoration: BoxDecoration(
                              color: isSelected
                                  ? AppTheme.statusBg(context, AppTheme.brandCobalt)
                                  : Colors.transparent,
                              border: Border(
                                bottom: BorderSide(color: AppTheme.hairlineBorder(context), width: 0.5),
                              ),
                            ),
                            child: Row(
                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                              children: [
                                Expanded(
                                  child: Text(
                                    loc,
                                    style: TextStyle(
                                      fontSize: 15,
                                      fontWeight: isSelected ? FontWeight.w700 : FontWeight.w500,
                                      color: isSelected ? AppTheme.cobalt(context) : AppTheme.inkPrimary(context),
                                    ),
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ),
                                if (isSelected)
                                  Icon(
                                    Icons.check_rounded,
                                    color: AppTheme.cobalt(context),
                                    size: 18,
                                  ),
                              ],
                            ),
                          ),
                        );
                      }).toList(),
                    ),
                  ),
              ],
            ),
          ),
          const SizedBox(height: 28),

          // 3. ACTION BUTTONS (Apply Filters & Reset Filters)
          SizedBox(
            width: double.infinity,
            height: 52,
            child: ElevatedButton(
              onPressed: () {
                Navigator.of(context).pop(
                  TenantFilterResult(
                    type: _selectedType,
                    location: _selectedLocation,
                  ),
                );
              },
              style: ElevatedButton.styleFrom(
                backgroundColor: AppTheme.brandCobalt, // Vibrant Primary Blue
                elevation: 0,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(14),
                ),
              ),
              child: const Text(
                'Apply Filters',
                style: TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w700,
                  color: Colors.white,
                ),
              ),
            ),
          ),
          const SizedBox(height: 14),

          // Reset Filters Text Button
          Center(
            child: GestureDetector(
              onTap: () {
                setState(() {
                  _selectedType = 'All Types';
                  _selectedLocation = 'All';
                });
              },
              child: Text(
                'Reset Filters',
                style: TextStyle(
                  fontSize: 15,
                  fontWeight: FontWeight.w600,
                  color: AppTheme.inkSecondary(context),
                ),
              ),
            ),
          ),
          const SizedBox(height: 8),
        ],
      ),
      ),
    );
  }
}
