-- Additive migration: track requesting manager and bank payment reference on LegalLeaseRequest
ALTER TABLE "LegalLeaseRequest"
  ADD COLUMN IF NOT EXISTS "requestedById" TEXT,
  ADD COLUMN IF NOT EXISTS "paymentReference" TEXT,
  ADD COLUMN IF NOT EXISTS "peculiarClauses" TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'LegalLeaseRequest_requestedById_fkey'
  ) THEN
    ALTER TABLE "LegalLeaseRequest"
      ADD CONSTRAINT "LegalLeaseRequest_requestedById_fkey"
      FOREIGN KEY ("requestedById") REFERENCES "User"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "LegalLeaseRequest_requestedById_idx"
  ON "LegalLeaseRequest"("requestedById");
