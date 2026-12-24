import { NextResponse } from "next/server";

/**
 * Web Frontend Uptime Health Endpoint (`GET /api/health`).
 *
 * Returns a zero-leak, non-cached liveness response for external uptime monitors.
 */
export async function GET(): Promise<NextResponse> {
  return NextResponse.json(
    {
      status: "ok",
      service: "web",
      timestamp: new Date().toISOString(),
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate",
      },
    },
  );
}
