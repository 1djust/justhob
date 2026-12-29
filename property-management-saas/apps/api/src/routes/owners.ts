import { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { prisma } from "../lib/database";
import { authenticate, invalidateWorkspaceAccessCache } from "../lib/middleware";
import { supabaseAdmin, findSupabaseAuthUser } from "../lib/supabase";
import { Type, Static } from "@sinclair/typebox";
import { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { BANK_CODE_RE, NUBAN_RE } from "../lib/validation";
import { PayoutStrategy } from "@prisma/client";
import { logAction } from "../lib/audit";
import { randomInt } from "crypto";
import { sendEmail } from "../lib/mailer";
import { costGuard } from "../lib/cost-guard";
import { renderEmailLayout, escapeHtml } from "../lib/email-template";
import { meCache, clearWorkspaceCache } from "../lib/cache";
import {
  reconcileWorkspaceIfPastDue,
  type RealtimeEmitter,
} from "../services/subscription-lifecycle";

const WorkspaceParams = Type.Object({ workspaceId: Type.String() });
const CreateOwnerBody = Type.Object({
  name: Type.String(),
  email: Type.String(),
  password: Type.Optional(Type.String()),
  address: Type.Optional(Type.String()),
  occupation: Type.Optional(Type.String()),
  payoutStrategy: Type.Optional(Type.Enum(PayoutStrategy)),
  bankCode: Type.Optional(Type.String()),
  accountNumber: Type.Optional(Type.String()),
  accountName: Type.Optional(Type.String()),
});
const DeleteOwnerParams = Type.Object({
  workspaceId: Type.String(),
  ownerId: Type.String(),
});
const OwnerActionParams = Type.Object({
  workspaceId: Type.String(),
  ownerId: Type.String(),
});

const verifyPropertyManager = async (
  request: FastifyRequest,
  reply: FastifyReply,
) => {
  const userId = request.userId!;
  const { workspaceId } = request.params as { workspaceId: string };

  if (!workspaceId)
    return reply.status(400).send({ error: "Workspace ID required" });

  const member = await prisma.workspaceMember.findUnique({
    where: { userId_workspaceId: { userId, workspaceId } },
  });

  if (!member || member.role !== "PROPERTY_MANAGER") {
    return reply
      .status(403)
      .send({ error: "Only Property Managers can manage owners" });
  }
};

/**
 * Generates a secure, human-readable temporary password for landlords.
 * Length: 11 characters (e.g. "Lnd-8492!Pk").
 * Meets all Supabase password requirements while being readable and easy to enter on mobile.
 */
export function generateOwnerTempPassword(): string {
  const lower = "abcdefghjkmnpqrstuvwxyz";
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const digits = "23456789";
  const symbols = "!@#$%&*";
  const all = lower + upper + digits + symbols;
  const pick = (chars: string) => chars[randomInt(0, chars.length)];
  const chars = [
    pick(upper),
    pick(upper),
    pick(lower),
    pick(lower),
    pick(digits),
    pick(digits),
    pick(symbols),
    ...Array.from({ length: 9 }, () => pick(all)),
  ];
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(0, i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

/**
 * Dispatches an official branded invitation email to a newly created landlord.
 */
export async function sendLandlordInviteEmail(params: {
  landlordEmail: string;
  landlordName?: string | null;
  managerName?: string;
  workspaceName?: string;
  tempPassword?: string;
  inviteLink?: string | null;
  frontendUrl: string;
}) {
  const {
    landlordEmail,
    landlordName = "there",
    managerName = "Your Property Manager",
    workspaceName = "PropertyStack Workspace",
    tempPassword,
    inviteLink,
    frontendUrl,
  } = params;

  // Ensure public links in emails never contain localhost or unencrypted http
  const publicBaseUrl =
    frontendUrl &&
    !frontendUrl.includes("localhost") &&
    !frontendUrl.includes("127.0.0.1")
      ? frontendUrl.replace(/\/$/, "")
      : "https://propertystack.vercel.app";

  const displayName =
    landlordName && landlordName.trim().length > 0 ? landlordName.trim() : "there";
  // Always use the official branded web portal URL for the primary action button.
  const actionUrl = `${publicBaseUrl}/login?email=${encodeURIComponent(landlordEmail)}`;
  const appDownloadUrl = `${publicBaseUrl}/download`;
  const subject = `Welcome to ${workspaceName} on PropertyStack`;

  const bodyHtml = `
    <h2 style="margin: 0 0 16px 0; color: #0f172a; font-size: 20px; font-weight: 700;">
      Welcome to your landlord portal
    </h2>
    <p style="margin: 0 0 16px 0; font-size: 15px; line-height: 1.6; color: #334155;">
      Hi <strong>${escapeHtml(displayName)}</strong>,
    </p>
    <p style="margin: 0 0 24px 0; font-size: 15px; line-height: 1.6; color: #475569;">
      <strong>${escapeHtml(managerName)}</strong> has created a landlord profile for you in <strong>${escapeHtml(workspaceName)}</strong> on PropertyStack. You can now monitor occupancy, review rent payments, and approve tenant receipts online or on mobile.
    </p>

    <!-- SINGLE PRIMARY CALL TO ACTION -->
    <div style="margin: 0 0 28px 0; text-align: center;">
      <a href="${actionUrl}" target="_blank" style="display: inline-block; background-color: #0066FF; color: #ffffff; text-decoration: none; font-size: 15px; font-weight: 600; padding: 13px 32px; border-radius: 8px; box-shadow: 0 2px 8px rgba(0, 102, 255, 0.25);">
        Access Your Landlord Workspace
      </a>
    </div>

    <!-- CLEAN ACCOUNT DETAILS BOX -->
    <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 18px 20px; margin: 0 0 24px 0;">
      <p style="margin: 0 0 12px 0; font-size: 13px; font-weight: 600; color: #475569; text-transform: uppercase; letter-spacing: 0.5px;">
        Account Sign-In Details
      </p>
      <p style="margin: 0 0 6px 0; font-size: 14px; color: #1e293b;">
        <strong>Email:</strong> ${escapeHtml(landlordEmail)}
      </p>
      ${
        tempPassword
          ? `
      <p style="margin: 0 0 8px 0; font-size: 14px; color: #1e293b;">
        <strong>Temporary Password:</strong> <code style="font-family: monospace; background-color: #ffffff; padding: 3px 8px; border-radius: 4px; border: 1px solid #cbd5e1; font-weight: 600; color: #0066FF;">${escapeHtml(tempPassword)}</code>
      </p>
      <p style="margin: 0; font-size: 12px; color: #64748b;">
        Sign in with this temporary password. You can change your password at any time in your profile settings.
      </p>
      `
          : ""
      }
    </div>

    <!-- MOBILE APP ACCESS NOTE -->
    <p style="margin: 0 0 16px 0; font-size: 13px; line-height: 1.6; color: #64748b;">
      Prefer mobile? You can also <a href="${appDownloadUrl}" style="color: #0066FF; font-weight: 600; text-decoration: underline;">download the PropertyStack app</a> to track your properties on the go.
    </p>
  `;

  const html = renderEmailLayout({
    title: subject,
    badge: "LANDLORD ONBOARDING",
    bodyHtml,
    recipientEmail: landlordEmail,
    preheader: `Welcome to your landlord portal for ${workspaceName} on PropertyStack. View your portfolio and sign in.`,
  });

  const plainText = `Hi ${displayName},\n\n${managerName} has created a landlord profile for you in ${workspaceName} on PropertyStack.\n\nAccess your workspace:\n${actionUrl}\n\nAccount Sign-In Details:\n- Email: ${landlordEmail}\n${tempPassword ? `- Temporary Password: ${tempPassword}\n` : ""}\nPrefer mobile? Download the PropertyStack app:\n${appDownloadUrl}\n\nBest regards,\nThe PropertyStack Team`;

  await sendEmail(landlordEmail, subject, plainText, html);
}

export default async function ownerRoutes(fastify: FastifyInstance) {
  const server = fastify.withTypeProvider<TypeBoxTypeProvider>();
  server.addHook("preHandler", authenticate);
  server.addHook("preHandler", verifyPropertyManager);

  // List all Landlords (Owners) in a workspace
  server.get<{ Params: Static<typeof WorkspaceParams> }>(
    "/",
    {
      schema: { params: WorkspaceParams },
    },
    async (request, reply) => {
      const { workspaceId } = request.params;

      const owners = await prisma.workspaceMember.findMany({
        where: { workspaceId, role: "LANDLORD" },
        include: {
          user: {
            select: { id: true, name: true, email: true, address: true, occupation: true, createdAt: true },
          },
        },
        orderBy: { createdAt: "desc" },
      });

      const ownerIds = owners.map((o) => o.user.id);
      const [assignedProperties, changeRequests] = await Promise.all([
        ownerIds.length > 0
          ? prisma.property.findMany({
              where: { workspaceId, deletedAt: null, ownerId: { in: ownerIds } },
              select: {
                id: true,
                name: true,
                address: true,
                ownerId: true,
                _count: { select: { units: true } },
              },
              orderBy: { createdAt: "desc" },
            })
          : Promise.resolve([]),
        prisma.bankAccountChangeRequest.findMany({
          where: { workspaceId },
          orderBy: { createdAt: "desc" },
          take: 100,
        }),
      ]);

      const propertiesByOwner = new Map<
        string,
        Array<{ id: string; name: string; address: string; unitInfo: string }>
      >();
      for (const prop of assignedProperties) {
        if (!prop.ownerId) continue;
        const list = propertiesByOwner.get(prop.ownerId) || [];
        const unitCount = prop._count?.units ?? 0;
        list.push({
          id: prop.id,
          name: prop.name,
          address: prop.address,
          unitInfo: `${unitCount} unit${unitCount === 1 ? "" : "s"}`,
        });
        propertiesByOwner.set(prop.ownerId, list);
      }

      const historyByLandlord = new Map<string, typeof changeRequests>();
      for (const req of changeRequests) {
        const list = historyByLandlord.get(req.landlordId) || [];
        if (list.length < 10) {
          list.push(req);
          historyByLandlord.set(req.landlordId, list);
        }
      }

      const formatted = await Promise.all(
        owners.map(async (o) => {
          let inviteAccepted = true;
          try {
            const { data: supaData } =
              await supabaseAdmin.auth.admin.getUserById(o.user.id);
            if (supaData?.user) {
              const mustChange =
                supaData.user.user_metadata?.mustChangePassword === true;
              inviteAccepted = !mustChange;
            }
          } catch {
            inviteAccepted = true;
          }

          const history = historyByLandlord.get(o.user.id) || [];
          const pendingBankChange =
            history.find((req) => req.status === "PENDING") || null;

          return {
            id: o.user.id,
            name: o.user.name,
            email: o.user.email,
            address: o.user.address,
            occupation: o.user.occupation,
            joinedAt: o.createdAt,
            memberId: o.id,
            payoutStrategy: o.payoutStrategy,
            bankCode: o.bankCode,
            accountNumber: o.accountNumber,
            accountName: o.accountName,
            assignedProperties: propertiesByOwner.get(o.user.id) || [],
            pendingBankChange,
            bankChangeHistory: history,
            status: inviteAccepted ? ("ACTIVE" as const) : ("PENDING" as const),
            inviteAccepted,
          };
        }),
      );

      return reply.send({ owners: formatted });
    },
  );

  // Add a new Landlord (Owner) to the workspace
  server.post<{
    Params: Static<typeof WorkspaceParams>;
    Body: Static<typeof CreateOwnerBody>;
  }>(
    "/",
    {
      preHandler: [verifyPropertyManager, costGuard("owner.write")],
      schema: { params: WorkspaceParams, body: CreateOwnerBody },
    },
    async (request, reply) => {
      const { workspaceId } = request.params;
      const { name, email, password } = request.body;

      if (!name || !email) {
        return reply.status(400).send({ error: "Name and email are required" });
      }

      try {
        await reconcileWorkspaceIfPastDue(workspaceId, {
          io: (fastify as FastifyInstance & { io?: RealtimeEmitter }).io,
        });

        // Limit enforcement logic
        const result = await prisma.$transaction(
          async (tx: import("@prisma/client").Prisma.TransactionClient) => {
            // 1. Get workspace and lock it
            const workspace = await tx.workspace.findUnique({
              where: { id: workspaceId },
              select: { id: true, plan: true },
            });

            if (!workspace) throw new Error("Workspace not found");

            // 2. Count current owners (LANDLORD role)
            const ownerCount = await tx.workspaceMember.count({
              where: { workspaceId, role: "LANDLORD" },
            });

            if (workspace.plan === "FREE" && ownerCount >= 1) {
              throw new Error(
                "Owner limit reached for Free Plan. Maximum 1 owner allowed.",
              );
            }

            if (workspace.plan === "PRO" && ownerCount >= 3) {
              throw new Error(
                "Owner limit reached for Pro Plan. Maximum 3 owners allowed.",
              );
            }

            let user = await tx.user.findUnique({ where: { email } });
            if (user) {
              const existingMember = await tx.workspaceMember.findUnique({
                where: { userId_workspaceId: { userId: user.id, workspaceId } },
              });

              if (existingMember) {
                throw new Error("User is already a member of this workspace");
              }

              const { payoutStrategy, bankCode, accountNumber, accountName } =
                request.body;

              const member = await tx.workspaceMember.create({
                data: {
                  userId: user.id,
                  workspaceId,
                  role: "LANDLORD",
                  payoutStrategy: payoutStrategy as
                    | import("@prisma/client").PayoutStrategy
                    | undefined,
                  bankCode,
                  accountNumber,
                  accountName,
                },
              });
              return { user, member };
            }

            return { user: null, limitReached: false };
          },
        );

        let user = result.user;
        let tempPassword: string | undefined = undefined;
        const frontendUrl =
          process.env.PUBLIC_FRONTEND_URL ||
          (process.env.FRONTEND_URL && !process.env.FRONTEND_URL.includes("localhost")
            ? process.env.FRONTEND_URL
            : "https://propertystack.vercel.app");

        if (!user) {
          // Security: Always generate temp password server-side; only assign to brand-new accounts
          const generatedPassword = generateOwnerTempPassword();

          // 1. Create confirmed user with temp password in Supabase Auth
          let supabaseUserId: string | null = null;
          const { data: createData, error: createError } =
            await supabaseAdmin.auth.admin.createUser({
              email,
              password: generatedPassword,
              email_confirm: true,
              user_metadata: {
                name,
                role: "LANDLORD",
                mustChangePassword: true,
              },
            });

          if (createError) {
            if (
              createError.message.includes("already") ||
              createError.message.includes("exists")
            ) {
              // Security: Existing Supabase Auth account — NEVER overwrite their password
              const existingUser = await findSupabaseAuthUser(email).catch(
                () => null,
              );
              if (existingUser) {
                supabaseUserId = existingUser.id;
              } else {
                return reply.status(400).send({
                  error: "Failed to locate existing landlord account",
                });
              }
            } else {
              return reply.status(400).send({
                error: "Failed to create landlord account",
              });
            }
          } else if (createData?.user) {
            supabaseUserId = createData.user.id;
            tempPassword = generatedPassword;
          }

          if (!supabaseUserId) {
            return reply.status(400).send({
              error: "Could not create or locate landlord Supabase user",
            });
          }

          // 2. Atomically create User + WorkspaceMember in Prisma
          const {
            address,
            occupation,
            payoutStrategy,
            bankCode,
            accountNumber,
            accountName,
          } = request.body;
          const trimmedAddress = address?.trim() || null;
          const trimmedOccupation = occupation?.trim() || null;

          const txResult = await prisma.$transaction(async (tx) => {
            const createdUser = await tx.user.upsert({
              where: { email },
              update: {
                ...(trimmedAddress ? { address: trimmedAddress } : {}),
                ...(trimmedOccupation ? { occupation: trimmedOccupation } : {}),
              },
              create: {
                id: supabaseUserId!,
                email,
                name,
                address: trimmedAddress,
                occupation: trimmedOccupation,
                role: "LANDLORD",
              },
            });

            await tx.workspaceMember.create({
              data: {
                userId: createdUser.id,
                workspaceId,
                role: "LANDLORD",
                payoutStrategy: payoutStrategy as
                  | import("@prisma/client").PayoutStrategy
                  | undefined,
                bankCode,
                accountNumber,
                accountName,
              },
            });

            return createdUser;
          });

          user = txResult;
        }

        // Fetch property manager and workspace info for email
        const managerUser = await prisma.user.findUnique({
          where: { id: request.userId! },
          select: { name: true },
        });

        const workspace = await prisma.workspace.findUnique({
          where: { id: workspaceId },
          select: { name: true },
        });

        // Dispatch official landlord invitation email (credentials sent by email only for brand-new accounts)
        sendLandlordInviteEmail({
          landlordEmail: user.email,
          landlordName: user.name,
          managerName: managerUser?.name || "Your Property Manager",
          workspaceName: workspace?.name || "PropertyStack Workspace",
          tempPassword,
          frontendUrl,
        }).catch((emailErr) => {
          request.log.error(
            { err: emailErr },
            "[Add Landlord] Failed to send landlord invitation email",
          );
        });

        await logAction({
          userId: request.userId!,
          action: "ADD_LANDLORD",
          entityType: "LANDLORD",
          entityId: user.id,
          details: `Added landlord "${user.name}" (${user.email}) to the workspace.`,
          workspaceId,
          req: request,
        });

        clearWorkspaceCache(workspaceId);
        (fastify as FastifyInstance & { io?: RealtimeEmitter }).io
          ?.to(`workspace:${workspaceId}`)
          .emit("OWNER_UPDATED", {
            workspaceId,
            ownerId: user.id,
          });

        // Security: Never generate or return live Supabase magic login links in HTTP responses
        return reply.status(201).send({
          owner: { id: user.id, name: user.name, email: user.email },
          inviteSent: true,
        });
      } catch (error: unknown) {
        const errMessage = (error as Error).message;
        if (errMessage && errMessage.includes("Owner limit reached")) {
          return reply.status(402).send({ error: errMessage });
        }
        request.log.error({ err: error }, "[Add Landlord Error]");
        return reply
          .status(500)
          .send({ error: "Failed to add landlord to workspace" });
      }
    },
  );

  // Update Landlord Details
  const UpdateOwnerParams = Type.Object({
    workspaceId: Type.String(),
    ownerId: Type.String(),
  });

  const UpdateOwnerBody = Type.Object({
    name: Type.Optional(Type.String()),
    address: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    occupation: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    payoutStrategy: Type.Optional(
      Type.Union([Type.Enum(PayoutStrategy), Type.Null()]),
    ),
    bankCode: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    accountNumber: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    accountName: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    reason: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  });

  server.put<{
    Params: Static<typeof UpdateOwnerParams>;
    Body: Static<typeof UpdateOwnerBody>;
  }>(
    "/:ownerId",
    {
      preHandler: costGuard("owner.write"),
      schema: { params: UpdateOwnerParams, body: UpdateOwnerBody },
    },
    async (request, reply) => {
      const { workspaceId, ownerId } = request.params;
      const {
        name,
        address,
        occupation,
        payoutStrategy,
        bankCode,
        accountNumber,
        accountName,
        reason,
      } = request.body;

      try {
        const workspaceMember = await prisma.workspaceMember.findFirst({
          where: { userId: ownerId, workspaceId, role: "LANDLORD" },
          include: {
            user: { select: { id: true, name: true, email: true, address: true, occupation: true } },
            workspace: { select: { id: true, name: true } },
          },
        });

        if (!workspaceMember) {
          return reply.status(404).send({ error: "Landlord member not found" });
        }

        // Apply profile metadata edits immediately, strictly scoped to this landlord.
        const hasProfileUpdate =
          (name !== undefined && name.trim().length > 0 && name.trim() !== workspaceMember.user.name) ||
          (address !== undefined && (address?.trim() || null) !== workspaceMember.user.address) ||
          (occupation !== undefined && (occupation?.trim() || null) !== workspaceMember.user.occupation);

        let profileUpdated = false;
        if (hasProfileUpdate) {
          await prisma.user.update({
            where: { id: ownerId },
            data: {
              ...(name !== undefined && name.trim().length > 0 ? { name: name.trim() } : {}),
              ...(address !== undefined ? { address: address?.trim() || null } : {}),
              ...(occupation !== undefined ? { occupation: occupation?.trim() || null } : {}),
            },
          });
          profileUpdated = true;

          if (name !== undefined && name.trim().length > 0) {
            supabaseAdmin.auth.admin
              .updateUserById(ownerId, {
                user_metadata: { name: name.trim() },
              })
              .catch(() => {});
          }
        }

        const hasExistingBank = Boolean(
          workspaceMember.accountNumber &&
            workspaceMember.accountNumber.trim().length > 0,
        );

        const nextBankCode =
          bankCode !== undefined
            ? bankCode?.trim() || null
            : workspaceMember.bankCode;
        const nextAccountNumber =
          accountNumber !== undefined
            ? accountNumber?.trim() || null
            : workspaceMember.accountNumber;
        const nextAccountName =
          accountName !== undefined
            ? accountName?.trim() || null
            : workspaceMember.accountName;

        const isBankChanging =
          nextBankCode !== workspaceMember.bankCode ||
          nextAccountNumber !== workspaceMember.accountNumber ||
          nextAccountName !== workspaceMember.accountName;

        // If an active bank account already exists and the manager wants to change it,
        // require landlord approval before updating the live account shown to tenants.
        if (hasExistingBank && isBankChanging) {
          if (!nextBankCode || !nextAccountNumber || !nextAccountName) {
            return reply.status(400).send({
              error:
                "Bank, 10-digit account number, and account name are required to request a bank account change.",
            });
          }
          if (!BANK_CODE_RE.test(nextBankCode)) {
            return reply.status(400).send({
              error: "Invalid bank code format.",
            });
          }
          if (!NUBAN_RE.test(nextAccountNumber)) {
            return reply.status(400).send({
              error: "Account number must be exactly 10 digits.",
            });
          }

          await prisma.bankAccountChangeRequest.updateMany({
            where: { workspaceId, landlordId: ownerId, status: "PENDING" },
            data: { status: "CANCELLED", respondedAt: new Date() },
          });

          const changeRequest = await prisma.bankAccountChangeRequest.create({
            data: {
              workspaceId,
              landlordId: ownerId,
              requestedById: request.userId!,
              currentBankCode: workspaceMember.bankCode,
              currentAccountNumber: workspaceMember.accountNumber,
              currentAccountName: workspaceMember.accountName,
              proposedBankCode: nextBankCode,
              proposedAccountNumber: nextAccountNumber,
              proposedAccountName: nextAccountName,
              reason: reason?.trim() || null,
              status: "PENDING",
            },
          });

          const manager = await prisma.user.findUnique({
            where: { id: request.userId! },
            select: { name: true, email: true },
          });
          const managerName =
            manager?.name?.trim() || manager?.email || "Your Property Manager";

          await prisma.notification.create({
            data: {
              userId: ownerId,
              type: "BANK_CHANGE_REQUEST",
              title: "Bank Account Change Request",
              message: `${managerName} requested to change your rent payment bank account to ${nextAccountNumber} (${nextAccountName}). Review and approve or reject in your dashboard.`,
            },
          });

          const io = (fastify as any).io;
          if (io) {
            io.to(`user:${ownerId}`).emit("BANK_CHANGE_REQUESTED", {
              requestId: changeRequest.id,
              workspaceId,
            });
            io.to(`user:${ownerId}`).emit("NOTIFICATION_CREATED", {
              type: "BANK_CHANGE_REQUEST",
            });
            io.to(`workspace:${workspaceId}`).emit("OWNER_UPDATED", {
              ownerId,
              workspaceId,
            });
          }

          if (workspaceMember.user?.email) {
            const rawFrontend =
              process.env.FRONTEND_URL || "https://propertystack.vercel.app";
            const publicBaseUrl =
              !rawFrontend.includes("localhost") &&
              !rawFrontend.includes("127.0.0.1")
                ? rawFrontend.replace(/\/$/, "")
                : "https://propertystack.vercel.app";
            const landlordName =
              workspaceMember.user.name?.trim() || "Landlord";
            const workspaceName =
              workspaceMember.workspace?.name || "your workspace";

            const bodyHtml = `
              <h2 style="margin: 0 0 12px 0; color: #0A192F; font-size: 20px; font-weight: 700;">
                Rent Payment Bank Account Change Request
              </h2>
              <p style="margin: 0 0 16px 0; font-size: 15px; line-height: 1.6; color: #334155;">
                Hi <strong>${escapeHtml(landlordName)}</strong>,
              </p>
              <p style="margin: 0 0 20px 0; font-size: 15px; line-height: 1.6; color: #475569;">
                <strong>${escapeHtml(managerName)}</strong> has requested to update the rent payment bank account for your properties in <strong>${escapeHtml(workspaceName)}</strong>. Tenants will continue seeing your current account until you approve this change.
              </p>
              <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px 18px; margin: 0 0 18px 0;">
                <p style="margin: 0 0 6px 0; font-size: 12px; font-weight: 700; color: #64748b; text-transform: uppercase;">Current Active Account</p>
                <p style="margin: 0 0 12px 0; font-size: 14px; color: #1e293b;">
                  <strong>${escapeHtml(workspaceMember.accountNumber || "—")}</strong> · ${escapeHtml(workspaceMember.accountName || "—")} (Bank code: ${escapeHtml(workspaceMember.bankCode || "—")})
                </p>
                <p style="margin: 0 0 6px 0; font-size: 12px; font-weight: 700; color: #0066FF; text-transform: uppercase;">Proposed New Account</p>
                <p style="margin: 0; font-size: 14px; color: #0A192F;">
                  <strong>${escapeHtml(nextAccountNumber)}</strong> · ${escapeHtml(nextAccountName)} (Bank code: ${escapeHtml(nextBankCode)})
                </p>
                ${
                  reason?.trim()
                    ? `<p style="margin: 12px 0 0 0; font-size: 13px; color: #475569;"><strong>Reason:</strong> ${escapeHtml(reason.trim())}</p>`
                    : ""
                }
              </div>
              <div style="text-align: center; margin: 24px 0 12px 0;">
                <a href="${publicBaseUrl}/dashboard" target="_blank" style="display: inline-block; background-color: #0066FF; color: #ffffff; text-decoration: none; font-size: 14px; font-weight: 600; padding: 12px 28px; border-radius: 8px;">
                  Review &amp; Approve on PropertyStack
                </a>
              </div>
            `;

            const html = renderEmailLayout({
              title: "Action Required: Approve Rent Bank Account Change",
              badge: "BANK CHANGE APPROVAL",
              bodyHtml,
              recipientEmail: workspaceMember.user.email,
              preheader: `${managerName} requested to update your rent payment bank account in ${workspaceName}.`,
            });

            const text = `Hi ${landlordName},\n\n${managerName} requested to change your rent payment bank account in ${workspaceName}.\n\nCurrent: ${workspaceMember.accountNumber || "—"} (${workspaceMember.accountName || "—"})\nProposed: ${nextAccountNumber} (${nextAccountName})\n${reason?.trim() ? `Reason: ${reason.trim()}\n` : ""}\nPlease sign in to PropertyStack Web or Mobile to approve or reject this request. Tenants will continue using your current account until you approve.`;

            sendEmail(
              workspaceMember.user.email,
              `Approval Required: Rent Bank Change for ${workspaceName}`,
              text,
              html,
            ).catch((emailErr) => {
              request.log.error(
                { err: emailErr },
                "[BankChangeRequest] Failed to send landlord approval email",
              );
            });
          }

          await logAction({
            userId: request.userId!,
            action: "REQUEST_BANK_ACCOUNT_CHANGE",
            entityType: "LANDLORD",
            entityId: ownerId,
            details: `Requested landlord bank account change for "${ownerId}" from ${workspaceMember.accountNumber || "—"} to ${nextAccountNumber} (${nextAccountName}).`,
            workspaceId,
            req: request,
          });

          return reply.send({
            success: true,
            requiresApproval: true,
            profileUpdated,
            changeRequest,
            message: profileUpdated
              ? "Profile saved. Bank change request sent to this landlord for approval — current account remains active until approved."
              : "Bank change request sent to this landlord for approval. Current account remains active until approved.",
          });
        }

        const updatedMember = await prisma.workspaceMember.update({
          where: { id: workspaceMember.id },
          data: {
            ...(payoutStrategy !== undefined ? { payoutStrategy } : {}),
            ...(bankCode !== undefined ? { bankCode } : {}),
            ...(accountNumber !== undefined ? { accountNumber } : {}),
            ...(accountName !== undefined ? { accountName } : {}),
          },
        });

        clearWorkspaceCache(workspaceId);
        meCache.clear();

        (fastify as any).io
          .to(`workspace:${workspaceId}`)
          .emit("OWNER_UPDATED", {
            ownerId,
            workspaceId,
          });

        await logAction({
          userId: request.userId!,
          action: "UPDATE_LANDLORD",
          entityType: "LANDLORD",
          entityId: ownerId,
          details: `Updated bank settlement/payout settings for landlord ID "${ownerId}".`,
          workspaceId,
          req: request,
        });

        return reply.send({
          success: true,
          requiresApproval: false,
          member: updatedMember,
          message: "Landlord bank details updated successfully.",
        });
      } catch (e) {
        request.log.error({ err: e }, "[UpdateOwnerError]");
        return reply.status(500).send({ error: "Failed to update landlord" });
      }
    },
  );

  // Remove a Landlord from the workspace
  server.delete<{ Params: Static<typeof DeleteOwnerParams> }>(
    "/:ownerId",
    {
      schema: { params: DeleteOwnerParams },
    },
    async (request, reply) => {
      const { workspaceId, ownerId } = request.params;

      try {
        await prisma.workspaceMember.deleteMany({
          where: { userId: ownerId, workspaceId, role: "LANDLORD" },
        });
        invalidateWorkspaceAccessCache(ownerId, workspaceId);
        await prisma.property.updateMany({
          where: { workspaceId, ownerId },
          data: { ownerId: null },
        });

        // Notify workspace members of the change
        (fastify as any).io
          .to(`workspace:${workspaceId}`)
          .emit("OWNER_DELETED", {
            ownerId,
            workspaceId,
          });

        // Notify the deleted owner directly to trigger a dashboard reload
        (fastify as any).io
          .to(`user:${ownerId}`)
          .emit("WORKSPACE_MEMBER_REMOVED", {
            workspaceId,
            message: "You have been removed from this workspace.",
          });

        await logAction({
          userId: request.userId!,
          action: "REMOVE_LANDLORD",
          entityType: "LANDLORD",
          entityId: ownerId,
          details: `Removed landlord ID "${ownerId}" from the workspace.`,
          workspaceId,
          req: request,
        });

        return reply.send({ success: true });
      } catch (e) {
        return reply.status(404).send({ error: "Owner not found" });
      }
    },
  );

  // Resend invitation email with fresh credentials to a landlord who hasn't accepted yet
  server.post<{ Params: Static<typeof OwnerActionParams> }>(
    "/:ownerId/resend-invite",
    {
      preHandler: [verifyPropertyManager, costGuard("invite.resend")],
      schema: { params: OwnerActionParams },
    },
    async (request, reply) => {
      const { workspaceId, ownerId } = request.params;

      try {
        const member = await prisma.workspaceMember.findFirst({
          where: {
            workspaceId,
            role: "LANDLORD",
            OR: [{ userId: ownerId }, { id: ownerId }],
          },
          include: {
            user: true,
            workspace: true,
          },
        });

        if (!member) {
          return reply.status(404).send({ error: "Landlord member not found in this workspace" });
        }

        // 1. Check if landlord has already accepted the invitation
        const { data: supaData } = await supabaseAdmin.auth.admin.getUserById(member.userId);
        if (supaData?.user) {
          const mustChange = supaData.user.user_metadata?.mustChangePassword === true;
          if (!mustChange) {
            return reply.status(400).send({
              error: "This landlord has already accepted the invitation and activated their account.",
              code: "ALREADY_ACCEPTED",
            });
          }
        }

        // 2. Generate a fresh temporary password and update Supabase auth
        const tempPassword = generateOwnerTempPassword();
        await supabaseAdmin.auth.admin.updateUserById(member.userId, {
          password: tempPassword,
          user_metadata: {
            ...(supaData?.user?.user_metadata || {}),
            name: member.user.name,
            role: "LANDLORD",
            mustChangePassword: true,
          },
        });

        // 3. Generate a fresh magic login link
        const frontendUrl =
          process.env.PUBLIC_FRONTEND_URL ||
          (process.env.FRONTEND_URL && !process.env.FRONTEND_URL.includes("localhost")
            ? process.env.FRONTEND_URL
            : "https://propertystack.vercel.app");

        let inviteLink: string | null = null;
        try {
          const { data: mlData } = await supabaseAdmin.auth.admin.generateLink({
            type: "magiclink",
            email: member.user.email,
            options: { redirectTo: `${frontendUrl}/login` },
          });
          const mlAny = mlData as unknown as { properties?: { action_link?: string } };
          if (mlAny?.properties?.action_link) {
            inviteLink = mlAny.properties.action_link;
          }
        } catch (_e) {
          // Non-critical if magic link generation fails
        }

        // 4. Fetch manager's display name
        const managerUser = await prisma.user.findUnique({
          where: { id: request.userId! },
          select: { name: true },
        });

        // 5. Send the enhanced invitation email
        await sendLandlordInviteEmail({
          landlordEmail: member.user.email,
          landlordName: member.user.name,
          managerName: managerUser?.name || "Your Property Manager",
          workspaceName: member.workspace.name,
          tempPassword,
          inviteLink,
          frontendUrl,
        });

        // 6. Audit log
        await logAction({
          userId: request.userId!,
          action: "RESEND_LANDLORD_INVITE",
          entityType: "LANDLORD",
          entityId: member.userId,
          details: `Resent invitation email with fresh credentials to landlord ${member.user.email}.`,
          workspaceId,
          req: request,
        });

        return reply.send({
          success: true,
          message: `Invitation email successfully resent to ${member.user.email}`,
          ownerId: member.userId,
          status: "PENDING",
        });
      } catch (err: unknown) {
        request.log.error(err, "Failed to resend landlord invitation");
        if (
          err &&
          typeof err === "object" &&
          (err as { statusCode?: number }).statusCode === 503
        ) {
          throw err;
        }
        return reply.status(500).send({ error: "Failed to resend landlord invitation" });
      }
    },
  );
}
