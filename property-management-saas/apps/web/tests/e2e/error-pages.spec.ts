import fs from "node:fs";
import path from "node:path";
import { test, expect } from "@playwright/test";

function resolveSupabaseProjectRef(): string {
  const fromEnv = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (fromEnv) {
    try {
      return new URL(fromEnv).hostname.split(".")[0];
    } catch {
      return "local";
    }
  }
  for (const filename of [".env.production", ".env.local"]) {
    const filePath = path.resolve(__dirname, "../..", filename);
    if (!fs.existsSync(filePath)) continue;
    const match = fs
      .readFileSync(filePath, "utf8")
      .match(/^NEXT_PUBLIC_SUPABASE_URL=(.+)$/m);
    if (match?.[1]) {
      try {
        return new URL(match[1].trim().replace(/^["']|["']$/g, "")).hostname.split(".")[0];
      } catch {
        // continue
      }
    }
  }
  return "local";
}

// Public visitor context — zero authenticated session required
test.use({ storageState: { cookies: [], origins: [] } });

test.describe("Production Error Pages & Zero-Leak Hardening", () => {
  test("serves custom illustrated 404 page with HTTP 404, strict headers, no X-Powered-By, theme toggle, and clean navigation", async ({
    page,
  }) => {
    const response = await page.goto("/unmapped-parcel-e2e-verification-404");
    expect(response).not.toBeNull();
    expect(response?.status()).toBe(404);

    const headers = response?.headers() ?? {};
    expect(headers["x-powered-by"]).toBeUndefined();
    expect(headers["x-frame-options"]?.toUpperCase()).toBe("DENY");
    expect(headers["x-content-type-options"]?.toLowerCase()).toBe("nosniff");
    expect(headers["content-security-policy"]).toBeDefined();

    // Custom PropertyStack Illustrated 404 UI assertions
    await expect(
      page.getByRole("img", {
        name: "404 unplugged power cord illustration",
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: /Oops!! This page seems to be on vacation/i,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Back to Home" }),
    ).toBeVisible();

    // Ensure React Query Devtools button is absent in production
    await expect(
      page.locator('button[aria-label*="TanStack" i]'),
    ).toHaveCount(0);

    // Theme toggle works on first click across light & dark tokens
    const html = page.locator("html");
    const hadDarkInitially = await html.evaluate((el) =>
      el.classList.contains("dark"),
    );
    await page.getByRole("button", { name: "Toggle theme" }).click();
    await expect
      .poll(async () =>
        html.evaluate((el) => el.classList.contains("dark")),
      )
      .toBe(!hadDarkInitially);

    // Primary recovery CTA navigates cleanly back to homepage
    await page.getByRole("link", { name: "Back to Home" }).click();
    await expect(page).toHaveURL(/\/$/);
  });

  test("renders custom illustrated 500 error boundary on uncaught runtime fault with zero stack/message/digest leak and full recovery", async ({
    page,
  }) => {
    const loggedPayloads: Array<Record<string, unknown>> = [];

    await page.route("**/api/public/logs", async (route) => {
      try {
        const postData = route.request().postDataJSON() as Record<
          string,
          unknown
        >;
        loggedPayloads.push(postData);
      } catch {
        // Ignore parse issues
      }
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ success: true, id: "e2e-log-1" }),
      });
    });

    const supabaseRef = resolveSupabaseProjectRef();

    // Seed a synthetic authenticated Supabase session in sessionStorage so the
    // auth-gated /t/e2e-fault-probe page fetches the mocked malformed lease record
    // and throws an uncaught TypeError during React render to trip src/app/error.tsx.
    await page.addInitScript((ref) => {
      const expiresAt = Math.floor(Date.now() / 1000) + 3600;
      const fakeSession = JSON.stringify({
        access_token: "e2e-mock-access-token",
        refresh_token: "e2e-mock-refresh-token",
        token_type: "bearer",
        expires_in: 3600,
        expires_at: expiresAt,
        user: { id: "e2e-user-id", aud: "authenticated", email: "e2e@example.com" },
      });
      window.sessionStorage.setItem(`sb-${ref}-auth-token`, fakeSession);
    }, supabaseRef);

    await page.route("**/auth/v1/user", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ id: "e2e-user-id", email: "e2e@example.com" }),
      });
    });

    await page.route("**/api/public/tenants/e2e-fault-probe", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          tenant: {
            name: "E2E Probe",
            leases: [null],
          },
        }),
      });
    });

    await page.goto("/t/e2e-fault-probe");

    // Custom PropertyStack Illustrated 500 UI assertions
    await expect(
      page.getByRole("img", {
        name: "500 unplugged wall socket and server cord illustration",
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Internal Server Error",
      }),
    ).toBeVisible();
    await expect(
      page.getByText(/The server has been deserted for a while/i),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Try Again" }),
    ).toBeVisible();

    // Verify 500 HOME CTA uses full-document navigation href
    const homeLink = page.getByRole("link", { name: /^Home$/i }).last();
    await expect(homeLink).toBeVisible();
    await expect(homeLink).toHaveAttribute("href", "/");

    // Zero stack trace, exception message, or internal details in visitor HTML
    const fullHtml = await page.content();
    expect(fullHtml).not.toContain("TypeError");
    expect(fullHtml).not.toContain("Cannot read properties");
    expect(fullHtml).not.toContain("webpack-internal");
    expect(fullHtml).not.toContain("NEXT_PUBLIC_");

    // Telemetry reported silently in background with sanitized stack
    await expect.poll(() => loggedPayloads.length).toBeGreaterThanOrEqual(1);
    const firstLog = loggedPayloads[0];
    expect(firstLog.source).toBe("web");
    if (typeof firstLog.stack === "string") {
      expect(firstLog.stack).not.toMatch(/\.\.[\\/]/);
    }

    // Clicking HOME performs clean full-document recovery
    await homeLink.click();
    await expect(page).toHaveURL(/\/$/);
  });

  test("gates unauthenticated /t/:id behind Sign In and serves noindex header on /admin/login", async ({
    page,
  }) => {
    const adminRes = await page.goto("/admin/login");
    expect(adminRes?.headers()["x-robots-tag"]).toContain("noindex");

    let publicApiCalled = false;
    await page.route("**/api/public/tenants/**", async (route) => {
      publicApiCalled = true;
      await route.abort();
    });

    await page.goto("/t/unauth-probe");
    await expect(
      page.getByRole("heading", { name: "Sign In Required" }),
    ).toBeVisible();
    expect(publicApiCalled).toBe(false);
  });
});
