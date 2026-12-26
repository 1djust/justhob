import { NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { dispatchVercelOpsAlert } from "@/lib/ops-alert";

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
    const res = await fetch(`${apiUrl}/health?deep=1`, {
      signal: AbortSignal.timeout(55_000),
      cache: "no-store",
    });
    const elapsed = Date.now() - start;
    let data: { status?: string; checks?: { database?: string } } = {};
    try {
      data = (await res.json()) as {
        status?: string;
        checks?: { database?: string };
      };
    } catch {
      // Non-JSON upstream gateway response
    }

    if (!res.ok) {
      const isDbDegraded = data?.checks?.database === "down";
      await dispatchVercelOpsAlert({
        serviceLabel: isDbDegraded
          ? "Supabase PostgreSQL Database"
          : "Render Fastify API Host",
        condition: "SERVICE_DOWN",
        summary: isDbDegraded
          ? "Render API is reachable, but Supabase PostgreSQL readiness check failed (HTTP 503)."
          : `Render API health probe returned HTTP ${res.status}.`,
        diagnostic: `GET ${apiUrl}/health?deep=1 -> HTTP ${res.status} (${elapsed}ms)`,
        remediation: isDbDegraded
          ? "Check Supabase Database / Supavisor status, disk/egress quota, or project pause state."
          : "Check Render service status, instance hours/billing, and recent deployment logs at dashboard.render.com.",
        dedupeKey: isDbDegraded ? "keepalive:postgres" : `keepalive:render:${res.status}`,
      });
    }

    return NextResponse.json({
      success: res.ok,
      status: data.status || (res.ok ? "ok" : "degraded"),
      responseTimeMs: elapsed,
      wasColdStart: elapsed > 5000,
      timestamp: new Date().toISOString(),
    });
  } catch (error: unknown) {
    console.error("[KeepAlive] Ping failure:", error);
    await dispatchVercelOpsAlert({
      serviceLabel: "Render Fastify API Host",
      condition: "SERVICE_DOWN",
      summary: "Render API did not respond to Vercel keep-alive health probe.",
      diagnostic:
        error instanceof Error ? error.message : "Network or timeout failure",
      remediation:
        "Verify Render API container is running and check Render billing/instance quota at dashboard.render.com.",
      dedupeKey: "keepalive:render:unreachable",
    });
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
