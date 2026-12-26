import { FastifyRequest, FastifyReply } from "fastify";
import { prisma } from "./database";
import { supabaseAdmin } from "./supabase";
import {
  inspectSupabaseAuthFailure,
  markExternalServiceHealthy,
  reportExternalServiceIssue,
} from "./external-service-alerts";
import { createHash } from "crypto";
import { SESSION_COOKIE_NAME } from "./session";
import {
  verifiedAdminTokens,
  isAdminTokenVerified,
  deleteVerifiedAdminToken,
  deleteVerifiedAdminTokensForUser,
} from "./admin-token-store";

export { verifiedAdminTokens };

// Security (C-4): Hash JWT tokens before using as cache keys to prevent
// token leakage in logs/memory dumps and reduce memory footprint.
export function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

// Security: Maximum cache size to prevent memory exhaustion from many unique tokens
const MAX_CACHE_SIZE = 10_000;

// In-memory cache to store auth and workspace access checks over high-latency WAN connections
interface CachedAuth {
  userId: string;
  globalUserRole: "SUPER_ADMIN" | "PROPERTY_MANAGER" | "LANDLORD" | "TENANT";
  isAAL2: boolean;
  isAdminVerified?: boolean;
  expiresAt: number;
}

export const authCache = new Map<string, CachedAuth>();

interface CachedWorkspaceAccess {
  role: string;
  expiresAt: number;
}

const workspaceAccessCache = new Map<string, CachedWorkspaceAccess>();

export function invalidateAuthCacheForToken(token: string): void {
  const hashed = tokenHash(token);
  authCache.delete(hashed);
  authCache.delete(token);
  void deleteVerifiedAdminToken(hashed);
  verifiedAdminTokens.delete(token);
}

export function invalidateAuthCacheForUser(userId: string): void {
  for (const [key, entry] of authCache.entries()) {
    if (entry.userId === userId) {
      authCache.delete(key);
      verifiedAdminTokens.delete(key);
    }
  }
  void deleteVerifiedAdminTokensForUser(userId);
  for (const key of workspaceAccessCache.keys()) {
    if (key.startsWith(`${userId}:`)) {
      workspaceAccessCache.delete(key);
    }
  }
}

export function invalidateWorkspaceAccessCache(
  userId: string,
  workspaceId?: string,
): void {
  if (workspaceId) {
    workspaceAccessCache.delete(`${userId}:${workspaceId}`);
    return;
  }
  for (const key of workspaceAccessCache.keys()) {
    if (key.startsWith(`${userId}:`)) {
      workspaceAccessCache.delete(key);
    }
  }
}

// Periodic garbage collection to prevent memory leaks
setInterval(
  () => {
    const now = Date.now();
    for (const [token, entry] of authCache.entries()) {
      if (entry.expiresAt < now) authCache.delete(token);
    }
    for (const [key, entry] of workspaceAccessCache.entries()) {
      if (entry.expiresAt < now) workspaceAccessCache.delete(key);
    }
    for (const [token, expiresAt] of verifiedAdminTokens.entries()) {
      if (expiresAt < now) verifiedAdminTokens.delete(token);
    }
  },
  5 * 60 * 1000,
).unref();

