import { escapeHtml, renderEmailLayout } from "./email-template";
import { sanitizeLogString } from "./error-reporter";
import { prisma } from "./database";

export type ExternalServiceId =
  | "supabase_postgres"
  | "supabase_auth"
  | "supabase_storage"
  | "email_vercel_relay"
  | "email_smtp"
  | "email_resend"
  | "email_brevo"
  | "email_all"
  | "openai"
  | "paystack"
  | "remita"
  | "render_api";

export type ExternalServiceFailureReason =
  | "OUT_OF_CREDIT"
  | "SERVICE_DOWN"
  | "AUTH_OR_CONFIG_ERROR";

export type ExternalServiceHealthState =
  | "healthy"
  | "degraded"
  | "down"
  | "out_of_credit";

export interface ExternalServiceCatalogEntry {
  id: ExternalServiceId;
  label: string;
  category: "database" | "auth" | "storage" | "email" | "ai" | "payments" | "hosting";
  defaultUserMessage: string;
  remediationByReason: Record<ExternalServiceFailureReason, string>;
}

export const EXTERNAL_SERVICE_CATALOG: Record<
  ExternalServiceId,
  ExternalServiceCatalogEntry
> = {
  supabase_postgres: {
    id: "supabase_postgres",
    label: "Supabase PostgreSQL Database",
    category: "database",
    defaultUserMessage:
      "Our database service is temporarily unavailable. Please try again in a moment.",
    remediationByReason: {
      OUT_OF_CREDIT:
        "Check Supabase project disk, egress, or plan quota in the Supabase Billing & Usage dashboard.",
      SERVICE_DOWN:
        "Verify Supabase PostgreSQL / Supavisor pooler status, project pause state, and DATABASE_URL connectivity.",
      AUTH_OR_CONFIG_ERROR:
        "Verify DATABASE_URL and DIRECT_URL credentials in your Render environment settings.",
    },
  },
  supabase_auth: {
    id: "supabase_auth",
    label: "Supabase Authentication",
    category: "auth",
    defaultUserMessage:
      "Sign-in verification is temporarily unavailable. Your account has not been locked—please try again shortly.",
    remediationByReason: {
      OUT_OF_CREDIT:
        "Check Supabase Monthly Active Users (MAU) or Auth rate/email limits, and DailySpendLedger DAILY_CAP_AUTH_EMAIL.",
      SERVICE_DOWN:
        "Check status.supabase.com for GoTrue Auth incidents or verify SUPABASE_URL reachability.",
      AUTH_OR_CONFIG_ERROR:
        "Verify SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY match the active Supabase project.",
    },
  },
  supabase_storage: {
    id: "supabase_storage",
    label: "Supabase Object Storage",
    category: "storage",
    defaultUserMessage:
      "Document and image storage is temporarily unavailable. Please try again shortly.",
    remediationByReason: {
      OUT_OF_CREDIT:
        "Supabase Storage or egress quota is full. Upgrade storage allocation or prune unused bucket objects.",
      SERVICE_DOWN:
        "Check status.supabase.com for Storage API incidents and verify the 'uploads' bucket is online.",
      AUTH_OR_CONFIG_ERROR:
        "Verify SUPABASE_SERVICE_ROLE_KEY permissions and 'uploads' bucket RLS policies.",
    },
  },
  email_vercel_relay: {
    id: "email_vercel_relay",
    label: "Vercel HTTPS Mail Relay (Gmail SMTP)",
    category: "email",
    defaultUserMessage:
      "Email delivery is temporarily unavailable right now. Please try again in a few minutes.",
    remediationByReason: {
      OUT_OF_CREDIT:
        "Gmail SMTP daily sending limit (500/day) or Vercel function invocation quota was reached.",
      SERVICE_DOWN:
        "Check Vercel deployment status for /api/mail/relay and Google Workspace / Gmail SMTP reachability.",
      AUTH_OR_CONFIG_ERROR:
        "Verify MAIL_RELAY_SECRET matches on Render and Vercel, and check SMTP_USER / SMTP_PASS App Password on Vercel.",
    },
  },
  email_smtp: {
    id: "email_smtp",
    label: "Direct Google / Custom SMTP",
    category: "email",
    defaultUserMessage:
      "Email delivery is temporarily unavailable right now. Please try again in a few minutes.",
    remediationByReason: {
      OUT_OF_CREDIT:
        "SMTP provider daily sending quota reached (e.g., Gmail 550 5.4.5 daily sending limit). Switch or top up transactional email provider.",
      SERVICE_DOWN:
        "Direct SMTP port 465 connection timed out or was blocked by host network.",
      AUTH_OR_CONFIG_ERROR:
        "Verify SMTP_HOST, SMTP_USER, and Google App Password (SMTP_PASS).",
    },
  },
  email_resend: {
    id: "email_resend",
    label: "Resend Email API",
    category: "email",
    defaultUserMessage:
      "Email delivery is temporarily unavailable right now. Please try again in a few minutes.",
    remediationByReason: {
      OUT_OF_CREDIT:
        "Resend daily or monthly email quota is exhausted. Upgrade your Resend plan or top up credits at resend.com.",
      SERVICE_DOWN:
        "Resend API returned a 5xx or network timeout. Check resend-status.com.",
      AUTH_OR_CONFIG_ERROR:
        "Verify RESEND_API_KEY and confirm RESEND_FROM uses a DNS-verified domain in Resend.",
    },
  },
  email_brevo: {
    id: "email_brevo",
    label: "Brevo Transactional Email API",
    category: "email",
    defaultUserMessage:
      "Email delivery is temporarily unavailable right now. Please try again in a few minutes.",
    remediationByReason: {
      OUT_OF_CREDIT:
        "Brevo email credits or daily 300-email quota exhausted. Top up credits in your Brevo billing dashboard.",
      SERVICE_DOWN:
        "Brevo API (api.brevo.com) returned a 5xx or timed out. Check status.brevo.com.",
      AUTH_OR_CONFIG_ERROR:
        "Verify BREVO_API_KEY and sender domain DKIM/SPF verification in Brevo.",
    },
  },
  email_all: {
    id: "email_all",
    label: "All Email Delivery Transports",
    category: "email",
    defaultUserMessage:
      "We could not deliver emails right now because our mail service is temporarily unavailable. Please try again shortly.",
    remediationByReason: {
      OUT_OF_CREDIT:
        "Either DailySpendLedger email cap (DAILY_CAP_EMAIL / DAILY_SPEND_CAP_USD) or all configured email providers ran out of quota.",
      SERVICE_DOWN:
        "Every configured email transport (Vercel Relay, Direct SMTP, Resend, Brevo) failed simultaneously. Inspect provider credentials and quotas immediately.",
      AUTH_OR_CONFIG_ERROR:
        "No working email transport credentials succeeded. Check MAIL_RELAY_SECRET, SMTP_PASS, RESEND_API_KEY, and BREVO_API_KEY.",
    },
  },
  openai: {
    id: "openai",
    label: "OpenAI API (AI Maintenance Triage)",
    category: "ai",
    defaultUserMessage:
      "AI triage is temporarily unavailable — showing standard automated assessment.",
    remediationByReason: {
      OUT_OF_CREDIT:
        "OpenAI prepaid credit balance is $0 / insufficient_quota or DAILY_CAP_OPENAI_CALLS was reached. Top up at platform.openai.com/settings/organization/billing.",
      SERVICE_DOWN:
        "OpenAI API timed out or returned a 5xx error. Deterministic triage fallback handled the request.",
      AUTH_OR_CONFIG_ERROR:
        "OPENAI_API_KEY is invalid, revoked, or lacks access to gpt-4o-mini.",
    },
  },
  paystack: {
    id: "paystack",
    label: "Paystack Bank Verification API",
    category: "payments",
    defaultUserMessage:
      "Automatic bank account verification is temporarily unavailable. Please enter the account name manually.",
    remediationByReason: {
      OUT_OF_CREDIT:
        "Paystack bank resolution rate/quota limit or DAILY_CAP_PAYSTACK_CALLS was reached.",
      SERVICE_DOWN:
        "Paystack /bank/resolve endpoint timed out or returned 5xx. Users were prompted for manual account name entry.",
      AUTH_OR_CONFIG_ERROR:
        "Verify PAYSTACK_SECRET_KEY in Render environment variables.",
    },
  },
  remita: {
    id: "remita",
    label: "Remita Payment Gateway",
    category: "payments",
    defaultUserMessage:
      "Automated Remita payment verification is temporarily unavailable. Please submit payment proof for manual review.",
    remediationByReason: {
      OUT_OF_CREDIT: "Check Remita merchant settlement account standing.",
      SERVICE_DOWN: "Remita verification service is unreachable.",
      AUTH_OR_CONFIG_ERROR:
        "A signed Remita webhook arrived while RemitaService verification is disabled or unconfigured.",
    },
  },
  render_api: {
    id: "render_api",
    label: "Render Fastify API Host",
    category: "hosting",
    defaultUserMessage:
      "PropertyStack servers are temporarily unreachable. Please try again in a moment.",
    remediationByReason: {
      OUT_OF_CREDIT:
        "Check Render workspace billing, suspended services, or instance hour limits at dashboard.render.com.",
      SERVICE_DOWN:
        "Render API failed health checks from Vercel. Check Render deploy logs and container memory/CPU metrics.",
      AUTH_OR_CONFIG_ERROR:
        "Verify NEXT_PUBLIC_API_URL, API_URL, and CRON_SECRET match between Vercel and Render.",
    },
  },
};

