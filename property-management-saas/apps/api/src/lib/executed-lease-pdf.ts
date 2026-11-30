import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { prisma } from "./database";
import { supabaseAdmin } from "./supabase";
import { sendEmail } from "./mailer";
import { renderEmailLayout, escapeHtml } from "./email-template";
import { fetchAllowedSupabaseAsset, MAX_REMOTE_ASSET_BYTES } from "./url-security";

interface LoadedAsset {
  bytes: Uint8Array;
  contentType: string;
}

async function fetchAssetBytes(urlOrDataUri?: string | null): Promise<LoadedAsset | null> {
  if (!urlOrDataUri) return null;
  const trimmed = urlOrDataUri.trim();
  if (!trimmed) return null;

  const dataMatch = trimmed.match(/^data:([^;]+);base64,(.+)$/i);
  if (dataMatch) {
    const decoded = Buffer.from(dataMatch[2], "base64");
    if (decoded.byteLength > MAX_REMOTE_ASSET_BYTES) return null;
    return {
      contentType: dataMatch[1].toLowerCase(),
      bytes: new Uint8Array(decoded),
    };
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      // Security: Prevent SSRF by fetching only from our configured Supabase Storage origin
      return await fetchAllowedSupabaseAsset(trimmed, MAX_REMOTE_ASSET_BYTES);
    } catch {
      return null;
    }
  }

  return null;
}

async function embedImageSafely(pdfDoc: PDFDocument, urlOrDataUri?: string | null) {
  const asset = await fetchAssetBytes(urlOrDataUri);
  if (!asset) return null;
  try {
    if (asset.contentType.includes("png")) {
      return await pdfDoc.embedPng(asset.bytes);
    }
    if (asset.contentType.includes("jpeg") || asset.contentType.includes("jpg")) {
      return await pdfDoc.embedJpg(asset.bytes);
    }
    // Fallback: try PNG first, then JPG
    try {
      return await pdfDoc.embedPng(asset.bytes);
    } catch {
      return await pdfDoc.embedJpg(asset.bytes);
    }
  } catch {
    return null;
  }
}

/**
 * Generates a final executed PDF combining the drafted legal agreement (or image)
 * with a formal Execution & Signatures page containing Landlord, Tenant, and Witness signatures,
 * uploads it to Supabase Storage, updates Lease.executedDocUrl, and notifies Super Admins.
 */
