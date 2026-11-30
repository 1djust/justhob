import { NextResponse } from "next/server";
import nodemailer from "nodemailer";
import { timingSafeEqual } from "crypto";

function isTimingSafeMatch(candidate: string, expected: string): boolean {
  const a = Buffer.from(candidate);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: Request) {
  try {
    const smtpUser = (process.env.SMTP_USER || "").trim();
    const smtpPass = (process.env.SMTP_PASS || "").trim();
    const configuredSecrets = [
      process.env.MAIL_RELAY_SECRET,
      process.env.ADMIN_SECURITY_KEY,
      process.env.CRON_SECRET,
    ]
      .map((s) => (s || "").trim())
      .filter(Boolean);

    // Security: Fail closed if SMTP credentials or relay secrets are not configured
    if (!smtpUser || !smtpPass || configuredSecrets.length === 0) {
      console.error("[VercelRelay] SMTP or relay authentication env vars are not configured");
      return NextResponse.json(
        { error: "Mail relay service is not configured" },
        { status: 503 },
      );
    }

    const authHeader = req.headers.get("authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();

    const isAuthorized =
      Boolean(token) &&
      configuredSecrets.some((secret) => isTimingSafeMatch(token, secret));

    if (!isAuthorized) {
      return NextResponse.json(
        { error: "Unauthorized relay access" },
        { status: 401 },
      );
    }

    const body = await req.json();
    const { to, subject, html, text, attachments } = body;

    if (!to || !subject) {
      return NextResponse.json(
        { error: "Missing required fields (to, subject)" },
        { status: 400 },
      );
    }

    const transporter = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: {
        user: smtpUser,
        pass: smtpPass,
      },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
    });

    const info = await transporter.sendMail({
      from: `"PropertyStack" <${smtpUser}>`,
      to,
      replyTo: `"PropertyStack Support" <${smtpUser}>`,
      subject,
      text: text || "",
      html: html || undefined,
      headers: {
        "X-Auto-Response-Suppress": "All",
      },
      ...(Array.isArray(attachments) && attachments.length > 0
        ? {
            attachments: attachments.map(
              (a: {
                filename: string;
                content: string;
                encoding?: string;
                contentType?: string;
              }) => ({
                filename: a.filename,
                content: Buffer.from(a.content, "base64"),
                ...(a.contentType ? { contentType: a.contentType } : {}),
              }),
            ),
          }
        : {}),
    });

    console.log(`[VercelRelay] Successfully dispatched email to ${to}: ${info.messageId}`);

    return NextResponse.json({
      success: true,
      messageId: info.messageId,
      provider: "relay-smtp",
    });
  } catch (err: unknown) {
    console.error("[VercelRelay] Delivery error:", err);
    return NextResponse.json(
      {
        success: false,
        error: "Failed to relay email via SMTP",
      },
      { status: 500 },
    );
  }
}
