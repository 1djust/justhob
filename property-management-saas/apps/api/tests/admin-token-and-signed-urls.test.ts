import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app";
import {
  verifiedAdminTokens,
  saveVerifiedAdminToken,
  isAdminTokenVerified,
  deleteVerifiedAdminToken,
} from "../src/lib/admin-token-store";
import { prisma } from "../src/lib/database";
import { authCache, tokenHash } from "../src/lib/middleware";
import { supabaseAdmin } from "../src/lib/supabase";
import { extractUploadsObjectPath } from "../src/lib/url-security";

describe("Persistent Admin Token Store & Private Signed-URL Downloads", () => {
  const originalSupabaseUrl = process.env.SUPABASE_URL;
  const ownerToken = `signed-owner-${Date.now()}`;
  const strangerToken = `signed-stranger-${Date.now()}`;
  const ownerId = "owner-user-uuid-1";
  const strangerId = "stranger-user-uuid-2";
  const mockDbTokens = new Map<string, { userId: string; expiresAt: Date }>();
  let testApp: ReturnType<typeof buildApp>;

  beforeAll(async () => {
    process.env.SUPABASE_URL = "https://myproj.supabase.co";

    // Mock raw SQL persistence for VerifiedAdminToken table
    vi.spyOn(prisma, "$executeRawUnsafe").mockResolvedValue(0);
    vi.spyOn(prisma, "$executeRaw").mockImplementation(async (query: unknown) => {
      const q = query as { strings?: string[]; values?: unknown[] };
      const sqlText = (q.strings || []).join(" ");
      if (sqlText.includes('INSERT INTO "VerifiedAdminToken"')) {
        const [hashed, userId, expiresAt] = q.values as [string, string, Date];
        mockDbTokens.set(hashed, { userId, expiresAt });
      } else if (sqlText.includes('DELETE FROM "VerifiedAdminToken"')) {
        const [val] = q.values as [string];
        if (sqlText.includes('"userId" =')) {
          for (const [k, v] of mockDbTokens.entries()) {
            if (v.userId === val) mockDbTokens.delete(k);
          }
        } else {
          mockDbTokens.delete(val);
        }
      }
      return 1;
    });
    vi.spyOn(prisma, "$queryRaw").mockImplementation(async (query: unknown) => {
      const q = query as { values?: unknown[] };
      const [hashed] = q.values as [string];
      const found = mockDbTokens.get(hashed);
      if (!found || found.expiresAt.getTime() <= Date.now()) {
        return [];
      }
      return [{ expiresAt: found.expiresAt }];
    });
    vi.spyOn(prisma.workspaceMember, "findFirst").mockResolvedValue(null);

    vi.spyOn(supabaseAdmin.storage, "from").mockReturnValue({
      createSignedUrl: vi.fn(async (objectPath: string) => ({
        data: {
          signedUrl: `https://myproj.supabase.co/storage/v1/object/sign/uploads/${objectPath}?token=short-lived`,
        },
        error: null,
      })),
    } as unknown as ReturnType<typeof supabaseAdmin.storage.from>);

    const expiry = Date.now() + 60 * 60 * 1000;
    authCache.set(tokenHash(ownerToken), {
      userId: ownerId,
      globalUserRole: "PROPERTY_MANAGER",
      isAAL2: false,
      expiresAt: expiry,
    });
    authCache.set(tokenHash(strangerToken), {
      userId: strangerId,
      globalUserRole: "TENANT",
      isAAL2: false,
      expiresAt: expiry,
    });

    testApp = buildApp();
    await testApp.ready();
  });

  afterAll(async () => {
    process.env.SUPABASE_URL = originalSupabaseUrl;
    authCache.delete(tokenHash(ownerToken));
    authCache.delete(tokenHash(strangerToken));
    verifiedAdminTokens.clear();
    vi.restoreAllMocks();
    await testApp.close();
  });

  it("persists verified admin tokens across L1 cache eviction (simulating restart) and deletes cleanly", async () => {
    const hashed = tokenHash("super-admin-restart-token");
    await saveVerifiedAdminToken(hashed, "admin-1", Date.now() + 60_000);

    // Simulate process restart by wiping RAM map
    verifiedAdminTokens.clear();
    expect(verifiedAdminTokens.has(hashed)).toBe(false);

    // Should rehydrate from Postgres and succeed
    expect(await isAdminTokenVerified(hashed)).toBe(true);
    expect(verifiedAdminTokens.has(hashed)).toBe(true);

    // Delete evicts both L1 and Postgres
    await deleteVerifiedAdminToken(hashed);
    expect(await isAdminTokenVerified(hashed)).toBe(false);
  });

  it("extractUploadsObjectPath validates origin, scheme, bucket, and traversal strictly", () => {
    expect(
      extractUploadsObjectPath(
        "https://myproj.supabase.co/storage/v1/object/public/uploads/secure/u1/lease.pdf",
      ),
    ).toBe("secure/u1/lease.pdf");

    expect(
      extractUploadsObjectPath(
        "https://myproj.supabase.co/storage/v1/object/sign/uploads/secure/u1/lease.pdf?token=abc",
      ),
    ).toBe("secure/u1/lease.pdf");

    expect(
      extractUploadsObjectPath(
        "https://evil.supabase.co/storage/v1/object/public/uploads/secure/u1/lease.pdf",
      ),
    ).toBeNull();

    expect(
      extractUploadsObjectPath(
        "https://myproj.supabase.co/storage/v1/object/public/uploads/secure/u1/../../auth/keys",
      ),
    ).toBeNull();

    expect(
      extractUploadsObjectPath("http://169.254.169.254/latest/meta-data/"),
    ).toBeNull();
  });

  it("GET /api/uploads/signed-url enforces auth, origin allowlist, and owner/workspace authorization", async () => {
    const ownerAssetUrl = `https://myproj.supabase.co/storage/v1/object/public/uploads/secure/${ownerId}/lease.pdf`;

    const unauthRes = await testApp.inject({
      method: "GET",
      url: `/api/uploads/signed-url?url=${encodeURIComponent(ownerAssetUrl)}`,
    });
    expect(unauthRes.statusCode).toBe(401);

    const ssrfRes = await testApp.inject({
      method: "GET",
      url: `/api/uploads/signed-url?url=${encodeURIComponent("https://evil.example.com/secret.pdf")}`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(ssrfRes.statusCode).toBe(403);

    const strangerRes = await testApp.inject({
      method: "GET",
      url: `/api/uploads/signed-url?url=${encodeURIComponent(ownerAssetUrl)}`,
      headers: { authorization: `Bearer ${strangerToken}` },
    });
    expect(strangerRes.statusCode).toBe(403);

    const ownerRes = await testApp.inject({
      method: "GET",
      url: `/api/uploads/signed-url?url=${encodeURIComponent(ownerAssetUrl)}`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(ownerRes.statusCode).toBe(200);
    const body = ownerRes.json();
    expect(body.expiresIn).toBe(300);
    expect(body.signedUrl).toContain("/storage/v1/object/sign/uploads/secure/");
  });
});
