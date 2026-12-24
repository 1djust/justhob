import type { FastifyRequest } from "fastify";
import type { Prisma } from "@prisma/client";
import { prisma } from "./database";
import { authCache, tokenHash } from "./middleware";
import { SESSION_COOKIE_NAME } from "./session";
import { supabaseAdmin } from "./supabase";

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

  return created.id;
}
