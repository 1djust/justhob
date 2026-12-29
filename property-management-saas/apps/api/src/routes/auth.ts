import { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { prisma } from "../lib/database";
import { Prisma } from "@prisma/client";
import {
  supabaseAdmin,
  createSupabaseAuthClient,
  findSupabaseAuthUser,
} from "../lib/supabase";
import {
  AppError,
  ServiceUnavailableError,
  UnauthorizedError,
} from "../lib/errors";
import {
  inspectSupabaseAuthFailure,
  markExternalServiceHealthy,
  reportExternalServiceIssue,
} from "../lib/external-service-alerts";
import { Type, Static } from "@sinclair/typebox";
import { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import {
  getMeCache,
  setBoundedMeCache,
  deleteMeCache,
} from "../lib/cache";
import { invalidateAuthCacheForToken } from "../lib/middleware";
import { SecurityService } from "../services/security";
import { WelcomeService } from "../services/welcome-service";
import {
  issueAndSendEmailOtp,
  verifyIssuedEmailOtp,
  sendPasswordResetEmail,
} from "../services/otp-service";
import { costGuard, reserveSpend } from "../lib/cost-guard";
import {
  resolveEffectiveWorkspacePlan,
  type RealtimeEmitter,
} from "../services/subscription-lifecycle";
import { checkNameSimilarity, checkEmailSimilarity } from "../lib/string-similarity";
import {
  SESSION_COOKIE_NAME,
  CSRF_COOKIE_NAME,
  getSessionCookieOptions,
  getCsrfCookieOptions,
} from "../lib/session";
import { isValidEmail } from "../lib/validation";

const SyncBody = Type.Object({ name: Type.Optional(Type.String({ maxLength: 120 })) });
const CheckNameBody = Type.Object({ name: Type.String({ minLength: 1, maxLength: 100 }) });
const RegisterBody = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 120 }),
  email: Type.String({ minLength: 3, maxLength: 254 }),
  password: Type.String({ minLength: 8, maxLength: 128 }),
});
const LoginBody = Type.Object({
  email: Type.String({ minLength: 3, maxLength: 254 }),
  password: Type.String({ minLength: 1, maxLength: 128 }),
  client: Type.Optional(Type.String({ maxLength: 50 })),
});
const ChangePasswordBody = Type.Object({
  currentPassword: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
  newPassword: Type.String({ minLength: 8, maxLength: 128 }),
});
const ResetPasswordBody = Type.Object({ email: Type.String({ minLength: 3, maxLength: 254 }) });
const CheckEmailBody = Type.Object({ email: Type.String({ minLength: 3, maxLength: 254 }) });
const VerifyOtpBody = Type.Object({
  email: Type.String(),
  token: Type.String({ minLength: 4 }),
  type: Type.Optional(Type.String()),
});
const ResendOtpBody = Type.Object({
  email: Type.String(),
  type: Type.Optional(Type.String()),
  name: Type.Optional(Type.String({ maxLength: 120 })),
  password: Type.Optional(Type.String({ minLength: 8, maxLength: 128 })),
});
const UpdateProfileBody = Type.Object({
  name: Type.Optional(Type.String({ maxLength: 120 })),
  address: Type.Optional(Type.String({ maxLength: 240 })),
  occupation: Type.Optional(Type.String({ maxLength: 120 })),
  bankCode: Type.Optional(Type.String()),
  accountNumber: Type.Optional(Type.String()),
  accountName: Type.Optional(Type.String()),
});
const OnboardManagerBody = Type.Object({
  workspaceName: Type.String({ minLength: 2 }),
  address: Type.String({ minLength: 3 }),
  occupation: Type.String({ minLength: 2 }),
  bankCode: Type.Optional(Type.String()),
  accountNumber: Type.Optional(Type.String()),
  accountName: Type.Optional(Type.String()),
  phone: Type.Optional(Type.String()),
});
const CompleteProfileBody = Type.Object({
  address: Type.String({ minLength: 3 }),
  occupation: Type.String({ minLength: 2 }),
});

function getPrimaryWorkspace(workspaces?: any[]): any {
  if (!workspaces || workspaces.length === 0) return null;

  const priority: Record<string, number> = {
    PROPERTY_MANAGER: 1,
    LANDLORD: 2,
    TENANT: 3,
    SUPER_ADMIN: 4,
  };

  const sorted = [...workspaces].sort((a, b) => {
    const pA = priority[a.role] ?? 99;
    const pB = priority[b.role] ?? 99;
    return pA - pB;
  });

  return sorted[0];
}

function extractBankDetails(primaryWS: any) {
  if (
    primaryWS?.role === "LANDLORD" &&
    Boolean(primaryWS.bankCode && primaryWS.accountNumber)
  ) {
    return {
      bankCode: primaryWS.bankCode,
      accountNumber: primaryWS.accountNumber,
      accountName: primaryWS.accountName || null,
    };
  }
  return { bankCode: null, accountNumber: null, accountName: null };
}

