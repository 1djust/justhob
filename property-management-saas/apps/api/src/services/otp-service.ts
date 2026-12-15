import { createHmac, randomInt, timingSafeEqual } from "crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/database";
import { sendEmail } from "../lib/mailer";
import { renderEmailLayout, escapeHtml } from "../lib/email-template";

export const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const MAX_OTP_ATTEMPTS = 5;

export interface StoredOtpRecord {
  email: string;
  purpose: string;
  userId: string;
  otpHash: string;
  attempts: number;
  expiresAt: Date;
}

export interface OtpStore {
  upsert(record: StoredOtpRecord): Promise<void>;
  get(email: string, purpose: string): Promise<StoredOtpRecord | null>;
  incrementAttempts(email: string, purpose: string): Promise<number>;
  delete(email: string, purpose: string): Promise<void>;
}

export type OtpVerificationOutcome =
  | { status: "VERIFIED"; userId: string }
  | { status: "INVALID_CODE"; attemptsRemaining: number }
  | { status: "EXPIRED" }
  | { status: "MAX_ATTEMPTS_EXCEEDED" }
  | { status: "NOT_FOUND" };

function getPublicFrontendUrl(): string {
  const configured = process.env.FRONTEND_URL?.trim();
  if (
    configured &&
    !configured.includes("localhost") &&
    !configured.includes("127.0.0.1")
  ) {
    return configured.replace(/\/$/, "");
  }
  return "https://propertystack.vercel.app";
}

function getOtpHmacSecret(): string {
  const secret = (
    process.env.COOKIE_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.ADMIN_SECURITY_KEY ||
    ""
  ).trim();

  if (!secret && process.env.NODE_ENV === "production") {
    throw new Error("OTP HMAC secret is not configured in production.");
  }

  return secret || "dev-only-otp-hmac-secret";
}

export function generateSixDigitOtp(): string {
  return String(randomInt(100_000, 1_000_000));
}

export function hashOtpCode(
  email: string,
  purpose: string,
  code: string,
): string {
  const normalizedEmail = email.toLowerCase().trim();
  const normalizedPurpose = purpose.toLowerCase().trim();
  const normalizedCode = code.trim();
  return createHmac("sha256", getOtpHmacSecret())
    .update(`${normalizedEmail}|${normalizedPurpose}|${normalizedCode}`)
    .digest("hex");
}

