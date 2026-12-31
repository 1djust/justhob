# Database Backup & Environment Isolation Runbook

This guide keeps PropertyStack's **production Supabase database** safe from accidental test wipes and ensures you can recover quickly — even on the **Supabase Free Plan**.

---

## 1. Activate Automated Daily Encrypted Backups (2 Secrets)

The workflow [`.github/workflows/db-backup.yml`](../.github/workflows/db-backup.yml) runs automatically every day at **02:15 UTC (03:15 WAT)** and can also be triggered manually anytime (for example, right before a migration or release).

### Required GitHub Actions Secrets
Go to **GitHub Repo → Settings → Secrets and variables → Actions → New repository secret**:

1. **`BACKUP_ENCRYPTION_KEY`** *(required, minimum 24 characters)*
   - Generate a strong random key:
     - **Bash / Git Bash:**
       ```bash
       openssl rand -base64 32
       ```
     - **Windows PowerShell:**
       ```powershell
       [Convert]::ToBase64String((1..32 | ForEach-Object { Get-Random -Maximum 256 }))
       ```
   - Save this key in **both** GitHub Actions Secrets **and** your password manager (1Password / Bitwarden). **Without this key, encrypted backups cannot be decrypted.**

2. **`BACKUP_DATABASE_URL`** *(strongly recommended)*
   - Copy your **production** Supabase **Session Pooler** connection string (port **`5432`**, IPv4-compatible) from:
     **Supabase Dashboard → Project Settings → Database → Connection string → Session pooler**.
   - If unset, the workflow falls back to `DIRECT_URL`, then `DATABASE_URL` — and automatically rewrites `.pooler.supabase.com:6543` to `:5432` and strips Prisma-only flags (`pgbouncer`, `connection_limit`, `pool_timeout`, `schema`).

### Trigger & Verify Your First Backup
1. Open **GitHub → Actions → Automated Encrypted Database Backup**.
2. Click **Run workflow** (enter label e.g. `initial-baseline`).
3. Confirm all steps succeed:
   - Core tables verified (`User`, `Workspace`, `Property`, `Lease`, `Payment`).
   - AES-256 decryption round-trip SHA-256 check passed.
   - Artifact uploaded with **90-day retention** containing:
     - `propertystack-db-<timestamp>-<label>.tar.gz.enc`
     - `propertystack-db-<timestamp>-<label>.manifest.json`

---

## 2. How to Decrypt, Inspect, and Restore a Backup

> **Safety Rule:** Always test-restore into a **Dev / Staging** database first before touching production.

### Step A — Download & Verify SHA-256
1. Download the backup artifact zip from **GitHub → Actions → Automated Encrypted Database Backup → Artifacts** and extract it.
2. Check the SHA-256 against `encryptedSha256` in `.manifest.json`:
   - **Bash:**
     ```bash
     sha256sum propertystack-db-*.tar.gz.enc
     ```
   - **PowerShell:**
     ```powershell
     Get-FileHash .\propertystack-db-*.tar.gz.enc -Algorithm SHA256
     ```

### Step B — Decrypt & Extract
- **Bash / Git Bash:**
  ```bash
  read -s -p "BACKUP_ENCRYPTION_KEY: " BACKUP_ENCRYPTION_KEY && echo
  export BACKUP_ENCRYPTION_KEY

  openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -md sha256 \
    -pass env:BACKUP_ENCRYPTION_KEY \
    -in propertystack-db-YYYYMMDDTHHMMSSZ-label.tar.gz.enc \
    -out backup.tar.gz

  tar -xzf backup.tar.gz
  ls -lh public.dump auth_users.dump 2>/dev/null || ls -lh public.dump
  ```
