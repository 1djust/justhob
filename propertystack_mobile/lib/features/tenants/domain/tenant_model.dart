import 'package:flutter/material.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';
import 'package:propertystack_mobile/core/utils/lease_date_utils.dart';

class TenantModel {
  final String id;
  final String name;
  final String email;
  final String phone;
  final String propertyName;
  final String unitNumber;
  final String status; // 'Active', 'Expiring', 'Overdue'
  final String? avatarUrl;
  final String? passportPhotoUrl;

  // New fields for feature parity with web
  final bool? allowPartialPayments;
  final String? leaseStatus; // Raw backend status
  final String? leaseId;
  final String? rejectionReason;
  final String? legalDocUrl;
  final String? agreementText;
  final String? signatureUrl;
  final String? managerSignature;
  final double? yearlyRent;
  final String? startDate;
  final String? endDate;
  final String? renewedToLeaseId;
  final String? latestRenewalStatus;
  final String? latestRenewalOfferId;
  final double? latestRenewalRent;
  final String? latestRenewalStartDate;
  final String? latestRenewalEndDate;
  final String? latestRenewalTerms;
  final String? latestRenewalRejectionReason;
  final bool inviteAccepted;
  final String accountStatus; // 'INVITED', 'ACTIVE'

  TenantModel({
    required this.id,
    required this.name,
    required this.email,
    required this.phone,
    required this.propertyName,
    required this.unitNumber,
    required this.status,
    this.avatarUrl,
    this.passportPhotoUrl,
    this.allowPartialPayments,
    this.leaseStatus,
    this.leaseId,
    this.rejectionReason,
    this.legalDocUrl,
    this.agreementText,
    this.signatureUrl,
    this.managerSignature,
    this.yearlyRent,
    this.startDate,
    this.endDate,
    this.renewedToLeaseId,
    this.latestRenewalStatus,
    this.latestRenewalOfferId,
    this.latestRenewalRent,
    this.latestRenewalStartDate,
    this.latestRenewalEndDate,
    this.latestRenewalTerms,
    this.latestRenewalRejectionReason,
    this.inviteAccepted = false,
    this.accountStatus = 'INVITED',
  });

  String get locationSubtitle => '$propertyName, Unit $unitNumber';

  /// Short ID for display (e.g. "AB12CD")
  String get shortId {
    final parts = id.split('-');
    return parts.isNotEmpty ? parts.first.toUpperCase() : id.substring(0, 6).toUpperCase();
  }

  /// Attachment file name derived from tenant name and short ID
  String get attachmentName {
    final namePart = name.split(' ').first.length > 4
        ? name.split(' ').first.substring(0, 4)
        : name.split(' ').first;
    final idPart = shortId.length > 4 ? shortId.substring(0, 4) : shortId;
    return '${namePart}_$idPart.pdf';
  }

  /// Whether this tenant has an active or pending lease
  bool get hasLease =>
      (leaseStatus != null && leaseStatus!.isNotEmpty) ||
      (leaseId != null && leaseId!.isNotEmpty) ||
      (propertyName != 'No Property Assigned' && propertyName != 'Unassigned');

  /// Whether this tenant currently has an active or in-progress lease that prevents re-assignment
  bool get hasActiveOrPendingLease {
    if (leaseStatus != null && leaseStatus!.isNotEmpty) {
      final s = leaseStatus!.toUpperCase();
      return s == 'ACTIVE' ||
          s == 'PENDING_SIGNATURE' ||
          s == 'PENDING_LANDLORD_SIGNATURE' ||
          s == 'LANDLORD_SIGNED' ||
          s == 'PENDING_LEGAL_VERIFICATION' ||
          s == 'PENDING_LEGAL_UPLOAD' ||
          s == 'PENDING_RENEWAL';
    }
    return leaseId != null &&
        leaseId!.isNotEmpty &&
        propertyName != 'No Property Assigned' &&
        propertyName != 'Unassigned';
  }

  /// Whole calendar days remaining until lease expiry (null if no endDate).
  int? get daysRemaining {
    if (endDate == null || endDate!.isEmpty) return null;
    final parsed = DateTime.tryParse(endDate!);
    if (parsed == null) return null;
    return calendarDaysRemaining(parsed);
  }

