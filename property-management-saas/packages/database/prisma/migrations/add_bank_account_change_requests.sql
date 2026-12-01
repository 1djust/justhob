-- Additive migration: Dual-control bank account change approval requests (Manager proposes -> Landlord approves/rejects)
CREATE TABLE IF NOT EXISTS public."BankAccountChangeRequest" (
  "id" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "landlordId" TEXT NOT NULL,
  "requestedById" TEXT NOT NULL,
  "currentBankCode" TEXT,
  "currentAccountNumber" TEXT,
  "currentAccountName" TEXT,
  "proposedBankCode" TEXT NOT NULL,
  "proposedAccountNumber" TEXT NOT NULL,
  "proposedAccountName" TEXT NOT NULL,
  "reason" TEXT,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "rejectionReason" TEXT,
  "respondedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BankAccountChangeRequest_pkey" PRIMARY KEY ("id")
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'BankAccountChangeRequest_workspaceId_fkey'
  ) THEN
    ALTER TABLE public."BankAccountChangeRequest"
      ADD CONSTRAINT "BankAccountChangeRequest_workspaceId_fkey"
      FOREIGN KEY ("workspaceId") REFERENCES public."Workspace"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'BankAccountChangeRequest_landlordId_fkey'
  ) THEN
    ALTER TABLE public."BankAccountChangeRequest"
      ADD CONSTRAINT "BankAccountChangeRequest_landlordId_fkey"
      FOREIGN KEY ("landlordId") REFERENCES public."User"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'BankAccountChangeRequest_requestedById_fkey'
  ) THEN
    ALTER TABLE public."BankAccountChangeRequest"
      ADD CONSTRAINT "BankAccountChangeRequest_requestedById_fkey"
      FOREIGN KEY ("requestedById") REFERENCES public."User"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "BankAccountChangeRequest_workspaceId_idx"
  ON public."BankAccountChangeRequest"("workspaceId");
CREATE INDEX IF NOT EXISTS "BankAccountChangeRequest_landlordId_idx"
  ON public."BankAccountChangeRequest"("landlordId");
CREATE INDEX IF NOT EXISTS "BankAccountChangeRequest_status_idx"
  ON public."BankAccountChangeRequest"("status");
