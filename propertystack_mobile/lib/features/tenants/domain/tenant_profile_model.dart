import 'package:flutter/material.dart';
import '../../../../core/theme/app_theme.dart';
import '../../../../core/utils/lease_date_utils.dart';
import '../../renewals/domain/expiry_pipeline_model.dart';

class TenantWorkspaceSettings {
  final bool requireLandlordRenewalApproval;
  final bool allowPartialPayments;

  const TenantWorkspaceSettings({
    this.requireLandlordRenewalApproval = true,
    this.allowPartialPayments = true,
  });

  factory TenantWorkspaceSettings.fromJson(Map<String, dynamic> json) {
    return TenantWorkspaceSettings(
      requireLandlordRenewalApproval:
          json['requireLandlordRenewalApproval'] != false,
      allowPartialPayments: json['allowPartialPayments'] != false,
    );
  }
}

class TenantProfileProperty {
  final String id;
  final String name;
  final String address;
  final String? ownerId;

  const TenantProfileProperty({
    required this.id,
    required this.name,
    required this.address,
    this.ownerId,
  });

  factory TenantProfileProperty.fromJson(Map<String, dynamic> json) {
    return TenantProfileProperty(
      id: (json['id'] ?? '').toString(),
      name: (json['name'] ?? 'Property').toString(),
      address: (json['address'] ?? '').toString(),
      ownerId: json['ownerId']?.toString(),
    );
  }
}

class TenantProfileUnit {
  final String id;
  final String unitNumber;
  final String? type;
  final String? status;

  const TenantProfileUnit({
    required this.id,
    required this.unitNumber,
    this.type,
    this.status,
  });

  factory TenantProfileUnit.fromJson(Map<String, dynamic> json) {
    return TenantProfileUnit(
      id: (json['id'] ?? '').toString(),
      unitNumber: (json['unitNumber'] ?? '-').toString(),
      type: json['type']?.toString(),
      status: json['status']?.toString(),
    );
  }
}

class TenantProfilePayment {
  final String id;
  final double amount;
  final double amountPaid;
  final DateTime? dueDate;
  final DateTime? paidDate;
  final String status;
  final String? note;
  final String? receiptId;
  final String? transactionId;
  final String? rejectionReason;

  const TenantProfilePayment({
    required this.id,
    required this.amount,
    required this.amountPaid,
    this.dueDate,
    this.paidDate,
    required this.status,
    this.note,
    this.receiptId,
    this.transactionId,
    this.rejectionReason,
  });

  factory TenantProfilePayment.fromJson(Map<String, dynamic> json) {
    final amount = (json['amount'] as num?)?.toDouble() ?? 0.0;
    final rawStatus = (json['status'] ?? 'PENDING').toString().toUpperCase();
    final rawPaid = (json['amountPaid'] as num?)?.toDouble();
    final amountPaid = rawPaid ?? (rawStatus == 'PAID' ? amount : 0.0);
    return TenantProfilePayment(
      id: (json['id'] ?? '').toString(),
      amount: amount,
      amountPaid: amountPaid,
      dueDate: json['dueDate'] != null
          ? DateTime.tryParse(json['dueDate'].toString())
          : null,
      paidDate: json['paidDate'] != null
          ? DateTime.tryParse(json['paidDate'].toString())
          : null,
      status: rawStatus,
      note: json['note']?.toString(),
      receiptId: json['receiptId']?.toString(),
      transactionId: json['transactionId']?.toString(),
      rejectionReason: json['rejectionReason']?.toString(),
    );
  }

  double get balanceDue =>
      (amount - amountPaid).clamp(0.0, double.infinity);

  bool get isOverdue =>
      status == 'OVERDUE' ||
      (status == 'PENDING' &&
          dueDate != null &&
          calendarDaysRemaining(dueDate!) < 0);
}

class TenantProfileMaintenanceRequest {
  final String id;
  final String description;
  final String status;
  final String? priority;
  final DateTime? createdAt;
  final String? propertyId;
  final String? propertyName;

  const TenantProfileMaintenanceRequest({
    required this.id,
    required this.description,
    required this.status,
    this.priority,
    this.createdAt,
    this.propertyId,
    this.propertyName,
  });

  factory TenantProfileMaintenanceRequest.fromJson(Map<String, dynamic> json) {
    final property = json['property'] as Map<String, dynamic>?;
    return TenantProfileMaintenanceRequest(
      id: (json['id'] ?? '').toString(),
      description: (json['description'] ?? 'Maintenance request').toString(),
      status: (json['status'] ?? 'PENDING').toString().toUpperCase(),
      priority: json['priority']?.toString(),
      createdAt: json['createdAt'] != null
          ? DateTime.tryParse(json['createdAt'].toString())
          : null,
      propertyId: property?['id']?.toString(),
      propertyName: property?['name']?.toString(),
    );
  }
}

