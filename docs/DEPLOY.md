# THE REALM — Deployment & Operations (Phase 15)

Local-first game. No public deployment performed; no paid services used.

## Prerequisites
- Node.js 20–24, npm 10+, Git, PostgreSQL 17 (local service, database `the_realm`, role `realm`).
- No Docker, Redis, or external services required.

## Environment
Copy `.env.example` to `.env` and set:
- `DATABASE_URL` — dev database (never the test database).
- `SESSION_SECRET` — 64+ hex chars, unique per environment. Generate:
  `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
- `COOKIE_SECURE=true` in production (HTTPS only).
- Never commit `.env`, `.env.test`, or any secret. Never print `DATABASE_URL`.

## Database
```powershell
# Apply migrations (additive only; never reset dev data)
npx prisma migrate deploy
npx prisma generate
# Seed the world once (idempotent; skips when world exists)
npx tsx apps/server/src/scripts/seed-world.ts
# First admin (arguments only; nothing hardcoded)
npx tsx apps/server/src/scripts/create-admin.ts <email> <password>
```

## Run locally
```powershell
npm install
npm run dev            # server :3001 + web :5173
npm test               # server suite (uses the_realm_test ONLY)
npm run build --workspace=@the-realm/web  # production frontend
```

## Backups & recovery
```powershell
# Nightly backup (Windows Task Scheduler)
pg_dump -U realm -h localhost -Fc the_realm > realm-%DATE%.dump
# Restore to a NEW database first, verify, then swap
pg_restore -U realm -h localhost -d the_realm_restore realm-backup.dump
```
Recovery order: restore dump → `prisma migrate deploy` (no-op if current) → verify counts → restart server. Test restores; never restore over the live DB without a fresh backup.

## Logging & monitoring
- Fastify request logs (JSON) to stdout; battle/boss workers log resolutions/spawns.
- Audit sources of truth: `GameEventLog` (gameplay), `AdminAuditLog` (admin actions).
- Health: `GET /api/health` reports `{status, db, time}` for uptime checks.

## Production checklist (before any public deploy)
1. Unique `SESSION_SECRET`, `COOKIE_SECURE=true`, HTTPS everywhere, single-domain frontend+backend (cookie requirement).
2. Postgres: strong `realm` password, least-privilege role (no SUPERUSER/CREATEDB), automated `pg_dump`, tested restore.
3. `NODE_ENV=production`, `npm ci`, `prisma migrate deploy`, seed script once.
4. Rate-limit tuning reviewed for public traffic; Socket.IO sticky sessions if multi-instance (currently single-instance cron + in-memory throttle).
5. Logs shipped to persistent storage; error alerting on 5xx rate.

## Known limitations
- `npm audit` (2026-10-09): 3 high-severity advisories, all inside the Prisma CLI
  dev toolchain (`deepmerge-ts` via `@prisma/config`); production runtime
  (Fastify, `@prisma/client`, argon2) is clean. Deliberately not auto-fixed to
  avoid toolchain churn; re-audit before any public deploy.
- Single-instance design: in-memory login throttle and node-cron workers assume one server. Multi-instance needs Redis (throttle) and leader election (cron) — architecture reserves these seams.
- Rankings computed live per request (fine at current scale; materialize beyond ~10k players).
- Chat has no profanity filter or moderation tools beyond admin player lookup.
- No WAF, DDoS protection, or uptime SLO — out of scope for local-first.
