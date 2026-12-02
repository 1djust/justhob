import '../../../../core/utils/nigerian_banks.dart';

class OwnerPropertyInfo {
  final String id;
  final String name;
  final String? address;
  final String unitInfo;

  const OwnerPropertyInfo({
    required this.id,
    required this.name,
    this.address,
    required this.unitInfo,
  });

  factory OwnerPropertyInfo.fromJson(Map<String, dynamic> json) {
    return OwnerPropertyInfo(
      id: json['id'] as String? ?? '',
      name: json['name'] as String? ?? '',
      address: json['address'] as String?,
      unitInfo: json['unitInfo'] as String? ?? '',
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'id': id,
      'name': name,
      'address': address,
      'unitInfo': unitInfo,
    };
  }
}

const Map<String, String> nigerianBankMap = {
  '044': 'Access Bank',
  '058': 'Guaranty Trust Bank (GTB)',
  '033': 'United Bank for Africa (UBA)',
  '032': 'Union Bank',
  '057': 'Zenith Bank',
  '214': 'First City Monument Bank (FCMB)',
  '011': 'First Bank of Nigeria',
  '215': 'Unity Bank',
  '232': 'Sterling Bank',
  '050': 'Ecobank Nigeria',
  '030': 'Heritage Bank',
  '082': 'Keystone Bank',
  '076': 'Polaris Bank',
  '221': 'Stanbic IBTC Bank',
  '212': 'Wema Bank',
  '035': 'ALAT by WEMA',
  '068': 'Standard Chartered Bank',
  '999992': 'OPay (PayCom)',
  '50515': 'Moniepoint Microfinance Bank',
  '999991': 'PalmPay',
  '50211': 'Kuda Microfinance Bank',
  '565': 'Carbon',
  '090110': 'VFD Microfinance Bank',
  '51318': 'FairMoney Microfinance Bank',
};

class PendingBankChange {
  final String id;
  final String proposedBankCode;
  final String proposedAccountNumber;
  final String proposedAccountName;
  final String? reason;
  final String? createdAt;

  const PendingBankChange({
    required this.id,
    required this.proposedBankCode,
    required this.proposedAccountNumber,
    required this.proposedAccountName,
    this.reason,
    this.createdAt,
  });

  factory PendingBankChange.fromJson(Map<String, dynamic> json) {
    return PendingBankChange(
      id: json['id'] as String? ?? '',
      proposedBankCode: json['proposedBankCode'] as String? ?? '',
      proposedAccountNumber: json['proposedAccountNumber'] as String? ?? '',
      proposedAccountName: json['proposedAccountName'] as String? ?? '',
      reason: json['reason'] as String?,
      createdAt: json['createdAt'] as String?,
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'id': id,
      'proposedBankCode': proposedBankCode,
      'proposedAccountNumber': proposedAccountNumber,
      'proposedAccountName': proposedAccountName,
      'reason': reason,
      'createdAt': createdAt,
    };
  }
}

class OwnerModel {
  final String id;
  final String name;
  final String email;
  final String? phone;
  final String? address;
  final String? occupation;
  final String? payoutStrategy;
  final String? bankCode;
  final String? accountNumber;
  final String? accountName;
  final String setupStatus; // 'NOT SET', 'Configured'
  final String accountStatus; // 'Account Pending', 'Active'
  final String? bankName;
  final String kycStatus; // 'Account Pending', 'Verified'
  final List<OwnerPropertyInfo> assignedProperties;
  final String? memberId;
  final String? joinedAt;
  final PendingBankChange? pendingBankChange;
  final List<Map<String, dynamic>> bankChangeHistory;
  final String status; // 'PENDING', 'ACTIVE'
  final bool inviteAccepted;

  bool get isInvitePending => !inviteAccepted || status == 'PENDING';
  bool get hasBankAccount =>
      accountNumber != null && accountNumber!.trim().isNotEmpty;

  /// Resolves a CBN bank code or legacy bank identifier into a human-readable
  /// bank name, matching the Web app's `resolveBankName` helper.
  static String resolveBankName(String? rawCode) {
    if (rawCode == null || rawCode.trim().isEmpty) return 'Bank';
    final normalized = NigerianBanks.normalizeBankCode(rawCode);
    if (normalized != null && nigerianBankMap.containsKey(normalized)) {
      return nigerianBankMap[normalized]!;
    }
    return NigerianBanks.getBankName(rawCode);
  }

  const OwnerModel({
    required this.id,
    required this.name,
    required this.email,
    this.phone,
    this.address,
    this.occupation,
    this.payoutStrategy,
    this.bankCode,
    this.accountNumber,
    this.accountName,
    required this.setupStatus,
    required this.accountStatus,
    this.bankName,
    required this.kycStatus,
    required this.assignedProperties,
    this.memberId,
    this.joinedAt,
    this.pendingBankChange,
    this.bankChangeHistory = const [],
    this.status = 'ACTIVE',
    this.inviteAccepted = true,
  });

