-- Idempotent migration for lease expiry lifecycle, holdover tracking,
-- landlord renewal approval gate, and milestone reminder deduplication.

ALTER TABLE "Workspace"
  ADD COLUMN IF NOT EXISTS "requireLandlordRenewalApproval" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "Lease"
  ADD COLUMN IF NOT EXISTS "renewedToLeaseId" TEXT;

CREATE INDEX IF NOT EXISTS "Lease_endDate_idx" ON "Lease"("endDate");

ALTER TABLE "LeaseRenewalOffer"
  ADD COLUMN IF NOT EXISTS "proposedById" TEXT,
  ADD COLUMN IF NOT EXISTS "landlordApprovedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "landlordApprovedById" TEXT,
  ADD COLUMN IF NOT EXISTS "landlordRejectionReason" TEXT;

CREATE TABLE IF NOT EXISTS "LeaseExpiryReminder" (
  "id" TEXT NOT NULL,
  "leaseId" TEXT NOT NULL,
  "milestone" TEXT NOT NULL,
  "recipientUserId" TEXT NOT NULL,
  "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LeaseExpiryReminder_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LeaseExpiryReminder_leaseId_fkey"
    FOREIGN KEY ("leaseId") REFERENCES "Lease"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "LeaseExpiryReminder_leaseId_milestone_recipientUserId_key"
  ON "LeaseExpiryReminder"("leaseId", "milestone", "recipientUserId");

CREATE INDEX IF NOT EXISTS "LeaseExpiryReminder_leaseId_idx"
  ON "LeaseExpiryReminder"("leaseId");
