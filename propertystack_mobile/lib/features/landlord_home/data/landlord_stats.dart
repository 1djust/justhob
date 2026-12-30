class LandlordStats {
  final int totalProperties;
  final int totalTenants;
  final double rentCollected;
  final int pendingMaintenance;
  final int underReviewPayments;
  final int overduePaymentsCount;
  final int expiringLeasesCount;
  final int expiredLeasesCount;
  final int expiringSoonCount;
  final int pendingLandlordRenewalsCount;

  LandlordStats({
    required this.totalProperties,
    required this.totalTenants,
    required this.rentCollected,
    required this.pendingMaintenance,
    required this.underReviewPayments,
    required this.overduePaymentsCount,
    required this.expiringLeasesCount,
    this.expiredLeasesCount = 0,
    this.expiringSoonCount = 0,
    this.pendingLandlordRenewalsCount = 0,
  });

  factory LandlordStats.fromJson(Map<String, dynamic> json) {
    return LandlordStats(
      totalProperties: json['totalProperties'] ?? 0,
      totalTenants: json['totalTenants'] ?? 0,
      rentCollected: (json['rentCollected'] as num?)?.toDouble() ?? 0.0,
      pendingMaintenance: json['pendingMaintenance'] ?? 0,
      underReviewPayments: json['underReviewPayments'] ?? 0,
      overduePaymentsCount: json['overduePaymentsCount'] ?? 0,
      expiringLeasesCount: json['expiringLeasesCount'] ?? 0,
      expiredLeasesCount: json['expiredLeasesCount'] ?? 0,
      expiringSoonCount: json['expiringSoonCount'] ?? 0,
      pendingLandlordRenewalsCount: json['pendingLandlordRenewalsCount'] ?? 0,
    );
  }
}
