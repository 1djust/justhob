import { Prisma } from "@prisma/client";
import { prisma } from "./database";

export const verifiedAdminTokens = new Map<string, number>();

let ensuredTablePromise: Promise<void> | null = null;

export function ensureVerifiedAdminTokenTable(): Promise<void> {
  if (!ensuredTablePromise) {
    ensuredTablePromise = (async (): Promise<void> => {
      try {
        if (typeof prisma.$executeRawUnsafe !== "function") {
          return;
        }
        await prisma.$executeRawUnsafe(
          `CREATE TABLE IF NOT EXISTS "VerifiedAdminToken" ("tokenHash" TEXT PRIMARY KEY, "userId" TEXT NOT NULL, "expiresAt" TIMESTAMP(3) NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
        );
        await prisma.$executeRawUnsafe(
          `ALTER TABLE "VerifiedAdminToken" ENABLE ROW LEVEL SECURITY`,
        );
        await prisma.$executeRawUnsafe(
          `CREATE INDEX IF NOT EXISTS "VerifiedAdminToken_userId_idx" ON "VerifiedAdminToken" ("userId")`,
        );
      } catch (err: unknown) {
        ensuredTablePromise = null;
        throw err;
      }
    })();
  }
  return ensuredTablePromise;
}

export async function saveVerifiedAdminToken(
  hashedToken: string,
  userId: string,
  expiresAtMs: number,
): Promise<void> {
  verifiedAdminTokens.set(hashedToken, expiresAtMs);
  await ensureVerifiedAdminTokenTable();
  if (typeof prisma.$executeRaw !== "function") {
    return;
  }
  const expiresAt = new Date(expiresAtMs);
  await prisma.$executeRaw(
    Prisma.sql`
      INSERT INTO "VerifiedAdminToken" ("tokenHash", "userId", "expiresAt", "createdAt")
      VALUES (${hashedToken}, ${userId}, ${expiresAt}, NOW())
      ON CONFLICT ("tokenHash") DO UPDATE SET
        "userId" = EXCLUDED."userId",
        "expiresAt" = EXCLUDED."expiresAt"
    `,
  );
}

export async function isAdminTokenVerified(
  hashedToken: string,
  nowMs: number = Date.now(),
): Promise<boolean> {
  const cachedExpiry = verifiedAdminTokens.get(hashedToken);
  if (cachedExpiry && cachedExpiry > nowMs) {
    return true;
  }
  if (cachedExpiry && cachedExpiry <= nowMs) {
    verifiedAdminTokens.delete(hashedToken);
  }

  if (typeof prisma.$queryRaw !== "function") {
    return false;
  }

  try {
    await ensureVerifiedAdminTokenTable();
    const rows = await prisma.$queryRaw<Array<{ expiresAt: Date | string }>>(
      Prisma.sql`
        SELECT "expiresAt"
        FROM "VerifiedAdminToken"
        WHERE "tokenHash" = ${hashedToken} AND "expiresAt" > NOW()
        LIMIT 1
      `,
    );
    if (rows.length === 0) {
      return false;
    }
    const expiresAtMs =
      rows[0].expiresAt instanceof Date
        ? rows[0].expiresAt.getTime()
        : new Date(rows[0].expiresAt).getTime();
    if (expiresAtMs > nowMs) {
      verifiedAdminTokens.set(hashedToken, expiresAtMs);
      return true;
    }
    return false;
  } catch {
    // Fail closed on DB error — never grant elevated admin access without verified state
    return false;
  }
}

export async function deleteVerifiedAdminToken(
  hashedToken: string,
): Promise<void> {
  verifiedAdminTokens.delete(hashedToken);
  if (typeof prisma.$executeRaw !== "function") {
    return;
  }
  try {
    await ensureVerifiedAdminTokenTable();
    await prisma.$executeRaw(
      Prisma.sql`
        DELETE FROM "VerifiedAdminToken"
        WHERE "tokenHash" = ${hashedToken}
      `,
    );
  } catch {
    // Best-effort DB cleanup alongside immediate L1 eviction
  }
}

export async function deleteVerifiedAdminTokensForUser(
  userId: string,
): Promise<void> {
  if (typeof prisma.$executeRaw !== "function") {
    return;
  }
  try {
    await ensureVerifiedAdminTokenTable();
    await prisma.$executeRaw(
      Prisma.sql`
        DELETE FROM "VerifiedAdminToken"
        WHERE "userId" = ${userId}
      `,
    );
  } catch {
    // Best-effort DB cleanup alongside immediate L1 eviction
  }
}
