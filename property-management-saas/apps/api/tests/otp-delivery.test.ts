import dns from "dns/promises";
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from "vitest";

const DB_HOST = "aws-1-eu-north-1.pooler.supabase.com";
if (
  process.env.DATABASE_URL?.includes(DB_HOST) ||
  process.env.DIRECT_URL?.includes(DB_HOST)
) {
  try {
    const ips = await dns.resolve4(DB_HOST);
    if (ips && ips.length > 0) {
      const dbIp = ips.includes("51.21.18.29") ? "51.21.18.29" : ips[0];
      const directIp = "51.21.189.77";
      if (process.env.DATABASE_URL) {
        process.env.DATABASE_URL = process.env.DATABASE_URL.replace(DB_HOST, dbIp);
      }
      if (process.env.DIRECT_URL) {
        process.env.DIRECT_URL = process.env.DIRECT_URL.replace(DB_HOST, directIp);
      }
    }
  } catch {
    // Fall through if offline
  }
}

import * as mailer from "../src/lib/mailer";
import {
  buildVerificationOtpEmail,
  generateSixDigitOtp,
  hashOtpCode,
  issueAndSendEmailOtp,
  MAX_OTP_ATTEMPTS,
  MemoryOtpStore,
  setOtpStoreForTesting,
  verifyIssuedEmailOtp,
} from "../src/services/otp-service";
import {
  getSpendUsage,
  MemorySpendStore,
  reserveSpend,
  resetRateLimitsForTesting,
  setSpendStoreForTesting,
} from "../src/lib/cost-guard";
import { app } from "../src/app";
import { prisma } from "../src/lib/database";
import { supabaseAdmin, findSupabaseAuthUser } from "../src/lib/supabase";