// Shared authenticate middleware — verifies Supabase JWT and attaches userId and globalRole
export const authenticate = async (
  request: FastifyRequest,
  reply: FastifyReply,
) => {
  const token =
    request.headers.authorization?.replace("Bearer ", "") ||
    (request.cookies as Record<string, string> | undefined)?.[SESSION_COOKIE_NAME];
  if (!token) return reply.status(401).send({ error: "Unauthorized" });

  const now = Date.now();
  const hashedToken = tokenHash(token);
  const rawPathname = (request.raw.url || request.url || "").split("?")[0];
  const isVerifyRoute =
    request.method === "POST" && rawPathname === "/api/admin/verify";

  const cached = authCache.get(hashedToken) || authCache.get(token);
  if (cached && cached.expiresAt > now) {
    if (cached.globalUserRole === "SUPER_ADMIN") {
      const legacyVerifiedExpiry = verifiedAdminTokens.get(token);
      const isStillVerified =
        Boolean(cached.isAdminVerified) ||
        Boolean(legacyVerifiedExpiry && legacyVerifiedExpiry > now) ||
        (await isAdminTokenVerified(hashedToken, now));
      if (!isStillVerified && !isVerifyRoute) {
        return reply.status(401).send({
          error: "Admin Security Key verification required.",
          code: "ADMIN_KEY_REQUIRED",
        });
      }
      if (isStillVerified) {
        cached.isAdminVerified = true;
      }
    }
    request.userId = cached.userId;
    request.globalUserRole = cached.globalUserRole;
    request.isAAL2 = cached.isAAL2;
    return;
  }

  // Verify the token via Supabase Auth — distinguish upstream outages from invalid user tokens
  let authUser: { id: string } | null = null;
  let authError: unknown = null;
  try {
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    authUser = data?.user ?? null;
    authError = error;
  } catch (thrownErr: unknown) {
    authError = thrownErr;
  }

  if (authError || !authUser) {
    const upstreamCheck = inspectSupabaseAuthFailure(authError);
    if (upstreamCheck.isUpstreamIssue) {
      void reportExternalServiceIssue({
        service: "supabase_auth",
        reason: upstreamCheck.reason,
        upstreamStatus: upstreamCheck.statusCode,
        rawError: authError,
        endpoint: rawPathname || "/api",
      }).catch(() => {});

      return reply.status(503).send({
        success: false,
        error: {
          message:
            "Authentication verification is temporarily unavailable. Please try again in a moment.",
          code: "AUTH_SERVICE_UNAVAILABLE",
        },
      });
    }
    return reply.status(401).send({ error: "Invalid or expired token" });
  }

  markExternalServiceHealthy("supabase_auth");
  const userId = authUser.id;

  // Attach platform-level user data
  const dbUser = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, isActive: true },
  });

  if (!dbUser) {
    return reply.status(401).send({ error: "User setup incomplete" });
  }

  // Security: Reject banned users even if their JWT is still valid
  if (dbUser.isActive === false) {
    return reply
      .status(403)
      .send({ error: "Account has been deactivated. Contact support." });
  }

  // Parse AAL status for Super Admins
  let isAAL2 = false;
  let isAdminVerified = false;
  if (dbUser.role === "SUPER_ADMIN") {
    const legacyVerifiedExpiry = verifiedAdminTokens.get(token);
    isAdminVerified =
      Boolean(legacyVerifiedExpiry && legacyVerifiedExpiry > now) ||
      (await isAdminTokenVerified(hashedToken, now));
    if (!isAdminVerified && !isVerifyRoute) {
      return reply.status(401).send({
        error: "Admin Security Key verification required.",
        code: "ADMIN_KEY_REQUIRED",
      });
    }

    try {
      const payloadBase64Url = token.split(".")[1];
      if (payloadBase64Url) {
        const payloadBase64 = payloadBase64Url
          .replace(/-/g, "+")
          .replace(/_/g, "/");
        const payloadStr = Buffer.from(payloadBase64, "base64").toString(
          "utf8",
        );
        const payload = JSON.parse(payloadStr);
        isAAL2 = payload.aal === "aal2";
      }
    } catch (e) {
      // Invalid token structure, leave as false
    }
  }

  request.userId = dbUser.id;
  request.globalUserRole = dbUser.role as any;
  request.isAAL2 = isAAL2;

  // Security (C-4): Cache using hashed token key; enforce max cache size
  if (authCache.size >= MAX_CACHE_SIZE) {
    const oldestKey = authCache.keys().next().value;
    if (oldestKey) authCache.delete(oldestKey);
  }
  authCache.set(hashedToken, {
    userId: dbUser.id,
    globalUserRole: dbUser.role as any,
    isAAL2,
    isAdminVerified,
    expiresAt: now + 60 * 1000,
  });
};

// Middleware to require SUPER_ADMIN role platform-wide
export const requireSuperAdmin = async (
  request: FastifyRequest,
  reply: FastifyReply,
) => {
  if (request.globalUserRole !== "SUPER_ADMIN") {
    return reply.status(403).send({ error: "Super Admin privileges required" });
  }

  // Security: Enforce Two-Factor Authentication (AAL2) for Super Admins.
  // M-2 fix: Default to requiring MFA. Only skip if explicitly opted out
  // via DISABLE_MFA_CHECK=true (for local development/testing).
  // Security (C-3): Only allow MFA bypass in explicitly non-production environments
  const isMfaDisabled =
    process.env.NODE_ENV !== "production" &&
    process.env.DISABLE_MFA_CHECK === "true";
  if (!isMfaDisabled && !request.isAAL2) {
    return reply.status(403).send({
      error:
        "Multi-Factor Authentication required. Please complete 2FA setup or verification.",
      code: "MFA_REQUIRED",
    });
  }
};

// Verify workspace access and attach role
export const verifyWorkspaceAccess = async (
  request: FastifyRequest,
  reply: FastifyReply,
) => {
  const userId = request.userId!;
  const { workspaceId } = request.params as { workspaceId: string };

  if (!workspaceId)
    return reply.status(400).send({ error: "Workspace ID required" });

  const cacheKey = `${userId}:${workspaceId}`;
  const now = Date.now();
  const cached = workspaceAccessCache.get(cacheKey);

  if (cached && cached.expiresAt > now) {
    request.userRole = cached.role as any;
    return;
  }

  const member = await prisma.workspaceMember.findUnique({
    where: { userId_workspaceId: { userId, workspaceId } },
  });

  if (!member) return reply.status(403).send({ error: "Forbidden" });
  request.userRole = member.role as any;

  // Cache workspace access role for 60 seconds (bounded to prevent memory exhaustion)
  if (workspaceAccessCache.size >= MAX_CACHE_SIZE) {
    const oldestKey = workspaceAccessCache.keys().next().value;
    if (oldestKey) workspaceAccessCache.delete(oldestKey);
  }
  workspaceAccessCache.set(cacheKey, {
    role: member.role,
    expiresAt: now + 60 * 1000,
  });
};

// Middleware to require PROPERTY_MANAGER role
export const requireManager = async (
  request: FastifyRequest,
  reply: FastifyReply,
) => {
  const userRole = request.userRole!;
  if (userRole !== "PROPERTY_MANAGER") {
    return reply
      .status(403)
      .send({ error: "Only property managers can perform this action" });
  }
};

// Middleware to require either PROPERTY_MANAGER or LANDLORD role
export const requireManagement = async (
  request: FastifyRequest,
  reply: FastifyReply,
) => {
  const userRole = request.userRole!;
  if (userRole !== "PROPERTY_MANAGER" && userRole !== "LANDLORD") {
    return reply.status(403).send({ error: "Management role required" });
  }
};
