import { createClient, SupabaseClient, type User } from "@supabase/supabase-js";

const supabaseUrl = process.env.SUPABASE_URL!;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

/**
 * Creates a disposable Supabase client for user-session auth calls
 * (signUp, signInWithPassword, verifyOtp) so they never overwrite the shared
 * `supabaseAdmin` singleton's Authorization header with a user JWT.
 */
export function createSupabaseAuthClient(): SupabaseClient {
  return createClient(supabaseUrl, supabaseServiceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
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