  /// True when the lease is EXPIRED but has not been renewed or vacated (holdover).
  bool get isHoldoverExpired =>
      leaseStatus == 'EXPIRED' && (renewedToLeaseId == null || renewedToLeaseId!.isEmpty);

  /// True when a Manager can initiate a renewal offer on this lease.
  bool get canRenewLease =>
      leaseId != null &&
      leaseId!.isNotEmpty &&
      (leaseStatus == 'ACTIVE' || isHoldoverExpired) &&
      latestRenewalStatus != 'PENDING' &&
      latestRenewalStatus != 'PENDING_LANDLORD_APPROVAL';

  /// True when a Manager can end tenancy on this lease (active, pending, or holdover expired).
  bool get canEndTenancy =>
      leaseId != null &&
      leaseId!.isNotEmpty &&
      (hasActiveOrPendingLease || isHoldoverExpired);

  /// Whether a manager can assign a new lease to this tenant
  bool get canAssignLease => !hasActiveOrPendingLease && !isHoldoverExpired;

  /// Whether this tenant's lease has a viewable attachment
  bool get hasAttachment =>
      hasLease &&
      (leaseStatus == 'ACTIVE' || leaseStatus == 'PENDING_SIGNATURE') &&
      legalDocUrl != null &&
      legalDocUrl!.isNotEmpty;

  /// Display-friendly lease and account status label
  String get displayLeaseStatus {
    // 1. If tenant account has never logged in or is still pending invitation
    if (!inviteAccepted ||
        accountStatus.toUpperCase() == 'INVITED' ||
        status.toUpperCase() == 'INVITED') {
      return 'Invited';
    }

    // 2. If tenant has no lease assigned
    if (leaseStatus == null || leaseStatus!.isEmpty) {
      return 'No Lease';
    }

    // 3. Specific lease workflow statuses
    switch (leaseStatus) {
      case 'PENDING_SIGNATURE':
        return 'Pending Signature';
      case 'PENDING_LANDLORD_SIGNATURE':
        return 'Awaiting Landlord Signature';
      case 'LANDLORD_SIGNED':
        return 'Landlord Signed';
      case 'PENDING_LEGAL_VERIFICATION':
        return 'Pending Verification';
      case 'PENDING_LEGAL_UPLOAD':
        return (legalDocUrl != null && legalDocUrl!.isNotEmpty)
            ? 'Draft Ready'
            : 'Legal Drafting';
      case 'REJECTED':
        return 'Rejected';
      case 'PENDING_RENEWAL':
        return 'Pending Renewal';
      case 'EXPIRED':
        return 'Expired';
      case 'TERMINATED':
        return 'Terminated';
      case 'ACTIVE':
        return status; // Use computed status (Active/Expiring/Overdue)
      default:
        return status;
    }
  }

  Color statusTextColorFor(BuildContext context) {
    switch (displayLeaseStatus.toLowerCase()) {
      case 'invited':
      case 'pending verification':
        return AppTheme.cobalt(context);
      case 'no lease':
      case 'unassigned':
      case 'terminated':
        return AppTheme.inkSecondary(context);
      case 'pending signature':
      case 'awaiting landlord signature':
      case 'landlord signed':
      case 'pending renewal':
      case 'expiring':
        return AppTheme.warningInk(context);
      case 'pending upload':
        return AppTheme.isDark(context)
            ? const Color(0xFF38BDF8)
            : const Color(0xFF0284C7);
      case 'rejected':
      case 'overdue':
      case 'expired':
        return AppTheme.dangerInk(context);
      case 'active':
      default:
        return AppTheme.successInk(context);
    }
  }