class TenantProfileLease {
  final String id;
  final String status;
  final DateTime? startDate;
  final DateTime? endDate;
  final double yearlyRent;
  final String? renewedToLeaseId;
  final TenantProfileProperty property;
  final TenantProfileUnit? unit;
  final List<TenantProfilePayment> payments;
  final List<RenewalOfferItem> renewalOffers;

  const TenantProfileLease({
    required this.id,
    required this.status,
    this.startDate,
    this.endDate,
    required this.yearlyRent,
    this.renewedToLeaseId,
    required this.property,
    this.unit,
    this.payments = const [],
    this.renewalOffers = const [],
  });

  factory TenantProfileLease.fromJson(Map<String, dynamic> json) {
    final rawProperty = (json['property'] as Map<String, dynamic>?) ?? {};
    final rawUnit = json['unit'] as Map<String, dynamic>?;
    final rawPayments = (json['payments'] as List?) ?? [];
    final rawOffers = (json['renewalOffers'] as List?) ?? [];

    return TenantProfileLease(
      id: (json['id'] ?? '').toString(),
      status: (json['status'] ?? 'ACTIVE').toString().toUpperCase(),
      startDate: json['startDate'] != null
          ? DateTime.tryParse(json['startDate'].toString())
          : null,
      endDate: json['endDate'] != null
          ? DateTime.tryParse(json['endDate'].toString())
          : null,
      yearlyRent: (json['yearlyRent'] as num?)?.toDouble() ?? 0.0,
      renewedToLeaseId: json['renewedToLeaseId']?.toString(),
      property: TenantProfileProperty.fromJson(rawProperty),
      unit: rawUnit != null ? TenantProfileUnit.fromJson(rawUnit) : null,
      payments: rawPayments
          .whereType<Map<String, dynamic>>()
          .map(TenantProfilePayment.fromJson)
          .toList(),
      renewalOffers: rawOffers
          .whereType<Map<String, dynamic>>()
          .map(RenewalOfferItem.fromJson)
          .toList(),
    );
  }

  String get propertyLabel => unit != null
      ? '${property.name}, Unit ${unit!.unitNumber}'
      : property.name;

  bool get isSuperseded =>
      renewedToLeaseId != null && renewedToLeaseId!.isNotEmpty;

  bool get isHoldoverExpired =>
      status == 'EXPIRED' && !isSuperseded && unit?.status != 'VACANT';

  int? get daysRemaining =>
      endDate != null ? calendarDaysRemaining(endDate!) : null;

  RenewalOfferItem? get latestOffer =>
      renewalOffers.isNotEmpty ? renewalOffers.first : null;

  bool get hasOpenOffer =>
      latestOffer?.status == 'PENDING' ||
      latestOffer?.status == 'PENDING_LANDLORD_APPROVAL';

  bool get canRenewLease =>
      (status == 'ACTIVE' || isHoldoverExpired) && !hasOpenOffer;

  bool get canEndTenancy =>
      status == 'ACTIVE' ||
      status == 'PENDING_RENEWAL' ||
      isHoldoverExpired ||
      status == 'PENDING_SIGNATURE' ||
      status == 'PENDING_LANDLORD_SIGNATURE' ||
      status == 'LANDLORD_SIGNED' ||
      status == 'PENDING_LEGAL_VERIFICATION' ||
      status == 'PENDING_LEGAL_UPLOAD';
}

class TenantProfileModel {
  final String id;
  final String name;
  final String email;
  final String phone;
  final String? passportPhotoUrl;
  final String status;
  final String accountStatus;
  final bool inviteAccepted;
  final bool? allowPartialPayments;
  final TenantWorkspaceSettings workspaceSettings;
  final List<TenantProfileLease> leases;
  final List<TenantProfileMaintenanceRequest> maintenanceRequests;

  const TenantProfileModel({
    required this.id,
    required this.name,
    required this.email,
    required this.phone,
    this.passportPhotoUrl,
    required this.status,
    required this.accountStatus,
    this.inviteAccepted = false,
    this.allowPartialPayments,
    this.workspaceSettings = const TenantWorkspaceSettings(),
    this.leases = const [],
    this.maintenanceRequests = const [],
  });