function isConstantTimeMatch(expectedHex: string, candidateHex: string): boolean {
  const a = Buffer.from(expectedHex, "utf8");
  const b = Buffer.from(candidateHex, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

let ensuredOtpTablePromise: Promise<void> | null = null;

export function ensureEmailVerificationOtpTable(): Promise<void> {
  if (!ensuredOtpTablePromise) {
    ensuredOtpTablePromise = (async (): Promise<void> => {
      try {
        if (typeof prisma.$executeRawUnsafe !== "function") {
          return;
        }
        await prisma.$executeRawUnsafe(
          `CREATE TABLE IF NOT EXISTS "EmailVerificationOtp" ("email" TEXT NOT NULL, "purpose" TEXT NOT NULL, "userId" TEXT NOT NULL, "otpHash" TEXT NOT NULL, "attempts" INTEGER NOT NULL DEFAULT 0, "expiresAt" TIMESTAMP(3) NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY ("email", "purpose"))`,
        );
        await prisma.$executeRawUnsafe(
          `ALTER TABLE "EmailVerificationOtp" ENABLE ROW LEVEL SECURITY`,
        );
      } catch (err: unknown) {
        ensuredOtpTablePromise = null;
        throw err;
      }
    })();
  }
  return ensuredOtpTablePromise;
}

interface RawOtpRow {
  email: string;
  purpose: string;
  userId: string;
  otpHash: string;
  attempts: number | bigint;
  expiresAt: Date | string;
}

export class PostgresOtpStore implements OtpStore {
  public async upsert(record: StoredOtpRecord): Promise<void> {
    await ensureEmailVerificationOtpTable();
    await prisma.$executeRaw(
      Prisma.sql`
        INSERT INTO "EmailVerificationOtp" ("email", "purpose", "userId", "otpHash", "attempts", "expiresAt", "createdAt")
        VALUES (${record.email}, ${record.purpose}, ${record.userId}, ${record.otpHash}, 0, ${record.expiresAt}, NOW())
        ON CONFLICT ("email", "purpose") DO UPDATE SET
          "userId" = EXCLUDED."userId",
          "otpHash" = EXCLUDED."otpHash",
          "attempts" = 0,
          "expiresAt" = EXCLUDED."expiresAt",
          "createdAt" = NOW()
      `,
    );
  }

  public async get(
    email: string,
    purpose: string,
  ): Promise<StoredOtpRecord | null> {
    await ensureEmailVerificationOtpTable();
    const rows = await prisma.$queryRaw<RawOtpRow[]>(
      Prisma.sql`
        SELECT "email", "purpose", "userId", "otpHash", "attempts", "expiresAt"
        FROM "EmailVerificationOtp"
        WHERE "email" = ${email} AND "purpose" = ${purpose}
        LIMIT 1
      `,
    );
    if (rows.length === 0) {
      return null;
    }
    const row = rows[0];
    return {
      email: row.email,
      purpose: row.purpose,
      userId: row.userId,
      otpHash: row.otpHash,
      attempts: Number(row.attempts),
      expiresAt:
        row.expiresAt instanceof Date ? row.expiresAt : new Date(row.expiresAt),
    };
  }

  public async incrementAttempts(
    email: string,
    purpose: string,
  ): Promise<number> {
    await ensureEmailVerificationOtpTable();
    const rows = await prisma.$queryRaw<Array<{ attempts: number | bigint }>>(
      Prisma.sql`
        UPDATE "EmailVerificationOtp"
        SET "attempts" = "attempts" + 1
        WHERE "email" = ${email} AND "purpose" = ${purpose}
        RETURNING "attempts"
      `,
    );
    return rows.length > 0 ? Number(rows[0].attempts) : MAX_OTP_ATTEMPTS;
  }

  public async delete(email: string, purpose: string): Promise<void> {
    await ensureEmailVerificationOtpTable();
    await prisma.$executeRaw(
      Prisma.sql`
        DELETE FROM "EmailVerificationOtp"
        WHERE "email" = ${email} AND "purpose" = ${purpose}
      `,
    );
  }
}

export class MemoryOtpStore implements OtpStore {
  private readonly records = new Map<string, StoredOtpRecord>();

  private key(email: string, purpose: string): string {
    return `${email}|${purpose}`;
  }

  public async upsert(record: StoredOtpRecord): Promise<void> {
    this.records.set(this.key(record.email, record.purpose), {
      ...record,
      attempts: 0,
    });
  }

  public async get(
    email: string,
    purpose: string,
  ): Promise<StoredOtpRecord | null> {
    const found = this.records.get(this.key(email, purpose));
    return found ? { ...found } : null;
  }

  public async incrementAttempts(
    email: string,
    purpose: string,
  ): Promise<number> {
    const k = this.key(email, purpose);
    const found = this.records.get(k);
    if (!found) {
      return MAX_OTP_ATTEMPTS;
    }
    found.attempts += 1;
    return found.attempts;
  }

  public async delete(email: string, purpose: string): Promise<void> {
    this.records.delete(this.key(email, purpose));
  }
}

const defaultPostgresOtpStore = new PostgresOtpStore();
let testingOtpStore: OtpStore | null = null;

export function setOtpStoreForTesting(store: OtpStore | null): void {
  testingOtpStore = store;
}

function getActiveOtpStore(): OtpStore {
  return testingOtpStore ?? defaultPostgresOtpStore;
}

export function buildVerificationOtpEmail(params: {
  email: string;
  otpCode: string;
  recipientName?: string | null;
}): { subject: string; plainText: string; html: string } {
  const { email, otpCode, recipientName } = params;
  const firstName = recipientName?.trim()
    ? recipientName.trim().split(/\s+/)[0]
    : "there";
  const publicBaseUrl = getPublicFrontendUrl();
  const verifyPageUrl = `${publicBaseUrl}/register?step=otp&email=${encodeURIComponent(email)}`;
  const subject = "Your PropertyStack Verification Code";

  const bodyHtml = `
    <h2 style="margin: 0 0 16px 0; color: #0f172a; font-size: 20px; font-weight: 700;">
      Verify your email address
    </h2>
    <p style="margin: 0 0 16px 0; font-size: 15px; line-height: 1.6; color: #334155;">
      Hi <strong>${escapeHtml(firstName)}</strong>,
    </p>
    <p style="margin: 0 0 24px 0; font-size: 15px; line-height: 1.6; color: #475569;">
      Enter the 6-digit verification code below on PropertyStack to confirm your email address and finish setting up your account:
    </p>
    <div style="background-color: #f8fafc; border: 1px solid #cbd5e1; border-radius: 10px; padding: 22px 20px; margin: 0 0 24px 0; text-align: center;">
      <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 1.2px; color: #64748b; margin-bottom: 8px;">
        Verification Code
      </div>
      <div style="font-family: 'Courier New', Courier, monospace; font-size: 32px; font-weight: 700; letter-spacing: 8px; color: #0f172a;">
        ${escapeHtml(otpCode)}
      </div>
      <div style="font-size: 12px; color: #64748b; margin-top: 10px;">
        Expires in 10 minutes
      </div>
    </div>
    <p style="margin: 0 0 20px 0; font-size: 13px; line-height: 1.6; color: #64748b;">
      Need to reopen the verification screen? <a href="${verifyPageUrl}" style="color: #0066FF; font-weight: 600; text-decoration: none;">Return to verification page</a>.
    </p>
    <p style="margin: 0; font-size: 13px; line-height: 1.5; color: #94a3b8;">
      If you did not request this verification code, you can safely ignore this email.
    </p>
  `;

  const html = renderEmailLayout({
    title: subject,
    badge: "EMAIL VERIFICATION",
    bodyHtml,
    recipientEmail: email,
    preheader: `${otpCode} is your PropertyStack 6-digit verification code (valid for 10 minutes).`,
  });

  const plainText = [
    `Hi ${firstName},`,
    "",
    "Use the 6-digit verification code below to confirm your email address on PropertyStack:",
    "",
    `Verification Code: ${otpCode}`,
    "Expires in: 10 minutes",
    "",
    `Verification screen: ${verifyPageUrl}`,
    "",
    "If you did not request this code, you can safely ignore this email.",
    "",
    "Best regards,",
    "The PropertyStack Team",
  ].join("\n");

  return { subject, plainText, html };
}

export async function issueAndSendEmailOtp(params: {
  email: string;
  userId: string;
  recipientName?: string | null;
  purpose?: string;
}): Promise<{ expiresAt: Date }> {
  const cleanEmail = params.email.toLowerCase().trim();
  const cleanPurpose = (params.purpose || "signup").toLowerCase().trim();
  const otpCode = generateSixDigitOtp();
  const otpHash = hashOtpCode(cleanEmail, cleanPurpose, otpCode);
  const expiresAt = new Date(Date.now() + OTP_TTL_MS);

  const store = getActiveOtpStore();
  await store.upsert({
    email: cleanEmail,
    purpose: cleanPurpose,
    userId: params.userId,
    otpHash,
    attempts: 0,
    expiresAt,
  });

  const { subject, plainText, html } = buildVerificationOtpEmail({
    email: cleanEmail,
    otpCode,
    recipientName: params.recipientName,
  });

  try {
    await sendEmail(cleanEmail, subject, plainText, html, undefined, {
      category: "auth_email",
      skipSpendReservation: true,
    });
  } catch (deliveryErr: unknown) {
    await store.delete(cleanEmail, cleanPurpose).catch(() => {});
    throw deliveryErr;
  }

  return { expiresAt };
}

export async function verifyIssuedEmailOtp(params: {
  email: string;
  token: string;
  purpose?: string;
}): Promise<OtpVerificationOutcome> {
  const cleanEmail = params.email.toLowerCase().trim();
  const cleanPurpose = (params.purpose || "signup").toLowerCase().trim();
  const cleanToken = params.token.trim();

  const store = getActiveOtpStore();
  const record = await store.get(cleanEmail, cleanPurpose);

  if (!record) {
    return { status: "NOT_FOUND" };
  }

  if (record.expiresAt.getTime() <= Date.now()) {
    await store.delete(cleanEmail, cleanPurpose).catch(() => {});
    return { status: "EXPIRED" };
  }

  if (record.attempts >= MAX_OTP_ATTEMPTS) {
    await store.delete(cleanEmail, cleanPurpose).catch(() => {});
    return { status: "MAX_ATTEMPTS_EXCEEDED" };
  }

  const candidateHash = hashOtpCode(cleanEmail, cleanPurpose, cleanToken);
  if (isConstantTimeMatch(record.otpHash, candidateHash)) {
    await store.delete(cleanEmail, cleanPurpose);
    return { status: "VERIFIED", userId: record.userId };
  }

  const nextAttempts = await store.incrementAttempts(cleanEmail, cleanPurpose);
  if (nextAttempts >= MAX_OTP_ATTEMPTS) {
    await store.delete(cleanEmail, cleanPurpose).catch(() => {});
    return { status: "MAX_ATTEMPTS_EXCEEDED" };
  }

  return {
    status: "INVALID_CODE",
    attemptsRemaining: Math.max(0, MAX_OTP_ATTEMPTS - nextAttempts),
  };
}

export async function sendPasswordResetEmail(params: {
  email: string;
  tokenHash: string;
  recipientName?: string | null;
}): Promise<void> {
  const cleanEmail = params.email.toLowerCase().trim();
  const firstName = params.recipientName?.trim()
    ? params.recipientName.trim().split(/\s+/)[0]
    : "there";
  const publicBaseUrl = getPublicFrontendUrl();
  const resetUrl = `${publicBaseUrl}/reset-password?token_hash=${encodeURIComponent(params.tokenHash)}&type=recovery`;
  const subject = "Reset Your PropertyStack Password";

  const bodyHtml = `
    <h2 style="margin: 0 0 16px 0; color: #0f172a; font-size: 20px; font-weight: 700;">
      Password Reset Request
    </h2>
    <p style="margin: 0 0 16px 0; font-size: 15px; line-height: 1.6; color: #334155;">
      Hi <strong>${escapeHtml(firstName)}</strong>,
    </p>
    <p style="margin: 0 0 24px 0; font-size: 15px; line-height: 1.6; color: #475569;">
      We received a request to reset the password for your PropertyStack account. Click the button below to choose a new password:
    </p>
    <div style="margin: 0 0 24px 0; text-align: center;">
      <a href="${resetUrl}" target="_blank" style="display: inline-block; background-color: #0066FF; color: #ffffff; text-decoration: none; font-size: 15px; font-weight: 600; padding: 12px 28px; border-radius: 8px;">
        Reset Password
      </a>
    </div>
    <p style="margin: 0 0 16px 0; font-size: 13px; line-height: 1.6; color: #64748b;">
      Or copy and paste this URL into your browser:<br/>
      <a href="${resetUrl}" style="color: #0066FF; word-break: break-all;">${resetUrl}</a>
    </p>
    <p style="margin: 0; font-size: 13px; line-height: 1.5; color: #94a3b8;">
      If you did not request a password reset, no changes have been made to your account and you can safely ignore this email.
    </p>
  `;

  const html = renderEmailLayout({
    title: subject,
    badge: "ACCOUNT SECURITY",
    bodyHtml,
    recipientEmail: cleanEmail,
    preheader: "Reset your PropertyStack account password.",
  });

  const plainText = [
    `Hi ${firstName},`,
    "",
    "We received a request to reset the password for your PropertyStack account.",
    "",
    `Reset your password here: ${resetUrl}`,
    "",
    "If you did not request a password reset, you can safely ignore this email.",
    "",
    "Best regards,",
    "The PropertyStack Team",
  ].join("\n");

  await sendEmail(cleanEmail, subject, plainText, html, undefined, {
    category: "auth_email",
    skipSpendReservation: true,
  });
}
