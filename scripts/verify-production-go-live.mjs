#!/usr/bin/env node
/**
 * PropertyStack Post-Deploy Production Security & Health Smoke Test
 *
 * Usage:
 *   node scripts/verify-production-go-live.mjs
 *   node scripts/verify-production-go-live.mjs --api-url https://propertystack.onrender.com --web-url https://propertystack.vercel.app
 *
 * Exit code 0 = all checks passed; exit code 1 = one or more checks failed.
 */

const args = process.argv.slice(2);

function getArg(flag, fallback) {
  const idx = args.indexOf(flag);
  if (idx !== -1 && args[idx + 1]) return args[idx + 1].replace(/\/+$/, "");
  return fallback;
}

if (args.includes("--help") || args.includes("-h")) {
  console.log(
    "Usage: node scripts/verify-production-go-live.mjs [--api-url URL] [--web-url URL]",
  );
  process.exit(0);
}

const API_URL = getArg("--api-url", "https://propertystack.onrender.com");
const WEB_URL = getArg("--web-url", "https://propertystack.vercel.app");

const ALLOWED_OTA_HOSTS = new Set([
  "propertystack.vercel.app",
  "justhob.vercel.app",
  "github.com",
  "objects.githubusercontent.com",
]);

const results = [];

async function runCheck(name, fn) {
  const start = Date.now();
  try {
    const detail = await fn();
    results.push({ name, passed: true, detail, ms: Date.now() - start });
  } catch (err) {
    results.push({
      name,
      passed: false,
      detail: err instanceof Error ? err.message : String(err),
      ms: Date.now() - start,
    });
  }
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 25_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

console.log("PropertyStack Production Go-Live Verification");
console.log(`  API: ${API_URL}`);
console.log(`  WEB: ${WEB_URL}\n`);

// 1. API Health (allow up to 70s for Render free-tier cold start wakeup)
await runCheck("API /health returns HTTP 200", async () => {
  const res = await fetchWithTimeout(`${API_URL}/health`, {}, 70_000);
  if (res.status !== 200) {
    throw new Error(`Expected 200, got ${res.status}`);
  }
  return `HTTP ${res.status}`;
});

// 2. API Auth Enforcement
await runCheck("API /api/auth/me blocks unauthenticated access (401)", async () => {
  const res = await fetchWithTimeout(`${API_URL}/api/auth/me`);
  if (res.status !== 401) {
    throw new Error(`Expected 401, got ${res.status}`);
  }
  return `HTTP ${res.status}`;
});

// 3. API Cron Fail-Closed & Secret Configured
await runCheck("API /api/cron/reminders has CRON_SECRET configured and blocks unauth (401)", async () => {
  const res = await fetchWithTimeout(`${API_URL}/api/cron/reminders`);
  if (res.status === 503) {
    throw new Error("HTTP 503 — CRON_SECRET is missing on Render!");
  }
  if (![401, 403].includes(res.status)) {
    throw new Error(`Expected 401/403, got ${res.status}`);
  }
  return `HTTP ${res.status} (secret loaded)`;
});

// 4. API Admin Key Fail-Closed & Secret Configured
await runCheck("API /api/admin/verify-key has ADMIN_SECURITY_KEY configured and blocks bad key", async () => {
  const res = await fetchWithTimeout(`${API_URL}/api/admin/verify-key`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ securityKey: "invalid-probe-key" }),
  });
  if (res.status === 503) {
    throw new Error("HTTP 503 — ADMIN_SECURITY_KEY is missing on Render!");
  }
  if (![401, 403].includes(res.status)) {
    throw new Error(`Expected 401/403, got ${res.status}`);
  }
  return `HTTP ${res.status} (secret loaded)`;
});

// 5. API CORS Untrusted Origin Rejection
await runCheck("API CORS rejects untrusted Origin https://evil.example.com", async () => {
  const res = await fetchWithTimeout(`${API_URL}/health`, {
    headers: { Origin: "https://evil.example.com" },
  });
  const acao = res.headers.get("access-control-allow-origin") || "";
  if (acao === "*" || acao.toLowerCase().includes("evil.example.com")) {
    throw new Error(`Unsafe Access-Control-Allow-Origin reflected: "${acao}"`);
  }
  return `ACAO="${acao || "(not reflected)"}"`;
});

