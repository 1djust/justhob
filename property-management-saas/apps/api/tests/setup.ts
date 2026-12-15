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

// Apply the DNS IPv4 resolution fix for Supabase pooler
const host = "aws-1-eu-north-1.pooler.supabase.com";
try {
  let ips: string[] = [];
  try {
    ips = await dns.resolve4(host);
  } catch {
    const res = await dns.lookup(host, { family: 4, all: true });
    ips = res.map((r) => r.address);
  }
  if (ips && ips.length > 0) {
    const preferredIp = ips.includes("51.21.189.77") ? "51.21.189.77" : ips[0];

    if (process.env.DATABASE_URL) {
      const parsed = new URL(process.env.DATABASE_URL.replace(host, preferredIp));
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
    if (process.env.DIRECT_URL) {
      process.env.DIRECT_URL = process.env.DIRECT_URL.replace(host, preferredIp);
    }
  }
} catch (err) {
  // Ignore or log
}
