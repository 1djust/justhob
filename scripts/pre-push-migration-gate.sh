#!/usr/bin/env bash
# PropertyStack Pre-Push Hook: Production Database Migration Gate
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
# Blocks pushes to main/master that modify schema.prisma unless:
#   1. At least one .sql migration file under migrations/ is included.
#   2. Both Production Backup (db-backup.yml) and Production SQL Editor
#      execution are explicitly confirmed.
#
# Normal pushes that do NOT touch schema.prisma exit 0 silently.
# Security: Never reads .env, never connects to any DB, never uses eval.

set -euo pipefail

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BOLD='\033[1m'
NC='\033[0m'

ZERO_SHA="0000000000000000000000000000000000000000"
SCHEMA_PATH="property-management-saas/packages/database/prisma/schema.prisma"
MIGRATION_REGEX='^property-management-saas/packages/database/prisma/migrations/.*\.sql$'

is_yes() {
    local val="${1:-}"
    val="${val%$'\r'}"
    case "$val" in
        y|Y|yes|YES|Yes) return 0 ;;
        *) return 1 ;;
    esac
}

enforce_migration_gate() {
    local changed_files="$1"
    local context_label="${2:-push to main/master}"

    if [ -z "$changed_files" ]; then
        return 0
    fi

    if ! printf '%s\n' "$changed_files" | grep -Fxq -- "$SCHEMA_PATH"; then
        return 0
    fi

    local sql_files
    sql_files="$(printf '%s\n' "$changed_files" | grep -E -- "$MIGRATION_REGEX" || true)"

    if [ -z "$sql_files" ]; then
        echo -e "${RED}${BOLD}⛔ BLOCKED: schema.prisma changed in ${context_label} without a .sql migration file!${NC}" >&2
        echo -e "${RED}   Expected at least one file matching:${NC}" >&2
        echo -e "${RED}   → property-management-saas/packages/database/prisma/migrations/<YYYYMMDD>_<feature>.sql${NC}" >&2
        echo -e "${YELLOW}   Create an idempotent DDL-only SQL migration (IF NOT EXISTS), test it in propertystack-dev, and include it in your commit.${NC}" >&2
        return 1
    fi

    echo -e "${YELLOW}${BOLD}🛡️  Production DB Migration Gate triggered (${context_label})${NC}"
    echo -e "${YELLOW}   Schema change: ${SCHEMA_PATH}${NC}"
    echo -e "${YELLOW}   SQL migration file(s):${NC}"
    while IFS= read -r sql_file; do
        [ -n "$sql_file" ] && echo -e "   → ${sql_file}"
    done <<< "$sql_files"

    if [ "${PROD_MIGRATION_CONFIRMED:-}" = "yes" ]; then
        echo -e "${GREEN}✅ Production DB migration gate confirmed (PROD_MIGRATION_CONFIRMED=yes). Proceeding.${NC}"
        return 0
    fi

    if [ -t 1 ] && [ -r /dev/tty ]; then
        echo ""
        echo -e "${BOLD}Confirm both steps BEFORE pushing to production:${NC}"
        local ans_backup=""
        local ans_sql=""
        printf "  1) Have you run a fresh Production Backup in GitHub Actions (db-backup.yml)? [y/N]: "
        read -r ans_backup < /dev/tty || ans_backup=""
        ans_backup="${ans_backup%$'\r'}"
        if ! is_yes "$ans_backup"; then
            echo -e "${RED}⛔ Push aborted: run db-backup.yml first so you have a fresh rollback snapshot.${NC}" >&2
            return 1
        fi
        printf "  2) Have you executed the SQL migration(s) in Production Supabase SQL Editor (\"Success. No rows returned\")? [y/N]: "
        read -r ans_sql < /dev/tty || ans_sql=""
        ans_sql="${ans_sql%$'\r'}"
        if ! is_yes "$ans_sql"; then
            echo -e "${RED}⛔ Push aborted: apply the SQL migration(s) in Production Supabase before deploying code.${NC}" >&2
            return 1
        fi
        echo -e "${GREEN}✅ Both production migration checkpoints confirmed. Proceeding with push.${NC}"
        return 0
    fi

    echo -e "${RED}${BOLD}⛔ BLOCKED: Non-interactive push requires explicit confirmation of both steps:${NC}" >&2
    echo -e "${RED}   1) Run GitHub → Actions → Automated Encrypted Database Backup → Run workflow${NC}" >&2
    echo -e "${RED}   2) Paste & run the SQL migration(s) above in Production Supabase → SQL Editor${NC}" >&2
    echo -e "${YELLOW}   After BOTH succeed, re-run with: PROD_MIGRATION_CONFIRMED=yes git push origin main${NC}" >&2
    return 1
}

# Read-only self-test modes (never push or mutate git state)
if [ "${1:-}" = "--check-range" ]; then
    RANGE="${2:-}"
    if [ -z "$RANGE" ]; then
        echo "Usage: $0 --check-range <base>..<head>" >&2
        exit 2
    fi
    CHANGED="$(git diff --name-only "$RANGE")"
    enforce_migration_gate "$CHANGED" "range ${RANGE}"
    exit $?
fi

if [ "${1:-}" = "--check-files" ]; then
    shift
    if [ "$#" -eq 0 ]; then
        echo "Usage: $0 --check-files <path> [<path> ...]" >&2
        exit 2
    fi
    CHANGED="$(printf '%s\n' "$@")"
    enforce_migration_gate "$CHANGED" "file list"
    exit $?
fi

# Standard Git pre-push mode: reads "<local_ref> <local_sha> <remote_ref> <remote_sha>" from stdin
while read -r local_ref local_sha remote_ref remote_sha; do
    local_ref="${local_ref%$'\r'}"
    local_sha="${local_sha%$'\r'}"
    remote_ref="${remote_ref%$'\r'}"
    remote_sha="${remote_sha%$'\r'}"

    if [ -z "${local_ref:-}" ]; then
        continue
    fi

    # Skip branch deletions
    if [ "$local_sha" = "$ZERO_SHA" ]; then
        continue
    fi

    # Enforce only on production branches (main / master)
    case "$remote_ref" in
        refs/heads/main|refs/heads/master)
            ;;
        *)
            continue
            ;;
    esac

    if [ "$remote_sha" != "$ZERO_SHA" ] && git cat-file -e "${remote_sha}^{commit}" 2>/dev/null; then
        CHANGED="$(git diff --name-only "${remote_sha}..${local_sha}")"
    else
        CHANGED="$(git diff-tree --no-commit-id --name-only -r "$local_sha")"
    fi

    enforce_migration_gate "$CHANGED" "push to ${remote_ref}"
done

exit 0
