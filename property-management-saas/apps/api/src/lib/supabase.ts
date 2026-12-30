import { createClient, SupabaseClient, type User } from "@supabase/supabase-js";

const DEFAULT_TEST_SUPABASE_URL = "http://127.0.0.1:54321";
const DEFAULT_TEST_SUPABASE_KEY = "mock-test-supabase-service-key";

/**
 * Returns true if the given URL targets a hosted Supabase endpoint or known
 * Supabase pooler IP address (used to block accidental remote calls in tests).
 */
export function isLiveSupabaseHostUrl(url: string | undefined): boolean {
  if (!url) return false;
  const lower = url.toLowerCase();
  return (
    lower.includes(".supabase.co") ||
    lower.includes(".supabase.in") ||
    lower.includes(".supabase.net") ||
    lower.includes(".pooler.supabase.com") ||
    lower.includes("51.21.189.77") ||
    lower.includes("51.21.18.29")
  );
}

/**
 * Returns true ONLY when the URL hostname is explicitly local loopback
 * (`localhost`, `127.0.0.1`, `::1`, or `[::1]`). Fail-closed for any
 * missing/unparseable or remote host.
 */
export function isLocalSupabaseUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    return (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "[::1]"
    );
  } catch {
    return false;
  }
}

/**
 * Fail-closed guard for Supabase HTTP calls when `NODE_ENV === "test"`.
 * Blocks Auth Admin, Auth user, Storage, and PostgREST calls to any remote
 * Supabase host unless `ALLOW_LIVE_DB_TESTS === "true"`.
 */
export function assertTestSupabaseAllowed(url: string | undefined): void {
  if (process.env.NODE_ENV !== "test") return;
  if (process.env.ALLOW_LIVE_DB_TESTS === "true") return;

  const targetCandidates = [url, process.env.SUPABASE_URL].filter(
    (v): v is string => Boolean(v && v.trim()),
  );

  if (targetCandidates.length === 0) {
    throw new Error(
      "[TEST SAFETY GUARD] Refusing to call remote Supabase endpoint during tests. Use a local/isolated Supabase instance or set ALLOW_LIVE_DB_TESTS=true explicitly.",
    );
  }

  for (const candidate of targetCandidates) {
    if (isLiveSupabaseHostUrl(candidate) || !isLocalSupabaseUrl(candidate)) {
      throw new Error(
        "[TEST SAFETY GUARD] Refusing to call remote Supabase endpoint during tests. Use a local/isolated Supabase instance or set ALLOW_LIVE_DB_TESTS=true explicitly.",
      );
    }
  }
}

/**
 * Wraps `fetch` so every Supabase client request passes the fail-closed test
 * safety guard before leaving the process.
 */
export function createTestGuardedFetch(
  baseFetch: typeof fetch = globalThis.fetch,
): typeof fetch {
  return async (
    input: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1],
  ): Promise<Response> => {
    const targetUrl =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    assertTestSupabaseAllowed(targetUrl);
    return baseFetch(input, init);
  };
}

const isTestEnv = process.env.NODE_ENV === "test";
const supabaseUrl =
  process.env.SUPABASE_URL || (isTestEnv ? DEFAULT_TEST_SUPABASE_URL : process.env.SUPABASE_URL!);
const supabaseServiceKey =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  (isTestEnv ? DEFAULT_TEST_SUPABASE_KEY : process.env.SUPABASE_SERVICE_ROLE_KEY!);

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
  global: { fetch: createTestGuardedFetch() },
});

/**
 * Creates a disposable Supabase client for user-session auth calls
 * (signUp, signInWithPassword, verifyOtp) so they never overwrite the shared
 * `supabaseAdmin` singleton's Authorization header with a user JWT.
 */
export function createSupabaseAuthClient(): SupabaseClient {
  return createClient(supabaseUrl, supabaseServiceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: createTestGuardedFetch() },
  });
}

/**
 * Looks up a Supabase Auth user by UUID or case-insensitive email across all pages
 * (avoids Supabase's default 50-user first-page truncation).
 */
export async function findSupabaseAuthUser(
  emailOrId: string,
): Promise<User | null> {
  const trimmed = emailOrId.trim();
  if (!trimmed) {
    return null;
  }

  if (UUID_REGEX.test(trimmed)) {
    const { data, error } = await supabaseAdmin.auth.admin.getUserById(trimmed);
    if (!error && data?.user) {
      return data.user;
    }
  }

  const normalized = trimmed.toLowerCase();
  const perPage = 200;
  for (let page = 1; page <= 25; page++) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({
      page,
      perPage,
    });
    if (error) {
      throw new Error(`Failed to list Supabase Auth users: ${error.message}`);
    }
    const users = data?.users ?? [];
    if (users.length === 0) {
      break;
    }
    const match = users.find(
      (u) =>
        u.id === trimmed || u.email?.toLowerCase().trim() === normalized,
    );
    if (match) {
      return match;
    }
    if (users.length < perPage) {
      break;
    }
  }

  return null;
}
