import { Prisma } from "@prisma/client";
import { prisma } from "./database";

export type BillingCycle = "MONTHLY" | "YEARLY";
export type PaidSubscriptionPlan = "PRO" | "ENTERPRISE";

let ensuredPromise: Promise<void> | null = null;

export function ensureUpgradeRequestBillingColumns(): Promise<void> {
  if (!ensuredPromise) {
    ensuredPromise = (async (): Promise<void> => {
      try {
        if (typeof prisma.$executeRawUnsafe !== "function") {
          return;
        }
        await prisma.$executeRawUnsafe(
          `ALTER TABLE "UpgradeRequest" ADD COLUMN IF NOT EXISTS "billingCycle" TEXT NOT NULL DEFAULT 'YEARLY'`,
        );
        await prisma.$executeRawUnsafe(
          `ALTER TABLE "UpgradeRequest" ADD COLUMN IF NOT EXISTS "amount" INTEGER`,
        );
        await prisma.$executeRawUnsafe(
          `ALTER TABLE "UpgradeRequest" ADD COLUMN IF NOT EXISTS "dismissedAt" TIMESTAMP(3)`,
        );
      } catch (err: unknown) {
        console.warn(
          "[UpgradeSchema] Non-fatal notice while ensuring UpgradeRequest billing columns:",
          err,
        );
      }
    })();
  }
  return ensuredPromise;
}

export async function markUpgradeRequestDismissed(
  requestId: string,
): Promise<Date> {
  const dismissedAt = new Date();
  if (typeof prisma.$executeRaw === "function") {
    await prisma.$executeRaw(
      Prisma.sql`UPDATE "UpgradeRequest" SET "dismissedAt" = ${dismissedAt}, "updatedAt" = ${dismissedAt} WHERE "id" = ${requestId}`,
    );
  }
  return dismissedAt;
}

export async function clearUpgradeRequestDismissed(
  requestId: string,
): Promise<void> {
  if (typeof prisma.$executeRaw === "function") {
    await prisma.$executeRaw(
      Prisma.sql`UPDATE "UpgradeRequest" SET "dismissedAt" = NULL WHERE "id" = ${requestId}`,
    );
  }
}

export async function getDismissedUpgradeRequestMap(
  workspaceId: string,
): Promise<Map<string, Date>> {
  const map = new Map<string, Date>();
  try {
    if (typeof prisma.$queryRaw !== "function") {
      return map;
    }
    const rows = await prisma.$queryRaw<
      Array<{ id: string; dismissedAt: Date | null }>
    >(
      Prisma.sql`SELECT "id", "dismissedAt" FROM "UpgradeRequest" WHERE "workspaceId" = ${workspaceId} AND "dismissedAt" IS NOT NULL`,
    );
    for (const row of rows) {
      if (row.dismissedAt) {
        map.set(row.id, row.dismissedAt);
      }
    }
  } catch (err: unknown) {
    console.warn(
      "[UpgradeSchema] Non-fatal notice reading dismissedAt map:",
      err,
    );
  }
  return map;
}

export function resolveSubscriptionAmountNgn(
  plan: PaidSubscriptionPlan,
  cycle: BillingCycle,
): number {
  if (plan === "PRO") {
    return cycle === "MONTHLY" ? 5000 : 54000;
  }
  return cycle === "MONTHLY" ? 10000 : 108000;
}