// 6. Web Security Headers & Production CSP
await runCheck("Web / serves strict production CSP and security headers", async () => {
  const res = await fetchWithTimeout(`${WEB_URL}/`, { redirect: "manual" });
  const csp = res.headers.get("content-security-policy") || "";
  const hsts = res.headers.get("strict-transport-security") || "";
  const xfo = (res.headers.get("x-frame-options") || "").toUpperCase();
  const xcto = (res.headers.get("x-content-type-options") || "").toLowerCase();

  const problems = [];
  if (!csp) problems.push("Missing Content-Security-Policy");
  if (csp.includes("unsafe-eval")) problems.push("CSP still allows unsafe-eval");
  if (csp.includes("localhost") || csp.includes("127.0.0.1")) {
    problems.push("CSP still allows localhost/127.0.0.1");
  }
  if (!csp.includes("object-src 'none'")) problems.push("CSP missing object-src 'none'");
  if (!csp.includes("frame-ancestors 'none'")) problems.push("CSP missing frame-ancestors 'none'");
  if (!hsts.includes("max-age=")) problems.push("Missing Strict-Transport-Security");
  if (xfo !== "DENY") problems.push(`Expected X-Frame-Options: DENY, got "${xfo}"`);
  if (xcto !== "nosniff") problems.push(`Expected X-Content-Type-Options: nosniff, got "${xcto}"`);

  if (problems.length > 0) {
    throw new Error(problems.join("; "));
  }
  return "CSP, HSTS, XFO=DENY, nosniff verified";
});

// 7. Web Document Proxy Auth & SSRF Block (Untrusted External Host)
await runCheck("Web /api/documents/proxy blocks untrusted external URL", async () => {
  const target = encodeURIComponent("https://evil.example.com/secret.pdf");
  const res = await fetchWithTimeout(`${WEB_URL}/api/documents/proxy?url=${target}`);
  if (![400, 401, 403].includes(res.status)) {
    throw new Error(`Expected 400/401/403, got ${res.status}`);
  }
  return `HTTP ${res.status}`;
});

// 8. Web Document Proxy SSRF Block (Cloud Metadata IP)
await runCheck("Web /api/documents/proxy blocks cloud metadata SSRF IP", async () => {
  const target = encodeURIComponent("http://169.254.169.254/latest/meta-data/");
  const res = await fetchWithTimeout(`${WEB_URL}/api/documents/proxy?url=${target}`);
  if (![400, 401, 403].includes(res.status)) {
    throw new Error(`Expected 400/401/403, got ${res.status}`);
  }
  return `HTTP ${res.status}`;
});

// 9. Web Mail Relay Fail-Closed & Secrets Configured
await runCheck("Web /api/mail/relay has SMTP & relay secret configured and blocks unauth (401)", async () => {
  const res = await fetchWithTimeout(`${WEB_URL}/api/mail/relay`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ to: "probe@example.com", subject: "Probe" }),
  });
  if (res.status === 503) {
    throw new Error("HTTP 503 — SMTP_USER, SMTP_PASS, or MAIL_RELAY_SECRET is missing on Vercel!");
  }
  if (![401, 403].includes(res.status)) {
    throw new Error(`Expected 401/403, got ${res.status}`);
  }
  return `HTTP ${res.status} (secrets loaded)`;
});

// 10. Web Cron Proxy Fail-Closed & Secret Configured
await runCheck("Web /api/cron/reminders has CRON_SECRET configured and blocks unauth (401)", async () => {
  const res = await fetchWithTimeout(`${WEB_URL}/api/cron/reminders`);
  if (res.status === 503) {
    throw new Error("HTTP 503 — CRON_SECRET is missing on Vercel!");
  }
  if (![401, 403].includes(res.status)) {
    throw new Error(`Expected 401/403, got ${res.status}`);
  }
  return `HTTP ${res.status} (secret loaded)`;
});

// 11. Mobile OTA version.json Integrity
await runCheck("Web /downloads/version.json serves valid HTTPS OTA metadata", async () => {
  const res = await fetchWithTimeout(`${WEB_URL}/downloads/version.json`);
  if (res.status !== 200) {
    throw new Error(`Expected 200, got ${res.status}`);
  }
  const data = await res.json();
  const version = data.latestVersion || data.version;
  if (!version || typeof data.latestBuildNumber !== "number") {
    throw new Error("Missing latestVersion or numeric latestBuildNumber");
  }
  const rawUrl = String(data.downloadUrl || "");
  const resolved = rawUrl.startsWith("/")
    ? new URL(rawUrl, WEB_URL)
    : new URL(rawUrl);
  if (resolved.protocol !== "https:" || !ALLOWED_OTA_HOSTS.has(resolved.hostname.toLowerCase())) {
    throw new Error(`Untrusted OTA downloadUrl: ${resolved.href}`);
  }
  return `v${version}+${data.latestBuildNumber} -> ${resolved.host}`;
});

// Summary Table
let failures = 0;
for (const r of results) {
  const badge = r.passed ? "PASS" : "FAIL";
  if (!r.passed) failures++;
  console.log(`[${badge}] ${r.name} (${r.ms}ms) — ${r.detail}`);
}

console.log(
  `\nResult: ${results.length - failures}/${results.length} checks passed.`,
);

if (failures > 0) {
  process.exit(1);
}
