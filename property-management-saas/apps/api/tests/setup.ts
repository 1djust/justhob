/**
 * Vitest global setup file.
 * Runs before all test suites.
 *
 * Use this to:
 * - Set environment variables for tests
 * - Initialize mock databases or services
 * - Configure global test utilities
 */

import "dotenv/config";
import dns from "dns/promises";

// Ensure we're in test environment
process.env.NODE_ENV = "test";

// Suppress noisy logs during testing
process.env.LOG_LEVEL = "silent";

// Preserve original URL before IPv4 rewrite so the test safety guard always sees the real host
if (!process.env.__ORIGINAL_DATABASE_URL && process.env.DATABASE_URL) {
  process.env.__ORIGINAL_DATABASE_URL = process.env.DATABASE_URL;
}

// Apply the DNS IPv4 resolution fix only when a Supabase pooler host is configured
const extractPoolerHost = (...urls: Array<string | undefined>): string | null => {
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

const poolerHost = extractPoolerHost(
  process.env.DATABASE_URL,
  process.env.DIRECT_URL,
);
if (poolerHost) {
  try {
    let ips: string[] = [];
    try {
      ips = await dns.resolve4(poolerHost);
    } catch {
      const res = await dns.lookup(poolerHost, { family: 4, all: true });
      ips = res.map((r) => r.address);
    }
    if (ips && ips.length > 0) {
      const preferredIp = ips.includes("51.21.189.77") ? "51.21.189.77" : ips[0];

      if (process.env.DATABASE_URL && process.env.DATABASE_URL.includes(poolerHost)) {
        const parsed = new URL(process.env.DATABASE_URL.replace(poolerHost, preferredIp));
        if (!parsed.searchParams.has("connection_limit")) {
          parsed.searchParams.set("connection_limit", "5");
        }
        if (!parsed.searchParams.has("pool_timeout")) {
          parsed.searchParams.set("pool_timeout", "30");
        }
        if (!parsed.searchParams.has("connect_timeout")) {
          parsed.searchParams.set("connect_timeout", "30");
        }
        process.env.DATABASE_URL = parsed.toString();
      }
      if (process.env.DIRECT_URL && process.env.DIRECT_URL.includes(poolerHost)) {
        process.env.DIRECT_URL = process.env.DIRECT_URL.replace(poolerHost, preferredIp);
      }
    }
  } catch (err) {
    // Ignore or log
  }
}