- **Windows PowerShell (with Git's `openssl`):**
  ```powershell
  $env:BACKUP_ENCRYPTION_KEY = Read-Host "BACKUP_ENCRYPTION_KEY"
  & "C:\Program Files\Git\usr\bin\openssl.exe" enc -d -aes-256-cbc -pbkdf2 -iter 600000 -md sha256 `
    -pass env:BACKUP_ENCRYPTION_KEY `
    -in .\propertystack-db-YYYYMMDDTHHMMSSZ-label.tar.gz.enc `
    -out .\backup.tar.gz
  tar -xzf .\backup.tar.gz
  ```

### Step C — Inspect Contents Before Restoring
```bash
pg_restore --list public.dump | head -n 40
```

### Step D — Restore Into Target Database (PostgreSQL 17 client)
```bash
pg_restore \
  --dbname="postgresql://USER:PASSWORD@HOST:5432/postgres?sslmode=require" \
  --schema=public \
  --clean \
  --if-exists \
  --no-owner \
  --no-acl \
  public.dump
```
Delete unencrypted `backup.tar.gz`, `public.dump`, and `auth_users.dump` immediately after restoring.

---

## 3. Separate Dev/Test From Production (2nd Free Supabase Project)

Supabase's Free Plan includes **2 free projects**. Using a dedicated dev project gives you matching **Postgres 17 + Supabase Auth + Supabase Storage** at \$0 and removes production credentials from your local machine completely.

1. **Create a new Supabase project** named `propertystack-dev` (same region as production).
2. **Create Storage bucket** named `uploads` (matching production).
3. **Copy the Dev credentials**:
   - Session pooler (`5432`) & transaction pooler (`6543`) connection strings
   - Project URL (`https://<dev-ref>.supabase.co`)
   - Anon key & Service Role key
4. **Push the Prisma schema to Dev**:
   ```powershell
   $env:DATABASE_URL = "<dev-transaction-pooler-url>"
   $env:DIRECT_URL = "<dev-session-pooler-url>"
   pnpm --prefix property-management-saas --filter @property-management/database exec prisma db push
   ```
5. **Switch your local `.env` files to `propertystack-dev`**:
   - `property-management-saas/.env`
   - `property-management-saas/apps/api/.env`
   - `property-management-saas/packages/database/.env`
   - `property-management-saas/apps/web/.env.local`
6. **Keep Production credentials ONLY in**:
   - **Render** (API production env vars)
   - **Vercel** (Web production env vars)
   - **GitHub Actions** (`BACKUP_DATABASE_URL` and scheduled production cron jobs)

When you run the API locally, `apps/api/src/index.ts` prints the target DB and Supabase hostnames at startup and warns loudly if you accidentally point local dev at the production project ref (`gushvedprjygyauwzvnf`).

### Automated CI Isolation
In [`.github/workflows/security_ci.yml`](../.github/workflows/security_ci.yml), the `backend-tests` job runs against an **ephemeral local `postgres:17-alpine` service container** with randomly generated CI secrets — zero access to production Supabase.

---

## 4. Optional Off-Site Mirror (Cloudflare R2 — 10 GB Free)

To store encrypted backups independently of both Supabase and GitHub, create a private Cloudflare R2 bucket and add these 4 optional GitHub Actions secrets. The backup workflow detects them automatically and mirrors every encrypted archive and manifest:

| Secret Name | Example Value |
|---|---|
| `BACKUP_S3_BUCKET` | `propertystack-db-backups` |
| `BACKUP_S3_ENDPOINT` | `https://<account-id>.r2.cloudflarestorage.com` |
| `BACKUP_S3_ACCESS_KEY_ID` | R2 API token Access Key ID |
| `BACKUP_S3_SECRET_ACCESS_KEY` | R2 API token Secret Access Key |

Tip: Set an R2 **Object Lifecycle Rule** to expire objects older than 90 or 180 days automatically.

---

## 5. Compulsory Production DB Migration Gate (4 Layers)

To prevent pushing a `schema.prisma` change to `main` before backing up and migrating Production Supabase, PropertyStack enforces a **schema-only** 4-layer gate (normal UI, API, and Mobile pushes skip it silently):

1. **Always-On AI Rule:** [`.agent/rules/prod-db-migration-gate.md`](../.agent/rules/prod-db-migration-gate.md) — automatically loaded in every Antigravity session.
2. **Dedicated Skill:** [`.agent/skills/prod-db-migration-gate/SKILL.md`](../.agent/skills/prod-db-migration-gate/SKILL.md) — defines the exact 4-step procedure (test in Dev → 1-click backup → run `.sql` in Production Supabase → push to `main`).
3. **Local Git `pre-push` Hook:** [`scripts/pre-push-migration-gate.sh`](../scripts/pre-push-migration-gate.sh) — blocks `git push` to `main`/`master` if `schema.prisma` changed without a `.sql` migration file or without confirming both backup & SQL execution.
   - Re-install on a new computer anytime with:
     ```bash
     cp scripts/pre-push-migration-gate.sh .git/hooks/pre-push && chmod +x .git/hooks/pre-push
     ```
4. **Server-Side CI Check:** `Enforce Production SQL Migration Pairing` inside [`.github/workflows/security_ci.yml`](../.github/workflows/security_ci.yml) — verifies every push/PR touching `schema.prisma` also includes a `.sql` migration file under `property-management-saas/packages/database/prisma/migrations/`.
