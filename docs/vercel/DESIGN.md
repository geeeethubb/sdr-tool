# Vercel + Turso design (lead decisions, phase 2 — after the pilot pass ships)

Inputs: research-research_docs.md, research-research_spike.md (spike folder scratchpad/vercel/spike with libsql-compat.cjs, alias.cjs, repo-compat.ts, bench.ts), research-research_inventory.md.
User decisions: Turso; shared-password sign-in; Vercel Pro; start fresh (no import of ./data).

## 1. Database driver
- Add `libsql@0.5.29` (pin exactly) and `@libsql/linux-x64-gnu@0.5.29` in optionalDependencies (lockfile from Windows must contain it). Keep better-sqlite3 (local default, fast tests, scripts' readonly backups).
- `src/lib/db/index.ts` selects the driver:
  - `TURSO_DATABASE_URL` set → libsql REMOTE mode (`new Database(url, { authToken: TURSO_AUTH_TOKEN })`), wrapped. No WAL/busy_timeout pragmas (unsupported on Turso). `SDR_DB_MODE=replica` optional later (not default).
  - else `SDR_DB_DRIVER=libsql` → libsql local file, wrapped (used to run the whole test suite on libsql in the gate).
  - else better-sqlite3 local file (unchanged default). On Vercel without Turso: default path `/tmp/sdr.sqlite` (never mkdir under /var/task), plus a visible "Storage is temporary" warning.
- Port the spike's wrapper to TypeScript (`src/lib/db/libsqlCompat.ts`): savepoint-nesting transactions with .deferred/.immediate/.exclusive and promise-return guard; positional-only binding (throw a TypeError on a lone object/null/Buffer/Date/boolean instead of a native panic; convert booleans/Dates are NOT silently coerced — throw); strip `_metadata`/`duration`; `db.name` = path/URL; `get()` on non-reader statements throws like better-sqlite3; `pluck`/`pragma simple` handled or unused.
- Convert every named-parameter call site (`@name` with an object argument) to positional `?` (runs.ts finishRun, repo.ts ×5, saved/load.ts ×3, discovery.ts persistSavedSearch …) so remote mode can never silently bind NULLs. Add a test that greps src for object-bound named params (none allowed).
- Single-null-arg site `calls/queue.ts activeBlockFor(...).get(campaignId ?? null)`: keep working through the wrapper (positional array).
- Foreign keys: remote mode cannot rely on `PRAGMA foreign_keys` (connection closes per statement). Audit every DELETE that relies on ON DELETE CASCADE and add explicit child deletes inside the same transaction (keep the FK schema). Test with foreign_keys OFF to prove no orphan rows.
- Migrations: run the migration loop inside one `BEGIN IMMEDIATE` that re-reads `schema_migrations` (two cold instances must not both apply). Keep transactions short; log statement count/duration for revalidation and corpus load; the first-start corpus load may be large → measure (on libsql local) and consider chunking.
- `db.name` keys (server.ts, runner.ts, runs.ts): keep working with the wrapper.

## 2. Background research runs on Vercel
- `startRun`: `const p = runInProcess(db, id); try { after(p) } catch {}` (after() throws outside a request → tests/scripts unaffected). Same for the batch runner promise.
- `export const maxDuration = 800` on every route/page that can start runs: api/research, api/discover, api/batch/launch, api/batch (GET resumes), api/workspace (GET resumes), api/runs/[id]/retry, api/briefs/[id]/select-site, api/cron/runs.
- Run budget on Vercel: `runTimeoutMs()` ≤ 700 s (soft deadline earlier) when VERCEL is set, unless SDR_RUN_TIMEOUT_MS overrides; document.
- Leases on Vercel: no pid liveness (pids are per instance); rely on `lease_until` (shorter: ~3 min, renewed every 30 s) and atomic claims (conditional UPDATE + changes). Keep pid logic locally.
- `GET /api/cron/runs` (vercel.json crons every minute, `Authorization: Bearer ${CRON_SECRET}` required; 401 otherwise; excluded from the password gate) → resumes orphaned/stale runs and the batch runner. Overlap-safe because claims are atomic. `ORPHANED_QUEUED_MS` ~90 s on Vercel.
- Per-process maps (`__sdrRunTasks`, `__sdrBatchRunners`, `__sdrWorkspaceReady`) stay as per-instance optimizations; correctness must come from DB claims.

## 3. Sign-in (shared password)
- `SDR_PASSWORD` (required on Vercel), `SDR_SESSION_SECRET` optional (else derived from the password with HMAC so rotating the password logs everyone out).
- `src/proxy.ts` (Next 16; Node runtime): cookie `sdr_session` = `exp.hmac`; invalid → `/api/*` 401 JSON `{error, code:"unauthorized"}`, pages → redirect `/login?next=<path>` (only same-site relative `next`). Matcher excludes `_next/static`, `_next/image`, `icon.svg`, `logo*.svg`, `/login`, `/api/auth/*`, `/api/cron/*`.
- `/login` page (Formic styling, one password field, error text, rate-limit friendly delay), `POST /api/auth/login` (constant-time compare, sets httpOnly Secure SameSite=Lax cookie, 30-day expiry), `POST /api/auth/logout` + a "Sign out" item in the header menu.
- Re-verify the session in `handle()` for every API route (defence in depth) when a password is configured.
- No password configured: local (no VERCEL) → open as today; on Vercel → fail closed: every page shows a "Setup needed" page listing the env vars; APIs return 503 `setup_required`.
- Client `api()` → on 401 redirect to `/login?next=current`.
- Harness: test servers run without SDR_PASSWORD (local mode) → unchanged; add e2e coverage that sets SDR_PASSWORD and checks login/logout/401/redirect/cron auth.

## 4. Hosts and config
- `http.ts allowedHostnames()` also allows `VERCEL_URL`, `VERCEL_BRANCH_URL`, `VERCEL_PROJECT_PRODUCTION_URL` (hostnames, no scheme). Update the 403 message ("This workbench only answers on its configured hosts").
- `next.config.ts`: `serverExternalPackages: ["better-sqlite3","libsql","exceljs"]`, `outputFileTracingIncludes` for `node_modules/@libsql/linux-x64-gnu/**`.
- `vercel.json`: `{ "regions": ["iad1"], "crons": [{ "path": "/api/cron/runs", "schedule": "* * * * *" }] }`.
- User-facing setup text that says ".env.local / restart the app" → environment-aware wording (Vercel: "Project → Settings → Environment Variables, then redeploy").
- CRM import body cap: Vercel limits request bodies to 4.5 MB → cap uploads at 4 MB on Vercel with a clear message.
- `SDR_ALLOW_CLOCK_OVERRIDE` must be ignored when VERCEL is set.
- Docs: `docs/DEPLOY_VERCEL.md` (Turso db create in aws-us-east-1, token, env vars per environment, separate Preview DB, password, CRON_SECRET, redeploy, verification), SETUP.md and .env.example updated.

## 5. Verification
- Full Vitest suite on better-sqlite3 AND with SDR_DB_DRIVER=libsql (Windows EPERM cleanup tolerated only for temp test files).
- Wrapper unit tests (nesting/savepoints, binding errors, metadata stripping, get() on writer).
- No-object-named-params grep test; FK-off orphan test.
- Auth tests (proxy unit, login/logout routes, handle() re-check, fail-closed on Vercel without password, cron secret).
- e2e/acceptance suites unchanged on local; plus an auth e2e run with SDR_PASSWORD set.
- `next build` locally; after push, confirm GitHub commit status "Vercel=success" and that https://sdr-tool-iota.vercel.app responds (setup page or login).
- Remote Turso behaviour cannot be tested locally (no libSQL server on this machine): list in the morning report what the user must verify after setting TURSO_* (first load, a call save, a research run, cron resume).
