import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../features/auth/presentation/login_screen.dart';
import '../../features/auth/presentation/change_password_screen.dart';
import '../../features/auth/presentation/auth_notifier.dart';
import '../../features/auth/presentation/manager_onboarding_screen.dart';
import '../../features/auth/presentation/complete_profile_screen.dart';
import '../../features/home/presentation/home_screen.dart';
import '../../features/home/presentation/notifications_screen.dart';
import '../../features/payments/presentation/payments_screen.dart';
import '../../features/payments/presentation/payments_notifier.dart';
import '../../features/payments/presentation/lockout_screen.dart';
import '../../features/maintenance/presentation/maintenance_list_screen.dart';
import '../../features/profile/presentation/profile_screen.dart';
import '../../features/home/presentation/home_notifier.dart';
import '../../features/auth/presentation/lease_review_screen.dart';
import '../../features/landlord_home/presentation/landlord_home_screen.dart';
import '../../features/landlord_home/presentation/landlord_payments_screen.dart';
import '../../features/landlord_home/presentation/landlord_payment_review_screen.dart';
import '../../features/properties/domain/property_model.dart';
import '../../features/properties/presentation/properties_screen.dart';
import '../../features/properties/presentation/property_detail_screen.dart';
import '../../features/tenants/presentation/tenants_screen.dart';
import '../../features/tenants/presentation/tenant_detail_screen.dart';
import '../../features/owners/domain/owner_model.dart';
import '../../features/owners/presentation/owners_screen.dart';
import '../../features/owners/presentation/owner_detail_screen.dart';
import '../../features/owners/presentation/add_landlord_screen.dart';
import '../../features/landlord_home/presentation/occupancy_screen.dart';
import '../../features/renewals/presentation/lease_renewals_screen.dart';
import '../../shared/domain/payment.dart';

/// A notifier that communicates auth changes to GoRouter without rebuilding the Router instance itself.
class RouterNotifier extends ChangeNotifier {
  final Ref _ref;

  RouterNotifier(this._ref) {
    _ref.listen(authStateProvider, (_, __) => notifyListeners());
    _ref.listen(paymentsProvider, (_, __) {
      final auth = _ref.read(authStateProvider);
      if (auth.hasValue && auth.value != null) {
        notifyListeners();
      }
    });
    _ref.listen(homeStateProvider, (_, __) {
      final auth = _ref.read(authStateProvider);
      if (auth.hasValue && auth.value != null) {
        notifyListeners();
      }
    });
  }
}

final routerNotifierProvider = Provider<RouterNotifier>((ref) {
  return RouterNotifier(ref);
});

String _resolveDeepLinkRoute(Map<String, String> queryParams) {
  final action = queryParams['action'] ?? 'login';
  final email = queryParams['email'];
  final onboarded = queryParams['onboarded'];

  switch (action) {
    case 'dashboard':
      return '/landlord';
    case 'renewals':
      return '/landlord/renewals';
    case 'home':
    case 'tenant':
      return '/';
    case 'notifications':
      return '/notifications';
    case 'onboarding':
      return '/onboarding';
    case 'payments':
      return '/payments';
    case 'register':
    case 'login':
    default:
      final loginParams = <String, String>{
        if (email != null && email.trim().isNotEmpty) 'email': email.trim(),
        if (onboarded == '1' || onboarded == 'true') 'onboarded': '1',
      };
      return Uri(
        path: '/login',
        queryParameters: loginParams.isNotEmpty ? loginParams : null,
      ).toString();
  }
}

