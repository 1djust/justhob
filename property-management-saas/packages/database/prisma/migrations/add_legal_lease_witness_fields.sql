-- Additive migration: store manager/witness house address and uploaded signature image URL on LegalLeaseRequest
ALTER TABLE "LegalLeaseRequest"
  ADD COLUMN IF NOT EXISTS "managerAddress" TEXT,
  ADD COLUMN IF NOT EXISTS "managerSignatureUrl" TEXT;
