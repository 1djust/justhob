---
trigger: always_on
---

# Production Database Migration Gate (MANDATORY)

Whenever `property-management-saas/packages/database/prisma/schema.prisma` is edited, staged, or included in commits being pushed to `main` or `master`:

1. **Load and follow** [SKILL.md](file:///c:/Projects/justhub/.agent/skills/prod-db-migration-gate/SKILL.md) before pushing or finishing the task.
2. **Generate an idempotent, DDL-only `.sql` migration file** under `property-management-saas/packages/database/prisma/migrations/<YYYYMMDD>_<feature>.sql` (using `IF NOT EXISTS` clauses, expand-and-contract safe — zero secrets and zero user data inside `.sql` files).
3. **Test against `propertystack-dev` first** (never run `prisma db push` against production Supabase).
4. **STOP before `git push`** and explicitly ask the user to complete and confirm **both** production checkpoints:
   - **Backup:** Run **GitHub → Actions → Automated Encrypted Database Backup → Run workflow** (label: `pre-migration-<feature>`) and confirm it turned green.
   - **SQL Migration:** Paste & run the `.sql` file in **Production Supabase → SQL Editor** and confirm `Success. No rows returned`.
5. **HARD PROHIBITION:**
   - **Never** run `git push` with `--no-verify` to bypass `.git/hooks/pre-push`.
   - **Never** set `PROD_MIGRATION_CONFIRMED=yes` until the user explicitly confirms in the current conversation that **both** checkpoints above are complete.

**When to skip:** Normal UI, API, or Mobile changes that do **not** modify `schema.prisma` skip this gate completely.
