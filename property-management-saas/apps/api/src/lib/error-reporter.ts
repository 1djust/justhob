import type { FastifyRequest } from "fastify";
import type { Prisma } from "@prisma/client";
import { prisma } from "./database";
import { escapeHtml, renderEmailLayout } from "./email-template";
import { sendEmail } from "./mailer";
import { authCache, tokenHash } from "./middleware";
import { SESSION_COOKIE_NAME } from "./session";
import { supabaseAdmin } from "./supabase";

const OFFICIAL_ALERT_EMAIL = "propertystackapp@gmail.com";
const ERROR_ALERT_COOLDOWN_MS = 5 * 60 * 1000; // 5-minute dedupe per unique crash signature
const MAX_ERROR_ALERTS_PER_HOUR = 12;

interface ErrorAlertThrottleEntry {
  lastSentAt: number;
  suppressedCount: number;
}

const errorAlertFingerprints = new Map<string, ErrorAlertThrottleEntry>();
let hourlyAlertWindow = { windowStart: 0, sentCount: 0 };

export function resetErrorAlertThrottleForTesting(): void {
  errorAlertFingerprints.clear();
  hourlyAlertWindow = { windowStart: 0, sentCount: 0 };
}

export type ErrorLogSource = "api" | "web-server" | "web" | "mobile";
export type ErrorLogLevel = "error" | "warn" | "info";

export interface ResolvedErrorUser {
  id: string;
  email: string | null;
  name: string | null;
  role: string | null;
}

export interface RecordServerErrorInput {
  level?: ErrorLogLevel;
  message: string;
  stack?: string | null;
  source: ErrorLogSource | string;
  url?: string | null;
  method?: string | null;
  statusCode?: number | null;
  requestId?: string | null;
  errorName?: string | null;
  errorCode?: string | null;
  user?: ResolvedErrorUser | null;
  workspaceId?: string | null;
  ip?: string | null;
  params?: unknown;
  query?: unknown;
  headers?: Record<string, unknown>;
  extraContext?: Record<string, unknown>;
  skipEmailAlert?: boolean;
}

const SENSITIVE_KEY_PATTERN =
  /(?:password|secret|token|key|authorization|credential|code|otp|cookie)/i;