export interface ExternalServiceIncident {
  id: string;
  service: ExternalServiceId;
  serviceLabel: string;
  category: ExternalServiceCatalogEntry["category"];
  reason: ExternalServiceFailureReason;
  severity: "critical" | "warning";
  upstreamStatus: number | null;
  diagnosticMessage: string;
  userFacingMessage: string;
  remediation: string;
  fallbackUsed: boolean;
  endpoint: string | null;
  occurrences: number;
  suppressedSinceLastAlert: number;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface ExternalServiceStatusSummary {
  id: ExternalServiceId;
  label: string;
  category: ExternalServiceCatalogEntry["category"];
  state: ExternalServiceHealthState;
  lastReason: ExternalServiceFailureReason | null;
  lastIncidentAt: string | null;
  lastMessage: string | null;
  occurrences: number;
}

export interface ReportExternalServiceIssueInput {
  service: ExternalServiceId;
  reason?: ExternalServiceFailureReason;
  upstreamStatus?: number | null;
  rawError?: unknown;
  diagnosticMessage?: string;
  fallbackUsed?: boolean;
  endpoint?: string | null;
  userFacingMessage?: string;
}

const OFFICIAL_ALERT_EMAIL = "propertystackapp@gmail.com";
const SERVICE_ALERT_COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes per (service + reason)
const MAX_SERVICE_ALERTS_PER_HOUR = 20;
const MAX_RECENT_INCIDENTS = 100;

interface ThrottleRecord {
  lastAlertAt: number;
  suppressedCount: number;
}

const alertThrottles = new Map<string, ThrottleRecord>();
const recentIncidents: ExternalServiceIncident[] = [];
const liveServiceStatus = new Map<
  ExternalServiceId,
  {
    state: ExternalServiceHealthState;
    reason: ExternalServiceFailureReason;
    lastIncidentAt: string;
    lastMessage: string;
    occurrences: number;
  }
>();
let hourlyWindow = { startedAt: 0, count: 0 };
let hydratedFromDb = false;

const EXTERNAL_SERVICE_LOG_PREFIX = "[External Service:";

const OUT_OF_CREDIT_PATTERN =
  /insufficient[_\s-]?quota|billing[_\s-]?hard[_\s-]?limit|not[_\s-]?enough[_\s-]?credits|out of credits?|credit balance|quota[_\s-]?exceeded|daily[_\s-]?quota|monthly[_\s-]?quota|exceeded your current quota|daily user sending limit|daily sending limit|daily_cap_reached|spend cap|paused by kill switch|over_email_send_rate_limit|storage limit|exceeded.*quota|payment[_\s-]?required|insufficient funds|insufficient balance|account[_\s-]?suspended|550[\s-]5\.4\.5/i;

const AUTH_CONFIG_PATTERN =
  /invalid[_\s-]?api[_\s-]?key|incorrect api key|authentication failed|invalid login|username and password not accepted|\b535\b|not configured|currently disabled|unauthorized relay access|invalid signature|permission denied on bucket/i;

const NORMAL_USER_AUTH_REJECTION_PATTERN =
  /invalid login credentials|invalid_credentials|email not confirmed|email_not_confirmed|invalid_grant|otp_expired|token has expired|jwt expired|invalid jwt|bad_jwt|invalid token|user already registered|user_already_exists|email_exists|weak_password|same_password|password should be/i;

export function classifyUpstreamFailure(
  statusCode: number | null | undefined,
  rawMessage: string,
): ExternalServiceFailureReason {
  const msg = rawMessage || "";

  if (statusCode === 402 || OUT_OF_CREDIT_PATTERN.test(msg)) {
    return "OUT_OF_CREDIT";
  }

  if (statusCode === 429) {
    return "OUT_OF_CREDIT";
  }

  if (
    statusCode === 401 ||
    statusCode === 403 ||
    AUTH_CONFIG_PATTERN.test(msg)
  ) {
    return "AUTH_OR_CONFIG_ERROR";
  }

  return "SERVICE_DOWN";
}

/**
 * Distinguishes normal end-user auth rejections (wrong password, expired JWT, duplicate email)
 * from genuine upstream Supabase Auth outages or quota exhaustion.
 */
export function inspectSupabaseAuthFailure(error: unknown): {
  isUpstreamIssue: boolean;
  statusCode: number | null;
  reason: ExternalServiceFailureReason;
  rawMessage: string;
} {
  const record =
    error && typeof error === "object"
      ? (error as Record<string, unknown>)
      : {};
  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof record.message === "string"
        ? record.message
        : String(error ?? "Unknown Supabase Auth error");
  const rawCode = typeof record.code === "string" ? record.code : "";
  const rawName =
    error instanceof Error
      ? error.name
      : typeof record.name === "string"
        ? record.name
        : "";
  const statusCode =
    typeof record.status === "number"
      ? record.status
      : typeof record.statusCode === "number"
        ? record.statusCode
        : null;

  const combined = `${rawName} ${rawCode} ${rawMessage}`;
  if (NORMAL_USER_AUTH_REJECTION_PATTERN.test(combined)) {
    return {
      isUpstreamIssue: false,
      statusCode,
      reason: "AUTH_OR_CONFIG_ERROR",
      rawMessage,
    };
  }

  const isNetworkOrRetryable =
    rawName === "AuthRetryableFetchError" ||
    /fetch failed|econnrefused|etimedout|enotfound|eai_again|socket hang up|aborted|timeout|network/i.test(
      combined,
    );

  const isQuotaOrRate =
    statusCode === 402 ||
    statusCode === 429 ||
    /over_email_send_rate_limit|over_request_rate_limit|quota|rate limit/i.test(
      combined,
    );

  const isServerFault =
    (statusCode !== null && statusCode >= 500) ||
    /unexpected_failure|database error|service unavailable|bad gateway|gateway timeout/i.test(
      combined,
    );

  if (isQuotaOrRate) {
    return {
      isUpstreamIssue: true,
      statusCode: statusCode ?? 429,
      reason: "OUT_OF_CREDIT",
      rawMessage,
    };
  }

  if (isNetworkOrRetryable || isServerFault) {
    return {
      isUpstreamIssue: true,
      statusCode: statusCode ?? 503,
      reason: "SERVICE_DOWN",
      rawMessage,
    };
  }

  return {
    isUpstreamIssue: false,
    statusCode,
    reason: "AUTH_OR_CONFIG_ERROR",
    rawMessage,
  };
}

function extractRawErrorMessage(rawError: unknown, fallback: string): string {
  if (rawError instanceof Error && rawError.message) {
    return rawError.message;
  }
  if (rawError && typeof rawError === "object") {
    const rec = rawError as Record<string, unknown>;
    if (typeof rec.message === "string" && rec.message) return rec.message;
    if (typeof rec.error === "string" && rec.error) return rec.error;
  }
  if (typeof rawError === "string" && rawError.trim()) {
    return rawError.trim();
  }
  return fallback;
}

export type AlertWebhookPlatform =
  | "telegram"
  | "discord"
  | "slack"
  | "generic"
  | "unconfigured";

export interface AlertChannelsStatus {
  webhook: {
    configured: boolean;
    platform: AlertWebhookPlatform;
    telegramChatIdConfigured: boolean;
    maskedTarget: string | null;
  };
  email: {
    configured: boolean;
    recipient: string;
  };
}

export interface TestAlertChannelResult {
  attempted: boolean;
  delivered: boolean;
  target: string;
  detail: string;
}

export interface TestExternalServiceAlertResult {
  node: "render-api";
  timestamp: string;
  webhook: TestAlertChannelResult & { platform: AlertWebhookPlatform };
  email: TestAlertChannelResult;
}

interface ResolvedWebhookTarget {
  configured: boolean;
  platform: AlertWebhookPlatform;
  normalizedUrl: string | null;
  telegramChatId: string | null;
  maskedTarget: string | null;
}

export function redactWebhookSecrets(text: string): string {
  return text
    .replace(/bot[0-9]+:[A-Za-z0-9_-]+/g, "bot[REDACTED]")
    .replace(/webhooks\/[0-9]+\/[A-Za-z0-9_-]+/g, "webhooks/[REDACTED]")
    .replace(/services\/[A-Za-z0-9/]+/g, "services/[REDACTED]");
}

function resolveWebhookTarget(rawWebhookUrl: string): ResolvedWebhookTarget {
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

function buildWebhookBody(
  target: ResolvedWebhookTarget,
  summaryLines: string,
  extra?: Record<string, unknown>,
): Record<string, unknown> {
  if (target.platform === "discord") {
    return { content: summaryLines.slice(0, 1950) };
  }
  if (target.platform === "slack") {
    return { text: summaryLines };
  }
  if (target.platform === "telegram") {
    return {
      ...(target.telegramChatId ? { chat_id: target.telegramChatId } : {}),
      text: summaryLines,
    };
  }
  return {
    text: summaryLines,
    content: summaryLines,
    ...(extra ?? {}),
  };
}

function formatWebhookPayload(
  target: ResolvedWebhookTarget,
  incident: ExternalServiceIncident,
  viewerUrl: string,
): { targetUrl: string; body: Record<string, unknown> } {
  const icon =
    incident.reason === "OUT_OF_CREDIT"
      ? "[OUT OF CREDIT / QUOTA]"
      : incident.reason === "AUTH_OR_CONFIG_ERROR"
        ? "[CONFIG / AUTH FAILURE]"
        : "[SERVICE DOWN]";

  const summaryLines = [
    `${icon} PropertyStack External Service Alert`,
    `Service: ${incident.serviceLabel}`,
    `Status: ${incident.reason}${incident.upstreamStatus ? ` (HTTP ${incident.upstreamStatus})` : ""}`,
    `Fallback Active: ${incident.fallbackUsed ? "Yes (degraded mode)" : "No (user action failed)"}`,
    `Details: ${incident.diagnosticMessage}`,
    `Action Needed: ${incident.remediation}`,
    `Dashboard: ${viewerUrl}`,
  ].join("\n");

  return {
    targetUrl: target.normalizedUrl!,
    body: buildWebhookBody(target, summaryLines, {
      incident,
      dashboardUrl: viewerUrl,
    }),
  };
}

/**
 * Sends a plain operational alert message directly to the configured
 * ALERT_WEBHOOK_URL (Telegram, Discord, Slack, or generic JSON webhook).
 * Respects silent test mode unless ENABLE_SERVICE_ALERTS_IN_TEST === "true".
 */
export async function dispatchRawOperationalWebhook(
  summaryLines: string,
  extra?: Record<string, unknown>,
): Promise<boolean> {
  const isSilentTestMode =
    (process.env.NODE_ENV === "test" || Boolean(process.env.VITEST)) &&
    process.env.ENABLE_SERVICE_ALERTS_IN_TEST !== "true";
  if (isSilentTestMode) {
    return false;
  }

  const target = resolveWebhookTarget(process.env.ALERT_WEBHOOK_URL || "");
  if (!target.configured || !target.normalizedUrl) {
    return false;
  }

  if (target.platform === "telegram" && !target.telegramChatId) {
    console.warn(
      "[ExternalServiceAlerts] Telegram Bot webhook configured without chat_id; skipping dispatch.",
    );
    return false;
  }

  try {
    const res = await fetch(target.normalizedUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildWebhookBody(target, summaryLines, extra)),
      signal: AbortSignal.timeout(8_000),
    });
    return res.ok;
  } catch (err: unknown) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    console.warn(
      "[ExternalServiceAlerts] Webhook dispatch failed:",
      redactWebhookSecrets(rawMsg),
    );
    return false;
  }
}

