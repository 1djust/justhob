# Production Debug Hardening & Custom 404 / 500 Pages (`production-error-hardening-and-pages.md`)

## Goal
Guarantee debug mode is off in production with zero stack traces, raw exception codes, framework banners, source maps, or internal settings reaching any visitor, and implement custom **404**, **500**, and **global root-crash 500** pages in PropertyStack's architectural design language.

## Tasks
- [x] **Task 1 (API Zero-Leak Hardening — `security-auditor` + `backend-specialist`)**:
  - Harden `property-management-saas/apps/api/src/app.ts`:
    - Sanitize JSON `SyntaxError` in `addContentTypeParser` to a clean `400 INVALID_JSON` message instead of V8 parser internals.
    - Enforce uniform opaque `500 INTERNAL_SERVER_ERROR` message, code, and `undefined` details whenever `NODE_ENV === "production"` (blocking raw Prisma/Node `err.code` values like `P2021` or `ECONNREFUSED`), normalize `FST_ERR_*` codes so Fastify internals are never fingerprinted, and restrict `details` in production to explicit `AppError` instances.
    - Register `fastify.setNotFoundHandler` so unknown API endpoints return a structured `404 NOT_FOUND` JSON response without echoing raw URLs or Fastify's default route banner.
    - Remove framework, version, and internal port settings (`"Fastify API running on port 3002"`, `"version"`) from `GET /`.
  - Sanitize `property-management-saas/apps/api/src/routes/maintenance.ts` (`POST /:id/ai-triage`) and `property-management-saas/apps/api/src/routes/tenants.ts` (`AUTH_ERR` handlers) so raw upstream/exception `err.message` strings never reach visitors.
- [x] **Task 2 (Web Production Config & Client Logger Hardening — `security-auditor` + `frontend-specialist`)**:
  - Set `poweredByHeader: false` and `productionBrowserSourceMaps: false` in `property-management-saas/apps/web/next.config.ts`.
  - Set `ENV NEXT_TELEMETRY_DISABLED=1` in `property-management-saas/apps/web/Dockerfile` and explicitly gate `<ReactQueryDevtools />` behind `process.env.NODE_ENV === "development"` in `property-management-saas/apps/web/src/components/providers/QueryProvider.tsx`.
  - Harden `property-management-saas/apps/web/src/lib/logger.ts` to route public client error logs through `API_BASE_URL`, normalize bundler relative dot-segments (`../` → `[up]/`) so client stack reports never trigger API path-traversal WAF strikes, and silence fallback `console.error` calls in production so visitor browser consoles remain clean.
- [x] **Task 3 (Custom PropertyStack Illustrated 404, 500 & Global-500 Pages — `frontend-specialist`)**:
  - Build custom inline vector illustrations in `property-management-saas/apps/web/src/components/shared/ErrorIllustrations.tsx` (`NotFoundIllustration` with giant `404` and two characters holding unplugged power cord halves + floating gears/icons; `ServerErrorIllustration` with Cobalt Blue wall power outlet, diagonal cast shadow, `500` numerals, and unplugged 3D plug trailing a sweeping golden-amber cord) styled in PropertyStack's light & dark brand tokens.
  - Build the shared illustrated error shell `property-management-saas/apps/web/src/components/shared/ErrorStateShell.tsx` with clean top recovery navigation, `ThemeToggle`, full-document `<a>` recovery anchors on `500` boundaries vs client `<Link>` transitions on `404`, `prefers-reduced-motion`-safe motion, and strictly zero `error.message`, `error.stack`, `error.digest`, or config rendering.
  - Fix first-click system-theme resolution in `property-management-saas/apps/web/src/components/ThemeToggle.tsx` (`resolvedTheme === "dark"` instead of `theme === "light"`).
  - Implement `property-management-saas/apps/web/src/app/not-found.tsx` (custom 404 page with Home, Dashboard, Back, and quick directory actions).
  - Upgrade `property-management-saas/apps/web/src/app/error.tsx` (custom 500 route boundary with silent telemetry + `Try Again` reset, Home, and Dashboard recovery).
  - Implement `property-management-saas/apps/web/src/app/global-error.tsx` (root-layout crash 500 boundary with self-contained HTML/body tokens and zero information disclosure).
- [x] **Task 4 (Automated Security Tests & Live Browser E2E Validation — `test-engineer` + `security-auditor`)**:
  - Add `property-management-saas/apps/api/tests/production-error-hardening.test.ts` (9 Vitest assertions) verifying production `500` masking (stack, message, Prisma/Node `err.code`, details), malformed JSON `400` masking, `404` non-reflection, `GET /` metadata scrubbing, sanitized client log ingestion on `POST /api/public/logs`, and `X-Powered-By` suppression.
  - Add `property-management-saas/apps/web/tests/e2e/error-pages.spec.ts` and execute live headless Chrome Playwright E2E tests against a built `NODE_ENV=production` Next.js server verifying real HTTP `404`, security headers, zero `X-Powered-By`, first-click light/dark theme toggle, live `500` React render fault boundary, zero DOM stack/message leak, background sanitized telemetry, and full homepage recovery.

## Done When
- [x] Debug mode, devtools, `X-Powered-By`, browser source maps, stack traces, internal error codes, and port/version settings cannot reach a visitor in production.
- [x] Custom 404 (`not-found.tsx`), 500 (`error.tsx`), and root-crash 500 (`global-error.tsx`) pages render in PropertyStack's light & dark architectural design system.
- [x] `typecheck`, `lint`, `vitest`, and `next build` all pass cleanly.
