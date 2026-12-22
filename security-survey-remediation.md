# Security Survey Remediation (`security-survey-remediation.md`)

## Goal
Fix every safe, non-breaking finding from the attacker-perspective security survey directly in code and tests, and clearly list the dashboard/history/architectural actions that require your explicit execution or approval.

## Code & Config Fixes Applied
- [x] **#1 (Repo Scrub)**: Remove hardcoded Supabase `service_role` JWT, DB URL, and password literals from `scripts/test-seeds/fix-tenants.js` and `scripts/test-seeds/test-notif-fix.ts` (switch to fail-closed `process.env.*`).
- [x] **#3 (`POST /api/public/logs`)**: Add control-character sanitization, production `Origin` allowlist check (when header is present), and global daily anonymous write cap.
- [x] **#4 (`/api/mail/relay` & `mailer.ts`)**: Enforce dedicated `MAIL_RELAY_SECRET` only (drop `ADMIN_SECURITY_KEY` & `CRON_SECRET`), cap body/attachment sizes, validate recipient emails, remove legacy relay fallback URL, and harden IP extraction.
- [x] **#5 (Web Login Email Verification)**: Require `isEmailConfirmed` unconditionally in `POST /api/auth/login` for web and mobile.
- [x] **#6 (Upload Validation)**: Enforce strict extension-to-MIME mapping and random UUID prefixes on uploaded object keys in `apps/api/src/routes/upload.ts`.
- [x] **#7 (Payment Integrity)**: Bound `approvedAmountPaid` to finite `> 0 && <= remainingBalance` on `/pay` and `/review`; reject paying already-`PAID` invoices; ensure `POST /` defaults to `PENDING` and creates a matching `PaymentTransaction` if created as `PAID`.
- [x] **#8 (Resend OTP Enumeration)**: Return uniform generic response on `/api/auth/resend-otp` for missing or already-confirmed accounts (preserving orphaned re-registration flow when password is provided).
- [x] **#10 (Lockout DoS Protection)**: Scope login lockouts per `ip + email` pair plus IP-level brute-force lockout instead of locking the victim's email globally from untrusted IPs.
- [x] **#11 (Helper Scripts & APK Integrity)**: Remove unused `get_token.ts` and `verify_creds.ts`; publish real APK SHA-256 checksum in `version.json` and on `/download`.
- [x] **#12 (Legacy Origins & Remita Defaults)**: Remove hardcoded Remita demo merchant/API key fallbacks and legacy `justhob.vercel.app` origins/fallbacks from CORS, CSRF, Socket.IO, mailer, OTA metadata, owners, super-admin, and registration reminders.
- [x] **#13 (Admin `noindex` & Idle Timeout)**: Add `X-Robots-Tag: noindex, nofollow` for `/admin/:path*` and `/super-admin/:path*`, `robots: noindex` metadata on `/admin/login`, and wrap `/super-admin` in `<IdleTimeoutProvider redirectTo="/admin/login">`.
- [x] **#14 (Gate `/t/[tenantId]`)**: Require an active Supabase session before issuing API fetches from the legacy `/t/[tenantId]` page, showing a clean sign-in prompt when unauthenticated.
- [x] **#15 (Paystack Webhook Minimization)**: Match webhooks strictly on gateway references (`transactionId`/`rrr`, dropping internal `payment.id`) and store only minimal non-PII event metadata in `WebhookEvent.payload`.
- [x] **#16 (`.gitignore` Defense-in-Depth)**: Add `property-management-saas/.gitignore` ignoring `.env*` except `.env.example` / `.env.test.example`.
- [x] **#9 (Persistent `VerifiedAdminToken` Store)**: Added RLS-enabled PostgreSQL table `"VerifiedAdminToken"` (`apps/api/src/lib/admin-token-store.ts`) wired into `middleware.ts` and `admin.ts` so Super Admin 2-hour key verifications survive restarts and share across replicas.
- [x] **#2 (Signed-URL Download Infrastructure — Web & Flutter Complete)**: Added `extractUploadsObjectPath()` (`url-security.ts`), authenticated `GET /api/uploads/signed-url` with workspace/owner checks (`upload.ts`), updated `/api/documents/proxy` to allow pinned `/sign/uploads/` URLs, wired **all** Web viewers via `apps/web/src/lib/signed-asset.ts` (`DocumentSignatureEditorModal`, `TenantsList` docs/downloads/avatars, `ProofViewerModal`, `ReviewPaymentModal`, `LeaseForm`, `WorkspaceSettings`, `AdminDashboard`), and wired Flutter mobile document viewers via `propertystack_mobile/lib/core/utils/signed_asset_url.dart` (`home_screen.dart`, `tenants_screen.dart`).

## Requires Your Manual Action (Not Auto-Executed)
- **#1 Live Secret Rotation & Git History Purge**: Rotate Supabase `service_role` key, DB password, and JWT secret in Supabase/Render/Vercel; ensure `MAIL_RELAY_SECRET` is set identically on Render & Vercel before deploying; run `git filter-repo` if purging history.
- **#2 Flip Supabase `uploads` Bucket to Private**: Once mobile & web viewers finish rolling out to `GET /api/uploads/signed-url`, flip the `uploads` bucket in Supabase Storage to `Private` (`public = false`) and run a backfill converting any remaining direct `<img>`/`<a>` views to signed URLs.
- **#9 Cookie-Only Web Auth**: Move Web & API under a shared parent domain (e.g., `app.yourdomain.com` + `api.yourdomain.com`) before dropping `sessionStorage` tokens, since `SameSite=Strict` cookies cannot be sent cross-site between `.vercel.app` and `.onrender.com`.
- **#10 Multi-Instance Rate-Limit/Lockout Store**: Provision Redis (or Postgres backing) if scaling API horizontally beyond 1 instance.
- **#11 Relocate APK Off Git**: Move `propertystack-tenant.apk` to GitHub Releases or object storage and update `version.json` once verified so live mobile OTA updates aren't interrupted.
