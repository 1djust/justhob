import 'package:flutter/material.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';

class TimeframeBottomSheet extends StatefulWidget {
  final String selectedTimeframe;
  final ValueChanged<String>? onSelected;

  const TimeframeBottomSheet({
    super.key,
    required this.selectedTimeframe,
    this.onSelected,
  });

  static Future<String?> show(
    BuildContext context, {
    required String selectedTimeframe,
  }) {
    return showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (context) => TimeframeBottomSheet(selectedTimeframe: selectedTimeframe),
    );
  }

  @override
  State<TimeframeBottomSheet> createState() => _TimeframeBottomSheetState();
}

class _TimeframeBottomSheetState extends State<TimeframeBottomSheet> {
  late String _selected;

  final List<Map<String, String>> _timeframeOptions = [
    {'title': 'This Month', 'subtitle': 'Current active month metrics'},
    {'title': 'Last Month', 'subtitle': 'Previous month historical metrics'},
    {'title': 'Last 3 Months', 'subtitle': 'Quarterly aggregated summary'},
    {'title': 'This Year', 'subtitle': 'Year to date financial summary'},
  ];

  @override
  void initState() {
    super.initState();
    _selected = widget.selectedTimeframe;
  }

  @override
  Widget build(BuildContext context) {
    final surface = AppTheme.surfaceColor(context);
    final elevated = AppTheme.elevatedSurfaceColor(context);
    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);
    final hairline = AppTheme.hairlineBorder(context);
    final cobalt = AppTheme.cobalt(context);

    return Container(
      decoration: BoxDecoration(
        color: surface,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      ),
      padding: EdgeInsets.only(
        top: 12,
        left: 20,
        right: 20,
        bottom: MediaQuery.of(context).viewInsets.bottom + 24,
      ),
      child: SingleChildScrollView(
        child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // Drag Handle
          Center(
            child: Container(
              width: 48,
              height: 5,
              decoration: BoxDecoration(
                color: hairline,
                borderRadius: BorderRadius.circular(3),
              ),
            ),
          ),
          const SizedBox(height: 20),

          // Header: "Select Timeframe" + "Done"
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Expanded(
                child: Text(
                  'Select Timeframe',
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 22,
                    fontWeight: FontWeight.w800,
                    color: inkPrimary,
                    letterSpacing: -0.4,
                  ),
                ),
              ),
              const SizedBox(width: 8),
              GestureDetector(
                onTap: () {
                  if (widget.onSelected != null) widget.onSelected!(_selected);
                  Navigator.of(context).pop(_selected);
                },
                child: Text(
                  'Done',
                  style: TextStyle(
                    fontSize: 17,
                    fontWeight: FontWeight.w700,
                    color: cobalt,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 20),

          // Options List
          Column(
            children: _timeframeOptions.map((option) {
              final isSelected = option['title'] == _selected;
              return Padding(
                padding: const EdgeInsets.only(bottom: 12.0),
                child: InkWell(
                  onTap: () {
                    setState(() {
                      _selected = option['title']!;
                    });
                  },
                  borderRadius: BorderRadius.circular(16),
                  child: Container(
                    padding: const EdgeInsets.all(16),
                    decoration: BoxDecoration(
                      color: isSelected
                          ? AppTheme.softTint(
                              context,
                              AppTheme.brandCobalt,
                              lightAlpha: 0.08,
                              darkAlpha: 0.18,
                            )
                          : elevated,
                      borderRadius: BorderRadius.circular(16),
                      border: Border.all(
                        color: isSelected ? cobalt : hairline,
                        width: isSelected ? 1.5 : 1.0,
                      ),
                    ),
                    child: Row(
                      children: [
                        Container(
                          width: 40,
                          height: 40,
                          decoration: BoxDecoration(
                            color: isSelected ? cobalt : hairline,
                            shape: BoxShape.circle,
                          ),
                          alignment: Alignment.center,
                          child: Icon(
                            isSelected ? Icons.check_rounded : Icons.calendar_today_rounded,
                            color: isSelected ? Colors.white : inkSecondary,
                            size: 20,
                          ),
                        ),
                        const SizedBox(width: 14),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                option['title']!,
                                style: TextStyle(
                                  fontSize: 16,
                                  fontWeight: FontWeight.w700,
                                  color: isSelected ? cobalt : inkPrimary,
                                ),
                              ),
                              const SizedBox(height: 2),
                              Text(
                                option['subtitle']!,
                                style: TextStyle(
                                  fontSize: 13,
                                  fontWeight: FontWeight.w400,
                                  color: inkSecondary,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              );
            }).toList(),
          ),
          const SizedBox(height: 12),
        ],
        ),
      ),
    );
  }
}