describe("OTP Delivery & Verification Service", () => {
  let otpStore: MemoryOtpStore;

  beforeEach(() => {
    otpStore = new MemoryOtpStore();
    setOtpStoreForTesting(otpStore);
    setSpendStoreForTesting(new MemorySpendStore());
    resetRateLimitsForTesting();
  });

  afterEach(() => {
    setOtpStoreForTesting(null);
    setSpendStoreForTesting(null);
    resetRateLimitsForTesting();
    vi.restoreAllMocks();
  });

  it("generates strictly 6-digit numeric OTP codes and stores only HMAC-SHA256 digests", () => {
    // Arrange & Act
    const codes = Array.from({ length: 25 }, () => generateSixDigitOtp());
    const sampleCode = codes[0];
    const digest = hashOtpCode("User@Example.com ", "signup", sampleCode);

    // Assert
    for (const code of codes) {
      expect(code).toMatch(/^\d{6}$/);
    }
    expect(digest).toMatch(/^[a-f0-9]{64}$/);
    expect(digest).not.toContain(sampleCode);
    expect(digest).toBe(hashOtpCode("user@example.com", "SIGNUP", sampleCode));
  });

  it("builds branded OTP emails that pass anti-spam sanitization untouched", () => {
    // Arrange
    const email = "ariyoforsolomon@gmail.com";
    const otpCode = "482915";

    // Act
    const built = buildVerificationOtpEmail({
      email,
      otpCode,
      recipientName: "Solomon Ariyofor",
    });
    const sanitized = mailer.sanitizeEmailContentForAntiSpam({
      subject: built.subject,
      content: built.plainText,
      html: built.html,
      to: email,
    });

    // Assert
    expect(sanitized.cleanSubject).toBe("Your PropertyStack Verification Code");
    expect(sanitized.cleanContent).toContain("Verification Code: 482915");
    expect(sanitized.cleanContent).not.toContain("localhost");
    expect(sanitized.cleanContent).not.toContain("supabase.co");
    expect(sanitized.cleanHtml).toContain("482915");
    expect(sanitized.cleanHtml).toContain("#0A192F");
  });

  it("issues an OTP via mailer, verifies it once, and blocks replay attempts", async () => {
    // Arrange
    let capturedPlainText = "";
    const sendSpy = vi
      .spyOn(mailer, "sendEmail")
      .mockImplementation(async (_to, _subj, plainText) => {
        capturedPlainText = plainText;
        return { messageId: "test-msg-1", provider: "relay-smtp" };
      });

    // Act
    await reserveSpend("auth_email");
    await issueAndSendEmailOtp({
      email: "manager@example.com",
      userId: "user-uuid-123",
      recipientName: "Ada Lovelace",
      purpose: "signup",
    });

    const codeMatch = capturedPlainText.match(/Verification Code:\s*(\d{6})/);
    expect(codeMatch).not.toBeNull();
    const extractedCode = codeMatch ? codeMatch[1] : "";

    const firstVerify = await verifyIssuedEmailOtp({
      email: "MANAGER@example.com",
      token: extractedCode,
      purpose: "signup",
    });
    const replayVerify = await verifyIssuedEmailOtp({
      email: "manager@example.com",
      token: extractedCode,
      purpose: "signup",
    });
    const spend = await getSpendUsage();

    // Assert
    expect(sendSpy).toHaveBeenCalledTimes(1);
    expect(firstVerify).toEqual({
      status: "VERIFIED",
      userId: "user-uuid-123",
    });
    expect(replayVerify).toEqual({ status: "NOT_FOUND" });
    expect(spend.channels.auth_email.units).toBe(1);
    expect(spend.channels.email.units).toBe(0);
  });

  it("enforces brute-force lockout after MAX_OTP_ATTEMPTS wrong guesses", async () => {
    // Arrange
    vi.spyOn(mailer, "sendEmail").mockResolvedValue({
      messageId: "test-msg-2",
      provider: "relay-smtp",
    });
    await issueAndSendEmailOtp({
      email: "brute@example.com",
      userId: "user-uuid-456",
      purpose: "signup",
    });

    // Act & Assert: first 4 wrong attempts return INVALID_CODE
    for (let attempt = 1; attempt < MAX_OTP_ATTEMPTS; attempt++) {
      const res = await verifyIssuedEmailOtp({
        email: "brute@example.com",
        token: "000000",
        purpose: "signup",
      });
      expect(res).toEqual({
        status: "INVALID_CODE",
        attemptsRemaining: MAX_OTP_ATTEMPTS - attempt,
      });
    }

    // 5th wrong attempt purges the OTP and returns MAX_ATTEMPTS_EXCEEDED
    const lockedRes = await verifyIssuedEmailOtp({
      email: "brute@example.com",
      token: "000000",
      purpose: "signup",
    });
    expect(lockedRes).toEqual({ status: "MAX_ATTEMPTS_EXCEEDED" });

    // Record is deleted and cannot be guessed further
    const afterPurge = await verifyIssuedEmailOtp({
      email: "brute@example.com",
      token: "000000",
      purpose: "signup",
    });
    expect(afterPurge).toEqual({ status: "NOT_FOUND" });
  });

  it("rejects expired OTP codes and purges the stale record", async () => {
    // Arrange
    await otpStore.upsert({
      email: "expired@example.com",
      purpose: "signup",
      userId: "user-uuid-789",
      otpHash: hashOtpCode("expired@example.com", "signup", "654321"),
      attempts: 0,
      expiresAt: new Date(Date.now() - 1_000),
    });

    // Act
    const outcome = await verifyIssuedEmailOtp({
      email: "expired@example.com",
      token: "654321",
      purpose: "signup",
    });
    const remaining = await otpStore.get("expired@example.com", "signup");

    // Assert
    expect(outcome).toEqual({ status: "EXPIRED" });
    expect(remaining).toBeNull();
  });

  it("cleans up stored OTP and surfaces error if email delivery fails", async () => {
    // Arrange
    vi.spyOn(mailer, "sendEmail").mockRejectedValue(
      new Error("All delivery channels failed"),
    );

    // Act & Assert
    await expect(
      issueAndSendEmailOtp({
        email: "unreachable@example.com",
        userId: "user-uuid-999",
        purpose: "signup",
      }),
    ).rejects.toThrow("All delivery channels failed");

    const stored = await otpStore.get("unreachable@example.com", "signup");
    expect(stored).toBeNull();
  });

  it("paginates findSupabaseAuthUser beyond page 1 when locating existing accounts", async () => {
    // Arrange: Mock page 1 full (200 users without target) and page 2 containing the target landlord email
    const page1Users = Array.from({ length: 200 }, (_, idx) => ({
      id: `user-p1-${idx}`,
      email: `user${idx}@example.com`,
    }));
    const targetUser = {
      id: "user-p2-landlord",
      email: "LandlordPageTwo@Example.com",
    };

    const listSpy = vi
      .spyOn(supabaseAdmin.auth.admin, "listUsers")
      .mockImplementation(async (params) => {
        const page = params?.page ?? 1;
        return {
          data: {
            users: (page === 1 ? page1Users : [targetUser]) as never[],
            aud: "authenticated",
            nextPage: page === 1 ? 2 : null,
            lastPage: 2,
            total: 201,
          },
          error: null,
        };
      });

    // Act
    const found = await findSupabaseAuthUser("landlordpagetwo@example.com");

    // Assert
    expect(listSpy).toHaveBeenCalledTimes(2);
    expect(found?.id).toBe("user-p2-landlord");
  });

  const runLiveAuthE2E = process.env.ALLOW_LIVE_DB_TESTS === "true";
  describe.skipIf(!runLiveAuthE2E)("Fastify Auth Routes End-to-End Orphan Healing & OTP Flow", () => {
    const ts = Date.now();
    const orphanEmail = `test_orphan_otp_${ts}@example.com`;
    const createdSupaIds: string[] = [];

    afterAll(async () => {
      await prisma.user.deleteMany({ where: { email: orphanEmail } }).catch(() => {});
      for (const uid of createdSupaIds) {
        await supabaseAdmin.auth.admin.deleteUser(uid).catch(() => {});
      }
      const { data } = await supabaseAdmin.auth.admin
        .listUsers({ page: 1, perPage: 200 })
        .catch(() => ({ data: null }));
      const leftover = data?.users?.find(
        (u) => u.email?.toLowerCase() === orphanEmail,
      );
      if (leftover) {
        await supabaseAdmin.auth.admin.deleteUser(leftover.id).catch(() => {});
      }
    });

    it("heals an orphaned confirmed Supabase Auth record on /register, resends OTP, verifies via /verify-otp, and logs in with password", async () => {
      // Arrange: Simulate an orphaned confirmed TENANT account in Supabase Auth with 0 Prisma records
      const { data: orphanCreated, error: seedErr } =
        await supabaseAdmin.auth.admin.createUser({
          email: orphanEmail,
          password: "OldStalePassword99!",
          email_confirm: true,
          user_metadata: {
            name: "Stale Orphan Tenant",
            role: "TENANT",
            mustChangePassword: true,
          },
        });
      expect(seedErr).toBeNull();
      if (orphanCreated?.user?.id) {
        createdSupaIds.push(orphanCreated.user.id);
      }

      const dispatchedBodies: string[] = [];
      vi.spyOn(mailer, "sendEmail").mockImplementation(
        async (_to, _subject, plainText) => {
          dispatchedBodies.push(plainText);
          return { messageId: `e2e-otp-${dispatchedBodies.length}`, provider: "relay-smtp" };
        },
      );

      const newPassword = "FreshManagerPass2026!";

      // Act 1: POST /api/auth/register heals the orphan and sends 6-digit OTP via mailer
      const regRes = await app.inject({
        method: "POST",
        url: "/api/auth/register",
        payload: {
          name: "Unique Manager E2E Alpha",
          email: orphanEmail,
          password: newPassword,
        },
      });
      expect(regRes.statusCode).toBe(200);
      expect(dispatchedBodies.length).toBe(1);

      // Act 2: POST /api/auth/resend-otp issues a fresh 6-digit OTP without corrupting password
      const resendRes = await app.inject({
        method: "POST",
        url: "/api/auth/resend-otp",
        payload: {
          email: orphanEmail,
          type: "signup",
        },
      });
      expect(resendRes.statusCode).toBe(200);
      expect(dispatchedBodies.length).toBe(2);

      const latestOtpMatch = dispatchedBodies[1].match(
        /Verification Code:\s*(\d{6})/,
      );
      expect(latestOtpMatch).not.toBeNull();
      const latestOtp = latestOtpMatch ? latestOtpMatch[1] : "";

      // Act 3: POST /api/auth/verify-otp confirms user, creates Prisma PROPERTY_MANAGER, and mints session
      const verifyRes = await app.inject({
        method: "POST",
        url: "/api/auth/verify-otp",
        payload: {
          email: orphanEmail,
          token: latestOtp,
          type: "signup",
        },
      });
      expect(verifyRes.statusCode).toBe(200);
      const verifyJson = JSON.parse(verifyRes.body) as {
        success: boolean;
        user: { id: string; role: string; email: string };
        access_token?: string;
      };
      expect(verifyJson.success).toBe(true);
      expect(verifyJson.user.role).toBe("PROPERTY_MANAGER");
      expect(verifyJson.access_token).toBeTruthy();
      createdSupaIds.push(verifyJson.user.id);

      // Act 4: POST /api/auth/login succeeds with the new manager password
      const loginRes = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: {
          email: orphanEmail,
          password: newPassword,
          client: "web",
        },
      });
      expect(loginRes.statusCode).toBe(200);
    }, 30_000);
  });
});
