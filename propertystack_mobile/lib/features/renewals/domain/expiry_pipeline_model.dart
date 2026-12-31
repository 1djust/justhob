class RenewalOfferItem {
  final String id;
  final String leaseId;
  final double newRent;
  final DateTime newStartDate;
  final DateTime newEndDate;
  final String? terms;
  final String status; // PENDING_LANDLORD_APPROVAL | LANDLORD_REJECTED | PENDING | ACCEPTED | REJECTED
  final DateTime sentAt;
  final DateTime? respondedAt;
  final DateTime? landlordApprovedAt;
  final String? landlordRejectionReason;

  const RenewalOfferItem({
    required this.id,
    required this.leaseId,
    required this.newRent,
    required this.newStartDate,
    required this.newEndDate,
    this.terms,
    required this.status,
    required this.sentAt,
    this.respondedAt,
    this.landlordApprovedAt,
    this.landlordRejectionReason,
  });

  factory RenewalOfferItem.fromJson(Map<String, dynamic> json) {
    return RenewalOfferItem(
      id: (json['id'] ?? '').toString(),
      leaseId: (json['leaseId'] ?? '').toString(),
      newRent: (json['newRent'] as num?)?.toDouble() ?? 0.0,
      newStartDate: DateTime.tryParse((json['newStartDate'] ?? '').toString()) ?? DateTime.now(),
      newEndDate: DateTime.tryParse((json['newEndDate'] ?? '').toString()) ?? DateTime.now(),
      terms: json['terms']?.toString(),
      status: (json['status'] ?? 'PENDING').toString(),
      sentAt: DateTime.tryParse((json['sentAt'] ?? '').toString()) ?? DateTime.now(),
      respondedAt: json['respondedAt'] != null
          ? DateTime.tryParse(json['respondedAt'].toString())
          : null,
      landlordApprovedAt: json['landlordApprovedAt'] != null
          ? DateTime.tryParse(json['landlordApprovedAt'].toString())
          : null,
      landlordRejectionReason: json['landlordRejectionReason']?.toString(),
    );
  }
}

class ExpiryPipelineSummary {
  final int expiredHoldover;
  final int urgent30Days;
  final int upcoming90Days;
  final int awaitingLandlordApproval;
  final int awaitingTenantResponse;
  final int declined;
  final int totalActionable;

  const ExpiryPipelineSummary({
    required this.expiredHoldover,
    required this.urgent30Days,
    required this.upcoming90Days,
    required this.awaitingLandlordApproval,
    required this.awaitingTenantResponse,
    required this.declined,
    required this.totalActionable,
  });

  factory ExpiryPipelineSummary.fromJson(Map<String, dynamic> json) {
    return ExpiryPipelineSummary(
      expiredHoldover: (json['expiredHoldover'] as num?)?.toInt() ?? 0,
      urgent30Days: (json['urgent30Days'] as num?)?.toInt() ?? 0,
      upcoming90Days: (json['upcoming90Days'] as num?)?.toInt() ?? 0,
      awaitingLandlordApproval: (json['awaitingLandlordApproval'] as num?)?.toInt() ?? 0,
      awaitingTenantResponse: (json['awaitingTenantResponse'] as num?)?.toInt() ?? 0,
      declined: (json['declined'] as num?)?.toInt() ?? 0,
      totalActionable: (json['totalActionable'] as num?)?.toInt() ?? 0,
    );
  }
}

class ExpiryLeaseItem {
  final String leaseId;
  final String leaseStatus;
  final DateTime startDate;
  final DateTime endDate;
  final double yearlyRent;
  final int daysRemaining;
  final String stage;
  final String tenantId;
  final String tenantName;
  final String? tenantEmail;
  final String? tenantPhone;
  final String propertyId;
  final String propertyName;
  final String propertyAddress;
  final String? ownerId;
  final String? ownerName;
  final String? unitNumber;
  final String? unitStatus;
  final RenewalOfferItem? latestOffer;
  final bool canRenew;
  final bool canEndTenancy;
  final bool canLandlordReview;
  final bool isExpired;

