import { NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";

/**
 * Automated Reminders Cron Proxy Route (Vercel Cron)
 *
 * Triggered by Vercel Cron Jobs configured in vercel.json.
 * Forwards execution to the backend Fastify API at /api/cron/reminders.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const cronSecret = (process.env.CRON_SECRET || "").trim();
  if (!cronSecret) {
    console.error("[CronRemindersProxy] CRON_SECRET is not configured");
    return NextResponse.json(
      { error: "Cron authentication is not configured" },
      { status: 503 },
    );
  }

  // Security: Fail closed in all environments using timing-safe comparison
  const authHeader = request.headers.get("authorization") || "";
  const expected = `Bearer ${cronSecret}`;
  const authBuf = Buffer.from(authHeader);
  const expectedBuf = Buffer.from(expected);
  if (
    authBuf.length !== expectedBuf.length ||
    !timingSafeEqual(authBuf, expectedBuf)
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const apiUrl =
    process.env.API_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    (process.env.NODE_ENV === "development"
      ? "http://localhost:3002"
      : "https://propertystack.onrender.com");

  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${cronSecret}`,
    };

    const url = new URL(request.url);
    const search = url.search;

    const res = await fetch(`${apiUrl}/api/cron/reminders${search}`, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(60_000), // Allow time for cold-starts and email dispatching
    });

    const data = await res.json();

    return NextResponse.json({
      success: res.ok,
      status: res.status,
      results: data,
      timestamp: new Date().toISOString(),
    });
  } catch (error: unknown) {
    console.error("[CronRemindersProxy] Trigger failure:", error);
    return NextResponse.json(
      {
        success: false,
        error: "Reminder trigger failed",
        timestamp: new Date().toISOString(),
      },
      { status: 502 },
    );
  }
}
