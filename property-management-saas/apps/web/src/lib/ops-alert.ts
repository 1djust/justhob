import nodemailer from "nodemailer";

export type VercelAlertWebhookPlatform =
  | "telegram"
  | "discord"
  | "slack"
  | "generic"
  | "unconfigured";

export interface VercelOpsAlertInput {
  serviceLabel: string;
  condition: "OUT_OF_CREDIT" | "SERVICE_DOWN" | "DEGRADED";
  summary: string;
  diagnostic: string;
  remediation: string;
  dedupeKey: string;
}

export interface VercelOpsAlertChannelsStatus {
  node: "vercel-edge";
  webhook: {
    configured: boolean;
    platform: VercelAlertWebhookPlatform;
    telegramChatIdConfigured: boolean;
    maskedTarget: string | null;
  };
  email: {
    configured: boolean;
    recipient: string;
  };
}

export interface VercelTestAlertChannelResult {
  attempted: boolean;
  delivered: boolean;
  target: string;
  detail: string;
}

export interface VercelTestOpsAlertResult {
  node: "vercel-edge";
  timestamp: string;
  webhook: VercelTestAlertChannelResult & {
    platform: VercelAlertWebhookPlatform;
  };
  email: VercelTestAlertChannelResult;
}

interface ResolvedVercelWebhookTarget {
  configured: boolean;
  platform: VercelAlertWebhookPlatform;
  normalizedUrl: string | null;
  telegramChatId: string | null;
  maskedTarget: string | null;
}

const DEFAULT_ADMIN_EMAIL = "propertystackapp@gmail.com";
const OPS_ALERT_COOLDOWN_MS = 15 * 60 * 1000; // 15 minutes per dedupeKey per serverless instance
const opsAlertTimestamps = new Map<string, number>();

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function redactWebhookSecrets(text: string): string {
  return text
    .replace(/bot[0-9]+:[A-Za-z0-9_-]+/g, "bot[REDACTED]")
    .replace(/webhooks\/[0-9]+\/[A-Za-z0-9_-]+/g, "webhooks/[REDACTED]")
    .replace(/services\/[A-Za-z0-9/]+/g, "services/[REDACTED]");
}

