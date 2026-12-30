import { FastifyInstance } from "fastify";
import { prisma } from "../lib/database";
import {
  authenticate,
  verifyWorkspaceAccess,
  requireManager,
  requireManagement,
  invalidateAuthCacheForUser,
} from "../lib/middleware";
import { supabaseAdmin } from "../lib/supabase";
import { Prisma } from "@prisma/client";
import { randomInt } from "crypto";
import { Type, Static } from "@sinclair/typebox";
import { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { tenantsCache, clearWorkspaceCache, deleteMeCacheForUser, CACHE_TTL } from "../lib/cache";
import { logAction } from "../lib/audit";
import { sanitizePromptInput } from "../lib/ai-guardrails";
import { sendEmail } from "../lib/mailer";
import { costGuard } from "../lib/cost-guard";
import {
  inspectSupabaseAuthFailure,
  reportExternalServiceIssue,
} from "../lib/external-service-alerts";
import { renderEmailLayout, escapeHtml } from "../lib/email-template";
import {
  reconcileWorkspaceIfPastDue,
  type RealtimeEmitter,
} from "../services/subscription-lifecycle";
import { reconcileWorkspaceExpiredLeases } from "../services/lease-expiry-lifecycle";
import {
  parsePositiveMoney,
  parseValidDate,
  isValidEmail,
  isValidPhone,
} from "../lib/validation";

const WorkspaceParams = Type.Object({ workspaceId: Type.String() });
const WorkspaceQuery = Type.Object({
  page: Type.Optional(Type.String()),
  limit: Type.Optional(Type.String()),
});
const TenantIdParams = Type.Object({
  workspaceId: Type.String(),
  id: Type.String(),
});
const LeaseAgreementParams = Type.Object({
  workspaceId: Type.String(),
  id: Type.String(),
  leaseId: Type.String(),
});
const CreateTenantBody = Type.Object({
  name: Type.Optional(Type.String()),
  email: Type.Optional(Type.String()),
  phone: Type.Optional(Type.String()),
  password: Type.Optional(Type.String()),
});
const UpdateTenantBody = Type.Object({
  name: Type.Optional(Type.String()),
  email: Type.Optional(Type.String()),
  phone: Type.Optional(Type.String()),
  allowPartialPayments: Type.Optional(
    Type.Union([Type.Boolean(), Type.Null()]),
  ),
});
const CreateLeaseBody = Type.Object({
  propertyId: Type.Optional(Type.String()),
  unitId: Type.Optional(Type.String()),
  startDate: Type.Optional(Type.String()),
  endDate: Type.Optional(Type.String()),
  yearlyRent: Type.Optional(Type.Union([Type.String(), Type.Number()])),
  agreementText: Type.Optional(Type.String()),
  managerSignature: Type.Optional(Type.String()),
  legalDocUrl: Type.Optional(Type.String()),
});
const EndTenancyBody = Type.Object({
  leaseId: Type.Optional(Type.String()),
  reason: Type.Optional(Type.String()),
  note: Type.Optional(Type.String()),
});

const CreateLegalLeaseRequestBody = Type.Object({
  propertyId: Type.String(),
  unitId: Type.Optional(Type.String()),
  startDate: Type.String(),
  endDate: Type.Optional(Type.String()),
  yearlyRent: Type.Union([Type.String(), Type.Number()]),
  managerSignature: Type.String(),
  tenantName: Type.String(),
  tenantAddress: Type.String(),
  landlordName: Type.String(),
  landlordAddress: Type.String(),
  landlordOccupation: Type.Optional(Type.String({ maxLength: 150 })),
  managerAddress: Type.Optional(Type.String({ maxLength: 300 })),
  managerOccupation: Type.Optional(Type.String({ maxLength: 150 })),
  managerSignatureUrl: Type.Optional(Type.String()),
  peculiarClauses: Type.Optional(Type.String({ maxLength: 3000 })),
  proofUrl: Type.String(),
  paymentReference: Type.Optional(Type.String({ maxLength: 120 })),
});

const UploadLegalDocParams = Type.Object({
  workspaceId: Type.String(),
  id: Type.String(),
  leaseId: Type.String(),
});

const UploadLegalDocBody = Type.Object({
  legalDocUrl: Type.String(),
});

/**
 * Generates a secure, human-readable temporary password for tenants.
 * Length: 11 characters (e.g. "Ten-8492!Pk").
 * Meets all Supabase password requirements (uppercase, lowercase, number, symbol)
 * while avoiding visually ambiguous characters for seamless mobile touchscreen entry.
 */
export function generateTenantTempPassword(): string {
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
 * Dispatches an official branded welcome and onboarding email to a newly created tenant.
 */
export async function sendTenantWelcomeEmail(params: {
  tenantEmail: string;
  tenantName?: string | null;
  managerName?: string;
  workspaceName?: string;
  tempPassword?: string;
  inviteLink?: string | null;
  frontendUrl: string;
}) {
  const {
    tenantEmail,
    tenantName = "there",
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
    tenantName && tenantName.trim().length > 0 ? tenantName.trim() : "there";
  // Always use the official branded web portal URL for the primary action button.
  // Never pass external third-party backend links (*.supabase.co) into email CTA buttons,
  // as email security scanners (Gmail, Outlook) immediately classify mismatched authentication links as phishing.
  const actionUrl = `${publicBaseUrl}/login?email=${encodeURIComponent(tenantEmail)}`;
  const appDownloadUrl = `${publicBaseUrl}/download`;
  const subject = `Welcome to ${workspaceName} on PropertyStack`;

  const bodyHtml = `
    <h2 style="margin: 0 0 16px 0; color: #0f172a; font-size: 20px; font-weight: 700;">
      Welcome to your resident portal
    </h2>
    <p style="margin: 0 0 16px 0; font-size: 15px; line-height: 1.6; color: #334155;">
      Hi <strong>${escapeHtml(displayName)}</strong>,
    </p>
    <p style="margin: 0 0 24px 0; font-size: 15px; line-height: 1.6; color: #475569;">
      <strong>${escapeHtml(managerName)}</strong> has created your resident profile for <strong>${escapeHtml(workspaceName)}</strong> on PropertyStack. You can now access your tenancy details, review lease agreements, and manage rent payments directly online or on mobile.
    </p>

    <!-- SINGLE PRIMARY CALL TO ACTION -->
    <div style="margin: 0 0 28px 0; text-align: center;">
      <a href="${actionUrl}" target="_blank" style="display: inline-block; background-color: #0066FF; color: #ffffff; text-decoration: none; font-size: 15px; font-weight: 600; padding: 13px 32px; border-radius: 8px; box-shadow: 0 2px 8px rgba(0, 102, 255, 0.25);">
        Sign In to Your Account
      </a>
    </div>

    <!-- CLEAN ACCOUNT DETAILS BOX -->
    <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 18px 20px; margin: 0 0 24px 0;">
      <p style="margin: 0 0 12px 0; font-size: 13px; font-weight: 600; color: #475569; text-transform: uppercase; letter-spacing: 0.5px;">
        Account Sign-In Details
      </p>
      <p style="margin: 0 0 6px 0; font-size: 14px; color: #1e293b;">
        <strong>Email:</strong> ${escapeHtml(tenantEmail)}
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
      Prefer mobile? You can also <a href="${appDownloadUrl}" style="color: #0066FF; font-weight: 600; text-decoration: underline;">download the PropertyStack app</a> to manage your tenancy on the go.
    </p>
  `;

  const html = renderEmailLayout({
    title: subject,
    badge: "TENANT ONBOARDING",
    bodyHtml,
    recipientEmail: tenantEmail,
    preheader: `Welcome to your resident portal for ${workspaceName} on PropertyStack. View your tenancy details and sign in.`,
  });

  const plainText = `Hi ${displayName},\n\n${managerName} has created your resident profile for ${workspaceName} on PropertyStack.\n\nSign in to your account:\n${actionUrl}\n\nAccount Sign-In Details:\n- Email: ${tenantEmail}\n${tempPassword ? `- Temporary Password: ${tempPassword}\n` : ""}\nPrefer mobile? Download the PropertyStack app:\n${appDownloadUrl}\n\nBest regards,\nThe PropertyStack Team`;

  await sendEmail(tenantEmail, subject, plainText, html);
}

/**
 * Notifies all landlords associated with a workspace (via WorkspaceMember or Property ownership)
 * about the creation of a new tenant profile via both in-app notification and email.
 */
export async function notifyLandlordsOfNewTenant(params: {
  fastify: FastifyInstance;
  workspaceId: string;
  tenantName: string;
  tenantEmail?: string | null;
  tenantPhone?: string | null;
  managerName?: string;
  workspaceName?: string;
  frontendUrl: string;
}) {
  const {
    fastify,
    workspaceId,
    tenantName,
    tenantEmail,
    tenantPhone,
    managerName = "Your Property Manager",
    workspaceName = "PropertyStack Workspace",
    frontendUrl,
  } = params;

  // 1. Find all landlords in this workspace:
  // - Workspace members with role "LANDLORD"
  // - Property owners who have properties in this workspace
  const [landlordMembers, propertyOwners] = await Promise.all([
    prisma.workspaceMember.findMany({
      where: { workspaceId, role: "LANDLORD" },
      include: {
        user: { select: { id: true, name: true, email: true } },
      },
    }),
    prisma.property.findMany({
      where: { workspaceId, ownerId: { not: null }, deletedAt: null },
      include: {
        owner: { select: { id: true, name: true, email: true } },
      },
    }),
  ]);

  const landlordMap = new Map<
    string,
    { id: string; name: string | null; email: string }
  >();

  for (const m of landlordMembers) {
    if (m.user && m.user.email) {
      landlordMap.set(m.user.id, {
        id: m.user.id,
        name: m.user.name,
        email: m.user.email,
      });
    }
  }

  for (const p of propertyOwners) {
    if (p.owner && p.owner.email) {
      landlordMap.set(p.owner.id, {
        id: p.owner.id,
        name: p.owner.name,
        email: p.owner.email,
      });
    }
  }

  const landlords = Array.from(landlordMap.values());
  if (landlords.length === 0) return;

  const publicBaseUrl =
    frontendUrl &&
    !frontendUrl.includes("localhost") &&
    !frontendUrl.includes("127.0.0.1")
      ? frontendUrl.replace(/\/$/, "")
      : "https://propertystack.vercel.app";

  const subject = `New Tenant Profile Created: ${tenantName} - ${workspaceName}`;
  const landlordHubUrl = `${publicBaseUrl}/landlord/tenants`;

  await Promise.all(
    landlords.map(async (landlord) => {
      // 1. In-App Notification record in DB
      try {
        const notification = await prisma.notification.create({
          data: {
            userId: landlord.id,
            title: "New Tenant Created",
            message: `Manager ${managerName} created a profile for tenant "${tenantName}" in "${workspaceName}".`,
            type: "TENANT_CREATED",
          },
        });

        // Real-time socket event to the landlord
        fastify.io.to(`user:${landlord.id}`).emit("NOTIFICATION_CREATED", {
          id: notification.id,
          title: notification.title,
          message: notification.message,
          type: notification.type,
          createdAt: notification.createdAt,
        });
      } catch (notifErr) {
        fastify.log.error(
          notifErr,
          `Failed to create in-app notification for landlord ${landlord.id}`,
        );
      }

      // 2. Official email notification to landlord
      try {
        const displayName =
          landlord.name && landlord.name.trim().length > 0
            ? landlord.name.trim()
            : "Landlord";
        const bodyHtml = `
          <h2 style="margin: 0 0 16px 0; color: #0f172a; font-size: 20px; font-weight: 700;">
            New Tenant Profile Created
          </h2>
          <p style="margin: 0 0 16px 0; font-size: 15px; line-height: 1.6; color: #334155;">
            Hi <strong>${escapeHtml(displayName)}</strong>,
          </p>
          <p style="margin: 0 0 20px 0; font-size: 15px; line-height: 1.6; color: #475569;">
            Your property manager, <strong>${escapeHtml(managerName)}</strong>, has registered a new tenant profile in <strong>"${escapeHtml(workspaceName)}"</strong>.
          </p>

          <!-- TENANT DETAILS BOX -->
          <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-left: 4px solid #0066FF; border-radius: 8px; padding: 18px 20px; margin: 0 0 24px 0;">
            <p style="margin: 0 0 12px 0; font-size: 13px; font-weight: 700; color: #1e293b; text-transform: uppercase; letter-spacing: 0.5px;">
              Tenant Information
            </p>
            <table style="width: 100%; border-collapse: collapse; font-size: 14px; color: #334155;">
              <tr>
                <td style="padding: 6px 0; font-weight: 600; width: 140px; color: #64748b;">Full Name:</td>
                <td style="padding: 6px 0; font-weight: 700; color: #0f172a;">${escapeHtml(tenantName)}</td>
              </tr>
              <tr>
                <td style="padding: 6px 0; font-weight: 600; color: #64748b;">Email Address:</td>
                <td style="padding: 6px 0;">${tenantEmail ? escapeHtml(tenantEmail) : "<em>Not provided</em>"}</td>
              </tr>
              <tr>
                <td style="padding: 6px 0; font-weight: 600; color: #64748b;">Phone Number:</td>
                <td style="padding: 6px 0;">${tenantPhone ? escapeHtml(tenantPhone) : "<em>Not provided</em>"}</td>
              </tr>
              <tr>
                <td style="padding: 6px 0; font-weight: 600; color: #64748b;">Date Registered:</td>
                <td style="padding: 6px 0;">${new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</td>
              </tr>
            </table>
          </div>

          <!-- ACTION BUTTON -->
          <div style="margin: 0 0 24px 0;">
            <a href="${landlordHubUrl}" target="_blank" style="display: inline-block; background-color: #0066FF; color: #ffffff; text-decoration: none; font-size: 14px; font-weight: 600; padding: 12px 26px; border-radius: 8px; box-shadow: 0 2px 6px rgba(0, 102, 255, 0.25);">
              View Landlord Tenants Hub &rarr;
            </a>
          </div>
          <p style="margin: 0; font-size: 13px; line-height: 1.5; color: #64748b;">
            You can also monitor this tenant and view occupancy status in real-time from your PropertyStack Landlord Mobile App.
          </p>
        `;

        const html = renderEmailLayout({
          title: subject,
          badge: "TENANT NOTIFICATION",
          bodyHtml,
          recipientEmail: landlord.email,
          preheader: `New tenant profile created for ${tenantName} in ${workspaceName}.`,
        });

        const plainText = `Hi ${displayName},\n\nYour property manager, ${managerName}, has created a new tenant profile in ${workspaceName}.\n\nTenant Details:\n- Name: ${tenantName}\n- Email: ${tenantEmail || "Not provided"}\n- Phone: ${tenantPhone || "Not provided"}\n- Date: ${new Date().toLocaleDateString()}\n\nView details in your Landlord Tenants Hub:\n${landlordHubUrl}\n\nBest regards,\nThe PropertyStack Team`;

        await sendEmail(landlord.email, subject, plainText, html);
      } catch (emailErr) {
        fastify.log.error(
          emailErr,
          `Failed to send tenant creation email to landlord ${landlord.email}`,
        );
      }
    }),
  );
}

/**
 * Notifies a tenant when a lease agreement has been prepared and assigned to them,
 * triggering an in-app notification, WebSocket update, and branded email to review and sign.
 */
export async function notifyTenantOfLeaseReadyToSign(params: {
  fastify: FastifyInstance;
  workspaceId: string;
  tenantId: string;
  leaseId: string;
  propertyName: string;
  unitNumber?: string | null;
  startDate: string | Date;
  endDate?: string | Date | null;
  yearlyRent?: number;
  managerName?: string;
  workspaceName?: string;
  frontendUrl: string;
}) {
  const {
    fastify,
    workspaceId,
    tenantId,
    leaseId,
    propertyName,
    unitNumber,
    startDate,
    endDate,
    yearlyRent,
    managerName = "Your Property Manager",
    workspaceName = "PropertyStack Workspace",
    frontendUrl,
  } = params;

  // 1. Fetch Tenant details
  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { id: true, name: true, email: true },
  });

  if (!tenant) return;

  const displayName =
    tenant.name && tenant.name.trim().length > 0 ? tenant.name.trim() : "there";
  const unitLabel = unitNumber ? `Unit ${unitNumber}` : "Main Unit";
  const startFormatted = new Date(startDate).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  const endFormatted = endDate
    ? new Date(endDate).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "Ongoing";
  const rentFormatted = yearlyRent ? `₦${yearlyRent.toLocaleString()}` : null;

  // 2. In-App Notification record in DB
  try {
    let targetUserId: string | null = null;
    const directUser = await prisma.user.findUnique({
      where: { id: tenant.id },
      select: { id: true },
    });
    if (directUser) {
      targetUserId = directUser.id;
    } else if (tenant.email) {
      const emailUser = await prisma.user.findUnique({
        where: { email: tenant.email },
        select: { id: true },
      });
      if (emailUser) {
        targetUserId = emailUser.id;
      }
    }

    if (targetUserId) {
      const notification = await prisma.notification.create({
        data: {
          userId: targetUserId,
          title: "Lease Agreement Ready for Signature",
          message: `Manager "${managerName}" prepared your lease agreement for ${unitLabel}, "${propertyName}" in "${workspaceName}". Please review and sign the agreement to activate your tenancy.`,
          type: "LEASE_READY_TO_SIGN",
        },
      });

      // Real-time socket event to the tenant
      fastify.io.to(`user:${targetUserId}`).emit("NOTIFICATION_CREATED", {
        id: notification.id,
        title: notification.title,
        message: notification.message,
        type: notification.type,
        createdAt: notification.createdAt,
      });
    }
  } catch (notifErr) {
    fastify.log.error(
      notifErr,
      `[Lease] Failed to create in-app notification for tenant ${tenant.id}`,
    );
  }

  // 3. Branded Transactional Email
  if (!tenant.email) return;

  try {
    const publicBaseUrl =
      frontendUrl &&
      !frontendUrl.includes("localhost") &&
      !frontendUrl.includes("127.0.0.1")
        ? frontendUrl.replace(/\/$/, "")
        : "https://propertystack.vercel.app";

    const subject = `Lease Agreement Ready for Signature: ${propertyName} - ${workspaceName}`;
    const appDownloadUrl = `${publicBaseUrl}/download`;

    const bodyHtml = `
      <h2 style="margin: 0 0 16px 0; color: #0f172a; font-size: 20px; font-weight: 700;">
        Your Lease Agreement is Ready for Signature
      </h2>
      <p style="margin: 0 0 16px 0; font-size: 15px; line-height: 1.6; color: #334155;">
        Hi <strong>${escapeHtml(displayName)}</strong>,
      </p>
      <p style="margin: 0 0 20px 0; font-size: 15px; line-height: 1.6; color: #475569;">
        <strong>${escapeHtml(managerName)}</strong> has prepared your official lease agreement for <strong>${escapeHtml(propertyName)}</strong> in <strong>${escapeHtml(workspaceName)}</strong>.
      </p>

      <!-- TENANCY TERMS SUMMARY BOX -->
      <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-left: 4px solid #0066FF; border-radius: 8px; padding: 18px 20px; margin: 0 0 24px 0;">
        <p style="margin: 0 0 12px 0; font-size: 13px; font-weight: 700; color: #1e293b; text-transform: uppercase; letter-spacing: 0.5px;">
          Tenancy Agreement Details
        </p>
        <table style="width: 100%; border-collapse: collapse; font-size: 14px; color: #334155;">
          <tr>
            <td style="padding: 6px 0; font-weight: 600; width: 140px; color: #64748b;">Property:</td>
            <td style="padding: 6px 0; font-weight: 700; color: #0f172a;">${escapeHtml(propertyName)}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; font-weight: 600; color: #64748b;">Assigned Unit:</td>
            <td style="padding: 6px 0; font-weight: 600; color: #0066FF;">${escapeHtml(unitLabel)}</td>
          </tr>
          ${
            rentFormatted
              ? `
          <tr>
            <td style="padding: 6px 0; font-weight: 600; color: #64748b;">Yearly Rent:</td>
            <td style="padding: 6px 0; font-weight: 700; color: #0f172a;">${escapeHtml(rentFormatted)}</td>
          </tr>
          `
              : ""
          }
          <tr>
            <td style="padding: 6px 0; font-weight: 600; color: #64748b;">Lease Period:</td>
            <td style="padding: 6px 0;">${startFormatted} &ndash; ${endFormatted}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; font-weight: 600; color: #64748b;">Managed By:</td>
            <td style="padding: 6px 0;">${escapeHtml(managerName)}</td>
          </tr>
        </table>
      </div>

      <!-- CALL TO ACTION: MOBILE APP / DOWNLOAD -->
      <div style="margin: 0 0 24px 0; text-align: center;">
        <a href="${appDownloadUrl}" target="_blank" style="display: inline-block; background-color: #0066FF; color: #ffffff; text-decoration: none; font-size: 15px; font-weight: 600; padding: 13px 32px; border-radius: 8px; box-shadow: 0 2px 8px rgba(0, 102, 255, 0.25);">
          Open App & Sign Agreement &rarr;
        </a>
      </div>

      <p style="margin: 0 0 16px 0; font-size: 13px; line-height: 1.6; color: #64748b; text-align: center;">
        Open the <strong>PropertyStack Mobile App</strong> on your Android device to review the terms, verify the manager's signature, and apply your digital signature.
      </p>
      <p style="margin: 0; font-size: 12px; color: #94a3b8; text-align: center;">
        Need to log in or download the app first? Visit the <a href="${appDownloadUrl}" style="color: #0066FF; text-decoration: underline;">PropertyStack Mobile Download Center</a>.
      </p>
    `;

    const html = renderEmailLayout({
      title: subject,
      badge: "LEASE AGREEMENT",
      bodyHtml,
      recipientEmail: tenant.email,
      preheader: `Your lease agreement for ${unitLabel}, ${propertyName} in ${workspaceName} is ready for digital signature.`,
    });

    const plainText = `Hi ${displayName},\n\nYour property manager, ${managerName}, has prepared your lease agreement for ${unitLabel}, ${propertyName} in ${workspaceName}.\n\nTenancy Details:\n- Property: ${propertyName}\n- Unit: ${unitLabel}\n${rentFormatted ? `- Yearly Rent: ${rentFormatted}\n` : ""}- Period: ${startFormatted} to ${endFormatted}\n\nPlease open the PropertyStack mobile app on your phone to review the terms and apply your signature:\n${appDownloadUrl}\n\nBest regards,\nThe PropertyStack Team`;

    console.log(
      `[Lease] Dispatching lease agreement ready email to tenant: ${tenant.email} (Property: ${propertyName}, Unit: ${unitLabel})`,
    );
    const emailRes = await sendEmail(tenant.email, subject, plainText, html);
    console.log(
      `[Lease] Successfully delivered lease agreement email to ${tenant.email}:`,
      emailRes,
    );
  } catch (emailErr) {
    console.error(
      `[Lease] Failed to send lease agreement email to tenant ${tenant.email}:`,
      emailErr,
    );
    fastify.log.error(
      emailErr,
      `[Lease] Failed to send lease agreement email to tenant ${tenant.email}`,
    );
  }
}

/**
 * Notifies a tenant that their tenancy has been formally concluded/ended by the manager.
 * Sends both an in-app notification (with real-time socket event) and a branded transactional email.
 */
export async function notifyTenantOfTenancyEnded(params: {
  fastify: FastifyInstance;
  workspaceId: string;
  tenantId: string;
  leaseId: string;
  propertyName: string;
  unitNumber?: string | null;
  managerName?: string;
  workspaceName?: string;
  reason?: string;
  endDate: Date;
  frontendUrl: string;
}) {
  const {
    fastify,
    workspaceId,
    tenantId,
    leaseId,
    propertyName,
    unitNumber,
    managerName = "Your Property Manager",
    workspaceName = "PropertyStack Workspace",
    reason,
    endDate,
    frontendUrl,
  } = params;

  // 1. Fetch Tenant details
  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { id: true, name: true, email: true },
  });

  if (!tenant) return;

  const displayName =
    tenant.name && tenant.name.trim().length > 0 ? tenant.name.trim() : "there";
  const unitLabel = unitNumber ? `Unit ${unitNumber}` : null;
  const unitText = unitLabel ? ` (${unitLabel})` : "";
  const notifMessage = `Your tenancy at ${propertyName}${unitText} has been concluded by ${managerName}.`;

  // 2. In-App Notification record in DB & Socket Event
  try {
    let targetUserId: string | null = null;
    const directUser = await prisma.user.findUnique({
      where: { id: tenant.id },
      select: { id: true },
    });
    if (directUser) {
      targetUserId = directUser.id;
    } else if (tenant.email) {
      const emailUser = await prisma.user.findUnique({
        where: { email: tenant.email },
        select: { id: true },
      });
      if (emailUser) {
        targetUserId = emailUser.id;
      }
    }

    if (targetUserId) {
      const notification = await prisma.notification.create({
        data: {
          userId: targetUserId,
          title: "Tenancy Ended",
          message: notifMessage,
          type: "TENANCY_ENDED",
        },
      });

      // Real-time socket event to the tenant
      fastify.io.to(`user:${targetUserId}`).emit("NOTIFICATION_CREATED", {
        id: notification.id,
        title: notification.title,
        message: notification.message,
        type: notification.type,
        createdAt: notification.createdAt,
      });
    }
  } catch (notifErr) {
    fastify.log.error(
      notifErr,
      `[Tenancy End] Failed to create in-app notification for tenant ${tenant.id}`,
    );
  }

  // 3. Branded Transactional Email
  if (!tenant.email) return;

  try {
    const publicBaseUrl =
      frontendUrl &&
      !frontendUrl.includes("localhost") &&
      !frontendUrl.includes("127.0.0.1")
        ? frontendUrl.replace(/\/$/, "")
        : "https://propertystack.vercel.app";

    const appDownloadUrl = `${publicBaseUrl}/download`;
    const subject = `Notice of Tenancy Conclusion: ${propertyName} - ${workspaceName}`;
    const dateFormatted = endDate.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });

    const rawReason = (reason || "").trim();
    const reasonDisplay = rawReason
      ? rawReason
          .replace(/_/g, " ")
          .toLowerCase()
          .replace(/\b\w/g, (c) => c.toUpperCase())
      : "Standard Conclusion / Voluntary Departure";

    const bodyHtml = `
      <h2 style="margin: 0 0 16px 0; color: #0f172a; font-size: 20px; font-weight: 700;">
        Tenancy Conclusion Notice
      </h2>
      <p style="margin: 0 0 16px 0; font-size: 15px; line-height: 1.6; color: #334155;">
        Hi <strong>${escapeHtml(displayName)}</strong>,
      </p>
      <p style="margin: 0 0 20px 0; font-size: 15px; line-height: 1.6; color: #475569;">
        This email confirms that your tenancy for <strong>${escapeHtml(propertyName)}</strong>${unitLabel ? ` (<strong>${escapeHtml(unitLabel)}</strong>)` : ""} in <strong>${escapeHtml(workspaceName)}</strong> has been formally concluded.
      </p>

      <!-- TENANCY CONCLUSION SUMMARY BOX -->
      <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-left: 4px solid #ef4444; border-radius: 8px; padding: 18px 20px; margin: 0 0 24px 0;">
        <p style="margin: 0 0 12px 0; font-size: 13px; font-weight: 700; color: #1e293b; text-transform: uppercase; letter-spacing: 0.5px;">
          Tenancy Closure Details
        </p>
        <table style="width: 100%; border-collapse: collapse; font-size: 14px; color: #334155;">
          <tr>
            <td style="padding: 6px 0; font-weight: 600; width: 140px; color: #64748b;">Property:</td>
            <td style="padding: 6px 0; font-weight: 700; color: #0f172a;">${escapeHtml(propertyName)}</td>
          </tr>
          ${
            unitLabel
              ? `
          <tr>
            <td style="padding: 6px 0; font-weight: 600; color: #64748b;">Assigned Unit:</td>
            <td style="padding: 6px 0; font-weight: 700; color: #0f172a;">${escapeHtml(unitLabel)}</td>
          </tr>
          `
              : ""
          }
          <tr>
            <td style="padding: 6px 0; font-weight: 600; color: #64748b;">Effective Date:</td>
            <td style="padding: 6px 0; font-weight: 700; color: #0f172a;">${dateFormatted}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; font-weight: 600; color: #64748b;">Reason / Status:</td>
            <td style="padding: 6px 0; font-weight: 600; color: #ef4444;">${escapeHtml(reasonDisplay)}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; font-weight: 600; color: #64748b;">Managed By:</td>
            <td style="padding: 6px 0;">${escapeHtml(managerName)}</td>
          </tr>
        </table>
      </div>

      <!-- NEXT STEPS BOX -->
      <div style="background-color: #f1f5f9; border-radius: 8px; padding: 16px; margin: 0 0 24px 0; font-size: 13px; color: #475569; line-height: 1.6;">
        <strong style="color: #0f172a; display: block; margin-bottom: 6px;">Important Handover Reminders:</strong>
        <ul style="margin: 0; padding-left: 18px;">
          <li>Ensure all keys, access cards, and remotes are returned to the property manager.</li>
          <li>A final walkthrough inspection will be conducted to assess the unit condition.</li>
          <li>You can still access your past payment history, tenancy receipts, and documents via the PropertyStack app.</li>
        </ul>
      </div>

      <!-- CALL TO ACTION -->
      <div style="margin: 0 0 24px 0; text-align: center;">
        <a href="${appDownloadUrl}" target="_blank" style="display: inline-block; background-color: #0066FF; color: #ffffff; text-decoration: none; font-size: 15px; font-weight: 600; padding: 12px 28px; border-radius: 8px; box-shadow: 0 2px 8px rgba(0, 102, 255, 0.25);">
          Open Resident Portal &rarr;
        </a>
      </div>

      <p style="margin: 0; font-size: 12px; color: #94a3b8; text-align: center;">
        If you have any questions regarding this tenancy conclusion, please contact your property manager directly.
      </p>
    `;

    const html = renderEmailLayout({
      title: subject,
      badge: "TENANCY ENDED",
      bodyHtml,
      recipientEmail: tenant.email,
      preheader: `Notice of tenancy conclusion for ${propertyName} in ${workspaceName}.`,
    });

    const plainText = `Hi ${displayName},\n\nThis is an official confirmation that your tenancy for ${propertyName}${unitLabel ? ` (${unitLabel})` : ""} in ${workspaceName} has been formally ended.\n\nClosure Details:\n- Property: ${propertyName}\n${unitLabel ? `- Unit: ${unitLabel}\n` : ""}- Effective Date: ${dateFormatted}\n- Reason: ${reasonDisplay}\n- Managed By: ${managerName}\n\nImportant Reminders:\n- Ensure all keys and access cards are returned to your manager.\n- A final walkthrough inspection will be scheduled.\n- You can access past receipts and records via the PropertyStack app:\n${appDownloadUrl}\n\nBest regards,\nThe PropertyStack Team`;

    console.log(
      `[Tenancy End] Dispatching tenancy closure email to tenant: ${tenant.email} (Property: ${propertyName})`,
    );
    const emailRes = await sendEmail(tenant.email, subject, plainText, html);
    console.log(
      `[Tenancy End] Successfully delivered tenancy closure email to ${tenant.email}:`,
      emailRes,
    );
  } catch (emailErr) {
    console.error(
      `[Tenancy End] Failed to send tenancy closure email to tenant ${tenant.email}:`,
      emailErr,
    );
    fastify.log.error(
      emailErr,
      `[Tenancy End] Failed to send tenancy closure email to tenant ${tenant.email}`,
    );
  }
}