  Color statusBackgroundColorFor(BuildContext context) {
    switch (displayLeaseStatus.toLowerCase()) {
      case 'invited':
      case 'pending verification':
        return AppTheme.statusBg(context, AppTheme.brandCobalt);
      case 'no lease':
      case 'unassigned':
      case 'terminated':
        return AppTheme.elevatedSurfaceColor(context);
      case 'pending signature':
      case 'awaiting landlord signature':
      case 'landlord signed':
      case 'pending renewal':
      case 'expiring':
        return AppTheme.statusBg(context, AppTheme.warningColor);
      case 'pending upload':
        return AppTheme.statusBg(context, const Color(0xFF0284C7));
      case 'rejected':
      case 'overdue':
      case 'expired':
        return AppTheme.statusBg(context, AppTheme.dangerColor);
      case 'active':
      default:
        return AppTheme.statusBg(context, AppTheme.successColor);
    }
  }

  Color get statusTextColor {
    switch (displayLeaseStatus.toLowerCase()) {
      case 'invited':
        return AppTheme.brandCobalt; // Vibrant Blue
      case 'no lease':
      case 'unassigned':
        return const Color(0xFF64748B); // Slate Gray
      case 'pending signature':
      case 'awaiting landlord signature':
      case 'landlord signed':
      case 'pending renewal':
      case 'expiring':
        return const Color(0xFFD97706); // Amber
      case 'pending verification':
        return AppTheme.brandCobalt; // Blue
      case 'pending upload':
        return const Color(0xFF0284C7); // Sky
      case 'rejected':
      case 'overdue':
      case 'expired':
        return const Color(0xFFEF4444); // Red/Rose
      case 'terminated':
        return const Color(0xFF6B7280); // Neutral Gray
      case 'active':
      default:
        return const Color(0xFF15803D); // Dark Green
    }
  }

  Color get statusBackgroundColor {
    switch (displayLeaseStatus.toLowerCase()) {
      case 'invited':
        return const Color(0xFFEFF6FF); // Soft Blue pill
      case 'no lease':
      case 'unassigned':
        return const Color(0xFFF1F5F9); // Soft Slate Gray pill
      case 'pending signature':
      case 'awaiting landlord signature':
      case 'landlord signed':
      case 'pending renewal':
      case 'expiring':
        return const Color(0xFFFFFBEB); // Soft Amber
      case 'pending verification':
        return const Color(0xFFEFF6FF); // Soft Blue
      case 'pending upload':
        return const Color(0xFFF0F9FF); // Soft Sky
      case 'rejected':
      case 'overdue':
      case 'expired':
        return const Color(0xFFFEF2F2); // Soft Red
      case 'terminated':
        return const Color(0xFFF3F4F6); // Soft Gray
      case 'active':
      default:
        return const Color(0xFFDCFCE7); // Soft Green
    }
  }

