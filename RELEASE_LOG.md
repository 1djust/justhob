# 🚀 Deployment Log & Rollback Registry

This log tracks production deployment history, build integrity checklist runs, and provides a quick reference for reverting to previous builds for both the Web application, the API backend, and the Flutter mobile app.

---

## 📌 Current Active Deployment Status

| Component | Target URL / Platform | Active Build / Version | Status |
| :--- | :--- | :--- | :--- |
| **API Backend** | `https://propertystack.onrender.com` | Subscription Expiry, Real-Time Sync & Hardening | Active & Validated |
| **Frontend Web** | `https://propertystack.vercel.app` | Main branch deployment | Active & Validated |
| **Mobile Unified App** | Android Signed Release APK | Build v0.3.13+31 (`versionCode 2031`) | Active & Validated |

---

## ↩️ Rollback (Revamp) Procedures

In case of a critical bug or regression in a new release, follow these steps to instantly revert to the previous working build:

### 1. Web & API Backend (Render)
Render stores a complete history of all deployed builds. To revert without writing code:
1. Open the **Render Dashboard**.
2. Click on the target service (`justhob` for API, or `propertystack` for Web).
3. Navigate to the **Events** or **Deploys** tab in the sidebar.
4. Locate the last successful deploy entry prior to the current one.
5. Click the `...` menu next to it and select **"Rollback to this deploy"** (or click **"Redeploy"** on that specific build history card).
6. Render will instantly spin down the broken container and route traffic back to the chosen previous container image.

### 2. Mobile Tenant App (Flutter APK)
Because mobile updates require users to download or install the APK, rollback is handled by redistributing the previous release package:
1. Locate the backup or previous APK stored under the assets server path (`/downloads/estateos-tenant-vXXXX.apk`).
2. Update the version pointer in `property-management-saas/apps/web/public/downloads/version_temp.json` to reference the previous version's filename and download URL.
3. This forces the mobile app client to offer the working rollback version to tenants when they open the app.

---

## 📝 Deployment History Log

*Always document and append new deploys here.*

| Build # | Deployment Date | Branch / Commit Hash | Checklist Status | Operator | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **#1** | June 29, 2026 | `main` (Initial) | ✅ All 8 Passed | Antigravity AI | Base application deployment setup. |
| **#2** | June 29, 2026 | Rotated secrets & CI/CD | ✅ All 8 Passed | Antigravity AI | Integrated secrets rotation script, added GitHub Actions workflow, and rotated live Render api keys. |
| **#3** | June 30, 2026 | Landlord Login Integration | ✅ All 6 Passed | Antigravity AI | Landlord role redirection, dashboard widgets, and 53 integration tests. |
| **#4** | September 27, 2026 | `337eba6` (Priority Dependencies) | ✅ Deployed | User & Antigravity AI | Upgraded priority dependencies, configured pnpm@9 build command on Render, restored Supabase DB pool. |
| **#5** | December 15, 2026 | `main` (`v0.3.10+28` Go-Live) | ✅ All Checks Passed | User & Antigravity AI | Subscription expiry lifecycle & cron, 4-digit PIN quick-unlock, billing & manager settings parity, real-time Socket.IO sync, and signed obfuscated APK `v0.3.10+28` (`versionCode 2028`). |
| **#6** | December 15, 2026 | `main` (OTP Mailer & Cost Guard) | ✅ All Checks Passed | User & Antigravity AI | Routed registration/resend OTPs & password resets through PropertyStack mailer + Vercel SMTP Relay, added orphaned Supabase Auth self-healing, and enabled outbound daily spend & rate-limit cost guards. |
| **#7** | December 20, 2026 | `main` (Console Sub-Path URL Routing) | ✅ All Checks Passed | User & Antigravity AI | Added persistent zero-remount sub-path URL routing across `/dashboard/*`, `/dashboard/settings/*`, and `/super-admin/*` with semantic `<Link>` navigation, legacy email deep-link redirects, and `?next=` login redirect preservation. |
| **#8** | December 24, 2026 | `main` (Server Error Logging, Admin Viewer, Email Alerts & Readiness Probe) | ✅ All Checks Passed | User & Antigravity AI | Upgraded Fastify & Next.js (`instrumentation.ts`) server error logging with sanitized full URL, verified user attribution, and stack traces; added throttled `5xx` server error email alerts to `propertystackapp@gmail.com`; launched dedicated `/super-admin/errors` flight-recorder viewer; added `/health/ready` DB readiness probe for UptimeRobot. |
| **#9** | December 26, 2026 | `main` (`v0.3.11+29` Optional In-App Update) | ✅ All Checks Passed | User & Antigravity AI | Published signed obfuscated ARM64 APK `v0.3.11+29` (`versionCode 2029`, `isMandatory: false`, `[skip-broadcast]`) with clearer offline/service-unavailability messages, structured API error parsing, and WAF-safe mobile crash telemetry wired to `/super-admin/errors`. |
| **#10** | December 26, 2026 | `main` (`v0.3.12+30` In-App APK Updater & PIN/Biometric Hardening) | ✅ All Checks Passed | User & Antigravity AI | Published signed obfuscated ARM64 APK `v0.3.12+30` (`versionCode 2030`, `isMandatory: false`, `[skip-broadcast]`) with full-screen in-app Android APK updater (live progress, SHA-256 verification, FileProvider, Android 11+ cache reuse) and 12 returning-user PIN/biometric auth reliability & security fixes. |
| **#11** | December 26, 2026 | `main` (`v0.3.13+31` Full Dark Mode Overhaul) | ✅ All Checks Passed | User & Antigravity AI | Published signed obfuscated ARM64 APK `v0.3.13+31` (`versionCode 2031`, `isMandatory: false`, `[skip-broadcast]`) with complete 3-phase OLED Brand Navy Dark Mode overhaul across all 22 routes, modals, bottom sheets, dropdowns, date pickers, and system UI chrome, verified with 162/162 passing tests including Light Mode regression checks. |

---

### 🛡️ Pre-flight Checklist Reminder
Before incrementing the build number and deploying to live:
```bash
python3 .agent/scripts/checklist.py . --url https://propertystack.vercel.app
```
Confirm all 8 core and performance checks pass before updating the active deployment configuration.
