# Vercel + Turso handoff log

Each owner appends one section `## <OWNER> (<round>)`. Never rewrite another owner's section. Spec: docs/vercel/DESIGN.md.

## DRIVER (phase 1)

Scope: DESIGN.md §1 (database driver). Local behaviour is unchanged: with no `TURSO_DATABASE_URL`, no `SDR_DB_DRIVER`, no
`SDR_PASSWORD` and no `VERCEL`, the app opens `./data/sdr.sqlite` (or `SDR_DB_PATH`) with better-sqlite3 exactly as
before, and the `libsql` native module is never loaded (verified on the built server: only better-sqlite3's
`win32-x64.node` is mapped into the process; with `SDR_DB_DRIVER=libsql` only libsql's `index.node` is).

### Files changed

| File | Change |
|---|---|
| `package.json`, `package-lock.json` | `libsql` pinned exactly at `0.5.29` (dependencies); `@libsql/linux-x64-gnu` `0.5.29` in `optionalDependencies` (the lockfile already had `node_modules/@libsql/linux-x64-gnu` 0.5.29 from libsql's own optional deps; pinned as insurance per DESIGN §1). better-sqlite3 kept. New script `test:libsql`. |
| `src/lib/db/libsqlCompat.ts` (new) | TypeScript port of the spike wrapper. Lazy `require("libsql")` (bundlers and Next output tracing see it; it is on Next's built-in server-externals list). Savepoint-nesting `transaction()` with `.default/.deferred/.immediate/.exclusive/.database` and a promise-return guard (rolls back, throws `TypeError("Transaction function cannot return a promise")`). Positional-only binding: values always go to libsql as ONE array (a lone `null` binds NULL); a lone plain object, boolean, Date, Buffer/Uint8Array, nested array or class instance throws a `TypeError` before native code (no panic, nothing coerced; `undefined` binds NULL like better-sqlite3). SQL with `@x`/`:x`/`$x`/`?NNN` is refused at `prepare()` (TypeError). Argument counts are checked against the SQL's `?` count (RangeError "Too few/many parameter values were provided"); multi-statement SQL in `prepare()` throws RangeError like better-sqlite3. `get()/all()/iterate()` on a non-reader throws `TypeError("This statement does not return data. Use run() instead")` (local: native flag; remote: judged from the SQL text, lenient — the native flag is unverified remotely). `_metadata` / `duration` stripped. `db.name` = path as given (like better-sqlite3) or the URL without user info / query / fragment (never the token). `pragma(x, {simple})`, `pluck()`, `raw()` handled; `backup/serialize/function/aggregate/table/loadExtension/unsafeMode/bind/expand` throw a clear error (unused in src). Per-connection statement counters (`stats()` / `resetStats()`). |
| `src/lib/db/index.ts` | Driver selection: `TURSO_DATABASE_URL` → `openRemoteDb(url, TURSO_AUTH_TOKEN)` (wrapper, remote mode, **no** WAL / busy_timeout / foreign_keys pragmas); else `SDR_DB_DRIVER=libsql` → wrapper on the local file (same pragmas as today; libsql opened with a 5 s busy timeout to match better-sqlite3's default); else better-sqlite3 (unchanged). `getDb()` keys its singleton by driver + path (or the remote URL). On Vercel without Turso and without `SDR_DB_PATH`: `/tmp/sdr.sqlite`; never mkdir outside the temp dir on Vercel (clear error instead). Exports `dbDriver()`, `storageMode(): "turso" \| "local" \| "temporary"` (temporary = `VERCEL` set without Turso), `VERCEL_TMP_DB_PATH`, `openRemoteDb`, `dbStats(db)` / `resetDbStats(db)` (null for better-sqlite3). `migrate()`: one CREATE IF NOT EXISTS + one SELECT when up to date; otherwise the whole loop in ONE `BEGIN IMMEDIATE` that re-reads `schema_migrations`. `PRAGMA journal_mode = WAL` retried for up to 5 s on SQLITE_BUSY (a brand-new file opened by two processes at once could fail at once — SQLite does not use the busy timeout for that switch; pre-existing, found by the 4-process test). `DB` type unchanged (better-sqlite3's), so no src call site changed. |
| `src/lib/batch/runs.ts` | `finishRun` UPDATE converted to positional `?` (14 values, commented per column). |
| `src/lib/repo.ts` | `upsertSource` INSERT, `upsertFacility` UPDATE + INSERT, `upsertContact` UPDATE + INSERT converted to positional `?`. |
| `src/lib/research/discovery.ts` | `persistSavedSearch` UPDATE + INSERT converted (one shared, commented value list in column order). |
| `src/lib/saved/load.ts` | Formic reference upsert, saved-records search upsert, saved-records results upsert converted. |
| `src/lib/batch/bootstrap.ts` | `ensureWorkspace`: the startup credibility review now runs as `db.transaction(() => revalidateIfOutdated(...)).immediate()` after a cheap outside check, so the version is re-read under the write lock (the corpus load already re-checked its hash under BEGIN IMMEDIATE; the territory/batch step already did). Remote mode only: logs `[db] saved corpus load: N statements (M prepares) in X ms` and the same for the startup review (DESIGN §1 "log statement count/duration"); local drivers log nothing. |
| `scripts/lib/server.mjs` (env only) | `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` added to `BLANK_BY_DEFAULT` (a test server never reaches a Turso DB from the shell or `.env.local`; blanking moved after the foreign-provider removal because `TURSO_AUTH_TOKEN` matches `*_AUTH_TOKEN`); `SDR_DB_DRIVER` passed through explicitly (`process.env.SDR_DB_DRIVER ?? ""`). |
| `scripts/test-libsql.mjs` (new) | `npm run test:libsql`: runs `vitest run` with `SDR_DB_DRIVER=libsql`, excluding browser suites (detected: a test that imports playwright-core directly or via a local helper — currently the 6 ui/workflow browser/layout suites). Extra args pass through. No new deps. |
| `vitest.config.ts`, `tests/setup/libsql-eperm.ts` (new) | Setup file, a no-op unless `SDR_DB_DRIVER=libsql` on Windows: swallows EPERM/EBUSY only when a test deletes its own temp DB (`os.tmpdir()/…sdr-*…/*.sqlite[-wal\|-shm\|-journal]`, or a temp `sdr-*` folder whose remaining entries are only such files). Everything else rethrows. |

Named-parameter sites converted (11 statements, 4 files): runs.ts `finishRun`; repo.ts ×5 (`upsertSource` insert, `upsertFacility` update/insert, `upsertContact` update/insert); discovery.ts `persistSavedSearch` ×2 (update/insert, one object bound to both); load.ts ×3. A TypeScript-parser scan of all of src finds no other object-bound or named-parameter SQL (`:name`, `$name`, `?NNN` included). `calls/queue.ts activeBlockFor(...).get(campaignId ?? null)` works unchanged through the wrapper (lone null → positional NULL).

Foreign-key audit: the schema has exactly the 17 ON DELETE CASCADE relationships and no SET NULL/SET DEFAULT. Every row-removing statement in src (6 DELETEs; no REPLACE / INSERT OR REPLACE; no UPDATE of a primary key) targets a table no foreign key references (`search_results`, `brief_references`, `review_decisions`, `facility_links`), so **no explicit child deletes were needed** and none were added; the FK schema is untouched. `tests/db-foreign-keys.test.ts` enforces this: a future DELETE/REPLACE on a referenced table fails it until the change deletes the children explicitly in the same transaction and registers itself in `EXPLICIT_CHILD_DELETES`.

### Tests added

- `tests/db-libsql-compat.test.ts` (23): SQL analysis; binding rules (TypeErrors for object/boolean/Date/Buffer/Uint8Array/nested array/class instance, lone null OK); RangeErrors for counts and multi-statement; named SQL refused; get/all/iterate on a writer throw (never executed); `_metadata`/`duration` stripped; pluck/raw/pragma/SqliteError codes; savepoint nesting (inner rollback keeps the outer, outer rollback drops released savepoints, 3 levels, `.immediate/.exclusive` nested), promise guard (top-level and nested), an already-ended transaction; `db.name` / URL redaction (placeholders only); `openDb` with `SDR_DB_DRIVER=libsql` (WAL, foreign_keys, busy_timeout 5000); statement counters.
- `tests/db-no-named-params.test.ts` (2): TypeScript-parser scan of src for `.run/.get/.all/.iterate({...})` and named/numbered parameters in SQL literals, with a self-check sample.
- `tests/db-positional-params.test.ts` (8): every converted statement writes each column from its own value (distinct values per column, read back), including the COALESCE / CASE fill-only-NULL rules on the UPDATE branches, discovery retry (UPDATE branch), `finishRun` via `executeRun` (company + discovery, offline), and the corpus load (references, saved-records search, results). Mutation check: swapping two arguments in `finishRun` (mode/provider) and in the reference upsert (task/limits) makes these tests fail; restored byte-for-byte afterwards.
- `tests/db-foreign-keys.test.ts` (5): schema audit (17 cascades), static audit of row-removing statements, scanner self-check, orphan-detector self-check, and every delete path run with `foreign_keys = OFF` (`writeBriefReferences`, `storeRouteRetype`, `recordReviewDecision`, a stale `facility_links` row removed by the duplicates pass, a record dropped from the corpus, a discovery retry) followed by `PRAGMA foreign_key_check` = no orphans.
- `tests/db-bootstrap-concurrency.test.ts` (5): per driver (better-sqlite3 and libsql), four real processes (`tests/helpers/bootstrap-worker.ts` via `node --import tsx`) bootstrap one fresh file at the same instant behind a file barrier → all exit 0, no UNIQUE / SQLITE_ / `[review]` errors, migrations once each, every table's row count equals a single-connection bootstrap, rules version and corpus hash recorded; and a deterministic race: instance one holds BEGIN IMMEDIATE while instance two's quick check reads "all pending" and blocks → instance two re-reads and applies nothing twice. Mutation check: removing the in-transaction re-read makes this fail on both drivers with `UNIQUE constraint failed: schema_migrations.id`. Plus bootstrap twice on two connections to the same file in one process.
- `tests/db-driver.test.ts` (6): `dbDriver()`, `storageMode()`, `dbPath()` (Vercel `/tmp` default, `SDR_DB_PATH` wins), no folder created outside tmp on Vercel, `getDb()` singleton per driver+path, `appDb()` keyed by `db.name` through the wrapper. Remote mode is selected but never opened (no network).
- `tests/db-harness-env.test.ts` (3): `serverEnv` blanks TURSO_* (placeholders), passes `SDR_DB_DRIVER`, and a scenario can still set them.
- `tests/db-statement-counts.test.ts` (3): the measurements below (print with `$env:SDR_DB_MEASURE=1; npx vitest run tests/db-statement-counts.test.ts --reporter=dot`).
- Helpers: `tests/helpers/sourceScan.ts` (TypeScript-parser literal scan shared by the two audits), `tests/helpers/bootstrap-worker.ts`.

### Results (Windows 11, Node 24, PowerShell)

`data/sdr.sqlite` SHA-256 `6AA94DFD2B6423379D0D0CE9F517497C73F594F0C498961107B51D0984D2F582` before and after every step below.

| Command | Result |
|---|---|
| baseline before any change: `npx vitest run --exclude tests/ui-browser.test.ts --exclude tests/ui-facility-layout.test.ts --exclude tests/ui-research-brief-layout.test.ts --exclude tests/ui-research-edit.test.ts --exclude tests/ui-research-layout.test.ts --exclude tests/workflow-browser.test.ts` | 108 files, 1963 tests passed |
| `npm run typecheck` | clean |
| same non-browser command (default driver, better-sqlite3) | **116 files, 2018 tests passed** |
| `npm run test:libsql` | **116 files, 2018 tests passed** (excludes the same 6 browser suites) |
| `npm run build` (run with `SDR_DB_PATH` pointed at a temp file as a guard; no DB was opened at build) | OK; Turbopack emits `libsql` as a traced external (`.next/node_modules/libsql-<hash>`) |
| `$env:SDR_DB_DRIVER="libsql"; npm run e2e:api` | **256/256 checks passed** (server confirmed running on libsql) |
| `npm run e2e:api` (default driver) | **256/256 checks passed** |

### Measurements (libsql wrapper, local file, fixture workspace)

Fixture: first start, then the fixture-mode first batch (3 company briefs + 3 discovery searches from the offline fixture corpus) and a 12-member campaign. "Statements" = executions + exec() calls (BEGIN/COMMIT/SAVEPOINT included); remote mode may add one describe round trip per prepare (libsql source reading in research-docs.md, unverified), shown as "round trips incl. describe".

| Path | prepares | executions | exec | statements | est. remote @2 ms/statement | round trips incl. describe | est. @2 ms/RT | local ms |
|---|---|---|---|---|---|---|---|---|
| first start: open + migrations | 9 | 9 | 7 | 16 | 32 ms | 25 | 50 ms | 32 |
| first start: ensureWorkspace (territory, batch, corpus load, credibility review) | 917 | 1002 | 14 | 1016 | 2.0 s | 1933 | 3.9 s | 110 |
| — of which the corpus load transaction (one BEGIN IMMEDIATE) | 773 | 771 | 2 | 773 | 1.5 s | 1546 | 3.1 s | 22 |
| — of which the startup credibility review transaction | 135 | 212 | 8 | 220 | 0.4 s | 355 | 0.7 s | 11 |
| later cold start: open + migrations check | 4 | 4 | 1 | 5 | 10 ms | 9 | 18 ms | 4 |
| later cold start: ensureWorkspace (nothing to do) | 11 | 21 | 2 | 23 | 46 ms | 34 | 68 ms | 1 |
| page `/` (redirect check) | 1 | 1 | 0 | 1 | 2 ms | 2 | 4 ms | 0 |
| Research home: GET /api/workspace (resumeBatch + workspaceView) | 55 | 55 | 0 | 55 | 110 ms | 110 | 220 ms | 4 |
| Research home: GET /api/briefs | 1 | 1 | 0 | 1 | 2 ms | 2 | 4 ms | 0 |
| Research home: GET /api/searches | 31 | 31 | 0 | 31 | 62 ms | 62 | 124 ms | 2 |
| Research home: GET /api/batch poll (every 2 s) | 6 | 6 | 0 | 6 | 12 ms | 12 | 24 ms | 0 |
| Saved search: GET /api/searches/[id] (5 results) | 212 | 212 | 0 | 212 | 424 ms | 424 | 848 ms | 18 |
| Facility brief: GET /api/briefs/[id] | 164 | 168 | 0 | 168 | 336 ms | 332 | 664 ms | 16 |
| Calls queue: GET /api/queue (all campaigns) | 322 | 322 | 0 | 322 | 644 ms | 644 | 1.3 s | 27 |
| Calls queue: GET /api/queue?campaignId= | 323 | 323 | 0 | 323 | 646 ms | 646 | 1.3 s | 25 |
| Campaigns list: GET /api/campaigns | 34 | 34 | 0 | 34 | 68 ms | 68 | 136 ms | 3 |
| Facility detail: GET /api/facilities/[id] | 86 | 86 | 0 | 86 | 172 ms | 172 | 344 ms | 7 |

First-start bootstrap time (open + migrations + ensureWorkspace on an empty file), median of 3: better-sqlite3 44 ms, libsql local 57 ms (runs 45/42/44 vs 58/57/56 ms).

Reading the numbers: prepares ≈ executions on every read path (handles are rarely reused), so if remote prepares really cost a describe round trip, a per-connection prepared-statement cache would roughly halve remote latency. The saved search, brief and queue paths are N+1-shaped (per-row queries): ~0.3–1.3 s per request at 2 ms/RT. The first-start corpus load is ~770 statements inside ONE transaction (1.5–3.1 s at 2 ms/RT): under Turso's 5 s interactive-transaction limit at that latency, but with little headroom if latency is higher and another writer is waiting.

### Not done, and why

- No explicit child deletes: the audit found no delete/replace on a referenced table (see above).
- Remote (Turso) mode is not exercised by any test: no libSQL server can run on this machine and there is no Turso access. Unit-tested locally: the remote branches that do not need a server (URL redaction, SQL-text reader judgement, driver/storage selection). The remote constructor, `inTransaction` tracking over Hrana, `BEGIN IMMEDIATE` and multi-statement `exec` inside a transaction remain to be verified on Turso.
- No prepared-statement cache and no chunking of the corpus load. Both would cut remote round trips, but a cached remote statement reused across transaction boundaries (prepared outside BEGIN, run inside it) is unverified on Hrana and could run outside the transaction; chunking would change the loader's all-or-nothing contract. Left for the lead to decide with the numbers above.
- Statement-count logging covers the bootstrap's corpus load and startup review only; `revalidateAfterWrite` (review/revalidate.ts) is not my file.
- Browser suites (6) were not run: they render UI and are excluded from both gate commands.

### Requests to other owners

- CONFIG: `next.config.ts` — add `"libsql"` to `serverExternalPackages` (it is already on Next's built-in list; explicit is clearer) and `outputFileTracingIncludes` for `./node_modules/@libsql/linux-x64-gnu/**/*` (DESIGN §4). For the "Storage is temporary" notice, import `storageMode` from `@/lib/db` in server code only (it reads `process.env`); values `"turso" | "local" | "temporary"`.
- CONFIG / docs: document `SDR_DB_DRIVER=libsql` (local libsql file, used by `npm run test:libsql`), `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN`, and that on Vercel without Turso the database is `/tmp/sdr.sqlite` (temporary). Use placeholders only.
- Everyone writing SQL: positional `?` only (named parameters are refused by the libsql driver and fail `tests/db-no-named-params.test.ts`); a DELETE / REPLACE on a table that a foreign key references must delete its children explicitly in the same transaction (and be registered in `tests/db-foreign-keys.test.ts`).
- AUTH / RUNS owners: nothing required from the driver. `db.name` remains a stable per-database key (path, or redacted URL in remote mode). `scripts/lib/server.mjs` now blanks `TURSO_*` and passes `SDR_DB_DRIVER`; I did not touch `SDR_PASSWORD` handling there.
- Lead: after setting `TURSO_*`, check the function log of the first request for `[db] saved corpus load: … statements … in … ms` (and the startup review line) to see the real remote cost; then decide on the statement cache / chunking.

## CONFIG (phase 2)

Scope: DESIGN.md §4 except the hosts bullet (AUTH) and `vercel.json` (RUNS). Local behaviour is unchanged: with no
`VERCEL` every user-facing string, the `/api/settings/providers` JSON (no new key), the 20 MB import cap and message,
and the clock override are exactly as before (asserted in `tests/vercel-config.test.ts`; all existing tests green).

### Files changed

| File | Change |
|---|---|
| `next.config.ts` | `serverExternalPackages: ["better-sqlite3", "libsql", "exceljs"]`; `outputFileTracingIncludes: { "/**": ["./node_modules/libsql/**/*", "./node_modules/@neon-rs/load/**/*", "./node_modules/@libsql/linux-x64-gnu/**/*"] }` (route-glob keys, project-root file globs, per the bundled `output.md`; Next matches keys with picomatch `{dot, contains}`). |
| `src/lib/hosting.ts` (new) | Pure, import-free helpers usable in client code: `Hosting = "vercel" \| "local"`, `hostingFromEnv(env)` (server callers pass `process.env`; any non-empty `VERCEL` = vercel, like DRIVER), `hostingOf(status)`, the setup wording (`addEnvAction`, `removeSearchOffAction`, `geocoderAction`, `modelOverrideNote`, `fixThenRetryNote`, `rejectedKeyMessage`, `malformedKeyLabel`; local text byte-identical to before, Vercel text "… Vercel → Project → Settings → Environment Variables, then redeploy"), `storageIsTemporary(env)` + `TEMPORARY_STORAGE_NOTICE`, and the import cap (`VERCEL_IMPORT_MAX_BYTES` 4 MB, `LOCAL_IMPORT_MAX_BYTES` 20 MB, `importMaxRequestBytes`, `importTooLargeMessage`, `importSizeError`, `importLeadText`, `importErrorText`). |
| `src/lib/api-types.ts` | `ProviderStatus.hosting?: "vercel" \| "local"` (a name only; present only on Vercel). |
| `src/lib/research/providers.ts` | `getProviderStatus(env)` adds `hosting: "vercel"` only when `VERCEL` is set (local JSON unchanged); the malformed-key label uses the hosting (`MALFORMED_ANTHROPIC_KEY_LABEL` keeps the local text). |
| `src/components/research/liveResearch.ts` | Research line and Settings → Providers rows (missing key, `SEARCH_PROVIDER=none`, model note, "Fix this, … then retry", Apollo, geocoder) follow `ProviderStatus.hosting`. `addEnvAction` re-exported with an optional hosting argument. |
| `src/lib/research/claude.ts`, `src/lib/batch/runs.ts` (RUNS's file: 1 import + the `KIND_MESSAGE.auth` entry turned into a getter), `src/lib/research/discovery.ts` (same for `KIND_TEXT.auth`) | "Anthropic rejected ANTHROPIC_API_KEY — check the key in …" names `.env.local` locally and the Vercel Environment Variables page on Vercel (decided when the error happens; stored setup errors are re-fingerprinted on config change as before). |
| `src/components/shell/StorageNotice.tsx` + `.module.css` (new) | Server component: when `storageIsTemporary(process.env)` (Vercel without `TURSO_DATABASE_URL`) renders a thin amber bar (`--warn` / `--warn-bg`, alert icon `aria-hidden`, `role="note"`) with exactly "Storage is temporary — data on this deployment is lost when the server restarts. Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN." Nothing locally or with Turso. Names only, never values. |
| `src/app/layout.tsx` | `import { StorageNotice }` + `<StorageNotice />` between the header and `#main` (Edit next to AUTH's `signOut` change). |
| `src/app/api/import/preview/route.ts` | Content-Length pre-check uses `importMaxRequestBytes(hosting)` (local: 20 MB + 1 MB as before; Vercel: 4 MB + 64 KB); on Vercel also `file.size > 4 MB` → 413 JSON `{error, code:"too_large"}` before anything is stored. Locally `previewImport` keeps enforcing 20 MB. |
| `src/components/settings/CrmImport.tsx` | Learns the hosting from `GET /api/settings/providers` (one extra GET on Settings). On Vercel: lead line states the 4 MB limit (and is the input's `aria-describedby`), a file over 4 MB shows the message on selection, Preview is disabled, nothing is uploaded; a non-JSON 413 (Vercel's own body limit) reads as the cap message. Locally the rendered output is unchanged. |
| `src/lib/http.ts` (AUTH's file: one condition) | `requestNow`: `SDR_ALLOW_CLOCK_OVERRIDE === "1" && !process.env.VERCEL`. It is the only place in src that reads the variable (a test enforces that). |
| `docs/DEPLOY_VERCEL.md` (new) | Non-expert, step-by-step guide: Turso database in `aws-us-east-1` (dashboard or CLI), token, separate Preview database (or none), secrets and how to generate them, env vars per environment, what not to set (incl. removing `SDR_DB_PATH`), redeploy, sign-in, `ANTHROPIC_API_KEY` only after the password works, verification checklist (sign-in, first load, save a call, research run, cron resumes, cron locked, `[db]` log line), and explanations of the Setup needed page, the Storage notice, Deployment Protection vs cron, the 4 MB import cap, custom domains (`SDR_ALLOWED_HOSTS`), run limits, troubleshooting. |
| `SETUP.md` | Pointer to the guide; sign-in note; `.env.local` vs Vercel redeploy; config table rows for `SDR_DB_PATH` (Vercel default), `SDR_DB_DRIVER`, `SDR_RUN_TIMEOUT_MS` (700 s on Vercel), `SDR_ALLOWED_HOSTS`, `SDR_ALLOW_CLOCK_OVERRIDE`, and a hosting table (`TURSO_*`, `SDR_PASSWORD`, `SDR_SESSION_SECRET`, `CRON_SECRET`); 4 MB note in CRM import; `npm run test:libsql` in Checks. |
| `.env.example` | Every variable in the fixed list with a one-line comment; new ones commented out with empty values or `libsql://your-database-your-org.turso.io`; Vercel system variables named as "set by Vercel". Copying it to `.env.local` behaves as before. |
| `tests/vercel-config.test.ts` (new) | See below. |

`README.md` unchanged: it is the product brief and does not cover deployment.

### Tests added — `tests/vercel-config.test.ts` (25)

Setup text (7): `hostingFromEnv` / `hostingOf`; local strings byte-for-byte as before; Vercel strings name the page and a redeploy, never `.env.local` / restart; `getProviderStatus` adds `hosting` only on Vercel and leaks no value (key, password placeholder, VERCEL_URL); Research line + Settings rows on Vercel; `toProviderError(AuthenticationError)` and `providerErrorText({kind:"auth"})` switch with `VERCEL`; no client file reads `process.env`. Storage notice (4): parity of `storageIsTemporary` with DRIVER's `storageMode() === "temporary"` over 36 env combinations; rendered text equals the notice, `role="note"`, no token value; nothing locally / with Turso / with `SDR_DB_DRIVER=libsql`; layout renders it between header and `#main`, no Node-only import, design tokens only. Import cap (6): constants and messages (local unchanged, Vercel request cap < 4.5 MB); browser pre-check, lead text, Vercel-413 mapping, local SSR render unchanged; route on Vercel (signed in with AUTH's session helpers, placeholder password): > 4 MB → 413 JSON `too_large`, nothing stored; declared Content-Length 5 MB → 413 before reading; 3 MB → 200; locally the same 4 MB+ file → 200 and 22 MB declared → the old 20 MB 413. Clock override (3): honoured locally, ignored with `VERCEL=1`, read only in `src/lib/http.ts`. next.config (2): externals; `/**` includes cover every app route (Next's picomatch options), loader globs match real files, lockfile pins `@libsql/linux-x64-gnu` 0.5.29 linux/x64. Build-time rendering (1): every GET route and DB-reading page is `force-dynamic` or under a `[param]` segment; the static ones (layout, `/research`, `/settings`) never import the data layer. Docs (2): `.env.example` names every variable with placeholders only; `DEPLOY_VERCEL.md` covers the variables and topics; SETUP.md links it.

### Results (Windows 11, PowerShell)

`data/sdr.sqlite` SHA-256 starts `6AA94DFD2B642337` before and after all of the below.

| Command | Result |
|---|---|
| `npx vitest run tests/vercel-config.test.ts` | 25 passed |
| `npm run typecheck` | clean (after RUNS's in-progress test files settled) |
| `npx vitest run --exclude tests/ui-browser.test.ts --exclude tests/ui-facility-layout.test.ts --exclude tests/ui-research-brief-layout.test.ts --exclude tests/ui-research-edit.test.ts --exclude tests/ui-research-layout.test.ts --exclude tests/workflow-browser.test.ts` | **126 files, 2184 tests passed** (includes AUTH/RUNS tests present at the time) |
| the 6 browser suites (`npx vitest run tests/ui-browser.test.ts tests/ui-research-layout.test.ts`, then the other four) | 36 + 43 passed (the layout bundles for the browser harness with the notice in it; no headless Chrome left running) |
| `npm run test:libsql -- tests/vercel-config.test.ts tests/import-routes.test.ts tests/ui-research-citations.test.ts` | 3 files, 61 passed |
| `npm run build` with `SDR_DB_PATH=<fresh temp dir>\sdr.sqlite`, `TURSO_DATABASE_URL=""`, `SDR_DB_DRIVER=""`, no `VERCEL` | exit 0; **the temp dir is still empty** (no DB opened at build). Static: `/_not-found`, `/icon.svg`, `/research`, `/settings`; everything else ƒ. |
| trace check on that build | 62 of 63 `.next/server/**/*.nft.json` contain `node_modules/libsql/LICENSE` and `node_modules/@neon-rs/load/LICENSE` (files nothing else traces), so Turbopack applies the `/**` include; the one without is `middleware.js.nft.json` (the proxy, which never loads the DB). |
| smoke: `next start` via `scripts/lib/server.mjs` with `VERCEL=1`, a placeholder `SDR_PASSWORD`, temp DB (script in the OS temp dir) | `/login` 200 with the notice; sign-in 200; providers 200 with `hosting: "vercel"`; `/calls` 200 with the notice before `#main`; 4 MB+ upload → 413 `too_large` with the Vercel message; 100 KB upload → 200; the password never appears in HTML. Server stopped. |

### Not done, and why

- The Linux binary itself (`@libsql/linux-x64-gnu/index.node`) is not installed on Windows, so its glob matches nothing here; the same include array is proven to apply on this build. Check it in the first Vercel deployment's function files.
- Vercel's own 413 for bodies over 4.5 MB and Deployment Protection's effect on Cron cannot be exercised locally; the UI maps a non-JSON 413 to the cap message, and the guide tells the user to keep Standard Protection and check the cron log.
- Static pages (`/research`, `/settings`) and the layout are prerendered at build time, so their storage notice reflects the build environment — on Vercel the same deployment's variables (changes need a redeploy anyway). I did not make the layout dynamic, to keep local rendering unchanged.
- `storageIsTemporary` restates `storageMode()`'s rule instead of importing `@/lib/db`: that module imports Node built-ins and better-sqlite3, and `tests/browser-harness.ts` bundles the root layout for the browser. A test pins the two together.
- `VERCEL` truthiness: `hostingFromEnv`, `requestNow`, DRIVER's `storageMode`/`dbPath` and RUNS's `onVercel` treat any non-empty value as Vercel; AUTH's `onVercel()` treats `"0"`/`"false"` as not Vercel. Vercel always sets `1`, so no practical difference.
- Docs reconciled against the code of AUTH (proxy, `/setup`, `/login`, `handle()` 401/503, hosts list) and RUNS (`vercel.json`, cron route 401/503, 700 s run limit, 3-min leases, 3 interrupted attempts, `[cron] resumed runs` log) as of this writing; neither had a HANDOFF section yet.

### Requests to other owners

- DRIVER / lead: consider moving `storageMode()` (pure env logic) into a Node-free module re-exported by `src/lib/db/index.ts`, so `StorageNotice` can import it and `storageIsTemporary` can go (the parity test then becomes redundant).
- AUTH / RUNS: if you change user-facing behaviour the guide describes (sign-in page, `/setup`, 503/401 codes, cron auth, run limits), tell CONFIG or update `docs/DEPLOY_VERCEL.md` accordingly. RUNS: `runs.ts` `KIND_MESSAGE.auth` is now a getter (env-aware text); please keep it if you restructure that map.
- Lead: after the first deploy, confirm the function bundle contains `node_modules/@libsql/linux-x64-gnu/index.node`, the cron log shows 200 every minute, and that no "Storage is temporary" bar shows on Production once `TURSO_*` are set.

## AUTH (phase 2)

Scope: DESIGN.md §3 (shared-password sign-in) and the hosts bullet of §4. Local behaviour is unchanged: with no
`SDR_PASSWORD` and no `VERCEL` the proxy and `handle()` let everything through, the header has no Sign out, and
`e2e:api` / `e2e:ui` pass as before.

### Files changed

| File | Change |
|---|---|
| `src/lib/auth/env.ts` (new) | `authMode()`: `open` (no password, no `VERCEL`), `password` (`SDR_PASSWORD` non-empty), `setup_required` (`VERCEL` non-empty, no password: fail closed). `passwordConfigured()`, `onVercel()` (any non-empty `VERCEL`, like the rest of src), `isAuthExemptApiPath()` (`/api/auth/`, `/api/cron/`), the 401/503 messages (names only). No imports at all and `typeof process` guarded: the root layout imports it, and the browser test harness bundles that layout. |
| `src/lib/auth/session.ts` (new) | Cookie `sdr_session` = `<exp>.<sig>` (exp in seconds, 30 days; sig = base64url HMAC-SHA256 over `"sdr_session.v1." + exp`). Signing key: HMAC-SHA256 keyed with `SDR_SESSION_SECRET` over the password when the secret is set, else an HMAC keyed with `SDR_PASSWORD`; so changing the password always signs everyone out (and so does changing the secret). `verifySession` rejects bad format (strict regex, length cap), bad signature (`timingSafeEqual` over 32-byte digests), expired, and an expiry more than 30 days + 5 min ahead. `passwordMatches` = `timingSafeEqual(sha256(input), sha256(password))`. `sanitizeNext` (single leading `/`, not `//` or `/\`, no backslash or control characters, same origin after URL resolution, not `/login` / `/setup`; otherwise `/`). `readCookie`, `hasValidSession`, `wantsSecureCookie` (https, `x-forwarded-proto: https`, or `VERCEL`), cookie attribute builders. No `server-only` marker because `src/lib/http.ts` imports it and ~10 lib modules' tests import http.ts without a shim; no client code imports it. |
| `src/lib/auth/gate.ts` (new) | Pure `gateDecision({pathname, search, cookieHeader, env, nowMs})` → next / redirect / json; `isPublicPath` (mirrors the matcher); `loginLocation` (`/login?next=<sanitised path+query>`). |
| `src/lib/auth/server.ts` (new, `server-only`) | `signedIn()` via `cookies()` for the login page. |
| `src/proxy.ts` (new) | Next 16 proxy (Node runtime) calling `gateDecision`. Pages → 307 `/login?next=…` (Next relativises a same-host Location) or `/setup`; APIs → 401 `{error, code:"unauthorized"}` / 503 `{error, code:"setup_required"}` with `Cache-Control: no-store`. The matcher excludes `_next/static/`, `_next/image`, root `icon.svg`, `logo*.svg`, `favicon.ico`, `robots.txt`, `/login`, `/setup`, `/api/auth/*`, `/api/cron/*`. The build lists "ƒ Proxy (Middleware)". |
| `src/app/api/auth/login/route.ts` (new) | `POST {password, next?}` through `handle()` (host and cross-site checks apply; session check skipped). Wrong password → fixed 500 ms pause, then 401 `invalid_password` (not `unauthorized`, so the form never redirects to itself). Right → `{ok:true, next}` plus the cookie: httpOnly, SameSite=Lax, Path=/, Max-Age 30 days, Secure on https / Vercel. Local without a password → 409 `sign_in_off`; Vercel without a password → 503 `setup_required`. |
| `src/app/api/auth/logout/route.ts` (new) | `POST` → `{ok:true}`, clears the cookie (Max-Age=0); a cross-site call is refused by `handle()`. |
| `src/app/login/page.tsx`, `LoginForm.tsx`, `auth.module.css` (new) | Dynamic server page: sanitises `next`; open mode → redirect to `next`; Vercel without a password → `/setup`; already signed in → `next`. Client form: one labelled password field (autofocus, `current-password`), Enter submits, button disabled while submitting ("Signing in…"), the server's reason in `role="alert"`, field cleared and refocused on failure, `location.replace(next)` on success. Formic tokens only (white card on the warm page, primary burnt-orange button), no hard-coded colours or opacity. |
| `src/app/setup/page.tsx` (new) | Dynamic "Setup needed" page: steps (Settings → Environment Variables, Production plus a separate Preview set, redeploy) and the variables by NAME only (SDR_PASSWORD, SDR_SESSION_SECRET, TURSO_DATABASE_URL + TURSO_AUTH_TOKEN, CRON_SECRET; optional ANTHROPIC_API_KEY, APOLLO_API_KEY). Never reads or shows a value. With a password configured → redirect `/login`. Locally (open) it says sign-in is off. |
| `src/lib/http.ts` | `authFailure(req)`; `handle()` now runs `guardRequest(req) ?? authFailure(req)`: open → nothing; under `/api/auth/` or `/api/cron/` → nothing (RUNS relies on this); Vercel without a password → 503; no valid session → 401. `allowedHostnames()` (now exported) adds the hostnames of `VERCEL_URL`, `VERCEL_BRANCH_URL`, `VERCEL_PROJECT_PRODUCTION_URL` (a stray scheme, port or path is tolerated); `SDR_ALLOWED_HOSTS` unchanged; 403 text "This workbench only answers on its configured hosts." (CONFIG's one-condition `requestNow` change is theirs.) |
| `src/lib/client/api.ts` | On a 401 with code `unauthorized`: `redirectToLogin()` → `/login?next=<current path+query>` (not when already on /login), then throws as before. |
| `src/components/shell/AppHeader.tsx` + `AppHeader.module.css` (new) | `signOut?: boolean` prop: a "Sign out" button after the wide-screen utilities and at the end of the More menu (More's accessible name gains ", Sign out"); POST logout, then `/login`; label "Sign out (try again)" if the call fails. Renders nothing on `/login` and `/setup`. Without the prop the output is identical to before. |
| `src/app/layout.tsx` (shared; 2 small Edits) | `import { passwordConfigured } from "@/lib/auth/env"` and `<AppHeader signOut={passwordConfigured()} />` (a boolean, never the password). |
| `src/components/workflow/guideNav.ts` (not in my list; 3 small Edits) | `APP_ROUTES` gains `/login` and `/setup` (the existing `tests/workflow-nav.test.ts` keeps it equal to the page files and failed without this); `safeFrom` rejects them as "from" places, like `/workflow`. |
| `scripts/e2e-auth.mjs` (new), `package.json` | `npm run e2e:auth` (one script line). |

Every API route already went through `handle()` (none needed the check added by hand); `tests/auth-handle.test.ts` now enforces it for every `src/app/api/**/route.ts` except `cron/` (RUNS's cron route also uses `handle()`).

### Tests added

- `tests/auth-session.test.ts` (52): mode table; sign/verify; 30-day expiry boundary; tamper (flipped signature, moved expiry, swapped signature); 14 malformed values plus non-strings; far-future expiry; password rotation without a secret; with `SDR_SESSION_SECRET` (the secret is really used; rotating the secret or the password signs out); Cookie header parsing; password check (exact, unicode, long, non-string, no password) plus a source check for `timingSafeEqual` over digests; `next=` keeps 5 same-site paths and rejects 22 values (`//evil.com`, `///evil.com`, `/\evil.com`, `\\evil.com`, `https://evil.com`, `javascript:` / `JAVASCRIPT:`, `data:`, tab / newline / CRLF, backslash, `/login`, `/setup`, `/calls/../login`, …); cookie attributes; Secure rules.
- `tests/auth-proxy.test.ts` (14): `gateDecision` over 35 paths × 4 configurations (local / Vercel × password / none) × cookie / no cookie; wrong-password, expired, tampered and garbage cookies; `next=` keeps the query and neutralises `//evil.com`; the matcher, evaluated by Next's own `unstable_doesMiddlewareMatch`, skips exactly the public paths and agrees with `isPublicPath`; `proxy()` responses (pass-through, 307 + Location, 401 / 503 JSON, no-store).
- `tests/auth-handle.test.ts` (10): `handle()` re-check (open: unchanged; password: 401 and the handler never runs; valid session: runs; `/api/auth/*` and `/api/cron/*` exempt, look-alikes not; Vercel without a password: 503 even with a cookie; host / CSRF checks still first); Vercel hosts allowed, other hosts 403 with the new message, nothing added when unset; every API route uses `handle()`.
- `tests/auth-routes.test.ts` (17): wrong password 401 after ≥ 480 ms, no cookie, no password echo; right-password cookie attributes; Secure on https / forwarded https / Vercel; `next` sanitising (8 cases); 409 locally without a password; 503 on Vercel without a password; non-JSON and wrong-type bodies 400; cross-site sign-in and sign-out 403; logout clears; full round trip (sign in → 200 → sign out → 401; a new password invalidates the old cookie).
- `tests/auth-pages.test.ts` (6): header Sign out absent by default, present in both places with `signOut`, never an `<a>`; no header on `/login`, `/setup`; the layout passes `passwordConfigured()` and `env.ts` has no imports; the login form is one labelled password input plus a submit button; `/setup` names every variable and prints none of 6 planted test values.
- `scripts/e2e-auth.mjs` (83 checks). A (password, session secret and CRON_SECRET as random throwaway values): 5 pages → 307 `/login?next=…` (query kept), 3 APIs → 401; `/login` 200 without a header; JS / CSS chunks, `icon.svg`, `logo.svg`, `logo-mark.svg` 200; `/setup` → `/login`; wrong password 401 after ≥ 450 ms, no cookie; cross-site sign-in 403; right-password cookie attributes and format; 4 hostile `next` values → `/`; signed in: 4 pages + 3 APIs 200, Sign out in the header, no secret in HTML; `/login` with a session → `next`; tampered cookie 401; logout clears → 401 / 307 again; `/api/cron/runs` 401 without or with a wrong bearer, 200 with the test CRON_SECRET; real Chrome: `/campaigns?from=e2e` → `/login?next=…`, field focused, keyboard typing + Enter, button disabled while submitting, wrong-password error and re-enabled button, Enter with the right password lands on `/campaigns?from=e2e`, cookie httpOnly + Lax and invisible to `document.cookie`, Sign out → `/login`, cookie gone, `/calls` → `/login`, no page errors; the server log never contains the password or secrets. B (`VERCEL=1`, no password, `VERCEL_URL` set): 5 pages → 307 `/setup`; 2 APIs and a forged cookie → 503 `setup_required`; `/setup` 200, names the variables, shows no value; static 200; login 503; `Host: <VERCEL_URL>` allowed (503 / cron 200), another Host → 403 with the new message.

### Results (Windows 11, Node 24, PowerShell)

`data/sdr.sqlite` SHA-256 `6AA94DFD2B6423379D0D0CE9F517497C73F594F0C498961107B51D0984D2F582` before and after.

| Command | Result |
|---|---|
| `npm run typecheck` | clean (after RUNS's in-progress `tests/vercel-runs.test.ts` typed cleanly; it briefly blocked `next build` too) |
| `npx vitest run tests/auth-session.test.ts tests/auth-proxy.test.ts tests/auth-handle.test.ts tests/auth-routes.test.ts tests/auth-pages.test.ts` | **5 files, 99 tests passed** |
| `npx vitest run --exclude tests/ui-browser.test.ts --exclude tests/ui-facility-layout.test.ts --exclude tests/ui-research-brief-layout.test.ts --exclude tests/ui-research-edit.test.ts --exclude tests/ui-research-layout.test.ts --exclude tests/workflow-browser.test.ts` | **126 files, 2184 tests passed** |
| the 6 browser suites (`npx vitest run tests/ui-browser.test.ts tests/ui-facility-layout.test.ts tests/ui-research-brief-layout.test.ts tests/ui-research-edit.test.ts tests/ui-research-layout.test.ts tests/workflow-browser.test.ts`; they bundle the root layout) | **6 files, 79 tests passed** |
| `npm run build` (with `SDR_DB_PATH` at a temp file as a guard) | OK, "ƒ Proxy (Middleware)", `/login` and `/setup` dynamic |
| `npm run e2e:auth` | **83/83 checks passed** (A 61, B 22) |
| `npm run e2e:api` | **256/256 checks passed** |
| `npm run e2e:ui -- --shots <temp dir>` | **49/49 checks passed** |

### Not done, and why

- No real rate limiter: only the fixed 500 ms pause per failed sign-in (DESIGN's "rate-limit friendly delay"). Parallel guesses are not throttled, and per-instance counters would not hold across Vercel instances. A long random `SDR_PASSWORD` is the real defence; the docs should recommend one.
- Without `SDR_SESSION_SECRET` the signing key derives from the password with HMAC (per spec), so a stolen cookie allows offline password guessing; with the secret set it does not. Recommend setting the secret (the setup page does).
- Static pages (`/research`, `/settings`) are prerendered at build, so their header's Sign out reflects the build's `SDR_PASSWORD`. On Vercel, build and runtime share the variables (changes need a redeploy), so they match; locally they differ only if the password is set after `next build` (as in e2e:auth, whose check uses dynamic pages). The gate itself always runs at request time.
- CSV downloads (`<a download href="/api/...csv">`) after the session expires download the 401 JSON instead of redirecting (they are not `api()` calls). Rare with a 30-day cookie; left as is.
- `startServer` waits for `/api/workspace` < 500; scenario B answers 503 by design, so its start-up waits out the harness's 60 s timeout (see the request below).
- Vercel itself cannot be tested here. After deploy, check that `https://sdr-tool-iota.vercel.app` shows `/setup` without `SDR_PASSWORD` and `/login` with it (cookie `Secure`), and that Cron still gets 200 from `/api/cron/runs`.

### Requests to other owners

- Harness (`scripts/lib/server.mjs`, whoever owns it next): add `SDR_PASSWORD`, `SDR_SESSION_SECRET`, `CRON_SECRET`, `VERCEL`, `VERCEL_ENV`, `VERCEL_URL`, `VERCEL_BRANCH_URL`, `VERCEL_PROJECT_PRODUCTION_URL` to `BLANK_BY_DEFAULT`, so a password or `VERCEL` in the shell or in `.env` / `.env.local` can never gate the `e2e:api` / `e2e:ui` / acceptance servers (e2e:auth already blanks them itself). Optionally add a `ready` option (a status predicate or path) so a fail-closed server does not wait 60 s.
- CONFIG (docs): `docs/DEPLOY_VERCEL.md` / `.env.example` should say that changing `SDR_PASSWORD` signs everyone out (also with `SDR_SESSION_SECRET` set) and changing the secret does too; recommend a long random password and a 32+ byte secret; the cookie lasts 30 days; `/login`, `/setup`, `/api/auth/*` and `/api/cron/*` are the only unauthenticated paths; a custom domain must also go in `SDR_ALLOWED_HOSTS` (the three `VERCEL_*` hosts are automatic). Placeholders only.
- Everyone adding API routes: export every method as `handle(...)` (enforced by `tests/auth-handle.test.ts`); paths under `/api/auth/` or `/api/cron/` skip the session check and must authenticate themselves.
- RUNS: nothing required; `/api/cron/runs` passed through the gate as designed (401 without and 200 with the bearer, on the `VERCEL_URL` host too).

## RUNS (phase 2)

Scope: DESIGN.md §2 (background research runs on Vercel), plus `vercel.json`. Local behaviour is unchanged: every new
rule is gated on `VERCEL` (any non-empty value, like DRIVER's and CONFIG's checks). With it unset, leases stay 10 min
renewed every 60 s with pid liveness, the run budget stays 15 min, the orphaned-queued delay stays 30 s, there is no
interruption cap, the batch runner runs both phases in one go and polls a run another process holds, and nothing is
registered with `after()`.

### Files changed

| File | Change |
|---|---|
| `src/lib/batch/platform.ts` (new) | `onVercel(env)`, `Env` type, `keepAlive(p)`: on Vercel `try { after(p) } catch {}` (next/server; it throws outside a request scope, so tests, scripts and timers are unaffected). `VERCEL_MAX_DURATION_S = 800`, `VERCEL_SAVE_MARGIN_MS = 60 s`, `fitsInInvocation(startedAtMs, runLimitMs)` = elapsed + run limit + 60 s ≤ 800 s. |
| `src/lib/batch/runs.ts` | **Budget:** `runTimeoutMs()` = 700 000 ms on Vercel (`VERCEL_RUN_TIMEOUT_MS`), 15 min locally; `SDR_RUN_TIMEOUT_MS` still overrides in both (above ~740 s a Vercel run has no time left to save). Soft deadline formula unchanged → 560 s on Vercel. **Leases:** `leaseMs()` / `leaseRenewMs()` = 3 min / 30 s on Vercel (10 min / 60 s locally); `orphanedQueuedMs()` = 90 s on Vercel (30 s locally). `isLeaseStale` on Vercel never uses pid liveness: stale only when `lease_until` passed, or this instance claimed the run and has no task for it. **Atomic claims:** new exported `claimRunRow(db, row, at)` = conditional `UPDATE runs … WHERE id = ? AND status = ? AND attempt_count = ? AND lease_until IS ?` (the row exactly as read), checked with `changes === 1`, then closes the interrupted attempt, inserts the new attempt and writes the owner; `claimRun` (still inside `.immediate()`) uses it. `requeueStale` given a row snapshot is conditional the same way (a renewed lease, or a re-claim by another instance, is left alone); given `{id}` only it behaves as before. **Resume cap (Vercel only):** `interruptedStreak()` = 1 + the consecutive earlier attempts that ended with `INTERRUPTED_ERROR`; at `MAX_INTERRUPTED_ATTEMPTS` (3) a stale run ends `failed` with `GAVE_UP_REASON` ("Research was interrupted 3 times in a row before it could finish, so it was not restarted again. Retry this run."), `last_error` "Gave up after 3 interrupted attempts in a row" and audit `gave_up`, on both resume paths (re-queue and direct re-claim). Any finished attempt breaks the streak, so a manual Retry gets a fresh allowance. **after():** `startRun` = `const p = runInProcess(db, id); keepAlive(p)`. **Lost lease (Vercel):** when a renewal finds the attempt no longer owns the run, the research signal is aborted (its results would be "Superseded" anyway). **Late dependents (Vercel):** discovery runs re-queued when a company run finishes start in that invocation only if `fitsInInvocation(claim time)`; otherwise they stay queued and the next cron / page poll starts them after 90 s in a fresh invocation. **Other:** `resumeOrphanedRuns` no longer starts a run whose stale re-queue lost (or was given up), and reports only runs this process actually claimed (the claim is synchronous); `markRunBriefReady`'s UPDATE is conditional on the status it read; `INTERRUPTED_ERROR` exported. CONFIG's `KIND_MESSAGE.auth` getter kept as is. |
| `src/lib/batch/runner.ts` | `ensureRunner` registers the runner promise with `keepAlive`. `runBatch` on Vercel: a phase starts only while a whole run still fits in the invocation (the runner's first phase always starts); it does not start discovery while a company run is held by another instance (that owner's runner, or the next resume, continues in phase order); it stops when only runs held by other instances remain. `driveRun` on Vercel returns instead of polling every second for a run another instance holds. |
| `src/lib/batch/cron.ts` (new) | `checkCronAuth(authorization, env)`: `CRON_SECRET` unset or blank → 503 `setup_required`; missing, malformed or wrong bearer → 401 `unauthorized`; compare = `timingSafeEqual(sha256(token), sha256(secret))` ("Bearer" case-insensitive, surrounding spaces trimmed). `cronResume(db, now)` = `resumeBatch` (reconcile site choices and blocked dependents, restart orphaned ad-hoc runs, re-queue stale batch runs, continue the runner) + counts `{ok, requeued, started, batchRunnerStarted, queued, running}`; logs `[cron] resumed runs: …` only when it started something. Never reads out or logs the secret. |
| `src/app/api/cron/runs/route.ts` (new) | `GET` through `handle()` (host / cross-site check; relies on AUTH's `/api/cron/` session exemption, verified with `SDR_PASSWORD` + `VERCEL` set); auth is checked before `appDb()` is touched; `runtime = "nodejs"`, `dynamic = "force-dynamic"`, `maxDuration = 800`. |
| 7 run routes | Only `export const maxDuration = 800;` plus a one-line comment: `api/research`, `api/discover`, `api/batch/launch`, `api/batch`, `api/workspace`, `api/runs/[id]/retry`, `api/briefs/[id]/select-site`. The `after()` wiring lives in `startRun` / `ensureRunner`, so every path that starts or resumes a run (retry, re-queued dependents, site choice, resume) is covered without route edits. A scan of `src/app` finds no other route / page / layout that starts or resumes runs. `next build` writes `maxDuration: 800` for exactly these 8 functions in `.next/server/functions-config-manifest.json`. |
| `vercel.json` (new) | `{ "regions": ["iad1"], "crons": [{ "path": "/api/cron/runs", "schedule": "* * * * *" }] }` |

Deviation from the brief, on purpose: `after(p)` is only called when `VERCEL` is set. `next start` hands `after()` promises to an internal awaiter that it awaits on shutdown (`node_modules/next/dist/server/next-server.js` `createInternalWaitUntil` → `onServerClose`; `server/lib/start-server.js` awaits `nextServer.close()` on SIGINT/SIGTERM), so registering locally would make Ctrl+C on `npm start` / `npm run dev` hang until in-flight research finished (up to 15 min), which is a local behaviour change. On Vercel, where it matters, the promise is registered; the tests cover both modes and `after()` throwing.

### Tests added

- `tests/vercel-runs.test.ts` (30; research and providers mocked, `next/server` `after` replaced by a recorder). Budget: `runTimeoutMs` local / Vercel / override / invalid; soft deadline 560 s; lease, renew and orphan constants; `fitsInInvocation`; a Vercel run gets `deadlineAt` = start + 560 s and a 3-min lease, a local one 12 min / 10 min. Lease staleness: a dead-pid owner with a valid lease is stale locally but not on Vercel; a live owner is respected in both; an expired or null lease is stale in both; an own claim without a task is stale in both; an executing run is never stale; on Vercel a run held elsewhere is not re-claimed until its lease runs out, then resumed once. Atomic claims: two connections that read the same queued row → exactly one claim, and the loser writes nothing; the same for a stale running row; a stale snapshot never re-queues a run whose owner renewed. Resume cap: 3 interruptions → `failed` + `GAVE_UP_REASON` + audit, not resumed by `resumeBatch`, a manual retry succeeds and starts a new streak; the direct claim path gives up too; a finished attempt breaks the streak; locally there is no cap. `after()`: nothing registered locally; on Vercel `startRun` registers the run task and the batch runner is registered, and awaiting everything registered leaves the batch completed; `after()` throwing breaks nothing. Batch runner on Vercel: it does not poll a company run held elsewhere and keeps discovery queued until that run settles, then the next resume runs each discovery once; phase 2 waits for a fresh invocation when a run no longer fits; locally the whole batch runs in one go; late dependents wait ≥ 90 s for a fresh invocation, early ones start at once. Lost lease: aborted on Vercel, not locally.
- `tests/vercel-cron.test.ts` (8; research mocked, temp DB behind a mocked `appDb`): 503 for an unset or blank `CRON_SECRET`, DB untouched; 401 for 10 missing / malformed / wrong headers, the secret never in the body, DB untouched; 200 with a counts-only body and `no-store`; `checkCronAuth` unit cases; 200 with `SDR_PASSWORD` + `VERCEL` set and no cookie (session-independent), still 401 for a wrong bearer; a foreign `Host` → 403; one call resumes a stale batch run, a stale ad-hoc run, an orphaned queued run and the runner (`requeued 1, started 2, batchRunnerStarted true`), every run executes once and the next call starts nothing; two overlapping calls plus a third → every run executed exactly once, no superseded attempts.
- `tests/vercel-routes.test.ts` (2): the 8 route modules export `maxDuration = 800` (nodejs, force-dynamic); a source scan of `src/app` finds exactly those 8 run-starting files and each has the export (a new run-starting route fails until it adds it).
- `tests/vercel-runs-claims.test.ts` (2): three real processes (`tests/helpers/cron-worker.ts` via `node --import tsx`, `VERCEL=1`, `SEARCH_PROVIDER=fixture`, offline), released by a file barrier, keep calling the cron resume on one temp DB that holds a queued first batch with slot 1 left running by a stopped instance, a stale ad-hoc run and an orphaned queued run. Every run has exactly one executed attempt (plus the interrupted one where expected), each stale run was re-queued by exactly one process, the ad-hoc runs were claimed once in total, and there are no superseded attempts. Also: the real `next/server` `after()` outside a request scope is ignored (`keepAlive` → false, the run completes). The multi-process test is skipped under `SDR_DB_DRIVER=libsql` (see Requests).
- Helpers: `tests/helpers/vercel-runs.ts` (temp files, row fixtures, `interruptedClaim`, `holdElsewhere`), `tests/helpers/cron-worker.ts`.
- Mutation checks (applied and reverted by exact string; file hash identical afterwards): dropping the claim's compare-and-set conditions fails the 2 two-claimer tests; dropping the Vercel line in `isLeaseStale` fails 3 tests; disabling the give-up fails the cap test.

### Results (Windows 11, Node 24, PowerShell)

`data/sdr.sqlite` SHA-256 `6AA94DFD2B6423379D0D0CE9F517497C73F594F0C498961107B51D0984D2F582` before and after.

| Command | Result |
|---|---|
| `npm run typecheck` | clean |
| `npx vitest run tests/vercel-runs.test.ts tests/vercel-cron.test.ts tests/vercel-routes.test.ts tests/vercel-runs-claims.test.ts` | **4 files, 42 passed** (stable over 5 runs; leaves no temp files) |
| the same with `$env:SDR_DB_DRIVER="libsql"` | 41 passed, 1 skipped (the multi-process test) |
| `npx vitest run --exclude tests/ui-browser.test.ts --exclude tests/ui-facility-layout.test.ts --exclude tests/ui-research-brief-layout.test.ts --exclude tests/ui-research-edit.test.ts --exclude tests/ui-research-layout.test.ts --exclude tests/workflow-browser.test.ts` | **126 files, 2184 tests passed** |
| `npm run test:libsql` | **126 files, 2183 passed, 1 skipped** |
| `npm run build` (with `SDR_DB_PATH` at a temp file as a guard) | OK; the manifest shows `maxDuration: 800` for the 8 run routes |
| `npm run e2e:api` | **256/256 checks passed** (a first attempt failed only because another owner's `next build` replaced `.next` mid-run; re-run after it finished) |

### Not done, and why

- Real Vercel behaviour cannot be exercised here: the `waitUntil` lifetime under Fluid compute, an invocation cut at 800 s, Cron delivery (best effort, may duplicate or overlap; covered by the atomic claims), and Turso's handling of `BEGIN IMMEDIATE` plus the conditional UPDATE. The claim is a single conditional UPDATE checked with `changes`, so it stays exactly-once even if Turso's transaction isolation is weaker than local SQLite's.
- On Vercel some work now starts a little later by design: the batch's discovery phase starts in the same invocation only when the company phase took ≤ 40 s (otherwise at the next cron, within a minute); discovery runs re-queued at the end of a long company run start ≥ 90 s later (cron or page poll). Previews have no cron: there the next Research page poll resumes them.
- No checkpointing inside a run: a resumed run restarts its research from scratch (partial results saved before the cut stay). The research notes name per-Claude-call checkpointing or Vercel Workflows as the long-term fix.
- The 6 browser suites were not run (excluded from both gate commands, as for DRIVER).

### Requests to other owners

- DRIVER (`src/lib/db/libsqlCompat.ts`): on the local libsql driver, once a write fails with `SQLITE_BUSY_SNAPSHOT` inside a deferred transaction (read, another connection commits, then write), the connection stays stuck: every later `BEGIN IMMEDIATE` fails at once with `SQLITE_BUSY_SNAPSHOT`, while better-sqlite3 recovers after the rollback. Repro with two `openDb()` connections A and B on one temp file and `SDR_DB_DRIVER=libsql`: `A.transaction(() => { A.get(SELECT…); B.insert(); A.insert(); })()` → BUSY_SNAPSHOT (expected); then `B.insert(); A.transaction(() => A.insert()).immediate()` → BUSY_SNAPSHOT on every try (better-sqlite3: ok). Likely the failed native statement is never reset and keeps its read snapshot until GC. Separately, a libsql `run()` or `exec()` of a SELECT leaves the connection in a read transaction the same way (no src call site does this today). This is why the multi-process test in `tests/vercel-runs-claims.test.ts` is skipped under `SDR_DB_DRIVER=libsql` (with three processes it stalled a worker); please un-skip it once fixed. Local libsql mode only; Turso remote has no local file locks.
- Lead / research owner (`src/lib/research/briefStore.ts` `saveBriefForRun`, and other read-then-write transactions that run inside research): they use a deferred `db.transaction(...)()`. With two writers (two Vercel instances, or the multi-process test) a deferred read-then-write fails at once with `SQLITE_BUSY` instead of waiting, so that run ends `failed` (Retry works). `.immediate()` would wait for the lock instead. Not changed: not my files.
- CONFIG (docs, optional): the "Research runs on Vercel" part of `docs/DEPLOY_VERCEL.md` could add that the first batch's discovery searches may start up to a minute after the briefs finish (next cron), and that the cron's response is counts only (`requeued`, `started`, `batchRunnerStarted`, `queued`, `running`). Everything else there matches the code.
- Harness owner: AUTH's request to add `VERCEL` and `CRON_SECRET` to `BLANK_BY_DEFAULT` in `scripts/lib/server.mjs` matters for runs too: a stray `VERCEL` in the shell would switch a test server to the Vercel run rules (700 s budget, 3-min leases, no pid liveness).

## GATE (build round 1)

Verification only: no source file was edited (this section is the only change). Everything ran from PowerShell at the
repo root (Windows 11, Node 24.14.1) on the working tree as the four owners left it (32 modified + 41 untracked paths;
the same 73 entries after the gate). None of `TURSO_*`, `SDR_DB_DRIVER`, `SDR_DB_PATH`, `SDR_PASSWORD`,
`SDR_SESSION_SECRET`, `CRON_SECRET`, `VERCEL*` or a provider key was set in the shell (checked by name only).

**Result: PASS.** Every step below passed. One pre-existing flake in `e2e:ui` failed the first run and passed on the
rerun. It is not caused by this round: it reproduces on the committed pre-Vercel tree (see "e2e:ui flake").

### 1 and 7. `./data` untouched

`(Get-FileHash data/sdr.sqlite -Algorithm SHA256).Hash` = `6AA94DFD2B6423379D0D0CE9F517497C73F594F0C498961107B51D0984D2F582`
before the first step and after the last. The `sdr.sqlite*` files' last-write times predate the gate. `npm run build`
ran with `SDR_DB_PATH` pointed at an empty temp folder as a guard, and the folder was still empty afterwards. Every
server came from `scripts/lib/server.mjs` with a temp DB. No server, headless Chrome, `next` or vitest process was left
running. The only Chrome processes started during the gate are renderers of the user's own browser (parent process
pre-existing, no headless or playwright flags).

### 2. Typecheck

| Command | Result |
|---|---|
| `npm run typecheck` | exit 0, 0 errors |

### 3. Pilot gate E1 (docs/pilot/IMPLEMENTATION_PLAN.md §E1; E2 skipped as instructed)

| Command | Result (pilot GATE round 3 for comparison) |
|---|---|
| `$browser = @(git grep -l -e "browser-harness" -e "ui-brief-layout-fixtures" -e "chromium" -- "tests/*.test.ts")` | 6 suites (the same 6 with `--untracked`; same 6 that import playwright-core) |
| `npx vitest run @($browser \| ForEach-Object { "--exclude=$_" })` | **126 files, 2184/2184 passed, 0 skipped** (pilot: 108 files, 1963) |
| each browser suite alone: `ui-browser`, `ui-facility-layout`, `ui-research-brief-layout`, `ui-research-edit`, `ui-research-layout`, `workflow-browser` | 17/17, 10/10, 12/12, 7/7, 19/19, 14/14 = **79/79** (identical to pilot) |
| `npm run build` | exit 0 (build `gGxedtzOInE0ZB65_RnM6`), "ƒ Proxy (Middleware)", `/login` and `/setup` dynamic. The only warning is the pre-existing one about a stray `package-lock.json` in the user's home folder. |
| static scans: territory/rep literals, seed-company literals, type sizes (also with `--untracked`), icon sizes (also with `--untracked`), `git grep -n --untracked -i "openai" -- src scripts package.json` | all print nothing |
| amended bundle scan (plan §G7: key VALUES only) over `.next/static` | prints nothing (the same scan finds the 6 chunks with key NAMES when given the bare name, so it does read the bundle) |
| test-results key-value scan; `docs/pilot/HANDOFF.md` scan; the same pattern on this file | print nothing |
| `npm run test:mock-anthropic` | **68/68** |
| `npm run e2e:api` | **256/256** |
| `npm run e2e:ui` (with `--shots` in a temp folder) | first run **17/18 (FAIL: the pre-existing flake below)**; rerun **49/49** |
| `npm run acceptance` | visual PASS, flow 66/66, sop 31/31, data 78/78 (5 files), first-use 30/30, interrupted 13/13: **all PASS** (identical to pilot) |

Pilot pass criteria still hold: `CREDIBILITY_RULES_VERSION === 3` (`src/lib/review/version.ts:10`). Migrations are 1–4,
unchanged from HEAD. The named pilot test files are inside the 126 green files (0 skipped).

#### e2e:ui flake (pre-existing, not from this round)

- **Failure:** `scripts/e2e-ui.mjs:211`, `page.locator('a[href="/research/searches/<Mary's search>"]').first().click()`.
  The click times out after 30 s on "element is not visible", because the locator resolved to the hidden
  `ResearchLists.tsx` history link (`a.rowTitle` inside a closed `<details>`), not the reference row's "View N
  eligible" link.
- **Mechanism:** `ResearchHome.tsx:110-122` seeds `batch` from `/api/workspace` in an effect. The history list renders
  as soon as `/api/searches` resolves. So there is a short window where only the hidden link matches. Playwright's click
  keeps the element it first resolved while it waits for visibility, so it never switches to the visible link.
- **Not the server:** a scratch diagnostic copy of the script (outside the repo) captured the `/api/workspace` payload in
  two race runs. All 6 runs were `succeeded` and slot 4 carried its saved search, so the payload was correct. With a
  visibility wait, the link is visible about 575 ms after navigation in every run (6/6).
- **Not this round's code:** neither file on this path changed in this round (`scripts/e2e-ui.mjs`,
  `src/components/research/ResearchHome.tsx`, `ResearchLists.tsx`, `batchRows.ts`). The committed pre-Vercel tree (HEAD
  `58fb28d`, exported with `git archive` to a temp folder, built there, no `.env`) fails the same way: same locator, same
  `rowTitle` element.
- **Rates, same machine:** pre-Vercel tree 2/25 runs, current tree 8/30 runs (interleaved batches included). One-sided
  Fisher p ≈ 0.07, so not a significant difference. The comparison is also confounded: the repo build loads `.env`, and
  the temp copy had none (it was not read or copied).
- **Fix (QA / lead, not a Vercel owner):** scope the locator at `e2e-ui.mjs:211` to the visible reference link, e.g.
  `page.locator('a[href="…"]:visible').first()` or the "View N eligible — Mary's Gone Crackers matches" link by role
  and name. Other `.first()` clicks on hrefs that also appear in the history lists may need the same change.

### 4. Vercel additions

| Command | Result |
|---|---|
| `npm run test:libsql` | **126 files, 2183 passed, 1 skipped** (the multi-process test in `tests/vercel-runs-claims.test.ts`, skipped under libsql as RUNS documented) |
| EPERM audit: the same `npm run test:libsql`, with a scratch preload (`NODE_OPTIONS=--import`, outside the repo) logging every error that `fs.rmSync` / `fs.unlinkSync` threw, classified with the repo's own `isTempTestDbFile` | same result (126 / 2183 / 1 skipped). 1048 errors logged: 606 `rmSync` EPERM and 438 `unlinkSync` EBUSY on temp `sdr-*` `.sqlite` / `-wal` / `-shm` files (348 each), plus 4 `rmSync` EPERM on temp `sdr-*` folders. **0 other codes or paths.** The setup file patches only those two functions and tolerates only EPERM/EBUSY on temp test DB files or folders, so nothing else is hidden. |
| `$env:SDR_DB_DRIVER="libsql"; npm run e2e:api` (then `Remove-Item env:SDR_DB_DRIVER`, confirmed unset) | **256/256**. The spawned `next start` had `@libsql/win32-x64-msvc/index.node` loaded and no better-sqlite3 binary. |
| `npm run e2e:auth` | **83/83** (A: sign-in on; B: `VERCEL=1` without a password). Neither the output nor the summary JSON contains the generated throwaway values. |
| new test files named in the four sections above, run together (`npx vitest run <18 files>`) | **18 files, 221/221.** Every per-file count matches its owner's claim: db-libsql-compat 23, db-no-named-params 2, db-positional-params 8, db-foreign-keys 5, db-bootstrap-concurrency 5, db-driver 6, db-harness-env 3, db-statement-counts 3, vercel-config 25, auth-session 52, auth-proxy 14, auth-handle 10, auth-routes 17, auth-pages 6, vercel-runs 30, vercel-cron 8, vercel-routes 2, vercel-runs-claims 2 |

### 5. Static checks

| Check | Result |
|---|---|
| `libsql` pinned exactly | `package.json:39` `"libsql": "0.5.29"`; `package.json:58` `"@libsql/linux-x64-gnu": "0.5.29"` in optionalDependencies |
| lockfile | `node_modules/@libsql/linux-x64-gnu` 0.5.29, os linux, cpu x64, optional; `node_modules/libsql` 0.5.29; root pins as above |
| `vercel.json` | exactly `{ "regions": ["iad1"], "crons": [{ "path": "/api/cron/runs", "schedule": "* * * * *" }] }` (DESIGN §4) |
| `next.config.ts` | `serverExternalPackages: ["better-sqlite3", "libsql", "exceljs"]`; `outputFileTracingIncludes: { "/**": [libsql, @neon-rs/load, @libsql/linux-x64-gnu] }` |
| `src/proxy.ts` | exists, and no `src/middleware.ts` |
| no object-bound named params | `tests/db-no-named-params.test.ts` 2/2 |
| `git grep -n -i openai -- src scripts package.json` | prints nothing (also with `--untracked`) |
| hard-coded secrets, tracked + untracked | Anthropic-prefix key strings appear only as obvious fakes in tests (`…PARTONE`, `…TESTSECRETPART1`, `…not-a-real-key`), a redaction regex (`claude.ts:191`), and a `...` usage comment. `SDR_PASSWORD` / `SDR_SESSION_SECRET` / `CRON_SECRET` / `TURSO_AUTH_TOKEN` get literal values only in tests (`"test-password-not-real"`, `"test-…-placeholder"`, `"test-…-zz9"`, `"PLACEHOLDER_TOKEN"`, `""`); `scripts/e2e-auth.mjs` generates random per-run values. Docs and `.env.example` use placeholders only (`your-anthropic-api-key`, `libsql://your-database-your-org.turso.io`, `...`). |
| `.next/static` | no Anthropic key prefix, no secret name assigned a value, no `libsql://` URL, no `process.env.(SDR_\|TURSO_\|CRON_\|ANTHROPIC\|APOLLO\|VERCEL)` read, and none of the names `SDR_PASSWORD` / `SDR_SESSION_SECRET` / `CRON_SECRET` / `TURSO_*` at all |
| `docs/DEPLOY_VERCEL.md` | exists (246 lines). It names every variable in DESIGN.md and the fixed list. `SDR_DB_MODE` is not named: DESIGN calls it "optional later (not default)", and nothing in src reads it. `SETUP.md:27,77` link the guide. |

### 6. Spec conformance (DESIGN.md §1–§4, bullet by bullet)

All bullets are implemented. The deviations below are deliberate and documented; none is missing.

| § | Bullet | Where |
|---|---|---|
| 1 | libsql 0.5.29 + linux-x64-gnu optional; better-sqlite3 kept | `package.json:39,58`; lockfile as above |
| 1 | Turso → remote wrapper, no WAL/busy_timeout pragmas | `src/lib/db/index.ts:25-27` (`dbDriver`), `:155-159` (`openRemoteDb`, migrate only), `:168-176` (`getDb`) |
| 1 | `SDR_DB_DRIVER=libsql` → local wrapper; else better-sqlite3 | `index.ts:137-148` |
| 1 | Vercel without Turso → `/tmp/sdr.sqlite`, no mkdir under `/var/task`, "Storage is temporary" | `index.ts:47,53-56,88-102`; `src/lib/hosting.ts:26-31`; `src/components/shell/StorageNotice.tsx`; `src/app/layout.tsx:28` |
| 1 | Wrapper: savepoint nesting, `.deferred/.immediate/.exclusive`, promise guard | `src/lib/db/libsqlCompat.ts:515-545` (variants `:528-530`, guard `:545`) |
| 1 | Positional-only binding, TypeError on object/null-object/Buffer/Date/boolean; named SQL refused | `libsqlCompat.ts:260-267,486` |
| 1 | Strip `_metadata` / `duration`; `get()` on a writer throws; `db.name`; pluck / pragma simple | `:290,354`; `:335-339`; `:248,325`; `:421,449` (URL redacted); `:376`, `:502-509` |
| 1 | Named-param call sites converted + grep test | DRIVER's list; `tests/db-no-named-params.test.ts`, `tests/db-positional-params.test.ts` green |
| 1 | `activeBlockFor(...).get(campaignId ?? null)` | `src/lib/calls/queue.ts:529` (lone null binds positionally; suite green on libsql) |
| 1 | FK: explicit child deletes where cascades are relied on | Re-checked independently: the 6 DELETEs (`discovery.ts:736`, `references.ts:117`, `decisions.ts:129,143`, `duplicates.ts:454`, `saved/load.ts:640`) hit only tables that no FK references. So none were needed, as `tests/db-foreign-keys.test.ts` proves with `foreign_keys = OFF`. |
| 1 | Migrations in one `BEGIN IMMEDIATE` with re-read; log statement count/duration | `index.ts:71-81`; `src/lib/batch/bootstrap.ts:61-70` (remote only: corpus load + startup review) |
| 1 | `db.name` keys keep working | `src/lib/server.ts:15`, `runner.ts:60,69`, `runs.ts:224,245` |
| 2 | `after()` for the run and the batch runner | `src/lib/batch/platform.ts:37-40` (`keepAlive`), `runs.ts:600-602`, `runner.ts:211`. Deviation (RUNS): `after()` is called only when `VERCEL` is set, so local Ctrl+C does not wait for research. Accepted, because local behaviour must not change. |
| 2 | `maxDuration = 800` on the 8 routes | `api/research/route.ts:13`, `api/discover/route.ts:22`, `api/batch/launch/route.ts:14`, `api/batch/route.ts:12`, `api/workspace/route.ts:12`, `api/runs/[id]/retry/route.ts:13`, `api/briefs/[id]/select-site/route.ts:11`, `api/cron/runs/route.ts:19` |
| 2 | Run budget ≤ 700 s on Vercel, `SDR_RUN_TIMEOUT_MS` override, documented | `runs.ts:87-93` (soft deadline `:100-102`); `docs/DEPLOY_VERCEL.md:123-124`; SETUP.md config table |
| 2 | Leases: no pid liveness on Vercel, 3 min / 30 s, atomic claims | `runs.ts:66-78`, `:439-449` (`:447`), `:526-533` (conditional UPDATE + `changes === 1`), `:660-677` |
| 2 | `GET /api/cron/runs`, Bearer `CRON_SECRET`, 401, exempt from the password gate, orphaned-queued 90 s | `src/app/api/cron/runs/route.ts:21-25`; `src/lib/batch/cron.ts:31-44`; `vercel.json`; `src/proxy.ts` matcher; `src/lib/auth/env.ts:49`; `runs.ts:104-110` |
| 2 | Per-process maps stay as optimisations | `runs.ts:199-207`, `runner.ts:51-56`, `server.ts:5-18` |
| 3 | `SDR_PASSWORD` required on Vercel; secret optional, else HMAC of the password | `src/lib/auth/env.ts:41-43`; `src/lib/auth/session.ts:35-43` |
| 3 | `src/proxy.ts` (Node runtime: the Next 16 default, bundled `proxy.md:257`); cookie `sdr_session` = `exp.hmac`; 401 JSON / redirect `/login?next=`; matcher exclusions | `src/proxy.ts`; `session.ts:21-22,51-56,113-128`; `src/lib/auth/gate.ts:34-35,44-51` |
| 3 | `/login`, `POST /api/auth/login` (constant-time, delay, httpOnly Secure SameSite=Lax, 30 days), logout, Sign out | `src/app/login/page.tsx`, `LoginForm.tsx`; `src/app/api/auth/login/route.ts:28-36`; `session.ts:24,78-82,154-170` (Secure on https / Vercel); `src/app/api/auth/logout/route.ts:14-16`; `src/components/shell/AppHeader.tsx:41,50-72` |
| 3 | `handle()` re-verifies the session | `src/lib/http.ts:107,129` |
| 3 | No password: local open; Vercel → Setup needed page, APIs 503 `setup_required` | `env.ts:43`; `src/app/setup/page.tsx`; `gate.ts:44-47` |
| 3 | Client `api()` 401 → `/login?next=` | `src/lib/client/api.ts:34,44-48` |
| 3 | Harness unchanged + auth e2e | `e2e:api` / `e2e:ui` / `acceptance` green without a password; `npm run e2e:auth` 83/83 |
| 4 | `VERCEL_URL` / `VERCEL_BRANCH_URL` / `VERCEL_PROJECT_PRODUCTION_URL` allowed; 403 text | `http.ts:42,59,82` |
| 4 | `next.config.ts` externals + tracing includes | `next.config.ts` (see §5) |
| 4 | `vercel.json` | exact match |
| 4 | Environment-aware setup text | `src/lib/hosting.ts:54-56` and siblings; `src/components/research/liveResearch.ts`; `runs.ts` / `discovery.ts` auth messages |
| 4 | 4 MB import cap on Vercel | `hosting.ts:97-127`; `src/app/api/import/preview/route.ts:20,30`; `src/components/settings/CrmImport.tsx` |
| 4 | `SDR_ALLOW_CLOCK_OVERRIDE` ignored on Vercel | `http.ts:158` |
| 4 | `docs/DEPLOY_VERCEL.md` (Turso in aws-us-east-1, token, env vars per environment, separate Preview DB, password, `CRON_SECRET`, redeploy, verification), SETUP.md, `.env.example` | `DEPLOY_VERCEL.md:32` (Step 1, `aws-us-east-1` `:34`), `:56`, `:66`, `:77-95`, `:97-125`, `:127`, `:150`; SETUP.md and `.env.example` updated |

### Not done, and why

- E2 (pilot capture) skipped, as the brief says.
- I did not fix the `e2e:ui` flake: it is outside every Vercel owner's files, and the gate does not edit source.
- Remote Turso, Vercel Cron delivery, `after()` under Fluid compute and the Linux binary in the function bundle cannot be
  checked here (no account access, no libSQL server). The owners' "check after deploy" lists stand.

### Requests to other owners

- **QA / lead:** fix the `e2e:ui` locator race (`scripts/e2e-ui.mjs:211`; see above). It fails about 1 run in 4–12 on
  this machine, both before and after this round.
- **Harness owner (still open from AUTH and RUNS):** blank `SDR_PASSWORD`, `SDR_SESSION_SECRET`, `CRON_SECRET`,
  `VERCEL`, `VERCEL_ENV`, `VERCEL_URL`, `VERCEL_BRANCH_URL`, `VERCEL_PROJECT_PRODUCTION_URL` in
  `scripts/lib/server.mjs` `BLANK_BY_DEFAULT`. Today the `e2e:api` / `e2e:ui` / acceptance servers inherit them from the
  shell or from `.env` / `.env.local` (the build reports loading `.env`). The gate passed because none is set, but one
  added there later would gate or switch those servers.
- **DRIVER (still open from RUNS):** the libsql local `SQLITE_BUSY_SNAPSHOT` stuck-connection issue. Un-skip the
  multi-process test in `tests/vercel-runs-claims.test.ts` under `SDR_DB_DRIVER=libsql` once it is fixed.

## RUNS (review fixes)

Both review items are real defects. Both are fixed in `src/lib/batch/runs.ts`, and each has tests in
`tests/vercel-runs.test.ts`. No other file changed. On the normal path local behaviour is unchanged: fix 1 touches only
the renewal error path, and fix 2 touches only the Vercel-only interruption cap (give-up never happens locally).
`data/sdr.sqlite` SHA-256 `6AA94DFD2B6423379D0D0CE9F517497C73F594F0C498961107B51D0984D2F582` before and after.

### Item 1: one failed lease renewal stopped renewals for the rest of the attempt

The finding holds. `renewLease` cleared the shared interval on any error, which also stopped the Vercel lost-lease check.

- `renewLease` (`runs.ts:473-491`) now stops the renewal timer only when the database is closed. It checks
  `db.open === false`, which both drivers expose: better-sqlite3, and libsql (whose native `open` becomes false on
  close). Any other error (a Turso network round trip, `SQLITE_BUSY`, an aborted transaction) is logged as one warning
  per failed tick, and the renewal is tried again on the next tick (30 s on Vercel, 60 s locally). The lost-lease check
  lives in the same timer, so it keeps running too. If another instance does take the run over after a long outage,
  the first successful renewal afterwards sees the takeover and aborts this attempt (Vercel).
- `renewalErrorText` (`runs.ts:495`): the warning prints the error code and at most 200 characters of the message.
  URL paths and query strings are removed (`libsql://host` is kept), and so are `Bearer …` and `token=` / `authToken=`
  values.
- Effect: two instances can now run the same attempt only if every renewal fails for a whole lease (6 in a row on
  Vercel, i.e. 3 minutes). Before, one failed renewal was enough.
- Not done, on purpose: self-fencing, i.e. aborting an attempt as soon as the lease it last wrote has expired. It would
  turn any Turso outage longer than 3 minutes into an aborted run, even when no other instance took over, and it would
  need its own user-facing outcome. Since renewals are now retried, a takeover is noticed within one tick (≤ 30 s) of the
  database becoming reachable again.

Tests (new describe "lease renewal errors"; `db.prepare` is spied so that chosen renewals throw `SQLITE_BUSY`; fake
`setInterval`):

- Vercel: 3 renewals in a row fail, the timer keeps running and logs 3 warnings. The next renewal extends an almost
  expired lease back to a full 3 min. Then one more renewal fails and another instance re-claims the run: the next
  renewal aborts the attempt, and the new owner's row is kept.
- Locally, a failed renewal is retried after 60 s, the lease is extended back to 10 min, and the run succeeds.
- A closed database stops the timer and logs no warnings. This test is skipped under `SDR_DB_DRIVER=libsql`; see
  Requests.
- The warning contains no URL path, query string or token. The test uses placeholder values only.
- Mutation check: restoring the old catch (always clear the timer) fails the 3 retry tests.

### Item 2: after the 3-interruption give-up, a manual Retry got no fresh allowance

The finding holds. The given-up attempt was closed with the default `INTERRUPTED_ERROR`, so `interruptedStreak` counted
it, and a retried attempt reached the cap at its first interruption. The phase-2 sentence "Any finished attempt breaks
the streak, so a manual Retry gets a fresh allowance" was not true for the given-up attempt itself.

- New exported `GAVE_UP_ATTEMPT_ERROR` (`runs.ts:128`): "Interrupted: the app stopped during this run. Gave up after 3
  interrupted attempts in a row, so it was not restarted again."
- `giveUpStale` (`runs.ts:548`) closes the given-up attempt with it. `interruptedStreak` counts only attempts whose error
  is exactly `INTERRUPTED_ERROR`, so the given-up attempt ends the streak. A retried run gets the full 3 automatic
  resumes again, and the cap still applies after them. The comments at `runs.ts:112-117` and `:511-517` now say this.
  The run row is unchanged (`GAVE_UP_REASON`, `last_error`, audit `gave_up`). No other code reads attempt errors except
  `interruptedStreak` (checked with grep across src, scripts and tests).

Tests:

- The existing cap test now expects the attempts `[INTERRUPTED, INTERRUPTED, GAVE_UP_ATTEMPT_ERROR]`.
- New test: after a give-up, a retry (status back to `queued`, as `retryRun` writes) is interrupted once. The streak is
  1 and the run is re-queued with `RESUMED_REASON`. Two more interruptions give up again at 3. The attempts are then
  `[I, I, G, I, I, G]`.
- New test: after a give-up, a retry and one interruption, both the cron path (`resumeBatch`) and the direct claim
  (`executeRun` on the stale run) resume the run and finish it (attempt 5).
- Mutation check: closing the given-up attempt with the default error fails these 3 tests. This is the reviewer's
  repro: streak 4, `requeueStale` returns false.

Both mutation checks ran against a backup copy. After restoring it, the hash of `runs.ts` was identical
(`bd877bb6…`).

### Results (Windows 11, PowerShell)

| Command | Result |
|---|---|
| `npm run typecheck` | clean |
| `npx vitest run tests/vercel-runs.test.ts` | **36 passed** (30 + 6 new), stable over 5 runs |
| `npx vitest run tests/vercel-runs.test.ts tests/vercel-cron.test.ts tests/vercel-routes.test.ts tests/vercel-runs-claims.test.ts tests/batch-runs.test.ts` | **5 files, 78 passed** |
| the same with `$env:SDR_DB_DRIVER="libsql"` (then removed, confirmed unset) | 76 passed, 2 skipped (the multi-process test and the closed-database test) |
| full non-browser suite (the same 6 `--exclude` flags as in RUNS phase 2) | **126 files, 2198 passed**. The first run had 4 failures in `tests/vercel-config.test.ts`: another owner wrote `next.config.ts` and that test during the run (08:28). The file passed alone right after (33/33), and a full rerun was green. |
| `npm run test:libsql` | **126 files, 2196 passed, 2 skipped** |

Not run: `npm run build` / `e2e:api`. This round changed only `runs.ts` internals and a test file, with no route or
config change, and skipping the build avoids replacing `.next` while other owners build.

### Requests

- **DRIVER** (`src/lib/db/libsqlCompat.ts`): on the local libsql driver, `db.transaction(...)` (deferred and
  `.immediate()`) and `db.inTransaction` on a closed connection panic in native code
  (`panicked at src\database.rs:155:34: called Option::unwrap() on a None value`), and the process exits. better-sqlite3
  throws `TypeError: The database connection is not open` there, and its `inTransaction` is false. `prepare` and `exec`
  after close already throw that TypeError on libsql.
  - Repro: `SDR_DB_DRIVER=libsql`, then `const db = openDb(<temp file>); db.close(); db.transaction(() => 1).immediate();`.
  - Suggested fix: check `this.inner.open` first, returning false from `inTransaction` and throwing the same TypeError
    from `transaction()`.
  - Scope: this only matters after a close (tests, shutdown) with work still in flight. Before this round the same panic
    could hit any run whose database was closed under it.
  - Once fixed, un-skip "a closed database stops the renewal timer…" in `tests/vercel-runs.test.ts` under libsql.
- The open requests from RUNS (phase 2) and GATE still stand.

## CONFIG (review fixes)

All four items are real. Each one is fixed, and each has a test in `tests/vercel-config.test.ts` that fails without the
fix. Local behaviour is the same as before phase 2. Local CRM uploads up to 20 MB work again. The Workflow page renders
byte-for-byte as before when not on Vercel (a test checks this).
`data/sdr.sqlite` SHA-256 `6AA94DFD2B6423379D0D0CE9F517497C73F594F0C498961107B51D0984D2F582` before and after.

### Item 1: the sign-in proxy cut local CRM uploads at 10 MB (`next.config.ts`)

The finding holds. I confirmed it in-process with Next's own `getCloneableBody` and the real route (see the self-check
below).

- **Fix:** `next.config.ts` now sets `experimental: { proxyClientMaxBodySize: PROXY_BODY_LIMIT_BYTES }`, which is
  21 MB = 22,020,096 bytes = `importMaxRequestBytes("local")` (20 MB file + 1 MB multipart framing). The comment
  explains why. The build prints `Experiments: · proxyClientMaxBodySize: 22020096`.
- **Why config, not the matcher:** the matcher is AUTH's file. Keeping the import route behind the proxy keeps the gate
  the same for every API. Above 21 MB the route's Content-Length check still answers 413 before reading the body, as
  before. On Vercel nothing changes, because the platform's 4.5 MB limit applies first.
- `SETUP.md` ("Locally the limit is 20 MB") and `docs/DEPLOY_VERCEL.md` ("Locally the limit stays 20 MB") are true again,
  so the text did not change. A test now ties them to the config.
- **Tests:**
  - next.config: the limit Next applies (normalised as `next/dist/server/config.js` does) is at least
    `importMaxRequestBytes("local")`. Next's default is 10 MB.
  - Route, through the proxy body copy: `throughProxy()` runs the multipart body through Next's
    `next/dist/server/body-streams` `getCloneableBody(…, limit)`: `cloneBodyStream()` for the proxy, then `finalize()`,
    exactly as `next-server.js` `runMiddleware` does. The route's `Request` then streams the swapped body.
    - Locally a 15 MB CSV comes back 200 with 1 row and no "Request body exceeded" warning.
    - Self-check: with Next's default limit the same upload gets 400 "Could not read the upload…" plus Next's
      "Request body exceeded 10MB" warning. This is the reported defect.
    - A 20.5 MB file gets the old 413 `too_large` "larger than 20 MB" message.
    - A request of exactly `importMaxRequestBytes("local")` bytes is not cut (413 from `previewImport`, not 400).
  - Docs: the 20 MB promises in SETUP.md and the guide hold, because the limit covers the local cap.
- **Mutation check:** with the `experimental` line removed, 4 tests fail ("expected 400 to be 200", "expected 400 to be
  413", "expected 10485760 to be ≥ 22020096"). The line was restored by exact string.
  - Note for RUNS: the 4 `vercel-config` failures your full run saw at 08:28 were this mutation check, about a minute
    long.
- **Real server** (scratch script in the OS temp dir; `scripts/lib/server.mjs` `startServer`, temp DB; `VERCEL`,
  `SDR_PASSWORD`, `SDR_SESSION_SECRET`, `CRON_SECRET` passed as ""; the proxy runs, in open mode):
  - 15 MB CSV → 200 (1 row).
  - 20.5 MB → 413 `too_large` "The file is larger than 20 MB. Export the tabs you need as CSV."
  - 3 MB → 200.
  - The server log has no "Request body exceeded".
  - The server was stopped.

### Item 2: the custom-domain section did not say the `vercel.app` address stops working (`docs/DEPLOY_VERCEL.md`)

The finding holds. `allowedHostnames()` (`src/lib/http.ts`) allows only localhost, `SDR_ALLOWED_HOSTS` and the three
Vercel host variables. After a custom domain is added, the production `vercel.app` alias is in none of them.

- **"Custom domains" rewritten.** It now:
  - lists the allowed hosts and what each Vercel variable holds;
  - says `VERCEL_PROJECT_PRODUCTION_URL` is the `vercel.app` address only while there is no custom domain;
  - says what users see: the Sign in page opens, but sign-in and data requests get 403 with the exact text from
    `http.ts`;
  - gives 3 steps: list the `vercel.app` address and every non-shortest custom domain in `SDR_ALLOWED_HOSTS` for
    Production, redeploy, then check sign-in on both addresses and that `GET /api/cron/runs` still gets 200 in Logs.
    The guide says Cron *may* call the `vercel.app` address. Which Host Vercel Cron uses is not in the research notes,
    so the guide recommends always keeping that address listed.
- **Other guide changes:**
  - The "Do not set" bullet no longer says `SDR_ALLOWED_HOSTS` is "only needed for an extra custom domain".
  - New troubleshooting row for the 403 text.
- **Also edited:** the `SETUP.md` config row and the `.env.example` comment for `SDR_ALLOWED_HOSTS` mention the
  `vercel.app` address.
- **Test:** the section must say "only while the project has no custom domain", must name the `vercel.app` address with
  `SDR_ALLOWED_HOSTS`, and must quote the 403 text. The old wording is gone. Then the code is checked with placeholder
  hosts: with a custom production domain, `guardRequest` answers 403 with that text on `your-project.vercel.app`.
  Listing it in `SDR_ALLOWED_HOSTS` lets it through.

### Item 3: wrong cron status for `CRON_SECRET` added without a redeploy (`docs/DEPLOY_VERCEL.md` troubleshooting)

The finding holds. `checkCronAuth` (`src/lib/batch/cron.ts:30-32`) answers 503 `setup_required` when the deployment
has no `CRON_SECRET`. It answers 401 only when a secret is set and the bearer is missing or wrong.

- **Troubleshooting now has two cron rows:**
  - 503 `setup_required`: not set for Production, or added without a redeploy. Add it, then redeploy; until then runs
    resume only from Research.
  - 401 `unauthorized`: the bearer does not match the deployment's secret, for example after a change without a
    redeploy. A browser gets 401 too.
- The `SDR_PASSWORD` 503 row now points to the cron row when only `/api/cron/runs` answers 503.
- **Test:** the 503 row says `setup_required` and "added without a redeploy"; the 401 row says `unauthorized` and does
  not say "added". `checkCronAuth` returns those statuses (placeholder secret).

### Item 4: the Workflow guide said CRM rows "stay on this computer" on Vercel (`src/components/workflow/guide.ts`)

The finding holds. I treated it as setup text in my area: the item was assigned to CONFIG, and the brief allows a server
component prop. The fix is small Edit-only changes in 4 files outside my original list.

- **`guide.ts`:**
  - `CRM_ROWS_TEXT` holds the two sentences. Local: the existing "The rows stay on this computer and never go into
    search queries." Vercel: "The rows go into this deployment’s database and never go into search queries.", the
    same place `importLeadText("vercel")` names.
  - `guideChaptersFor(hosting)` returns `GUIDE_CHAPTERS` itself locally. On Vercel it returns a copy, computed once,
    with only that sentence swapped.
- **`OperatingGuide.tsx`:** new optional `hosting` prop (default "local"). The default `chapters` is
  `guideChaptersFor(hosting)`.
- **`WorkflowPage.tsx`:** new optional `hosting` prop. It is forwarded to the client guide only when it is "vercel",
  so the local page and its RSC payload stay as before. Passing a string, not the chapters, keeps about 90 KB of guide
  data out of the Vercel payload.
- **`src/app/workflow/page.tsx`** (already `force-dynamic`): passes `hosting={hostingFromEnv(process.env)}`. This is a
  name only, never a value.
- **Tests:**
  - Locally `guideChaptersFor("local") === GUIDE_CHAPTERS`, and the local sentence occurs exactly once.
  - The Vercel guide text equals the local text with only that sentence replaced. Its controls and links are
    identical, and it has no "this computer" / ".env.local" / "restart the app".
  - `WorkflowPage` renders identical HTML with no `hosting` and with `hosting: "local"`. With `hosting: "vercel"` the
    HTML differs only by the sentence.
  - `page.tsx` passes `hostingFromEnv(process.env)`.
- **Mutation check:** not forwarding `hosting` in `WorkflowPage` fails the render test. Restored by exact string.

### Results (Windows 11, Node 24, PowerShell)

| Command | Result |
|---|---|
| `npx vitest run tests/vercel-config.test.ts` | **33 passed** (25 + 8 new) |
| `npm run test:libsql -- tests/vercel-config.test.ts` | **33 passed** |
| `npx vitest run tests/workflow-guide.test.ts tests/workflow-facts.test.ts tests/workflow-calls-facts.test.ts tests/workflow-page-render.test.ts tests/workflow-nav.test.ts tests/import-routes.test.ts tests/auth-proxy.test.ts` | **7 files, 384 passed** |
| `npx vitest run tests/workflow-browser.test.ts` (touches the Workflow page; headless Chrome closed afterwards) | **14 passed** |
| `npm run typecheck` | clean. A first attempt showed 4 errors, only in DRIVER's in-progress `src/lib/db/libsqlCompat.ts`; the rerun was clean. |
| `npx vitest run --exclude tests/ui-browser.test.ts --exclude tests/ui-facility-layout.test.ts --exclude tests/ui-research-brief-layout.test.ts --exclude tests/ui-research-edit.test.ts --exclude tests/ui-research-layout.test.ts --exclude tests/workflow-browser.test.ts` | **126 files, 2198 passed** |
| `npm run build` with `SDR_DB_PATH` in a fresh temp dir | exit 0; "Experiments: proxyClientMaxBodySize: 22020096"; "ƒ Proxy (Middleware)"; **temp dir still empty** |
| real-server upload smoke (above) | 15 MB 200, 20.5 MB 413 `too_large`, 3 MB 200; no body-limit warning |

No `next`, vitest or headless Chrome process was left running.

### Not done, and why

- I did not rebuild without the setting to show the 10 MB cut on a real server. The in-process self-check uses Next's
  own body-copy code with its default limit and shows the 400, and both reviewers traced the same path.
- Two Vercel behaviours are not documented, so the guide stays conditional on them:
  - which Host header Vercel Cron sends ("may call … `vercel.app`", plus a log check);
  - whether Cron sends the new or the old `CRON_SECRET` after a change without a redeploy ("for example …").

### Requests

- **AUTH:**
  - Any new route behind the proxy that accepts request bodies over 21 MB needs a higher `proxyClientMaxBodySize` in
    `next.config.ts` (tell CONFIG). Excluding `/api/import/preview` from the matcher later is fine; the setting is then
    harmless.
  - If the 403 host text or `allowedHostnames()` changes, update "Custom domains" in `docs/DEPLOY_VERCEL.md`. A test
    pins the text.
- **Lead:** after adding a custom domain, check which address Vercel Cron's `GET /api/cron/runs` arrives on (Logs). If
  it is always the deployment's own `VERCEL_URL`, the guide's "Cron may call … `vercel.app`" can be dropped.
- **Harness owner:** the open request to blank `VERCEL`, `SDR_PASSWORD`, `SDR_SESSION_SECRET`, `CRON_SECRET` and the
  `VERCEL_*` hosts in `BLANK_BY_DEFAULT` still stands. My smoke passed them as "" explicitly.

## DRIVER (review fixes)

One item: the local libsql connection stayed stuck after a `SQLITE_BUSY_SNAPSHOT` rollback. **The finding holds.** It is
fixed in `src/lib/db/libsqlCompat.ts`, covered by a new test file on both drivers, and the multi-process claims test in
`tests/vercel-runs-claims.test.ts` is un-skipped under `SDR_DB_DRIVER=libsql`, as RUNS and GATE asked.
`data/sdr.sqlite` SHA-256 `6AA94DFD2B6423379D0D0CE9F517497C73F594F0C498961107B51D0984D2F582` before and after.
Every probe and test used temp files only.

### Item 1: a libsql statement left mid-execution kept the connection's old snapshot (`src/lib/db/libsqlCompat.ts`)

**Cause.** SQLite keeps a statement running after `SQLITE_BUSY*` so that the step can be retried. That holds the
connection's read snapshot, and the ROLLBACK then only drops to a read transaction. better-sqlite3 resets every
statement after each step. libsql 0.5.29 has no `Statement.reset()` and resets a statement only at the start of its
next execution. After the rollback, every write on that connection failed at once with `SQLITE_BUSY_SNAPSHOT`.
**Reads were also stale:** the stuck connection did not see rows other connections had committed.

I reproduced it with raw `libsql` and with the wrapper (the reviewers' scenario). I also tested other cases:

| Case on the local libsql driver (before the fix) | Result |
|---|---|
| deferred read, another connection commits, write → `SQLITE_BUSY_SNAPSHOT`, ROLLBACK | **stuck**: later writes `SQLITE_BUSY_SNAPSHOT`, reads stale |
| autocommit write times out with `SQLITE_BUSY` (another connection holds the write lock) | **stuck** (new finding): later writes fail with `SQLITE_BUSY` after the lock is free |
| `run()` of a SELECT | **stuck**: libsql steps it once and leaves it active |
| `run()` of `INSERT … RETURNING` | **holds the write lock** (new finding): other connections get `SQLITE_BUSY` |
| `iterate()` broken off early on a result over 100 rows | **stuck** (new finding): libsql's iterator has no `return()` |
| `exec()` of a SELECT | **not reproduced**: libsql's `exec` finalizes its statements; the connection stays healthy |
| `BEGIN IMMEDIATE` times out with `SQLITE_BUSY` | not stuck |
| `get()` on a multi-row SELECT | not stuck (libsql resets after the first row) |

No src call site uses `run()` on a row-returning statement, `iterate()` or `RETURNING` (checked with grep). The
`SQLITE_BUSY*` cases are reachable from the app: `claimRun`, `finishRun`, `saveBriefForRun`, call notes, and any
deferred read-then-write transaction under write contention.

**Recovery methods that do not work** (each tried on raw libsql):
- `stmt.interrupt()`, before or after the ROLLBACK.
- `db.interrupt()`: the connection then fails with `SQLITE_INTERRUPT`.
- Two forced `global.gc()` calls.
- Re-running the statement with an unbindable value: it fails before the reset.
- `iterate()` on the failed statement: it **re-executes the INSERT**, which inserts the row.

**What works: replay under `query_only`.** The statement is executed once more with `PRAGMA query_only = ON`:
- A write stops with `SQLITE_READONLY` at `OP_Transaction`, its first instruction. SQLite checks `query_only` before it
  takes any lock, so nothing is written.
- A plain read just reads one row.
- Either way the native statement is reset, and the ROLLBACK ends the read transaction.

**Fix** (all in `libsqlCompat.ts`; local mode only, so Turso remote and better-sqlite3 are unchanged):
- **`leavesStatementActive(e)`** (`:94`): true only for the `SQLITE_BUSY` family (`rawCode & 0xff === 5`, or a
  `SQLITE_BUSY*` code). SQLite halts the statement on every other error.
- **`settle(inner, sql, values, reader)`** (`:560`) puts a statement back to rest:
  - It reads `PRAGMA query_only` and sets it ON if it was off.
  - It replays the statement: `get(values)` for a reader, `run(values)` otherwise. It ignores the expected
    `SQLITE_READONLY`.
  - It restores `query_only` in a `finally`, and leaves it ON if the caller had set it.
  - It never replays transaction control (`BEGIN` / `COMMIT` / `END` / `ROLLBACK` / `SAVEPOINT` / `RELEASE`), so a
    COMMIT is never retried behind the caller's back.
  - It never throws: the caller's own error is the one that propagates.
  - Its statements are counted in `stats()`: 1 prepare, 2 executions and 2 `exec`.
- **Statement `guarded()`** (`:361`): `run` / `get` / `all` / `iterate` run their native call through it. On a
  `SQLITE_BUSY*` error it settles the statement first, then rethrows the converted error unchanged. The statement is
  therefore at rest before `transaction()`'s ROLLBACK runs. This works the same at top level, inside a savepoint, and in
  autocommit.
- **`run()` of a row-returning statement** (`:371` → `runOnce`, `:589`) now behaves like better-sqlite3: it steps once
  and resets. libsql's `get()` does exactly that, and an `INSERT … RETURNING` makes all its writes on the first step.
  The result matches better-sqlite3: `changes` is 0 unless the total changes moved, and `lastInsertRowid` is the
  connection's last rowid. This costs 2 small extra statements, only on this path, which src does not use.
- **`iterate()`** (`:401`) now starts the native iteration at the first `next()`, as better-sqlite3 does. Binding and
  argument errors are still thrown at once. If the iterator is closed before its last row, it settles the statement.
- The header comment gains item 7, which describes this behaviour.

The statement counts measured in DRIVER phase 1 do not change: settle runs only after a `SQLITE_BUSY*` error, and
`runOnce` only on a path src never uses. `tests/db-statement-counts.test.ts` passes unchanged.

### Tests

New: **`tests/db-libsql-settle.test.ts`** (23 tests). It always runs, whatever `SDR_DB_DRIVER` says. Each scenario uses
two connections A and B on one temp WAL file and runs on **both** drivers, expecting the better-sqlite3 behaviour.
"Healthy" below means: a `.immediate()` write succeeds at once, an autocommit write succeeds, A reads exactly what B
reads, and `query_only` is back to 0.
- `leavesStatementActive`: true for the BUSY family only.
- 9 scenarios × 2 drivers:
  - the reported repro, run twice on the same connection; the failed rows are never written;
  - the same with two `openDb()` connections on the app schema (`audit_log`), with `SDR_DB_DRIVER` as the driver: 3
    immediate writes in a row succeed;
  - `SQLITE_BUSY_SNAPSHOT` inside a nested savepoint that the outer transaction catches;
  - an autocommit write that times out with `SQLITE_BUSY`;
  - `BEGIN IMMEDIATE` that times out;
  - `run()` of a SELECT returns `{ changes: 0, lastInsertRowid: 3 }`;
  - `run()` of `INSERT … RETURNING` returns `{ changes: 2, lastInsertRowid: 3 }`, and B, with a 50 ms timeout, can
    write at once;
  - `iterate()` broken off after 2 of 250 rows, then a full `iterate()` returns all 253 rows;
  - `exec()` of a SELECT.
- libsql details:
  - settle replays a write once through `run()` with `query_only = 1`, and a read through `get()`;
  - it never replays the six transaction-control keywords;
  - it leaves a caller's `query_only = ON` on;
  - it does nothing in remote mode;
  - a recovery costs exactly 2 extra `exec` (BEGIN + ROLLBACK + ON + OFF = 4).

**Mutation check.** I copied the fixed file to the scratchpad, added a temporary env switch that disables
`settle`/`runOnce`, and ran the file:
- **10 failed**: all 7 recovery scenarios on libsql and 3 unit tests.
- The rest passed: every better-sqlite3 case, and the two cases that never stuck (`BEGIN IMMEDIATE` timeout,
  `exec()` of a SELECT).

After restoring the copy, `cmp` reported the file identical and `grep` found no switch.

**Un-skipped:** the three-process test in `tests/vercel-runs-claims.test.ts` (RUNS's file; small Edit, as RUNS and
GATE requested). I removed `LIBSQL_LOCAL` and the `it.skipIf`, and replaced the comment with a 2-line note. On libsql:
- With the fix: **5/5 runs passed**, about 2.6 s each.
- With the fix disabled by the same temporary switch, 2 runs:
  - one timed out at 120 s;
  - one failed with `[run …] could not save results … SQLITE_BUSY_SNAPSHOT` from `finishRun` and `SQLITE_BUSY` from
    `claimRun` (`worker failed`).

That matches RUNS's report: a worker stalls.

### Results (Windows 11, Node 24, PowerShell)

| Command | Result |
|---|---|
| `npm run typecheck` | clean (before and after the tests were added) |
| `npx vitest run tests/db-libsql-settle.test.ts` | **23 passed** |
| `$env:SDR_DB_DRIVER="libsql"; npx vitest run tests/vercel-runs-claims.test.ts` ×5 (then removed) | **2 passed** each time (multi-process test included) |
| `npx vitest run tests/db-libsql-settle.test.ts tests/db-libsql-compat.test.ts tests/db-statement-counts.test.ts tests/vercel-runs-claims.test.ts`, 3× on each driver | **51 passed** every time |
| full non-browser suite (the same 6 `--exclude` flags as before; `SDR_DB_DRIVER` unset) | **127 files, 2221 passed** |
| `npm run test:libsql` | **127 files, 2220 passed, 1 skipped**. The skip is "a closed database stops the renewal timer…" in `tests/vercel-runs.test.ts`, see below. The multi-process claims test now runs. |

**Not run: `npm run build` and `e2e:api`.** This round's brief asks for the typecheck and the non-browser suite. The
change is runtime-only and limited to the libsql driver, which `npm run test:libsql` covers. Another owner built `.next`
during this round (08:30), and I did not want to replace it under them.

**Cleanup.** No vitest, worker or node process is left running (checked with `Get-CimInstance`). libsql keeps files
open after `close()` on Windows, so the libsql runs left temp folders behind. I removed the ones my runs created:
- the `sdr-settle-*` and `sdr-probe-*` folders;
- the 10 `sdr-cron-claims-*` folders created from 08:31 on.

Folders from other suites' runs were left alone, because other owners may be running tests now.

### Not done, and why

- RUNS's review-fix request is still open: `transaction()` / `inTransaction` on a closed libsql connection panics. It
  was not in this round's item list, so its skip in `tests/vercel-runs.test.ts` stays.
- `pragma()` is not guarded. SQLite halts a failing `PRAGMA journal_mode` (`OP_JournalMode` errors abort), so it is not
  left active, and `enableWal` already retries on `SQLITE_BUSY`. Replaying a journal-mode switch under `query_only`
  would try the switch again, which is unwanted.
- If the replay of a plain read itself hits `SQLITE_BUSY`, the statement stays active. In WAL a read gets BUSY only
  while the WAL index is being recovered.

### Requests

- **RUNS:** please review the comment I put in place of the skip in `tests/vercel-runs-claims.test.ts:81-82`.
- **Lead / research owner:** the request from RUNS phase 2 still stands. Deferred read-then-write transactions such as
  `saveBriefForRun` fail at once with `SQLITE_BUSY*` under contention, on both drivers. The connection now recovers on
  libsql too, but `.immediate()` would wait for the lock instead of failing the run.

## GATE (final round 1)

Verification only. No source file was edited; this section is the only change. Everything ran from PowerShell at the
repo root (Windows 11, Node 24.14.1) on the working tree the owners left after the review fixes: 36 modified + 42
untracked paths (78 `git status --short` entries), the same 78 after the gate. None of `TURSO_*`, `SDR_DB_DRIVER`,
`SDR_DB_PATH`, `SDR_PASSWORD`, `SDR_SESSION_SECRET`, `CRON_SECRET`, `SDR_RUN_TIMEOUT_MS`, `SDR_ALLOWED_HOSTS`,
`SDR_ALLOW_CLOCK_OVERRIDE`, `VERCEL*`, `NODE_OPTIONS` or a provider key was set in the shell (checked by name only).
`.env` was not opened.

**Result: PASS.** Every step passed. One environmental interruption: the laptop went into Windows Modern Standby
twice during the gate (System log, Kernel-Power 506/507: 08:47:20 → 09:32:48 and 09:48:21 → 11:16:30). The first
`npm run acceptance` lost 4 checks in `acceptance:flow` to it (details in step 3). The full `npm run acceptance` was
rerun and every part passed.

### Files changed

- `docs/vercel/HANDOFF.md`: this section only.
- Scratch files (outside the repo, in the session scratchpad): an EPERM audit preload and its classifier, and a
  driver probe. Command output went to `%TEMP%\gate-final-*.txt`.

### 1 and 7. `./data` untouched

`(Get-FileHash data/sdr.sqlite -Algorithm SHA256).Hash` = `6AA94DFD2B6423379D0D0CE9F517497C73F594F0C498961107B51D0984D2F582`
before the first step and after the last. The `data/sdr.sqlite*` last-write times (11/19 23:10, 11/20 00:32) predate
the gate (started 08:40). `npm run build` ran with `SDR_DB_PATH` pointed at a fresh temp folder as a guard, and the
folder was still empty afterwards. Every server came from `scripts/lib/server.mjs` with a temp DB.

Processes: afterwards no `next`, vitest, worker, headless or playwright Chrome process is running (0 matches on
command lines containing `sdr_tool`, `next/dist`, `vitest`, `playwright`, `headless` or `remote-debugging`). The only
`node.exe` processes are two that predate the gate and belong to other desktop apps. The non-headless Chrome
processes are the user's own browser.

### 2. Typecheck

| Command | Result |
|---|---|
| `npm run typecheck` | exit 0, 0 errors |

### 3. Pilot gate E1 (docs/pilot/IMPLEMENTATION_PLAN.md §E1; E2 skipped as instructed)

| Command | Result |
|---|---|
| `$browser = @(git grep -l -e "browser-harness" -e "ui-brief-layout-fixtures" -e "chromium" -- "tests/*.test.ts")` | the same 6 suites (also with `--untracked`; also the same 6 that import playwright-core) |
| `npx vitest run @($browser \| ForEach-Object { "--exclude=$_" })` | **127 files, 2221/2221 passed, 0 skipped, 0 failed** |
| each browser suite alone (`ui-browser`, `ui-facility-layout`, `ui-research-brief-layout`, `ui-research-edit`, `ui-research-layout`, `workflow-browser`) | 17/17, 10/10, 12/12, 7/7, 19/19, 14/14 = **79/79**, each on its first run |
| `npm run build` (guard: `SDR_DB_PATH` in an empty temp folder, removed afterwards) | exit 0, build `HGZIFUnaWxM8QdikTCmpK`. "Experiments: proxyClientMaxBodySize: 22020096", "ƒ Proxy (Middleware)"; `/login`, `/setup` and `/api/cron/runs` dynamic. Only warning: the pre-existing one about a `package-lock.json` in the user's home folder. Guard folder still empty. |
| static scans: territory/rep literals, seed-company literals, type sizes (also `--untracked`), icon sizes (also `--untracked`), `git grep -n --untracked -i "openai" -- src scripts package.json` (also without `--untracked`) | all print nothing |
| amended bundle scan over `.next/static` (plan §G7: key VALUES, i.e. the Anthropic key prefix followed by key characters, or a key name assigned a value) | prints nothing. Sanity check: the bare key names do occur in 6 of the 52 files, so the scan does read the bundle. |
| test-results key-value scan (70 files); the same scan on `docs/pilot/HANDOFF.md` and on this file | print nothing |
| `npm run test:mock-anthropic` | **68/68** |
| `npm run e2e:api` | **256/256** |
| `npm run e2e:ui -- --shots <temp folder>` | **49/49** on the first run. The known locator race at `e2e-ui.mjs:211` did not occur this time. |
| `npm run acceptance`, first run | visual PASS, **flow 62/66 (FAIL)**, sop 31/31, data 78/78 (5 files), first-use 30/30, interrupted 13/13 |
| `npm run acceptance`, full rerun | visual PASS, flow **66/66**, sop 31/31, data 78/78 (5 files), first-use 30/30, interrupted 13/13: **all PASS** |

The first run's 4 failures were all at one viewport, "populated Calls 1366x768": routing line under the number, ≥ 32 px
plus a hairline, due-banner line 2, and no horizontal scroll. The first of the four reports
`page.goto: net::ERR_NETWORK_IO_SUSPENDED` on `/campaigns/<id>`. The other three have no data because that page never
loaded. Chrome returns that error when the operating system suspends network I/O. The flow step took 2755 s instead
of about 35 s, it ended at 09:33:04, and the machine left Modern Standby at 09:32:48. The same checks passed at
840x900 and 390x844 in that same run, and all 66 passed in the rerun. This was the environment, not the code.
The rerun's sop step also spanned the second standby (5682 s) and still passed.

Pilot pass criteria still hold: `CREDIBILITY_RULES_VERSION = 3` (`src/lib/review/version.ts:10`). Migration 4 is the
last one, and `src/lib/db/migrations.ts` has no diff from HEAD.

### 4. Vercel additions

| Command | Result |
|---|---|
| `npm run test:libsql` | **127 files, 2220 passed, 1 skipped** (6 browser suites excluded). The skip is `tests/vercel-runs.test.ts:902` "a closed database stops the renewal timer…", the open DRIVER request (closed-connection panic). The multi-process claims test now runs on libsql and passes. Confirmed with `npm run test:libsql -- tests/vercel-runs.test.ts tests/vercel-runs-claims.test.ts --reporter=verbose`: 37 passed, 1 skipped. |
| EPERM audit: the same `npm run test:libsql`, with a scratch preload (`NODE_OPTIONS=--import=<scratchpad file>`, removed afterwards) that logs every error `fs.rmSync` / `fs.unlinkSync` throws before the repo's setup file sees it | same result (127 / 2220 / 1 skipped). 1074 errors logged: 621 `rmSync` EPERM and 438 `unlinkSync` EBUSY on temp `sdr-*` `.sqlite` / `-wal` / `-shm` files, and 15 `rmSync` EPERM on temp `sdr-*` folders. **0 other codes or paths.** `tests/setup/libsql-eperm.ts` patches only those two functions and tolerates only EPERM/EBUSY on temp test DB files or folders. Nothing else is hidden. |
| `$env:SDR_DB_DRIVER="libsql"; npm run e2e:api`, then `Remove-Item env:SDR_DB_DRIVER` (confirmed unset) | **256/256** |
| driver probe (scratch script: `startServer` from `scripts/lib/server.mjs`, temp DB, `GET /api/workspace`, then the server process's loaded native modules) | with `SDR_DB_DRIVER=libsql`: 200, `@libsql/win32-x64-msvc/index.node` loaded and no better-sqlite3 binary. With it unset: 200, only `better-sqlite3/prebuilds/win32-x64.node`. Server stopped and temp folders removed. |
| `npm run e2e:auth` | **83/83** (A: sign-in on; B: `VERCEL=1` without a password). The summary JSON contains none of the generated throwaway values. |
| new test files named in HANDOFF, run together (`npx vitest run <19 files> --reporter=verbose`) | **19 files, 258/258.** Each file's count matches its owner's latest claim: db-libsql-compat 23, db-no-named-params 2, db-positional-params 8, db-foreign-keys 5, db-bootstrap-concurrency 5, db-driver 6, db-harness-env 3, db-statement-counts 3, db-libsql-settle 23, vercel-config 33, auth-session 52, auth-proxy 14, auth-handle 10, auth-routes 17, auth-pages 6, vercel-runs 36, vercel-cron 8, vercel-routes 2, vercel-runs-claims 2. `scripts/e2e-auth.mjs`, `scripts/test-libsql.mjs` and the 4 helpers exist. |

### 5. Static checks

| Check | Result |
|---|---|
| `libsql` pinned exactly | `package.json:39` `"libsql": "0.5.29"`; `package.json:58` `"@libsql/linux-x64-gnu": "0.5.29"` (optionalDependencies) |
| lockfile | root pins as above. `node_modules/@libsql/linux-x64-gnu` 0.5.29, os linux, cpu x64, optional. `node_modules/libsql` 0.5.29. |
| `vercel.json` | exactly `{ "regions": ["iad1"], "crons": [{ "path": "/api/cron/runs", "schedule": "* * * * *" }] }` (DESIGN §4) |
| `next.config.ts` | `serverExternalPackages: ["better-sqlite3", "libsql", "exceljs"]`; `outputFileTracingIncludes: { "/**": ["./node_modules/libsql/**/*", "./node_modules/@neon-rs/load/**/*", "./node_modules/@libsql/linux-x64-gnu/**/*"] }`; plus `experimental.proxyClientMaxBodySize` 21 MB (CONFIG review fix) |
| `src/proxy.ts` | exists; there is no `src/middleware.ts` |
| no object-bound named params | `tests/db-no-named-params.test.ts` 2/2 |
| `git grep -n -i openai -- src scripts package.json` | prints nothing (also with `--untracked`) |
| hard-coded secrets, tracked + untracked (git-ignored files such as `.env` not read) | Anthropic-prefix key strings appear only as obvious fakes in tests (`…PARTONE`, `…SECRETPART1`, `…TESTSECRETPART1`, `…not-a-real-key`, a redaction sample) and a `...` usage comment in `scripts/live-batch.mjs:5`. `SDR_PASSWORD` / `SDR_SESSION_SECRET` / `CRON_SECRET` / `TURSO_AUTH_TOKEN` get literal values only in tests (`test-password-not-real`, `test-password-rotated`, `test-secret-…`, `test-…-zz9`, `test-cron-secret-placeholder…`, `PLACEHOLDER_TOKEN`, `placeholder…`). `scripts/e2e-auth.mjs:24-29` generates random per-run values. No `process.env.<secret> =` in src or scripts. Docs and `.env.example` use placeholders only (`your-anthropic-api-key`, `your-apollo-api-key`, `libsql://your-database-your-org.turso.io`, `test-key`). |
| `.next/static` (52 files) | no Anthropic key prefix, no key name assigned a value, none of the names `SDR_PASSWORD` / `SDR_SESSION_SECRET` / `CRON_SECRET` / `TURSO_AUTH_TOKEN` / `TURSO_DATABASE_URL` at all, no `libsql://`, no `process.env.(SDR_\|TURSO_\|CRON_\|ANTHROPIC\|APOLLO\|VERCEL)` read |
| `test-results` after the runs | no key value and no secret name assigned a value |
| `docs/DEPLOY_VERCEL.md` | exists (265 lines). It names every variable in the fixed list and every variable DESIGN.md uses: `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `SDR_DB_DRIVER`, `SDR_DB_PATH`, `SDR_PASSWORD`, `SDR_SESSION_SECRET`, `CRON_SECRET`, `SDR_RUN_TIMEOUT_MS`, `SDR_ALLOWED_HOSTS`, `SDR_ALLOW_CLOCK_OVERRIDE`, `ANTHROPIC_API_KEY`, `APOLLO_API_KEY`, `VERCEL`, `VERCEL_ENV`, `VERCEL_URL`, `VERCEL_BRANCH_URL`, `VERCEL_PROJECT_PRODUCTION_URL`. The one exception is `SDR_DB_MODE`: DESIGN §1 marks it "optional later (not default)", it is not in the fixed list, and nothing in src reads it, so documenting it would describe a setting that does nothing. `SETUP.md:27,77` link the guide. |

### 6. Spec conformance (DESIGN.md §1–§4, bullet by bullet)

Every bullet is implemented. The two deliberate deviations (`after()` only when `VERCEL` is set; Secure cookie only on
https / Vercel) are documented and keep local behaviour unchanged. None is missing.

| § | Bullet | Where |
|---|---|---|
| 1 | `libsql@0.5.29` exact + `@libsql/linux-x64-gnu@0.5.29` optional, in the lockfile; better-sqlite3 kept | `package.json:39,58`; lockfile as in §5 |
| 1 | `TURSO_DATABASE_URL` → remote wrapper with `authToken`, no WAL/busy_timeout pragmas | `src/lib/db/index.ts:25-27` (`dbDriver`), `:155-159` (`openRemoteDb`: wrapper + migrate only), `:168-176` (`getDb`); `src/lib/db/libsqlCompat.ts:495-500` |
| 1 | `SDR_DB_DRIVER=libsql` → local wrapper; else better-sqlite3 | `index.ts:137-148` |
| 1 | Vercel without Turso → `/tmp/sdr.sqlite`, never mkdir outside tmp, "Storage is temporary" | `index.ts:47,53-56,89-102`; `src/lib/hosting.ts:26-31`; `src/components/shell/StorageNotice.tsx:20`; `src/app/layout.tsx:28` |
| 1 | Wrapper: savepoint nesting, `.deferred/.immediate/.exclusive`, promise guard | `libsqlCompat.ts:620-650` (variants `:630-632`, nested SAVEPOINT `:640-642`, guard `:645-647`, undo `:659-676`) |
| 1 | Positional-only binding; TypeError on lone object / Buffer / Date / boolean, nothing coerced; named SQL refused | `libsqlCompat.ts:272-296` (`checkValue`, `bindValues`), `:536` (named SQL at `prepare()`), counts `:341-342` |
| 1 | Strip `_metadata` / `duration`; `db.name` = path / URL; `get()` on a writer throws; `pluck` / `pragma simple` | `:312,392` and `:377` (run returns only `changes`/`lastInsertRowid`); `:499,503` (`redactUrl` `:471`); `:347` (`NOT_READER_ERROR` `:270`); `:426-429`, `:604-611` |
| 1 | Named-param call sites converted + grep test | `tests/db-no-named-params.test.ts` 2/2 (TypeScript-parser scan of src); `tests/db-positional-params.test.ts` 8/8 |
| 1 | `activeBlockFor(...).get(campaignId ?? null)` through the wrapper | `src/lib/calls/queue.ts:529`; a lone null binds positionally (`libsqlCompat.ts:279,288-296`); suite green on libsql |
| 1 | FK: explicit child deletes where ON DELETE CASCADE is relied on; test with FK off | Re-checked: the 6 DELETEs in src (`discovery.ts:736`, `references.ts:117`, `decisions.ts:129,143`, `duplicates.ts:454`, `saved/load.ts:640`) hit only tables no FK references, so none rely on a cascade. `tests/db-foreign-keys.test.ts` 5/5 runs each path with `foreign_keys = OFF` and checks `foreign_key_check`. |
| 1 | Migrations in one `BEGIN IMMEDIATE` with a re-read; log statement count/duration; corpus load measured | `index.ts:71-81`; `src/lib/batch/bootstrap.ts:40,50,60-75` (remote only); measurements in DRIVER (phase 1); `tests/db-bootstrap-concurrency.test.ts` 5/5 |
| 1 | `db.name` keys keep working | `src/lib/server.ts:15`, `src/lib/batch/runner.ts:60,69`, `src/lib/batch/runs.ts:228,249` |
| 2 | `after()` for the run and the batch runner (throws outside a request → ignored) | `src/lib/batch/platform.ts:37-45` (`keepAlive`), `runs.ts:633-636` (`startRun`), `runner.ts:211`. Deviation (RUNS): registered only when `VERCEL` is set, so local Ctrl+C does not wait for research. |
| 2 | `maxDuration = 800` on the 8 routes | `api/research`, `api/discover`, `api/batch/launch`, `api/batch`, `api/workspace`, `api/runs/[id]/retry`, `api/briefs/[id]/select-site`, `api/cron/runs` (`route.ts:19`); `tests/vercel-routes.test.ts` 2/2 |
| 2 | Run budget ≤ 700 s on Vercel, `SDR_RUN_TIMEOUT_MS` override, documented | `runs.ts:88-94` (soft deadline `:101-103`); `docs/DEPLOY_VERCEL.md` "Research runs on Vercel"; `SETUP.md` config table |
| 2 | Leases on Vercel: no pid liveness, ~3 min / 30 s, atomic claims | `runs.ts:66-78`; `:443-453` (`:451`); `:559-569` (`claimRunRow`: conditional UPDATE + `changes !== 1` → null), `:538-546` (give-up, conditional) |
| 2 | `GET /api/cron/runs`: Bearer `CRON_SECRET`, 401 otherwise, exempt from the password gate; orphaned-queued ~90 s | `src/app/api/cron/runs/route.ts:21-26`; `src/lib/batch/cron.ts:30-45`; `vercel.json`; `src/proxy.ts:26` (matcher), `src/lib/auth/env.ts:47-51`; `runs.ts:105-111` |
| 2 | Per-process maps stay per-instance optimisations | `runs.ts:203-211`, `runner.ts:51-56`, `server.ts:5-18` |
| 3 | `SDR_PASSWORD` required on Vercel; `SDR_SESSION_SECRET` optional, else derived from the password with HMAC | `src/lib/auth/env.ts:41-44`; `src/lib/auth/session.ts:35-44` |
| 3 | `src/proxy.ts` (Node runtime); cookie `sdr_session` = `exp.hmac`; API 401 `{error, code:"unauthorized"}`, pages → `/login?next=` (same-site only); matcher exclusions | `src/proxy.ts:17-27`; `session.ts:21-22,30,51-54` (verify `:60`), `sanitizeNext` `:113-128`; `src/lib/auth/gate.ts:19-27,34-35,38-52` |
| 3 | `/login` page; `POST /api/auth/login` (constant-time, delay, httpOnly Secure SameSite=Lax, 30 days); logout; Sign out | `src/app/login/page.tsx:18-23`, `LoginForm.tsx:47,59,63`; `src/app/api/auth/login/route.ts:23-38` (delay `session.ts:24` = 500 ms); `session.ts:154-170`, Secure on https / Vercel (`:131`); `src/app/api/auth/logout/route.ts:14-16`; `src/components/shell/AppHeader.tsx:41,50-72` |
| 3 | `handle()` re-verifies the session | `src/lib/http.ts:107-121,129` |
| 3 | No password: local open; Vercel → "Setup needed" page, APIs 503 `setup_required` | `env.ts:41-44`; `src/app/setup/page.tsx:13-26,53-55`; `gate.ts:44-47`; `http.ts:117` |
| 3 | Client `api()` 401 → `/login?next=current` | `src/lib/client/api.ts:34,44-49` |
| 3 | Harness unchanged locally + auth e2e | `e2e:api` / `e2e:ui` / `acceptance` green without a password; `npm run e2e:auth` 83/83 |
| 4 | `VERCEL_URL` / `VERCEL_BRANCH_URL` / `VERCEL_PROJECT_PRODUCTION_URL` allowed (hostnames); new 403 text | `http.ts:42-66,82` |
| 4 | `next.config.ts` externals + tracing includes | `next.config.ts` (see §5) |
| 4 | `vercel.json` | exact match (see §5) |
| 4 | Environment-aware setup text (Vercel: Settings → Environment Variables, then redeploy) | `src/lib/hosting.ts:17-19,40-90`; `src/components/research/liveResearch.ts`; `src/lib/research/claude.ts`, `runs.ts` / `discovery.ts` auth messages; Workflow guide CRM sentence (`src/components/workflow/guide.ts`) |
| 4 | CRM import capped at 4 MB on Vercel with a clear message | `hosting.ts:97-140`; `src/app/api/import/preview/route.ts:18-20,30`; `src/components/settings/CrmImport.tsx:151,163,236-254` |
| 4 | `SDR_ALLOW_CLOCK_OVERRIDE` ignored when `VERCEL` is set | `http.ts:157-158` |
| 4 | `docs/DEPLOY_VERCEL.md` (Turso db in `aws-us-east-1`, token, env vars per environment, separate Preview DB, password, `CRON_SECRET`, redeploy, verification); SETUP.md and `.env.example` updated | `DEPLOY_VERCEL.md:32-34` (Step 1, `aws-us-east-1`), `:56` (token), `:66` (Preview DB), `:77` (secrets), `:97` (env vars per environment), `:128` (redeploy), `:136` (sign in), `:151` (verification); `SETUP.md:27,77`; `.env.example` names every variable with placeholders |

### Not done, and why

- E2 (pilot capture) skipped, as the brief says.
- I did not change the machine's power settings. The standby-hit acceptance run was rerun in full, not patched.
- Remote Turso, Vercel Cron delivery, `after()` under Fluid compute and the Linux binary in the function bundle cannot
  be checked here (no account access, no libSQL server). The owners' "check after deploy" lists stand.

### Requests to other owners

None of these blocks the gate. They are still open from earlier sections:

- **DRIVER:** RUNS's review-fix request is still open. `transaction()` / `inTransaction` on a closed libsql connection
  panics in native code. It causes the one skip in `npm run test:libsql` (`tests/vercel-runs.test.ts:902`). Un-skip
  that test once it is fixed.
- **Harness owner (from AUTH, RUNS, CONFIG and GATE round 1):** `scripts/lib/server.mjs` `BLANK_BY_DEFAULT` still
  does not blank `SDR_PASSWORD`, `SDR_SESSION_SECRET`, `CRON_SECRET`, `VERCEL`, `VERCEL_ENV`, `VERCEL_URL`,
  `VERCEL_BRANCH_URL` or `VERCEL_PROJECT_PRODUCTION_URL`. The gate passed because none is set in the shell or picked
  up from `.env` (`e2e:api` / `e2e:ui` / acceptance ran open). One added there later would gate or switch those test
  servers.
- **QA / lead:** the `e2e:ui` locator race at `scripts/e2e-ui.mjs:211` (GATE round 1) is unchanged in the script. It
  did not fire this time.

## Lead note (2026-11-21)

The sections below were recorded by the follow-up owners and the combined gate (workflow run of 2026-11-20). The lead
committed the verified tree as `8bcc810` and pushed it after combined gate round 1, because every functional check passed
and the live site needed the Turso-aware build: the user had removed `SDR_DB_PATH` (following the setup guide) while the
pre-Vercel build was still deployed, which made every request fail. The one open gate item, `review-revalidate-perf` timing
out on libsql inside the full suite, is a speed regression from `06b5aed`, not a functional failure. The gate-fix agent's
run was interrupted when the session ended; its partial edits were saved and the work continues in a PERF section.
Deploy check after the push: Vercel status success; `/` answers 307 to `/login`, `/api/workspace` 401 `unauthorized`,
`/api/cron/runs` 401 (so `SDR_PASSWORD` and `CRON_SECRET` are set in Production). Turso itself is confirmed only by a
signed-in load.

## HARNESS (follow-ups after merge)

Closes the two harness requests from GATE (final round 1). Changed only `scripts/lib/server.mjs`, `scripts/e2e-ui.mjs` and `tests/db-harness-env.test.ts`. `scripts/e2e-auth.mjs` did not need to change. Everything ran from PowerShell on HEAD `e2a29a8` plus these three files. `./data` was not touched, `.env` was not read, and every value in tests and runs is a placeholder.

### What changed

- **`scripts/lib/server.mjs:27-50`**: `BLANK_BY_DEFAULT` now also lists `SDR_PASSWORD`, `SDR_SESSION_SECRET`, `CRON_SECRET`, `VERCEL`, `VERCEL_ENV`, `VERCEL_URL`, `VERCEL_BRANCH_URL` and `VERCEL_PROJECT_PRODUCTION_URL`. `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` were already there.
  - They are set to `""`, not deleted, so Next.js cannot fill them in from `.env*`. Every reader in src treats `""` as unset, including the AUTH owner's in-progress `src/lib/auth/env.ts`, which makes any `VERCEL_*` name or `TURSO_DATABASE_URL` fail closed. The list covers every one of those names.
  - Overrides are unchanged: a value in the scenario's `env` wins, and null or undefined removes the variable.
  - The `serverEnv` doc comment (`:64-71`) now says the same.
  - Result: an `e2e:api`, `e2e:ui`, acceptance or pilot-capture server is always open, local and on its own temp database unless a script passes a value.
- **`scripts/e2e-auth.mjs`**: unchanged. Its `BLANK_AUTH` plus the random per-run `PASSWORD`, `SESSION_SECRET` and `CRON` go through `env`, so they win over the new blanks.
- **`scripts/e2e-ui.mjs:168-173`**: new helper `referenceMatchLink(slot)` =
  `page.getByRole("region", { name: "Reference companies", exact: true }).locator('a[data-field="match-action"][href="<search>"]')`.
  - It is used at `:180` (World Pantry, formerly `:174`) and `:217` (Mary's Gone Crackers, formerly `:211`, the flaky step).
  - It can no longer resolve to the hidden history link inside the closed `<details>` in `ResearchLists.tsx`. Playwright's click waits until the reference row renders.
  - `.first()` is gone, so Playwright's strict mode now also fails the step if the row has more than one such link. The step checks at least as much as before.
- **Rest of `scripts/e2e-ui.mjs`**: no other `.first()` targets a link that also appears in a collapsed research history list. The others are on Calls, Campaigns, the search page or the phone menu.
- **`scripts/acceptance/*.mjs` and `scripts/screens.mjs`**: no `a[href="/research/searches|briefs/…"]` locators.

### Tests added (`tests/db-harness-env.test.ts`, 3 → 16)

- `BLANK_BY_DEFAULT` contains every Turso, sign-in and Vercel name.
- Each of the 10 names, set in the parent environment to a placeholder, comes out present and `""`. `SDR_DB_PATH` is still the temp file and `SDR_ALLOW_CLOCK_OVERRIDE` is still `1`.
- Each name is also `""` when the parent does not set it.
- `it.each` over the 8 sign-in and Vercel names: an explicit value wins whether or not the shell sets the name, and the other seven stay blank.
- The two e2e:auth scenarios' explicit env (A: password; B: `VERCEL=1` with no password) reach the server exactly as given.
- null or undefined in `env` still removes a variable.
- The child process starts with none of these names, so the developer's shell cannot change the outcome.

### Results

| Command | Result |
|---|---|
| `npx vitest run tests/db-harness-env.test.ts tests/ui-scripts-live-verify.test.ts` | 2 files, **23/23** (16 + 7) |
| `npm run typecheck` | exit 0 |
| `npm run build` (temp `SDR_DB_PATH` guard; guard folder still empty afterwards) | exit 0, BUILD_ID `eWMhdMLVBDYkObd3DitVZ` (the 08:43 gate build predated the merge) |
| `npm run e2e:api` | **256/256** |
| `npm run e2e:ui -- --shots <temp>`, 5 runs in a row | **49/49, 49/49, 49/49, 49/49, 49/49** |
| `npm run e2e:auth` | **83/83** |
| `e2e:api`, then `e2e:ui`, with all 8 new names set in the shell to placeholder values (removed afterwards) | **256/256** and **49/49**. The servers stayed open and local. Before this change they would have been gated (fail closed). |
| `npm run e2e:ui`, 15 more runs in a row | **15 of 15 at 49/49**. That is 21 of 21 runs across the session; the old rate was about 1 failure in 4 to 12 runs. |

No server, Chrome or vitest process from these runs is still running. The one vitest process still running, `tests/review-revalidate-perf.test.ts`, belongs to another owner. Temp logs and screenshots were deleted.

### Not done, and why

- **Not tested together with the other owners' changes.** They began editing auth, db and calls files mid-session, after my build. Those changes are not in the build. Please rerun `e2e:api`, `e2e:ui` and `e2e:auth` once all owners are done.
- **`SDR_ALLOWED_HOSTS` and `SDR_RUN_TIMEOUT_MS` are not blanked** (not in the brief).
  - `SDR_ALLOWED_HOSTS` only adds hosts to the allowlist; it cannot gate a server reached on 127.0.0.1. e2e:auth blanks it itself.
  - `SDR_RUN_TIMEOUT_MS` from the shell would shorten research runs in e2e. Blank it too if the lead wants that.
- **Temp folders are never removed.** The harness's `sdr-e2e-*` folders under `%TEMP%` (one per server, pre-existing behaviour) pile up: 386 now, from every session. I did not delete them, because other owners' runs may be using some.

## DB (follow-ups after merge)

Closes the GATE (final round 1) DRIVER request (closed-connection panic) and the request to make write transactions wait for the write lock. I edited only the files in my brief and changed no git state. `docs/vercel/HANDOFF.md` was not edited.

### What changed

**1. Closed connection never reaches native code** (`src/lib/db/libsqlCompat.ts`)

Probed first (scratch scripts, temp files only). With libsql 0.5.29, after `close()`:
- `inTransaction` and `interrupt()` panic (`Option::unwrap()` on `None`, process exit 127).
- `prepare` and `exec` throw a catchable TypeError.
- Statements prepared before `close()` still run, and still commit writes.

better-sqlite3 13.2.0 is the reference:
- `prepare`, `exec`, `pragma`, any transaction call, and statement `run`/`get`/`all`/`iterate`/`columns`/`bind` throw `TypeError("The database connection is not open")`.
- `inTransaction` is false.
- A second `close()`, `pluck`/`raw`/`safeIntegers` and `defaultSafeIntegers` do not throw.

Wrapper changes:
- `:277` `NOT_OPEN_ERROR`. `:511` own `isOpen` flag. `:529` `open` reads the flag. `:533` `inTransaction` is false when closed. `:538` `assertOpen()`.
- `assertOpen()` is called first in:
  - database `prepare` `:558`, `exec` `:571`, `pragma` `:631`, `runTransaction` `:671`, `interrupt` `:732`, and the unsupported `backup`/`serialize`/`function`/`aggregate`/`table`/`loadExtension`/`unsafeMode`;
  - statement `run` `:378`, `get` `:388`, `all` `:396`, `iterate` `:412` (at the call and before each native step), `columns` `:454`, `bind` `:469`.
- When closed, `raw` `:447`, `safeIntegers` `:460` and `defaultSafeIntegers` `:738` return their object without calling native code.
- `undo` `:692` does nothing when closed. `settle` uses the flag.
- `close()` `:719`: a second call does nothing. It rolls back a transaction still open, then sets the flag before the native close. libsql's native statements keep the connection, and its write lock, alive after `close()` until GC.
- Header note 8 (`:29`) describes this.
- Differences from better-sqlite3:
  - Creating `db.transaction(fn)` on a closed wrapper does not throw; calling it does. better-sqlite3 behaves the same way once a transaction has been made on that connection.
  - better-sqlite3 refuses `close()` while an iterator is open. libsql closes, so the wrapper's iterator throws the TypeError at its next step.

**2. Write transactions begin IMMEDIATE**

25 sites that were still deferred now use `.immediate()`. Line numbers are the `db.transaction(` lines.
- `src/lib/calls/facility.ts:392,548,585,617`
- `src/lib/calls/queue.ts:536,557,588`
- `src/lib/calls/save.ts:168`
- `src/lib/campaigns/campaigns.ts:316,724`, and `:661` (stored in `run`; the call at `:705` is now `run.immediate()`)
- `src/lib/crm/import.ts:442,1028`
- `src/lib/enrich/people.ts:313`
- `src/lib/research/briefStore.ts:70` (`saveBriefForRun`)
- `src/lib/research/company.ts:990`
- `src/lib/research/discovery.ts:692`
- `src/lib/research/territory.ts:354,414`
- `src/lib/review/content.ts:119,250,780,986`
- `src/lib/review/decisions.ts:141`
- `src/lib/db/index.ts:197` (`tx()` helper, with a doc comment; it has no callers in src, tests or scripts)

Every one of these writes, so no transaction stays deferred and the read-only allowlist is empty. Already immediate and unchanged: migrate (`index.ts:80`), `batch/bootstrap.ts`, `batch/runner.ts`, `batch/runs.ts`, `review/revalidate.ts`, `saved/load.ts`.

- **Nesting:** better-sqlite3 ignores the mode when nested, and the wrapper does the same (`nested = depth > 0 || inTransaction` → SAVEPOINT). The `content.ts` passes run inside revalidation's IMMEDIATE transaction, so they were savepoints before and still are.
- **busy_timeout:** both local drivers get `busy_timeout = 5000` (`index.ts:130`), and the libsql wrapper also opens with `timeout: 5000` (`index.ts:143`). Tested for both drivers.

### Tests added

- `tests/db-libsql-compat.test.ts` now has 42 tests (was 23).
  - `:452` `describe.each(["better-sqlite3", "libsql"])`, 8 cases per driver, each opened through `openDb()` on a temp file:
    - `open` / `inTransaction` false;
    - `prepare`; `exec` (writes nothing on disk); `pragma` (rows and simple);
    - every transaction variant, made before or after close (the function never runs);
    - `close()` inside a transaction function (throws, or rethrows the function's own error; nothing committed);
    - pre-close statements' `run`/`get`/`all`/`iterate`/`columns`/`bind` throw, including INSERT ... RETURNING, and nothing is written (checked through a fresh connection);
    - non-throwing entry points.
  - `:562` libsql only: `interrupt()`; an iterator opened before close throws at its next step; unsupported methods report the closed connection first.
- `tests/db-write-transactions.test.ts` (new, 6 tests):
  - Static, using the TypeScript parser over src via `tests/helpers/sourceScan`: every `.transaction(...)` must begin `.immediate()`/`.exclusive()`, called at once or stored and only ever called that way. The only other option is a `READ_ONLY` entry (`file#function` → reason) plus a "never writes" comment at the call. Stale entries or entries without a reason also fail. A self-check covers every form.
  - Behaviour, on both drivers. A child process opens the same temp file with the same native driver and holds `BEGIN IMMEDIATE`. On the app's connection:
    - a deferred read-then-write fails at once with `SQLITE_BUSY` (under 2.5 s, not after busy_timeout);
    - `.immediate()` waits about 400 ms and then succeeds, reading the other writer's committed row.
  - Nested `.immediate()` / `.exclusive()` is a savepoint: an inner failure undoes only itself, an outer failure undoes everything.
- `tests/vercel-runs.test.ts:901`: "a closed database stops the renewal timer…" is no longer skipped.

### Results

| Command | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npx vitest run` (all 149 files, including the 6 browser suites), run 1 | 2598 passed, **1 failed**: `review-revalidate-perf` no-op full pass 13.0 s against its 12 s budget |
| `npx vitest run`, run 2 | **149 files, 2599/2599, 0 skipped** |
| `npm run test:libsql`, run 1 | 2519 passed, **1 failed**: same perf test hit the 30 s test timeout (full 23.8 s under load; every budget it measured passed) |
| `npm run test:libsql`, run 2 | **143 files, 2520/2520, 0 skipped** (was 1 skipped at the gate) |
| the 3 touched test files, on each driver | 84/84 (42 + 6 + 36) |
| `review-revalidate-perf` alone | passes on both drivers. better-sqlite3: full 3.7 s, no-op 3.7 s, call save 258 ms. libsql: full 6.8 s, no-op 8.5 s. |

The perf test's hot path doesn't change with my edits: nested passes were already savepoints, and an uncontended BEGIN IMMEDIATE costs the same as BEGIN. The failures look like CPU load from 143–149 parallel workers.

`SDR_DB_DRIVER` was unset after every libsql run. After the runs, no vitest or second-writer process was running. My leftover `sdr-compat-*` / `sdr-wtx-*` temp files were removed (older `sdr-compat-*` files from hours 06–08 predate this work and were left). A `next start` on port 64478 was running; I did not start it, so I left it.

### Not done, and why

- Turso (remote): no busy_timeout pragma there (the server doesn't support it). How long a remote `BEGIN IMMEDIATE` waits for another instance's write lock depends on the Turso server, and can't be checked without an account. Check after deploy with two instances writing at once.
- Behaviour change: a non-writing early return (an idempotent replay such as saveCall `existing()`, campaign `replay()`, CRM commit replay, or an existing call block) now waits up to 5 s for another writer instead of returning at once.
- On Windows, libsql still holds a file after `close()` while its native statements are alive (libsql 0.5.29 has no finalize). This existing behaviour is why `tests/setup/libsql-eperm.ts` exists; my change does not alter it.

### Requests to other owners

- **QA / lead:** `tests/review-revalidate-perf.test.ts` (not my file) failed once per full suite under load: its 12 s budget on better-sqlite3, the 30 s test timeout on libsql. It passes alone and on rerun. Consider a longer per-test timeout, or running it on its own.

## AUTH (follow-ups after merge)

Closes the AUTH items from GATE (final round 1): blank secrets, fail-closed hosting signals, and the doc notes. With no hosting variable and no password the local app stays open. Files touched: only the files on my list. `./data` was never accessed, and no server or Chrome process I started is still running.

### What changed

- **`src/lib/auth/env.ts`**
  - Blank-secret rule:
    - `:32` `secretValue()`: a value that is empty after `trim()` counts as unset. Any other value is returned exactly as given, never trimmed.
    - `:42` `sdrPassword()` and `:47` `sdrSessionSecret()` (new) use that rule.
  - Hosting signals:
    - `:37` `isSet()`: any non-empty value counts, with no trimming, so a stray `"0"` or a space still fails closed.
    - `:60` `VERCEL_SIGNALS` lists `VERCEL`, `VERCEL_ENV`, `VERCEL_URL`, plus `VERCEL_BRANCH_URL` and `VERCEL_PROJECT_PRODUCTION_URL`. I added the last two because the app already reads them in the host allowlist; this only makes the check stricter.
    - `:68` `onVercel()` is true when any of those is set.
    - `:74` `sharedDatabase()` is true when `TURSO_DATABASE_URL` is set.
    - `:79` `passwordRequired()` combines the two. `:83` `authMode()` now returns `setup_required` on any signal without a password.
  - Messages:
    - `:93` `setupPlace()` returns "vercel" or "local".
    - `:107` / `:111` hold the Vercel and local-Turso 503 texts, and `:115` `setupRequiredMessage(env)` picks one.
    - `:123` `SETUP_REQUIRED_MESSAGE` now has text that is correct in both places (on Vercel: redeploy; on this computer: `.env.local`, then restart). Callers that cannot pass the environment keep using it.
- **`src/lib/auth/gate.ts:46`**: the proxy's 503 now uses `setupRequiredMessage(env)`, so it names the right place.
- **`src/lib/auth/session.ts:40`**: `sessionKey()` uses `sdrSessionSecret()`. A blank secret falls back to the key derived from the password, so setting one signs nobody out.
- **`src/app/setup/page.tsx`**
  - `:65`: on this computer with Turso and no password, the page renders `LocalTursoSetup` (`:102`). It says: add `SDR_PASSWORD` to `.env.local` and restart, or remove `TURSO_DATABASE_URL`. It lists names only.
  - `:13-16`: the `SDR_PASSWORD` text now says a blank or spaces-only value counts as not set.
  - `:82`: the open-mode text mentions Turso.
  - The Vercel page is otherwise unchanged.
- **`src/app/login/page.tsx:15-16`**: comment only. Its behaviour follows `authMode()`.
- **`docs/DEPLOY_VERCEL.md`**
  - `:81`: a blank or spaces-only password counts as not set; any other value is used exactly as entered.
  - `:142`: only `/login`, `/setup`, `/api/auth/*` and `/api/cron/*` (which needs `CRON_SECRET`), plus static files, answer without signing in.
  - `:181-189`: which variables make the app treat itself as hosted, including Turso on your own computer.
  - `:265`: the first batch's discovery searches may start up to a minute after the briefs finish (the next cron call).
  - `:269`: the cron response is counts only: `ok`, `requeued`, `started`, `batchRunnerStarted`, `queued`, `running`. I checked these names in `src/lib/batch/cron.ts` (`CronRunsSummary`).
  - The Troubleshooting row for Setup needed covers both cases.
- **`SETUP.md:23,81,82`** and **`.env.example:45-46,53`**: the blank-password rule and the Turso rule. Placeholders only.

### Places that check VERCEL and stay as they are (not about who gets in)

- **`src/lib/http.ts` `authFailure()` (~`:107-121`)**: it calls `authMode()`, so it already applies both new rules. Its 503 uses the shared `SETUP_REQUIRED_MESSAGE` text. **Optional, for the owner of http.ts:** use `setupRequiredMessage()` at `:117` to give the place-specific text, and update the comment above it, which still says "on Vercel without a password".
- **`src/lib/http.ts` `requestNow()` clock override (`:158`)**: test-only, off unless `SDR_ALLOW_CLOCK_OVERRIDE=1`, and not about sign-in, so I left it on `VERCEL`. If the owner wants it to fail closed when VERCEL is hidden, they could use `onVercel()` from `@/lib/auth/env`.
- **`src/app/api/auth/login/route.ts:25,33`** (not my file): uses the shared constant, which now reads correctly. Optional: use `setupRequiredMessage()`. Its `onVercel()` call for the Secure cookie now picks up the broader signals automatically.
- **`src/proxy.ts:5-8`** header comment still says "not on Vercel" / "on Vercel without SDR_PASSWORD". Behaviour is correct (it goes through `gateDecision`); only the comment is out of date.
- **`src/lib/hosting.ts`**
  - `hostingFromEnv()` only chooses wording for provider hints.
  - `storageIsTemporary()` must mirror `storageMode()` in `src/lib/db` (`tests/vercel-config.test.ts` checks every combination).
  - Neither decides access, so both stay on VERCEL.
- **`src/lib/batch/platform.ts` `onVercel()`** (leases, `after()`, run budgets) and **`src/lib/db/index.ts`** (`storageMode`, the `/tmp` path): they set limits and storage, not access. Widening them would change how runs and storage behave locally (RUNS and DRIVER own those), so I left them.

### Tests added

- **`tests/auth-env.test.ts` (new, 74 tests)**:
  - blank values (`""`, spaces, tabs, line breaks, NBSP, BOM, Unicode spaces) for the password and the session secret;
  - non-blank values used exactly, with no trimming;
  - each hosting signal alone, and the local default (nothing set, all blank, unrelated variables only);
  - "0", "false" and whitespace signal values;
  - the place-specific and shared messages, never containing a value;
  - `gateDecision`, the real `proxy()` and `handle()` for each signal.
- **`auth-session` +9**: rows in the mode table and `onVercel` / `sdrPassword` cases.
- **`auth-proxy` +11**: five more modes in the paths × cookie table, plus a `proxy()` test with local Turso. Every gate variable is now cleared before each test.
- **`auth-routes` +3**: a blank password gives 409 locally and 503 when hosted (VERCEL, VERCEL_ENV, Turso); a password with spaces at the ends must be typed exactly; login with local Turso gives 503. Also a Secure cookie when only `VERCEL_ENV` is set.
- **`auth-pages` +3**: the Vercel page with `VERCEL_ENV` or `VERCEL_URL` alone or a blank password; the local-Turso page (`.env.local`, restart, no redeploy, no values); the open default.
- **`auth-handle`**: no new tests; it now clears every hosting variable before each test.

### Results

- `npm run typecheck`: exit 0, 0 errors.
- `npx vitest run tests/auth- tests/vercel-`: 11 files, **280/280**. PowerShell does not expand `tests/auth-*`, so I used Vitest's substring filters.
- `npx vitest run` (full suite, browser suites included): **148 files, 2593/2593**.
- `npm run test:libsql`: **142 files, 2514 passed, 0 skipped**.
- `npm run build`, with `SDR_DB_PATH` in an empty temp folder (still empty afterwards, then removed): exit 0, build `7luI1C74jmehI1FkudGGN`. I waited until the harness owner's `e2e:ui` run had finished before building.
- `npm run e2e:auth`: **83/83**.
- Scratch probe against that build (outside the repo; placeholder `libsql://placeholder-db.invalid`, so no real host): **14/14**.
  - Local Turso with an empty or whitespace password: `/calls` goes to `/setup`; `/api/workspace` answers 503 naming `.env.local`; `/setup` shows the local text with no values; login answers 503 with no cookie.
  - Local with a whitespace password and no Turso: still open (200).

### Not done, and why

- **`scripts/e2e-auth.mjs`** (not my file) has no local-Turso scenario. The unit tests and the 14/14 probe cover it. Optional for the harness owner: a scenario C with `TURSO_DATABASE_URL=libsql://placeholder-db.invalid` and no password. The proxy answers before any database access, so the server never contacts the placeholder host.
- **Harness:** any of `VERCEL_ENV`, `VERCEL_URL`, `VERCEL_BRANCH_URL` or `VERCEL_PROJECT_PRODUCTION_URL` in the shell or `.env.local` now locks a test server, not only `VERCEL`. `scripts/lib/server.mjs` `BLANK_BY_DEFAULT` should blank all five, plus `SDR_PASSWORD`. That file was being edited by its owner during this round.
- **`docs/vercel/DESIGN.md` §3** says "No password configured: local (no VERCEL) → open". The code is now stricter: local Turso without a password also fails closed, as the brief asked. The lead may want to note this change from the spec there; I did not edit DESIGN.md.

### DB round 2

- **Reviewer finding (low, confirmed and fixed):** on a closed libsql connection, `prepare()` checked the SQL text before the open flag. SQL with more than one statement threw a RangeError, and SQL with named parameters threw the wrapper's named-parameter TypeError. better-sqlite3 throws `TypeError("The database connection is not open")` for both. `assertOpen()` now runs right after the argument-type check (`src/lib/db/libsqlCompat.ts`, `prepare`). Native code was never reached before or after.
- **Same kind of problem, also fixed.** These checks read only the wrapper's own flags, so they run before the open check, in better-sqlite3's order:
  - `get` / `all` / `iterate`: the "This statement does not return data" check now comes before the open check, as in better-sqlite3's STATEMENT_START.
  - `columns()`: now throws better-sqlite3's "The columns() method is only for statements that return data" before the open check. Nothing in `src` calls it.
  - `pragma()`: `null` options now count as `{}`, and a `simple` that is not a boolean throws `Expected the "simple" option to be a boolean`, as in better-sqlite3. No `src` call site passes options.
  - Header item 8 of the module now describes this order.
- **Tests:** two new cases in the closed-connection block of `tests/db-libsql-compat.test.ts`, run on both drivers:
  1. `prepare()` reports the closed connection before looking at the SQL: several statements, `:a`, `@a`, `$a`, empty, invalid.
  2. Argument and returns-data errors still come first, as in better-sqlite3.
  - Before the fix, the libsql variants failed and the better-sqlite3 variants passed. After it, 46/46 pass.
- **Counts:**
  - `npm run typecheck`: clean.
  - `npx vitest run`: 2600 passed, 3 failed, 0 skipped (2603 tests, 149 files).
  - `npm run test:libsql`: 2521 passed, 3 failed, 0 skipped (2524 tests, 143 files).
  - DB files plus `tests/vercel-runs.test.ts`: 161/161 on each driver.
- **The 3 failures are not from DB:** they are in `tests/auth-env.test.ts`, `tests/auth-pages.test.ts` and `tests/auth-proxy.test.ts` ("this computer with Turso" cases). `src/lib/auth/env.ts` `setupPlace()` now returns `"vercel" | "either"`, but those tests still expect `"local"`. The auth owner needs to update the tests or the function.
- **Known gap, left as is:** `pluck()` and `raw()` on a statement that returns no data throw a TypeError in better-sqlite3 but not in the wrapper, whether the connection is open or closed. It is not a closed-connection issue and never reaches native code. Any `src` call that hit it would already fail on the default better-sqlite3 driver.

### AUTH round 2

Fixed after the adversarial review. Only AUTH-owned files were changed.

**1. Password rule for `.env.local`.** The old docs said a non-blank `SDR_PASSWORD` is "used exactly as typed". That is not true for `.env.local`: Next's .env loader (`@next/env`) changes some values before the app sees them.
- Unquoted values lose their edge spaces.
- An unquoted `#` cuts off the rest of the value, even with no space before it.
- `$NAME` is replaced with another variable's value, with no quotes, single quotes or double quotes.
- Inside double quotes, `\n` becomes a line break and `\"` keeps its backslash.

The rule everywhere is now: blank or spaces-only counts as unset; in `.env.local`, write the password in double quotes and leave out `$`, `\` and `"`. The app itself still never trims a non-blank password.
- **`.env.example` and `SETUP.md`:** one line each.
- **`docs/DEPLOY_VERCEL.md`:** Step 4 says "The app never trims any other value, so check that no space was pasted at the start or end". It no longer promises anything about Vercel's settings page, which I could not verify. The "Setup needed" section has a paragraph on the `.env.local` rule, and there is a new troubleshooting row for "sign-in always answers 'That password is not right'" on your own computer.
- **`/setup`:** the Vercel page says the password is never trimmed; the Turso page gives the `.env.local` rule.
- **New `tests/auth-env-file.test.ts` (7 tests):** runs `@next/env` in a child process on a temp `.env.local`, for both `next start` and `next dev`. It checks that the recommended form arrives unchanged and is accepted, that each warned-about change happens, and that the three docs state the rule.

**2. Turso-only setup text names both places.**
- `setupPlace()` now returns `"vercel" | "either"`, where `"either"` means no Vercel variable is set. With only `TURSO_DATABASE_URL`, the server can't tell your computer from a Vercel deployment that doesn't expose Vercel's system variables.
- `SETUP_REQUIRED_MESSAGE_LOCAL` is renamed `SETUP_REQUIRED_MESSAGE_TURSO`. It now says: add `SDR_PASSWORD` on this computer to `.env.local` and restart, or on Vercel in Project → Settings → Environment Variables and redeploy.
- `/setup` uses `TursoSetup` for that case, with both places in each step. The Vercel text and the local-open default are unchanged.
- Tests updated in `tests/auth-env.test.ts`, `tests/auth-pages.test.ts` and `tests/auth-proxy.test.ts`. On the round-1 code, the new and updated tests gave 7 failed out of 90; now 90/90 pass.

**Results:**

| Command | Result |
|---|---|
| `npm run typecheck` | clean |
| `npx vitest run tests/auth- tests/vercel-` | 287/287 (12 files) |
| `npx vitest run` | 2610/2610 (150 files) |
| `npm run test:libsql` | 2531/2531 (144 files) |
| `npm run e2e:auth` | 83/83 |

**For the lead: stale comments and spec outside AUTH's files.** They still describe the VERCEL-only rule:
- `src/proxy.ts:5`: replace with `no SDR_PASSWORD, no hosting signal   everything open, exactly as before`.
- `src/proxy.ts:8`: replace with `hosting signal, no SDR_PASSWORD   fail closed: /api/* -> 503 {error, code:"setup_required"}, pages -> /setup`.
- `src/proxy.ts`: also add one line defining a hosting signal: `VERCEL`, `VERCEL_ENV`, `VERCEL_URL`, `VERCEL_BRANCH_URL`, `VERCEL_PROJECT_PRODUCTION_URL` or `TURSO_DATABASE_URL` non-empty (see `passwordRequired()` in `src/lib/auth/env.ts`).
- `src/lib/http.ts:105`: replace with "…or 503 `setup_required` when a password is required (a Vercel variable or `TURSO_DATABASE_URL` is set) but none is configured; a blank or spaces-only `SDR_PASSWORD` counts as none."
- `docs/vercel/DESIGN.md:32`: replace with "No password configured (unset, or blank after trimming): no hosting signal → open as today; any of `VERCEL`, `VERCEL_ENV`, `VERCEL_URL`, `VERCEL_BRANCH_URL`, `VERCEL_PROJECT_PRODUCTION_URL` or `TURSO_DATABASE_URL` non-empty → fail closed (Setup needed page; APIs 503 `setup_required`)."
- `docs/vercel/DESIGN.md`, §3 first bullet: "required on Vercel" becomes "required on Vercel and with `TURSO_DATABASE_URL`".
- `scripts/lib/server.mjs:31` needs no change: the harness also blanks `TURSO_DATABASE_URL`.

## GATE (combined, round 1)

Verification only. No source, test, script or doc file was edited, including this file: the lead appends this section. Everything ran from PowerShell at the repo root (Windows 11, Node 24.14.1). The tree under test was HEAD `e2a29a8` plus the follow-ups (32 modified + 3 untracked = 35 `git status` entries). A SHA-256 manifest of every changed or untracked file was identical before and after the gate, so no other owner changed a file while it ran. None of `TURSO_*`, `SDR_DB_DRIVER`, `SDR_DB_PATH`, `SDR_PASSWORD`, `SDR_SESSION_SECRET`, `CRON_SECRET`, `SDR_RUN_TIMEOUT_MS`, `SDR_ALLOWED_HOSTS`, `SDR_ALLOW_CLOCK_OVERRIDE`, `VERCEL*`, `NODE_OPTIONS` or a provider key was set in the shell (checked by name only). `.env` was not opened.

**Result: FAIL on one item.** `npm run test:libsql` fails reproducibly on `tests/review-revalidate-perf.test.ts` (30 s timeout). The failure is already in HEAD `e2a29a8` and was not introduced by the follow-ups (details in §5). Everything else passed. One flake: on the default driver the same perf test failed once and passed on the rerun (§3).

One environmental interruption: the laptop was in Modern Standby from 12:12:45 to 19:28:06 (Kernel-Power 506/507) while `npm run typecheck` ran. Typecheck still exited 0 with no errors, and everything after it ran without standby (19:28 to 20:04). There was no `ERR_NETWORK_IO_SUSPENDED`. The machine was on battery (Balanced plan, 82%) for the whole gate.

### Files changed

- None in the repo. Regenerated outputs: `test-results/pilot-after/**`, `test-results/acceptance/**` (r2c included), `test-results/after`, `test-results/compare`, `test-results/screens`.
- Scratch, outside the repo: a secret-value scanner, an EPERM audit preload and its classifier, and a driver probe. Command output went to `%TEMP%\gate-combined-*.txt`.
- For the perf comparison I made temporary `git archive` exports of `58fb28d`, `06b5aed`, `19ea272` and `e2a29a8` under `%TEMP%`, each with a `node_modules` junction. The junctions were removed with `rmdir` first and the folders deleted afterwards. Git state was not touched.

### 1 and 7. `./data` untouched, no stray processes

| File | SHA-256 before = after |
|---|---|
| `data/sdr.sqlite` | `6AA94DFD2B6423379D0D0CE9F517497C73F594F0C498961107B51D0984D2F582` |
| `data/sdr.sqlite-shm` | `FD4C9FDA9CD3F9AE7C962B0DDF37232294D55580E1AA165AA06129B8549389EB` |
| `data/sdr.sqlite-wal` | `E3B0C44298FC1C149AFBF4C8996FB92427AE41E4649B934CA495991B7852B855` (empty) |

- Last-write times are still 11/19 23:10 and 11/20 00:32.
- Both builds ran with `SDR_DB_PATH` pointed at a fresh temp folder. Each folder was still empty afterwards and then removed.
- `test-results/pilot-baseline/workspace-copy.sqlite` is still `E807B7F0…4755`.
- `test-results/pilot-before/` was not touched: 112 files, and the manifest hash `108ED81D…74D4` is the same before and after. Its newest write is 11/20 00:56.
- Processes afterwards: no `next`, vitest, worker, headless or playwright Chrome process. The only two `node.exe` processes predate the gate (11/16) and belong to other desktop apps.

### 2. Typecheck

| Command | Result |
|---|---|
| `npm run typecheck` | exit 0, 0 errors. It spanned the standby above. |

### 3. Pilot gate E1 (docs/pilot/IMPLEMENTATION_PLAN.md §E1)

| Command | Result |
|---|---|
| `$browser = @(git grep -l -e "browser-harness" -e "ui-brief-layout-fixtures" -e "chromium" -- "tests/*.test.ts")` | The same 6 suites, also with `--untracked`, and the same 6 that import playwright-core. |
| `npx vitest run @($browser \| % { "--exclude=$_" })`, first run | 144 files: **1 failed**, 2530 passed. The failure was `review-revalidate-perf`: call save 1601 ms against a 1200 ms budget (full 16.8 s, no-op 11.0 s). |
| that file alone, then the full command rerun once | Alone: 1/1 pass. Full rerun: **144 files, 2531/2531, 0 skipped**. So this was a flake from CPU contention right after the machine woke up. |
| each browser suite alone | `ui-browser` 17/17, `ui-facility-layout` 10/10, `ui-research-brief-layout` 12/12, `ui-research-edit` 7/7, `ui-research-layout` 19/19, `workflow-browser` 14/14: **79/79**, each on its first run. |
| `npm run build` (guarded) | exit 0, build `Wg-BkFLPPVHfcDNXfhNsk`. Output includes "proxyClientMaxBodySize: 22020096" and "ƒ Proxy (Middleware)". `/login`, `/setup`, `/api/auth/login` and `/api/cron/runs` are dynamic. The only warning is the old one about a `package-lock.json` in the home folder. |
| static scans: territory/rep and seed-company literals (`--untracked`), type sizes and icon sizes (tracked and `--untracked`), `git grep -n --untracked -i "openai" -- src scripts package.json` (also tracked only) | All print nothing. |
| amended bundle scan over `.next/static` (key VALUES, plan §G7) | Prints nothing. 51 files scanned. Sanity check: 5 files do contain a bare key name, so the scan really reads the bundle. |
| test-results key-value scan (70 files, rerun after E2); the same scan on `docs/pilot/HANDOFF.md` and `docs/vercel/HANDOFF.md` | Prints nothing. |
| `npm run test:mock-anthropic` | **68/68** |
| `npm run e2e:api` | **256/256** |
| `npm run e2e:ui` | **49/49** on the first run. The `referenceMatchLink` fix (`e2e-ui.mjs:172`) is in place. |
| `npm run acceptance` | Every part passed on the first run: visual 178/178 assertions, flow 66/66, sop 31/31, data 78/78 (5 files), first-use 30/30 (mouse and keyboard), interrupted 13/13. Total 712 s. |

Pass criteria from §E1:

| Criterion | Result |
|---|---|
| The 14 required test files exist and pass | Met |
| `review-revalidate-perf` passes with budgets unchanged | Met on the default driver: the file is unchanged since `15e488c` and passed in the full rerun and alone (full 6.3 s, no-op 5.2 s). |
| `CREDIBILITY_RULES_VERSION = 3` | Met (`version.ts:10`) |
| Migration 4 is the last; `migrations.ts` has no diff from HEAD | Met |
| `ui-brief-layout-fixtures.ts` has `callPrep` | Met |
| Baseline copy present | Met |
| `docs/pilot/HANDOFF.md` ends with `## Pilot summary` | **Not literally met.** The lead's committed "## Review fixes (adversarial review of 58fb28d)" section (06b5aed) follows it and opens no new requests. Noted, not counted as a failure. |

### 4. Pilot gate E2 (AFTER capture)

| Command | Result |
|---|---|
| `npm run build` (guarded) | exit 0, build `b3gxhJJf2_L5iny4e76fr` |
| `npm run acceptance:flow` | 66/66. `test-results/acceptance/r2c` regenerated. |
| `pilot-capture.mjs --db …/workspace-copy.sqlite --out test-results/pilot-after --sizes 1366x768,840x900,390x844 --populated-from test-results/acceptance/r2c --check` | **targets.json total 160, failed 0**. 0 page errors, 0 blocked requests, 3 allowed `/api/queue/block` writes. All 102 top-level files were refreshed: 33 PNGs per size, plus `measurements.json`, `targets.json` and `comparison.html`. `populated/` (21 files), `api/` (10) and the targets are on build `b3gx…`. |
| zoom: `--out test-results/pilot-after/zoom --sizes 1366x768 --zoom 125 --long-names --check` | **18/18**. 0 page errors, 0 blocked requests, 1 allowed write. |
| baseline hash | `E807B7F0…4755`, unchanged |

Capture folder: `test-results/pilot-after/`. `test-results/pilot-before/` was not touched.

### 5. Vercel additions

| Command | Result |
|---|---|
| `npm run test:libsql` | **FAIL, reproducible.** 144 files: 1 failed, 2530 passed, **0 skipped**. The failure is `review-revalidate-perf`: TestTimeoutError at 30000 ms (full 26.4 s + no-op 9.9 s). The rerun failed the same way (27.0 + 9.7 s). |
| `npm run test:libsql -- tests/review-revalidate-perf.test.ts` (alone, twice) | Passes, but in 25.7 s and 27.0 s of the 30 s limit (full 11.3 s, no-op 11.46 s against its 12 s budget). |
| attribution (`git archive` exports, perf test alone, same conditions) | default driver, full / no-op: `58fb28d` 3.4–4.0 / 3.7 s; `06b5aed` 6.0–8.0 / 5.6–5.8 s; `19ea272` 3.4 / 3.8 s; `e2a29a8` 6.2 / 5.1 s; working tree 6.3 / 5.2 s. libsql, full / no-op: `19ea272` 8.5 / 9.0 s; `e2a29a8` 14.3 / 9.8 s; working tree 11.3 / 11.5 s. `node scripts/test-libsql.mjs` on the `e2a29a8` export also fails this test (17.6 + 13.8 s). So the follow-ups did not cause it. The pilot review fixes made a full revalidation about 1.7x slower, and on libsql inside the parallel suite that goes past 30 s. |
| EPERM audit: the same `npm run test:libsql` with `NODE_OPTIONS=--import=<scratch preload>` logging every error `fs.rmSync` / `fs.unlinkSync` throws (removed afterwards) | Same result (1 failed, the perf test; 2530 passed; 0 skipped). 1176 errors logged: 669 `rmSync` EPERM and 492 `unlinkSync` EBUSY on temp `sdr-*` `.sqlite` / `-wal` / `-shm` files, and 15 `rmSync` EPERM on temp `sdr-*` folders. **0 other codes or paths.** |
| closed-connection test (DRIVER request): `npm run test:libsql -- tests/vercel-runs.test.ts tests/vercel-runs-claims.test.ts tests/db-no-named-params.test.ts tests/db-write-transactions.test.ts tests/db-libsql-compat.test.ts --reporter=verbose` | 92/92: 36, 2, 2, 6 and 46 per file. `vercel-runs.test.ts:901` "a closed database stops the renewal timer…" now runs on libsql and passes (228 ms). |
| `$env:SDR_DB_DRIVER="libsql"; npm run e2e:api`, then `Remove-Item env:SDR_DB_DRIVER` (confirmed unset) | **256/256** |
| driver probe (`startServer`, temp DB, `GET /api/workspace`, then the listener's loaded `.node` modules) | With libsql: 200, `@libsql/win32-x64-msvc/index.node` loaded and no better-sqlite3. With the variable unset: 200, only `better-sqlite3/prebuilds/win32-x64.node`. Temp folders were removed. |
| `npm run e2e:auth` | **83/83** (A: sign-in on; B: `VERCEL=1` without a password). The summary JSON contains none of the generated throwaway values (0 random-hex tokens). |

### 6. Static checks

| Check | Result |
|---|---|
| `libsql` pinned exactly | `package.json:39` `"libsql": "0.5.29"`; `package.json:58` `"@libsql/linux-x64-gnu": "0.5.29"` (optionalDependencies) |
| lockfile | Root pins as above. `node_modules/@libsql/linux-x64-gnu` is 0.5.29, os linux, cpu x64, optional, with integrity. `node_modules/libsql` is 0.5.29. |
| `vercel.json` | Exactly `{ "regions": ["iad1"], "crons": [{ "path": "/api/cron/runs", "schedule": "* * * * *" }] }` (DESIGN §4, line 39) |
| `next.config.ts` | `serverExternalPackages: ["better-sqlite3", "libsql", "exceljs"]`; `outputFileTracingIncludes: { "/**": [libsql, @neon-rs/load, @libsql/linux-x64-gnu] }`; `experimental.proxyClientMaxBodySize` 21 MB |
| `src/proxy.ts` | Exists. There is no `src/middleware.ts` or root `middleware.ts`, tracked or untracked. |
| no object-bound named params | `tests/db-no-named-params.test.ts` 2/2 on both drivers |
| OpenAI | `git grep -n -i openai -- src scripts package.json` prints nothing, tracked or `--untracked`. A whole-repo grep hits only docs prose about the scan and two tests asserting that `OPENAI_API_KEY` never turns research on (`claude-research.test.ts:314`, `research-providers.test.ts`). There is no `openai` package in `package.json`, the lockfile or `node_modules`. |
| secrets, tracked + untracked (480 files; git-ignored files such as `.env` not read) | 138 hits, all placeholders, fakes or name lists: `test-…`, `placeholder…`, `PLACEHOLDER_TOKEN`, `your-…`, `sk-ant-api03-PARTONE` / `…SECRETPART1` / `…TESTSECRETPART1`, `sk-ant-test-not-a-real-key`, the `libsql://placeholder-db.turso.io` / `example` / `your-org` hosts, and runtime values from `crypto.randomBytes` in `scripts/e2e-auth.mjs:24`. No real value. |
| `.next/static` (51 files) | No Anthropic key prefix and no key name assigned a value. None of `SDR_PASSWORD`, `SDR_SESSION_SECRET`, `CRON_SECRET`, `TURSO_AUTH_TOKEN` or `TURSO_DATABASE_URL` appears at all. No `libsql://`. No `process.env.(SDR_\|TURSO_\|CRON_\|ANTHROPIC\|APOLLO\|VERCEL)` read. |

### Requests from GATE (final round 1): status

- **DRIVER, closed-connection panic: closed.** The wrapper keeps its own open flag (`libsqlCompat.ts:29` note 8, `NOT_OPEN_ERROR` `:280`, `isOpen` `:517`, `assertOpen` `:544`). The skip is removed (`vercel-runs.test.ts:901`), and `test:libsql` reports 0 skipped.
- **Harness, `BLANK_BY_DEFAULT`: closed.** `scripts/lib/server.mjs:40-49` now blanks `SDR_PASSWORD`, `SDR_SESSION_SECRET`, `CRON_SECRET`, `VERCEL`, `VERCEL_ENV`, `VERCEL_URL`, `VERCEL_BRANCH_URL` and `VERCEL_PROJECT_PRODUCTION_URL`.
- **QA, `e2e:ui` locator race: closed.** `referenceMatchLink` is scoped to the "Reference companies" region (`e2e-ui.mjs:172`). 49/49 on the first run.

### Not done, and why

- I did not change the machine's power settings and did not wait for AC power. The perf failure was attributed with exports measured under the same conditions instead.
- Revalidation was not profiled, so the files named below are suspects, not confirmed.
- Remote Turso, Vercel Cron delivery, `after()` under Fluid compute and the Linux binary in the function bundle cannot be checked here. The owners' "check after deploy" lists stand.

### Requests to other owners

- **Lead / BE-CONTENT (blocks the gate):** `tests/review-revalidate-perf.test.ts` does not fit in the 30 s `testTimeout` on libsql inside the full suite. On the default driver it is also close to its budgets (call save 1601 ms against 1200 once, under load). The regression is from `06b5aed`: a full revalidation went from 3.4 s to about 6.2 s alone on better-sqlite3. The suspects are on the `revalidate.ts` → `content.ts` (`rebuildBriefs`) → `research/brief.ts` → `client/sources.ts` path. Either restore the speed, or (lead's call, since the plan says "budgets unchanged") give the test an explicit timeout.
- **Lead:** `docs/pilot/HANDOFF.md` no longer ends with `## Pilot summary`, because the "Review fixes" section follows it. Either accept that, or move the addendum above the summary.

## CRON (Turso reconnect, 2026-11-21)

Reported from production after `8bcc810` went live: pages worked on Turso, but Vercel Logs showed
`[api] GET /api/cron/runs Error: Hrana(Http("connection closed before message completed"))` at the wrapper's
`prepare`, called from `src/lib/batch/runner.ts`. Cause: `getDb()` keeps one connection per process; a warm Fluid
instance sits idle for about a minute between cron calls, so its pooled HTTP connection or Hrana stream is stale by the
next call. Research runs waiting on Claude between saves, and the first page after a quiet spell, can hit the same.

Fix (`9cfd9a7`, `src/lib/db/libsqlCompat.ts` note 9; remote mode only, local files unchanged), outside a transaction:
- a connection idle more than `REMOTE_IDLE_RECONNECT_MS` (8 s) or marked broken by a transport failure is replaced
  before its next use;
- a transport failure (`isRemoteTransportError`) of prepare, a SELECT / PRAGMA / VALUES / EXPLAIN read, a pragma or a
  top-level BEGIN is retried once on a fresh connection;
- a write or anything inside a transaction is never repeated: the error is thrown and the next use reconnects;
- older statements re-prepare on the new connection (raw / safeIntegers kept); the token stays in the reopen closure;
- a lost stream inside a transaction skips the ROLLBACK (which would only replace the caller's error), and a stuck native
  in-transaction flag cannot turn the next top-level transaction into a SAVEPOINT.

Tests: `tests/db-libsql-remote-reconnect.test.ts` 13/13 against a fake native module (no network). Regression checks:
typecheck clean; `tests/db-*` + `tests/vercel-*` (17 files) on both drivers: 216 passed, the 2 failures were the
CRLF-checkout docs tests of the isolated worktree (pass on the LF main tree: `vercel-config` 33/33). The full suite was
not rerun for this change (only `libsqlCompat.ts` changed; the wrapper suites above cover it). Remote behaviour can be
confirmed only in Vercel Logs: `GET /api/cron/runs` should answer 200 every minute.
## PERF (revalidation speed, after 8bcc810)

**Problem.** `tests/review-revalidate-perf.test.ts` timed out (30 s) on libsql inside the full suite and was close
alone (no-op 11.5 s of its 12 s budget). Causes:
- 06b5aed made every saved-list row compute the call-prep next action (about 16 statements per row), and its brief
  follow-up re-ran the whole search pass whenever a brief's first target role changed.
- The brief peer scan's `lookupTerm` re-normalised the taxonomy on every call (about 30,000 calls per pass).
- The routes pass scanned the whole `evidence` table once per route (no `source_id` index; worse with libsql's 2 MB
  page cache).
- Older: the duplicates pass made two point reads per organisation on every call save, decision and scoped pass.

**Fix.** Bulk reads replace per-row and per-site reads, with the same rules and the same output:
`read.siteGroupsOf` / `read.routeViewsBySite` (used by `routeViews` and `facilityCards`),
`calls/prep.siteContactsBySite`, `research/brief.routeSourceDatesById`, `review/content` `NextActionLines` (reads each
pass's inputs once), `review/routes.RouteFactsLookup`, `EvidenceJudge.preloadOwnDomains`, a bulk site-address preload,
`orgSetIdsResolver` reading all organisation ids once per resolver, and a bounded `lookupTerm` cache (TAXONOMY is
constant). The brief follow-up recomputes only the rows of sites whose brief role changed. Local files get
better-sqlite3's page cache and WAL sync on both drivers (`cache_size -16000`, `synchronous 1`; not sent to Turso).

**Equivalence.** `tests/review-batched-reads.test.ts` (site groups with chains, self-links and non-same-site links;
do-not-contact on operator, brand and parent; interleaved rowids) compares batched reads with the unchanged one-at-a-time
functions and every stored next action after a full pass; three deliberate code breaks each made it fail. HEAD vs new
code on four workspaces (1,000 sites; 1,000 sites with links and do-not-contact; the fixture-research workspace; the
same with review state reset): byte-identical review columns after a full pass, a no-op pass, a scoped pass, a call save
and a decision.

**Numbers (1,000-site perf test alone; budgets unchanged).** better-sqlite3: full 0.97 s, no-op 0.53 s, call save
0.11 s (was 6.2 / 5.1 s at e2a29a8). libsql: full 1.3-1.4 s, no-op 0.75-1.15 s, call save 0.24 s (was 14.3 / 9.8 s).
Inside the full libsql suite the whole test takes 8-10 s of its 30 s.

| Path (statements = Turso round trips) | Before | After |
|---|---|---|
| No-op full pass, 1,000 sites | 26,394 | 909 |
| First full pass, 1,000 sites | 52,141 | 10,132 (mostly required updates) |
| Call save | 2,067 | 68 |
| Review decision | 2,052 | 53 |
| Scoped pass | 2,094 | 95 |
| Fixture workspace startup full pass | 288 | 148 |
| `/api/workspace` | 55 | 22 |
| Saved-search list | 31 | 10 |
| Campaigns list | 34 | 13 |

**Results (owner).** typecheck 0 errors; full Vitest (browser suites excluded) 146 files / 2,548 tests, 0 failed, 0
skipped, twice on each driver; each browser suite alone passes (17, 10, 12, 7, 19, 14); build; e2e:api 256/256; e2e:ui
49/49; acceptance:data 78; `data/sdr.sqlite` hash unchanged.

**Lead decision.** The narrowed brief follow-up is accepted: next-action lines depend on the brief's target role only
for the sites whose brief changed; rows left stale by an older build are rebuilt at the next full pass (a rules-version
bump), not as a side effect of a brief rebuild.

**Left open.** Brief rebuild is about 25 statements per brief (741 for 30 briefs), not batched. A first full pass writes
one UPDATE per changed row (about 9,000 on 1,000 sites: a long transaction on Turso). `evidence` has no `source_id`
index (the routes pass now scans once per 500 sources; an index needs a migration).