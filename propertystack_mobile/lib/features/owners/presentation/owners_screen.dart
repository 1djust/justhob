import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../../../core/widgets/landlord_bottom_nav_bar.dart';
import '../../../../core/widgets/header_action_icons.dart';
import '../domain/owner_model.dart';
import 'owners_notifier.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';

class OwnersScreen extends ConsumerStatefulWidget {
  const OwnersScreen({super.key});

  @override
  ConsumerState<OwnersScreen> createState() => _OwnersScreenState();
}

class _OwnersScreenState extends ConsumerState<OwnersScreen> {
  final TextEditingController _searchController = TextEditingController();

  @override
  void dispose() {
    _searchController.dispose();
    super.dispose();
  }



  @override
  Widget build(BuildContext context) {
    final ownersState = ref.watch(ownersProvider);
    final filteredOwners = ownersState.filteredOwners;
    final surface = AppTheme.surfaceColor(context);
    final hairline = AppTheme.hairlineBorder(context);
    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);
    final cobalt = AppTheme.cobalt(context);
    final warningInk = AppTheme.warningInk(context);
    final dangerInk = AppTheme.dangerInk(context);

    return Scaffold(
      backgroundColor: AppTheme.scaffoldColor(context),
      body: SafeArea(
        child: Column(
          children: [
            Expanded(
              child: SingleChildScrollView(
                physics: const BouncingScrollPhysics(),
                padding: const EdgeInsets.symmetric(horizontal: 20.0, vertical: 16.0),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    // Top Bar Header
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                'Landlords',
                                style: TextStyle(
                                  fontSize: 28,
                                  fontWeight: FontWeight.w900,
                                  color: inkPrimary,
                                  letterSpacing: -0.8,
                                ),
                              ),
                              const SizedBox(height: 2),
                              Text(
                                'Manage property owners and payouts',
                                style: TextStyle(
                                  fontSize: 13,
                                  fontWeight: FontWeight.w500,
                                  color: inkSecondary,
                                ),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(width: 8),
                        const HeaderActionIcons(),
                      ],
                    ),
                    const SizedBox(height: 20),

                    // Search Bar
                    Container(
                      height: 48,
                      decoration: BoxDecoration(
                        color: surface,
                        borderRadius: BorderRadius.circular(14),
                        border: Border.all(color: hairline),
                      ),
                      child: TextField(
                        controller: _searchController,
                        onChanged: (value) {
                          ref.read(ownersProvider.notifier).setSearchQuery(value);
                        },
                        decoration: InputDecoration(
                          hintText: 'Search owners...',
                          hintStyle: TextStyle(color: inkSecondary, fontSize: 14),
                          prefixIcon: Icon(Icons.search_rounded, color: inkSecondary),
                          border: InputBorder.none,
                          enabledBorder: InputBorder.none,
                          focusedBorder: InputBorder.none,
                          filled: false,
                          contentPadding: const EdgeInsets.symmetric(vertical: 14),
                        ),
                      ),
                    ),
                    const SizedBox(height: 16),

                    // Stats Cards Row
                    Row(
                      children: [
                        // Card 1: Total Owners
                        Expanded(
                          child: Container(
                            padding: const EdgeInsets.all(16.0),
                            decoration: BoxDecoration(
                              color: surface,
                              borderRadius: BorderRadius.circular(16),
                              border: Border.all(color: hairline),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  'Total Owners',
                                  style: TextStyle(
                                    fontSize: 12,
                                    fontWeight: FontWeight.w700,
                                    color: inkSecondary,
                                  ),
                                ),
                                const SizedBox(height: 8),
                                Text(
                                  '${ownersState.totalOwners}',
                                  style: TextStyle(
                                    fontSize: 22,
                                    fontWeight: FontWeight.w900,
                                    color: inkPrimary,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                        const SizedBox(width: 12),

                        // Card 2: Pending Setup
                        Expanded(
                          child: Container(
                            padding: const EdgeInsets.all(16.0),
                            decoration: BoxDecoration(
                              color: surface,
                              borderRadius: BorderRadius.circular(16),
                              border: Border.all(color: hairline),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                  children: [
                                    Expanded(
                                      child: Text(
                                        'Pending Setup',
                                        overflow: TextOverflow.ellipsis,
                                        style: TextStyle(
                                          fontSize: 12,
                                          fontWeight: FontWeight.w700,
                                          color: inkSecondary,
                                        ),
                                      ),
                                    ),
                                    const SizedBox(width: 6),
                                    Container(
                                      width: 8,
                                      height: 8,
                                      decoration: BoxDecoration(
                                        color: warningInk,
                                        shape: BoxShape.circle,
                                      ),
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 8),
                                Text(
                                  '${ownersState.pendingSetupCount}',
                                  style: TextStyle(
                                    fontSize: 22,
                                    fontWeight: FontWeight.w900,
                                    color: inkPrimary,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 20),

                    // Owner Cards List
                    if (ownersState.isLoading && filteredOwners.isEmpty)
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 60.0),
                        child: Center(
                          child: CircularProgressIndicator(color: cobalt),
                        ),
                      )
                    else if (ownersState.error != null && filteredOwners.isEmpty)
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 40.0),
                        child: Center(
                          child: Column(
                            children: [
                              Icon(Icons.error_outline_rounded, color: dangerInk, size: 40),
                              const SizedBox(height: 12),
                              Text(
                                ownersState.error!,
                                style: TextStyle(fontSize: 14, color: dangerInk),
                                textAlign: TextAlign.center,
                              ),
                              const SizedBox(height: 16),
                              TextButton.icon(
                                onPressed: () => ref.read(ownersProvider.notifier).loadOwners(),
                                icon: const Icon(Icons.refresh_rounded),
                                label: const Text('Retry'),
                              ),
                            ],
                          ),
                        ),
                      )
                    else if (filteredOwners.isEmpty)
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 40.0),
                        child: Center(
                          child: Text(
                            'No owners found.',
                            style: TextStyle(fontSize: 14, color: inkSecondary),
                          ),
                        ),
                      )
                    else
                      ListView.separated(
                        shrinkWrap: true,
                        physics: const NeverScrollableScrollPhysics(),
                        itemCount: filteredOwners.length,
                        separatorBuilder: (_, __) => const SizedBox(height: 12),
                        itemBuilder: (context, index) {
                          final owner = filteredOwners[index];
                          return _buildOwnerCard(context, owner);
                        },
                      ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
      bottomNavigationBar: const LandlordBottomNavBar(currentIndex: 4),

      // Floating Action Button
      floatingActionButton: FloatingActionButton(
        onPressed: () => context.push('/landlord/owners/new'),
        backgroundColor: AppTheme.brandCobalt,
        elevation: 4,
        shape: const CircleBorder(),
        child: const Icon(Icons.add_rounded, color: Colors.white, size: 28),
      ),
    );
  }

  Widget _buildOwnerCard(BuildContext context, OwnerModel owner) {
    final initialLetter = owner.name.isNotEmpty ? owner.name[0].toUpperCase() : 'O';
    final isConfigured = owner.setupStatus == 'Configured';
    final inkPrimary = AppTheme.inkPrimary(context);
    final inkSecondary = AppTheme.inkSecondary(context);
    final warningInk = AppTheme.warningInk(context);
    final successInk = AppTheme.successInk(context);

    final Color avatarBase = initialLetter == 'S'
        ? AppTheme.brandCobalt
        : AppTheme.warningColor;
    final Color avatarBg = AppTheme.statusBg(context, avatarBase);
    final Color avatarText = initialLetter == 'S'
        ? AppTheme.cobalt(context)
        : warningInk;

    final badgeBase = owner.isInvitePending
        ? AppTheme.warningColor
        : AppTheme.successColor;

    return InkWell(
      onTap: () {
        context.push('/landlord/owners/detail', extra: owner);
      },
      borderRadius: BorderRadius.circular(16),
      child: Container(
        padding: const EdgeInsets.all(16.0),
        decoration: BoxDecoration(
          color: AppTheme.surfaceColor(context),
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: AppTheme.hairlineBorder(context)),
          boxShadow: AppTheme.cardShadow(context),
        ),
        child: Row(
          children: [
            // Initial Avatar Circle
            Container(
              width: 48,
              height: 48,
              decoration: BoxDecoration(
                color: avatarBg,
                shape: BoxShape.circle,
              ),
              alignment: Alignment.center,
              child: Text(
                initialLetter,
                style: TextStyle(
                  fontSize: 18,
                  fontWeight: FontWeight.w800,
                  color: avatarText,
                ),
              ),
            ),
            const SizedBox(width: 14),

            // Name & Email
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    owner.name,
                    style: TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w800,
                      color: inkPrimary,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    owner.email,
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w500,
                      color: inkSecondary,
                    ),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                ],
              ),
            ),
            const SizedBox(width: 8),

            // Invite Status & Settlement Sub-label
            Column(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                  decoration: BoxDecoration(
                    color: AppTheme.statusBg(context, badgeBase),
                    borderRadius: BorderRadius.circular(6),
                    border: Border.all(
                      color: AppTheme.statusBorder(context, badgeBase),
                      width: 0.8,
                    ),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      if (owner.isInvitePending)
                        Container(
                          width: 5,
                          height: 5,
                          margin: const EdgeInsets.only(right: 4),
                          decoration: BoxDecoration(
                            color: warningInk,
                            shape: BoxShape.circle,
                          ),
                        ),
                      Text(
                        owner.isInvitePending ? 'Invite Pending' : 'Active',
                        style: TextStyle(
                          fontSize: 10,
                          fontWeight: FontWeight.w800,
                          color: owner.isInvitePending ? warningInk : successInk,
                          letterSpacing: 0.3,
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  owner.pendingBankChange != null
                      ? 'Change Pending'
                      : (isConfigured ? 'Bank Configured' : 'Bank Pending'),
                  style: TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w600,
                    color: owner.pendingBankChange != null
                        ? warningInk
                        : inkSecondary,
                  ),
                ),
              ],
            ),
            const SizedBox(width: 6),

            // Chevron Icon
            Icon(
              Icons.chevron_right_rounded,
              color: inkSecondary,
              size: 22,
            ),
          ],
        ),
      ),
    );
  }
}
