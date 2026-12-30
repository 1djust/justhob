import { PrismaClient } from "@prisma/client";

/**
 * Returns true if the given database URL targets a hosted Supabase database
 * (used to block accidental test runs against live/production Supabase).
 */
export function isLiveSupabaseDatabaseUrl(url: string | undefined): boolean {
  if (!url) return false;
  const lower = url.toLowerCase();
  return (
    lower.includes(".supabase.co") ||
    lower.includes(".pooler.supabase.com") ||
    lower.includes("51.21.189.77")
  );
}

/**
 * Detects missing, empty, or undefined-only Prisma `where` clauses so
 * `deleteMany` / `updateMany` in tests can NEVER wipe an entire table when
 * a `beforeAll` hook fails and leaves ID variables `undefined`.
 */
export function hasUnsafeUnfilteredWhere(where: unknown): boolean {
  if (!where || typeof where !== "object" || Array.isArray(where)) {
    return true;
  }

  const record = where as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length === 0) return true;

  let hasAtLeastOneValidFilter = false;

  for (const key of keys) {
    const val = record[key];
    if (val === undefined) {
      return true;
    }

    if (key === "AND" || key === "OR") {
      if (Array.isArray(val)) {
        if (val.length === 0) return true;
        if (val.some((entry) => hasUnsafeUnfilteredWhere(entry))) return true;
        hasAtLeastOneValidFilter = true;
        continue;
      }
      if (hasUnsafeUnfilteredWhere(val)) return true;
      hasAtLeastOneValidFilter = true;
      continue;
    }

    if (key === "NOT") {
      hasAtLeastOneValidFilter = true;
      continue;
    }

    if (val && typeof val === "object" && !Array.isArray(val) && !(val instanceof Date)) {
      const nested = val as Record<string, unknown>;
      const nestedKeys = Object.keys(nested);
      if (nestedKeys.length === 0) return true;
      if ("in" in nested) {
        if (!Array.isArray(nested.in) || nested.in.length === 0) return true;
        if (nested.in.some((item) => item === undefined || item === null || item === "")) {
          return true;
        }
      } else if (nestedKeys.every((nk) => nested[nk] === undefined)) {
        return true;
      }
    }

    hasAtLeastOneValidFilter = true;
  }

  return !hasAtLeastOneValidFilter;
}

/**
 * Returns true ONLY when the URL hostname is explicitly local loopback
 * (`localhost`, `127.0.0.1`, `::1`, or `[::1]`). Fail-closed for any
 * missing/unparseable or remote host.
 */
export function isLocalTestDatabaseUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}

function assertTestDatabaseAllowed(): void {
  if (process.env.ALLOW_LIVE_DB_TESTS === "true") return;

  const candidates = [
    process.env.__ORIGINAL_DATABASE_URL,
    process.env.DATABASE_URL,
    process.env.DIRECT_URL,
  ].filter((v): v is string => Boolean(v && v.trim()));

  if (candidates.length === 0) {
    throw new Error(
      "[TEST SAFETY GUARD] Refusing to execute Prisma query without a verified local DATABASE_URL during tests. Set ALLOW_LIVE_DB_TESTS=true only for an intentional, isolated test run.",
    );
  }

  for (const url of candidates) {
    if (isLiveSupabaseDatabaseUrl(url) || !isLocalTestDatabaseUrl(url)) {
      throw new Error(
        "[TEST SAFETY GUARD] Refusing to execute Prisma query against a non-local database during tests. Use a dedicated local/test DATABASE_URL or set ALLOW_LIVE_DB_TESTS=true explicitly.",
      );
    }
  }
}

const prismaClientSingleton = () => {
  const client = new PrismaClient({
    log: ["error", "warn"],
  });

  if (process.env.NODE_ENV === "test") {
    client.$use(async (params, next) => {
      assertTestDatabaseAllowed();

      if (params.action === "deleteMany" || params.action === "updateMany") {
        const args = (params.args as { where?: unknown } | undefined) ?? {};
        if (hasUnsafeUnfilteredWhere(args.where)) {
          throw new Error(
            `[TEST SAFETY GUARD] Refusing unfiltered ${params.model ?? "unknown"}.${params.action} with missing or undefined where clause.`,
          );
        }
      }

      return next(params);
    });

    // Also guard raw SQL execution methods against accidental remote-DB writes in tests
    const rawExecute = client.$executeRaw.bind(client);
    client.$executeRaw = (async (...args: Parameters<typeof rawExecute>) => {
      assertTestDatabaseAllowed();
      return rawExecute(...args);
    }) as typeof client.$executeRaw;

    const rawExecuteUnsafe = client.$executeRawUnsafe.bind(client);
    client.$executeRawUnsafe = (async (...args: Parameters<typeof rawExecuteUnsafe>) => {
      assertTestDatabaseAllowed();
      return rawExecuteUnsafe(...args);
    }) as typeof client.$executeRawUnsafe;
  }

  return client;
};

declare global {
  var prisma: ReturnType<typeof prismaClientSingleton> | undefined;
}

export const prisma =
  (
    globalThis as unknown as {
      prisma: ReturnType<typeof prismaClientSingleton>;
    }
  ).prisma ?? prismaClientSingleton();

if (process.env.NODE_ENV !== "production")
  (
    globalThis as unknown as {
      prisma: ReturnType<typeof prismaClientSingleton>;
    }
  ).prisma = prisma;

export * from "@prisma/client";
