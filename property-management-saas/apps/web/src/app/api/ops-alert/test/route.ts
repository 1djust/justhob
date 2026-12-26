import { NextResponse } from "next/server";
import {
  getVercelOpsAlertChannelsStatus,
  sendTestVercelOpsAlert,
} from "@/lib/ops-alert";

export const runtime = "nodejs";

const GET_WINDOW_MS = 60_000;
const GET_MAX_PER_WINDOW = 30;
const POST_WINDOW_MS = 60 * 60_000;
const POST_MAX_PER_WINDOW = 5;
const MAX_BUCKETS = 5_000;

const rateCounters = new Map<string, { count: number; resetAt: number }>();

function extractClientIp(req: Request): string {
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const xff = req.headers.get("x-forwarded-for");
  if (!xff) return "unknown";
  const parts = xff
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : "unknown";
}

function checkRateLimit(
  key: string,
  max: number,
  windowMs: number,
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const existing = rateCounters.get(key);
  if (existing && existing.resetAt > now) {
    if (existing.count >= max) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
      };
    }
    existing.count += 1;
    return { allowed: true, retryAfterSec: 0 };
  }

  if (!rateCounters.has(key) && rateCounters.size >= MAX_BUCKETS) {
    const oldestKey = rateCounters.keys().next().value;
    if (oldestKey !== undefined) {
      rateCounters.delete(oldestKey);
    }
  }

  rateCounters.set(key, { count: 1, resetAt: now + windowMs });
  return { allowed: true, retryAfterSec: 0 };
}

function getApiBaseUrl(): string {
  const raw =
    process.env.API_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    (process.env.NODE_ENV === "development"
      ? "http://localhost:3002"
      : "https://propertystack.onrender.com");
  return raw.replace(/\/$/, "");
}

async function authorizeSuperAdmin(
  req: Request,
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const authHeader = req.headers.get("authorization") || "";
  const cookieHeader = req.headers.get("cookie") || "";

  if (!authHeader && !cookieHeader) {
    return { ok: false, status: 401, error: "Unauthorized" };
  }

  const forwardHeaders: Record<string, string> = {};
  if (authHeader) forwardHeaders.Authorization = authHeader;
  if (cookieHeader) forwardHeaders.Cookie = cookieHeader;

  try {
    const verifyRes = await fetch(
      `${getApiBaseUrl()}/api/super-admin/service-alerts`,
      {
        method: "GET",
        headers: forwardHeaders,
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      },
    );

    if (verifyRes.ok) {
      return { ok: true };
    }

    if (verifyRes.status === 401 || verifyRes.status === 403) {
      return {
        ok: false,
        status: verifyRes.status,
        error:
          verifyRes.status === 401
            ? "Unauthorized"
            : "Super Admin privileges required",
      };
    }

    return {
      ok: false,
      status: 503,
      error: "Unable to verify Super Admin session right now",
    };
  } catch {
    return {
      ok: false,
      status: 503,
      error: "Unable to verify Super Admin session right now",
    };
  }
}

export async function GET(req: Request): Promise<NextResponse> {
  const ip = extractClientIp(req);
  const limit = checkRateLimit(`ops-get:${ip}`, GET_MAX_PER_WINDOW, GET_WINDOW_MS);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } },
    );
  }

  const auth = await authorizeSuperAdmin(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  return NextResponse.json(getVercelOpsAlertChannelsStatus(), {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(req: Request): Promise<NextResponse> {
  const ip = extractClientIp(req);
  const limit = checkRateLimit(
    `ops-post:${ip}`,
    POST_MAX_PER_WINDOW,
    POST_WINDOW_MS,
  );
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many test alerts triggered. Please try again later." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } },
    );
  }

  const auth = await authorizeSuperAdmin(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  // Never accept target URL or recipient email from caller (prevents SSRF / open relay)
  const result = await sendTestVercelOpsAlert();
  return NextResponse.json(result, {
    headers: { "Cache-Control": "no-store" },
  });
}