async function dispatchWebhookAlert(
  incident: ExternalServiceIncident,
  viewerUrl: string,
): Promise<boolean> {
  const target = resolveWebhookTarget(process.env.ALERT_WEBHOOK_URL || "");
  if (!target.configured || !target.normalizedUrl) {
    return false;
  }

  if (target.platform === "telegram" && !target.telegramChatId) {
    console.warn(
      "[ExternalServiceAlerts] Telegram Bot webhook configured without chat_id; skipping dispatch.",
    );
    return false;
  }

  try {
    const { targetUrl, body } = formatWebhookPayload(
      target,
      incident,
      viewerUrl,
    );
    const res = await fetch(targetUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8_000),
    });
    return res.ok;
  } catch (err: unknown) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    console.warn(
      "[ExternalServiceAlerts] Webhook dispatch failed:",
      redactWebhookSecrets(rawMsg),
    );
    return false;
  }
}

export function getAlertChannelsStatus(): AlertChannelsStatus {
  const target = resolveWebhookTarget(process.env.ALERT_WEBHOOK_URL || "");
  const recipient =
    (process.env.ADMIN_EMAIL || OFFICIAL_ALERT_EMAIL).trim() ||
    OFFICIAL_ALERT_EMAIL;
  const emailConfigured = Boolean(
    (process.env.MAIL_RELAY_SECRET || "").trim() ||
      (process.env.SMTP_PASS || "").trim() ||
      (process.env.RESEND_API_KEY || "").trim() ||
      (process.env.BREVO_API_KEY || "").trim(),
  );

  return {
    webhook: {
      configured: target.configured,
      platform: target.platform,
      telegramChatIdConfigured: Boolean(target.telegramChatId),
      maskedTarget: target.maskedTarget,
    },
    email: {
      configured: emailConfigured,
      recipient,
    },
  };
}

