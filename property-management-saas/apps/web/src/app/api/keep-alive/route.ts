import { NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";

/**
 * Keep-Alive Cron Route
 *
 * Pings the Render backend every 10 minutes to prevent cold starts.
 * Triggered by Vercel Cron Jobs configured in vercel.json.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const cronSecret = (process.env.CRON_SECRET || "").trim();
  if (!cronSecret) {
    console.error("[KeepAlive] CRON_SECRET is not configured");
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
    process.env.NEXT_PUBLIC_API_URL || "https://propertystack.onrender.com";

  try {
    const start = Date.now();
    const res = await fetch(`${apiUrl}/health`, {
      signal: AbortSignal.timeout(55_000),
    });
    const elapsed = Date.now() - start;
    const data = await res.json();

    return NextResponse.json({
      success: res.ok,
      status: data.status,
      responseTimeMs: elapsed,
      wasColdStart: elapsed > 5000,
      timestamp: new Date().toISOString(),
    });
  } catch (error: unknown) {
    console.error("[KeepAlive] Ping failure:", error);
    return NextResponse.json(
      {
        success: false,
        error: "Keep-alive ping failed",
        timestamp: new Date().toISOString(),
      },
      { status: 502 },
    );
  }
}
