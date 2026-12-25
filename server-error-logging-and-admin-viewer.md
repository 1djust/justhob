# Server Error Logging, Admin Error Viewer & Uptime Health Check (`server-error-logging-and-admin-viewer.md`)

## Goal
Capture every server error across the Fastify API and Next.js server with its sanitized full URL, authenticated user identity, and stack trace in `ErrorLog`, send throttled real-time email alerts for `5xx` server errors to `propertystackapp@gmail.com`, expose a single Super Admin page (`/super-admin/errors`) to inspect/filter/manage them, and harden `/health/ready` for external uptime monitoring.

## Tasks
- [x] **Task 1 (User-Aware Server Error Reporter & Fastify Hook Upgrade — `backend-specialist` + `security-auditor`)**:
  - Created `property-management-saas/apps/api/src/lib/error-reporter.ts` to resolve the request user (`request.userId`, cached token, or verified Supabase JWT/session cookie → `{ id, email, name, role }`), preserve full sanitized request URLs (`pathname + redacted query`), scrub secrets from messages/stacks/context, and persist to `prisma.errorLog`.
  - Upgraded `property-management-saas/apps/api/src/plugins/error-logger.ts` so every `5xx` server error is logged once—covering thrown exceptions (`setErrorHandler` / `onError` → `onSend` with `statusCode >= 500`), caught `5xx` route replies (`request.log.error` capture + `onSend` fallback), and process-level `unhandledRejection` / `uncaughtExceptionMonitor` hooks in `src/index.ts`.
- [x] **Task 2 (Next.js Server Error Instrumentation & Log Ingestion — `backend-specialist` + `frontend-specialist`)**:
  - Added authenticated server-to-server ingestion `POST /api/public/logs/server` (verified with `SERVER_LOG_SECRET || CRON_SECRET` in production) and enriched `POST /api/public/logs` in `property-management-saas/apps/api/src/routes/public-logs.ts` with verified user resolution when a Bearer token/session cookie is present.
  - Implemented `property-management-saas/apps/web/src/instrumentation.ts` (`onRequestError`) to report every Next.js RSC/SSR/Route Handler/Server Action crash with full URL, forwarded auth token for user attribution, and WAF-safe stack trace; attached session Bearer token & sanitized query string in `property-management-saas/apps/web/src/lib/logger.ts`.
- [x] **Task 3 (Super Admin Errors API & Deep Uptime `/health/ready` Endpoints — `backend-specialist` + `security-auditor`)**:
  - Upgraded `GET /api/super-admin/errors` and added `DELETE /api/super-admin/errors/:id` in `property-management-saas/apps/api/src/routes/super-admin.ts` to select and sanitize `stack`, batch-enrich user records by `userId` if email/name were missing at crash time, and support `source` + `search` filtering (across message, stack, URL, and user).
  - Added `GET /health/ready` (and `GET /health?deep=1`) in `property-management-saas/apps/api/src/app.ts` with a cached (10s TTL), timeout-bounded `SELECT 1` database check (`200 ok` vs `503 degraded`, zero internal detail leaks) while keeping `GET /health` fast for cold-start liveness, plus added `property-management-saas/apps/web/src/app/api/health/route.ts`.
- [x] **Task 4 (Dedicated Admin Error Viewer Page — `frontend-specialist`)**:
  - Built `property-management-saas/apps/web/src/components/admin/SystemErrorLogs.tsx` and wired it into `AdminDashboard.tsx` (`/super-admin/errors`, plus `/admin/errors` redirect in `next.config.ts`) displaying every error's **HTTP Method + Full URL**, **User (name, email, role or anonymous IP)**, **Stack Trace** (expandable monospace frame viewer + one-click copy report), live API `/health/ready` indicator, search/source/severity filters, and delete action.
- [x] **Task 5 (Automated Tests, Typecheck & Lint — `test-engineer` + `security-auditor`)**:
  - Added Vitest tests in `property-management-saas/apps/api/tests/server-error-logging.test.ts` verifying thrown `500`s, caught `500`s, `4xx` non-pollution, full URL query redaction, authenticated user capture, Next.js `web-server` ingestion, stack trace delivery + secret scrubbing on `GET /api/super-admin/errors`, and `GET /health/ready` `200`/`503` behavior.
  - Verified `tsc --noEmit`, `eslint`, `pnpm build`, and Vitest suites across `apps/api` and `apps/web`.
- [x] **Task 6 (Throttled Server Error Email Alerts to `propertystackapp@gmail.com` — `backend-specialist` + `security-auditor`)**:
  - Extended `recordServerError` in `property-management-saas/apps/api/src/lib/error-reporter.ts` (`dispatchServerErrorEmailAlert`) to email `process.env.ADMIN_EMAIL || "propertystackapp@gmail.com"` via `sendEmail(..., { category: "security_alert" })` whenever a verified server crash (`source === "api" || source === "web-server"`, `level === "error"`) occurs.
  - Enforced 5-minute per-fingerprint deduplication (reporting suppressed duplicate count on next send), 12-alert/hour burst cap, `DailySpendLedger` `email_alert` metering, secret scrubbing (`[REDACTED]`), mail-relay recursion guard, and zero email dispatch on unauthenticated public client logs (`web`/`mobile`).

## Done When
- [x] Every `5xx` server error (thrown or caught in Fastify, process-level, and Next.js server `onRequestError`) is saved with its sanitized full URL, resolved user, and stack trace, and triggers a throttled alert email to `propertystackapp@gmail.com`.
- [x] `/super-admin/errors` (and `/admin/errors`) lets a Super Admin search, filter, and read the URL, user, and full stack trace of every logged error.
- [x] `/health/ready` (API) and `/api/health` (Web) work cleanly for external uptime monitors, and all tests, typechecks, and linters pass.
