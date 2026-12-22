import { NextResponse } from "next/server";
import nodemailer from "nodemailer";
import { timingSafeEqual } from "crypto";

// Best-effort per-IP fixed-window rate limiter (120 req / 60s) per serverless instance.
// The authoritative persistent daily spending cap is enforced upstream in the Fastify API.
const RELAY_WINDOW_MS = 60_000;
const RELAY_MAX_PER_WINDOW = 120;
const MAX_RELAY_IPS = 10_000;
const MAX_BODY_BYTES = 5 * 1024 * 1024; // 5 MB JSON envelope ceiling
const MAX_ATTACHMENTS = 5;
const MAX_ATTACHMENT_BYTES = 3 * 1024 * 1024; // 3 MB per decoded attachment
const EMAIL_REGEX = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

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

function extractClientIp(req: Request): string {
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const xff = req.headers.get("x-forwarded-for");
  if (!xff) return "unknown";
  // Take the rightmost proxy-appended entry rather than the client-spoofable first entry
  const parts = xff.split(",").map((p) => p.trim()).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : "unknown";
}

function validateRecipients(to: unknown): string | string[] | null {
  if (typeof to === "string") {
    const trimmed = to.trim();
    return EMAIL_REGEX.test(trimmed) ? trimmed : null;
  }
  if (Array.isArray(to) && to.length > 0 && to.length <= 10) {
    const cleaned = to
      .map((entry) => (typeof entry === "string" ? entry.trim() : ""))
      .filter((entry) => EMAIL_REGEX.test(entry));
    return cleaned.length === to.length ? cleaned : null;
  }
  return null;
}

export async function POST(req: Request): Promise<NextResponse> {
  try {
    const clientIp = extractClientIp(req);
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
    // Security: Authenticate strictly with dedicated MAIL_RELAY_SECRET (never ADMIN_SECURITY_KEY or CRON_SECRET)
    const relaySecret = (process.env.MAIL_RELAY_SECRET || "").trim();

    if (!smtpUser || !smtpPass || !relaySecret) {
      console.error("[VercelRelay] SMTP or MAIL_RELAY_SECRET env vars are not configured");
      return NextResponse.json(
        { error: "Mail relay service is not configured" },
        { status: 503 },
      );
    }

    const authHeader = req.headers.get("authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();

    if (!token || !isTimingSafeMatch(token, relaySecret)) {
      return NextResponse.json(
        { error: "Unauthorized relay access" },
        { status: 401 },
      );
    }

    const declaredLength = Number(req.headers.get("content-length") || "0");
    if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
      return NextResponse.json(
        { error: "Payload exceeds maximum allowed size" },
        { status: 413 },
      );
    }

    const rawBody = await req.text();
    if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
      return NextResponse.json(
        { error: "Payload exceeds maximum allowed size" },
        { status: 413 },
      );
    }

    const body = JSON.parse(rawBody) as {
      to?: unknown;
      subject?: unknown;
      html?: unknown;
      text?: unknown;
      attachments?: unknown;
    };

    const recipients = validateRecipients(body.to);
    const subject = typeof body.subject === "string" ? body.subject.trim() : "";

    if (!recipients || !subject || subject.length > 250) {
      return NextResponse.json(
        { error: "Missing or invalid required fields (to, subject)" },
        { status: 400 },
      );
    }

    const formattedAttachments: Array<{
      filename: string;
      content: Buffer;
      contentType?: string;
    }> = [];

    if (body.attachments !== undefined) {
      if (!Array.isArray(body.attachments) || body.attachments.length > MAX_ATTACHMENTS) {
        return NextResponse.json(
          { error: `Maximum ${MAX_ATTACHMENTS} attachments allowed` },
          { status: 400 },
        );
      }

      for (const item of body.attachments) {
        if (!item || typeof item !== "object") {
          return NextResponse.json({ error: "Invalid attachment entry" }, { status: 400 });
        }
        const att = item as {
          filename?: unknown;
          content?: unknown;
          contentType?: unknown;
        };
        if (typeof att.filename !== "string" || typeof att.content !== "string") {
          return NextResponse.json({ error: "Invalid attachment entry" }, { status: 400 });
        }
        const decoded = Buffer.from(att.content, "base64");
        if (decoded.byteLength > MAX_ATTACHMENT_BYTES) {
          return NextResponse.json(
            { error: "Attachment exceeds maximum allowed size" },
            { status: 413 },
          );
        }
        formattedAttachments.push({
          filename: att.filename.replace(/[\r\n"]/g, "_").slice(0, 120),
          content: decoded,
          ...(typeof att.contentType === "string"
            ? { contentType: att.contentType }
            : {}),
        });
      }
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
      to: recipients,
      replyTo: `"PropertyStack Support" <${smtpUser}>`,
      subject,
      text: typeof body.text === "string" ? body.text : "",
      html: typeof body.html === "string" ? body.html : undefined,
      headers: {
        "X-Auto-Response-Suppress": "All",
      },
      ...(formattedAttachments.length > 0
        ? { attachments: formattedAttachments }
        : {}),
    });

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
