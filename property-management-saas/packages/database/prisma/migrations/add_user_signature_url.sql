-- Additive migration: store reusable witness signature URL on User
ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS "signatureUrl" TEXT;