const SECRET_VALUE_PATTERNS: ReadonlyArray<{
  pattern: RegExp;
  replacement: string;
}> = [
  { pattern: /Bearer\s+[A-Za-z0-9\-._~+/]+=*/g, replacement: "Bearer [REDACTED]" },
  {
    pattern:
      /([A-Za-z0-9_-]*(?:password|api[_-]?key|secret|token|authorization|security[_-]?key))(["'\s:=]+)(?!\[REDACTED\])([^\s,&}"']+)/gi,
    replacement: "$1$2[REDACTED]",
  },
  { pattern: /postgres(?:ql)?:\/\/[^\s"']+/gi, replacement: "[REDACTED]" },
  { pattern: /mongodb(?:\+srv)?:\/\/[^\s"']+/gi, replacement: "[REDACTED]" },
  {
    pattern: /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}(?:\.[A-Za-z0-9_-]+)?/g,
    replacement: "[REDACTED]",
  },
];

interface CachedUserSummary {
  user: ResolvedErrorUser;
  expiresAt: number;
}

const MAX_USER_CACHE_ENTRIES = 2_000;
const USER_CACHE_TTL_MS = 2 * 60 * 1000;
const USER_LOOKUP_TIMEOUT_MS = 6_000;
const ERROR_WRITE_TIMEOUT_MS = 8_000;
const userSummaryCache = new Map<string, CachedUserSummary>();

export function sanitizeControlChars(input: string): string {
  return input.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "").trim();
}

export function sanitizeLogString(input: string, maxLength = 12_000): string {
  let cleaned = sanitizeControlChars(input);
  for (const { pattern, replacement } of SECRET_VALUE_PATTERNS) {
    cleaned = cleaned.replace(pattern, replacement);
  }
  if (cleaned.length > maxLength) {
    return `${cleaned.slice(0, maxLength)}\n...[truncated]`;
  }
  return cleaned;
}

export function sanitizeFullUrl(rawUrl: string | undefined | null): string {
  if (!rawUrl) return "/";
  const trimmed = sanitizeControlChars(rawUrl);
  if (!trimmed) return "/";

  // Preserve internal diagnostic URI schemes (e.g. cron://overdue-checker, service://openai)
  if (/^(?:cron|service):\/\/[A-Za-z0-9._-]+(?:\/[^\s?#]*)?$/i.test(trimmed)) {
    return sanitizeLogString(trimmed, 2_000);
  }

  try {
    const hasOrigin = /^https?:\/\//i.test(trimmed);
    const parsed = new URL(
      trimmed,
      hasOrigin ? undefined : "http://propertystack.internal",
    );

    const queryParts: string[] = [];
    for (const [key, value] of parsed.searchParams.entries()) {
      const encodedKey = encodeURIComponent(key);
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        queryParts.push(`${encodedKey}=[REDACTED]`);
      } else {
        queryParts.push(
          `${encodedKey}=${encodeURIComponent(sanitizeLogString(value, 300))}`,
        );
      }
    }

    const queryStr = queryParts.join("&");
    const pathWithQuery = `${parsed.pathname}${queryStr ? `?${queryStr}` : ""}`;
    const full = hasOrigin ? `${parsed.origin}${pathWithQuery}` : pathWithQuery;
    return sanitizeLogString(full, 2_000);
  } catch {
    const [pathPart, queryPart] = trimmed.split("?");
    if (!queryPart) {
      return sanitizeLogString(pathPart || "/", 2_000);
    }
    const redactedQuery = queryPart
      .split("&")
      .map((pair) => {
        const eqIdx = pair.indexOf("=");
        if (eqIdx === -1) return sanitizeLogString(pair, 200);
        const key = pair.slice(0, eqIdx);
        const val = pair.slice(eqIdx + 1);
        return SENSITIVE_KEY_PATTERN.test(key)
          ? `${key}=[REDACTED]`
          : `${key}=${sanitizeLogString(val, 200)}`;
      })
      .join("&");
    return sanitizeLogString(`${pathPart}?${redactedQuery}`, 2_000);
  }
}

export function sanitizeLogContext(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (depth > 6) return "[MAX_DEPTH]";
  if (typeof value === "string") return sanitizeLogString(value, 4_000);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeLogContext(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, subVal] of Object.entries(
      value as Record<string, unknown>,
    )) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = sanitizeLogContext(subVal, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("Operation timed out"));
    }, timeoutMs);
    timer.unref?.();
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export async function lookupUserSummaryById(
  userId: string,
  fallbackRole?: string | null,
): Promise<ResolvedErrorUser> {
  const now = Date.now();
  const cached = userSummaryCache.get(userId);
  if (cached && cached.expiresAt > now) {
    return cached.user;
  }

  try {
    const dbUser = await withTimeout(
      prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true, name: true, role: true },
      }),
      USER_LOOKUP_TIMEOUT_MS,
    );

    if (dbUser) {
      const resolved: ResolvedErrorUser = {
        id: dbUser.id,
        email: dbUser.email,
        name: dbUser.name,
        role: dbUser.role,
      };
      if (userSummaryCache.size >= MAX_USER_CACHE_ENTRIES) {
        const oldestKey = userSummaryCache.keys().next().value;
        if (oldestKey) userSummaryCache.delete(oldestKey);
      }
      userSummaryCache.set(userId, {
        user: resolved,
        expiresAt: now + USER_CACHE_TTL_MS,
      });
      return resolved;
    }
  } catch {
    // Database might be unavailable during a DB outage; return safe partial attribution
  }

  return {
    id: userId,
    email: null,
    name: null,
    role: fallbackRole ?? null,
  };
}

export async function resolveUserFromToken(
  rawToken: string | undefined | null,
): Promise<ResolvedErrorUser | null> {
  if (!rawToken) return null;
  const trimmed = rawToken.replace(/^Bearer\s+/i, "").trim();
  if (!trimmed) return null;

  const now = Date.now();
  const hashed = tokenHash(trimmed);
  const cachedAuth = authCache.get(hashed) || authCache.get(trimmed);
  if (cachedAuth && cachedAuth.expiresAt > now) {
    return lookupUserSummaryById(cachedAuth.userId, cachedAuth.globalUserRole);
  }

  try {
    const { data, error } = await withTimeout(
      supabaseAdmin.auth.getUser(trimmed),
      USER_LOOKUP_TIMEOUT_MS,
    );
    if (error || !data?.user) {
      return null;
    }
    const dbSummary = await lookupUserSummaryById(data.user.id, null);
    return {
      id: dbSummary.id,
      email: dbSummary.email ?? data.user.email ?? null,
      name:
        dbSummary.name ??
        (typeof data.user.user_metadata?.name === "string"
          ? data.user.user_metadata.name
          : null),
      role: dbSummary.role,
    };
  } catch {
    return null;
  }
}