function isStrongPassword(candidate: string): boolean {
  const hasMinLength = candidate.length >= 8;
  const hasUppercase = /[A-Z]/.test(candidate);
  const hasLowercase = /[a-z]/.test(candidate);
  const hasNumber = /[0-9]/.test(candidate);
  const hasSpecial = /[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?~`]/.test(candidate);
  return (
    hasMinLength && hasUppercase && hasLowercase && hasNumber && hasSpecial
  );
}

interface SupabaseAuthUserSummary {
  id: string;
  email?: string;
  email_confirmed_at?: string | null;
  confirmed_at?: string | null;
  user_metadata?: Record<string, unknown>;
}

async function findSupabaseUserByEmail(
  cleanEmail: string,
): Promise<SupabaseAuthUserSummary | null> {
  const found = await findSupabaseAuthUser(cleanEmail).catch(() => null);
  return found ? (found as unknown as SupabaseAuthUserSummary) : null;
}

async function isOrphanedSupabaseAccount(
  supaUserId: string,
  cleanEmail: string,
): Promise<boolean> {
  const [dbUser, dbTenant, membershipCount] = await Promise.all([
    prisma.user.findFirst({
      where: {
        OR: [{ id: supaUserId }, { email: cleanEmail }],
      },
      select: { id: true },
    }),
    prisma.tenant.findFirst({
      where: {
        OR: [
          { id: supaUserId },
          { email: { equals: cleanEmail, mode: "insensitive" } },
        ],
      },
      select: { id: true },
    }),
    prisma.workspaceMember.count({
      where: { userId: supaUserId },
    }),
  ]);

  return dbUser === null && dbTenant === null && membershipCount === 0;
}

export default async function authRoutes(fastify: FastifyInstance) {
  const server = fastify.withTypeProvider<TypeBoxTypeProvider>();

  async function reconcileUserWorkspaces<
    WM extends {
      workspace: {
        id: string;
        plan: "FREE" | "PRO" | "ENTERPRISE";
        subscriptionExpiresAt: Date | null;
      };
    },
    T extends { workspaces?: WM[] },
  >(targetUser: T | null): Promise<T | null> {
    if (!targetUser?.workspaces || targetUser.workspaces.length === 0) {
      return targetUser;
    }
    const socketServer = (
      fastify as FastifyInstance & { io?: RealtimeEmitter }
    ).io;
    targetUser.workspaces = await Promise.all(
      targetUser.workspaces.map(async (wm): Promise<WM> => {
        const effectivePlan = await resolveEffectiveWorkspacePlan(wm.workspace, {
          io: socketServer,
        });
        if (effectivePlan !== wm.workspace.plan) {
          return {
            ...wm,
            workspace: {
              ...wm.workspace,
              plan: effectivePlan,
              subscriptionExpiresAt:
                effectivePlan === "FREE"
                  ? null
                  : wm.workspace.subscriptionExpiresAt,
            },
          };
        }
        return wm;
      }),
    );
    return targetUser;
  }

  // Sync Supabase user to Prisma (called after frontend login/register)
  server.post<{ Body: Static<typeof SyncBody> }>(
    "/sync",
    { schema: { body: SyncBody } },
    async (request, reply) => {
      const token = request.headers.authorization?.replace("Bearer ", "");
      if (!token) {
        throw new UnauthorizedError("Authentication required. Please sign in.");
      }

      if (!prisma) {
        throw new AppError("Database client failed to initialize.", 500);
      }

      let supaData: { user: import("@supabase/supabase-js").User | null } | null =
        null;
      let supaError: unknown = null;
      try {
        const res = await supabaseAdmin.auth.getUser(token);
        supaData = res.data;
        supaError = res.error;
      } catch (thrownErr: unknown) {
        supaError = thrownErr;
      }

      if (supaError || !supaData || !supaData.user) {
        const upstreamCheck = inspectSupabaseAuthFailure(supaError);
        if (upstreamCheck.isUpstreamIssue) {
          void reportExternalServiceIssue({
            service: "supabase_auth",
            reason: upstreamCheck.reason,
            upstreamStatus: upstreamCheck.statusCode,
            rawError: supaError,
            endpoint: "POST /api/auth/sync",
          }).catch(() => {});
          throw new ServiceUnavailableError(
            "Authentication service is temporarily unavailable. Please try again in a moment.",
            "AUTH_SERVICE_UNAVAILABLE",
          );
        }
        throw new UnauthorizedError(
          supaError &&
            typeof supaError === "object" &&
            typeof (supaError as { message?: unknown }).message === "string"
            ? (supaError as { message: string }).message
            : "Invalid session.",
        );
      }
      markExternalServiceHealthy("supabase_auth");

      const supaUser = supaData.user;
      const { name } = request.body || {};

      // Security Gatekeeper: Ensure email has been confirmed via OTP or link before provisioning access
      const isEmailConfirmed =
        Boolean(supaUser.email_confirmed_at) ||
        Boolean(supaUser.confirmed_at);

      if (!isEmailConfirmed) {
        throw new UnauthorizedError(
          "Please verify your email address with the 6-digit OTP code before logging in.",
          "AUTH_EMAIL_NOT_CONFIRMED",
        );
      }

      // Check if Prisma user already exists
      let user = await prisma.user.findUnique({
        where: { id: supaUser.id },
        include: {
          workspaces: {
            include: { workspace: true },
          },
        },
      });

      let isNewUser = false;
      if (!user) {
        isNewUser = true;

        if (name) {
          const nameCheck = await checkNameSimilarity(name, supaUser.id);
          if (nameCheck.isSimilar) {
            throw new AppError(
              "Unable to register with this name. Please use your distinct full name or include your middle initial.",
              400,
              "DUPLICATE_NAME_SIMILARITY",
            );
          }
        }

        if (supaUser.email) {
          const emailCheck = await checkEmailSimilarity(supaUser.email, supaUser.id);
          if (emailCheck.isSimilar) {
            throw new AppError(
              "Unable to register with this email address. Please sign in or use a distinct email address.",
              400,
              "DUPLICATE_EMAIL_SIMILARITY",
            );
          }
        }

        // Auto-Healing: Check if email already exists with different ID
        const existingByEmail = await prisma.user.findUnique({
          where: { email: supaUser.email || "" },
          include: {
            workspaces: {
              include: { workspace: true },
            },
          },
        });

        if (existingByEmail) {
          // Security: Rely strictly on server-verified Supabase confirmation timestamps, never client-writable user_metadata
          const isEmailVerified =
            Boolean(supaUser.email_confirmed_at) || Boolean(supaUser.confirmed_at);

          if (isEmailVerified) {
            // Auto-Heal: The user exists in Prisma with a different ID (e.g. desynced local db).
            // Since the Supabase token is verified, this email is owned by the current request.
            // We safely update their User ID in Prisma to the new Supabase ID.
            // CRITICAL: Must update ALL FK references in a transaction BEFORE changing User.id
            // to prevent onDelete:Cascade from silently deleting workspace memberships.
            const oldId = existingByEmail.id;
            const newId = supaUser.id;
            console.log(
              `[AUTH/SYNC] Mismatch detected: email ${supaUser.email} has Prisma ID ${oldId} but Supabase ID ${newId}. Healing with FK cascade...`,
            );
            await prisma.$transaction(async (tx) => {
              // Update all FK references FIRST to prevent cascade delete (parameterized with Prisma.sql)
              await tx.$executeRaw(Prisma.sql`UPDATE "WorkspaceMember" SET "userId" = ${newId} WHERE "userId" = ${oldId}`);
              await tx.$executeRaw(Prisma.sql`UPDATE "Notification" SET "userId" = ${newId} WHERE "userId" = ${oldId}`);
              await tx.$executeRaw(Prisma.sql`UPDATE "MaintenanceMessage" SET "senderId" = ${newId} WHERE "senderId" = ${oldId}`);
              await tx.$executeRaw(Prisma.sql`UPDATE "Property" SET "ownerId" = ${newId} WHERE "ownerId" = ${oldId}`);
              // Now safe to update the User ID
              await tx.$executeRaw(Prisma.sql`UPDATE "User" SET id = ${newId} WHERE email = ${supaUser.email || ""}`);
            });

            // Security: Log auto-heal to audit trail — this is a high-risk operation
            // that could indicate an account takeover attempt if triggered unexpectedly.
            await SecurityService.logEvent(
              request.ip,
              "AUTO_HEAL_IDENTITY_MERGE",
              {
                email: supaUser.email,
                oldId,
                newId,
                emailVerified: true,
                action: "FK references migrated and User.id updated",
              },
            ).catch((err) => console.error("[AUTH/SYNC] Failed to log auto-heal event:", err));

            console.log(
              `[AUTH/SYNC] Healed user ${supaUser.email}: ${oldId} → ${newId} (all FK references updated)`,
            );

            // Fetch the updated user
            user = await prisma.user.findUnique({
              where: { id: supaUser.id },
              include: {
                workspaces: {
                  include: { workspace: true },
                },
              },
            });
          } else {
            // Security: Do NOT delete or update existing users if email is not verified.
            // This prevents account takeover via duplicate email registration.
            throw new AppError(
              "An account with this email already exists. Please contact support if you believe this is an error.",
              409,
              "DUPLICATE_EMAIL",
            );
          }
        }

        try {
          const userMetadata: any = supaUser.user_metadata || {};
          const userName = name || userMetadata.name || null;
          let userRole = userMetadata.role || "PROPERTY_MANAGER";
          if (userRole === "SUPER_ADMIN") {
            userRole = "PROPERTY_MANAGER";
          }

          // Check if this user already has workspace memberships (e.g. created as tenant by manager)
          const existingMemberships = await prisma.workspaceMember.findMany({
            where: { userId: supaUser.id },
          });

          if (existingMemberships.length > 0) {
            // User was pre-created (e.g. as a tenant) — use the role from their existing membership
            const memberRole = existingMemberships[0].role;
            user = await prisma.user.create({
              data: {
                id: supaUser.id,
                email: supaUser.email || "",
                name: userName,
                role: memberRole,
              },
              include: {
                workspaces: {
                  include: { workspace: true },
                },
              },
            });
          } else {
            // GATEKEEPER: If Supabase metadata indicates TENANT or LANDLORD,
            // this user must have been pre-registered by a manager with workspace
            // memberships. Since they have none, reject — do NOT create a default workspace.
            if (userRole === "TENANT" || userRole === "LANDLORD") {
              console.warn(
                `[AUTH/SYNC] REJECTED: ${supaUser.email} (${supaUser.id}) has role ${userRole} in metadata but no workspace memberships. Not registered by any manager.`,
              );
              throw new AppError(
                "Your account has not been set up by a property manager yet. Please contact your property manager to register your access.",
                403,
                "ACCOUNT_NOT_REGISTERED",
              );
            }
            // Brand new PROPERTY_MANAGER user — create without workspace (onboarding required)
            user = await prisma.user.create({
              data: {
                id: supaUser.id,
                email: supaUser.email || "",
                name: userName,
                role: userRole,
              },
              include: {
                workspaces: {
                  include: { workspace: true },
                },
              },
            });
          }
        } catch (createErr: any) {
          if (createErr instanceof AppError) {
            throw createErr;
          }
          throw new AppError(
            "Database profile setup failed.",
            500,
            "SYNC_DB_ERROR",
            createErr.message,
          );
        }

        if (isNewUser && user) {
          try {
            if ((fastify as any).io) {
              // Security: Emit only to admin room, not all connected sockets.
              // Stripped email to prevent PII broadcast.
              (fastify as any).io.to("super-admin").emit("USER_REGISTERED", {
                id: user.id,
                name: user.name,
              });
              console.log(
                `[AUTH/SYNC] Emitted USER_REGISTERED event for user ${user.id} to admin room`,
              );
            }
          } catch (ioErr) {
            console.error(
              "[AUTH/SYNC] Failed to emit USER_REGISTERED socket event:",
              ioErr,
            );
          }
        }
      }

      if (user && user.isActive === false) {
        throw new AppError(
          "Account has been deactivated. Contact support.",
          403,
          "ACCOUNT_DEACTIVATED",
        );
      }

      // GATEKEEPER: Reject existing TENANT/LANDLORD users with 0 workspace memberships
      if (user && (user.role === "TENANT" || user.role === "LANDLORD")) {
        const wsCount =
          (user as unknown as { workspaces?: unknown[] }).workspaces?.length ||
          0;
        if (wsCount === 0) {
          console.warn(
            `[AUTH/SYNC] REJECTED: Existing ${user.role} user ${user.email} (${user.id}) has 0 workspace memberships.`,
          );
          throw new AppError(
            "Your account has not been set up by a property manager yet. Please contact your property manager to register your access.",
            403,
            "ACCOUNT_NOT_REGISTERED",
          );
        }
      }

      await reconcileUserWorkspaces(user);

      const u = user as unknown as {
        workspaces?: Array<{ role: string; workspaceId: string }>;
        role: string;
      };

      const mustChange = supaUser?.user_metadata?.mustChangePassword === true;
      const primaryWS = getPrimaryWorkspace(u.workspaces);
      const isOnboarded = Boolean(u.workspaces && u.workspaces.length > 0);
      const bankDetails = extractBankDetails(primaryWS);
      const userWithWorkspaces = {
        ...user,
        role: primaryWS?.role || user.role || "PROPERTY_MANAGER",
        globalRole: u.role,
        workspaceId: primaryWS?.workspaceId || null,
        isOnboarded,
        mustChangePassword: mustChange,
        ...bankDetails,
      };

      const isProd = process.env.NODE_ENV === "production";
      if (token) {
        reply.setCookie(SESSION_COOKIE_NAME, token, getSessionCookieOptions(isProd));
      }

      return reply.send({ user: userWithWorkspaces });
    },
  );

  // Get current user (higher limit than /login brute-force limit so dashboard reloads don't lock users out)
  server.get(
    "/me",
    {
      schema: {},
      config: { rateLimit: { max: 60, timeWindow: "1 minute" } },
    },
    async (request, reply) => {
    const token =
      request.headers.authorization?.replace("Bearer ", "") ||
      (request.cookies as Record<string, string> | undefined)?.[SESSION_COOKIE_NAME];
    if (!token) throw new UnauthorizedError();

    const now = Date.now();
    const cached = getMeCache(token);
    if (cached && cached.expiresAt > now) {
      return reply.send(cached.response);
    }

    // First verify the token is valid
    const { data: supaData, error: supaError } =
      await supabaseAdmin.auth.getUser(token);
    const supaUser = supaData?.user;
    if (supaError || !supaUser) throw new UnauthorizedError("Invalid token");

    // Fetch profile from Prisma
    const user = await prisma.user.findUnique({
      where: { id: supaUser.id },
      include: { workspaces: { include: { workspace: true } } },
    });

    await reconcileUserWorkspaces(user);

    // Security: Reject deactivated/banned users on /me
    if (user && user.isActive === false) {
      return reply
        .status(403)
        .send({ error: "Account has been deactivated. Contact support." });
    }

    const freshMeta = supaUser.user_metadata;
    const mustChange = freshMeta?.mustChangePassword === true;
    const primaryWS = getPrimaryWorkspace(user?.workspaces as any);
    let role = primaryWS?.role || user?.role || "TENANT";
    if (role === "SUPER_ADMIN" && user?.role !== "SUPER_ADMIN") {
      role = "TENANT";
    }
    const workspaceId = primaryWS?.workspaceId || null;
    const isOnboarded = Boolean(user?.workspaces && user.workspaces.length > 0);
    const bankDetails = extractBankDetails(primaryWS);

    const sanitizedWorkspaces =
      role === "TENANT" && user?.workspaces
        ? user.workspaces.map((wm) => ({
            ...wm,
            workspace: {
              id: wm.workspace.id,
              name: wm.workspace.name,
              allowPartialPayments: wm.workspace.allowPartialPayments,
            },
          }))
        : user?.workspaces;

    const responseBody = {
      user: user
        ? {
            ...user,
            workspaces: sanitizedWorkspaces,
            role,
            globalRole: user.role,
            workspaceId,
            isOnboarded,
            mustChangePassword: mustChange,
            ...bankDetails,
          }
        : null,
    };

    setBoundedMeCache(token, responseBody, now + 30 * 1000);

    return reply.send(responseBody);
  });

  // Register Property Manager (called by mobile app and web)
  server.post<{ Body: Static<typeof RegisterBody> }>(
    "/register",
    {
      preHandler: costGuard("auth.register"),
      schema: { body: RegisterBody },
      config: { rateLimit: { max: 3, timeWindow: "1 minute" } },
    },
    async (request, reply) => {
      const { name, email, password } = request.body;
      const cleanEmail = email.toLowerCase().trim();
      const cleanName = name.trim();

      if (!isStrongPassword(password)) {
        throw new AppError(
          "Password must be at least 8 characters and include uppercase, lowercase, number, and special character.",
          400,
          "INVALID_PASSWORD",
        );
      }

      // Check if email is already registered in Prisma
      const existingPrismaUser = await prisma.user.findUnique({
        where: { email: cleanEmail },
      });

      if (existingPrismaUser) {
        throw new AppError(
          "An account with this email already exists. Please sign in instead.",
          400,
          "USER_ALREADY_EXISTS",
        );
      }

      // Check Full Name similarity (duplicate protection without leaking similarity percentage)
      const nameCheck = await checkNameSimilarity(cleanName);
      if (nameCheck.isSimilar) {
        throw new AppError(
          "Please use your distinct full name or include your middle initial.",
          400,
          "DUPLICATE_NAME_SIMILARITY",
        );
      }

      // Check Email similarity (duplicate protection without leaking similarity percentage)
      const emailCheck = await checkEmailSimilarity(cleanEmail);
      if (emailCheck.isSimilar) {
        throw new AppError(
          "Unable to complete registration with this email address. Please sign in or use a different email.",
          400,
          "DUPLICATE_EMAIL_SIMILARITY",
        );
      }

      // Resolve or provision the unconfirmed Supabase Auth user without invoking Supabase's built-in mailer
      let targetSupaUserId: string | null = null;
      const existingSupaUser = await findSupabaseUserByEmail(cleanEmail);

      if (existingSupaUser) {
        const isOrphan = await isOrphanedSupabaseAccount(
          existingSupaUser.id,
          cleanEmail,
        );
        if (!isOrphan) {
          throw new AppError(
            "An account with this email already exists. Please sign in instead.",
            400,
            "USER_ALREADY_EXISTS",
          );
        }

        const isAlreadyConfirmed =
          Boolean(existingSupaUser.email_confirmed_at) ||
          Boolean(existingSupaUser.confirmed_at);

        if (isAlreadyConfirmed) {
          // Heal orphaned Supabase Auth record left over from a deleted account so the email can re-register cleanly
          const { error: delErr } = await supabaseAdmin.auth.admin.deleteUser(
            existingSupaUser.id,
          );
          if (delErr) {
            request.log.error(
              { err: delErr, email: cleanEmail },
              "[Auth/Register] Failed to purge orphaned Supabase Auth account",
            );
            throw new AppError(
              "Unable to initialize registration for this email. Please contact support.",
              500,
              "REGISTRATION_FAILED",
            );
          }
        } else {
          // Refresh password and metadata on an unconfirmed pending signup attempt
          const { data: updatedData, error: updateErr } =
            await supabaseAdmin.auth.admin.updateUserById(existingSupaUser.id, {
              password,
              user_metadata: {
                ...(existingSupaUser.user_metadata || {}),
                name: cleanName,
                role: "PROPERTY_MANAGER",
              },
            });
          if (updateErr || !updatedData?.user) {
            const upstreamCheck = inspectSupabaseAuthFailure(updateErr);
            if (upstreamCheck.isUpstreamIssue) {
              void reportExternalServiceIssue({
                service: "supabase_auth",
                reason: upstreamCheck.reason,
                upstreamStatus: upstreamCheck.statusCode,
                rawError: updateErr,
                endpoint: "POST /api/auth/register",
              }).catch(() => {});
              throw new ServiceUnavailableError(
                "Account registration service is temporarily unavailable. Please try again shortly.",
                "AUTH_SERVICE_UNAVAILABLE",
              );
            }
            throw new AppError(
              updateErr?.message || "Registration failed. Please try again.",
              400,
              "REGISTRATION_FAILED",
            );
          }
          targetSupaUserId = updatedData.user.id;
        }
      }

      if (!targetSupaUserId) {
        let createdData: { user: import("@supabase/supabase-js").User | null } | null =
          null;
        let createErr: unknown = null;
        try {
          const res = await supabaseAdmin.auth.admin.createUser({
            email: cleanEmail,
            password,
            email_confirm: false,
            user_metadata: {
              name: cleanName,
              role: "PROPERTY_MANAGER",
            },
          });
          createdData = res.data;
          createErr = res.error;
        } catch (thrownErr: unknown) {
          createErr = thrownErr;
        }

        if (createErr || !createdData?.user) {
          const upstreamCheck = inspectSupabaseAuthFailure(createErr);
          if (upstreamCheck.isUpstreamIssue) {
            void reportExternalServiceIssue({
              service: "supabase_auth",
              reason: upstreamCheck.reason,
              upstreamStatus: upstreamCheck.statusCode,
              rawError: createErr,
              endpoint: "POST /api/auth/register",
            }).catch(() => {});
            throw new ServiceUnavailableError(
              "Account registration service is temporarily unavailable. Please try again shortly.",
              "AUTH_SERVICE_UNAVAILABLE",
            );
          }
          throw new AppError(
            createErr &&
              typeof createErr === "object" &&
              typeof (createErr as { message?: unknown }).message === "string"
              ? (createErr as { message: string }).message
              : "Registration failed. Please try again.",
            400,
            "REGISTRATION_FAILED",
          );
        }
        targetSupaUserId = createdData.user.id;
      }

      await reserveSpend("auth_email");

      try {
        await issueAndSendEmailOtp({
          email: cleanEmail,
          userId: targetSupaUserId,
          recipientName: cleanName,
          purpose: "signup",
        });
      } catch (mailErr: unknown) {
        request.log.error(
          { err: mailErr, email: cleanEmail },
          "[Auth/Register] OTP email delivery failed across all mailer channels",
        );
        throw new ServiceUnavailableError(
          "We could not deliver your verification email right now. Please try again shortly.",
          "EMAIL_DELIVERY_FAILED",
        );
      }

      // Manager Registration: Email confirmation is mandatory before gaining access
      return reply.send({
        success: true,
        requiresEmailConfirmation: true,
        message:
          "Registration Successful! Please enter the 6-digit OTP code sent to your email to verify your account.",
      });
    },
  );

  // Security: Uniform non-enumerating responses on public pre-check endpoints
  // (prevents unauthenticated user enumeration and full-table Levenshtein DoS)
  server.post<{ Body: Static<typeof CheckNameBody> }>(
    "/check-name",
    {
      schema: { body: CheckNameBody },
      config: { rateLimit: { max: 5, timeWindow: "1 minute" } },
    },
    async (_request, reply) => {
      return reply.send({
        available: true,
        message: "Verified.",
      });
    },
  );

  server.post<{ Body: Static<typeof CheckEmailBody> }>(
    "/check-email-similarity",
    {
      schema: { body: CheckEmailBody },
      config: { rateLimit: { max: 5, timeWindow: "1 minute" } },
    },
    async (_request, reply) => {
      return reply.send({
        available: true,
        message: "Verified.",
      });
    },
  );

  // Verify OTP for Signup or Email confirmation (called by mobile app or web)
  server.post<{ Body: Static<typeof VerifyOtpBody> }>(
    "/verify-otp",
    {
      schema: { body: VerifyOtpBody },
      config: { rateLimit: { max: 5, timeWindow: "1 minute" } },
    },
    async (request, reply) => {
      const { email, token, type } = request.body;
      const cleanEmail = email.toLowerCase().trim();
      const cleanToken = token.trim();
      const otpType = (type || "signup").toLowerCase().trim();

      const customOutcome = await verifyIssuedEmailOtp({
        email: cleanEmail,
        token: cleanToken,
        purpose: otpType,
      });

      if (customOutcome.status === "EXPIRED") {
        throw new AppError(
          "Verification code has expired. Please request a new code.",
          400,
          "OTP_EXPIRED",
        );
      }

      if (customOutcome.status === "MAX_ATTEMPTS_EXCEEDED") {
        throw new AppError(
          "Too many incorrect attempts. Please request a fresh verification code.",
          429,
          "OTP_MAX_ATTEMPTS",
        );
      }

      if (customOutcome.status === "INVALID_CODE") {
        throw new AppError(
          "Invalid verification code. Please check the 6-digit code and try again.",
          400,
          "INVALID_OTP",
        );
      }

      let verifiedSupaUser: {
        id: string;
        user_metadata?: Record<string, unknown>;
      } | null = null;
      let activeSession: {
        access_token: string;
        refresh_token: string;
        expires_in?: number;
        token_type?: string;
        user?: unknown;
      } | null = null;

      if (customOutcome.status === "VERIFIED") {
        const { data: confirmedData, error: confirmErr } =
          await supabaseAdmin.auth.admin.updateUserById(customOutcome.userId, {
            email_confirm: true,
          });

        if (confirmErr || !confirmedData?.user) {
          throw new AppError(
            confirmErr?.message || "Failed to confirm user email.",
            500,
            "EMAIL_CONFIRM_FAILED",
          );
        }

        verifiedSupaUser = {
          id: confirmedData.user.id,
          user_metadata:
            (confirmedData.user.user_metadata as Record<string, unknown>) || {},
        };

        // Mint an authenticated Supabase session without altering the user's password
        const { data: linkData, error: linkErr } =
          await supabaseAdmin.auth.admin.generateLink({
            type: "magiclink",
            email: cleanEmail,
          });

        if (!linkErr && linkData?.properties?.hashed_token) {
          const { data: mintedSession } =
            await createSupabaseAuthClient().auth.verifyOtp({
              token_hash: linkData.properties.hashed_token,
              type: "magiclink",
            });
          if (mintedSession?.session) {
            activeSession = mintedSession.session;
          }
        }
      } else {
        // Fallback for any in-flight legacy Supabase Auth OTP token
        const { data, error } = await createSupabaseAuthClient().auth.verifyOtp({
          email: cleanEmail,
          token: cleanToken,
          type: otpType as "signup" | "email_change" | "recovery" | "email",
        });

        if (error || !data.user) {
          throw new AppError(
            error?.message || "Invalid or expired OTP verification code.",
            400,
            "INVALID_OTP",
          );
        }

        verifiedSupaUser = {
          id: data.user.id,
          user_metadata:
            (data.user.user_metadata as Record<string, unknown>) || {},
        };
        activeSession = data.session;
      }

      // Ensure user profile exists in Prisma
      let user = await prisma.user.findUnique({
        where: { id: verifiedSupaUser.id },
      });

      if (!user) {
        user = await prisma.user.findUnique({
          where: { email: cleanEmail },
        });
      }

      if (!user) {
        const rawRole = verifiedSupaUser.user_metadata?.role;
        const allowedRoles = new Set(["PROPERTY_MANAGER", "LANDLORD", "TENANT"]);
        const role =
          typeof rawRole === "string" && allowedRoles.has(rawRole)
            ? (rawRole as "PROPERTY_MANAGER" | "LANDLORD" | "TENANT")
            : "PROPERTY_MANAGER";
        const rawName = verifiedSupaUser.user_metadata?.name;
        const name =
          typeof rawName === "string" && rawName.trim().length > 0
            ? rawName.trim()
            : cleanEmail.split("@")[0];

        user = await prisma.user.create({
          data: {
            id: verifiedSupaUser.id,
            email: cleanEmail,
            name,
            role,
            isActive: true,
          },
        });
      }

      const isProd = process.env.NODE_ENV === "production";
      if (activeSession?.access_token) {
        reply.setCookie(
          SESSION_COOKIE_NAME,
          activeSession.access_token,
          getSessionCookieOptions(isProd),
        );
      }

      return reply.send({
        success: true,
        message:
          "Email verified successfully! You can now log into your account.",
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
        },
        session: activeSession,
        access_token: activeSession?.access_token,
      });
    },
  );

  // Resend OTP code to registered email
  server.post<{ Body: Static<typeof ResendOtpBody> }>(
    "/resend-otp",
    {
      preHandler: costGuard("auth.resend-otp"),
      schema: { body: ResendOtpBody },
      config: { rateLimit: { max: 2, timeWindow: "1 minute" } },
    },
    async (request, reply) => {
      const { email, type, name, password } = request.body;
      const cleanEmail = email.toLowerCase().trim();
      const resendType: "signup" | "email_change" =
        type === "email_change" ? "email_change" : "signup";

      const UNIFORM_RESEND_RESPONSE = {
        success: true,
        message:
          "If a pending verification exists for this email, a fresh 6-digit OTP code has been sent.",
      };

      const existingSupaUser = await findSupabaseUserByEmail(cleanEmail);
      if (!existingSupaUser) {
        return reply.send(UNIFORM_RESEND_RESPONSE);
      }

      let targetUserId = existingSupaUser.id;
      const metaName = existingSupaUser.user_metadata?.name;
      let recipientName =
        name?.trim() ||
        (typeof metaName === "string" ? metaName : null);

      const isAlreadyConfirmed =
        Boolean(existingSupaUser.email_confirmed_at) ||
        Boolean(existingSupaUser.confirmed_at);

      if (isAlreadyConfirmed && resendType === "signup") {
        const isOrphan = await isOrphanedSupabaseAccount(
          existingSupaUser.id,
          cleanEmail,
        );
        if (!isOrphan) {
          return reply.send(UNIFORM_RESEND_RESPONSE);
        }

        if (!password || !isStrongPassword(password)) {
          throw new AppError(
            "Your registration session expired. Please click 'Change Email' and submit the registration form again.",
            400,
            "REGISTRATION_SESSION_EXPIRED",
          );
        }

        const { error: delErr } = await supabaseAdmin.auth.admin.deleteUser(
          existingSupaUser.id,
        );
        if (delErr) {
          throw new AppError(
            "Unable to refresh registration for this email. Please try again.",
            500,
            "RESEND_OTP_FAILED",
          );
        }

        const cleanName = recipientName || cleanEmail.split("@")[0];
        const { data: recreated, error: createErr } =
          await supabaseAdmin.auth.admin.createUser({
            email: cleanEmail,
            password,
            email_confirm: false,
            user_metadata: {
              name: cleanName,
              role: "PROPERTY_MANAGER",
            },
          });

        if (createErr || !recreated?.user) {
          throw new AppError(
            createErr?.message || "Failed to initialize account verification.",
            400,
            "RESEND_OTP_FAILED",
          );
        }

        targetUserId = recreated.user.id;
        recipientName = cleanName;
      }

      await reserveSpend("auth_email");

      try {
        await issueAndSendEmailOtp({
          email: cleanEmail,
          userId: targetUserId,
          recipientName,
          purpose: resendType,
        });
      } catch (mailErr: unknown) {
        request.log.error(
          { err: mailErr, email: cleanEmail },
          "[Auth/ResendOtp] OTP email delivery failed across all mailer channels",
        );
        throw new ServiceUnavailableError(
          "We could not deliver your verification email right now. Please try again shortly.",
          "EMAIL_DELIVERY_FAILED",
        );
      }

      return reply.send({
        success: true,
        message: "A fresh 6-digit OTP code has been sent to your email.",
      });
    },
  );

  // Unified Login (Web & Mobile with centralized security tracking & lockout shield)
  server.post<{ Body: Static<typeof LoginBody> }>(
    "/login",
    {
      schema: { body: LoginBody },
      config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
    },
    async (request, reply) => {
      const { email, password, client } = request.body;
      if (!isValidEmail(email)) {
        return reply.status(400).send({
          success: false,
          error: {
            message: "Please enter a valid email address.",
            code: "VALIDATION_ERROR",
            requestId: request.id,
          },
        });
      }
      const userAgent = request.headers["user-agent"] || "unknown";
      const isMobileClient =
        client === "mobile" ||
        (!client && (userAgent.includes("Dart") || userAgent.includes("Flutter")));

      // Security: Use Fastify's trusted-proxy IP resolution (trustProxy: 1), never raw client-spoofable X-Forwarded-For
      const clientIp = request.ip;

      // 1. Check Active Lockout Shield
      const lockout = SecurityService.isAccountOrIpLockedOut(email, clientIp);
      if (lockout.isLocked) {
        return reply.status(429).send({
          error: "Account Locked",
          code: "ACCOUNT_LOCKED_OUT",
          message: lockout.reason,
          remainingSeconds: lockout.remainingSeconds,
        });
      }

      let signInData: {
        user: import("@supabase/supabase-js").User | null;
        session: import("@supabase/supabase-js").Session | null;
      } | null = null;
      let signInError: unknown = null;
      try {
        const res = await createSupabaseAuthClient().auth.signInWithPassword({
          email,
          password,
        });
        signInData = res.data;
        signInError = res.error;
      } catch (thrownErr: unknown) {
        signInError = thrownErr;
      }

      if (signInError || !signInData?.user || !signInData?.session) {
        const upstreamCheck = inspectSupabaseAuthFailure(signInError);
        if (upstreamCheck.isUpstreamIssue) {
          void reportExternalServiceIssue({
            service: "supabase_auth",
            reason: upstreamCheck.reason,
            upstreamStatus: upstreamCheck.statusCode,
            rawError: signInError,
            endpoint: "POST /api/auth/login",
          }).catch(() => {});

          throw new ServiceUnavailableError(
            "Sign-in service is temporarily unavailable. Your account has not been locked—please try again shortly.",
            "AUTH_SERVICE_UNAVAILABLE",
          );
        }

        const rawReason =
          signInError &&
          typeof signInError === "object" &&
          typeof (signInError as { message?: unknown }).message === "string"
            ? (signInError as { message: string }).message
            : "Invalid credentials";

        // Record failed attempt, trigger lockout if threshold exceeded, and alert Super Admins
        const failureResult = await SecurityService.recordFailedLogin(
          email,
          clientIp,
          rawReason,
          {
            userAgent,
            client: client || (isMobileClient ? "mobile" : "web"),
          },
        );

        if (failureResult.isLocked) {
          return reply.status(429).send({
            error: "Account Locked",
            code: "ACCOUNT_LOCKED_OUT",
            message:
              "Too many failed login attempts. Your access is temporarily locked for 3 hours for security protection.",
            remainingSeconds: 10800,
          });
        }

        throw new UnauthorizedError(
          `Invalid credentials. ${failureResult.attemptsRemaining} attempts remaining before temporary lockout.`,
          "AUTH_INVALID_CREDENTIALS",
        );
      }

      markExternalServiceHealthy("supabase_auth");
      const data = { user: signInData.user, session: signInData.session };

      // Security: Reset failure counter on successful authentication and record audit log
      SecurityService.recordSuccessfulLogin(email, clientIp, {
        userAgent,
        client: client || (isMobileClient ? "mobile" : "web"),
      });

      // Security: Enforce that email must be confirmed via server-verified Supabase timestamps (never client-writable user_metadata)
      const isEmailConfirmed =
        Boolean(data.user.email_confirmed_at) ||
        Boolean(data.user.confirmed_at);

      if (!isEmailConfirmed) {
        throw new UnauthorizedError(
          "Please verify your email address before logging in. Check your inbox for the confirmation link.",
          "AUTH_EMAIL_NOT_CONFIRMED",
        );
      }

      // Get the user profile from Prisma to include roles/workspaces
      let user = await prisma.user.findUnique({
        where: { id: data.user.id },
        include: {
          workspaces: {
            include: { workspace: true },
          },
        },
      });

      if (!user) {
        if (isMobileClient) {
          // GATEKEEPER: Mobile app is for TENANT, LANDLORD, and PROPERTY_MANAGER users. Check Supabase metadata first.
          const metadataRole =
            data.user.user_metadata?.role || "PROPERTY_MANAGER";
          if (
            metadataRole !== "TENANT" &&
            metadataRole !== "LANDLORD" &&
            metadataRole !== "PROPERTY_MANAGER"
          ) {
            console.warn(
              `[AUTH/LOGIN] REJECTED: Unregistered user ${data.user.email} (${data.user.id}) has metadata role ${metadataRole} attempting mobile login.`,
            );
            throw new AppError(
              "This mobile app is for tenants, landlords, and property managers only.",
              403,
              "TENANT_ONLY_APP",
            );
          }

          // Check if this user was properly registered by a manager
          const existingMembership = await prisma.workspaceMember.findFirst({
            where: { userId: data.user.id },
            select: { role: true, workspaceId: true },
          });

          if (!existingMembership) {
            if (metadataRole === "PROPERTY_MANAGER") {
              const newUser = await prisma.user.create({
                data: {
                  id: data.user.id,
                  email: data.user.email!,
                  name: data.user.user_metadata?.name || null,
                  role: "PROPERTY_MANAGER",
                },
                include: {
                  workspaces: {
                    include: { workspace: true },
                  },
                },
              });

              const mustChange =
                data.user.user_metadata?.mustChangePassword === true;
              return reply.send({
                access_token: data.session.access_token,
                session: {
                  access_token: data.session.access_token,
                  refresh_token: data.session.refresh_token,
                  expires_in: data.session.expires_in,
                  token_type: data.session.token_type,
                  user: data.session.user,
                },
                user: {
                  ...newUser,
                  role: "PROPERTY_MANAGER",
                  globalRole: newUser.role,
                  workspaceId: null,
                  isOnboarded: false,
                  mustChangePassword: mustChange,
                },
              });
            }

            console.warn(
              `[AUTH/LOGIN] REJECTED: ${data.user.email} (${data.user.id}) authenticated but has no workspace membership. Not registered by any manager.`,
            );
            throw new AppError(
              "Your account has not been set up by a property manager yet. Please contact your property manager to register your access.",
              403,
              "ACCOUNT_NOT_REGISTERED",
            );
          }

          if (
            existingMembership.role !== "TENANT" &&
            existingMembership.role !== "LANDLORD" &&
            existingMembership.role !== "PROPERTY_MANAGER"
          ) {
            console.warn(
              `[AUTH/LOGIN] REJECTED: New user ${data.user.email} (${data.user.id}) has role ${existingMembership.role} attempting mobile login.`,
            );
            throw new AppError(
              "This mobile app is for tenants, landlords, and property managers only.",
              403,
              "TENANT_ONLY_APP",
            );
          }

          let role = (existingMembership.role ||
            data.user.user_metadata?.role ||
            "TENANT") as string;
          if (role === "SUPER_ADMIN") {
            role = "TENANT";
          }
          const newUser = await prisma.user.create({
            data: {
              id: data.user.id,
              email: data.user.email!,
              name: data.user.user_metadata?.name || null,
              role: role as any,
            },
            include: {
              workspaces: {
                include: { workspace: true },
              },
            },
          });

          const isProd = process.env.NODE_ENV === "production";
          reply.setCookie(
            SESSION_COOKIE_NAME,
            data.session.access_token,
            getSessionCookieOptions(isProd),
          );

          const mustChange =
            data.user.user_metadata?.mustChangePassword === true;
          return reply.send({
            access_token: data.session.access_token,
            session: {
              access_token: data.session.access_token,
              refresh_token: data.session.refresh_token,
              expires_in: data.session.expires_in,
              token_type: data.session.token_type,
              user: data.session.user,
            },
            user: {
              ...newUser,
              role,
              globalRole: newUser.role,
              workspaceId: existingMembership.workspaceId,
              mustChangePassword: mustChange,
            },
          });
        } else {
          // Security: NEVER elevate to SUPER_ADMIN from client-writable Supabase user_metadata.
          // Super Admin accounts must only be promoted directly in the database.
          user = await prisma.user.create({
            data: {
              id: data.user.id,
              email: data.user.email!,
              name: data.user.user_metadata?.name || null,
              role: "PROPERTY_MANAGER",
            },
            include: {
              workspaces: {
                include: { workspace: true },
              },
            },
          });
        }
      }

      // Security: Reject deactivated/banned accounts during login
      if (user.isActive === false) {
        throw new AppError(
          "Account has been deactivated. Contact support.",
          403,
          "ACCOUNT_DEACTIVATED",
        );
      }

      // Mobile app specific gating
      if (isMobileClient) {
        if (
          user.role !== "TENANT" &&
          user.role !== "LANDLORD" &&
          user.role !== "PROPERTY_MANAGER"
        ) {
          console.warn(
            `[AUTH/LOGIN] REJECTED: ${user.email} (${user.id}) is ${user.role} — mobile app does not support this role.`,
          );
          throw new AppError(
            "This mobile app is for tenants, landlords, and property managers only.",
            403,
            "TENANT_ONLY_APP",
          );
        }

        let wsCount = (user.workspaces as unknown[])?.length || 0;

        if (wsCount === 0 && user.role !== "PROPERTY_MANAGER") {
          console.warn(
            `[AUTH/LOGIN] REJECTED: User ${user.email} (${user.id}) has role ${user.role} but 0 workspace memberships.`,
          );
          throw new AppError(
            "Your account has not been set up by a property manager yet. Please contact your property manager to register your access.",
            403,
            "ACCOUNT_NOT_REGISTERED",
          );
        }
      }

      await reconcileUserWorkspaces(user);

      const mustChange = data.user.user_metadata?.mustChangePassword === true;
      const primaryWS = getPrimaryWorkspace(user.workspaces as any);
      const role = primaryWS?.role || user.role || "PROPERTY_MANAGER";
      const workspaceId = primaryWS?.workspaceId || null;
      const wsCount = (user.workspaces as unknown[])?.length || 0;
      const isOnboarded = wsCount > 0;

      const isProd = process.env.NODE_ENV === "production";
      reply.setCookie(
        SESSION_COOKIE_NAME,
        data.session.access_token,
        getSessionCookieOptions(isProd),
      );

      const bankDetails = extractBankDetails(primaryWS);

      return reply.send({
        access_token: data.session.access_token,
        session: {
          access_token: data.session.access_token,
          refresh_token: data.session.refresh_token,
          expires_in: data.session.expires_in,
          token_type: data.session.token_type,
          user: data.session.user,
        },
        user: {
          ...user,
          role,
          globalRole: user.role,
          workspaceId,
          isOnboarded,
          mustChangePassword: mustChange,
          ...bankDetails,
        },
      });
    },
  );

  // Change password (for first-login forced password change or authenticated update)
  server.post<{ Body: Static<typeof ChangePasswordBody> }>(
    "/change-password",
    { schema: { body: ChangePasswordBody } },
    async (request, reply) => {
      const token =
        request.headers.authorization?.replace("Bearer ", "") ||
        (request.cookies as Record<string, string> | undefined)?.[SESSION_COOKIE_NAME];
      if (!token) throw new UnauthorizedError();

      const { currentPassword, newPassword } = request.body;

      // Enforce full password complexity policy
      const hasMinLength = newPassword.length >= 8;
      const hasUppercase = /[A-Z]/.test(newPassword);
      const hasLowercase = /[a-z]/.test(newPassword);
      const hasNumber = /[0-9]/.test(newPassword);
      const hasSpecial = /[!@#$%^&*()_+\[\]{};':"\\|,.<>\/?~`-]/.test(newPassword);
      if (!hasMinLength || !hasUppercase || !hasLowercase || !hasNumber || !hasSpecial) {
        throw new AppError(
          "Password must be at least 8 characters and include uppercase, lowercase, number, and special character.",
          400,
          "INVALID_PASSWORD",
        );
      }

      // Verify the token and get the user
      const { data: supaData, error: supaError } =
        await supabaseAdmin.auth.getUser(token);
      if (supaError || !supaData?.user) {
        throw new UnauthorizedError("Invalid session");
      }

      const dbUser = await prisma.user.findUnique({
        where: { id: supaData.user.id },
        select: { id: true, isActive: true },
      });
      if (dbUser && dbUser.isActive === false) {
        throw new AppError("Account has been deactivated. Contact support.", 403);
      }

      const userEmail = supaData.user.email;
      const isForcedChange = supaData.user.user_metadata?.mustChangePassword === true;

      // Require current password verification for non-forced password changes
      if (!isForcedChange) {
        if (!currentPassword) {
          throw new AppError(
            "Current password is required to change your password.",
            400,
            "CURRENT_PASSWORD_REQUIRED",
          );
        }
        const { error: verifyErr } =
          await createSupabaseAuthClient().auth.signInWithPassword({
            email: userEmail!,
            password: currentPassword,
          });
        if (verifyErr) {
          throw new UnauthorizedError("Current password is incorrect.");
        }
      }

      // Update the password and clear the mustChangePassword flag
      const { error: updateError } =
        await supabaseAdmin.auth.admin.updateUserById(supaData.user.id, {
          password: newPassword,
          user_metadata: {
            ...supaData.user.user_metadata,
            mustChangePassword: false,
          },
        });

      if (updateError) {
        throw new AppError("Failed to update password.", 500);
      }

      // Invalidate previous session token caches
      invalidateAuthCacheForToken(token);
      deleteMeCache(token);

      // Re-authenticate with the new password to get a fresh token
      const { data: loginData, error: loginError } =
        await createSupabaseAuthClient().auth.signInWithPassword({
          email: userEmail!,
          password: newPassword,
        });

      if (loginError || !loginData.session) {
        // Password was changed but re-login failed — user will need to log in manually
        return reply.send({
          success: true,
          message: "Password updated. Please log in again.",
        });
      }

      const isProd = process.env.NODE_ENV === "production";
      reply.setCookie(
        SESSION_COOKIE_NAME,
        loginData.session.access_token,
        getSessionCookieOptions(isProd),
      );

      // Get user profile from Prisma
      const user = await prisma.user.findUnique({
        where: { id: supaData.user.id },
        include: { workspaces: { include: { workspace: true } } },
      });

      await reconcileUserWorkspaces(user);

      const primaryWS = getPrimaryWorkspace(user?.workspaces as any);
      let role =
        primaryWS?.role || user?.role || "TENANT";
      if (role === "SUPER_ADMIN" && user?.role !== "SUPER_ADMIN") {
        role = "TENANT";
      }
      const workspaceId = primaryWS?.workspaceId || null;

      return reply.send({
        success: true,
        access_token: loginData.session.access_token,
        user: {
          ...user,
          role,
          globalRole: user?.role,
          workspaceId,
          mustChangePassword: false,
        },
      });
    },
  );

  // Update User Profile details (supports both Bearer token & HttpOnly session cookie)
  server.put<{ Body: Static<typeof UpdateProfileBody> }>(
    "/profile",
    { schema: { body: UpdateProfileBody } },
    async (request, reply) => {
      const bearerToken = request.headers.authorization?.replace("Bearer ", "");
      const cookieToken = (
        request.cookies as Record<string, string> | undefined
      )?.[SESSION_COOKIE_NAME];
      const token = bearerToken || cookieToken;
      if (!token) throw new UnauthorizedError();

      const { data: supaData, error: supaError } =
        await supabaseAdmin.auth.getUser(token);
      if (supaError || !supaData?.user) {
        throw new UnauthorizedError("Invalid session");
      }

      const userId = supaData.user.id;
      const existingStatus = await prisma.user.findUnique({
        where: { id: userId },
        select: { isActive: true },
      });
      if (existingStatus && existingStatus.isActive === false) {
        throw new AppError("Account has been deactivated. Contact support.", 403);
      }
      const { name, address, occupation, bankCode, accountNumber, accountName } =
        request.body;

      const hasBankUpdate =
        bankCode !== undefined ||
        accountNumber !== undefined ||
        accountName !== undefined;

      if (hasBankUpdate) {
        throw new AppError(
          "Rent collection bank accounts are managed per-Landlord only. Workspace or Manager bank accounts are not allowed.",
          403,
          "FORBIDDEN",
        );
      }

      const trimmedName = name?.trim();
      const trimmedAddress = address?.trim();
      const trimmedOccupation = occupation?.trim();

      if (trimmedName !== undefined && trimmedName.length === 0) {
        throw new AppError("Full name cannot be empty.", 400, "VALIDATION_ERROR");
      }
      if (trimmedAddress !== undefined && trimmedAddress.length > 0 && trimmedAddress.length < 3) {
        throw new AppError("Address must be at least 3 characters.", 400, "VALIDATION_ERROR");
      }
      if (
        trimmedOccupation !== undefined &&
        trimmedOccupation.length > 0 &&
        trimmedOccupation.length < 2
      ) {
        throw new AppError("Occupation must be at least 2 characters.", 400, "VALIDATION_ERROR");
      }

      const prismaUpdateData: {
        name?: string;
        address?: string | null;
        occupation?: string | null;
      } = {};
      if (trimmedName !== undefined) prismaUpdateData.name = trimmedName;
      if (trimmedAddress !== undefined) {
        prismaUpdateData.address = trimmedAddress.length === 0 ? null : trimmedAddress;
      }
      if (trimmedOccupation !== undefined) {
        prismaUpdateData.occupation = trimmedOccupation.length === 0 ? null : trimmedOccupation;
      }

      if (Object.keys(prismaUpdateData).length > 0) {
        await prisma.user.update({
          where: { id: userId },
          data: prismaUpdateData,
        });
      }

      if (trimmedName !== undefined) {
        // Also update Supabase metadata
        await supabaseAdmin.auth.admin.updateUserById(userId, {
          user_metadata: {
            ...supaData.user.user_metadata,
            name: trimmedName,
          },
        });
      }

      // Invalidate cache across both bearer and cookie tokens
      deleteMeCache(token);
      invalidateAuthCacheForToken(token);
      if (cookieToken && cookieToken !== token) {
        deleteMeCache(cookieToken);
        invalidateAuthCacheForToken(cookieToken);
      }

      // Re-fetch updated user profile
      const updatedUser = await prisma.user.findUnique({
        where: { id: userId },
        include: { workspaces: { include: { workspace: true } } },
      });

      await reconcileUserWorkspaces(updatedUser);

      const updatedPrimaryWS = getPrimaryWorkspace(updatedUser?.workspaces as any);
      const role = updatedPrimaryWS?.role || supaData.user.user_metadata?.role || "TENANT";
      const bankDetails = extractBankDetails(updatedPrimaryWS);

      return reply.send({
        success: true,
        message: "Profile updated successfully",
        user: updatedUser
          ? {
              ...updatedUser,
              role,
              globalRole: updatedUser.role,
              workspaceId: updatedPrimaryWS?.workspaceId || null,
              ...bankDetails,
            }
          : null,
      });
    },
  );

  // Trigger password reset email
  server.post<{ Body: Static<typeof ResetPasswordBody> }>(
    "/reset-password-request",
    {
      preHandler: costGuard("auth.reset-password"),
      schema: { body: ResetPasswordBody },
      config: { rateLimit: { max: 3, timeWindow: "1 minute" } },
    },
    async (request, reply) => {
      const { email } = request.body;
      const cleanEmail = email.toLowerCase().trim();

      await reserveSpend("auth_email");

      const existingSupaUser = await findSupabaseUserByEmail(cleanEmail);
      if (existingSupaUser) {
        const frontendUrl =
          process.env.FRONTEND_URL || "https://propertystack.vercel.app";
        let linkData: { properties?: { hashed_token?: string } } | null = null;
        let linkError: unknown = null;
        try {
          const res = await supabaseAdmin.auth.admin.generateLink({
            type: "recovery",
            email: cleanEmail,
            options: {
              redirectTo: `${frontendUrl.replace(/\/$/, "")}/reset-password`,
            },
          });
          linkData = res.data as { properties?: { hashed_token?: string } } | null;
          linkError = res.error;
        } catch (thrownErr: unknown) {
          linkError = thrownErr;
        }

        if (linkError || !linkData?.properties?.hashed_token) {
          request.log.error(
            { err: linkError },
            "[ResetPassword] Failed to generate recovery token",
          );
          const upstreamCheck = inspectSupabaseAuthFailure(linkError);
          void reportExternalServiceIssue({
            service: "supabase_auth",
            reason: upstreamCheck.isUpstreamIssue
              ? upstreamCheck.reason
              : "SERVICE_DOWN",
            upstreamStatus: upstreamCheck.statusCode,
            rawError: linkError,
            endpoint: "POST /api/auth/reset-password-request",
          }).catch(() => {});

          throw new ServiceUnavailableError(
            "Password reset service is temporarily unavailable right now. Please try again shortly.",
            "AUTH_SERVICE_UNAVAILABLE",
          );
        }

        try {
          const rawMetaName = existingSupaUser.user_metadata?.name;
          await sendPasswordResetEmail({
            email: cleanEmail,
            tokenHash: linkData.properties.hashed_token,
            recipientName:
              typeof rawMetaName === "string" ? rawMetaName : null,
          });
        } catch (mailErr: unknown) {
          request.log.error(
            { err: mailErr },
            "[ResetPassword] Failed to dispatch password reset email",
          );
          throw new ServiceUnavailableError(
            "We could not deliver your password reset email right now because email delivery is temporarily unavailable. Please try again shortly.",
            "EMAIL_DELIVERY_FAILED",
          );
        }
      }

      // Always return a uniform response to prevent user enumeration
      return reply.send({
        success: true,
        message: "If an account exists for this email, a reset link has been sent.",
      });
    },
  );

  // Logout — revokes Supabase session, evicts server-side token caches, and clears cookies
  server.post("/logout", { schema: {} }, async (request, reply) => {
    const token =
      request.headers.authorization?.replace("Bearer ", "") ||
      (request.cookies as Record<string, string> | undefined)?.[SESSION_COOKIE_NAME];

    if (token) {
      invalidateAuthCacheForToken(token);
      deleteMeCache(token);
      await supabaseAdmin.auth.admin.signOut(token).catch(() => {});
    }

    const isProd = process.env.NODE_ENV === "production";
    reply.clearCookie(SESSION_COOKIE_NAME, {
      path: "/",
      httpOnly: true,
      secure: isProd,
      sameSite: "strict",
    });
    reply.clearCookie(CSRF_COOKIE_NAME, {
      path: "/",
      httpOnly: false,
      secure: isProd,
      sameSite: "strict",
    });
    return reply.send({ success: true });
  });

  // Check if email exists (for smart routing on frontend)
  // Security: Always returns a uniform response to prevent user enumeration.
  // The /get-started gateway page lets the user self-select their path instead.
  server.post<{ Body: Static<typeof CheckEmailBody> }>(
    "/check-email",
    { schema: { body: CheckEmailBody } },
    async (request, reply) => {
      const { email } = request.body;

      if (!prisma) {
        throw new AppError("Database client failed to initialize.", 500);
      }

      // Security: Perform the lookup but NEVER reveal the result to the client.
      // Uniform response prevents user enumeration attacks.
      await prisma.user.findUnique({
        where: { email: email.toLowerCase().trim() },
        select: { id: true },
      });

      return reply.send({
        message: "If this email is registered, you will be directed to sign in.",
      });
    },
  );

  // Complete Onboarding for Property Manager (called by mobile and web onboarding screens)
  server.post<{ Body: Static<typeof OnboardManagerBody> }>(
    "/onboard-manager",
    {
      preHandler: costGuard("auth.onboard-manager"),
      schema: { body: OnboardManagerBody },
    },
    async (request, reply) => {
      const bearerToken = request.headers.authorization?.replace("Bearer ", "");
      const cookieToken = (
        request.cookies as Record<string, string> | undefined
      )?.[SESSION_COOKIE_NAME];
      const token = bearerToken || cookieToken;
      if (!token) throw new UnauthorizedError("Authentication required.");

      const { data: supaData, error: supaError } =
        await supabaseAdmin.auth.getUser(token);
      if (supaError || !supaData?.user) {
        throw new UnauthorizedError("Invalid session.");
      }

      const supaUser = supaData.user;
      const isEmailConfirmed =
        Boolean(supaUser.email_confirmed_at) || Boolean(supaUser.confirmed_at);
      if (!isEmailConfirmed) {
        throw new UnauthorizedError(
          "Please verify your email address before completing manager onboarding.",
          "AUTH_EMAIL_NOT_CONFIRMED",
        );
      }

      const {
        workspaceName,
        address,
        occupation,
        phone,
      } = request.body;

      if (!workspaceName || workspaceName.trim().length < 2) {
        throw new AppError("Workspace or Company name must be at least 2 characters.", 400);
      }
      if (!address || address.trim().length < 3) {
        throw new AppError("Current house address is required.", 400);
      }
      if (!occupation || occupation.trim().length < 2) {
        throw new AppError("Occupation is required.", 400);
      }

      let user = await prisma.user.findUnique({
        where: { id: supaUser.id },
        include: { workspaces: { include: { workspace: true } } },
      });

      if (user) {
        if (user.isActive === false) {
          throw new AppError("Account has been deactivated. Contact support.", 403);
        }
        // Security: Prevent TENANT or LANDLORD accounts from self-elevating to PROPERTY_MANAGER
        if (user.role === "TENANT" || user.role === "LANDLORD") {
          throw new AppError(
            "Only property manager accounts can create a management workspace.",
            403,
            "FORBIDDEN",
          );
        }
        const ownedWorkspacesCount = user.workspaces.filter(
          (w) => w.role === "PROPERTY_MANAGER",
        ).length;
        if (ownedWorkspacesCount >= 5) {
          throw new AppError(
            "Maximum workspace limit reached for this account.",
            400,
            "WORKSPACE_LIMIT_REACHED",
          );
        }
      }

      if (!user) {
        user = await prisma.user.create({
          data: {
            id: supaUser.id,
            email: supaUser.email!,
            name: supaUser.user_metadata?.name || null,
            address: address.trim(),
            occupation: occupation.trim(),
            role: "PROPERTY_MANAGER",
          },
          include: { workspaces: { include: { workspace: true } } },
        });
      } else {
        user = await prisma.user.update({
          where: { id: user.id },
          data: {
            address: address.trim(),
            occupation: occupation.trim(),
          },
          include: { workspaces: { include: { workspace: true } } },
        });
      }

      if (phone?.trim()) {
        await supabaseAdmin.auth.admin
          .updateUserById(supaUser.id, {
            user_metadata: {
              ...supaUser.user_metadata,
              phone: phone.trim(),
            },
          })
          .catch((metaErr: unknown) => {
            request.log.warn(
              { err: metaErr },
              "[OnboardManager] Failed to persist contact phone metadata",
            );
          });
      }

      // Create new workspace (rent collection accounts are configured strictly per Landlord)
      const workspace = await prisma.workspace.create({
        data: {
          name: workspaceName.trim(),
        },
      });

      // Create workspace membership
      await prisma.workspaceMember.create({
        data: {
          userId: user.id,
          workspaceId: workspace.id,
          role: "PROPERTY_MANAGER",
        },
      });

      // Invalidate cache across both bearer and cookie tokens
      deleteMeCache(token);
      invalidateAuthCacheForToken(token);
      if (cookieToken && cookieToken !== token) {
        deleteMeCache(cookieToken);
        invalidateAuthCacheForToken(cookieToken);
      }

      // Re-fetch updated user profile
      const updatedUser = await prisma.user.findUnique({
        where: { id: user.id },
        include: { workspaces: { include: { workspace: true } } },
      });

      // Dispatch friendly welcome notification & onboarding email
      WelcomeService.sendWelcomeOnboarding({
        userId: user.id,
        workspaceName: workspace.name,
        io: (fastify as any).io,
      }).catch((welcomeErr) => {
        console.error("[OnboardManager] Failed to dispatch welcome message:", welcomeErr);
      });

      const onboardedPrimaryWS = getPrimaryWorkspace(updatedUser?.workspaces as any);
      const bankDetails = extractBankDetails(onboardedPrimaryWS);

      return reply.send({
        success: true,
        message: "Onboarding completed successfully!",
        workspaceId: workspace.id,
        user: {
          ...updatedUser,
          role: "PROPERTY_MANAGER",
          globalRole: updatedUser!.role,
          workspaceId: workspace.id,
          isOnboarded: true,
          ...bankDetails,
        },
      });
    },
  );

  // Complete missing address & occupation profile (e.g. Landlord first login)
  server.post<{ Body: Static<typeof CompleteProfileBody> }>(
    "/complete-profile",
    { schema: { body: CompleteProfileBody } },
    async (request, reply) => {
      const bearerToken = request.headers.authorization?.replace("Bearer ", "");
      const cookieToken = (
        request.cookies as Record<string, string> | undefined
      )?.[SESSION_COOKIE_NAME];
      const token = bearerToken || cookieToken;
      if (!token) throw new UnauthorizedError("Authentication required.");

      const { data: supaData, error: supaError } =
        await supabaseAdmin.auth.getUser(token);
      if (supaError || !supaData?.user) {
        throw new UnauthorizedError("Invalid session.");
      }

      const { address, occupation } = request.body;
      if (!address || address.trim().length < 3) {
        throw new AppError("Current house address is required.", 400);
      }
      if (!occupation || occupation.trim().length < 2) {
        throw new AppError("Occupation is required.", 400);
      }

      const existingCompleteUser = await prisma.user.findUnique({
        where: { id: supaData.user.id },
        select: { isActive: true },
      });
      if (existingCompleteUser && existingCompleteUser.isActive === false) {
        throw new AppError("Account has been deactivated. Contact support.", 403);
      }

      const updatedUser = await prisma.user.update({
        where: { id: supaData.user.id },
        data: {
          address: address.trim(),
          occupation: occupation.trim(),
        },
        include: { workspaces: { include: { workspace: true } } },
      });

      await reconcileUserWorkspaces(updatedUser);

      deleteMeCache(token);
      invalidateAuthCacheForToken(token);
      if (cookieToken && cookieToken !== token) {
        deleteMeCache(cookieToken);
        invalidateAuthCacheForToken(cookieToken);
      }

      const primaryWS = getPrimaryWorkspace(updatedUser.workspaces);
      const bankDetails = extractBankDetails(primaryWS);
      return reply.send({
        success: true,
        user: {
          ...updatedUser,
          role: primaryWS?.role || updatedUser.role,
          globalRole: updatedUser.role,
          workspaceId: primaryWS?.workspaceId || null,
          isOnboarded: Boolean(updatedUser.workspaces && updatedUser.workspaces.length > 0),
          ...bankDetails,
        },
      });
    },
  );
}