/**
 * Verifies both Render API alert channels (Webhook/Telegram + Admin Email)
 * without mutating live outage counters, throttles, or incident feeds.
 */
export async function sendTestExternalServiceAlert(): Promise<TestExternalServiceAlertResult> {
  const timestamp = new Date().toISOString();
  const frontendBase =
    process.env.FRONTEND_URL &&
    !process.env.FRONTEND_URL.includes("localhost") &&
    !process.env.FRONTEND_URL.includes("127.0.0.1")
      ? process.env.FRONTEND_URL.replace(/\/$/, "")
      : "https://propertystack.vercel.app";
  const viewerUrl = `${frontendBase}/super-admin/errors`;

  const target = resolveWebhookTarget(process.env.ALERT_WEBHOOK_URL || "");
  const recipientEmail =
    (process.env.ADMIN_EMAIL || OFFICIAL_ALERT_EMAIL).trim() ||
    OFFICIAL_ALERT_EMAIL;

  const isSilentTestMode =
    (process.env.NODE_ENV === "test" || Boolean(process.env.VITEST)) &&
    process.env.ENABLE_SERVICE_ALERTS_IN_TEST !== "true";

  const webhookPromise: Promise<TestAlertChannelResult & { platform: AlertWebhookPlatform }> = (async () => {
    if (!target.configured || !target.normalizedUrl) {
      return {
        attempted: false,
        delivered: false,
        platform: "unconfigured",
        target: "Not configured",
        detail: "Set ALERT_WEBHOOK_URL in Render environment variables.",
      };
    }

    if (target.platform === "telegram" && !target.telegramChatId) {
      return {
        attempted: false,
        delivered: false,
        platform: "telegram",
        target: target.maskedTarget || "api.telegram.org (Telegram Bot)",
        detail:
          "Telegram Bot URL detected, but chat_id is missing. Append ?chat_id=YOUR_CHAT_ID to ALERT_WEBHOOK_URL or set ALERT_TELEGRAM_CHAT_ID.",
      };
    }

    if (isSilentTestMode) {
      return {
        attempted: false,
        delivered: false,
        platform: target.platform,
        target: target.maskedTarget || "Configured Webhook",
        detail: "Skipped live network dispatch in test mode.",
      };
    }

    const summaryLines = [
      `[TEST ALERT] PropertyStack Render API Monitor`,
      `Node: Render Fastify API`,
      `Status: ${target.platform.toUpperCase()} alert channel verified.`,
      `Timestamp: ${timestamp}`,
      `Dashboard: ${viewerUrl}`,
    ].join("\n");

    try {
      const res = await fetch(target.normalizedUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          buildWebhookBody(target, summaryLines, {
            test: true,
            node: "render-api",
            timestamp,
            dashboardUrl: viewerUrl,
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

  const emailPromise: Promise<TestAlertChannelResult> = (async () => {
    if (isSilentTestMode) {
      return {
        attempted: false,
        delivered: false,
        target: recipientEmail,
        detail: "Skipped live email dispatch in test mode.",
      };
    }

    const subject = "[Test Alert] PropertyStack Render API Alert Pipeline Verified";
    const plainText = [
      "PropertyStack Test Alert (Render Fastify API)",
      "",
      "This is a manual verification alert triggered from Super Admin.",
      "No live external service outage occurred and no outage counters were modified.",
      "",
      `Timestamp: ${timestamp}`,
      `Dashboard: ${viewerUrl}`,
    ].join("\n");

    const bodyHtml = `
      <div style="margin: 0 0 18px 0; padding: 14px 16px; background-color: #EFF6FF; border-left: 4px solid #0066FF; border-radius: 6px;">
        <div style="font-size: 11px; font-weight: 800; letter-spacing: 0.8px; text-transform: uppercase; color: #0066FF;">
          TEST VERIFICATION &bull; NO LIVE OUTAGE
        </div>
        <div style="margin-top: 4px; font-size: 16px; font-weight: 700; color: #0F172A;">
          Render API Alert Email Pipeline Verified
        </div>
      </div>
      <p style="margin: 0 0 14px 0; font-size: 14px; line-height: 1.6; color: #334155;">
        Your Super Admin test confirmed that the Render Fastify API can deliver operational alerts to <strong>${escapeHtml(recipientEmail)}</strong>.
      </p>
      <p style="margin: 0 0 18px 0; font-size: 12px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #64748B;">
        Timestamp: ${escapeHtml(timestamp)}
      </p>
      <div style="text-align: center; margin: 12px 0 4px 0;">
        <a href="${escapeHtml(viewerUrl)}" style="display: inline-block; padding: 12px 26px; background-color: #0066FF; color: #FFFFFF; font-size: 14px; font-weight: 700; text-decoration: none; border-radius: 8px;">
          Open Error &amp; Service Monitor
        </a>
      </div>
    `.trim();

    const html = renderEmailLayout({
      title: subject,
      badge: "TEST ALERT",
      recipientEmail,
      preheader: "Manual verification from PropertyStack Render API — no live outage.",
      footerNote:
        "Triggered manually from /super-admin/errors. Live outage counters were not modified.",
      bodyHtml,
    });

    try {
      const { sendEmail } = await import("./mailer");
      const delivery = await sendEmail(
        recipientEmail,
        subject,
        plainText,
        html,
        undefined,
        {
          category: "security_alert",
          skipSpendReservation: true,
        },
      );
      return {
        attempted: true,
        delivered: true,
        target: recipientEmail,
        detail: `Delivered via ${delivery.provider}`,
      };
    } catch (err: unknown) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      return {
        attempted: true,
        delivered: false,
        target: recipientEmail,
        detail: redactWebhookSecrets(rawMsg).slice(0, 220),
      };
    }
  })();

  const [webhook, email] = await Promise.all([webhookPromise, emailPromise]);
  return {
    node: "render-api",
    timestamp,
    webhook,
    email,
  };
}

async function dispatchAdminEmailForIncident(
  incident: ExternalServiceIncident,
  viewerUrl: string,
): Promise<boolean> {
  // Prevent infinite recursion when every email channel is down simultaneously
  if (incident.service === "email_all") {
    return false;
  }

  const recipientEmail =
    (process.env.ADMIN_EMAIL || OFFICIAL_ALERT_EMAIL).trim() ||
    OFFICIAL_ALERT_EMAIL;

  const reasonLabel =
    incident.reason === "OUT_OF_CREDIT"
      ? "OUT OF CREDIT / QUOTA"
      : incident.reason === "AUTH_OR_CONFIG_ERROR"
        ? "CREDENTIALS / CONFIG ERROR"
        : "SERVICE DOWN";

  const subject = `[Critical Alert] ${incident.serviceLabel} — ${reasonLabel}`;
  const accentColor =
    incident.reason === "OUT_OF_CREDIT" ? "#D97706" : "#E11D48";
  const bannerBg =
    incident.reason === "OUT_OF_CREDIT" ? "#FFFBEB" : "#FEF2F2";

  const suppressedHtml =
    incident.suppressedSinceLastAlert > 0
      ? `<div style="margin: 0 0 16px 0; padding: 10px 14px; background-color: #FEF3C7; border-left: 4px solid #D97706; border-radius: 6px; font-size: 13px; color: #92400E; font-weight: 600;">${incident.suppressedSinceLastAlert} additional occurrence(s) were suppressed during the previous 10-minute cooldown window.</div>`
      : "";

  const bodyHtml = `
    <div style="margin: 0 0 18px 0; padding: 14px 16px; background-color: ${bannerBg}; border-left: 4px solid ${accentColor}; border-radius: 6px;">
      <div style="font-size: 11px; font-weight: 800; letter-spacing: 0.8px; text-transform: uppercase; color: ${accentColor};">
        ${escapeHtml(reasonLabel)}${incident.upstreamStatus ? ` &bull; HTTP ${escapeHtml(String(incident.upstreamStatus))}` : ""}
      </div>
      <div style="margin-top: 4px; font-size: 16px; font-weight: 700; color: #0F172A;">
        ${escapeHtml(incident.serviceLabel)}
      </div>
    </div>

    ${suppressedHtml}

    <table width="100%" border="0" cellspacing="0" cellpadding="0" style="margin: 0 0 20px 0; border: 1px solid #E2E8F0; border-radius: 8px; overflow: hidden; font-size: 13px;">
      <tr style="background-color: #F8FAFC;">
        <td style="padding: 10px 14px; font-weight: 700; color: #475569; width: 140px; border-bottom: 1px solid #E2E8F0;">What Users See</td>
        <td style="padding: 10px 14px; color: #0F172A; border-bottom: 1px solid #E2E8F0;">
          ${escapeHtml(incident.userFacingMessage)}${incident.fallbackUsed ? " <strong>(Fallback kept feature working)</strong>" : ""}
        </td>
      </tr>
      <tr>
        <td style="padding: 10px 14px; font-weight: 700; color: #475569; border-bottom: 1px solid #E2E8F0;">Diagnostic</td>
        <td style="padding: 10px 14px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #0F172A; word-break: break-word; border-bottom: 1px solid #E2E8F0;">
          ${escapeHtml(incident.diagnosticMessage)}
        </td>
      </tr>
      <tr style="background-color: #F8FAFC;">
        <td style="padding: 10px 14px; font-weight: 700; color: #475569; border-bottom: 1px solid #E2E8F0;">Recommended Fix</td>
        <td style="padding: 10px 14px; color: #0F172A; font-weight: 600; border-bottom: 1px solid #E2E8F0;">
          ${escapeHtml(incident.remediation)}
        </td>
      </tr>
      <tr>
        <td style="padding: 10px 14px; font-weight: 700; color: #475569;">Timestamp</td>
        <td style="padding: 10px 14px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #334155;">
          ${escapeHtml(incident.lastSeenAt)}${incident.endpoint ? ` &bull; ${escapeHtml(incident.endpoint)}` : ""}
        </td>
      </tr>
    </table>

    <div style="text-align: center; margin: 12px 0 4px 0;">
      <a href="${escapeHtml(viewerUrl)}" style="display: inline-block; padding: 12px 26px; background-color: #0066FF; color: #FFFFFF; font-size: 14px; font-weight: 700; text-decoration: none; border-radius: 8px;">
        View External Service Status
      </a>
    </div>
  `.trim();

  const html = renderEmailLayout({
    title: subject,
    badge: "EXTERNAL SERVICE ALERT",
    recipientEmail,
    preheader: `${incident.serviceLabel}: ${reasonLabel}`,
    footerNote: `Automated PropertyStack external dependency monitor. Identical alerts per service are throttled for 10 minutes.`,
    bodyHtml,
  });

  const plainText = [
    `PropertyStack External Service Alert`,
    `Service: ${incident.serviceLabel}`,
    `Condition: ${reasonLabel}${incident.upstreamStatus ? ` (HTTP ${incident.upstreamStatus})` : ""}`,
    `What Users See: ${incident.userFacingMessage}`,
    `Fallback Active: ${incident.fallbackUsed ? "Yes" : "No"}`,
    `Diagnostic: ${incident.diagnosticMessage}`,
    `Recommended Fix: ${incident.remediation}`,
    `Timestamp: ${incident.lastSeenAt}`,
    `Dashboard: ${viewerUrl}`,
  ].join("\n");

  try {
    const { sendEmail } = await import("./mailer");
    await sendEmail(recipientEmail, subject, plainText, html, undefined, {
      category: "security_alert",
      skipSpendReservation: true,
    });
    return true;
  } catch (err: unknown) {
    console.warn(
      "[ExternalServiceAlerts] Email alert delivery failed:",
      err instanceof Error ? err.message : err,
    );
    return false;
  }
}

async function notifySuperAdminsInApp(
  incident: ExternalServiceIncident,
): Promise<void> {
  if (incident.service === "supabase_postgres") {
    return;
  }
  if (
    process.env.VITEST &&
    process.env.ENABLE_SERVICE_ALERT_DB_IN_TEST !== "true"
  ) {
    return;
  }

  try {
    if (
      typeof prisma?.user?.findMany !== "function" ||
      typeof prisma?.notification?.createMany !== "function"
    ) {
      return;
    }

    const admins = await prisma.user.findMany({
      where: { role: "SUPER_ADMIN", isActive: true },
      select: { id: true },
    });
    if (admins.length === 0) return;

    const tag =
      incident.reason === "OUT_OF_CREDIT"
        ? "Out of Credit / Quota"
        : incident.reason === "AUTH_OR_CONFIG_ERROR"
          ? "Config / Credentials Error"
          : "Service Down";

    await prisma.notification.createMany({
      data: admins.map((admin) => ({
        userId: admin.id,
        title: `${incident.serviceLabel}: ${tag}`,
        message: `${incident.diagnosticMessage} — ${incident.remediation}`,
        type: "EXTERNAL_SERVICE_ALERT",
      })),
    });
  } catch {
    // Best-effort in-app notification; never disrupt caller when DB is degraded
  }
}

async function persistIncidentToErrorLog(
  incident: ExternalServiceIncident,
): Promise<void> {
  if (incident.service === "supabase_postgres") {
    return;
  }
  const isDbDisabledInTest =
    (process.env.NODE_ENV === "test" || Boolean(process.env.VITEST)) &&
    process.env.ENABLE_SERVICE_ALERT_DB_IN_TEST !== "true";
  if (isDbDisabledInTest) {
    return;
  }

  try {
    if (typeof prisma?.errorLog?.create !== "function") {
      return;
    }

    await prisma.errorLog.create({
      data: {
        level: incident.fallbackUsed ? "warn" : "error",
        source: "api",
        message: `${EXTERNAL_SERVICE_LOG_PREFIX} ${incident.serviceLabel}] ${incident.reason} — ${incident.diagnosticMessage}`,
        stack: `Remediation: ${incident.remediation}`,
        context: {
          category: "external_service_alert",
          service: incident.service,
          serviceLabel: incident.serviceLabel,
          serviceCategory: incident.category,
          reason: incident.reason,
          severity: incident.severity,
          upstreamStatus: incident.upstreamStatus,
          userFacingMessage: incident.userFacingMessage,
          remediation: incident.remediation,
          fallbackUsed: incident.fallbackUsed,
          endpoint: incident.endpoint,
          url: incident.endpoint ?? `service://${incident.service}`,
          method: "UPSTREAM",
          ...(typeof incident.upstreamStatus === "number"
            ? { statusCode: incident.upstreamStatus }
            : {}),
        },
      },
    });
  } catch {
    // Best-effort 90-day audit persistence; never break caller on DB failure
  }
}

export function markExternalServiceHealthy(service: ExternalServiceId): void {
  const existing = liveServiceStatus.get(service);
  if (!existing) return;
  liveServiceStatus.set(service, {
    ...existing,
    state: "healthy",
  });
}

export async function reportExternalServiceIssue(
  input: ReportExternalServiceIssueInput,
): Promise<{ alerted: boolean; incident: ExternalServiceIncident }> {
  const entry = EXTERNAL_SERVICE_CATALOG[input.service];
  const rawDiag =
    input.diagnosticMessage ||
    extractRawErrorMessage(input.rawError, `${entry.label} request failed`);
  const safeDiagnostic = sanitizeLogString(rawDiag, 800);

  const reason =
    input.reason ??
    classifyUpstreamFailure(input.upstreamStatus, safeDiagnostic);
  const fallbackUsed = Boolean(input.fallbackUsed);
  const severity: "critical" | "warning" = fallbackUsed ? "warning" : "critical";
  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  const existingMatching = recentIncidents.find(
    (inc) => inc.service === input.service && inc.reason === reason,
  );

  const throttleKey = `${input.service}|${reason}`;
  const throttle = alertThrottles.get(throttleKey);
  const isInCooldown =
    Boolean(throttle) && now - (throttle?.lastAlertAt ?? 0) < SERVICE_ALERT_COOLDOWN_MS;

  if (now - hourlyWindow.startedAt > 60 * 60 * 1000) {
    hourlyWindow = { startedAt: now, count: 0 };
  }
  const withinHourlyCap = hourlyWindow.count < MAX_SERVICE_ALERTS_PER_HOUR;

  const priorSuppressed = throttle?.suppressedCount ?? 0;
  let shouldSendExternalAlert = !isInCooldown && withinHourlyCap;

  if (isInCooldown && throttle) {
    throttle.suppressedCount += 1;
  } else if (shouldSendExternalAlert) {
    alertThrottles.set(throttleKey, {
      lastAlertAt: now,
      suppressedCount: 0,
    });
    hourlyWindow.count += 1;
  }

  const incident: ExternalServiceIncident = {
    id: existingMatching?.id ?? `svc-${input.service}-${now}`,
    service: input.service,
    serviceLabel: entry.label,
    category: entry.category,
    reason,
    severity,
    upstreamStatus: input.upstreamStatus ?? null,
    diagnosticMessage: safeDiagnostic,
    userFacingMessage: input.userFacingMessage || entry.defaultUserMessage,
    remediation: entry.remediationByReason[reason],
    fallbackUsed,
    endpoint: input.endpoint ? sanitizeLogString(input.endpoint, 200) : null,
    occurrences: (existingMatching?.occurrences ?? 0) + 1,
    suppressedSinceLastAlert: shouldSendExternalAlert ? priorSuppressed : 0,
    firstSeenAt: existingMatching?.firstSeenAt ?? nowIso,
    lastSeenAt: nowIso,
  };

  if (existingMatching) {
    const idx = recentIncidents.indexOf(existingMatching);
    if (idx !== -1) {
      recentIncidents.splice(idx, 1);
    }
  }
  recentIncidents.unshift(incident);
  if (recentIncidents.length > MAX_RECENT_INCIDENTS) {
    recentIncidents.length = MAX_RECENT_INCIDENTS;
  }

  const nextState: ExternalServiceHealthState =
    reason === "OUT_OF_CREDIT"
      ? "out_of_credit"
      : fallbackUsed
        ? "degraded"
        : "down";

  liveServiceStatus.set(input.service, {
    state: nextState,
    reason,
    lastIncidentAt: nowIso,
    lastMessage: safeDiagnostic,
    occurrences: incident.occurrences,
  });

  // Persist new / alert-eligible incidents to the 90-day ErrorLog table
  if (!isInCooldown && withinHourlyCap) {
    void persistIncidentToErrorLog(incident);
  }

  // Skip external network dispatches in unit tests unless explicitly enabled
  const isSilentTestMode =
    (process.env.NODE_ENV === "test" || Boolean(process.env.VITEST)) &&
    process.env.ENABLE_SERVICE_ALERTS_IN_TEST !== "true";

  if (isSilentTestMode) {
    shouldSendExternalAlert = false;
  }

  let alerted = false;
  if (shouldSendExternalAlert) {
    const frontendBase =
      process.env.FRONTEND_URL &&
      !process.env.FRONTEND_URL.includes("localhost") &&
      !process.env.FRONTEND_URL.includes("127.0.0.1")
        ? process.env.FRONTEND_URL.replace(/\/$/, "")
        : "https://propertystack.vercel.app";
    const viewerUrl = `${frontendBase}/super-admin/errors`;

    const [webhookOk, emailOk] = await Promise.all([
      dispatchWebhookAlert(incident, viewerUrl),
      dispatchAdminEmailForIncident(incident, viewerUrl),
      notifySuperAdminsInApp(incident),
    ]);
    alerted = webhookOk || emailOk;
  }

  return { alerted, incident };
}

export function getExternalServiceAlertsSnapshot(): {
  services: ExternalServiceStatusSummary[];
  incidents: ExternalServiceIncident[];
  hasActiveIssues: boolean;
  channels: AlertChannelsStatus;
} {
  const allIds = Object.keys(EXTERNAL_SERVICE_CATALOG) as ExternalServiceId[];
  const services: ExternalServiceStatusSummary[] = allIds.map((id) => {
    const catalog = EXTERNAL_SERVICE_CATALOG[id];
    const live = liveServiceStatus.get(id);
    return {
      id,
      label: catalog.label,
      category: catalog.category,
      state: live?.state ?? "healthy",
      lastReason: live?.reason ?? null,
      lastIncidentAt: live?.lastIncidentAt ?? null,
      lastMessage: live?.lastMessage ?? null,
      occurrences: live?.occurrences ?? 0,
    };
  });

  const hasActiveIssues = services.some((s) => s.state !== "healthy");
  return {
    services,
    incidents: [...recentIncidents],
    hasActiveIssues,
    channels: getAlertChannelsStatus(),
  };
}

function isValidExternalServiceId(
  value: unknown,
): value is ExternalServiceId {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(EXTERNAL_SERVICE_CATALOG, value)
  );
}

function isValidFailureReason(
  value: unknown,
): value is ExternalServiceFailureReason {
  return (
    value === "OUT_OF_CREDIT" ||
    value === "SERVICE_DOWN" ||
    value === "AUTH_OR_CONFIG_ERROR"
  );
}

/**
 * Returns the live external service snapshot, hydrating up to 24 hours of
 * persisted incidents from `ErrorLog` once after a cold container restart.
 */
export async function getExternalServiceAlertsSnapshotWithHistory(): Promise<
  ReturnType<typeof getExternalServiceAlertsSnapshot>
> {
  const canQueryDb =
    (!process.env.VITEST && process.env.NODE_ENV !== "test") ||
    process.env.ENABLE_SERVICE_ALERT_DB_IN_TEST === "true";

  if (!hydratedFromDb && recentIncidents.length === 0 && canQueryDb) {
    hydratedFromDb = true;
    try {
      if (typeof prisma?.errorLog?.findMany === "function") {
        const rows = await prisma.errorLog.findMany({
          where: {
            createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
            message: { startsWith: EXTERNAL_SERVICE_LOG_PREFIX },
          },
          orderBy: { createdAt: "desc" },
          take: 30,
          select: {
            id: true,
            message: true,
            createdAt: true,
            context: true,
          },
        });

        const grouped = new Map<string, ExternalServiceIncident>();
        for (const row of rows) {
          const ctx =
            row.context && typeof row.context === "object"
              ? (row.context as Record<string, unknown>)
              : null;
          if (!ctx || !isValidExternalServiceId(ctx.service)) continue;

          const serviceId = ctx.service;
          const catalog = EXTERNAL_SERVICE_CATALOG[serviceId];
          const reason: ExternalServiceFailureReason = isValidFailureReason(
            ctx.reason,
          )
            ? ctx.reason
            : "SERVICE_DOWN";
          const fallbackUsed = Boolean(ctx.fallbackUsed);
          const createdIso =
            row.createdAt instanceof Date
              ? row.createdAt.toISOString()
              : new Date(row.createdAt).toISOString();

          const rawDiag = row.message.includes(" — ")
            ? row.message.split(" — ").slice(1).join(" — ")
            : row.message;
          const safeDiag = sanitizeLogString(rawDiag, 800);
          const groupKey = `${serviceId}|${reason}`;
          const existing = grouped.get(groupKey);
          if (existing) {
            existing.occurrences += 1;
            existing.firstSeenAt = createdIso;
          } else {
            grouped.set(groupKey, {
              id: `db-${row.id}`,
              service: serviceId,
              serviceLabel: catalog.label,
              category: catalog.category,
              reason,
              severity: fallbackUsed ? "warning" : "critical",
              upstreamStatus:
                typeof ctx.upstreamStatus === "number"
                  ? ctx.upstreamStatus
                  : null,
              diagnosticMessage: safeDiag,
              userFacingMessage:
                typeof ctx.userFacingMessage === "string"
                  ? ctx.userFacingMessage
                  : catalog.defaultUserMessage,
              remediation:
                typeof ctx.remediation === "string"
                  ? ctx.remediation
                  : catalog.remediationByReason[reason],
              fallbackUsed,
              endpoint:
                typeof ctx.endpoint === "string" ? ctx.endpoint : null,
              occurrences: 1,
              suppressedSinceLastAlert: 0,
              firstSeenAt: createdIso,
              lastSeenAt: createdIso,
            });
          }
        }

        for (const inc of grouped.values()) {
          recentIncidents.push(inc);
          if (!liveServiceStatus.has(inc.service)) {
            const hydratedState: ExternalServiceHealthState =
              inc.reason === "OUT_OF_CREDIT"
                ? "out_of_credit"
                : inc.fallbackUsed
                  ? "degraded"
                  : "down";
            liveServiceStatus.set(inc.service, {
              state: hydratedState,
              reason: inc.reason,
              lastIncidentAt: inc.lastSeenAt,
              lastMessage: inc.diagnosticMessage,
              occurrences: inc.occurrences,
            });
          }
        }
        if (recentIncidents.length > MAX_RECENT_INCIDENTS) {
          recentIncidents.length = MAX_RECENT_INCIDENTS;
        }
      }
    } catch {
      // Safe no-op if DB is unavailable during startup/outage
    }
  }

  return getExternalServiceAlertsSnapshot();
}

export function clearExternalServiceAlerts(): void {
  recentIncidents.length = 0;
  liveServiceStatus.clear();
  alertThrottles.clear();
  hourlyWindow = { startedAt: 0, count: 0 };
  // Keep cleared state in production so resolved alerts do not immediately re-hydrate;
  // allow unit tests to exercise fresh cold-start hydration cleanly.
  hydratedFromDb = process.env.VITEST ? false : true;
}
