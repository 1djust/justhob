import type { NextConfig } from "next";

const isProd = process.env.NODE_ENV === "production";

function extractOrigin(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  try {
    return new URL(rawUrl).origin;
  } catch {
    return null;
  }
}

const configuredApiOrigin = extractOrigin(process.env.NEXT_PUBLIC_API_URL);
const configuredWsOrigin = configuredApiOrigin
  ? configuredApiOrigin.replace(/^http/i, "ws")
  : null;

const connectSources = [
  "'self'",
  "https://*.supabase.co",
  "wss://*.supabase.co",
  "https://propertystack.onrender.com",
  "wss://propertystack.onrender.com",
  ...(configuredApiOrigin ? [configuredApiOrigin] : []),
  ...(configuredWsOrigin ? [configuredWsOrigin] : []),
  ...(!isProd
    ? [
        "http://localhost:3001",
        "ws://localhost:3001",
        "http://127.0.0.1:3001",
        "ws://127.0.0.1:3001",
        "http://localhost:3002",
        "ws://localhost:3002",
        "http://127.0.0.1:3002",
        "ws://127.0.0.1:3002",
      ]
    : []),
].join(" ");

const scriptSources = isProd
  ? "'self' 'unsafe-inline'"
  : "'self' 'unsafe-eval' 'unsafe-inline'";

const cspHeader = [
  "default-src 'self'",
  `script-src ${scriptSources}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "img-src 'self' data: blob: https://*.supabase.co https://*.supabase.in https://images.unsplash.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  `connect-src ${connectSources}`,
  "worker-src 'self' blob:",
  "frame-src 'self' blob:",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "base-uri 'self'",
  ...(isProd ? ["upgrade-insecure-requests"] : []),
].join("; ");

const securityHeaders = [
  {
    key: "Content-Security-Policy",
    value: cspHeader,
  },
  {
    key: "X-DNS-Prefetch-Control",
    value: "on",
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  {
    key: "X-Frame-Options",
    value: "DENY",
  },
  {
    key: "X-Content-Type-Options",
    value: "nosniff",
  },
  {
    key: "Referrer-Policy",
    value: "strict-origin-when-cross-origin",
  },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=()",
  },
  {
    key: "Cross-Origin-Opener-Policy",
    value: "same-origin",
  },
  {
    key: "Cross-Origin-Resource-Policy",
    value: "same-origin",
  },
  {
    key: "X-Permitted-Cross-Domain-Policies",
    value: "none",
  },
];

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  productionBrowserSourceMaps: false,
  async redirects() {
    return [
      {
        source: "/landlord/tenants",
        destination: "/dashboard/tenants",
        permanent: false,
      },
      {
        source: "/settings/notifications",
        destination: "/dashboard/settings",
        permanent: false,
      },
      {
        source: "/settings",
        destination: "/dashboard/settings",
        permanent: false,
      },
      {
        source: "/admin/errors",
        destination: "/super-admin/errors",
        permanent: false,
      },
    ];
  },
  async headers() {
    return [
      {
        source: "/((?!api/documents/proxy).*)",
        headers: securityHeaders,
      },
      {
        source: "/admin/:path*",
        headers: [
          {
            key: "X-Robots-Tag",
            value: "noindex, nofollow, noarchive",
          },
        ],
      },
      {
        source: "/super-admin/:path*",
        headers: [
          {
            key: "X-Robots-Tag",
            value: "noindex, nofollow, noarchive",
          },
        ],
      },
      {
        source: "/api/documents/proxy",
        headers: [
          {
            key: "X-Frame-Options",
            value: "SAMEORIGIN",
          },
          {
            key: "Content-Security-Policy",
            value: "default-src 'none'; script-src 'none'; object-src 'self'; style-src 'none'; frame-ancestors 'self'",
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "Referrer-Policy",
            value: "no-referrer",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
