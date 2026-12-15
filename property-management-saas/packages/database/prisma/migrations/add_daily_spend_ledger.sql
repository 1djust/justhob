-- Daily outbound spend & unit cap ledger (Email, Security Alerts, Auth Email, OpenAI, Paystack)
CREATE TABLE IF NOT EXISTS "DailySpendLedger" (
  "day" DATE NOT NULL,
  "channel" TEXT NOT NULL,
  "units" INTEGER NOT NULL DEFAULT 0,
  "costMicros" BIGINT NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("day", "channel")
);

ALTER TABLE "DailySpendLedger" ENABLE ROW LEVEL SECURITY;
