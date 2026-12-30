import { prisma } from "./database";

let ensuredPromise: Promise<void> | null = null;

export function ensureLeaseExpirySchema(): Promise<void> {
  if (!ensuredPromise) {
    ensuredPromise = (async (): Promise<void> => {
      try {
        if (typeof prisma.$executeRawUnsafe !== "function") {
          return;
        }
        await prisma.$executeRawUnsafe(
          `ALTER TABLE "Workspace" ADD COLUMN IF NOT EXISTS "requireLandlordRenewalApproval" BOOLEAN NOT NULL DEFAULT true`,
        );
        await prisma.$executeRawUnsafe(
          `ALTER TABLE "Lease" ADD COLUMN IF NOT EXISTS "renewedToLeaseId" TEXT`,
        );
        await prisma.$executeRawUnsafe(
          `CREATE INDEX IF NOT EXISTS "Lease_endDate_idx" ON "Lease"("endDate")`,
        );
        await prisma.$executeRawUnsafe(
          `ALTER TABLE "LeaseRenewalOffer" ADD COLUMN IF NOT EXISTS "proposedById" TEXT`,
        );
        await prisma.$executeRawUnsafe(
          `ALTER TABLE "LeaseRenewalOffer" ADD COLUMN IF NOT EXISTS "landlordApprovedAt" TIMESTAMP(3)`,
        );
        await prisma.$executeRawUnsafe(
          `ALTER TABLE "LeaseRenewalOffer" ADD COLUMN IF NOT EXISTS "landlordApprovedById" TEXT`,
        );
        await prisma.$executeRawUnsafe(
          `ALTER TABLE "LeaseRenewalOffer" ADD COLUMN IF NOT EXISTS "landlordRejectionReason" TEXT`,
        );
        await prisma.$executeRawUnsafe(
          `CREATE TABLE IF NOT EXISTS "LeaseExpiryReminder" (
            "id" TEXT NOT NULL,
            "leaseId" TEXT NOT NULL,
            "milestone" TEXT NOT NULL,
            "recipientUserId" TEXT NOT NULL,
            "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
            CONSTRAINT "LeaseExpiryReminder_pkey" PRIMARY KEY ("id"),
            CONSTRAINT "LeaseExpiryReminder_leaseId_fkey"
              FOREIGN KEY ("leaseId") REFERENCES "Lease"("id") ON DELETE CASCADE ON UPDATE CASCADE
          )`,
        );
        await prisma.$executeRawUnsafe(
          `CREATE UNIQUE INDEX IF NOT EXISTS "LeaseExpiryReminder_leaseId_milestone_recipientUserId_key"
            ON "LeaseExpiryReminder"("leaseId", "milestone", "recipientUserId")`,
        );
        await prisma.$executeRawUnsafe(
          `CREATE INDEX IF NOT EXISTS "LeaseExpiryReminder_leaseId_idx" ON "LeaseExpiryReminder"("leaseId")`,
        );
      } catch (err: unknown) {
        ensuredPromise = null;
        console.warn(
          "[LeaseExpirySchema] Non-fatal notice while ensuring lease expiry schema:",
          err,
        );
      }
    })();
  }
  return ensuredPromise;
}
