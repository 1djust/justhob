import crypto from "crypto";

const REMITA_BASE_URL = process.env.REMITA_BASE_URL || "";
const MERCHANT_ID = process.env.REMITA_MERCHANT_ID || "";
const SERVICE_TYPE_ID = process.env.REMITA_SERVICE_TYPE_ID || "";
const API_KEY = process.env.REMITA_API_KEY || "";

function isRemitaConfigured(): boolean {
  return Boolean(REMITA_BASE_URL && MERCHANT_ID && SERVICE_TYPE_ID && API_KEY);
}

export class RemitaService {
  /**
   * Generates a split payment RRR for rent collection.
   * Splits money between the SaaS platform (you) and the Landlord.
   */
  static async generateSplitRRR({
    orderId,
    amount,
    payerName,
    payerEmail,
    payerPhone,
    description,
    landlordBankCode,
    landlordAccountNumber,
    platformFeePercentage = 2.0, // 2% platform fee
  }: {
    orderId: string;
    amount: number;
    payerName: string;
    payerEmail: string;
    payerPhone: string;
    description: string;
    landlordBankCode: string;
    landlordAccountNumber: string;
    platformFeePercentage?: number;
  }) {
    if (!isRemitaConfigured()) {
      throw new Error("Remita payment gateway is not configured.");
    }
    throw new Error("Remita Service is currently disabled.");
  }

  /**
   * Verifies the status of an RRR to confirm payment success.
   */
  static async verifyTransaction(rrr: string) {
    // Commented out
    return false;
  }
}