  OwnerModel copyWith({
    String? id,
    String? name,
    String? email,
    String? phone,
    String? address,
    String? occupation,
    String? payoutStrategy,
    String? bankCode,
    String? accountNumber,
    String? accountName,
    String? setupStatus,
    String? accountStatus,
    String? bankName,
    String? kycStatus,
    List<OwnerPropertyInfo>? assignedProperties,
    String? memberId,
    String? joinedAt,
    PendingBankChange? pendingBankChange,
    bool clearPendingBankChange = false,
    List<Map<String, dynamic>>? bankChangeHistory,
    String? status,
    bool? inviteAccepted,
  }) {
    return OwnerModel(
      id: id ?? this.id,
      name: name ?? this.name,
      email: email ?? this.email,
      phone: phone ?? this.phone,
      address: address ?? this.address,
      occupation: occupation ?? this.occupation,
      payoutStrategy: payoutStrategy ?? this.payoutStrategy,
      bankCode: bankCode ?? this.bankCode,
      accountNumber: accountNumber ?? this.accountNumber,
      accountName: accountName ?? this.accountName,
      setupStatus: setupStatus ?? this.setupStatus,
      accountStatus: accountStatus ?? this.accountStatus,
      bankName: bankName ?? this.bankName,
      kycStatus: kycStatus ?? this.kycStatus,
      assignedProperties: assignedProperties ?? this.assignedProperties,
      memberId: memberId ?? this.memberId,
      joinedAt: joinedAt ?? this.joinedAt,
      pendingBankChange: clearPendingBankChange
          ? null
          : (pendingBankChange ?? this.pendingBankChange),
      bankChangeHistory: bankChangeHistory ?? this.bankChangeHistory,
      status: status ?? this.status,
      inviteAccepted: inviteAccepted ?? this.inviteAccepted,
    );
  }

  factory OwnerModel.fromApiJson(Map<String, dynamic> json) {
    final accNum = (json['accountNumber'] as String?)?.trim();
    final bCode = (json['bankCode'] as String?)?.trim();
    final pStrategy = json['payoutStrategy'] as String?;

    final isConfigured = accNum != null && accNum.isNotEmpty;
    final derivedBankName = (bCode != null && bCode.isNotEmpty)
        ? resolveBankName(bCode)
        : null;

    final rawStatus = json['status'] as String?;
    final rawInviteAccepted = json['inviteAccepted'] as bool?;
    final inviteStatus = rawStatus ?? (rawInviteAccepted == false ? 'PENDING' : 'ACTIVE');
    final isInviteAccepted = rawInviteAccepted ?? (inviteStatus != 'PENDING');

    return OwnerModel(
      id: json['id'] as String? ?? '',
      name: json['name'] as String? ?? '',
      email: json['email'] as String? ?? '',
      phone: json['phone'] as String?,
      address: json['address'] as String?,
      occupation: json['occupation'] as String?,
      payoutStrategy: pStrategy,
      bankCode: (bCode != null && bCode.isNotEmpty) ? bCode : null,
      accountNumber: isConfigured ? accNum : null,
      accountName: json['accountName'] as String?,
      setupStatus: isConfigured ? 'Configured' : 'NOT SET',
      accountStatus: isConfigured ? 'Active' : 'Account Pending',
      bankName: derivedBankName,
      kycStatus: isConfigured ? 'Verified' : 'Account Pending',
      assignedProperties: (json['assignedProperties'] as List<dynamic>?)
              ?.map((e) => OwnerPropertyInfo.fromJson(e as Map<String, dynamic>))
              .toList() ??
          [],
      memberId: json['memberId'] as String?,
      joinedAt: json['joinedAt'] as String?,
      pendingBankChange: json['pendingBankChange'] is Map<String, dynamic>
          ? PendingBankChange.fromJson(
              json['pendingBankChange'] as Map<String, dynamic>,
            )
          : null,
      bankChangeHistory: (json['bankChangeHistory'] as List<dynamic>?)
              ?.whereType<Map<String, dynamic>>()
              .toList() ??
          const [],
      status: inviteStatus,
      inviteAccepted: isInviteAccepted,
    );
  }

  factory OwnerModel.fromJson(Map<String, dynamic> json) {
    return OwnerModel.fromApiJson(json);
  }

  Map<String, dynamic> toJson() {
    return {
      'id': id,
      'name': name,
      'email': email,
      'phone': phone,
      'address': address,
      'occupation': occupation,
      'payoutStrategy': payoutStrategy,
      'bankCode': bankCode,
      'accountNumber': accountNumber,
      'accountName': accountName,
      'setupStatus': setupStatus,
      'accountStatus': accountStatus,
      'bankName': bankName,
      'kycStatus': kycStatus,
      'assignedProperties': assignedProperties.map((e) => e.toJson()).toList(),
      'memberId': memberId,
      'joinedAt': joinedAt,
      'pendingBankChange': pendingBankChange?.toJson(),
      'bankChangeHistory': bankChangeHistory,
      'status': status,
      'inviteAccepted': inviteAccepted,
    };
  }
}