export default async function tenantRoutes(fastify: FastifyInstance) {
  const server = fastify.withTypeProvider<TypeBoxTypeProvider>();
  server.addHook("preHandler", authenticate);
  server.addHook("preHandler", verifyWorkspaceAccess);

  // In-flight guard so concurrent duplicate-email POST /tenants return 409 Conflict instead of 3x 201
  const inFlightTenantEmails = new Set<string>();

  // Shared legal drafting escrow & fee configuration for managers
  server.get<{ Params: Static<typeof WorkspaceParams> }>(
    "/legal-drafting-config",
    {
      preHandler: requireManager,
      schema: { params: WorkspaceParams },
    },
    async (_request, reply) => {
      return reply.send({
        bankName:
          process.env.LEGAL_BANK_NAME ||
          process.env.NEXT_PUBLIC_LEGAL_BANK_NAME ||
          "Providus Bank",
        accountNumber:
          process.env.LEGAL_ACCOUNT_NUMBER ||
          process.env.NEXT_PUBLIC_LEGAL_ACCOUNT_NUMBER ||
          "0100293847",
        accountName:
          process.env.LEGAL_ACCOUNT_NAME ||
          process.env.NEXT_PUBLIC_LEGAL_ACCOUNT_NAME ||
          "PropertyStack Legal Escrow",
        feePercentage: 10,
      });
    },
  );

  // List tenants with active lease info (Management only)
  server.get<{
    Params: Static<typeof WorkspaceParams>;
    Querystring: Static<typeof WorkspaceQuery>;
  }>(
    "/",
    {
      preHandler: requireManagement,
      schema: { params: WorkspaceParams, querystring: WorkspaceQuery },
    },
    async (request, reply) => {
      const { workspaceId } = request.params;
      const { page = "1", limit = "20" } = request.query || {};

      const pageNum = Math.max(1, parseInt(page, 10) || 1);
      const limitNum = Math.max(1, Math.min(100, parseInt(limit, 10) || 20));
      const skip = (pageNum - 1) * limitNum;

      const userId = request.userId!;
      const userRole = request.userRole!;
      await reconcileWorkspaceExpiredLeases(
        workspaceId,
        (fastify as FastifyInstance & { io?: RealtimeEmitter }).io,
      );
      const cacheKey = `${userId}:${workspaceId}:${pageNum}:${limitNum}`;
      const now = Date.now();
      const cached = tenantsCache.get(cacheKey);
      if (cached && cached.expiresAt > now) {
        return reply.send(cached.response);
      }

      const whereClause: Prisma.TenantWhereInput = {
        workspaceId,
        deletedAt: null,
      };

      if (userRole === "LANDLORD") {
        whereClause.leases = { some: { property: { ownerId: userId } } };
      }

      const [tenants, total] = await Promise.all([
        prisma.tenant.findMany({
          where: whereClause,
          include: {
            leases: {
              where:
                userRole === "LANDLORD"
                  ? { property: { ownerId: userId } }
                  : undefined,
              include: {
                property: { select: { id: true, name: true } },
                unit: {
                  select: {
                    id: true,
                    unitNumber: true,
                    type: true,
                    status: true,
                  },
                },
                payments: {
                  select: { id: true, status: true, dueDate: true },
                  orderBy: { dueDate: "desc" },
                  take: 1, // Only need the most recent payment to determine status
                },
                renewalOffers: {
                  orderBy: { sentAt: "desc" },
                  take: 1,
                },
              },
              orderBy: { createdAt: "desc" },
            },
          },
          orderBy: { createdAt: "desc" },
          skip,
          take: limitNum,
        }),
        prisma.tenant.count({ where: whereClause }),
      ]);

      const formattedTenants = await Promise.all(
        tenants.map(async (t) => {
          let inviteAccepted = false;
          let accountStatus = "INVITED";
          if (t.email) {
            try {
              const { data: supaData } =
                await supabaseAdmin.auth.admin.getUserById(t.id);
              if (supaData?.user) {
                const mustChange =
                  supaData.user.user_metadata?.mustChangePassword === true;
                const hasLoggedIn = Boolean(supaData.user.last_sign_in_at);
                inviteAccepted = hasLoggedIn && !mustChange;
                accountStatus = inviteAccepted ? "ACTIVE" : "INVITED";
              }
            } catch {
              // fallback if user is not in Supabase Auth
            }
          }

          let computedStatus = "INVITED";
          if (!inviteAccepted) {
            computedStatus = "INVITED";
          } else if (!t.leases || t.leases.length === 0) {
            computedStatus = "NO_LEASE";
          } else {
            const activeLease = t.leases.find((l) => l.status === "ACTIVE");
            const pendingRenewalLease = t.leases.find(
              (l) => l.status === "PENDING_RENEWAL",
            );
            const holdoverLease = t.leases.find(
              (l) =>
                l.status === "EXPIRED" &&
                !l.renewedToLeaseId &&
                l.unit?.status !== "VACANT",
            );
            const primaryLease =
              activeLease ||
              pendingRenewalLease ||
              holdoverLease ||
              t.leases[0];
            computedStatus = primaryLease.status || "ACTIVE";
          }

          return {
            ...t,
            inviteAccepted,
            accountStatus,
            status: computedStatus,
          };
        }),
      );

      const responseBody = {
        tenants: formattedTenants,
        pagination: {
          total,
          page: pageNum,
          pageSize: limitNum,
          totalPages: Math.ceil(total / limitNum),
        },
      };

      tenantsCache.set(cacheKey, {
        response: responseBody,
        expiresAt: Date.now() + CACHE_TTL,
      });

      return reply.send(responseBody);
    },
  );

  // Get single tenant profile (Management only)
  server.get<{ Params: Static<typeof TenantIdParams> }>(
    "/:id",
    {
      preHandler: requireManagement,
      schema: { params: TenantIdParams },
    },
    async (request, reply) => {
      const { workspaceId, id } = request.params;
      const userRole = request.userRole || "";
      const userId = request.userId || "";

      await reconcileWorkspaceExpiredLeases(
        workspaceId,
        (fastify as FastifyInstance & { io?: RealtimeEmitter }).io,
      );

      const tenantWhere: Prisma.TenantWhereInput = {
        id,
        workspaceId,
        deletedAt: null,
      };

      if (userRole === "LANDLORD") {
        tenantWhere.leases = { some: { property: { ownerId: userId } } };
      }

      const tenant = await prisma.tenant.findFirst({
        where: tenantWhere,
        include: {
          workspace: {
            select: {
              requireLandlordRenewalApproval: true,
              allowPartialPayments: true,
            },
          },
          maintenanceRequests: {
            where:
              userRole === "LANDLORD"
                ? { property: { ownerId: userId } }
                : undefined,
            orderBy: { createdAt: "desc" },
            take: 10,
            select: {
              id: true,
              description: true,
              status: true,
              priority: true,
              createdAt: true,
              property: { select: { id: true, name: true } },
            },
          },
          leases: {
            where:
              userRole === "LANDLORD"
                ? { property: { ownerId: userId } }
                : undefined,
            include: {
              property: {
                select: { id: true, name: true, address: true, ownerId: true },
              },
              unit: {
                select: { id: true, unitNumber: true, type: true, status: true },
              },
              payments: {
                orderBy: { dueDate: "desc" },
              },
              renewalOffers: {
                orderBy: { sentAt: "desc" },
                take: 5,
              },
            },
            orderBy: { startDate: "desc" },
          },
        },
      });
      if (!tenant) return reply.status(404).send({ error: "Tenant not found" });

      let inviteAccepted = false;
      let accountStatus = "INVITED";
      if (tenant.email) {
        try {
          const { data: supaData } =
            await supabaseAdmin.auth.admin.getUserById(tenant.id);
          if (supaData?.user) {
            const mustChange =
              supaData.user.user_metadata?.mustChangePassword === true;
            const hasLoggedIn = Boolean(supaData.user.last_sign_in_at);
            inviteAccepted = hasLoggedIn && !mustChange;
            accountStatus = inviteAccepted ? "ACTIVE" : "INVITED";
          }
        } catch {}
      }

      let computedStatus = "INVITED";
      if (!inviteAccepted) {
        computedStatus = "INVITED";
      } else if (!tenant.leases || tenant.leases.length === 0) {
        computedStatus = "NO_LEASE";
      } else {
        const activeLease = tenant.leases.find((l) => l.status === "ACTIVE");
        const pendingRenewalLease = tenant.leases.find(
          (l) => l.status === "PENDING_RENEWAL",
        );
        const holdoverLease = tenant.leases.find(
          (l) =>
            l.status === "EXPIRED" &&
            !l.renewedToLeaseId &&
            l.unit?.status !== "VACANT",
        );
        const primaryLease =
          activeLease || pendingRenewalLease || holdoverLease || tenant.leases[0];
        computedStatus = primaryLease.status || "ACTIVE";
      }

      return reply.send({
        tenant: {
          ...tenant,
          inviteAccepted,
          accountStatus,
          status: computedStatus,
        },
      });
    },
  );

  // Create tenant
  server.post<{
    Params: Static<typeof WorkspaceParams>;
    Body: Static<typeof CreateTenantBody>;
  }>(
    "/",
    {
      preHandler: [requireManager, costGuard("tenant.create")],
      schema: { params: WorkspaceParams, body: CreateTenantBody },
    },
    async (request, reply) => {
      const { workspaceId } = request.params;
      const { name, email, phone, password } = request.body;
      const trimmedName = (name || "").trim();
      const trimmedEmail = email?.trim() ? email.toLowerCase().trim() : undefined;
      const trimmedPhone = phone?.trim() || undefined;

      if (!trimmedName) {
        return reply.status(400).send({ error: "Tenant name is required" });
      }
      if (trimmedEmail && !isValidEmail(trimmedEmail)) {
        return reply.status(400).send({ error: "Invalid email format" });
      }
      if (trimmedPhone && !isValidPhone(trimmedPhone)) {
        return reply.status(400).send({ error: "Invalid phone number format" });
      }

      const emailLockKey = trimmedEmail ? `${workspaceId}:${trimmedEmail}` : null;
      if (emailLockKey && inFlightTenantEmails.has(emailLockKey)) {
        return reply.status(409).send({
          error: "A tenant with this email is already being created.",
        });
      }
      if (emailLockKey) {
        inFlightTenantEmails.add(emailLockKey);
      }
      try {

      await reconcileWorkspaceIfPastDue(workspaceId, {
        io: (fastify as FastifyInstance & { io?: RealtimeEmitter }).io,
      });

      // Subscription Limits and Tenant Creation in Transaction to prevent race conditions
      const result = await prisma
        .$transaction(
          async (tx: Prisma.TransactionClient) => {
            // Lock the workspace record to prevent race conditions on limit checks (parameterized with Prisma.sql)
            await tx.$executeRaw(Prisma.sql`SELECT id FROM "Workspace" WHERE id = ${workspaceId} FOR UPDATE`);

            const workspace = await tx.workspace.findUnique({
              where: { id: workspaceId },
            });
            const plan = workspace?.plan || "FREE";

            if (plan === "FREE" || plan === "PRO") {
              const tenantCount = await tx.tenant.count({
                where: { workspaceId, deletedAt: null },
              });
              const limit = plan === "FREE" ? 3 : 50;
              if (tenantCount >= limit) {
                throw new Error(`LIMIT_REACHED:${limit}`);
              }
            }

            let supabaseUserId: string | null = null;
            let isNewAuthAccount = false;
            // Security: Always generate temp password server-side; only used for brand-new auth accounts
            let tempPassword: string | undefined = undefined;

            // If email is provided, create or link a Supabase Auth account for the mobile app
            if (email) {
              const normalizedEmail = email.toLowerCase().trim();
              const generatedPassword = generateTenantTempPassword();
              const frontendUrl =
                process.env.FRONTEND_URL &&
                !process.env.FRONTEND_URL.includes("localhost") &&
                !process.env.FRONTEND_URL.includes("127.0.0.1")
                  ? process.env.FRONTEND_URL
                  : "https://propertystack.vercel.app";
              const { data: linkData, error: linkError } =
                await supabaseAdmin.auth.admin.generateLink({
                  type: "invite",
                  email: normalizedEmail,
                  options: {
                    data: { name, role: "TENANT", mustChangePassword: true },
                    redirectTo: `${frontendUrl}/login`,
                  },
                });

              const linkDataAny = linkData as unknown as {
                user: { id: string };
                properties?: { action_link?: string };
              };
              if (
                linkError ||
                !linkDataAny ||
                !linkDataAny.properties?.action_link
              ) {
                const authError =
                  linkError || new Error("Failed to generate invite link");
                if (
                  authError.message.includes("already") &&
                  authError.message.includes("registered")
                ) {
                  // Security: Existing account — NEVER overwrite their password or return credentials/magic links
                  let page = 1;
                  const perPage = 100;
                  while (!supabaseUserId && page <= 5) {
                    const { data: listData, error: listErr } =
                      await supabaseAdmin.auth.admin.listUsers({ page, perPage });
                    if (listErr || !listData?.users) break;
                    const existing = listData.users.find(
                      (u) => u.email?.toLowerCase().trim() === normalizedEmail,
                    );
                    if (existing) {
                      supabaseUserId = existing.id;
                      break;
                    }
                    if (listData.users.length < perPage) break;
                    page++;
                  }
                  if (!supabaseUserId) {
                    throw new Error("AUTH_ERR:Could not find existing account");
                  }
                } else {
                  request.log.error(
                    { err: authError },
                    "[CreateTenant] Supabase invite link generation failed",
                  );
                  throw new Error(
                    "AUTH_ERR:Unable to provision tenant authentication account. Please verify the email address and try again.",
                  );
                }
              } else {
                supabaseUserId = linkDataAny.user.id;
                isNewAuthAccount = true;
                tempPassword = generatedPassword;
              }

              // Security: ONLY set temporary password for newly created auth accounts — NEVER reset existing users' passwords
              if (supabaseUserId && isNewAuthAccount && tempPassword) {
                const { error: updateError } =
                  await supabaseAdmin.auth.admin.updateUserById(supabaseUserId, {
                    password: tempPassword,
                    email_confirm: true,
                  });
                if (updateError) {
                  request.log.error(
                    { err: updateError },
                    "[CreateTenant] Failed to initialize tenant credentials",
                  );
                  throw new Error(
                    "AUTH_ERR:Unable to initialize tenant credentials. Please try again.",
                  );
                }
              }

              if (supabaseUserId) {
                const existingDbUser = await tx.user.findUnique({
                  where: { email: normalizedEmail },
                });
                if (existingDbUser && existingDbUser.id !== supabaseUserId) {
                  // Security: Never reassign/merge a SUPER_ADMIN or privileged cross-workspace user's ID
                  if (existingDbUser.role === "SUPER_ADMIN") {
                    throw new Error("AUTH_ERR:This email cannot be added as a tenant.");
                  }
                  const oldId = existingDbUser.id;
                  const newId = supabaseUserId;
                  await tx.$executeRaw(Prisma.sql`UPDATE "WorkspaceMember" SET "userId" = ${newId} WHERE "userId" = ${oldId}`);
                  await tx.$executeRaw(Prisma.sql`UPDATE "Notification" SET "userId" = ${newId} WHERE "userId" = ${oldId}`);
                  await tx.$executeRaw(Prisma.sql`UPDATE "MaintenanceMessage" SET "senderId" = ${newId} WHERE "senderId" = ${oldId}`);
                  await tx.$executeRaw(Prisma.sql`UPDATE "Property" SET "ownerId" = ${newId} WHERE "ownerId" = ${oldId}`);
                  await tx.$executeRaw(Prisma.sql`UPDATE "User" SET id = ${newId} WHERE id = ${oldId}`);
                } else if (!existingDbUser) {
                  await tx.user.create({
                    data: { id: supabaseUserId, email: normalizedEmail, name, role: "TENANT" },
                  });
                }

                // Only insert TENANT membership if the user is not already a member of this workspace
                const existingMembership = await tx.workspaceMember.findUnique({
                  where: {
                    userId_workspaceId: { userId: supabaseUserId, workspaceId },
                  },
                });
                if (!existingMembership) {
                  await tx.workspaceMember.create({
                    data: {
                      userId: supabaseUserId,
                      workspaceId,
                      role: "TENANT",
                    },
                  });
                }
              }
            }

            const tenantId = supabaseUserId || undefined;
            const tenant = tenantId
              ? await tx.tenant.upsert({
                  where: { tenant_workspace_id: { id: tenantId, workspaceId } },
                  update: { name: trimmedName, email: trimmedEmail, phone: trimmedPhone, workspaceId, deletedAt: null },
                  create: { id: tenantId, name: trimmedName, email: trimmedEmail, phone: trimmedPhone, workspaceId },
                })
              : await tx.tenant.create({
                  data: { name: trimmedName, email: trimmedEmail, phone: trimmedPhone, workspaceId },
                });

            return { tenant, tempPassword, isNewAuthAccount };
          },
          { maxWait: 10000, timeout: 20000 },
        )
        .catch((err: unknown) => {
          const errorMsg = (err as Error).message;
          if (errorMsg?.startsWith("LIMIT_REACHED")) {
            const limit = errorMsg.split(":")[1];
            throw {
              statusCode: 402,
              message: `Plan limit reached: Maximum ${limit} tenants allowed. Please upgrade your plan.`,
            };
          }
          if (errorMsg?.startsWith("AUTH_ERR:")) {
            throw {
              statusCode: 400,
              message: errorMsg.slice("AUTH_ERR:".length),
            };
          }
          throw err;
        });

      // Emit real-time update to the workspace room
      fastify.io
        .to(`workspace:${workspaceId}`)
        .emit("TENANT_CREATED", {
          tenantId: (result as { tenant: { id: string } }).tenant.id,
          message: "A new tenant has been created.",
        });

      await logAction({
        userId: request.userId!,
        action: "CREATE_TENANT",
        entityType: "TENANT",
        entityId: (result as { tenant: { id: string } }).tenant.id,
        details: `Created tenant profile for "${name}" (${email || "no email"}).`,
        workspaceId,
        req: request,
      });

      clearWorkspaceCache(workspaceId);

      const frontendUrl =
        process.env.FRONTEND_URL &&
        !process.env.FRONTEND_URL.includes("localhost") &&
        !process.env.FRONTEND_URL.includes("127.0.0.1")
          ? process.env.FRONTEND_URL
          : "https://propertystack.vercel.app";

      // Fetch manager and workspace details for notifications & emails
      const [manager, workspace] = await Promise.all([
        prisma.user.findUnique({
          where: { id: request.userId },
          select: { name: true, email: true },
        }),
        prisma.workspace.findUnique({
          where: { id: workspaceId },
          select: { name: true },
        }),
      ]);

      const managerName = manager?.name || "Your Property Manager";
      const workspaceName = workspace?.name || "PropertyStack Workspace";
      const tempPassword = (result as { tempPassword?: string }).tempPassword;
      const isNewAuthAccount = (result as { isNewAuthAccount?: boolean }).isNewAuthAccount;

      // 1. Send welcome email and in-app welcome notification to the new tenant
      // Credentials are delivered strictly via email, never returned in the API response.
      if (email) {
        sendTenantWelcomeEmail({
          tenantEmail: email,
          tenantName: name,
          managerName,
          workspaceName,
          tempPassword,
          frontendUrl,
        }).catch((emailErr) => {
          request.log.error(
            { err: emailErr },
            `[Create Tenant] Failed to send welcome email to tenant ${email}`,
          );
        });

        // In-app welcome notification for tenant
        const tenantUserId = (result as { tenant: { id: string } }).tenant.id;
        if (tenantUserId) {
          prisma.notification
            .create({
              data: {
                userId: tenantUserId,
                title: "Welcome to PropertyStack!",
                message: `Your tenant account is active in "${workspaceName}". You can view your lease, pay rent, and submit maintenance requests right here.`,
                type: "WELCOME",
              },
            })
            .catch(() => {});
        }
      }

      // 2. Notify all landlords in this workspace (In-App Notification + Email)
      notifyLandlordsOfNewTenant({
        fastify,
        workspaceId,
        tenantName: trimmedName,
        tenantEmail: trimmedEmail || null,
        tenantPhone: trimmedPhone || null,
        managerName,
        workspaceName,
        frontendUrl,
      }).catch((notifErr) => {
        request.log.error(
          { err: notifErr },
          `[Create Tenant] Failed to notify landlords in workspace ${workspaceId}`,
        );
      });

      // Security: Never expose temporary passwords or Supabase invite links in HTTP API responses
      return reply.status(201).send({
        tenant: (result as { tenant: unknown }).tenant,
        inviteSent: Boolean(email),
        existingAccount: Boolean(email && !isNewAuthAccount),
        credentials: email
          ? {
              email,
              deliveryMethod: "EMAIL",
            }
          : null,
      });
      } finally {
        if (emailLockKey) {
          inFlightTenantEmails.delete(emailLockKey);
        }
      }
    },
  );

  // Update tenant
  server.put<{
    Params: Static<typeof TenantIdParams>;
    Body: Static<typeof UpdateTenantBody>;
  }>(
    "/:id",
    {
      preHandler: requireManager,
      schema: { params: TenantIdParams, body: UpdateTenantBody },
    },
    async (request, reply) => {
      const { workspaceId, id } = request.params;
      const { name, email, phone, allowPartialPayments } = request.body;

      const updateData: Prisma.TenantUpdateInput = {};
      if (name !== undefined) {
        const trimmedName = name.trim();
        if (!trimmedName) {
          return reply.status(400).send({ error: "Tenant name cannot be empty" });
        }
        updateData.name = trimmedName;
      }
      if (email !== undefined) {
        const trimmedEmail = email ? email.trim().toLowerCase() : "";
        if (trimmedEmail && !isValidEmail(trimmedEmail)) {
          return reply.status(400).send({ error: "Invalid email format" });
        }
        updateData.email = trimmedEmail || null;
      }
      if (phone !== undefined) {
        const trimmedPhone = phone ? phone.trim() : "";
        if (trimmedPhone && !isValidPhone(trimmedPhone)) {
          return reply.status(400).send({ error: "Invalid phone number format" });
        }
        updateData.phone = trimmedPhone || null;
      }
      if (allowPartialPayments !== undefined) {
        updateData.allowPartialPayments = allowPartialPayments;
      }

      try {
        const tenant = await prisma.tenant.update({
          where: { tenant_workspace_id: { id, workspaceId } },
          data: updateData,
        });

        await logAction({
          userId: request.userId!,
          action: "UPDATE_TENANT",
          entityType: "TENANT",
          entityId: tenant.id,
          details: `Updated tenant profile details for "${tenant.name}".`,
          workspaceId,
          req: request,
        });

        clearWorkspaceCache(workspaceId);
        return reply.send({ tenant });
      } catch (e) {
        return reply.status(404).send({ error: "Tenant not found" });
      }
    },
  );

  // Delete tenant (full cleanup including Supabase Auth)
  server.delete<{ Params: Static<typeof TenantIdParams> }>(
    "/:id",
    {
      preHandler: requireManager,
      schema: { params: TenantIdParams },
    },
    async (request, reply) => {
      const { workspaceId, id } = request.params;
      try {
        // Find the tenant first to get their details
        const tenant = await prisma.tenant.findUnique({
          where: { tenant_workspace_id: { id, workspaceId } },
        });
        if (!tenant)
          return reply.status(404).send({ error: "Tenant not found" });

        // Guardrail: Block deletion if tenant has recorded payments to preserve accounting and tax integrity
        const recordedPaymentsCount = await prisma.payment.count({
          where: {
            lease: { tenantId: id },
            OR: [
              { status: { in: ["PAID", "PARTIALLY_PAID"] } },
              { amountPaid: { gt: 0 } },
            ],
          },
        });

        if (recordedPaymentsCount > 0) {
          return reply.status(400).send({
            error:
              "Cannot delete tenant with recorded payment history. To preserve financial, accounting, and tax records, please end their tenancy instead.",
            code: "TENANT_HAS_PAYMENT_HISTORY",
          });
        }

        // Determine resolved user ID (either matching tenant ID or via user email)
        let resolvedUserId = id;
        let matchedUserRole: string | null = null;
        if (tenant.email) {
          const matchedUser = await prisma.user.findUnique({
            where: { email: tenant.email },
            select: { id: true, role: true },
          });
          if (matchedUser) {
            resolvedUserId = matchedUser.id;
            matchedUserRole = matchedUser.role;
          }
        } else {
          const directUser = await prisma.user.findUnique({
            where: { id },
            select: { id: true, role: true },
          });
          if (directUser) {
            matchedUserRole = directUser.role;
          }
        }

        // Remove ONLY this workspace's TENANT membership first
        await prisma.workspaceMember.deleteMany({
          where: { userId: resolvedUserId, workspaceId, role: "TENANT" },
        });
        invalidateAuthCacheForUser(resolvedUserId);
        deleteMeCacheForUser(resolvedUserId);

        // Security: Only delete User & Supabase Auth account if they have ZERO remaining memberships
        // across all workspaces AND their global role is strictly TENANT (prevents cross-workspace account deletion)
        const otherMemberships = await prisma.workspaceMember.count({
          where: { userId: resolvedUserId },
        });
        if (otherMemberships === 0 && matchedUserRole === "TENANT") {
          try {
            await supabaseAdmin.auth.admin.deleteUser(resolvedUserId);
          } catch (_) {
            /* ignore */
          }
          await prisma.user.delete({ where: { id: resolvedUserId } }).catch(() => {});
        }

        // Release any units currently assigned to this tenant's leases back to VACANT
        const tenantLeases = await prisma.lease.findMany({
          where: { tenantId: id, unitId: { not: null } },
          select: { unitId: true },
        });
        const unitIds = tenantLeases
          .map((l) => l.unitId)
          .filter(Boolean) as string[];
        if (unitIds.length > 0) {
          await prisma.unit
            .updateMany({
              where: { id: { in: unitIds } },
              data: { status: "VACANT" },
            })
            .catch(() => {});
        }

        // Hard-delete the tenant record
        await prisma.tenant.delete({
          where: { tenant_workspace_id: { id, workspaceId } },
        });

        // Emit real-time update to the workspace room
        fastify.io
          .to(`workspace:${workspaceId}`)
          .emit("TENANT_DELETED", {
            tenantId: id,
            message: "A tenant has been deleted.",
          });

        await logAction({
          userId: request.userId!,
          action: "DELETE_TENANT",
          entityType: "TENANT",
          entityId: id,
          details: `Deleted tenant "${tenant.name}" (${tenant.email || "no email"}) and cleaned up auth credentials.`,
          workspaceId,
          req: request,
        });

        // Notify the deleted tenant directly to trigger a dashboard/app reload
        (fastify as any).io.to(`user:${resolvedUserId}`).emit("WORKSPACE_MEMBER_REMOVED", {
          workspaceId,
          message: "You have been removed from this workspace.",
        });

        clearWorkspaceCache(workspaceId);
        return reply.send({ success: true });
      } catch (e) {
        return reply
          .status(404)
          .send({ error: "Tenant not found or could not be deleted" });
      }
    },
  );

  // Assign tenant to property (create lease)
  server.post<{
    Params: Static<typeof TenantIdParams>;
    Body: Static<typeof CreateLeaseBody>;
  }>(
    "/:id/leases",
    {
      preHandler: [requireManager, costGuard("lease.workflow")],
      schema: { params: TenantIdParams, body: CreateLeaseBody },
    },
    async (request, reply) => {
      const { workspaceId, id } = request.params;
      const {
        propertyId,
        unitId,
        startDate,
        endDate,
        yearlyRent,
        agreementText,
        managerSignature,
        legalDocUrl,
      } = request.body;

      if (!propertyId || !startDate) {
        return reply
          .status(400)
          .send({ error: "Property ID and start date are required" });
      }

      const parsedStartDate = parseValidDate(startDate);
      if (!parsedStartDate) {
        return reply.status(400).send({ error: "Invalid lease start date" });
      }
      let parsedEndDate: Date | null = null;
      if (endDate !== undefined && endDate !== null && String(endDate).trim() !== "") {
        parsedEndDate = parseValidDate(endDate);
        if (!parsedEndDate) {
          return reply.status(400).send({ error: "Invalid lease end date" });
        }
        if (parsedEndDate.getTime() <= parsedStartDate.getTime()) {
          return reply
            .status(400)
            .send({ error: "Lease end date must be after start date" });
        }
      }

      let validatedRent = 0;
      if (yearlyRent !== undefined && yearlyRent !== null) {
        const parsedRent = parsePositiveMoney(yearlyRent);
        if (!parsedRent.ok) {
          return reply
            .status(400)
            .send({ error: parsedRent.error.replace("Amount", "Yearly rent") });
        }
        validatedRent = parsedRent.value;
      }

      if (
        legalDocUrl &&
        !/^(https?:\/\/|data:(application\/pdf|image\/))/i.test(legalDocUrl.trim())
      ) {
        return reply.status(400).send({
          error: "Lease agreement document must be a valid HTTP(S) or PDF/image URL",
        });
      }

      const tenant = await prisma.tenant.findFirst({
        where: { id, workspaceId, deletedAt: null },
        select: { id: true },
      });
      if (!tenant) {
        return reply
          .status(404)
          .send({ error: "Tenant not found in this workspace" });
      }

      // Check if tenant already has an active or pending lease
      const existingLease = await prisma.lease.findFirst({
        where: {
          tenantId: id,
          tenant: { workspaceId },
          status: {
            in: [
              "ACTIVE",
              "PENDING_RENEWAL",
              "PENDING_SIGNATURE",
              "PENDING_LEGAL_VERIFICATION",
              "PENDING_LEGAL_UPLOAD",
            ],
          },
        },
      });

      if (existingLease) {
        return reply
          .status(400)
          .send({ error: "Tenant already has an active or pending lease." });
      }

      // Verify the property belongs to the same workspace
      const property = await prisma.property.findFirst({
        where: { id: propertyId, workspaceId, deletedAt: null },
      });
      if (!property)
        return reply
          .status(404)
          .send({ error: "Property not found in this workspace" });

      // If unitId is provided, verify it belongs to this property and is vacant
      if (unitId) {
        const unit = await prisma.unit.findFirst({
          where: { id: unitId, propertyId, workspaceId },
          select: { id: true, status: true },
        });
        if (!unit)
          return reply
            .status(404)
            .send({ error: "Unit not found in this property" });
        if (unit.status !== "VACANT") {
          return reply
            .status(400)
            .send({ error: "Selected unit is not vacant" });
        }

        // Prevent overlapping active/pending leases on the same unit even before move-in
        const overlapCandidates = await prisma.lease.findMany({
          where: {
            unitId,
            status: {
              in: [
                "ACTIVE",
                "PENDING_RENEWAL",
                "PENDING_SIGNATURE",
                "PENDING_LANDLORD_SIGNATURE",
                "LANDLORD_SIGNED",
                "PENDING_LEGAL_VERIFICATION",
                "PENDING_LEGAL_UPLOAD",
              ],
            },
          },
          select: { id: true, startDate: true, endDate: true },
        });
        const hasOverlap = overlapCandidates.some((existing) => {
          const existingStart = existing.startDate.getTime();
          const existingEnd = existing.endDate ? existing.endDate.getTime() : Number.POSITIVE_INFINITY;
          const newStart = parsedStartDate.getTime();
          const newEnd = parsedEndDate ? parsedEndDate.getTime() : Number.POSITIVE_INFINITY;
          return newStart < existingEnd && existingStart < newEnd;
        });
        if (hasOverlap) {
          return reply.status(409).send({
            error: "Selected unit already has an overlapping active or pending lease.",
          });
        }
      }

      const lease = await prisma.lease.create({
        data: {
          tenantId: id,
          propertyId,
          unitId: unitId || null,
          startDate: parsedStartDate,
          endDate: parsedEndDate,
          yearlyRent: validatedRent,
          status: "PENDING_SIGNATURE",
          agreementText: agreementText || null,
          managerSignature: managerSignature || null,
          legalDocUrl: legalDocUrl || property.agreementDocUrl || null,
        },
        include: {
          property: { select: { id: true, name: true } },
          unit: { select: { id: true, unitNumber: true } },
        },
      });

      fastify.io
        .to(`workspace:${workspaceId}`)
        .emit("LEASE_UPDATED", {
          workspaceId,
          message: "Lease status changed",
        });

      await logAction({
        userId: request.userId!,
        action: "CREATE_LEASE",
        entityType: "LEASE",
        entityId: lease.id,
        details: `Created lease agreement for tenant ID "${id}" in property "${lease.property.name}" (Unit ${lease.unit?.unitNumber || "N/A"}).`,
        workspaceId,
        req: request,
      });

      clearWorkspaceCache(workspaceId);

      const frontendUrl =
        process.env.FRONTEND_URL &&
        !process.env.FRONTEND_URL.includes("localhost") &&
        !process.env.FRONTEND_URL.includes("127.0.0.1")
          ? process.env.FRONTEND_URL
          : "https://propertystack.vercel.app";

      // Fetch manager and workspace details to dispatch notification & email
      try {
        const [manager, workspace] = await Promise.all([
          prisma.user.findUnique({
            where: { id: request.userId },
            select: { name: true, email: true },
          }),
          prisma.workspace.findUnique({
            where: { id: workspaceId },
            select: { name: true },
          }),
        ]);

        await notifyTenantOfLeaseReadyToSign({
          fastify,
          workspaceId,
          tenantId: id,
          leaseId: lease.id,
          propertyName: lease.property.name,
          unitNumber: lease.unit?.unitNumber || null,
          startDate: lease.startDate,
          endDate: lease.endDate,
          yearlyRent: lease.yearlyRent,
          managerName: manager?.name || "Your Property Manager",
          workspaceName: workspace?.name || "PropertyStack Workspace",
          frontendUrl,
        });
      } catch (notifErr) {
        request.log.error(
          { err: notifErr },
          `[Create Lease] Failed to dispatch lease ready notification to tenant ${id}`,
        );
      }

      return reply.status(201).send({ lease });
    },
  );

  // Resend lease agreement email to tenant
  server.post<{
    Params: Static<typeof LeaseAgreementParams>;
  }>(
    "/:id/leases/:leaseId/resend-agreement",
    {
      preHandler: [requireManager, costGuard("invite.resend")],
      schema: { params: LeaseAgreementParams },
    },
    async (request, reply) => {
      const { workspaceId, id, leaseId } = request.params;

      const lease = await prisma.lease.findFirst({
        where: {
          id: leaseId,
          tenantId: id,
          property: { workspaceId },
        },
        include: {
          property: { select: { id: true, name: true } },
          unit: { select: { id: true, unitNumber: true } },
          tenant: { select: { id: true, name: true, email: true } },
        },
      });

      if (!lease) {
        return reply
          .status(404)
          .send({ error: "Lease not found in this workspace" });
      }

      if (!lease.tenant.email) {
        return reply
          .status(400)
          .send({ error: "Tenant has no registered email address" });
      }

      const frontendUrl =
        process.env.FRONTEND_URL &&
        !process.env.FRONTEND_URL.includes("localhost") &&
        !process.env.FRONTEND_URL.includes("127.0.0.1")
          ? process.env.FRONTEND_URL
          : "https://propertystack.vercel.app";

      const [manager, workspace] = await Promise.all([
        prisma.user.findUnique({
          where: { id: request.userId },
          select: { name: true, email: true },
        }),
        prisma.workspace.findUnique({
          where: { id: workspaceId },
          select: { name: true },
        }),
      ]);

      await notifyTenantOfLeaseReadyToSign({
        fastify,
        workspaceId,
        tenantId: id,
        leaseId: lease.id,
        propertyName: lease.property.name,
        unitNumber: lease.unit?.unitNumber || null,
        startDate: lease.startDate,
        endDate: lease.endDate,
        yearlyRent: lease.yearlyRent,
        managerName: manager?.name || "Your Property Manager",
        workspaceName: workspace?.name || "PropertyStack Workspace",
        frontendUrl,
      });

      await logAction({
        userId: request.userId!,
        action: "RESEND_LEASE_AGREEMENT",
        entityType: "LEASE",
        entityId: lease.id,
        details: `Resent lease agreement email to tenant "${lease.tenant.name}" (${lease.tenant.email}) for property "${lease.property.name}".`,
        workspaceId,
        req: request,
      });

      return reply.send({
        success: true,
        message: `Lease agreement email sent to ${lease.tenant.email}`,
      });
    },
  );

  // Resend tenant credentials / invitation email
  server.post<{
    Params: Static<typeof TenantIdParams>;
  }>(
    "/:id/resend-invite",
    {
      preHandler: [requireManager, costGuard("invite.resend")],
      schema: { params: TenantIdParams },
    },
    async (request, reply) => {
      const { workspaceId, id } = request.params;

      const tenant = await prisma.tenant.findUnique({
        where: { tenant_workspace_id: { id, workspaceId } },
      });

      if (!tenant) {
        return reply
          .status(404)
          .send({ error: "Tenant not found in this workspace" });
      }

      if (!tenant.email) {
        return reply
          .status(400)
          .send({ error: "Tenant has no email address" });
      }

      const tempPassword = generateTenantTempPassword();
      const normalizedEmail = tenant.email.trim().toLowerCase();

      // Security: Never reset credentials for privileged/cross-workspace or already-activated users
      const dbUser = await prisma.user.findUnique({
        where: { email: normalizedEmail },
        select: { id: true, role: true },
      });
      if (dbUser && dbUser.role !== "TENANT") {
        return reply.status(403).send({
          error: "Cannot reset credentials for a non-tenant account.",
        });
      }
      if (dbUser) {
        const otherMemberships = await prisma.workspaceMember.count({
          where: { userId: dbUser.id, workspaceId: { not: workspaceId } },
        });
        if (otherMemberships > 0) {
          return reply.status(403).send({
            error: "Cannot reset credentials for an account belonging to other workspaces.",
          });
        }
      }

      // Find Supabase auth user
      let supabaseUserId: string | null = dbUser?.id || null;
      let existingSupaUser: { id: string; last_sign_in_at?: string | null; user_metadata?: Record<string, unknown> } | null = null;
      if (supabaseUserId) {
        const { data: uData } = await supabaseAdmin.auth.admin.getUserById(supabaseUserId);
        if (uData?.user) existingSupaUser = uData.user as any;
      }

      if (!existingSupaUser) {
        let page = 1;
        const perPage = 100;
        while (page <= 5) {
          const { data: listData, error: listError } =
            await supabaseAdmin.auth.admin.listUsers({ page, perPage });
          if (listError || !listData?.users) break;
          const matched = listData.users.find(
            (u) => u.email?.trim().toLowerCase() === normalizedEmail,
          );
          if (matched) {
            supabaseUserId = matched.id;
            existingSupaUser = matched as any;
            break;
          }
          if (listData.users.length < perPage) break;
          page++;
        }
      }

      let passwordToEmail: string | undefined = undefined;
      if (!existingSupaUser) {
        const { data: createData, error: createError } =
          await supabaseAdmin.auth.admin.createUser({
            email: normalizedEmail,
            password: tempPassword,
            email_confirm: true,
            user_metadata: {
              name: tenant.name,
              role: "TENANT",
              mustChangePassword: true,
            },
          });
        if (createError) {
          const upstreamCheck = inspectSupabaseAuthFailure(createError);
          if (upstreamCheck.isUpstreamIssue) {
            void reportExternalServiceIssue({
              service: "supabase_auth",
              reason: upstreamCheck.reason,
              upstreamStatus: upstreamCheck.statusCode,
              rawError: createError,
              endpoint: "POST /tenants/:id/resend-invite",
            }).catch(() => {});
            return reply.status(503).send({
              error:
                "Authentication service is temporarily unavailable. Please try again shortly.",
              code: "AUTH_SERVICE_UNAVAILABLE",
            });
          }
          return reply
            .status(500)
            .send({ error: "Failed to provision tenant authentication account" });
        }
        supabaseUserId = createData.user.id;
        passwordToEmail = tempPassword;
      } else {
        const hasActivated =
          Boolean(existingSupaUser.last_sign_in_at) &&
          existingSupaUser.user_metadata?.mustChangePassword !== true;
        if (hasActivated) {
          return reply.status(400).send({
            error:
              "This tenant has already activated their account. Please ask them to use Forgot Password if needed.",
            code: "ALREADY_ACCEPTED",
          });
        }

        const { error: updateError } =
          await supabaseAdmin.auth.admin.updateUserById(existingSupaUser.id, {
            password: tempPassword,
            email_confirm: true,
            user_metadata: {
              ...(existingSupaUser.user_metadata || {}),
              mustChangePassword: true,
            },
          });
        if (updateError) {
          const upstreamCheck = inspectSupabaseAuthFailure(updateError);
          if (upstreamCheck.isUpstreamIssue) {
            void reportExternalServiceIssue({
              service: "supabase_auth",
              reason: upstreamCheck.reason,
              upstreamStatus: upstreamCheck.statusCode,
              rawError: updateError,
              endpoint: "POST /tenants/:id/resend-invite",
            }).catch(() => {});
            return reply.status(503).send({
              error:
                "Authentication service is temporarily unavailable. Please try again shortly.",
              code: "AUTH_SERVICE_UNAVAILABLE",
            });
          }
          return reply
            .status(500)
            .send({ error: "Failed to refresh tenant invitation credentials" });
        }
        passwordToEmail = tempPassword;
      }

      const frontendUrl =
        process.env.FRONTEND_URL &&
        !process.env.FRONTEND_URL.includes("localhost") &&
        !process.env.FRONTEND_URL.includes("127.0.0.1")
          ? process.env.FRONTEND_URL
          : "https://propertystack.vercel.app";

      const [manager, workspace] = await Promise.all([
        prisma.user.findUnique({
          where: { id: request.userId },
          select: { name: true, email: true },
        }),
        prisma.workspace.findUnique({
          where: { id: workspaceId },
          select: { name: true },
        }),
      ]);

      await sendTenantWelcomeEmail({
        tenantEmail: tenant.email,
        tenantName: tenant.name,
        managerName: manager?.name || "Your Property Manager",
        workspaceName: workspace?.name || "PropertyStack Workspace",
        tempPassword: passwordToEmail,
        frontendUrl,
      });

      await logAction({
        userId: request.userId!,
        action: "RESEND_TENANT_INVITE",
        entityType: "TENANT",
        entityId: tenant.id,
        details: `Resent tenant invitation and credentials to "${tenant.name}" (${tenant.email}).`,
        workspaceId,
        req: request,
      });

      // Security: Never return temporary passwords in HTTP responses
      return reply.send({
        success: true,
        message: `Invitation email resent to ${tenant.email}`,
      });
    },
  );

  // End tenancy - Only allowed after 3-month grace period, expired, or voluntary
  server.post<{
    Params: Static<typeof TenantIdParams>;
    Body: Static<typeof EndTenancyBody>;
  }>(
    "/:id/end-tenancy",
    {
      preHandler: [requireManager, costGuard("lease.workflow")],
      schema: { params: TenantIdParams, body: EndTenancyBody },
    },
    async (request, reply) => {
      const { workspaceId, id } = request.params;
      let { leaseId, reason, note } = request.body;

      if (!leaseId) {
        const candidateLease = await prisma.lease.findFirst({
          where: {
            tenantId: id,
            tenant: { workspaceId },
            OR: [
              {
                status: {
                  in: [
                    "ACTIVE",
                    "PENDING_SIGNATURE",
                    "PENDING_LANDLORD_SIGNATURE",
                    "LANDLORD_SIGNED",
                    "PENDING_LEGAL_VERIFICATION",
                    "PENDING_LEGAL_UPLOAD",
                    "PENDING_RENEWAL",
                  ],
                },
              },
              {
                status: "EXPIRED",
                renewedToLeaseId: null,
              },
            ],
          },
          orderBy: { createdAt: "desc" },
        });

        if (candidateLease) {
          leaseId = candidateLease.id;
        } else {
          return reply.status(400).send({
            error:
              "Lease ID is required and no active or pending lease was found for this tenant.",
          });
        }
      }

      const lease = await prisma.lease.findFirst({
        where: { id: leaseId, tenantId: id, tenant: { workspaceId } },
        include: {
          payments: { orderBy: { dueDate: "desc" } },
          tenant: true,
          property: true,
          unit: true,
        },
      });

      if (!lease) {
        return reply.status(404).send({ error: "Lease not found" });
      }

      const now = new Date();
      const hasOverdueGraceEnded = lease.payments.some(
        (p) => p.gracePeriodEnd && p.gracePeriodEnd <= now,
      );

      const normalizedReason = (reason || note || "").trim().toUpperCase();

      if (
        !hasOverdueGraceEnded &&
        lease.status !== "EXPIRED" &&
        normalizedReason !== "VOLUNTARY_LEAVE" &&
        normalizedReason !== "VOLUNTARY"
      ) {
        return reply.status(403).send({
          error: "Cannot end tenancy: 3-month grace period has not ended.",
        });
      }

      const updatedLease = await prisma.lease.update({
        where: { id: leaseId },
        data: { status: "TERMINATED", endDate: now },
      });

      // Cancel any open renewal offers when tenancy ends
      await prisma.leaseRenewalOffer.updateMany({
        where: {
          leaseId,
          status: { in: ["PENDING", "PENDING_LANDLORD_APPROVAL"] },
        },
        data: { status: "REJECTED", respondedAt: now },
      });

      if (lease.unitId) {
        await prisma.unit.update({
          where: { id: lease.unitId },
          data: { status: "VACANT" },
        });
      }

      const managerUser = request.userId
        ? await prisma.user.findUnique({
            where: { id: request.userId },
            select: { name: true, email: true },
          })
        : null;
      const managerName = managerUser?.name || "Your Property Manager";

      const workspace = await prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { name: true },
      });
      const workspaceName = workspace?.name || "PropertyStack Workspace";

      const frontendUrl =
        process.env.FRONTEND_URL ||
        process.env.NEXT_PUBLIC_APP_URL ||
        "https://propertystack.vercel.app";

      // Dispatch in-app notification, socket event, and formal closure email to tenant
      await notifyTenantOfTenancyEnded({
        fastify,
        workspaceId,
        tenantId: id,
        leaseId,
        propertyName: lease.property.name,
        unitNumber: lease.unit?.unitNumber || null,
        managerName,
        workspaceName,
        reason: reason || note,
        endDate: now,
        frontendUrl,
      });

      fastify.io
        .to(`workspace:${workspaceId}`)
        .emit("TENANT_DELETED", {
          tenantId: id,
          message: "A tenancy has been ended.",
        });

      await logAction({
        userId: request.userId!,
        action: "TERMINATE_LEASE",
        entityType: "LEASE",
        entityId: leaseId,
        details: `Ended tenancy early/terminated lease for tenant "${lease.tenant.name}" at property "${lease.property.name}" due to reason: "${reason || note || "Unspecified"}".`,
        workspaceId,
        req: request,
      });

      clearWorkspaceCache(workspaceId);
      return reply.send({ success: true, lease: updatedLease });
    },
  );

  // Submit legal lease request
  server.post<{
    Params: Static<typeof TenantIdParams>;
    Body: Static<typeof CreateLegalLeaseRequestBody>;
  }>(
    "/:id/legal-lease-request",
    {
      preHandler: [requireManager, costGuard("lease.workflow")],
      schema: { params: TenantIdParams, body: CreateLegalLeaseRequestBody },
    },
    async (request, reply) => {
      const { workspaceId, id: tenantId } = request.params;
      const {
        propertyId,
        unitId,
        startDate,
        endDate,
        yearlyRent,
        managerSignature,
        tenantName,
        tenantAddress,
        landlordName,
        landlordAddress,
        landlordOccupation,
        managerAddress,
        managerOccupation,
        managerSignatureUrl,
        peculiarClauses,
        proofUrl,
        paymentReference,
      } = request.body;

      const rentNum = Number(yearlyRent);
      if (!Number.isFinite(rentNum) || rentNum <= 0) {
        return reply
          .status(400)
          .send({ error: "Yearly rent must be a positive number" });
      }

      const trimmedSignature = managerSignature.trim();
      const trimmedTenantName = tenantName.trim();
      const trimmedTenantAddr = tenantAddress.trim();
      const trimmedLandlordName = landlordName.trim();
      const trimmedLandlordAddr = landlordAddress.trim();
      const trimmedProofUrl = proofUrl.trim();
      const trimmedLandlordOccupation = landlordOccupation?.trim() || null;
      const trimmedManagerAddr = managerAddress?.trim() || null;
      const trimmedManagerOccupation = managerOccupation?.trim() || null;
      const trimmedSignatureUrl = managerSignatureUrl?.trim() || null;
      const trimmedPaymentRef = paymentReference?.trim() || null;
      const trimmedPeculiarClauses = peculiarClauses?.trim() || null;
      if (
        !trimmedSignature ||
        !trimmedTenantName ||
        !trimmedTenantAddr ||
        !trimmedLandlordName ||
        !trimmedLandlordAddr ||
        !trimmedProofUrl
      ) {
        return reply.status(400).send({
          error: "All legal lease details and payment proof are required",
        });
      }
      if (!/^(https?:\/\/|data:image\/)/i.test(trimmedProofUrl)) {
        return reply.status(400).send({
          error: "Payment proof must be a valid image upload or URL",
        });
      }
      if (
        trimmedSignatureUrl &&
        !/^(https?:\/\/|data:image\/)/i.test(trimmedSignatureUrl)
      ) {
        return reply.status(400).send({
          error: "Manager signature must be a valid image upload or URL",
        });
      }

      const parsedStartDate = new Date(startDate);
      const parsedEndDate = endDate ? new Date(endDate) : null;
      if (Number.isNaN(parsedStartDate.getTime())) {
        return reply.status(400).send({ error: "Invalid start date" });
      }
      if (parsedEndDate) {
        if (Number.isNaN(parsedEndDate.getTime())) {
          return reply.status(400).send({ error: "Invalid end date" });
        }
        if (parsedEndDate <= parsedStartDate) {
          return reply
            .status(400)
            .send({ error: "End date must be after the start date" });
        }
      }

      // Verify workspace & property access
      const property = await prisma.property.findFirst({
        where: { id: propertyId, workspaceId, deletedAt: null },
      });
      if (!property) {
        return reply.status(404).send({ error: "Property not found" });
      }

      // 10% drafting fee, rounded to the nearest kobo
      const feeAmount = Math.round(rentNum * 10) / 100;

      const formatLegalDate = (date: Date): string =>
        date.toLocaleDateString("en-GB", {
          day: "numeric",
          month: "long",
          year: "numeric",
        });

      // Security: Sanitize template inputs to prevent format string, markdown, or delimiter injection
      const cleanLandlord = sanitizePromptInput(trimmedLandlordName, 100).replace(/[\r\n]+/g, " ");
      const cleanLandlordAddr = sanitizePromptInput(trimmedLandlordAddr, 150).replace(/[\r\n]+/g, " ");
      const cleanTenant = sanitizePromptInput(trimmedTenantName, 100).replace(/[\r\n]+/g, " ");
      const cleanTenantAddr = sanitizePromptInput(trimmedTenantAddr, 150).replace(/[\r\n]+/g, " ");
      const cleanPropName = sanitizePromptInput(property.name || "", 100).replace(/[\r\n]+/g, " ");

      const txResult = await prisma.$transaction(
        async (tx: Prisma.TransactionClient) => {
          const lockedTenants = await tx.$queryRaw<Array<{ id: string }>>(
            Prisma.sql`SELECT id FROM "Tenant" WHERE id = ${tenantId} AND "workspaceId" = ${workspaceId} AND "deletedAt" IS NULL FOR UPDATE`,
          );
          if (lockedTenants.length === 0) {
            return {
              ok: false as const,
              error: "Tenant not found in this workspace",
              status: 404 as const,
            };
          }

          // Check if tenant already has an active or pending lease
          const existingLease = await tx.lease.findFirst({
            where: {
              tenantId,
              tenant: { workspaceId },
              status: {
                in: [
                  "ACTIVE",
                  "PENDING_RENEWAL",
                  "PENDING_SIGNATURE",
                  "PENDING_LEGAL_VERIFICATION",
                  "PENDING_LEGAL_UPLOAD",
                ],
              },
            },
          });

          if (existingLease) {
            return {
              ok: false as const,
              error: "Tenant already has an active or pending lease request.",
              status: 400 as const,
            };
          }

          let unitNumber: string | null = null;
          if (unitId) {
            const unit = await tx.unit.findFirst({
              where: { id: unitId, propertyId, workspaceId },
              select: { id: true, unitNumber: true, status: true },
            });
            if (!unit) {
              return { ok: false as const, error: "Unit not found", status: 404 as const };
            }
            if (unit.status !== "VACANT") {
              return {
                ok: false as const,
                error: "Selected unit is not vacant",
                status: 400 as const,
              };
            }
            const unitInUse = await tx.lease.findFirst({
              where: {
                unitId,
                status: {
                  in: [
                    "ACTIVE",
                    "PENDING_RENEWAL",
                    "PENDING_SIGNATURE",
                    "PENDING_LEGAL_VERIFICATION",
                    "PENDING_LEGAL_UPLOAD",
                  ],
                },
              },
              select: { id: true },
            });
            if (unitInUse) {
              return {
                ok: false as const,
                error: "Selected unit already has an active or pending lease",
                status: 400 as const,
              };
            }
            unitNumber = unit.unitNumber;
          }

          // Generate default legal lease agreement text to save
          const agreementText = `LEGAL LEASE AGREEMENT

This Agreement is made on ${formatLegalDate(new Date())} between ${cleanLandlord} (Landlord) of ${cleanLandlordAddr} and ${cleanTenant} (Tenant) of ${cleanTenantAddr}.

1. PROPERTY & UNIT: The Landlord agrees to rent to the Tenant, and the Tenant agrees to lease, the property located at ${cleanPropName}, specifically Unit ${unitNumber ?? "the assigned unit"}.

2. TERM: The lease term begins on ${formatLegalDate(parsedStartDate)}${
            parsedEndDate
              ? ` and ends on ${formatLegalDate(parsedEndDate)}`
              : " and will run continuously until terminated"
          }.

3. RENT: The Tenant agrees to pay a yearly rent of ₦${rentNum.toLocaleString()}, payable in advance.

4. TENANT RESPONSIBILITIES:
   - The Tenant shall keep the premises clean and in good repair.
   - The Tenant shall notify the landlord of any maintenance issues promptly.
   - The Tenant shall comply with all building rules and regulations.

5. SIGNATURES: By signing below, both parties agree to the terms and conditions outlined in this lease agreement.

____________________________________
Landlord/Property Manager: ${cleanLandlord}

____________________________________
Tenant: ${cleanTenant}`;

          // Create the lease first with status PENDING_LEGAL_VERIFICATION
          const lease = await tx.lease.create({
            data: {
              tenantId,
              propertyId,
              unitId: unitId || null,
              startDate: parsedStartDate,
              endDate: parsedEndDate,
              yearlyRent: rentNum,
              status: "PENDING_LEGAL_VERIFICATION",
              agreementText,
              managerSignature: trimmedSignature,
            },
          });

          // Create the legal lease request record
          const legalRequest = await tx.legalLeaseRequest.create({
            data: {
              workspaceId,
              tenantId,
              leaseId: lease.id,
              requestedById: request.userId ?? null,
              tenantName: trimmedTenantName,
              tenantAddress: trimmedTenantAddr,
              landlordName: trimmedLandlordName,
              landlordAddress: trimmedLandlordAddr,
              landlordOccupation: trimmedLandlordOccupation,
              managerAddress: trimmedManagerAddr,
              managerOccupation: trimmedManagerOccupation,
              managerSignatureUrl: trimmedSignatureUrl,
              peculiarClauses: trimmedPeculiarClauses,
              feeAmount,
              paymentReference: trimmedPaymentRef,
              proofUrl: trimmedProofUrl,
              status: "PENDING",
            },
          });

          // Persist manager's witness signature on their User profile for one-off reuse
          if (trimmedSignatureUrl && request.userId) {
            await tx.user.update({
              where: { id: request.userId },
              data: { signatureUrl: trimmedSignatureUrl },
            });
          }

          return { ok: true as const, lease, legalRequest };
        },
      );

      if (!txResult.ok) {
        return reply.status(txResult.status).send({ error: txResult.error });
      }

      const { lease, legalRequest } = txResult;

      // Send automated email to the manager asynchronously
      const managerUser = await prisma.user.findUnique({
        where: { id: request.userId },
      });
      if (managerUser && managerUser.email) {
        sendEmail(
          managerUser.email,
          "Legal Lease Request Submitted - Verification Pending",
          `Hello ${managerUser.name || "Manager"},\n\n` +
            `Your request for a legal lease agreement document for tenant "${trimmedTenantName}" has been successfully submitted.\n` +
            `- Property: ${property.name}\n` +
            `- Yearly Rent: ₦${rentNum.toLocaleString()}\n` +
            `- Service Fee (10%): ₦${feeAmount.toLocaleString()}\n\n` +
            `Our admin team is currently verifying your proof of payment. Once verified, our legal team will draft and upload the official lease agreement directly to PropertyStack within 48 hours for your tenant to sign.\n\n` +
            `Best regards,\nPropertyStack Support Team`,
        ).catch((emailErr) => {
          request.log.error({ err: emailErr }, "[LegalLeaseRequestEmailError]");
        });
      }

      fastify.io
        .to(`workspace:${workspaceId}`)
        .emit("LEASE_UPDATED", {
          leaseId: lease.id,
          message: "Lease status changed",
        });

      await logAction({
        userId: request.userId!,
        action: "REQUEST_LEGAL_LEASE",
        entityType: "LEASE",
        entityId: lease.id,
        details: `Requested a legal lease draft for tenant ID "${tenantId}" (Drafting fee: ₦${feeAmount.toLocaleString()}).`,
        workspaceId,
        req: request,
      });

      clearWorkspaceCache(workspaceId);
      return reply.status(201).send({ success: true, lease, legalRequest });
    },
  );

  // Upload legal agreement document
  server.post<{
    Params: Static<typeof UploadLegalDocParams>;
    Body: Static<typeof UploadLegalDocBody>;
  }>(
    "/:id/leases/:leaseId/upload-legal-document",
    {
      preHandler: [requireManager, costGuard("lease.workflow")],
      schema: { params: UploadLegalDocParams, body: UploadLegalDocBody },
    },
    async (request, reply) => {
      const { workspaceId, id: tenantId, leaseId } = request.params;
      const trimmedLegalDocUrl = (request.body.legalDocUrl || "").trim();

      if (
        !trimmedLegalDocUrl ||
        !/^(https?:\/\/|data:(application\/pdf|image\/))/i.test(trimmedLegalDocUrl)
      ) {
        return reply.status(400).send({
          error: "Legal document must be a valid HTTP(S) or PDF/image upload URL",
        });
      }

      const lease = await prisma.lease.findFirst({
        where: {
          id: leaseId,
          tenantId,
          tenant: { workspaceId },
          status: "PENDING_LEGAL_UPLOAD",
        },
        include: {
          tenant: true,
          property: { select: { id: true, name: true } },
          unit: { select: { id: true, unitNumber: true } },
          legalLeaseRequest: { select: { id: true } },
        },
      });

      if (!lease) {
        return reply
          .status(404)
          .send({ error: "Lease not found or not in pending upload status" });
      }

      if (lease.legalLeaseRequest) {
        return reply.status(403).send({
          error:
            "Legal drafting agreements are uploaded directly by the PropertyStack legal team.",
        });
      }

      const updatedLease = await prisma.lease.update({
        where: { id: leaseId },
        data: {
          legalDocUrl: trimmedLegalDocUrl,
          status: "PENDING_SIGNATURE",
        },
      });

      // Send branded email and in-app notification to tenant that lease is ready to sign
      const frontendUrl =
        process.env.FRONTEND_URL &&
        !process.env.FRONTEND_URL.includes("localhost") &&
        !process.env.FRONTEND_URL.includes("127.0.0.1")
          ? process.env.FRONTEND_URL
          : "https://propertystack.vercel.app";

      Promise.all([
        prisma.user.findUnique({
          where: { id: request.userId },
          select: { name: true },
        }),
        prisma.workspace.findUnique({
          where: { id: workspaceId },
          select: { name: true },
        }),
      ])
        .then(([manager, workspace]) => {
          return notifyTenantOfLeaseReadyToSign({
            fastify,
            workspaceId,
            tenantId,
            leaseId,
            propertyName: lease.property.name,
            unitNumber: lease.unit?.unitNumber || null,
            startDate: lease.startDate,
            endDate: lease.endDate,
            yearlyRent: lease.yearlyRent,
            managerName: manager?.name || "Your Property Manager",
            workspaceName: workspace?.name || "PropertyStack Workspace",
            frontendUrl,
          });
        })
        .catch((notifErr) => {
          fastify.log.error(
            notifErr,
            `[Upload Legal Doc] Failed to notify tenant ${tenantId} of signed document ready`,
          );
        });

      fastify.io
        .to(`workspace:${workspaceId}`)
        .emit("LEASE_UPDATED", {
          leaseId,
          message: "Lease status changed",
        });

      await logAction({
        userId: request.userId!,
        action: "UPLOAD_LEASE_DOCUMENT",
        entityType: "LEASE",
        entityId: leaseId,
        details: `Uploaded lease agreement terms document for tenant "${lease.tenant.name}".`,
        workspaceId,
        req: request,
      });

      clearWorkspaceCache(workspaceId);
      return reply.send({ success: true, lease: updatedLease });
    },
  );

  // Cancel a pending legal lease drafting request (unblocks the tenant)
  server.post<{
    Params: Static<typeof LeaseAgreementParams>;
  }>(
    "/:id/leases/:leaseId/cancel-legal-request",
    {
      preHandler: requireManager,
      schema: { params: LeaseAgreementParams },
    },
    async (request, reply) => {
      const { workspaceId, id: tenantId, leaseId } = request.params;

      const txResult = await prisma.$transaction(
        async (tx: Prisma.TransactionClient) => {
          const lease = await tx.lease.findFirst({
            where: {
              id: leaseId,
              tenantId,
              tenant: { workspaceId },
            },
            include: {
              tenant: { select: { name: true } },
              legalLeaseRequest: true,
            },
          });

          if (!lease || !lease.legalLeaseRequest) {
            return {
              ok: false as const,
              status: 404 as const,
              error: "Legal lease request not found",
            };
          }

          if (
            lease.status !== "PENDING_LEGAL_VERIFICATION" ||
            lease.legalLeaseRequest.status !== "PENDING"
          ) {
            return {
              ok: false as const,
              status: 400 as const,
              error: "Only pending legal drafting requests can be cancelled",
            };
          }

          const reqGuard = await tx.legalLeaseRequest.updateMany({
            where: { id: lease.legalLeaseRequest.id, status: "PENDING" },
            data: {
              status: "CANCELLED",
              rejectionReason: "Cancelled by property manager",
            },
          });
          if (reqGuard.count === 0) {
            return {
              ok: false as const,
              status: 400 as const,
              error: "Only pending legal drafting requests can be cancelled",
            };
          }

          const [updatedLease, updatedRequest] = await Promise.all([
            tx.lease.update({
              where: { id: leaseId },
              data: {
                status: "TERMINATED",
                rejectionReason: "Cancelled by property manager",
              },
            }),
            tx.legalLeaseRequest.findUniqueOrThrow({
              where: { id: lease.legalLeaseRequest.id },
            }),
          ]);

          return {
            ok: true as const,
            tenantName: lease.tenant.name,
            lease: updatedLease,
            legalRequest: updatedRequest,
          };
        },
      );

      if (!txResult.ok) {
        return reply.status(txResult.status).send({ error: txResult.error });
      }

      fastify.io.to(`workspace:${workspaceId}`).emit("LEASE_UPDATED", {
        leaseId,
        message: "Legal lease request cancelled",
      });

      await logAction({
        userId: request.userId!,
        action: "CANCEL_LEGAL_LEASE_REQUEST",
        entityType: "LEGAL_LEASE_REQUEST",
        entityId: txResult.legalRequest.id,
        details: `Cancelled pending legal drafting request for tenant "${txResult.tenantName}" (Lease ID: ${leaseId}).`,
        workspaceId,
        req: request,
      });

      clearWorkspaceCache(workspaceId);
      return reply.send({
        success: true,
        lease: txResult.lease,
        legalRequest: txResult.legalRequest,
      });
    },
  );

  // Manager reviews and sends the locked legal draft to the tenant for digital signature
  server.post<{
    Params: Static<typeof LeaseAgreementParams>;
  }>(
    "/:id/leases/:leaseId/send-legal-agreement",
    {
      preHandler: [requireManager, costGuard("lease.workflow")],
      schema: { params: LeaseAgreementParams },
    },
    async (request, reply) => {
      const { workspaceId, id: tenantId, leaseId } = request.params;

      const txResult = await prisma.$transaction(
        async (tx: Prisma.TransactionClient) => {
          const lease = await tx.lease.findFirst({
            where: {
              id: leaseId,
              tenantId,
              tenant: { workspaceId },
            },
            include: {
              tenant: true,
              property: {
                select: {
                  id: true,
                  name: true,
                  ownerId: true,
                  owner: { select: { id: true, name: true, email: true } },
                },
              },
              unit: { select: { id: true, unitNumber: true } },
              legalLeaseRequest: { select: { id: true, status: true } },
            },
          });

          if (!lease || !lease.legalLeaseRequest) {
            return {
              ok: false as const,
              status: 404 as const,
              error: "Legal lease not found",
            };
          }

          const isFirstSend = lease.status === "PENDING_LEGAL_UPLOAD";
          const isManagerForwardToTenant = lease.status === "LANDLORD_SIGNED";

          if (
            (!isFirstSend && !isManagerForwardToTenant) ||
            lease.legalLeaseRequest.status !== "DELIVERED" ||
            !lease.legalDocUrl
          ) {
            return {
              ok: false as const,
              status: 400 as const,
              error:
                "Legal agreement must be uploaded by the legal team before sending",
            };
          }

          const nextStatus = isFirstSend && lease.property.ownerId
            ? "PENDING_LANDLORD_SIGNATURE"
            : "PENDING_SIGNATURE";

          const guard = await tx.lease.updateMany({
            where: {
              id: leaseId,
              status: lease.status,
              legalDocUrl: { not: null },
            },
            data: { status: nextStatus },
          });
          if (guard.count === 0) {
            return {
              ok: false as const,
              status: 400 as const,
              error: "Legal agreement has already been sent for signature",
            };
          }

          const updatedLease = await tx.lease.findUniqueOrThrow({
            where: { id: leaseId },
          });

          return {
            ok: true as const,
            lease: updatedLease,
            nextStatus,
            owner: lease.property.owner,
            tenantName: lease.tenant.name,
            propertyName: lease.property.name,
            unitNumber: lease.unit?.unitNumber || null,
            startDate: lease.startDate,
            endDate: lease.endDate,
            yearlyRent: lease.yearlyRent,
          };
        },
      );

      if (!txResult.ok) {
        return reply.status(txResult.status).send({ error: txResult.error });
      }

      const frontendUrl =
        process.env.FRONTEND_URL &&
        !process.env.FRONTEND_URL.includes("localhost") &&
        !process.env.FRONTEND_URL.includes("127.0.0.1")
          ? process.env.FRONTEND_URL
          : "https://propertystack.vercel.app";

      if (txResult.nextStatus === "PENDING_LANDLORD_SIGNATURE" && txResult.owner) {
        const landlord = txResult.owner;
        (async () => {
          try {
            const notif = await prisma.notification.create({
              data: {
                userId: landlord.id,
                type: "LANDLORD_SIGNATURE_REQUIRED",
                title: "Lease Agreement Awaiting Your Signature",
                message: `The drafted lease agreement for ${txResult.tenantName} (${txResult.propertyName}) is ready for your signature before being sent to the tenant.`,
              },
            });
            fastify.io.to(`user:${landlord.id}`).emit("NOTIFICATION_CREATED", notif);

            if (landlord.email) {
              const { sendEmail } = await import("../lib/mailer");
              await sendEmail(
                landlord.email,
                `Action Required: Sign Lease Agreement for ${txResult.tenantName}`,
                `Hello ${landlord.name || "Landlord"},\n\n` +
                  `The drafted lease agreement for ${txResult.tenantName} at ${txResult.propertyName} is ready for your signature.\n\n` +
                  `Please sign in to PropertyStack (${frontendUrl}/link?action=dashboard) to review and sign the agreement. Once you sign, it will automatically be sent to the tenant for their signature.`,
              );
            }
          } catch (err) {
            fastify.log.error(err, `[Send Legal Doc] Failed to notify landlord ${landlord.id}`);
          }
        })();
      } else {
        Promise.all([
          prisma.user.findUnique({
            where: { id: request.userId },
            select: { name: true },
          }),
          prisma.workspace.findUnique({
            where: { id: workspaceId },
            select: { name: true },
          }),
        ])
          .then(([manager, workspace]) => {
            return notifyTenantOfLeaseReadyToSign({
              fastify,
              workspaceId,
              tenantId,
              leaseId,
              propertyName: txResult.propertyName,
              unitNumber: txResult.unitNumber,
              startDate: txResult.startDate,
              endDate: txResult.endDate,
              yearlyRent: txResult.yearlyRent,
              managerName: manager?.name || "Your Property Manager",
              workspaceName: workspace?.name || "PropertyStack Workspace",
              frontendUrl,
            });
          })
          .catch((notifErr) => {
            fastify.log.error(
              notifErr,
              `[Send Legal Doc] Failed to notify tenant ${tenantId}`,
            );
          });
      }

      fastify.io.to(`workspace:${workspaceId}`).emit("LEASE_UPDATED", {
        leaseId,
        message: "Legal lease sent to tenant for signature",
      });

      await logAction({
        userId: request.userId!,
        action: "SEND_LEGAL_LEASE_TO_TENANT",
        entityType: "LEASE",
        entityId: leaseId,
        details: `Reviewed and sent legal lease agreement to tenant "${txResult.tenantName}" for digital signature.`,
        workspaceId,
        req: request,
      });

      clearWorkspaceCache(workspaceId);
      return reply.send({ success: true, lease: txResult.lease });
    },
  );
}
