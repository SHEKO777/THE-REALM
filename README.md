# The Realm — Phase 0

## Required software (Windows)
1. Node.js LTS 20+ (`node --version`) — you have 24.21.0, OK.
2. Git (`git --version`).
3. PostgreSQL 17 **or** Docker Desktop — YOU ARE MISSING THIS. Pick one:
   - Option A (no Docker): `winget install PostgreSQL.17` then create db/user per `.env.example`.
   - Option B: `winget install Docker.DockerDesktop` (requires WSL2 + reboot), then `docker compose up -d`.
4. VS Code (optional): `winget install Microsoft.VisualStudioCode`.

## Setup
```powershell
cp .env.example .env   # PowerShell: Copy-Item .env.example .env
npm install
npm run prisma:generate
# with DB up:
docker compose up -d        # Option B only
npm run prisma:migrate -- --name phase-0  # no models yet, creates baseline if DB reachable
```

## Run
```powershell
npm run dev          # server :3001 + web :5173 concurrently
# or separately:
npm run dev:server
npm run dev:web
```
Open http://localhost:5173 → shows `/api/health` status.
Direct: http://localhost:3001/api/health

## Test
```powershell
npm test             # vitest run, uses apps/server/.env.test -> the_realm_test
```

### Test database (Phase 3.1)
- Dev DB `the_realm` (from `.env`) and test DB `the_realm_test` (from `apps/server/.env.test`, gitignored) are separate.
- `tests/setup.ts` forces Vitest onto `the_realm_test`; `cleanDb` refuses any other database.
- First-time setup (URL derived from `.env` with only the db name changed, password never printed):
```powershell
psql -U realm -h localhost -d postgres -c "CREATE DATABASE the_realm_test OWNER realm;"
$env:DATABASE_URL = "<dev-DATABASE_URL-with-the_realm_test>"; npx prisma migrate deploy; Remove-Item Env:DATABASE_URL
```

## Definition of Done
- `npm run dev` starts both; `/api/health` returns `{success:true,data:{status:"ok",db:"up"|"down",time}}`.
- `db:"up"` requires reachable Postgres. `db:"down"` means server works but DB is not configured.
- First test passes.

## Common errors
- `P1001 Can't reach database`: Postgres not running / wrong DATABASE_URL → start container or fix `.env`.
- `EADDRINUSE :3001/:5173`: port busy → stop other dev server.
- Arabic/spaces in path: quote paths; we use workspace-relative paths so no action needed.
- Node 24 + Prisma 6.6: if `prisma generate` fails, run `npm ls prisma` and upgrade `@prisma/client` + `prisma` together.