final routerProvider = Provider<GoRouter>((ref) {
  final notifier = ref.read(routerNotifierProvider);

  return GoRouter(
    initialLocation: '/login',
    refreshListenable: notifier,
    redirect: (context, state) {
      // Access the auth state via ref.read instead of ref.watch in the redirect function
      // This ensures we have the latest state when redirect is triggered by the notifier
      final authState = ref.read(authStateProvider);
      final isLoggingIn = state.matchedLocation == '/login';
      final isChangingPassword = state.matchedLocation == '/change-password';
      final isLink = state.matchedLocation == '/link';

      // Handle custom-scheme deep links where `link` is parsed as URI host (path `/` + `?action=...`)
      if (state.matchedLocation == '/' &&
          state.uri.queryParameters.containsKey('action')) {
        return _resolveDeepLinkRoute(state.uri.queryParameters);
      }

      // While auth is still loading (initial checkAuth call),
      // allow the initial route (/login) to mount cleanly without redirecting.
      if (authState.isLoading && !authState.hasValue) {
        return null;
      }

      final authStateValue = authState.value;
      final isLoggedIn = authState.hasValue && authStateValue != null;

      if (!isLoggedIn) {
        if (isLoggingIn || isLink) return null;
        return '/login';
      }

      if (authStateValue.mustChangePassword) {
        return isChangingPassword ? null : '/change-password';
      }

      final isOnboarding = state.matchedLocation == '/onboarding';

      final isManager = authStateValue.role == 'PROPERTY_MANAGER' ||
          authStateValue.globalRole == 'PROPERTY_MANAGER' ||
          authStateValue.workspaces.any((m) => m.role == 'PROPERTY_MANAGER');

      final isOnboarded = authStateValue.isOnboarded &&
          authStateValue.workspaces.isNotEmpty;

      // Gatekeeper: If manager has not completed onboarding, force them to /onboarding
      if (isManager && !isOnboarded) {
        return isOnboarding ? null : '/onboarding';
      }

      if (isOnboarding) {
        return isManager ? '/landlord' : '/';
      }

      final isLandlord = authStateValue.workspaces.any(
        (m) => m.role == 'LANDLORD' || m.role == 'PROPERTY_MANAGER',
      );

      final isLandlordPath = state.matchedLocation.startsWith('/landlord');

      if (isLandlord) {
        final needsProfile =
            (authStateValue.address == null || authStateValue.address!.trim().isEmpty) ||
            (authStateValue.occupation == null || authStateValue.occupation!.trim().isEmpty);
        final isCompletingProfile = state.matchedLocation == '/complete-profile';

        if (needsProfile) {
          return isCompletingProfile ? null : '/complete-profile';
        }
        if (isCompletingProfile) {
          return '/landlord';
        }

        // Security/UX: Prevent pure Landlords from accessing manager-only routes
        if (!isManager && state.matchedLocation.startsWith('/landlord/owners')) {
          return '/landlord';
        }

        final isAllowedSharedPath = state.matchedLocation == '/notifications' ||
            state.matchedLocation == '/profile' ||
            state.matchedLocation == '/change-password';
        if (!isLandlordPath && !isAllowedSharedPath) {
          return '/landlord';
        }
        return null;
      }

      // Tenant-specific redirects
      if (isLandlordPath) {
        return '/';
      }

      final tenant = ref.read(homeStateProvider).valueOrNull;
      final activeLease = tenant?.leases?.isNotEmpty == true ? tenant!.leases!.first : null;
      final leaseStatus = activeLease?.status;

      final isLeaseReviewScreen = state.matchedLocation == '/lease-review';

      if (leaseStatus == 'PENDING_SIGNATURE' || leaseStatus == 'REJECTED') {
        if (!isLeaseReviewScreen) {
          return '/lease-review';
        }
        return null;
      } else if (isLeaseReviewScreen) {
        return '/';
      }

      if (isLoggingIn || isChangingPassword || isOnboarding) {
        return '/';
      }

      final payments = ref.read(paymentsProvider).valueOrNull;
      bool isLockedOut = false;
      if (payments != null) {
        isLockedOut = payments.any((p) => 
          (p.status == 'OVERDUE' || p.status == 'PARTIALLY_PAID') && 
          p.dueDate.difference(DateTime.now()).inDays <= -30 &&
          p.paymentPlanStatus != 'APPROVED'
        );
      }

      final isLockoutScreen = state.matchedLocation == '/lockout';
      final isPaymentsScreen = state.matchedLocation == '/payments';

      if (isLockedOut) {
        if (!isLockoutScreen && !isPaymentsScreen) {
           return '/lockout';
        }
      } else if (isLockoutScreen) {
        return '/';
      }

      return null;
    },
    routes: [
      // Smart deep link handler for email & web onboarding return routing
      GoRoute(
        path: '/link',
        redirect: (context, state) =>
            _resolveDeepLinkRoute(state.uri.queryParameters),
      ),
      GoRoute(
        path: '/login',
        builder: (context, state) {
          final email = state.uri.queryParameters['email'];
          final onboarded = state.uri.queryParameters['onboarded'] == '1';
          return LoginScreen(
            key: ValueKey('login_${email ?? ''}_$onboarded'),
            initialEmail: email,
            onboarded: onboarded,
          );
        },
      ),
      GoRoute(
        path: '/complete-profile',
        builder: (context, state) => const CompleteProfileScreen(),
      ),
      GoRoute(
        path: '/onboarding',
        builder: (context, state) => const ManagerOnboardingScreen(),
      ),
      GoRoute(
        path: '/landlord',
        builder: (context, state) {
          return const LandlordHomeScreen();
        },
      ),
      GoRoute(
        path: '/landlord/properties',
        builder: (context, state) => const PropertiesScreen(),
      ),
      GoRoute(
        path: '/landlord/properties/detail',
        builder: (context, state) {
          final extra = state.extra;
          final property = extra is PropertyModel
              ? extra
              : PropertyModel.fromJson(extra as Map<String, dynamic>);
          return PropertyDetailScreen(property: property);
        },
      ),
      GoRoute(
        path: '/landlord/tenants',
        builder: (context, state) => const TenantsScreen(),
      ),
      GoRoute(
        path: '/landlord/tenants/:id',
        builder: (context, state) => TenantDetailScreen(
          tenantId: state.pathParameters['id'] ?? '',
        ),
      ),
      GoRoute(
        path: '/landlord/owners',
        builder: (context, state) => const OwnersScreen(),
      ),
      GoRoute(
        path: '/landlord/owners/detail',
        builder: (context, state) {
          final extra = state.extra;
          final owner = extra is OwnerModel
              ? extra
              : OwnerModel.fromJson(extra as Map<String, dynamic>);
          return OwnerDetailScreen(owner: owner);
        },
      ),
      GoRoute(
        path: '/landlord/owners/new',
        builder: (context, state) => const AddLandlordScreen(),
      ),
      GoRoute(
        path: '/landlord/occupancy',
        builder: (context, state) => const OccupancyScreen(),
      ),
      GoRoute(
        path: '/landlord/renewals',
        builder: (context, state) => const LeaseRenewalsScreen(),
      ),
      GoRoute(
        path: '/landlord/maintenance',
        builder: (context, state) => const MaintenanceListScreen(),
      ),
      GoRoute(
        path: '/landlord/payments',
        builder: (context, state) => const LandlordPaymentsScreen(),
      ),
      GoRoute(
        path: '/landlord/payments/review',
        builder: (context, state) {
          final extra = state.extra;
          final payment = extra is Payment
              ? extra
              : Payment.fromJson(extra as Map<String, dynamic>);
          return LandlordPaymentReviewScreen(payment: payment);
        },
      ),
      GoRoute(
        path: '/lockout',
        builder: (context, state) => const LockoutScreen(),
      ),
      GoRoute(
        path: '/lease-review',
        builder: (context, state) => const LeaseReviewScreen(),
      ),
      GoRoute(
        path: '/change-password',
        builder: (context, state) => const ChangePasswordScreen(),
      ),
      GoRoute(
        path: '/',
        builder: (context, state) => const HomeScreen(),
      ),
      GoRoute(
        path: '/payments',
        builder: (context, state) => const PaymentsScreen(),
      ),
      GoRoute(
        path: '/maintenance',
        builder: (context, state) => const MaintenanceListScreen(),
      ),
      GoRoute(
        path: '/profile',
        builder: (context, state) => const ProfileScreen(),
      ),
      GoRoute(
        path: '/notifications',
        builder: (context, state) => const NotificationsScreen(),
      ),
    ],
  );
});
