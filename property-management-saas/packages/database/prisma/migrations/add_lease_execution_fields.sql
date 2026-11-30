-- Additive migration: sequential landlord -> tenant signing & final executed PDF URL
ALTER TYPE "LeaseStatus" ADD VALUE IF NOT EXISTS 'PENDING_LANDLORD_SIGNATURE';

ALTER TABLE "Lease"
  ADD COLUMN IF NOT EXISTS "landlordSignatureUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "landlordSignedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "tenantSignedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "executedDocUrl" TEXT;
