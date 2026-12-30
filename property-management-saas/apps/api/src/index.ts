import "dotenv/config";
import dnsSync from "node:dns";
import dns from "dns/promises";

// Ensure all network operations (SMTP, database, external APIs) use IPv4 first to avoid IPv6 hanging in cloud environments
if (typeof dnsSync.setDefaultResultOrder === "function") {
  dnsSync.setDefaultResultOrder("ipv4first");
}

const extractSafeHost = (rawUrl: string | undefined): string => {
  if (!rawUrl) return "(unset)";
  try {
    return new URL(rawUrl).hostname || "(unknown)";
  } catch {
    return "(invalid-url)";
  }
};

const extractPoolerHost = (
  ...urls: Array<string | undefined>
): string | null => {
  for (const rawUrl of urls) {
    if (!rawUrl) continue;
    try {
      const host = new URL(rawUrl).hostname;
      if (host.endsWith(".pooler.supabase.com")) {
        return host;
      }
    } catch {
      // Ignore malformed URLs here
    }
  }
  return null;
};

const start = async () => {
  try {
    const dbHost = extractSafeHost(process.env.DATABASE_URL);
    const supabaseHost = extractSafeHost(process.env.SUPABASE_URL);

    if (
      process.env.RENDER !== "true" &&
      process.env.NODE_ENV !== "production" &&
      process.env.NODE_ENV !== "test"
    ) {
      console.log(
        `[ENV] Local API targets -> DB host: ${dbHost}, Supabase host: ${supabaseHost}`,
      );
      if (supabaseHost.includes("gushvedprjygyauwzvnf")) {
        console.warn(
          "[ENV SAFETY WARNING] Local API is connected to the PRODUCTION Supabase project. Switch local .env files to a separate Dev Supabase project before testing (see docs/DATABASE_BACKUP_AND_ENVIRONMENTS.md).",
        );
      }
    }

    if (process.env.RENDER !== "true") {
      const poolerHost = extractPoolerHost(
        process.env.DATABASE_URL,
        process.env.DIRECT_URL,
      );
      if (poolerHost) {
        console.log(`[DNS] Resolving database host ${poolerHost} to IPv4...`);
        let ips: string[] = [];
        try {
          ips = await dns.resolve4(poolerHost);
        } catch (dnsErr: any) {
          console.warn(`[DNS] dns.resolve4 failed (${dnsErr?.code || dnsErr?.message}), falling back to dns.lookup...`);
          try {
            const res = await dns.lookup(poolerHost, { family: 4, all: true });
            ips = res.map((r) => r.address);
          } catch (lookupErr: any) {
            console.error(`[DNS] dns.lookup also failed:`, lookupErr);
          }
        }

        if (ips && ips.length > 0) {
          const preferredIp = ips.includes("51.21.189.77") ? "51.21.189.77" : ips[0];

          console.log(`[DNS] Success: mapped DATABASE_URL and DIRECT_URL to ${preferredIp}`);
          if (process.env.DATABASE_URL && process.env.DATABASE_URL.includes(poolerHost)) {
            try {
              const parsedDbUrl = new URL(
                process.env.DATABASE_URL.replace(poolerHost, preferredIp),
              );
              if (!parsedDbUrl.searchParams.has("connect_timeout")) {
                parsedDbUrl.searchParams.set("connect_timeout", "30");
              }
              if (!parsedDbUrl.searchParams.has("pool_timeout")) {
                parsedDbUrl.searchParams.set("pool_timeout", "30");
              }
              process.env.DATABASE_URL = parsedDbUrl.toString();
            } catch {
              process.env.DATABASE_URL = process.env.DATABASE_URL.replace(
                poolerHost,
                preferredIp,
              );
            }
          }
          if (process.env.DIRECT_URL && process.env.DIRECT_URL.includes(poolerHost)) {
            process.env.DIRECT_URL = process.env.DIRECT_URL.replace(poolerHost, preferredIp);
          }
        }
      }
    } else {
      console.log(
        `[DNS] Skipping manual hostname resolution on Render production`,
      );
    }
  } catch (err) {
    console.error(
      "[DNS] Hostname IPv4 resolution failed, falling back to default env URL:",
      err,
    );
  }

  // Dynamically import app and prisma after setting environment variables
  const { app } = await import("./app");
  const { prisma, Prisma } = await import("./lib/database");
  const { installProcessErrorHandlers } = await import(
    "./plugins/error-logger"
  );
  installProcessErrorHandlers(app.log);

  try {
    const port = process.env.PORT ? parseInt(process.env.PORT, 10) : 3001;
    const host = process.env.HOST || "0.0.0.0";
    await app.listen({ port, host });
    console.log(`API running on http://localhost:${port}`);
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }

  // Warm up the database connection pool with bounded retries so transient WAN jitter never kills the HTTP listener
  console.log("Initializing database connection pool...");
  const startDb = Date.now();
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await prisma.$connect();
      console.log(
        `Database connection pool warmed in ${Date.now() - startDb}ms (attempt ${attempt})`,
      );
      break;
    } catch (dbErr) {
      console.warn(
        `[DB] Pool warm-up attempt ${attempt}/3 failed:`,
        dbErr instanceof Error ? dbErr.message : dbErr,
      );
      if (attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
      } else {
        console.warn(
          "[DB] Proceeding with lazy reconnection; keep-alive loop will establish pool when reachable.",
        );
      }
    }
  }

  // Keep-alive ping to prevent the PgBouncer/Supabase pooled connections from closing
  setInterval(async () => {
    try {
      await prisma.$queryRaw(Prisma.sql`SELECT 1`);
    } catch (err) {
      console.error("Database connection keep-alive ping failed:", err);
    }
  }, 50 * 1000).unref();
};

start();
