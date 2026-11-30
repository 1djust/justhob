-- Additive migration: store address and occupation on User and LegalLeaseRequest
ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS "address" TEXT,
  ADD COLUMN IF NOT EXISTS "occupation" TEXT;

ALTER TABLE "LegalLeaseRequest"
  ADD COLUMN IF NOT EXISTS "landlordOccupation" TEXT,
  ADD COLUMN IF NOT EXISTS "managerOccupation" TEXT;
