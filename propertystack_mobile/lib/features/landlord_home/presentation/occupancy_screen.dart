import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../properties/presentation/properties_notifier.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';

class OccupancyScreen extends ConsumerWidget {
  const OccupancyScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final propertiesAsync = ref.watch(propertiesProvider);

    final scaffold = AppTheme.scaffoldColor(context);
    final surface = AppTheme.surfaceColor(context);
    final hairline = AppTheme.hairlineBorder(context);
    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);
    final cobalt = AppTheme.cobalt(context);
    final successInk = AppTheme.successInk(context);
    final warningInk = AppTheme.warningInk(context);
    final isDark = AppTheme.isDark(context);

    return Scaffold(
      backgroundColor: scaffold,
      appBar: AppBar(
        backgroundColor: scaffold,
        elevation: 0,
        leading: IconButton(
          icon: Icon(Icons.arrow_back_rounded, color: inkPrimary),
          onPressed: () => context.pop(),
        ),
        title: Text(
          'Occupancy & Analytics',
          style: TextStyle(
            fontSize: 18,
            fontWeight: FontWeight.w800,
            color: inkPrimary,
          ),
        ),
        centerTitle: true,
      ),
      body: SafeArea(
        child: propertiesAsync.when(
          loading: () => Center(
            child: CircularProgressIndicator(color: cobalt),
          ),
          error: (err, _) => Center(
            child: Text(
              'Error loading occupancy: $err',
              style: TextStyle(color: AppTheme.dangerInk(context)),
            ),
          ),
          data: (properties) {
            int totalUnits = 0;
            int occupiedUnits = 0;

            for (final p in properties) {
              totalUnits += p.units.length;
              occupiedUnits += p.activeLeasesCount;
            }

            final vacantUnits = totalUnits - occupiedUnits;
            final occupancyRate = totalUnits > 0 ? ((occupiedUnits / totalUnits) * 100).round() : 0;

            return SingleChildScrollView(
              physics: const BouncingScrollPhysics(),
              padding: const EdgeInsets.all(20.0),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  // Top Overview Card
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.all(20.0),
                    decoration: BoxDecoration(
                      gradient: const LinearGradient(
                        colors: [Color(0xFF1E3A8A), AppTheme.brandCobalt],
                        begin: Alignment.topLeft,
                        end: Alignment.bottomRight,
                      ),
                      borderRadius: BorderRadius.circular(24),
                      boxShadow: isDark
                          ? const <BoxShadow>[]
                          : [
                              BoxShadow(
                                color: AppTheme.brandCobalt.withValues(alpha: 0.25),
                                blurRadius: 16,
                                offset: const Offset(0, 6),
                              ),
                            ],
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            const Text(
                              'Overall Occupancy Rate',
                              style: TextStyle(
                                fontSize: 13,
                                fontWeight: FontWeight.w600,
                                color: Color(0xFF93C5FD),
                              ),
                            ),
                            Container(
                              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                              decoration: BoxDecoration(
                                color: Colors.white.withValues(alpha: 0.15),
                                borderRadius: BorderRadius.circular(20),
                              ),
                              child: Text(
                                '$occupancyRate%',
                                style: const TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w800,
                                  color: Colors.white,
                                ),
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 12),
                        Text(
                          '$occupancyRate%',
                          style: const TextStyle(
                            fontSize: 38,
                            fontWeight: FontWeight.w900,
                            color: Colors.white,
                            letterSpacing: -1.0,
                          ),
                        ),
                        const SizedBox(height: 16),

                        // Progress bar
                        ClipRRect(
                          borderRadius: BorderRadius.circular(6),
                          child: LinearProgressIndicator(
                            value: totalUnits > 0 ? (occupiedUnits / totalUnits) : 0.0,
                            backgroundColor: Colors.white.withValues(alpha: 0.2),
                            color: const Color(0xFF10B981),
                            minHeight: 8,
                          ),
                        ),
                        const SizedBox(height: 14),

                        Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            Text(
                              '$occupiedUnits Occupied',
                              style: const TextStyle(fontSize: 12.5, color: Colors.white, fontWeight: FontWeight.w600),
                            ),
                            Text(
                              '$vacantUnits Vacant',
                              style: const TextStyle(fontSize: 12.5, color: Color(0xFF93C5FD), fontWeight: FontWeight.w600),
                            ),
                            Text(
                              '$totalUnits Total Units',
                              style: const TextStyle(fontSize: 12.5, color: Color(0xFFBFDBFE), fontWeight: FontWeight.w600),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 24),

                  // Stat Cards
                  Row(
                    children: [
                      Expanded(
                        child: Container(
                          padding: const EdgeInsets.all(16),
                          decoration: BoxDecoration(
                            color: surface,
                            borderRadius: BorderRadius.circular(16),
                            border: Border.all(color: hairline),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                'Occupied Units',
                                style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: inkSecondary),
                              ),
                              const SizedBox(height: 8),
                              Text(
                                '$occupiedUnits',
                                style: TextStyle(fontSize: 22, fontWeight: FontWeight.w900, color: successInk),
                              ),
                            ],
                          ),
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Container(
                          padding: const EdgeInsets.all(16),
                          decoration: BoxDecoration(
                            color: surface,
                            borderRadius: BorderRadius.circular(16),
                            border: Border.all(color: hairline),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                'Vacant Units',
                                style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: inkSecondary),
                              ),
                              const SizedBox(height: 8),
                              Text(
                                '$vacantUnits',
                                style: TextStyle(fontSize: 22, fontWeight: FontWeight.w900, color: warningInk),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 28),

                  // Property Breakdown Title
                  Text(
                    'Property Breakdown',
                    style: TextStyle(
                      fontSize: 18,
                      fontWeight: FontWeight.w800,
                      color: inkPrimary,
                    ),
                  ),
                  const SizedBox(height: 12),

                  if (properties.isEmpty)
                    Center(
                      child: Padding(
                        padding: const EdgeInsets.symmetric(vertical: 30),
                        child: Text(
                          'No properties registered yet.',
                          style: TextStyle(color: inkSecondary),
                        ),
                      ),
                    )
                  else
                    ListView.separated(
                      shrinkWrap: true,
                      physics: const NeverScrollableScrollPhysics(),
                      itemCount: properties.length,
                      separatorBuilder: (_, __) => const SizedBox(height: 12),
                      itemBuilder: (context, index) {
                        final prop = properties[index];
                        final pTotal = prop.units.length;
                        final pOccupied = prop.activeLeasesCount;
                        final pRate = prop.occupancyPercentage;
                        final rateBg = pRate == 100
                            ? AppTheme.statusBg(context, AppTheme.successColor)
                            : pRate > 0
                                ? AppTheme.statusBg(context, AppTheme.warningColor)
                                : AppTheme.elevatedSurfaceColor(context);
                        final rateColor = pRate == 100
                            ? successInk
                            : pRate > 0
                                ? warningInk
                                : inkSecondary;

                        return Container(
                          padding: const EdgeInsets.all(16),
                          decoration: BoxDecoration(
                            color: surface,
                            borderRadius: BorderRadius.circular(16),
                            border: Border.all(color: hairline),
                          ),
                          child: Row(
                            children: [
                              Container(
                                width: 44,
                                height: 44,
                                decoration: BoxDecoration(
                                  color: AppTheme.softTint(context, AppTheme.brandCobalt),
                                  borderRadius: BorderRadius.circular(12),
                                ),
                                alignment: Alignment.center,
                                child: Icon(Icons.apartment_rounded, color: cobalt, size: 24),
                              ),
                              const SizedBox(width: 14),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      prop.name,
                                      style: TextStyle(
                                        fontSize: 15,
                                        fontWeight: FontWeight.w800,
                                        color: inkPrimary,
                                      ),
                                    ),
                                    const SizedBox(height: 4),
                                    Text(
                                      '$pOccupied of $pTotal Units Occupied',
                                      style: TextStyle(
                                        fontSize: 12.5,
                                        fontWeight: FontWeight.w500,
                                        color: inkSecondary,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                              Container(
                                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                                decoration: BoxDecoration(
                                  color: rateBg,
                                  borderRadius: BorderRadius.circular(20),
                                ),
                                child: Text(
                                  '$pRate%',
                                  style: TextStyle(
                                    fontSize: 12,
                                    fontWeight: FontWeight.w800,
                                    color: rateColor,
                                  ),
                                ),
                              ),
                            ],
                          ),
                        );
                      },
                    ),
                ],
              ),
            );
          },
        ),
      ),
    );
  }
}
