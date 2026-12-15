import { NextResponse } from "next/server";
import nodemailer from "nodemailer";
import { timingSafeEqual } from "crypto";

// Best-effort per-IP fixed-window rate limiter (120 req / 60s) per serverless instance.
// The authoritative persistent daily spending cap is enforced upstream in the Fastify API.
const RELAY_WINDOW_MS = 60_000;
const RELAY_MAX_PER_WINDOW = 120;
const MAX_RELAY_IPS = 10_000;
const relayIpCounters = new Map<string, { count: number; resetAt: number }>();

function checkRelayIpLimit(ip: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const existing = relayIpCounters.get(ip);

  if (existing && existing.resetAt > now) {
    if (existing.count >= RELAY_MAX_PER_WINDOW) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
      };
    }
    existing.count += 1;
    return { allowed: true, retryAfterSec: 0 };
  }

  if (!relayIpCounters.has(ip) && relayIpCounters.size >= MAX_RELAY_IPS) {
    const oldestKey = relayIpCounters.keys().next().value;
    if (oldestKey !== undefined) {
      relayIpCounters.delete(oldestKey);
    }
  }

  relayIpCounters.set(ip, { count: 1, resetAt: now + RELAY_WINDOW_MS });
  return { allowed: true, retryAfterSec: 0 };
}

function isTimingSafeMatch(candidate: string, expected: string): boolean {
  const a = Buffer.from(candidate);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: Request): Promise<NextResponse> {
  try {
    const clientIp =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    const rateCheck = checkRelayIpLimit(clientIp);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: "Too many relay requests" },
        {
          status: 429,
          headers: { "Retry-After": String(rateCheck.retryAfterSec) },
        },
      );
    }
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