function extractCookieTokenFromHeader(
  cookieHeader: string | undefined,
  cookieName: string,
): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === cookieName) {
      try {
        return decodeURIComponent(part.slice(eqIdx + 1).trim());
      } catch {
        return part.slice(eqIdx + 1).trim();
      }
    }
  }
  return null;
}

export async function resolveRequestUser(
  request: FastifyRequest,
): Promise<ResolvedErrorUser | null> {
  if (request.userId) {
    return lookupUserSummaryById(
      request.userId,
      request.globalUserRole ?? request.userRole ?? null,
    );
  }

  const bearerHeader = request.headers.authorization;
  const bearerToken = bearerHeader?.startsWith("Bearer ")
    ? bearerHeader.slice(7).trim()
    : undefined;
  const cookieToken =
    (request.cookies as Record<string, string> | undefined)?.[
      SESSION_COOKIE_NAME
    ] ??
    extractCookieTokenFromHeader(request.headers.cookie, SESSION_COOKIE_NAME) ??
    undefined;

  return resolveUserFromToken(bearerToken || cookieToken);
}

export function extractErrorDetails(
  err: unknown,
  fallbackMessage: string,
): {
  message: string;
  stack: string;
  errorName: string | null;
  errorCode: string | null;
} {
  if (err instanceof Error) {
    const errWithCode = err as Error & { code?: unknown };
    return {
      message: err.message || fallbackMessage,
      stack: err.stack || `${err.name}: ${err.message || fallbackMessage}`,
      errorName: err.name || "Error",
      errorCode:
        typeof errWithCode.code === "string" ? errWithCode.code : null,
    };
  }

  if (err && typeof err === "object") {
    const record = err as Record<string, unknown>;
    const msg =
      typeof record.message === "string"
        ? record.message
        : typeof record.error === "string"
          ? record.error
          : fallbackMessage;
    const stack =
      typeof record.stack === "string"
        ? record.stack
        : new Error(msg).stack || `Error: ${msg}`;
    return {
      message: msg,
      stack,
      errorName: typeof record.name === "string" ? record.name : null,
      errorCode: typeof record.code === "string" ? record.code : null,
    };
  }

  const msg = typeof err === "string" && err.trim() ? err : fallbackMessage;
  return {
    message: msg,
    stack: new Error(msg).stack || `Error: ${msg}`,
    errorName: "ServerError",
    errorCode: null,
  };
}

export async function recordServerError(
  input: RecordServerErrorInput,
): Promise<string | null> {
  const safeMessage =
    sanitizeLogString(input.message || "Unknown Server Error", 3_000) ||
    "Unknown Server Error";
  const safeStack = input.stack
    ? sanitizeLogString(input.stack, 12_000)
    : undefined;
  const safeUrl = input.url ? sanitizeFullUrl(input.url) : undefined;

  const rawContext: Record<string, unknown> = {
    ...(input.extraContext
      ? (sanitizeLogContext(input.extraContext) as Record<string, unknown>)
      : {}),
    ...(safeUrl ? { url: safeUrl } : {}),
    ...(input.method ? { method: input.method.toUpperCase() } : {}),
    ...(typeof input.statusCode === "number"
      ? { statusCode: input.statusCode }
      : {}),
    ...(input.requestId ? { requestId: input.requestId } : {}),
    ...(input.errorName ? { errorName: input.errorName } : {}),
    ...(input.errorCode ? { errorCode: input.errorCode } : {}),
    user: input.user
      ? {
          id: input.user.id,
          email: input.user.email,
          name: input.user.name,
          role: input.user.role,
        }
      : null,
    ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
    ...(input.ip ? { ip: input.ip } : {}),
    ...(input.params !== undefined
      ? { params: sanitizeLogContext(input.params) }
      : {}),
    ...(input.query !== undefined
      ? { query: sanitizeLogContext(input.query) }
      : {}),
    ...(input.headers
      ? { headers: sanitizeLogContext(input.headers) }
      : {}),
  };

  let createdId: string | null = null;
  let dbWriteError: unknown = null;

  try {
    const created = await withTimeout(
      prisma.errorLog.create({
        data: {
          level: input.level ?? "error",
          message: safeMessage,
          stack: safeStack,
          source: input.source,
          context: rawContext as Prisma.InputJsonValue,
        },
      }),
      ERROR_WRITE_TIMEOUT_MS,
    );
    createdId = created.id;
  } catch (err: unknown) {
    dbWriteError = err;
    void import("./external-service-alerts")
      .then(({ reportExternalServiceIssue }) =>
        reportExternalServiceIssue({
          service: "supabase_postgres",
          rawError: err,
          endpoint: safeUrl ?? null,
        }),
      )
      .catch(() => {});
  }

  // Dispatch throttled email alert to propertystackapp@gmail.com even if ErrorLog DB persistence failed
  if (
    !input.skipEmailAlert &&
    shouldAlertOnServerError(input.level ?? "error", input.source, safeMessage, safeUrl)
  ) {
    void dispatchServerErrorEmailAlert({
      errorId: createdId ?? `db-unavailable-${Date.now()}`,
      source: input.source,
      statusCode: input.statusCode ?? 500,
      method: input.method ?? "GET",
      url: safeUrl ?? "(no URL recorded)",
      message: safeMessage,
      stack: safeStack ?? null,
      user: input.user ?? null,
      ip: input.ip ?? null,
      requestId: input.requestId ?? null,
    }).catch((mailErr: unknown) => {
      console.warn(
        "[ErrorReporter] Failed to dispatch server error alert email:",
        mailErr instanceof Error ? mailErr.message : mailErr,
      );
    });
  }

  if (dbWriteError !== null) {
    throw dbWriteError;
  }

  return createdId;
}

