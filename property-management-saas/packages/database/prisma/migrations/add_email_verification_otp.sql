-- Persistent HMAC-hashed 6-digit email verification OTP store (RLS enabled)
CREATE TABLE IF NOT EXISTS "EmailVerificationOtp" (
  "email" TEXT NOT NULL,
  "purpose" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "otpHash" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("email", "purpose")
);

ALTER TABLE "EmailVerificationOtp" ENABLE ROW LEVEL SECURITY;
