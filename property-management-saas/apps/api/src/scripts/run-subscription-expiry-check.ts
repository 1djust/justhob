import "dotenv/config";
import dnsSync from "node:dns";
import dns from "dns/promises";

if (typeof dnsSync.setDefaultResultOrder === "function") {
  dnsSync.setDefaultResultOrder("ipv4first");
}

async function resolveSupabaseIpv4(): Promise<void> {
  const host = "aws-1-eu-north-1.pooler.supabase.com";
  try {
    let ips: string[] = [];
    try {
      ips = await dns.resolve4(host);
    } catch {
      const lookedUp = await dns.lookup(host, { family: 4, all: true });
      ips = lookedUp.map((r) => r.address);
    }
    if (ips.length > 0) {
      const preferredIp = ips.includes("51.21.189.77")
        ? "51.21.189.77"
        : ips[0];
      if (process.env.DATABASE_URL) {
        const parsed = new URL(
          process.env.DATABASE_URL.replace(host, preferredIp),
        );
        if (!parsed.searchParams.has("connection_limit")) {
          parsed.searchParams.set("connection_limit", "2");
        }
        if (!parsed.searchParams.has("pool_timeout")) {
          parsed.searchParams.set("pool_timeout", "30");
        }
        if (!parsed.searchParams.has("connect_timeout")) {
          parsed.searchParams.set("connect_timeout", "30");
        }
        process.env.DATABASE_URL = parsed.toString();
      }
      if (process.env.DIRECT_URL) {
        process.env.DIRECT_URL = process.env.DIRECT_URL.replace(
          host,
          preferredIp,
        );
      }
    }
  } catch {
    // Fall back to default hostname resolution
  }
}

async function pingLiveBackendCronIfConfigured(dryRun: boolean): Promise<void> {
  const cronSecret =
    process.env.CRON_SECRET?.trim() || process.env.ADMIN_SECURITY_KEY?.trim();
  const backendUrl = process.env.BACKEND_URL?.trim()?.replace(/\/$/, "");
  if (!cronSecret || !backendUrl) {
    return;
  }

  const endpoint = `${backendUrl}/api/cron/subscriptions${dryRun ? "?dryRun=true" : ""}`;
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cronSecret}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(45_000),
    });
    console.log(
      `[LiveBackendSync] POST ${endpoint} -> HTTP ${res.status}`,
    );
  } catch (err: unknown) {
    console.warn(
      "[LiveBackendSync] Live backend ping skipped (DB reconciliation still authoritative):",
      err instanceof Error ? err.message : String(err),
    );
  }
}

async function main(): Promise<void> {
  console.log("==================================================");
  console.log("SUBSCRIPTION EXPIRY & WARNING LIFECYCLE JOB");
  console.log("==================================================");
  console.log(`Execution Time : ${new Date().toISOString()}`);

  await resolveSupabaseIpv4();

  const isDryRun = process.argv.slice(2).includes("--dry-run");
  console.log(
    `Mode           : ${isDryRun ? "DRY-RUN (Simulated)" : "LIVE (Enforcing downgrades & alerts)"}`,
  );

  const { reconcileWorkspaceSubscriptions } = await import(
    "../services/subscription-lifecycle"
  );
  const { prisma } = await import("../lib/database");

  try {
    const summary = await reconcileWorkspaceSubscriptions({ dryRun: isDryRun });

    console.log("\n--------------------------------------------------");
    console.log("EXECUTION SUMMARY");
    console.log("--------------------------------------------------");
    console.log(`Paid Workspaces Checked : ${summary.checkedCount}`);
    console.log(`7-Day Warnings Sent     : ${summary.warned7dCount}`);
    console.log(`24-Hour Warnings Sent   : ${summary.warned1dCount}`);
    console.log(`48h Grace Held          : ${summary.graceHeldCount}`);
    console.log(`Expired & Downgraded    : ${summary.downgradedCount}`);
    if (summary.downgradedWorkspaceIds.length > 0) {
      console.log(
        `Downgraded Workspaces   : ${summary.downgradedWorkspaceIds.join(", ")}`,
      );
    }

    await pingLiveBackendCronIfConfigured(isDryRun);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error("[SubscriptionExpiryJob] Fatal error:", err);
  process.exit(1);
});
