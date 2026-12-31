# AGENTS.md — PropertyStack Workspace

## Project Overview

This is a Turbo monorepo workspace at `C:\Users\USER\Desktop\PropertyStack`. Key projects:

- `property-management-saas/` — Main monorepo (API + Web workspaces)
- `propertystack_mobile/` — Flutter mobile app
- `.agents/skills/` — Documentation/reference skills for agents

## Development Environment (Native Windows)

> **NOTE**: All development runs natively on Windows. Flutter SDK is at `C:\src\flutter`.

## Quick Start
For detailed instructions on setting up and running the project, refer to the [DEVELOPMENT.md](file:///c:/Projects/justhub/DEVELOPMENT.md) guide.

### Starting the Servers
1. **Web & API Backend**:
   ```bash
   pnpm --prefix property-management-saas dev
   ```
2. **Mobile App**:
   ```bash
   cd propertystack_mobile
   flutter run
   ```

## Build, Lint, Test Commands

### Root (Turbo)
```bash
# All commands run from property-management-saas/ unless noted
cd property-management-saas

pnpm build          # Build all workspaces
pnpm dev            # Start all dev servers
pnpm lint           # Lint all workspaces
pnpm format         # Format all workspaces
```

### API (`apps/api/)` — Fastify + TypeScript
```bash
pnpm --filter api dev         # pnpm --filter api dev --filter api lint
pnpm --filter api build       # Build (tsc)
pnpm --filter api start        # Production start
pnpm --filter api typecheck    # TypeScript type checking
```

### Web (`apps/web/)` — Next.js 16 + Tailwind CSS
```bash
pnpm --filter web dev         # pnpm --filter web dev --filter web lint
pnpm --filter web build       # Build
pnpm --filter web start        # Production start
pnpm --filter web lint         # Lint (Next.js lint)
```

## Code Style

### TypeScript
- **Strict mode is enabled** in both `apps/web/tsconfig.json` and `apps/api/tsconfig.json`
- No `any` types — use `unknown` and narrow properly
- Explicit return types on public functions
- No non-null assertions (`!`) unless absolutely necessary

### Imports
- Use path alias `@/*` (configured in both apps)
  - `import { foo } from '@/lib/foo'` instead of relative paths
- Order: external → internal → relative
- No barrel re-exports that cause circular deps

### Naming
- **Files**: kebab-case (`user-service.ts`) or feature folders
- **Types/Interfaces**: PascalCase (`UserProfile`, `ApiResponse<T>`)
- **Variables/functions**: camelCase (`getUserById`, `isLoading`)
- **Constants**: SCREAMING_SNAKE_CASE
- **Boolean variables**: prefix with `is`, `has`, `should`, `can` (`isLoading`, `hasPermission`)

### Error Handling
- Never swallow errors silently — log or re-throw
- Use typed errors where possible
- API routes: return appropriate HTTP status codes with structured error bodies

### Async
- Use `async/await` over raw Promises
- Always handle rejected promises (try/catch or `.catch()`)
- No `void` async functions without error handling

## Framework Conventions

### Fastify (API)
- Plugins for route organization
- Typed request/reply with JSON Schema or TypeBox
- Decorators for DI-style patterns

### Next.js 16 (Web)
- App Router conventions (`app/` directory)
- Server Components by default, `'use client'` when needed
- `next-themes` for dark mode support
- Server actions for mutations

### Tailwind CSS
- Use Tailwind v4 utility classes
- No arbitrary values unless absolutely needed
- CSS custom properties for theme values

### Database (Supabase / Turso)
- Use migrations for schema changes
- Row Level Security (RLS) on all tables
- Typed clients via generated types

## General Guidelines

### Database & Test Safety (MANDATORY)
- **Never run live-DB integration tests or `ALLOW_LIVE_DB_TESTS=true` against production Supabase** without explicit user confirmation.
- **Never use unguarded `deleteMany`/`updateMany` in test cleanup (`afterAll`)** — always guard every ID and array (`if (id)` / `.filter(Boolean)` + `if (ids.length > 0)`), because Prisma ignores `undefined` filter values and deletes all rows.
- `apps/api/src/lib/database.ts` enforces a fail-closed test safety guard (`NODE_ENV === "test"`): remote/non-local DB URLs are blocked unless `ALLOW_LIVE_DB_TESTS=true`, and unfiltered `deleteMany`/`updateMany` are blocked unconditionally in test mode.
- `apps/api/src/lib/supabase.ts` enforces the same fail-closed test safety guard (`NODE_ENV === "test"`) via a guarded `fetch` wrapper on `supabaseAdmin` and `createSupabaseAuthClient()`: remote/hosted Supabase Auth, Storage, and PostgREST calls are blocked unless `ALLOW_LIVE_DB_TESTS=true`.
- CI backend tests in `.github/workflows/security_ci.yml` run strictly against an ephemeral `postgres:17-alpine` service container with zero production credentials.
- Automated encrypted daily + on-demand backups are defined in `.github/workflows/db-backup.yml` (see [docs/DATABASE_BACKUP_AND_ENVIRONMENTS.md](file:///c:/Projects/justhub/docs/DATABASE_BACKUP_AND_ENVIRONMENTS.md) for activation, decryption, restore, and dev/prod separation steps).
- **Mandatory Production DB Migration Gate:** Whenever `schema.prisma` changes, follow `.agent/rules/prod-db-migration-gate.md` and `.agent/skills/prod-db-migration-gate/SKILL.md` (enforced locally by `scripts/pre-push-migration-gate.sh` at `.git/hooks/pre-push` and server-side in `.github/workflows/security_ci.yml`). Never push with `--no-verify` or set `PROD_MIGRATION_CONFIRMED=yes` without explicit user confirmation.
- **Recommended:** Keep a separate Dev/Staging Supabase project (free 2nd project) in local `.env` files, and store the production Supabase credentials strictly in Render, Vercel, and GitHub backup secrets.

- **Always run `typecheck` and `lint` before finishing any task**
- If a command fails, do not mask the failure — surface the error
- Keep functions small and single-purpose
- No commented-out code in final submissions
- Write tests for business logic; skip for trivial wrappers