  factory TenantProfileModel.fromJson(Map<String, dynamic> json) {
    final rawLeases = (json['leases'] as List?) ?? [];
    final rawMaintenance = (json['maintenanceRequests'] as List?) ?? [];
    final rawWorkspace = (json['workspace'] as Map<String, dynamic>?) ??
        (json['workspaceSettings'] as Map<String, dynamic>?) ??
        {};

    final inviteAccepted = json['inviteAccepted'] == true;
    final accountStatus = (json['accountStatus'] ??
            (inviteAccepted ? 'ACTIVE' : 'INVITED'))
        .toString()
        .toUpperCase();

    return TenantProfileModel(
      id: (json['id'] ?? '').toString(),
      name: (json['name'] ?? 'Unnamed Tenant').toString(),
      email: (json['email'] ?? '').toString(),
      phone: (json['phone'] ?? '').toString(),
      passportPhotoUrl: json['passportPhotoUrl']?.toString(),
      status: (json['status'] ?? '').toString(),
      accountStatus: accountStatus,
      inviteAccepted: inviteAccepted,
      allowPartialPayments: json['allowPartialPayments'] as bool?,
      workspaceSettings: TenantWorkspaceSettings.fromJson(rawWorkspace),
      leases: rawLeases
          .whereType<Map<String, dynamic>>()
          .map(TenantProfileLease.fromJson)
          .toList(),
      maintenanceRequests: rawMaintenance
          .whereType<Map<String, dynamic>>()
          .map(TenantProfileMaintenanceRequest.fromJson)
          .toList(),
    );
  }

  /// Priority: ACTIVE -> PENDING_RENEWAL -> holdover EXPIRED -> leases.first
  TenantProfileLease? get primaryLease {
    for (final lease in leases) {
      if (lease.status == 'ACTIVE') return lease;
    }
    for (final lease in leases) {
      if (lease.status == 'PENDING_RENEWAL') return lease;
    }
    for (final lease in leases) {
      if (lease.isHoldoverExpired) return lease;
    }
    return leases.isNotEmpty ? leases.first : null;
  }

  String get shortId {
    final first = id.split('-').first.toUpperCase();
    return first.length > 6 ? first.substring(0, 6) : first;
  }

  String get displayStatus {
    if (!inviteAccepted || accountStatus == 'INVITED') {
      return 'Invited';
    }
    final lease = primaryLease;
    if (lease == null) return 'No Lease';

    switch (lease.status) {
      case 'ACTIVE':
        final days = lease.daysRemaining;
        if (days != null && days < 0) return 'Expired';
        if (days != null && days <= 30) return 'Expiring';
        return 'Active';
      case 'PENDING_RENEWAL':
        return 'Pending Renewal';
      case 'EXPIRED':
        return 'Expired';
      case 'TERMINATED':
        return 'Terminated';
      case 'PENDING_SIGNATURE':
        return 'Pending Signature';
      case 'PENDING_LANDLORD_SIGNATURE':
        return 'Awaiting Landlord Signature';
      case 'LANDLORD_SIGNED':
        return 'Landlord Signed';
      case 'PENDING_LEGAL_VERIFICATION':
        return 'Pending Verification';
      case 'PENDING_LEGAL_UPLOAD':
        return 'Legal Drafting';
      case 'REJECTED':
        return 'Rejected';
      default:
        return status.isNotEmpty ? status.replaceAll('_', ' ') : lease.status;
    }
  }

  Color statusInkColor(BuildContext context) {
    switch (displayStatus.toLowerCase()) {
      case 'invited':
      case 'pending verification':
        return AppTheme.cobalt(context);
      case 'no lease':
      case 'terminated':
        return AppTheme.inkSecondary(context);
      case 'pending renewal':
      case 'pending signature':
      case 'awaiting landlord signature':
      case 'landlord signed':
      case 'legal drafting':
      case 'expiring':
        return AppTheme.warningInk(context);
      case 'expired':
      case 'rejected':
      case 'overdue':
        return AppTheme.dangerInk(context);
      case 'active':
      default:
        return AppTheme.successInk(context);
    }
  }

  Color statusBgColor(BuildContext context) {
    switch (displayStatus.toLowerCase()) {
      case 'invited':
      case 'pending verification':
        return AppTheme.statusBg(context, AppTheme.brandCobalt);
      case 'no lease':
      case 'terminated':
        return AppTheme.elevatedSurfaceColor(context);
      case 'pending renewal':
      case 'pending signature':
      case 'awaiting landlord signature':
      case 'landlord signed':
      case 'legal drafting':
      case 'expiring':
        return AppTheme.statusBg(context, AppTheme.warningColor);
      case 'expired':
      case 'rejected':
      case 'overdue':
        return AppTheme.statusBg(context, AppTheme.dangerColor);
      case 'active':
      default:
        return AppTheme.statusBg(context, AppTheme.successColor);
    }
  }

  List<TenantProfilePayment> get allPayments {
    final payments = leases.expand((l) => l.payments).toList();
    payments.sort((a, b) {
      final ad = a.dueDate ?? DateTime.fromMillisecondsSinceEpoch(0);
      final bd = b.dueDate ?? DateTime.fromMillisecondsSinceEpoch(0);
      return bd.compareTo(ad);
    });
    return payments;
  }

  double get totalPaid =>
      allPayments.fold(0.0, (sum, p) => sum + p.amountPaid);

  double get totalOutstanding => allPayments
      .where((p) => p.status != 'PAID' && p.status != 'CANCELLED')
      .fold(0.0, (sum, p) => sum + p.balanceDue);

  int get overduePaymentsCount =>
      allPayments.where((p) => p.isOverdue).length;
}
