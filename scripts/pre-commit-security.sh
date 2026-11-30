#!/usr/bin/env bash
# PropertyStack Pre-Commit Security Hook
# Prevents accidental commits of secrets, .env files, and private keys.

set -e

echo "🛡️  [PropertyStack Shield] Running local pre-commit security checks..."

# 1. Block staged .env files
STAGED_ENV_FILES=$(git diff --cached --name-only | grep -E "(^\.env|\.env\.local|\.env\.production)$" || true)
if [ -n "$STAGED_ENV_FILES" ]; then
  echo "❌ [SECURITY ERROR] Staged .env file detected:"
  echo "$STAGED_ENV_FILES"
  echo "Never commit real environment files with credentials. Remove from staging: git reset HEAD <file>"
  exit 1
fi

# 2. Inspect staged diffs for private keys and live secrets (added lines only)
DIFF_CONTENT=$(git diff --cached -U0 \
  -- ':!scripts/pre-commit-security.sh' \
     ':!.gitleaks.toml' \
     ':!*.lock' \
     ':!pnpm-lock.yaml' \
     ':!package-lock.json' \
     ':!*.md' \
  2>/dev/null || true)

FORBIDDEN_PATTERNS=(
  "-----BEGIN (RSA|EC|OPENSSH|PRIVATE|DSA|PGP) KEY-----"
  "sk_live_[0-9a-zA-Z]{24,}"
  "eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]*role.*service_role"
  "AKIA[0-9A-Z]{16}"
  "(ghp_|github_pat_|gho_|ghs_)[A-Za-z0-9_]{20,}"
  "re_[A-Za-z0-9]{20,}"
  "(postgres|mysql|mongodb)(ql)?://[^:]+:[^@]+@[^\s\"']+"
)

FAILED=0
for pattern in "${FORBIDDEN_PATTERNS[@]}"; do
  if echo "$DIFF_CONTENT" | grep -E '^\+' | grep -v '^\+\+\+' | grep -qE -- "$pattern"; then
    echo "❌ [SECURITY ERROR] Potential high-entropy secret or private key matching '$pattern' detected in staged diff."
    FAILED=1
  fi
done

if [ $FAILED -ne 0 ]; then
  echo "Commit blocked by PropertyStack Security Shield. Please unstage/sanitize sensitive credentials."
  exit 1
fi

echo "✅ [PropertyStack Shield] Pre-commit security verification passed."
exit 0
