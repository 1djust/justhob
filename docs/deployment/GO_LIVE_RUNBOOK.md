# PropertyStack Production Go-Live Runbook

Follow these 5 phases in exact order to deploy the hardened PropertyStack stack with zero downtime and fail-closed security.

---

## Phase 1: Backup & Prepare (Before Pushing)

1. **Snapshot Supabase Database:** Take a manual backup / verify PITR is active in the Supabase Dashboard.
2. **Generate Fresh Production Secrets:** Generate distinct 64-character hex secrets for each key (PowerShell):
   ```powershell
   1..4 | ForEach-Object { -join ((1..32) | ForEach-Object { '{0:x2}' -f (Get-Random -Maximum 256) }) }
   ```
   Or in Node.js:
   ```powershell
   node -e "const c=require('crypto'); ['ADMIN_SECURITY_KEY','CRON_SECRET','MAIL_RELAY_SECRET','SUPABASE_WEBHOOK_SECRET'].forEach(k=>console.log(k+'='+c.randomBytes(32).toString('hex')))"
   ```

---

## Phase 2: Database Rollout (Supabase SQL Editor)

1. Open **Supabase Dashboard -> SQL Editor**.
2. Copy and run the entire idempotent script:
   - `property-management-saas/packages/database/prisma/migrations/production_go_live_rollout.sql`
3. Confirm the final query result lists **all 21 tables** with `rls_enabled = true` (including `BankAccountChangeRequest`).

---

## Phase 3: Configure Rotated Secrets Across Platforms

Production now **fails closed** when required secrets are missing. Verify every variable against `.env.example` before pushing:

### Render (API — `property-management-saas/apps/api/.env.example`)
- `DATABASE_URL`, `DIRECT_URL`
- `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`
- `ADMIN_SECURITY_KEY`, `CRON_SECRET`, `MAIL_RELAY_SECRET`, `SUPABASE_WEBHOOK_SECRET`
- `FRONTEND_URL=https://propertystack.vercel.app`
- `MAIL_RELAY_URL=https://propertystack.vercel.app/api/mail/relay`
- `RESEND_API_KEY` (and/or `SMTP_USER`, `SMTP_PASS`)
- `PAYSTACK_SECRET_KEY`, `REMITA_SECRET` (if payment webhooks are active)

### Vercel (Web — `property-management-saas/apps/web/.env.example`)
- `NEXT_PUBLIC_API_URL=https://propertystack.onrender.com`
- `NEXT_PUBLIC_APP_URL=https://propertystack.vercel.app`
- `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `API_URL=https://propertystack.onrender.com`
- `CRON_SECRET` *(must match Render)*
- `MAIL_RELAY_SECRET` *(must match Render)*
- `ADMIN_SECURITY_KEY` *(must match Render)*
- `SMTP_USER`, `SMTP_PASS` *(required for `/api/mail/relay`)*

### GitHub Actions Repository Secrets
- `CRON_SECRET` *(must match Render)*
- `ADMIN_SECURITY_KEY` *(must match Render)*
- `DATABASE_URL`, `DIRECT_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`
- `SMTP_USER`, `SMTP_PASS` *(used by scheduled cron jobs)*

---

## Phase 4: Deploy & Verify

1. **Push `main` to trigger CI + Render + Vercel auto-deploy:**
   ```powershell
   git push origin main
   ```
2. **Wait for green deployments:**
   - GitHub Actions: `Security Audit & Continuous Integration` & `Security Static Analysis Scan`
   - Render API: build + startup logs clean (no missing env warnings)
   - Vercel Web: production build active
3. **Run the automated live security smoke test:**
   ```powershell
   node scripts/verify-production-go-live.mjs
   ```
   Confirm **11/11 checks PASS**.
4. **Manual functional smoke check (5 minutes):**
   - Sign in -> confirm session works -> sign out -> confirm old JWT is rejected.
   - Change password voluntarily -> confirm Current Password is required.
   - Create a test tenant/landlord -> confirm onboarding email is sent and no plaintext password is displayed.
   - Preview a lease PDF -> confirm `/api/documents/proxy` renders inside the modal.

---

## Phase 5: Mobile Release & Rollback Plan

### Hardened Android Release APK
1. Rotate the password on your local `propertystack_mobile/android/app/key.jks` (`keytool -storepasswd` & `-keypasswd`).
2. Create gitignored `propertystack_mobile/android/key.properties`:
   ```properties
   storeFile=key.jks
   storePassword=YOUR_NEW_STRONG_PASSWORD
   keyAlias=key
   keyPassword=YOUR_NEW_STRONG_PASSWORD
   ```
3. Build the obfuscated split-per-abi release APK (keeps `arm64-v8a` `versionCode = 2000 + buildNumber` compatible with existing installs):
   ```powershell
   cd propertystack_mobile
   flutter build apk --release --split-per-abi --obfuscate --split-debug-info=build/app/outputs/symbols
   ```
4. Bump `version` in `propertystack_mobile/pubspec.yaml` (e.g. `0.3.7+25`) and set `latestVersion` / `latestBuildNumber` (`2000 + buildNumber`, e.g. `2025`) in `property-management-saas/apps/web/public/downloads/version.json`, copy `build/app/outputs/flutter-apk/app-arm64-v8a-release.apk` to `public/downloads/propertystack-tenant.apk`, and push (`broadcast-mobile-release.yml` will announce the update).

### Emergency Rollback
- **Vercel (Web):** Dashboard -> Deployments -> select previous healthy deployment -> **Promote to Production**.
- **Render (API):** Dashboard -> Events/Deploys -> select previous healthy deploy -> **Rollback**.
- **Supabase (DB):** All Go-Live SQL changes are strictly additive (`ADD VALUE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, `CREATE TABLE IF NOT EXISTS`) and safe for the previous API version; RLS grants full access to `service_role` used by Prisma/Fastify.