  const ExpiryLeaseItem({
    required this.leaseId,
    required this.leaseStatus,
    required this.startDate,
    required this.endDate,
    required this.yearlyRent,
    required this.daysRemaining,
    required this.stage,
    required this.tenantId,
    required this.tenantName,
    this.tenantEmail,
    this.tenantPhone,
    required this.propertyId,
    required this.propertyName,
    required this.propertyAddress,
    this.ownerId,
    this.ownerName,
    this.unitNumber,
    this.unitStatus,
    this.latestOffer,
    required this.canRenew,
    required this.canEndTenancy,
    required this.canLandlordReview,
    this.isExpired = false,
  });

  factory ExpiryLeaseItem.fromJson(Map<String, dynamic> json) {
    final tenant = (json['tenant'] as Map<String, dynamic>?) ?? {};
    final property = (json['property'] as Map<String, dynamic>?) ?? {};
    final owner = property['owner'] as Map<String, dynamic>?;
    final unit = json['unit'] as Map<String, dynamic>?;
    final offer = json['latestOffer'] as Map<String, dynamic>?;
    final leaseStatus = (json['leaseStatus'] ?? 'ACTIVE').toString();
    final daysRemaining = (json['daysRemaining'] as num?)?.toInt() ?? 0;

    return ExpiryLeaseItem(
      leaseId: (json['leaseId'] ?? '').toString(),
      leaseStatus: leaseStatus,
      startDate: DateTime.tryParse((json['startDate'] ?? '').toString()) ?? DateTime.now(),
      endDate: DateTime.tryParse((json['endDate'] ?? '').toString()) ?? DateTime.now(),
      yearlyRent: (json['yearlyRent'] as num?)?.toDouble() ?? 0.0,
      daysRemaining: daysRemaining,
      stage: (json['stage'] ?? 'UPCOMING_90D').toString(),
      tenantId: (tenant['id'] ?? '').toString(),
      tenantName: (tenant['name'] ?? 'Tenant').toString(),
      tenantEmail: tenant['email']?.toString(),
      tenantPhone: tenant['phone']?.toString(),
      propertyId: (property['id'] ?? '').toString(),
      propertyName: (property['name'] ?? 'Property').toString(),
      propertyAddress: (property['address'] ?? '').toString(),
      ownerId: property['ownerId']?.toString(),
      ownerName: owner?['name']?.toString(),
      unitNumber: unit?['unitNumber']?.toString(),
      unitStatus: unit?['status']?.toString(),
      latestOffer: offer != null ? RenewalOfferItem.fromJson(offer) : null,
      canRenew: json['canRenew'] == true,
      canEndTenancy: json['canEndTenancy'] == true,
      canLandlordReview: json['canLandlordReview'] == true,
      isExpired: json['isExpired'] == true ||
          leaseStatus.toUpperCase() == 'EXPIRED' ||
          daysRemaining < 0,
    );
  }
}

class ExpiryPipelineResponse {
  final bool requireLandlordRenewalApproval;
  final ExpiryPipelineSummary summary;
  final List<ExpiryLeaseItem> items;

  const ExpiryPipelineResponse({
    required this.requireLandlordRenewalApproval,
    required this.summary,
    required this.items,
  });

  factory ExpiryPipelineResponse.fromJson(Map<String, dynamic> json) {
    final settings = (json['workspaceSettings'] as Map<String, dynamic>?) ?? {};
    final summary = (json['summary'] as Map<String, dynamic>?) ?? {};
    final rawItems = (json['items'] as List?) ?? [];

    return ExpiryPipelineResponse(
      requireLandlordRenewalApproval: settings['requireLandlordRenewalApproval'] != false,
      summary: ExpiryPipelineSummary.fromJson(summary),
      items: rawItems
          .whereType<Map<String, dynamic>>()
          .map(ExpiryLeaseItem.fromJson)
          .toList(),
    );
  }
}