function shouldAlertOnServerError(
  level: ErrorLogLevel,
  source: string,
  safeMessage: string,
  safeUrl: string | undefined,
): boolean {
  if (level !== "error") return false;
  // Security: Only alert on verified server sources ("api" and "web-server"),
  // never on unauthenticated public client logs ("web"/"mobile") to prevent inbox spam.
  if (source !== "api" && source !== "web-server") return false;

  // Prevent recursion if the error itself originated inside mail delivery
  const lowerMsg = safeMessage.toLowerCase();
  const lowerUrl = (safeUrl || "").toLowerCase();
  if (
    lowerUrl.includes("/api/mail/relay") ||
    lowerMsg.includes("[mailer:") ||
    lowerMsg.includes("all delivery channels for @gmail.com sender failed")
  ) {
    return false;
  }

  return true;
}

function buildErrorFingerprint(params: {
  source: string;
  method: string;
  url: string;
  message: string;
}): string {
  const pathname = params.url.split("?")[0] || "/";
  const normalizedMsg = params.message
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ":uuid")
    .slice(0, 140);
  return `${params.source}|${params.method.toUpperCase()}|${pathname}|${normalizedMsg}`;
}

export async function dispatchServerErrorEmailAlert(params: {
  errorId: string;
  source: string;
  statusCode: number;
  method: string;
  url: string;
  message: string;
  stack: string | null;
  user: ResolvedErrorUser | null;
  ip: string | null;
  requestId: string | null;
}): Promise<boolean> {
  const now = Date.now();

  // Garbage-collect expired fingerprint entries when map grows
  if (errorAlertFingerprints.size > 500) {
    for (const [k, v] of errorAlertFingerprints.entries()) {
      if (now - v.lastSentAt > ERROR_ALERT_COOLDOWN_MS * 2) {
        errorAlertFingerprints.delete(k);
      }
    }
  }

  const fingerprint = buildErrorFingerprint(params);
  const existing = errorAlertFingerprints.get(fingerprint);
  if (existing && now - existing.lastSentAt < ERROR_ALERT_COOLDOWN_MS) {
    existing.suppressedCount += 1;
    return false;
  }

  // Enforce hourly burst cap in addition to DailySpendLedger email_alert cap
  if (now - hourlyAlertWindow.windowStart > 60 * 60 * 1000) {
    hourlyAlertWindow = { windowStart: now, sentCount: 0 };
  }
  if (hourlyAlertWindow.sentCount >= MAX_ERROR_ALERTS_PER_HOUR) {
    return false;
  }

  const priorSuppressed = existing?.suppressedCount ?? 0;
  errorAlertFingerprints.set(fingerprint, {
    lastSentAt: now,
    suppressedCount: 0,
  });
  hourlyAlertWindow.sentCount += 1;

  const recipientEmail =
    (process.env.ADMIN_EMAIL || OFFICIAL_ALERT_EMAIL).trim() ||
    OFFICIAL_ALERT_EMAIL;
  const frontendBase =
    process.env.FRONTEND_URL &&
    !process.env.FRONTEND_URL.includes("localhost") &&
    !process.env.FRONTEND_URL.includes("127.0.0.1")
      ? process.env.FRONTEND_URL.replace(/\/$/, "")
      : "https://propertystack.vercel.app";
  const viewerUrl = `${frontendBase}/super-admin/errors`;

  const sourceLabel =
    params.source === "web-server" ? "Next.js Server" : "Fastify API Server";
  const shortPath = (params.url.split("?")[0] || "/").slice(0, 64);
  const subject = `[Critical Alert] ${sourceLabel} ${params.statusCode} on ${params.method.toUpperCase()} ${shortPath}`;

  const userDisplay = params.user
    ? `${params.user.name || "Unnamed User"} (${params.user.email || "no-email"}) [${params.user.role || "USER"}] — ID: ${params.user.id}`
    : `Unauthenticated / Anonymous${params.ip ? ` (IP: ${params.ip})` : ""}`;

  const stackPreview = (params.stack || "(No stack trace captured)").slice(
    0,
    3_500,
  );
  const stackTopLines = stackPreview
    .split("\n")
    .slice(0, 4)
    .join("\n")
    .slice(0, 600);
  const timestampIso = new Date(now).toISOString();

  const suppressedBannerHtml =
    priorSuppressed > 0
      ? `<div style="margin: 0 0 16px 0; padding: 10px 14px; background-color: #FEF3C7; border-left: 4px solid #D97706; border-radius: 6px; font-size: 13px; color: #92400E; font-weight: 600;">Note: ${priorSuppressed} identical occurrence(s) were suppressed during the previous 5-minute cooldown window.</div>`
      : "";

  const bodyHtml = `
    <div style="margin: 0 0 18px 0; padding: 12px 16px; background-color: #FEF2F2; border-left: 4px solid #E11D48; border-radius: 6px;">
      <div style="font-size: 11px; font-weight: 800; letter-spacing: 0.8px; text-transform: uppercase; color: #BE123C;">
        ${escapeHtml(sourceLabel)} &bull; HTTP ${escapeHtml(String(params.statusCode))}
      </div>
      <div style="margin-top: 4px; font-size: 15px; font-weight: 700; color: #0F172A; word-break: break-word;">
        ${escapeHtml(params.message)}
      </div>
    </div>

    ${suppressedBannerHtml}

    <table width="100%" border="0" cellspacing="0" cellpadding="0" style="margin: 0 0 20px 0; border: 1px solid #E2E8F0; border-radius: 8px; overflow: hidden; font-size: 13px;">
      <tr style="background-color: #F8FAFC;">
        <td style="padding: 10px 14px; font-weight: 700; color: #475569; width: 110px; border-bottom: 1px solid #E2E8F0;">URL</td>
        <td style="padding: 10px 14px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #0F172A; word-break: break-all; border-bottom: 1px solid #E2E8F0;">
          <strong>${escapeHtml(params.method.toUpperCase())}</strong> ${escapeHtml(params.url)}
        </td>
      </tr>
      <tr>
        <td style="padding: 10px 14px; font-weight: 700; color: #475569; border-bottom: 1px solid #E2E8F0;">User</td>
        <td style="padding: 10px 14px; color: #0F172A; word-break: break-word; border-bottom: 1px solid #E2E8F0;">
          ${escapeHtml(userDisplay)}
        </td>
      </tr>
      <tr style="background-color: #F8FAFC;">
        <td style="padding: 10px 14px; font-weight: 700; color: #475569; border-bottom: 1px solid #E2E8F0;">Timestamp</td>
        <td style="padding: 10px 14px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #334155; border-bottom: 1px solid #E2E8F0;">
          ${escapeHtml(timestampIso)}
        </td>
      </tr>
      <tr>
        <td style="padding: 10px 14px; font-weight: 700; color: #475569;">Log / Req ID</td>
        <td style="padding: 10px 14px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #334155;">
          ${escapeHtml(params.errorId)}${params.requestId ? ` &bull; req:${escapeHtml(params.requestId)}` : ""}
        </td>
      </tr>
    </table>

    <div style="margin: 0 0 8px 0; font-size: 11px; font-weight: 800; letter-spacing: 0.8px; text-transform: uppercase; color: #475569;">
      Sanitized Stack Trace
    </div>
    <pre style="margin: 0 0 24px 0; padding: 14px; background-color: #09090B; color: #F4F4F5; border-radius: 8px; border-left: 3px solid #E11D48; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; line-height: 1.55; white-space: pre-wrap; word-break: break-all; overflow-x: auto;">${escapeHtml(stackPreview)}</pre>

    <div style="text-align: center; margin: 8px 0 4px 0;">
      <a href="${escapeHtml(viewerUrl)}" style="display: inline-block; padding: 12px 26px; background-color: #0066FF; color: #FFFFFF; font-size: 14px; font-weight: 700; text-decoration: none; border-radius: 8px;">
        Open Error Flight Recorder
      </a>
    </div>
  `.trim();

  const html = renderEmailLayout({
    title: subject,
    badge: "SERVER ERROR ALERT",
    recipientEmail,
    preheader: `${params.method.toUpperCase()} ${shortPath} — ${params.message.slice(0, 90)}`,
    footerNote: `Automated PropertyStack operational alert sent to ${recipientEmail}. Identical errors are throttled for 5 minutes.`,
    bodyHtml,
  });

  const plainText = [
    `PropertyStack Server Error Alert (${sourceLabel} - HTTP ${params.statusCode})`,
    `Timestamp: ${timestampIso}`,
    `Log ID: ${params.errorId}`,
    `URL: ${params.method.toUpperCase()} ${params.url}`,
    `User: ${userDisplay}`,
    ...(priorSuppressed > 0
      ? [`Suppressed duplicates (last 5m): ${priorSuppressed}`]
      : []),
    ``,
    `Error Message:`,
    params.message,
    ``,
    `Stack Trace:`,
    stackPreview,
    ``,
    `View in Admin Flight Recorder: ${viewerUrl}`,
  ].join("\n");

  const webhookSummary = [
    `[SERVER CRASH] ${sourceLabel} (HTTP ${params.statusCode})`,
    `Route: ${params.method.toUpperCase()} ${params.url}`,
    `User: ${userDisplay}`,
    ...(priorSuppressed > 0
      ? [`Suppressed (last 5m): ${priorSuppressed}`]
      : []),
    `Error: ${params.message.slice(0, 450)}`,
    `Stack:\n${stackTopLines}`,
    `Dashboard: ${viewerUrl}`,
  ].join("\n");

  const webhookPromise = import("./external-service-alerts")
    .then(({ dispatchRawOperationalWebhook }) =>
      dispatchRawOperationalWebhook(webhookSummary, {
        errorId: params.errorId,
        source: params.source,
        statusCode: params.statusCode,
        method: params.method.toUpperCase(),
        url: params.url,
        timestamp: timestampIso,
        dashboardUrl: viewerUrl,
      }),
    )
    .catch(() => false);

  const emailPromise = sendEmail(
    recipientEmail,
    subject,
    plainText,
    html,
    undefined,
    {
      category: "security_alert",
    },
  );

  const [webhookSettled, emailSettled] = await Promise.allSettled([
    webhookPromise,
    emailPromise,
  ]);

  const webhookOk =
    webhookSettled.status === "fulfilled" && webhookSettled.value === true;
  const emailOk = emailSettled.status === "fulfilled";

  if (!emailOk && !webhookOk && emailSettled.status === "rejected") {
    throw emailSettled.reason;
  }

  return emailOk || webhookOk;
}

/**
 * Records a background node-cron job failure into the 90-day ErrorLog table
 * and triggers throttled Telegram + Admin Email alerts via recordServerError.
 */
export async function reportCronFailure(
  jobName: string,
  err: unknown,
  extraContext?: Record<string, unknown>,
): Promise<void> {
  try {
    const details = extractErrorDetails(
      err,
      `Cron job '${jobName}' failed unexpectedly`,
    );
    await recordServerError({
      level: "error",
      source: "api",
      method: "CRON",
      url: `cron://${jobName}`,
      statusCode: 500,
      message: `[CRON:${jobName}] ${details.message}`,
      stack: details.stack,
      errorName: details.errorName,
      errorCode: details.errorCode,
      extraContext: {
        category: "cron_failure",
        jobName,
        ...(extraContext ?? {}),
      },
    });
  } catch (reportErr: unknown) {
    console.warn(
      `[ErrorReporter] Failed to record cron failure for '${jobName}':`,
      reportErr instanceof Error ? reportErr.message : reportErr,
    );
  }
}