function resolveVercelWebhookTarget(
  rawWebhookUrl: string,
): ResolvedVercelWebhookTarget {
  const trimmed = rawWebhookUrl.trim();
  if (!trimmed) {
    return {
      configured: false,
      platform: "unconfigured",
      normalizedUrl: null,
      telegramChatId: null,
      maskedTarget: null,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      configured: false,
      platform: "unconfigured",
      normalizedUrl: null,
      telegramChatId: null,
      maskedTarget: null,
    };
  }

  const isProd = process.env.NODE_ENV === "production";
  if (
    parsed.protocol !== "https:" &&
    (isProd || parsed.protocol !== "http:")
  ) {
    return {
      configured: false,
      platform: "unconfigured",
      normalizedUrl: null,
      telegramChatId: null,
      maskedTarget: null,
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (host === "api.telegram.org") {
    if (/^\/bot[^/]+\/?$/i.test(parsed.pathname)) {
      parsed.pathname = `${parsed.pathname.replace(/\/$/, "")}/sendMessage`;
    }
    const chatId =
      parsed.searchParams.get("chat_id")?.trim() ||
      (process.env.ALERT_TELEGRAM_CHAT_ID || "").trim() ||
      null;
    return {
      configured: true,
      platform: "telegram",
      normalizedUrl: parsed.toString(),
      telegramChatId: chatId,
      maskedTarget: "api.telegram.org (Telegram Bot)",
    };
  }

  if (
    (host.includes("discord.com") || host.includes("discordapp.com")) &&
    parsed.pathname.toLowerCase().includes("/api/webhooks")
  ) {
    return {
      configured: true,
      platform: "discord",
      normalizedUrl: parsed.toString(),
      telegramChatId: null,
      maskedTarget: "discord.com (Discord Webhook)",
    };
  }

  if (host === "hooks.slack.com") {
    return {
      configured: true,
      platform: "slack",
      normalizedUrl: parsed.toString(),
      telegramChatId: null,
      maskedTarget: "hooks.slack.com (Slack Webhook)",
    };
  }

  return {
    configured: true,
    platform: "generic",
    normalizedUrl: parsed.toString(),
    telegramChatId: null,
    maskedTarget: `${parsed.hostname} (JSON Webhook)`,
  };
}

function buildVercelWebhookPayload(
  target: ResolvedVercelWebhookTarget,
  text: string,
  extra?: Record<string, unknown>,
): Record<string, unknown> {
  if (target.platform === "discord") {
    return { content: text.slice(0, 1950) };
  }
  if (target.platform === "slack") {
    return { text };
  }
  if (target.platform === "telegram") {
    return {
      ...(target.telegramChatId ? { chat_id: target.telegramChatId } : {}),
      text,
    };
  }
  return { text, content: text, ...(extra ?? {}) };
}

export function getVercelOpsAlertChannelsStatus(): VercelOpsAlertChannelsStatus {
  const target = resolveVercelWebhookTarget(
    process.env.ALERT_WEBHOOK_URL || "",
  );
  const smtpUser = (process.env.SMTP_USER || "").trim();
  const smtpPass = (process.env.SMTP_PASS || "").trim();
  const recipient =
    (process.env.ADMIN_EMAIL || DEFAULT_ADMIN_EMAIL).trim() ||
    DEFAULT_ADMIN_EMAIL;

  return {
    node: "vercel-edge",
    webhook: {
      configured: target.configured,
      platform: target.platform,
      telegramChatIdConfigured: Boolean(target.telegramChatId),
      maskedTarget: target.maskedTarget,
    },
    email: {
      configured: Boolean(smtpUser && smtpPass),
      recipient,
    },
  };
}

async function sendOpsWebhook(
  input: VercelOpsAlertInput,
  timestampIso: string,
  dashboardUrl: string,
): Promise<boolean> {
  const target = resolveVercelWebhookTarget(
    process.env.ALERT_WEBHOOK_URL || "",
  );
  if (!target.configured || !target.normalizedUrl) return false;
  if (target.platform === "telegram" && !target.telegramChatId) {
    console.warn(
      "[VercelOpsAlert] Telegram Bot webhook configured without chat_id; skipping dispatch.",
    );
    return false;
  }

  const text = [
    `[${input.condition}] PropertyStack Edge Monitor Alert`,
    `Service: ${input.serviceLabel}`,
    `Summary: ${input.summary}`,
    `Diagnostic: ${input.diagnostic}`,
    `Action Needed: ${input.remediation}`,
    `Timestamp: ${timestampIso}`,
    `Dashboard: ${dashboardUrl}`,
  ].join("\n");

  try {
    const res = await fetch(target.normalizedUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        buildVercelWebhookPayload(target, text, {
          alert: input,
          timestamp: timestampIso,
        }),
      ),
      signal: AbortSignal.timeout(8_000),
    });
    return res.ok;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[VercelOpsAlert] Webhook failed:", redactWebhookSecrets(msg));
    return false;
  }
}

