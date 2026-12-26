import { NextResponse } from "next/server";
import { dispatchVercelOpsAlert } from "@/lib/ops-alert";

const MAX_DOCUMENT_BYTES = 15 * 1024 * 1024; // 15 MB

const STRICT_DOCUMENT_CSP =
  "default-src 'none'; script-src 'none'; object-src 'self'; style-src 'none'; frame-ancestors 'self'";

/**
 * Inspects binary magic bytes to determine the true MIME type of an uploaded document.
 * Rejects HTML, SVG, JavaScript, XML, and polyglots to prevent Stored XSS on our origin.
 */
function detectSafeDocumentMime(bytes: Uint8Array): string | null {
  if (bytes.length < 4) return null;

  // PDF: %PDF-
  if (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return "application/pdf";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  // WEBP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  // GIF87a / GIF89a
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return "image/gif";
  }

  return null;
}

/**
 * Same-origin proxy for this project's public Supabase Storage documents so PDFs and
 * images can render inline inside <iframe> modals safely without XSS or SSRF risk.
 */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const targetUrl = searchParams.get("url");

  if (!targetUrl) {
    return NextResponse.json({ error: "Missing url parameter" }, { status: 400 });
  }

  const configuredSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!configuredSupabaseUrl) {
    return NextResponse.json(
      { error: "Document proxy is not configured" },
      { status: 503 },
    );
  }

  let allowedHost: string;
  try {
    allowedHost = new URL(configuredSupabaseUrl).hostname.toLowerCase();
  } catch {
    return NextResponse.json(
      { error: "Document proxy configuration is invalid" },
      { status: 503 },
    );
  }

  // Reject dot-segment traversal BEFORE URL parsing normalizes ".." away
  if (/(?:^|[\\/])\.\.(?:[\\/]|$)|%2e/i.test(targetUrl) || targetUrl.includes("\\")) {
    return NextResponse.json({ error: "URL not allowed" }, { status: 403 });
  }

  let parsed: URL;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return NextResponse.json({ error: "Invalid url" }, { status: 400 });
  }

  let decodedPathname: string;
  try {
    decodedPathname = decodeURIComponent(parsed.pathname);
  } catch {
    return NextResponse.json({ error: "Invalid url path" }, { status: 400 });
  }

  // Security: Pin strictly to our own Supabase project host and uploads bucket (public or signed URLs)
  const isAllowedBucketPath =
    decodedPathname.startsWith("/storage/v1/object/public/uploads/") ||
    decodedPathname.startsWith("/storage/v1/object/sign/uploads/");
  if (
    parsed.protocol !== "https:" ||
    parsed.username ||
    parsed.password ||
    parsed.hostname.toLowerCase() !== allowedHost ||
    !isAllowedBucketPath ||
    decodedPathname.includes("..") ||
    decodedPathname.includes("\\")
  ) {
    return NextResponse.json({ error: "URL not allowed" }, { status: 403 });
  }

  try {
    const upstream = await fetch(parsed.toString(), {
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    if (!upstream.ok) {
      if (
        upstream.status === 402 ||
        upstream.status === 429 ||
        upstream.status === 507 ||
        upstream.status >= 500
      ) {
        const isQuota =
          upstream.status === 402 ||
          upstream.status === 429 ||
          upstream.status === 507;
        void dispatchVercelOpsAlert({
          serviceLabel: "Supabase Object Storage",
          condition: isQuota ? "OUT_OF_CREDIT" : "SERVICE_DOWN",
          summary: `Supabase Storage document fetch failed with HTTP ${upstream.status}.`,
          diagnostic: `GET ${parsed.pathname} -> HTTP ${upstream.status}`,
          remediation: isQuota
            ? "Check Supabase Storage & Egress quota in your Supabase project billing settings."
            : "Check status.supabase.com for Storage API outages.",
          dedupeKey: `docproxy:storage:${upstream.status}`,
        });
        return NextResponse.json(
          {
            error:
              "Document storage is temporarily unavailable right now. Please try again shortly.",
          },
          { status: 503 },
        );
      }
      return NextResponse.json(
        { error: "The requested document could not be retrieved." },
        { status: upstream.status >= 400 && upstream.status < 500 ? upstream.status : 502 },
      );
    }

    const declaredLength = upstream.headers.get("content-length");
    if (declaredLength && Number(declaredLength) > MAX_DOCUMENT_BYTES) {
      return NextResponse.json(
        { error: "Document exceeds maximum allowed size" },
        { status: 413 },
      );
    }

    const buffer = await upstream.arrayBuffer();
    if (buffer.byteLength > MAX_DOCUMENT_BYTES) {
      return NextResponse.json(
        { error: "Document exceeds maximum allowed size" },
        { status: 413 },
      );
    }

    const bytes = new Uint8Array(buffer);
    const verifiedMime = detectSafeDocumentMime(bytes);
    if (!verifiedMime) {
      return NextResponse.json(
        { error: "Unsupported or unsafe document type" },
        { status: 415 },
      );
    }

    return new NextResponse(buffer, {
      status: 200,
      headers: {
        "Content-Type": verifiedMime,
        "Content-Disposition": "inline",
        "Content-Security-Policy": STRICT_DOCUMENT_CSP,
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "SAMEORIGIN",
        "Referrer-Policy": "no-referrer",
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch (err: unknown) {
    void dispatchVercelOpsAlert({
      serviceLabel: "Supabase Object Storage",
      condition: "SERVICE_DOWN",
      summary: "Document proxy timed out or failed connecting to Supabase Storage.",
      diagnostic: err instanceof Error ? err.message : "Upstream storage fetch failed",
      remediation: "Check Supabase Storage reachability and project status.",
      dedupeKey: "docproxy:storage:unreachable",
    });
    return NextResponse.json(
      {
        error:
          "Document storage is temporarily unavailable right now. Please try again shortly.",
      },
      { status: 503 },
    );
  }
}
