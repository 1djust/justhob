---
name: prod-db-migration-gate
description: >-
  Compulsory 4-step workflow whenever PropertyStack's Prisma database schema
  (schema.prisma) changes — new table, column, index, or constraint. Ensures
  changes are tested in propertystack-dev, backed up on GitHub Actions, and
  applied to Production Supabase SQL Editor before pushing code to main.
---

# Production Database Migration Gate

Because **`propertystack-dev`** (local sandbox) and **Production Supabase** (live user data) are physically separated, any new table/column/index added in `schema.prisma` must be applied to Production Supabase **before** Render/Vercel deploys code that references it — otherwise live requests fail with `P2022: column does not exist`.

## When to Apply vs. Skip
- **APPLY** whenever `property-management-saas/packages/database/prisma/schema.prisma` is modified (new model, field, enum value, index, or constraint).
- **SKIP** for normal UI, API logic, bug-fix, docs, or mobile changes that do **not** touch `schema.prisma`.

---

## Compulsory 4-Step Procedure

### Step 1 — Build & Test in `propertystack-dev` First
1. Confirm local `.env` files point to **`propertystack-dev`** (`qzcutkfwtcqktijhogjt`), **never** production (`gushvedprjygyauwzvnf`).
2. Update `property-management-saas/packages/database/prisma/schema.prisma`.
3. Create an **idempotent, DDL-only** migration file at:
   `property-management-saas/packages/database/prisma/migrations/<YYYYMMDD>_<feature_slug>.sql`
   - Always use `IF NOT EXISTS` (`ADD COLUMN IF NOT EXISTS`, `CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`) so re-running the script is harmless.
   - **Expand-and-contract rule:** Never `DROP` or `RENAME` an existing production column in the same deploy as code that still reads it. Add the new column first, deploy code that writes/reads it, and only remove the old column in a separate later release.
   - **Security rule:** DDL only — never include passwords, API keys, tokens, or real user data in `.sql` files.
4. Sync the schema to `propertystack-dev` (`prisma db push --skip-generate`) and run `prisma generate` + relevant API/Web/Mobile tests until everything passes locally.

### Step 2 — Mandatory Stop & Prompt User (Before `git push`)
**STOP before running `git push` to `main`/`master`.** Present the user with this exact checklist (filling in the real clickable `.sql` file link and feature label):

```markdown
### Compulsory Production DB Migration Checklist
This change modifies `schema.prisma`. Before I push to `main` (which triggers live Render/Vercel deploys), please complete both steps and reply confirming they succeeded:

1. **Take a fresh Production Backup:**
   - Open **GitHub → Actions → Automated Encrypted Database Backup → Run workflow**
   - Label: `pre-migration-<feature_slug>`
   - Wait for the green checkmark.
2. **Apply the SQL migration in Production Supabase:**
   - Open **Production Supabase (`gushvedprjygyauwzvnf`) → SQL Editor**
   - Paste & run [<YYYYMMDD>_<feature_slug>.sql](file:///c:/Projects/justhub/property-management-saas/packages/database/prisma/migrations/<YYYYMMDD>_<feature_slug>.sql)
   - Confirm: `Success. No rows returned`.

Reply **"both done"** once completed, and I will push to `main`.
```

### Step 3 — Push to `main` Only After Explicit Confirmation
- **Never** use `git push --no-verify`.
- **Never** set `PROD_MIGRATION_CONFIRMED=yes` before the user explicitly confirms both Step 2 items are complete in the current conversation.
- Once confirmed, push safely:
  - **Git Bash:** `PROD_MIGRATION_CONFIRMED=yes git push origin main`
  - **Windows PowerShell:** `$env:PROD_MIGRATION_CONFIRMED='yes'; git push origin main; Remove-Item Env:PROD_MIGRATION_CONFIRMED`

### Step 4 — Post-Push Verification & Rollback Reference
1. Confirm **GitHub Actions → Security Audit & Continuous Integration** passes (`Enforce Production SQL Migration Pairing` + `Backend Tests (Isolated Local Postgres)`).
2. Confirm Render and Vercel deploy cleanly.
3. If an unexpected issue occurs after migrating, follow the decryption and restore runbook in [DATABASE_BACKUP_AND_ENVIRONMENTS.md](file:///c:/Projects/justhub/docs/DATABASE_BACKUP_AND_ENVIRONMENTS.md).

---

## Mechanical Enforcement
- **Local hook:** `scripts/pre-push-migration-gate.sh` installed at `.git/hooks/pre-push` blocks pushes to `main`/`master` that modify `schema.prisma` unless a `.sql` migration file is included AND both checkpoints are confirmed.
- **Server-side CI:** `security_ci.yml` verifies every push/PR changing `schema.prisma` also includes a `.sql` file under `property-management-saas/packages/database/prisma/migrations/`.
