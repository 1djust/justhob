export interface BankOption {
  code: string;
  name: string;
}

export interface RentCollectionAccount {
  bankCode?: string | null;
  accountNumber?: string | null;
  accountName?: string | null;
}

export const NIGERIAN_BANKS: BankOption[] = [
  { code: "044", name: "Access Bank" },
  { code: "058", name: "Guaranty Trust Bank (GTB)" },
  { code: "033", name: "United Bank for Africa (UBA)" },
  { code: "032", name: "Union Bank" },
  { code: "057", name: "Zenith Bank" },
  { code: "214", name: "First City Monument Bank (FCMB)" },
  { code: "011", name: "First Bank of Nigeria" },
  { code: "215", name: "Unity Bank" },
  { code: "232", name: "Sterling Bank" },
  { code: "050", name: "Ecobank Nigeria" },
  { code: "030", name: "Heritage Bank" },
  { code: "082", name: "Keystone Bank" },
  { code: "076", name: "Polaris Bank" },
  { code: "221", name: "Stanbic IBTC Bank" },
  { code: "212", name: "Wema Bank" },
  { code: "035", name: "ALAT by WEMA" },
  { code: "068", name: "Standard Chartered Bank" },
  { code: "999992", name: "OPay (PayCom)" },
  { code: "50515", name: "Moniepoint Microfinance Bank" },
  { code: "999991", name: "PalmPay" },
  { code: "50211", name: "Kuda Microfinance Bank" },
  { code: "565", name: "Carbon" },
  { code: "090110", name: "VFD Microfinance Bank" },
  { code: "51318", name: "FairMoney Microfinance Bank" },
];

const BANK_ALIASES: Record<string, string> = {
  opay: "999992",
  paycom: "999992",
  moniepoint: "50515",
  palmpay: "999991",
  kuda: "50211",
  gtb: "058",
  gtbank: "058",
  uba: "033",
  zenith: "057",
  access: "044",
  fcmb: "214",
  "first bank": "011",
  wema: "212",
  alat: "035",
  sterling: "232",
  union: "032",
  ecobank: "050",
  stanbic: "221",
  polaris: "076",
  keystone: "082",
};

/**
 * Normalizes legacy bank codes or names (e.g. "opay") to canonical CBN codes.
 */
export function normalizeBankCode(raw?: string | null): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (NIGERIAN_BANKS.some((b) => b.code === trimmed)) return trimmed;
  const lower = trimmed.toLowerCase();
  if (BANK_ALIASES[lower]) return BANK_ALIASES[lower];
  const byName = NIGERIAN_BANKS.find((b) =>
    b.name.toLowerCase().includes(lower),
  );
  return byName ? byName.code : trimmed;
}

/**
 * Resolves a CBN bank code or legacy bank identifier into a human-readable bank name.
 */
export function resolveBankName(code?: string | null): string {
  if (!code) return "Bank";
  const normalized = normalizeBankCode(code);
  const match = NIGERIAN_BANKS.find((b) => b.code === normalized);
  return match ? match.name : code;
}
