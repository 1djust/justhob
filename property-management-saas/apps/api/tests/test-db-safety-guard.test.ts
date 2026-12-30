import { describe, it, expect, afterEach, vi } from "vitest";
import {
  isLiveSupabaseDatabaseUrl,
  isLocalTestDatabaseUrl,
  hasUnsafeUnfilteredWhere,
  prisma,
} from "../src/lib/database";
import {
  isLiveSupabaseHostUrl,
  isLocalSupabaseUrl,
  createTestGuardedFetch,
} from "../src/lib/supabase";

describe("test DB safety guard", () => {
  const originalAllow = process.env.ALLOW_LIVE_DB_TESTS;
  const originalDatabaseUrl = process.env.DATABASE_URL;
  const originalDirectUrl = process.env.DIRECT_URL;
  const originalOriginalDatabaseUrl = process.env.__ORIGINAL_DATABASE_URL;
  const originalSupabaseUrl = process.env.SUPABASE_URL;

  const restoreEnv = (key: string, value: string | undefined) => {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  };

  afterEach(() => {
    restoreEnv("ALLOW_LIVE_DB_TESTS", originalAllow);
    restoreEnv("DATABASE_URL", originalDatabaseUrl);
    restoreEnv("DIRECT_URL", originalDirectUrl);
    restoreEnv("__ORIGINAL_DATABASE_URL", originalOriginalDatabaseUrl);
    restoreEnv("SUPABASE_URL", originalSupabaseUrl);
  });

  describe("isLiveSupabaseDatabaseUrl", () => {
    it("flags hosted Supabase URLs", () => {
      expect(
        isLiveSupabaseDatabaseUrl(
          "postgresql://user:pass@aws-1-eu-north-1.pooler.supabase.com:6543/postgres",
        ),
      ).toBe(true);
      expect(
        isLiveSupabaseDatabaseUrl("https://gushvedprjygyauwzvnf.supabase.co"),
      ).toBe(true);
      expect(
        isLiveSupabaseDatabaseUrl("postgresql://user:pass@51.21.189.77:6543/postgres"),
      ).toBe(true);
    });

    it("allows local and dedicated non-Supabase URLs", () => {
      expect(
        isLiveSupabaseDatabaseUrl("postgresql://postgres:postgres@localhost:5432/test"),
      ).toBe(false);
      expect(
        isLiveSupabaseDatabaseUrl("postgresql://postgres:postgres@127.0.0.1:5432/test"),
      ).toBe(false);
      expect(isLiveSupabaseDatabaseUrl(undefined)).toBe(false);
    });
  });

  describe("isLocalTestDatabaseUrl", () => {
    it("accepts only loopback hosts", () => {
      expect(
        isLocalTestDatabaseUrl("postgresql://postgres:postgres@localhost:5432/test"),
      ).toBe(true);
      expect(
        isLocalTestDatabaseUrl("postgresql://postgres:postgres@127.0.0.1:5432/test"),
      ).toBe(true);
      expect(
        isLocalTestDatabaseUrl("postgresql://postgres:postgres@[::1]:5432/test"),
      ).toBe(true);
    });

    it("rejects any remote host, IP, or missing/invalid URL", () => {
      expect(
        isLocalTestDatabaseUrl("postgresql://user:pass@13.48.1.2:5432/postgres"),
      ).toBe(false);
      expect(
        isLocalTestDatabaseUrl(
          "postgresql://user:pass@aws-1-eu-north-1.pooler.supabase.com:6543/postgres",
        ),
      ).toBe(false);
      expect(isLocalTestDatabaseUrl(undefined)).toBe(false);
      expect(isLocalTestDatabaseUrl("not-a-url")).toBe(false);
    });
  });

  describe("hasUnsafeUnfilteredWhere", () => {
    it("blocks missing, empty, or undefined-only where clauses", () => {
      expect(hasUnsafeUnfilteredWhere(undefined)).toBe(true);
      expect(hasUnsafeUnfilteredWhere(null)).toBe(true);
      expect(hasUnsafeUnfilteredWhere({})).toBe(true);
      expect(hasUnsafeUnfilteredWhere({ id: undefined })).toBe(true);
      expect(hasUnsafeUnfilteredWhere({ workspaceId: undefined })).toBe(true);
      expect(hasUnsafeUnfilteredWhere({ id: { in: [undefined] } })).toBe(true);
      expect(hasUnsafeUnfilteredWhere({ id: { in: [] } })).toBe(true);
      expect(hasUnsafeUnfilteredWhere({ id: { in: ["valid", undefined] } })).toBe(true);
      expect(hasUnsafeUnfilteredWhere({ payment: { leaseId: undefined } })).toBe(true);
      expect(hasUnsafeUnfilteredWhere({ AND: [] })).toBe(true);
      expect(hasUnsafeUnfilteredWhere({ AND: [{ id: undefined }] })).toBe(true);
    });

    it("allows explicit, non-empty filtered where clauses", () => {
      expect(hasUnsafeUnfilteredWhere({ id: "ws-123" })).toBe(false);
      expect(hasUnsafeUnfilteredWhere({ id: { in: ["a", "b"] } })).toBe(false);
      expect(hasUnsafeUnfilteredWhere({ AND: [{ id: "a" }] })).toBe(false);
      expect(hasUnsafeUnfilteredWhere({ payment: { leaseId: "lease-1" } })).toBe(false);
      expect(hasUnsafeUnfilteredWhere({ eventId: { contains: "test-ref" } })).toBe(false);
    });
  });

  describe("runtime Prisma middleware enforcement", () => {
    it("blocks remote database queries in test mode when ALLOW_LIVE_DB_TESTS is unset", async () => {
      delete process.env.ALLOW_LIVE_DB_TESTS;
      process.env.__ORIGINAL_DATABASE_URL =
        "postgresql://user:pass@aws-1-eu-north-1.pooler.supabase.com:6543/postgres";
      process.env.DATABASE_URL =
        "postgresql://user:pass@aws-1-eu-north-1.pooler.supabase.com:6543/postgres";
      await expect(prisma.workspace.findMany()).rejects.toThrow(
        "[TEST SAFETY GUARD]",
      );
    });

    it("blocks raw SQL execution in test mode when ALLOW_LIVE_DB_TESTS is unset", async () => {
      delete process.env.ALLOW_LIVE_DB_TESTS;
      process.env.__ORIGINAL_DATABASE_URL =
        "postgresql://user:pass@aws-1-eu-north-1.pooler.supabase.com:6543/postgres";
      process.env.DATABASE_URL =
        "postgresql://user:pass@aws-1-eu-north-1.pooler.supabase.com:6543/postgres";
      await expect(prisma.$executeRawUnsafe("SELECT 1")).rejects.toThrow(
        "[TEST SAFETY GUARD]",
      );
    });

    it("blocks unfiltered deleteMany even when ALLOW_LIVE_DB_TESTS=true", async () => {
      process.env.ALLOW_LIVE_DB_TESTS = "true";
      await expect(
        prisma.workspace.deleteMany({ where: { id: undefined } }),
      ).rejects.toThrow(
        "[TEST SAFETY GUARD] Refusing unfiltered Workspace.deleteMany",
      );
    });
  });

  describe("Supabase client test safety guard", () => {
    it("isLiveSupabaseHostUrl flags hosted Supabase domains and pooler IPs", () => {
      expect(
        isLiveSupabaseHostUrl("https://gushvedprjygyauwzvnf.supabase.co"),
      ).toBe(true);
      expect(
        isLiveSupabaseHostUrl("https://project.supabase.in/auth/v1/user"),
      ).toBe(true);
      expect(
        isLiveSupabaseHostUrl(
          "postgresql://user:pass@aws-1-eu-north-1.pooler.supabase.com:6543/postgres",
        ),
      ).toBe(true);
      expect(
        isLiveSupabaseHostUrl("postgresql://user:pass@51.21.189.77:5432/postgres"),
      ).toBe(true);

      expect(isLiveSupabaseHostUrl("http://127.0.0.1:54321")).toBe(false);
      expect(isLiveSupabaseHostUrl("http://localhost:54321")).toBe(false);
      expect(isLiveSupabaseHostUrl(undefined)).toBe(false);
    });

    it("isLocalSupabaseUrl accepts only loopback hosts", () => {
      expect(isLocalSupabaseUrl("http://localhost:54321")).toBe(true);
      expect(isLocalSupabaseUrl("http://127.0.0.1:54321")).toBe(true);
      expect(isLocalSupabaseUrl("http://[::1]:54321")).toBe(true);

      expect(
        isLocalSupabaseUrl("https://gushvedprjygyauwzvnf.supabase.co"),
      ).toBe(false);
      expect(isLocalSupabaseUrl("https://13.48.1.2:54321")).toBe(false);
      expect(isLocalSupabaseUrl("not-a-url")).toBe(false);
      expect(isLocalSupabaseUrl(undefined)).toBe(false);
    });

    it("createTestGuardedFetch blocks remote Supabase Auth and Storage requests without calling fetch", async () => {
      delete process.env.ALLOW_LIVE_DB_TESTS;
      process.env.SUPABASE_URL = "http://127.0.0.1:54321";
      const baseFetch = vi.fn<typeof fetch>();
      const guardedFetch = createTestGuardedFetch(baseFetch);

      await expect(
        guardedFetch("https://gushvedprjygyauwzvnf.supabase.co/auth/v1/admin/users"),
      ).rejects.toThrow("[TEST SAFETY GUARD]");
      await expect(
        guardedFetch(
          "https://gushvedprjygyauwzvnf.supabase.co/storage/v1/object/uploads/test.pdf",
        ),
      ).rejects.toThrow("[TEST SAFETY GUARD]");

      expect(baseFetch).not.toHaveBeenCalled();
    });

    it("createTestGuardedFetch allows local loopback Supabase URLs", async () => {
      delete process.env.ALLOW_LIVE_DB_TESTS;
      process.env.SUPABASE_URL = "http://127.0.0.1:54321";
      const mockResponse = new Response(JSON.stringify({ ok: true }), { status: 200 });
      const baseFetch = vi.fn<typeof fetch>().mockResolvedValue(mockResponse);
      const guardedFetch = createTestGuardedFetch(baseFetch);

      const res = await guardedFetch("http://127.0.0.1:54321/auth/v1/health");
      expect(res.status).toBe(200);
      expect(baseFetch).toHaveBeenCalledTimes(1);
    });

    it("createTestGuardedFetch allows remote host only when ALLOW_LIVE_DB_TESTS=true", async () => {
      process.env.ALLOW_LIVE_DB_TESTS = "true";
      const mockResponse = new Response(JSON.stringify({ ok: true }), { status: 200 });
      const baseFetch = vi.fn<typeof fetch>().mockResolvedValue(mockResponse);
      const guardedFetch = createTestGuardedFetch(baseFetch);

      const res = await guardedFetch(
        "https://gushvedprjygyauwzvnf.supabase.co/auth/v1/health",
      );
      expect(res.status).toBe(200);
      expect(baseFetch).toHaveBeenCalledTimes(1);
    });
  });
});