async function sendOpsSmtpEmail(
  input: VercelOpsAlertInput,
  timestampIso: string,
  dashboardUrl: string,
): Promise<boolean> {
  const smtpUser = (process.env.SMTP_USER || "").trim();
  const smtpPass = (process.env.SMTP_PASS || "").trim();
  if (!smtpUser || !smtpPass) return false;

  const recipient =
    (process.env.ADMIN_EMAIL || DEFAULT_ADMIN_EMAIL).trim() ||
    DEFAULT_ADMIN_EMAIL;
  const subject = `[Critical Alert] ${input.serviceLabel} — ${input.condition.replace(/_/g, " ")}`;

  const plainText = [
    `PropertyStack Edge Monitor Alert (${input.condition})`,
    `Service: ${input.serviceLabel}`,
    `Summary: ${input.summary}`,
    `Diagnostic: ${input.diagnostic}`,
    `Action Needed: ${input.remediation}`,
    `Timestamp: ${timestampIso}`,
    `Dashboard: ${dashboardUrl}`,
  ].join("\n");

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #E2E8F0; border-radius: 8px; overflow: hidden;">
      <div style="background-color: #0A192F; padding: 18px 24px; color: #FFFFFF;">
        <div style="font-size: 11px; font-weight: 700; letter-spacing: 1px; color: #93C5FD; text-transform: uppercase;">PropertyStack Edge Monitor</div>
        <div style="font-size: 18px; font-weight: 700; margin-top: 4px;">${escapeHtml(input.serviceLabel)}</div>
      </div>
      <div style="padding: 22px 24px; background-color: #FFFFFF; color: #0F172A;">
        <div style="padding: 12px 14px; background-color: #FEF2F2; border-left: 4px solid #E11D48; border-radius: 4px; margin-bottom: 18px;">
          <div style="font-size: 11px; font-weight: 800; color: #BE123C; text-transform: uppercase;">${escapeHtml(input.condition.replace(/_/g, " "))}</div>
          <div style="font-size: 14px; font-weight: 700; margin-top: 4px;">${escapeHtml(input.summary)}</div>
        </div>
        <p style="font-size: 13px; line-height: 1.6; margin: 0 0 10px 0;"><strong>Diagnostic:</strong> ${escapeHtml(input.diagnostic)}</p>
        <p style="font-size: 13px; line-height: 1.6; margin: 0 0 16px 0;"><strong>Recommended Fix:</strong> ${escapeHtml(input.remediation)}</p>
        <p style="font-size: 12px; color: #64748B; margin: 0 0 18px 0;">Detected at ${escapeHtml(timestampIso)}</p>
        <a href="${escapeHtml(dashboardUrl)}" style="display: inline-block; padding: 10px 20px; background-color: #0066FF; color: #FFFFFF; font-size: 13px; font-weight: 700; text-decoration: none; border-radius: 6px;">Open Super Admin Monitor</a>
      </div>
    </div>
  `.trim();

  try {
    const transporter = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: { user: smtpUser, pass: smtpPass },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });

    await transporter.sendMail({
      from: `"PropertyStack Monitor" <${smtpUser}>`,
      to: recipient,
      subject,
      text: plainText,
      html,
      headers: { "X-Auto-Response-Suppress": "All" },
    });
    return true;
  } catch (err: unknown) {
    console.error("[VercelOpsAlert] Direct SMTP alert failed:", err);
    return false;
  }
}

/**
 * Dispatches an out-of-band founder alert directly from Vercel Next.js server routes
 * (e.g. when Render API, Supabase PostgreSQL, or Supabase Storage is down or out of quota).
 */
export async function dispatchVercelOpsAlert(
  input: VercelOpsAlertInput,
): Promise<boolean> {
  if (process.env.NODE_ENV === "test") {
    return false;
  }

  const now = Date.now();
  const lastSent = opsAlertTimestamps.get(input.dedupeKey);
  if (lastSent && now - lastSent < OPS_ALERT_COOLDOWN_MS) {
    return false;
  }
  opsAlertTimestamps.set(input.dedupeKey, now);

  const appBase = (
    process.env.NEXT_PUBLIC_APP_URL || "https://propertystack.vercel.app"
  ).replace(/\/$/, "");
  const dashboardUrl = `${appBase}/super-admin/errors`;
  const timestampIso = new Date(now).toISOString();

  const [webhookOk, emailOk] = await Promise.all([
    sendOpsWebhook(input, timestampIso, dashboardUrl),
    sendOpsSmtpEmail(input, timestampIso, dashboardUrl),
  ]);

  return webhookOk || emailOk;
}

/**
 * Verifies both Vercel Edge backup alert channels (Webhook/Telegram + Direct SMTP)
 * without touching outage cooldown state.
 */
export async function sendTestVercelOpsAlert(): Promise<VercelTestOpsAlertResult> {
  const timestamp = new Date().toISOString();
  const appBase = (
    process.env.NEXT_PUBLIC_APP_URL || "https://propertystack.vercel.app"
  ).replace(/\/$/, "");
  const dashboardUrl = `${appBase}/super-admin/errors`;
  const target = resolveVercelWebhookTarget(
    process.env.ALERT_WEBHOOK_URL || "",
  );
  const smtpUser = (process.env.SMTP_USER || "").trim();
  const smtpPass = (process.env.SMTP_PASS || "").trim();
  const recipient =
    (process.env.ADMIN_EMAIL || DEFAULT_ADMIN_EMAIL).trim() ||
    DEFAULT_ADMIN_EMAIL;

  const webhookPromise: Promise<
    VercelTestAlertChannelResult & { platform: VercelAlertWebhookPlatform }
  > = (async () => {
    if (!target.configured || !target.normalizedUrl) {
      return {
        attempted: false,
        delivered: false,
        platform: "unconfigured",
        target: "Not configured",
        detail: "Set ALERT_WEBHOOK_URL in Vercel environment variables.",
      };
    }

    if (target.platform === "telegram" && !target.telegramChatId) {
      return {
        attempted: false,
        delivered: false,
        platform: "telegram",
        target: target.maskedTarget || "api.telegram.org (Telegram Bot)",
        detail:
          "Telegram Bot URL detected, but chat_id is missing. Append ?chat_id=YOUR_CHAT_ID or set ALERT_TELEGRAM_CHAT_ID.",
      };
    }

    const text = [
      `[TEST ALERT] PropertyStack Vercel Edge Backup Monitor`,
      `Node: Vercel Next.js Server`,
      `Status: ${target.platform.toUpperCase()} backup alert channel verified.`,
      `Timestamp: ${timestamp}`,
      `Dashboard: ${dashboardUrl}`,
    ].join("\n");

    try {
      const res = await fetch(target.normalizedUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          buildVercelWebhookPayload(target, text, {
            test: true,
            node: "vercel-edge",
            timestamp,
            dashboardUrl,
          }),
        ),
        signal: AbortSignal.timeout(8_000),
      });

      if (res.ok) {
        return {
          attempted: true,
          delivered: true,
          platform: target.platform,
          target: target.maskedTarget || "Configured Webhook",
          detail: `Delivered (HTTP ${res.status})`,
        };
      }

      let snippet = "";
      try {
        const rawBody = await res.text();
        if (rawBody) {
          snippet = `: ${redactWebhookSecrets(rawBody).slice(0, 180)}`;
        }
      } catch {
        // Ignore unreadable response body
      }

      return {
        attempted: true,
        delivered: false,
        platform: target.platform,
        target: target.maskedTarget || "Configured Webhook",
        detail: `Webhook returned HTTP ${res.status}${snippet}`,
      };
    } catch (err: unknown) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      return {
        attempted: true,
        delivered: false,
        platform: target.platform,
        target: target.maskedTarget || "Configured Webhook",
        detail: redactWebhookSecrets(rawMsg).slice(0, 220),
      };
    }
  })();

  const emailPromise: Promise<VercelTestAlertChannelResult> = (async () => {
    if (!smtpUser || !smtpPass) {
      return {
        attempted: false,
        delivered: false,
        target: recipient,
        detail: "Set SMTP_USER and SMTP_PASS in Vercel environment variables.",
      };
    }

    const subject =
      "[Test Alert] PropertyStack Vercel Edge Backup Monitor Verified";
    const plainText = [
      "PropertyStack Test Alert (Vercel Edge Backup Monitor)",
      "",
      "This manual test confirms Vercel can alert you directly if Render API ever goes offline.",
      "No live outage occurred and cooldown timers were not modified.",
      "",
      `Timestamp: ${timestamp}`,
      `Dashboard: ${dashboardUrl}`,
    ].join("\n");

    const html = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #E2E8F0; border-radius: 8px; overflow: hidden;">
        <div style="background-color: #0A192F; padding: 18px 24px; color: #FFFFFF;">
          <div style="font-size: 11px; font-weight: 700; letter-spacing: 1px; color: #93C5FD; text-transform: uppercase;">PropertyStack Edge Monitor</div>
          <div style="font-size: 18px; font-weight: 700; margin-top: 4px;">Backup Alert Pipeline Verified</div>
        </div>
        <div style="padding: 22px 24px; background-color: #FFFFFF; color: #0F172A;">
          <div style="padding: 12px 14px; background-color: #EFF6FF; border-left: 4px solid #0066FF; border-radius: 4px; margin-bottom: 18px;">
            <div style="font-size: 11px; font-weight: 800; color: #0066FF; text-transform: uppercase;">TEST VERIFICATION &bull; NO LIVE OUTAGE</div>
            <div style="font-size: 14px; font-weight: 700; margin-top: 4px;">Direct Vercel SMTP Backup Alert Verified</div>
          </div>
          <p style="font-size: 13px; line-height: 1.6; margin: 0 0 12px 0;">If Render API ever goes offline, Vercel Edge can email <strong>${escapeHtml(recipient)}</strong> directly.</p>
          <p style="font-size: 12px; color: #64748B; margin: 0 0 18px 0;">Timestamp: ${escapeHtml(timestamp)}</p>
          <a href="${escapeHtml(dashboardUrl)}" style="display: inline-block; padding: 10px 20px; background-color: #0066FF; color: #FFFFFF; font-size: 13px; font-weight: 700; text-decoration: none; border-radius: 6px;">Open Super Admin Monitor</a>
        </div>
      </div>
    `.trim();

    try {
      const transporter = nodemailer.createTransport({
        host: "smtp.gmail.com",
        port: 465,
        secure: true,
        auth: { user: smtpUser, pass: smtpPass },
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 15_000,
      });

      await transporter.sendMail({
        from: `"PropertyStack Monitor" <${smtpUser}>`,
        to: recipient,
        subject,
        text: plainText,
        html,
        headers: { "X-Auto-Response-Suppress": "All" },
      });

      return {
        attempted: true,
        delivered: true,
        target: recipient,
        detail: "Delivered via direct Gmail SMTP",
      };
    } catch (err: unknown) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      return {
        attempted: true,
        delivered: false,
        target: recipient,
        detail: redactWebhookSecrets(rawMsg).slice(0, 220),
      };
    }
  })();

  const [webhook, email] = await Promise.all([webhookPromise, emailPromise]);
  return {
    node: "vercel-edge",
    timestamp,
    webhook,
    email,
  };
}