export async function generateAndDeliverExecutedLease(leaseId: string): Promise<string | null> {
  const lease = await prisma.lease.findUnique({
    where: { id: leaseId },
    include: {
      tenant: true,
      property: {
        include: {
          owner: { select: { id: true, name: true, email: true, address: true, occupation: true } },
        },
      },
      unit: { select: { unitNumber: true, type: true } },
      legalLeaseRequest: true,
    },
  });

  if (!lease) return null;

  let pdfDoc: PDFDocument;
  const baseAsset = await fetchAssetBytes(lease.legalDocUrl);

  if (baseAsset && (baseAsset.contentType.includes("pdf") || lease.legalDocUrl?.toLowerCase().includes(".pdf"))) {
    try {
      pdfDoc = await PDFDocument.load(baseAsset.bytes);
    } catch {
      pdfDoc = await PDFDocument.create();
    }
  } else {
    pdfDoc = await PDFDocument.create();
    if (baseAsset) {
      const img = await embedImageSafely(pdfDoc, lease.legalDocUrl);
      if (img) {
        const page = pdfDoc.addPage([595.28, 841.89]); // A4
        const dims = img.scaleToFit(515, 760);
        page.drawImage(img, {
          x: (595.28 - dims.width) / 2,
          y: 841.89 - 40 - dims.height,
          width: dims.width,
          height: dims.height,
        });
      }
    }
  }

  // Append Execution & Signatures Page
  const page = pdfDoc.addPage([595.28, 841.89]);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const dark = rgb(0.06, 0.09, 0.16);
  const muted = rgb(0.39, 0.45, 0.55);
  const border = rgb(0.85, 0.88, 0.92);

  let y = 790;
  page.drawText("EXECUTION & SIGNATURES PAGE", {
    x: 48,
    y,
    size: 16,
    font: fontBold,
    color: dark,
  });
  y -= 18;
  page.drawText(
    `Property: ${lease.property.name}${lease.unit?.unitNumber ? ` (Unit ${lease.unit.unitNumber})` : ""} | Yearly Rent: NGN ${lease.yearlyRent.toLocaleString()}`,
    { x: 48, y, size: 10, font: fontRegular, color: muted },
  );
  y -= 14;
  page.drawText(
    `Term: ${lease.startDate.toISOString().split("T")[0]} to ${lease.endDate ? lease.endDate.toISOString().split("T")[0] : "Ongoing"}`,
    { x: 48, y, size: 10, font: fontRegular, color: muted },
  );

  y -= 16;
  page.drawLine({ start: { x: 48, y }, end: { x: 547, y }, thickness: 1, color: border });

  const formatSignedAt = (d?: Date | null) =>
    d ? d.toISOString().replace("T", " ").slice(0, 16) + " UTC" : "Signed";

  // Helper to render a uniform Name / Address / Signature / Date review block
  const drawPartyBlock = async ({
    heading,
    name,
    address,
    date,
    signatureImageUrl,
    fallbackSignatureText,
    rightSideImageUrl,
  }: {
    heading: string;
    name: string;
    address?: string | null;
    date?: Date | null;
    signatureImageUrl?: string | null;
    fallbackSignatureText: string;
    rightSideImageUrl?: string | null;
  }) => {
    y -= 24;
    page.drawText(heading, { x: 48, y, size: 11, font: fontBold, color: dark });

    const blockStartY = y;
    const rightImg = rightSideImageUrl
      ? await embedImageSafely(pdfDoc, rightSideImageUrl)
      : null;
    if (rightImg) {
      const dims = rightImg.scaleToFit(72, 72);
      page.drawImage(rightImg, {
        x: 475 - dims.width / 2,
        y: blockStartY - dims.height - 6,
        width: dims.width,
        height: dims.height,
      });
    }

    y -= 16;
    page.drawText(`Name: ${name}`, {
      x: 48,
      y,
      size: 10,
      font: fontRegular,
      color: dark,
    });

    y -= 14;
    page.drawText(`Address: ${address?.trim() || "Not provided"}`, {
      x: 48,
      y,
      size: 9.5,
      font: fontRegular,
      color: muted,
    });

    const sigImg = await embedImageSafely(pdfDoc, signatureImageUrl);
    if (sigImg) {
      y -= 16;
      page.drawText("Signature:", {
        x: 48,
        y,
        size: 9.5,
        font: fontRegular,
        color: dark,
      });
      const dims = sigImg.scaleToFit(160, 52);
      y -= dims.height + 4;
      page.drawImage(sigImg, {
        x: 48,
        y,
        width: dims.width,
        height: dims.height,
      });
    } else {
      y -= 16;
      page.drawText(`Signature: ${fallbackSignatureText}`, {
        x: 48,
        y,
        size: 9.5,
        font: fontRegular,
        color: dark,
      });
    }

    y -= 14;
    page.drawText(`Date: ${formatSignedAt(date)}`, {
      x: 48,
      y,
      size: 9.5,
      font: fontRegular,
      color: muted,
    });

    y -= 14;
    page.drawLine({
      start: { x: 48, y },
      end: { x: 547, y },
      thickness: 1,
      color: border,
    });
  };

  // 1. Landlord Block
  const landlordName =
    lease.legalLeaseRequest?.landlordName || lease.property.owner?.name || "Landlord";
  const landlordOcc =
    lease.legalLeaseRequest?.landlordOccupation || lease.property.owner?.occupation;
  const landlordAddr =
    lease.legalLeaseRequest?.landlordAddress || lease.property.owner?.address;
  await drawPartyBlock({
    heading: "1. LANDLORD",
    name: `${landlordName}${landlordOcc ? ` (${landlordOcc})` : ""}`,
    address: landlordAddr,
    date: lease.landlordSignedAt,
    signatureImageUrl: lease.landlordSignatureUrl,
    fallbackSignatureText: "Electronically Signed",
  });

  // 2. Landlord's Witness (Property Manager) Block
  const witnessName = lease.managerSignature || "Property Manager";
  const witnessOcc = lease.legalLeaseRequest?.managerOccupation;
  const witnessAddr = lease.legalLeaseRequest?.managerAddress;
  await drawPartyBlock({
    heading: "2. LANDLORD'S WITNESS (PROPERTY MANAGER)",
    name: `${witnessName}${witnessOcc ? ` (${witnessOcc})` : ""}`,
    address: witnessAddr,
    date: lease.landlordSignedAt ?? lease.createdAt,
    signatureImageUrl: lease.legalLeaseRequest?.managerSignatureUrl,
    fallbackSignatureText: witnessName,
  });

  // 3. Tenant Block
  const tenantName = lease.legalLeaseRequest?.tenantName || lease.tenant.name;
  const tenantAddr =
    lease.legalLeaseRequest?.tenantAddress ||
    `${lease.property.name}${lease.unit?.unitNumber ? `, Unit ${lease.unit.unitNumber}` : ""}`;
  await drawPartyBlock({
    heading: "3. TENANT",
    name: tenantName,
    address: tenantAddr,
    date: lease.tenantSignedAt,
    signatureImageUrl: lease.signatureUrl,
    fallbackSignatureText: lease.signatureUrl || tenantName,
    rightSideImageUrl: lease.passportPhotoUrl,
  });

  const pdfBytes = await pdfDoc.save();
  const pdfBuffer = Buffer.from(pdfBytes);
  const filePath = `executed-leases/${lease.id}-${Date.now()}.pdf`;

  let executedDocUrl: string | null = null;
  if (supabaseAdmin) {
    const { error: uploadErr } = await supabaseAdmin.storage
      .from("uploads")
      .upload(filePath, pdfBuffer, {
        contentType: "application/pdf",
        upsert: true,
      });
    if (!uploadErr) {
      const { data: pubData } = supabaseAdmin.storage.from("uploads").getPublicUrl(filePath);
      executedDocUrl = pubData.publicUrl;
    }
  }

  if (executedDocUrl) {
    await prisma.lease.update({
      where: { id: lease.id },
      data: {
        executedDocUrl,
        legalDocUrl: executedDocUrl,
      },
    });
  }

  // Collect all 4 parties: Super Admins, Workspace Property Managers, Landlord, and Tenant
  const [superAdmins, workspaceManagers, tenantUser] = await Promise.all([
    prisma.user.findMany({
      where: { role: "SUPER_ADMIN", isActive: true },
      select: { id: true, email: true, name: true },
    }),
    prisma.workspaceMember.findMany({
      where: {
        workspaceId: lease.tenant.workspaceId,
        role: "PROPERTY_MANAGER",
      },
      include: {
        user: { select: { id: true, email: true, name: true, isActive: true } },
      },
    }),
    lease.tenant.email
      ? prisma.user.findFirst({
          where: { email: lease.tenant.email, isActive: true },
          select: { id: true, email: true, name: true },
        })
      : Promise.resolve(null),
  ]);

  interface Recipient {
    userId?: string;
    email?: string | null;
    name: string;
    roleLabel: string;
  }

  const recipients: Recipient[] = [];
  const seenEmails = new Set<string>();
  const seenUserIds = new Set<string>();

  const addRecipient = (r: Recipient) => {
    const normEmail = r.email?.trim().toLowerCase();
    if (r.userId && seenUserIds.has(r.userId) && !normEmail) return;
    if (normEmail && seenEmails.has(normEmail)) return;
    if (r.userId) seenUserIds.add(r.userId);
    if (normEmail) seenEmails.add(normEmail);
    recipients.push(r);
  };

  for (const admin of superAdmins) {
    addRecipient({
      userId: admin.id,
      email: admin.email,
      name: admin.name || "Admin",
      roleLabel: "Admin",
    });
  }

  for (const wm of workspaceManagers) {
    if (!wm.user?.isActive) continue;
    addRecipient({
      userId: wm.user.id,
      email: wm.user.email,
      name: wm.user.name || "Property Manager",
      roleLabel: "Property Manager",
    });
  }

  if (lease.property.owner) {
    addRecipient({
      userId: lease.property.owner.id,
      email: lease.property.owner.email,
      name: lease.property.owner.name || landlordName,
      roleLabel: "Landlord",
    });
  }

  addRecipient({
    userId: tenantUser?.id,
    email: lease.tenant.email || tenantUser?.email,
    name: tenantName,
    roleLabel: "Tenant",
  });

  const safeFileName = `Executed-Lease-${tenantName.replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf`;
  for (const recipient of recipients) {
    if (recipient.userId) {
      try {
        await prisma.notification.create({
          data: {
            userId: recipient.userId,
            type: "EXECUTED_LEASE_READY",
            title: "Final Executed Lease Agreement Ready",
            message: `The final executed lease agreement for ${tenantName} (${lease.property.name}) has been signed by all parties and is ready to view/download.`,
          },
        });
      } catch {
        // ignore notification failure
      }
    }

    if (recipient.email) {
      try {
        const html = renderEmailLayout({
          title: "Final Executed Lease Agreement",
          badge: "LEASE EXECUTED",
          recipientEmail: recipient.email,
          preheader: `Your final executed lease agreement for ${lease.property.name} is attached.`,
          bodyHtml: `
            <p>Hello ${escapeHtml(recipient.name)},</p>
            <p>The lease agreement for <strong>${escapeHtml(tenantName)}</strong> at <strong>${escapeHtml(lease.property.name)}</strong> has been signed by both the <strong>Landlord</strong> (${escapeHtml(landlordName)}) and the <strong>Tenant</strong>.</p>
            <p>A copy of the final executed agreement with all signatures is attached to this email${executedDocUrl ? " and is also available in your PropertyStack app" : ""}.</p>
            ${
              executedDocUrl
                ? `<div style="margin:20px 0;"><a href="${escapeHtml(executedDocUrl)}" style="display:inline-block;padding:12px 24px;background-color:#2563EB;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:700;font-size:14px;">Download Final Executed Agreement</a></div>`
                : ""
            }
          `,
        });

        await sendEmail(
          recipient.email,
          `Final Executed Lease Agreement - ${tenantName} (${lease.property.name})`,
          `The lease agreement for ${tenantName} at ${lease.property.name} has been signed by all parties. Your final executed copy is attached.`,
          html,
          [{ filename: safeFileName, content: pdfBuffer, contentType: "application/pdf" }],
        );
      } catch {
        // non-blocking
      }
    }
  }

  return executedDocUrl;
}
