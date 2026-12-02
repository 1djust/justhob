/// Maps Nigerian bank codes (CBN codes) to their bank names.
class NigerianBanks {
  static const Map<String, String> _bankMap = {
    '044': 'Access Bank',
    '023': 'Citibank Nigeria',
    '063': 'Diamond Bank', // Now Access Bank
    '050': 'Ecobank Nigeria',
    '084': 'Enterprise Bank',
    '070': 'Fidelity Bank',
    '011': 'First Bank of Nigeria',
    '214': 'First City Monument Bank',
    '058': 'Guaranty Trust Bank',
    '030': 'Heritage Bank',
    '301': 'Jaiz Bank',
    '082': 'Keystone Bank',
    '526': 'Parallex Bank',
    '076': 'Polaris Bank',
    '101': 'Providus Bank',
    '221': 'Stanbic IBTC Bank',
    '068': 'Standard Chartered Bank',
    '232': 'Sterling Bank',
    '100': 'Suntrust Bank',
    '032': 'Union Bank of Nigeria',
    '033': 'United Bank for Africa',
    '215': 'Unity Bank',
    '212': 'Wema Bank',
    '035': 'ALAT by WEMA',
    '057': 'Zenith Bank',
    '999': 'NIP Virtual Bank',
    '304': 'Stanbic Mobile',
    '327': 'OPay',
    '323': 'Moniepoint',
    '305': 'Paycom (PalmPay)',
    '090110': 'VFD Microfinance Bank',
    '090267': 'Kuda Microfinance Bank',
    '100025': 'Kuda',
    '50211': 'Kuda',
    '999992': 'OPay (PayCom)',
    '50515': 'Moniepoint Microfinance Bank',
    '999991': 'PalmPay',
    '565': 'Carbon',
    '51318': 'FairMoney Microfinance Bank',
  };

  static const Map<String, String> _bankAliases = {
    'opay': '999992',
    'paycom': '999992',
    'moniepoint': '50515',
    'palmpay': '999991',
    'kuda': '50211',
    'gtb': '058',
    'gtbank': '058',
    'uba': '033',
    'fcmb': '214',
    'zenith': '057',
    'access': '044',
    'first bank': '011',
    'wema': '212',
    'alat': '035',
    'sterling': '232',
    'union': '032',
    'ecobank': '050',
    'stanbic': '221',
    'fidelity': '070',
    'polaris': '076',
    'keystone': '082',
  };

  /// Map of bank code to bank name
  static Map<String, String> get bankMap => _bankMap;

  /// Resolves legacy text values (e.g. "opay") to standard CBN bank codes.
  static String? normalizeBankCode(String? raw) {
    if (raw == null || raw.trim().isEmpty) return null;
    final trimmed = raw.trim();
    if (_bankMap.containsKey(trimmed)) return trimmed;
    final lower = trimmed.toLowerCase();
    if (_bankAliases.containsKey(lower)) return _bankAliases[lower];
    for (final entry in _bankMap.entries) {
      if (entry.value.toLowerCase().contains(lower)) {
        return entry.key;
      }
    }
    return trimmed;
  }

  /// Returns the bank name for a given code, or the code itself if not found.
  static String getBankName(String? code) {
    if (code == null || code.isEmpty) return 'N/A';
    final normalized = normalizeBankCode(code);
    if (normalized != null && _bankMap.containsKey(normalized)) {
      return _bankMap[normalized]!;
    }
    return _bankMap[code] ?? code;
  }
}