  factory TenantModel.fromJson(Map<String, dynamic> json) {
    final leases = (json['leases'] as List?) ?? [];
    Map<String, dynamic>? activeLease;

    // Find active lease first, then PENDING_RENEWAL, then holdover EXPIRED, then fall back to first lease
    for (final lease in leases) {
      if (lease is Map<String, dynamic> && lease['status'] == 'ACTIVE') {
        activeLease = lease;
        break;
      }
    }
    if (activeLease == null) {
      for (final lease in leases) {
        if (lease is Map<String, dynamic> && lease['status'] == 'PENDING_RENEWAL') {
          activeLease = lease;
          break;
        }
      }
    }
    if (activeLease == null) {
      for (final lease in leases) {
        if (lease is Map<String, dynamic> &&
            lease['status'] == 'EXPIRED' &&
            (lease['renewedToLeaseId'] == null || lease['renewedToLeaseId'].toString().isEmpty)) {
          activeLease = lease;
          break;
        }
      }
    }
    activeLease ??= leases.isNotEmpty ? (leases.first as Map<String, dynamic>) : null;

    final renewalOffers = (activeLease?['renewalOffers'] as List?) ?? [];
    final latestOffer = renewalOffers.isNotEmpty && renewalOffers.first is Map<String, dynamic>
        ? renewalOffers.first as Map<String, dynamic>
        : null;

    final inviteAccepted = json['inviteAccepted'] == true;
    final rawAccountStatus = json['accountStatus']?.toString();
    final accountStatus = rawAccountStatus ??
        (inviteAccepted
            ? 'ACTIVE'
            : (json['status'] == 'INVITED' || leases.isEmpty
                ? 'INVITED'
                : 'ACTIVE'));

    final property = activeLease?['property'];
    final unit = activeLease?['unit'];
    final rawLeaseStatus = activeLease?['status']?.toString();

    // Determine computed status from lease dates
    String calculatedStatus = leases.isEmpty
        ? (inviteAccepted ? 'No Lease' : 'Invited')
        : 'Active';
    if (activeLease != null && activeLease['endDate'] != null) {
      final endDate = DateTime.tryParse(activeLease['endDate'].toString());
      if (endDate != null) {
        final daysLeft = calendarDaysRemaining(endDate);
        if (daysLeft < 0) {
          calculatedStatus = 'Expired';
        } else if (daysLeft <= 30) {
          calculatedStatus = 'Expiring';
        }
      }
    }

    // For non-ACTIVE lease statuses, use the raw status as the display status
    String displayStatus = calculatedStatus;
    if (rawLeaseStatus != null && rawLeaseStatus != 'ACTIVE') {
      displayStatus = rawLeaseStatus.replaceAll('_', ' ');
    } else if (activeLease == null) {
      displayStatus = inviteAccepted ? 'No Lease' : 'Invited';
    }

    final rawTopLevelStatus = json['status']?.toString();
    final resolvedStatus = (rawLeaseStatus == 'ACTIVE' &&
            (calculatedStatus == 'Expired' || calculatedStatus == 'Expiring') &&
            (rawTopLevelStatus == null ||
                rawTopLevelStatus.toUpperCase() == 'ACTIVE'))
        ? calculatedStatus
        : (rawTopLevelStatus ?? displayStatus);

    return TenantModel(
      id: json['id'] ?? '',
      name: json['name'] ?? 'Unnamed Tenant',
      email: json['email'] ?? '',
      phone: json['phone'] ?? '',
      propertyName: property?['name'] ?? 'Unassigned',
      unitNumber: unit?['unitNumber'] ?? '-',
      status: resolvedStatus,
      avatarUrl: json['passportPhotoUrl'] ?? activeLease?['passportPhotoUrl'] ?? json['avatarUrl'],
      passportPhotoUrl: (json['passportPhotoUrl'] ?? activeLease?['passportPhotoUrl'])?.toString(),
      allowPartialPayments: json['allowPartialPayments'] as bool?,
      leaseStatus: rawLeaseStatus,
      leaseId: activeLease?['id']?.toString(),
      rejectionReason: activeLease?['rejectionReason']?.toString(),
      legalDocUrl: activeLease?['legalDocUrl']?.toString(),
      agreementText: activeLease?['agreementText']?.toString(),
      signatureUrl: activeLease?['signatureUrl']?.toString(),
      managerSignature: activeLease?['managerSignature']?.toString(),
      yearlyRent: (activeLease?['yearlyRent'] as num?)?.toDouble(),
      startDate: activeLease?['startDate']?.toString(),
      endDate: activeLease?['endDate']?.toString(),
      renewedToLeaseId: activeLease?['renewedToLeaseId']?.toString(),
      latestRenewalStatus: latestOffer?['status']?.toString(),
      latestRenewalOfferId: latestOffer?['id']?.toString(),
      latestRenewalRent: (latestOffer?['newRent'] as num?)?.toDouble(),
      latestRenewalStartDate: latestOffer?['newStartDate']?.toString(),
      latestRenewalEndDate: latestOffer?['newEndDate']?.toString(),
      latestRenewalTerms: latestOffer?['terms']?.toString(),
      latestRenewalRejectionReason: latestOffer?['landlordRejectionReason']?.toString(),
      inviteAccepted: inviteAccepted,
      accountStatus: accountStatus,
    );
  }

  /// Whether this tenant has agreement terms, documents, KYC photo, or signatures available to view
  bool get canViewAgreement =>
      hasLease &&
      ((agreementText != null && agreementText!.trim().isNotEmpty) ||
          (legalDocUrl != null && legalDocUrl!.trim().isNotEmpty) ||
          (passportPhotoUrl != null && passportPhotoUrl!.trim().isNotEmpty) ||
          (signatureUrl != null && signatureUrl!.trim().isNotEmpty) ||
          (managerSignature != null && managerSignature!.trim().isNotEmpty));
}
