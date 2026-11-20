Read-only inventory of `<repo>` (Next 16.4.6, better-sqlite3 13.2.0, exceljs 4.4.0, @anthropic-ai/sdk 1.10.0, vitest 5.1.1). Nothing in the repo was changed. The scratch folder `<scratch>/vercel/` exists and is empty. Another workflow is editing the repo at the same time, so line numbers may drift a little.

## 1. better-sqlite3 usage

**Driver and type**
- `src/lib/db/index.ts:1` imports better-sqlite3.
- `:6` defines `export type DB = Database.Database`. 40 src files import `type DB`, and 13 also import `parseJson` from `db`.
- `@types/better-sqlite3` is in devDependencies.
- `next.config.ts:5` has `serverExternalPackages: ["better-sqlite3","exceljs"]`.

**Constructor**
- `db/index.ts:34`: `new Database(file)` with no options.
- `scripts/acceptance/capture.mjs:351` and `pilot-capture.mjs:95`: `new Database(p, {readonly:true, fileMustExist:true})`.
- `scripts/acceptance/sop.mjs:737`: `new Database(C.dbPath)`.
- `tests/company-retrieval-date.test.ts:11,96`: raw `new Database(file)`.

**Pragmas** (all in `db/index.ts`)
- `:35` `journal_mode = WAL` (not for `:memory:`).
- `:36` `foreign_keys = ON`.
- `:37` `busy_timeout = 5000`.
- No other pragmas anywhere.

**exec** (multi-statement SQL)
- `db/index.ts:14` and `:21` run the migration SQL.
- `tests/company-retrieval-date.test.ts:97-98`.
- Migrations live in `src/lib/db/migrations.ts` (3 migrations): 36 CREATE TABLE, 23 ALTER TABLE ADD COLUMN, 15 indexes, 75 REFERENCES, 17 ON DELETE CASCADE.

**prepare / get / all / run**
- 468 `.prepare(` calls in src. Chained calls: `get` 154, `all` 65, `run` 103.
- About 41 statement handles are kept in variables and reused in loops. The biggest users are `review/content.ts` (19), `batch/runs.ts`, `read.ts`, `crm/import.ts`, `review/duplicates.ts` and `campaigns.ts`.
- Busiest files by prepare count: `repo.ts` 48, `review/content.ts` 40, `crm/import.ts` 38, `batch/runs.ts` 32, `calls/facility.ts` 31, `calls/save.ts` 29, `research/discovery.ts` 26, `campaigns.ts` 20.
- Pages and routes that call `prepare` directly:
  - `src/app/page.tsx:9`
  - `api/research/route.ts:26`
  - `api/discover/route.ts:39,55`
  - `api/calls/route.ts:27`
  - `api/settings/territory/route.ts:74-75`
- Tests: 432 `.prepare(` calls in 50 files.
- Not used anywhere: `iterate`, `pluck`, `raw`, `expand`, `columns`, `bind`, `safeIntegers`, `function`, `aggregate`, `table`, `serialize`, `loadExtension`, `inTransaction`, `lastInsertRowid`.

**Named parameters** (object binding with `@name`)
- `batch/runs.ts:958-988` (`finishRun`).
- `repo.ts:77-82, 457-474, 508-510, 660-672, 692-694`.
- `saved/load.ts:509-521, 583-590, 606-616`.
- `research/discovery.ts:717-729`.
- Dynamic IN lists use spread arguments, for example `review/revalidate.ts:80-81, 91, 109` and `discovery.ts:1472, 1711, 1726, 1900`.

**`.changes` checks**
- `batch/runner.ts:180`
- `batch/runs.ts:491, 536, 619, 989, 1052`
- `calls/retire.ts:42, 78`
- `calls/save.ts:476`
- `campaigns/campaigns.ts:370, 376, 407, 422`
- `crm/import.ts:959`
- `review/content.ts:339, 343`
- `tests/calls-save.test.ts:428`

**Error checks**
- `calls/save.ts:198-199`: `isUniqueKeyError` matches the message text `UNIQUE constraint failed: call_activities.idempotency_key`, used at `:171` for the idempotent-save race.
- `tests/calls-phone-identity.test.ts:81` expects a synchronous `toThrow(/UNIQUE/)`.
- `runs.ts:383` checks `EPERM` from `process.kill`, which is a pid check, not SQLite.

**`db.name`**
- Used as a map key at `server.ts:15`, `runner.ts:53, 62`, `runs.ts:179, 200`.

**close / backup**
- `close()` is used only in scripts and tests: `capture.mjs:369`, `pilot-capture.mjs:99`, `sop.mjs:768`, and test cleanups.
- `db.backup(dest)` is used at `pilot-capture.mjs:97`.

**Transactions**
- Helper `tx()` at `db/index.ts:60` is never used.
- Migrations: `db/index.ts:20` (deferred).
- `.immediate()` transactions:
  - `bootstrap.ts:33` (`ensureWorkspace`)
  - `runner.ts:112` (`launchBatch`)
  - `runs.ts:486` (`retryRun`), `:530` (`requeueStale`), `:558` (`markRunBriefReady`), `:650` (`claimRun`), `:955` (`finishRun`), `:1045` (`requeueDependents`)
  - `review/revalidate.ts:122` (`revalidateWorkspace`)
  - `saved/load.ts:154` (`loadSavedCorpus`)
- Plain (deferred) transactions:
  - `calls/facility.ts:374` (`upsertFacilityContact`), `:530` (`updateRouteStatus`), `:567` (`setOrganizationDnc`), `:599` (`logDial`)
  - `calls/queue.ts:534` (`startOrResumeBlock`), `:555` (`skipInBlock`), `:586` (`reorderBlock`)
  - `calls/save.ts:168` (`saveCall`)
  - `campaigns.ts:289` (`addMembers`), `:399` (`updateMembers`)
  - `crm/import.ts:442` (`previewImport`), `:1028` (`commitImport`)
  - `enrich/people.ts:313` (`enrichPersonForFacility`)
  - `research/briefStore.ts:66` (`saveBriefForRun`)
  - `research/company.ts:990` (`selectBriefSite`)
  - `research/discovery.ts:692` (`persistSavedSearch`)
  - `research/territory.ts:354` (`saveTerritory`), `:414` (`recheckAllFacilities`)
  - `review/content.ts:114, 245, 727, 918`
  - `review/decisions.ts:141` (`recordReviewDecision`)
  - `tests/review-revalidate-perf.test.ts:66`
- Every transaction body is synchronous, with JavaScript logic between statements.

**Nested transactions** (better-sqlite3 turns these into savepoints automatically; libSQL does not nest)
- `decisions.ts:141` → `revalidateWorkspace` (`revalidate.ts:122`) → `content.ts` transactions.
- `company.ts:990` → `saveBriefForRun` (`briefStore.ts:66`) and `revalidateAfterWrite` at `:1015`. That call catches its own error inside the savepoint and the outer transaction continues.
- `territory.ts:354` → `recheckAllFacilities` (`:414`).
- `revalidate.ts:122` → `content.ts:114, 245, 727, 918`.

**SQL dialect**
- ON CONFLICT ×23, INSERT OR IGNORE ×4, `json_valid` / `json_extract` (`runs.ts:604, 1040`), a window function (`campaigns.ts`).
- No RETURNING, triggers, FTS or STRICT tables. All of it works on libSQL.

**Atomicity that comes only from being synchronous**
- In-process dedupe maps: `runs.ts:451-469`, `runner.ts:187-203`.
- One-time workspace setup marker: `server.ts:16-18`.
- Read-then-write outside a transaction: `refreshBatchStatus` (`runs.ts:1066-1082`), `clearSetupError` (`setupStatus.ts:40-41`), `reconcileBlockedDependents` (`runs.ts:600-626`).
- An async driver lets these interleave even within one instance.

## 2. Runtime filesystem writes
- `src/lib/db/index.ts:33`: `fs.mkdirSync(dirname(dbPath))`. This is the EROFS crash on Vercel.
- `src/lib/db/index.ts:34-35`: creates the SQLite file plus its `-wal` and `-shm` files.
- Nothing else in src writes to disk:
  - Uploads are parsed in memory (`api/import/preview/route.ts:20-27`, `crm/sheets.ts:108-111` via exceljs `wb.xlsx.load(Buffer)`).
  - Raw import rows are stored in the `imports` / `import_rows` tables (`crm/import.ts:446-454`).
  - CSV exports are built in memory and returned as a Response (`calls/handoffs.ts:249-277`, `api/handoffs/csv`, `api/handoffs/[id]/csv`).
  - Logging is `console.*` only (18 sites).
  - `corpus.json` is a static import (`saved/load.ts:19`).
- Scripts and tests write only to `os.tmpdir()` and `test-results/` (`scripts/lib/server.mjs:12-13`, `acceptance/lib.mjs:63-65, 148-150`, and others).
- Vercel limit: the function request body is capped at 4.5 MB, but `MAX_IMPORT_BYTES` is 20 MB (`crm/import.ts:76`; route check at `api/import/preview/route.ts:16-17`). The 20 MB message is at `route.ts:17`.

## 3. Background and after-response work

**Fire-and-forget**
- `runs.ts:476-477`: `startRun` does `void runInProcess(db, runId)`.
- Callers:
  - `api/research/route.ts:25`
  - `api/discover/route.ts:54`
  - `retryRun` (`runs.ts:497, 500`)
  - `resumeOrphanedRuns` (`runs.ts:517, 520`)
  - `reconcileBlockedDependents` (`runs.ts:624`)
  - `requeueDependents` (`runs.ts:1058`)
  - `markRunBriefReady` → `afterRun` (`runs.ts:566`), which `selectBriefSite` reaches at `company.ts:1031`.
- Batch runner: `runner.ts:187-204` (`ensureRunner` stores the `runBatch` promise in a map, not awaited).
  - `runBatch` (`:212-227`) sleeps 0 ms, then runs up to 20 passes: three company runs concurrently, then three discovery runs.
  - `driveRun` (`:230-251`) polls every 1 s, up to 100,000 iterations, while another process holds the lease.
- Entry points:
  - `launchBatch` (`runner.ts:107-139`) from `POST /api/batch/launch` (`route.ts:16`).
  - `resumeBatch` (`runner.ts:157-167`) on every `GET /api/workspace` (`route.ts:22`) and `GET /api/batch` (`route.ts:21`).

**Timers inside a run**
- `runs.ts:687`: `setInterval(renewLease, 60 s)` with `.unref()`.
- `runs.ts:723`: `setTimeout` hard stop at `runTimeoutMs` (default 15 min, `SDR_RUN_TIMEOUT_MS`, `:58-63`), with a soft deadline 3 min / 20% earlier (`:70-72`).
- `claude.ts:515-523`: deadline signal timer.
- `claude.ts:566-573`: SDK client with `maxRetries` 2 and a 10-minute per-request timeout.
- `claude.ts:598-655`: the `pause_turn` loop, up to 5 requests (`maxContinuations` 4, `:557`). The paused-turn state exists only in memory, so there is no checkpoint across invocations.
- `geocode.ts:43` (8 s fetch timeout) and `searchFetchResearch.ts:50`.

**Run states and stale handling** (`runs.ts`)
- Statuses: `defined`, `queued`, `running`, then `succeeded`, `partial`, `pending`, `blocked`, `failed` or `needs_selection` (`:51-53`).
- Lease: `lease_until = now + 10 min` (`LEASE_MS`, `:55`), renewed every 60 s.
- Owner: `{pid, bootId}` stored in settings key `run_lease_owner:<runId>` (`:356-358`, written at `:667`).
- `isLeaseStale` (`:391-400`): a run is stale if its lease expired, or the owner's bootId equals this process (and it isn't running here), or `pidAlive(owner.pid)` (`process.kill(pid, 0)`, `:376-385`) is false.
- `claimRun` (`:648-671`) is an immediate transaction that bumps `attempt_count` and inserts a `run_attempts` row.
- `finishRun` is guarded by `attempt_count` (`:972`).
- Queued runs count as orphaned after 30 s (`ORPHANED_QUEUED_MS`, `:74`).
- `requeueStale` (`:528-542`) and `closeOpenAttempts` (`:403-409`) handle cleanup.
- Status wording assumes a single process: `RESUMED_REASON` and `INTERRUPTED_ERROR` (`:78-79`).
- Other run state in the settings table: `run_sufficiency:<id>`, `research_last_setup_error`, `saved_corpus_hash`, `credibility_rules_version`.

**Not background (all awaited inside the request)**
- Apollo: `enrich/people.ts:296` calls `pollPhones` (`apollo.ts:312-339`), up to 3 polls with sleeps of up to 15 s each (`apollo.ts:228`), so roughly 45 s per request.
- CRM import: `commitImport` awaits territory checks (`crm/import.ts:1189-1203`), then runs `revalidateAfterWrite` (`:1204`).
- Credibility revalidation runs synchronously in the request: `revalidateAfterWrite` at `calls/save.ts:184`, `calls/facility.ts:514`, `enrich/people.ts:407`, `crm/import.ts:1204`, `company.ts:333, 789, 1015`, `discovery.ts:1130`, and `decisions.ts:163`.
- On every cold start, `ensureWorkspace` (`bootstrap.ts:32-45`) runs `loadSavedCorpus` and then `revalidateIfOutdated`.
- No Next `revalidatePath`, `revalidateTag`, `after()` or `maxDuration` is used anywhere.

**Client pollers that drive the server**
- `ResearchHome.tsx:89` polls `GET /api/batch` every 2 s, which calls `resumeBatch` and can start runs on whichever instance answers.
- `useRunPoll.ts:13-46` polls `/api/runs/[id]` every 2 s (no resume).
- `useApi` `refreshMs` 2000 in `BriefView.tsx:261` and `SavedSearchView.tsx:761`.
- `CallWorkbench.tsx:111` refreshes every 60 s.
- `lib/client/api.ts:68`.

## 4. Per-process state that breaks across instances

**Unsafe**
- `db/index.ts:42-57`: `globalThis.__sdrDb` / `__sdrDbPath`, the connection singleton.
- `server.ts:5-19`: `__sdrWorkspaceReady`, the one-time setup marker keyed by `db.name`. Every cold start re-runs workspace setup.
- `runs.ts:153-176`: `__sdrRunTasks` (Map of run promises), `__sdrRunExecuting` (Set) and `__sdrBootId`.
  - These feed `isRunInProcess` (`:188`), `runTask` (`:183`), `awaitRunsIdle` (`:199`) and `isLeaseStale` (`:393`).
- `runner.ts:44-58`: `__sdrBatchRunners` (Map), behind `isBatchRunnerActive` and `awaitBatchIdle` (`:61-73`).
- `runs.ts:376-399`: pid-based lease liveness. Pids are meaningless across instances, so this can cause double runs or leave runs stuck.

**Harmless caches**
- `providers.ts:31-47` (`__sdrProviderCache`)
- `geocode.ts:71-77` (`__sdrCensusGeocoder`)
- `fixtureProvider.ts:99`, `taxonomy.ts:454`, `review/evidence.ts:123-124, 186`, `client/vocabulary.ts:144`

**Not present**: rate limiters, queues or locks.

## 5. Host and CSRF guard (`src/lib/http.ts`)
- Hostname allowlist: `LOCAL_HOSTNAMES` at `:37`; `allowedHostnames()` at `:40-46` adds `SDR_ALLOWED_HOSTS` (comma-separated).
- `guardRequest` (`:53-80`):
  - Returns 403 "This workbench only answers on localhost." when the Host header is not allowed (`:62`).
  - For non-GET/HEAD requests, returns 403 when `sec-fetch-site` is neither `same-origin` nor `none`, or when the Origin host differs from Host.
  - Requests with no Host or Origin pass.
- `handle()` (`:83-96`) runs the guard and maps `HttpError`/`ZodError` to JSON. All 39 API routes use it. Pages are not guarded.
- Tests: `tests/http-guard.test.ts` (6 cases). Docs: `SETUP.md:24`, `.env.example` last line.
- For Vercel: the Host header is the public host, so the Origin check works unchanged. Also allow:
  - `VERCEL_URL` (per deployment)
  - `VERCEL_BRANCH_URL`
  - `VERCEL_PROJECT_PRODUCTION_URL`
  - custom domains via `SDR_ALLOWED_HOSTS`

  Alternatively, skip the host allowlist when `VERCEL=1` (DNS rebinding is a local-server threat) and rely on the password session plus the Origin check. The localhost message wording also needs updating.

## 6. cwd, absolute paths, 127.0.0.1, Windows

**App**
- `db/index.ts:10`: default DB path is `path.join(process.cwd(), "data", "sdr.sqlite")`, which is `/var/task/data` on Vercel (read-only).
- `package.json` `dev` and `start` bind `-H 127.0.0.1 -p 3000`. Vercel ignores `start`, so this is harmless there.
- No Windows-specific code in src.

**Harness**
- `scripts/lib/server.mjs:65`: `next start -H 127.0.0.1`.
- `scripts/lib/server.mjs:91-93`: `taskkill` on win32.
- `acceptance/all.mjs:11, 17`: `npm.cmd` with `shell: true`.
- Hard-coded `C:/Program Files` Chrome/Edge paths, with `CHROME_PATH` override: `acceptance/lib.mjs:17-24`, `capture.mjs:91-96`, `pilot-capture.mjs`, `research-to-call.mjs`, `sop.mjs`, `e2e-ui.mjs`, `screens.mjs`, `tests/browser-harness.ts`.
- Lower-cased path comparisons for tmpdir and `./data`: `acceptance/lib.mjs:13, 41-43`, `capture.mjs:83-84, 914`, `pilot-capture.mjs:71`.
- Mock Anthropic listens on 127.0.0.1: `scripts/lib/mock-anthropic.mjs:811-814`.

**User-facing text that says ".env.local / restart the app"**
- `components/research/liveResearch.ts:13-15, 50, 94, 109, 151`
- `runs.ts:919`
- `claude.ts:200`
- `providers.ts` `MALFORMED_ANTHROPIC_KEY_LABEL`

## 7. Environment variables

**Read in src**

| Variable | Where |
|---|---|
| `ANTHROPIC_API_KEY` | `providers.ts:62`, `setupStatus.ts:31` |
| `ANTHROPIC_MODEL` | `providers.ts:80` |
| `SEARCH_PROVIDER` | `providers.ts:89` |
| `APOLLO_API_KEY` | `enrich/people.ts:34, 40`, `providers.ts:84` |
| `APOLLO_REVEAL_PHONE` | `people.ts:45` |
| `GEOCODER` | `geocode.ts:74`, `providers.ts:128` |
| `SDR_NAME` | `calls/common.ts:20`, `providers.ts:135` |
| `SDR_CALLBACK_NUMBER` | `common.ts:25`, `providers.ts:129` |
| `SDR_DB_PATH` | `db/index.ts:10` |
| `SDR_RUN_TIMEOUT_MS` | `runs.ts:61` |
| `SDR_ALLOWED_HOSTS` | `http.ts:41` |
| `SDR_ALLOW_CLOCK_OVERRIDE` | `http.ts:114`; test-only, must never be set on Vercel because it lets the `x-sdr-now` header move the server clock |

- **Read implicitly by the Anthropic SDK:** `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_CUSTOM_HEADERS`, `ANTHROPIC_LOG`. The harness blanks the first two (`server.mjs:32`) and points `ANTHROPIC_BASE_URL` at the mock.
- **Scripts and tests only:** `NODE_ENV`, `CHROME_PATH`, `UI_SHOTS_DIR`, `MOCK_ANTHROPIC_SCENARIO`. `BRAVE_*` and `OPENAI_*` are stripped (`server.mjs:43`).
- `.env.example` documents all 12 src variables. It does not document the SDK's implicit variables.
- New variables the refactor will need (none exist yet): Turso URL and auth token, a shared password and session secret, and optionally `CRON_SECRET`. Vercel's own `VERCEL`, `VERCEL_ENV`, `VERCEL_URL`, `VERCEL_BRANCH_URL` and `VERCEL_PROJECT_PRODUCTION_URL` are unused today.

## 8. Where a password gate would hook in
- There is no `middleware.ts` or `proxy.ts`. Next 16.4.6 supports `src/proxy.ts` (`PROXY_FILENAME='proxy'`) and `after` from `next/server`.
- **Pages:**
  - `/` (`app/page.tsx`; server component, reads the DB, redirects)
  - `/calls`, `/campaigns`, `/campaigns/[id]`, `/facilities/[id]`
  - `/handoffs`, `/handoffs/[id]`, `/metrics`
  - `/research`, `/research/briefs/[id]`, `/research/searches/[id]`
  - `/settings`
  - `/workflow` (server read through `app/workflow/workspace.ts:22`)
  - Only `app/layout.tsx` exists at the root; there is no `error.tsx` or `not-found.tsx`.
- **API routes** (39 route files, all wrapped in `handle()`):
  - `batch` GET; `batch/launch` POST
  - `briefs` GET; `briefs/[id]` GET; `briefs/[id]/select-site` POST
  - `calls` GET and POST
  - `campaigns` GET and POST; `campaigns/[id]` GET; `campaigns/[id]/members` POST and PATCH
  - `dial` POST; `discover` POST
  - `enrich/people-search` POST; `enrich/person` POST
  - `facilities/[id]` GET; `facilities/[id]/contacts` POST
  - `followups` GET
  - `handoffs` GET; `handoffs/csv` GET; `handoffs/[id]` GET and PATCH; `handoffs/[id]/csv` GET
  - `import/preview` POST (multipart); `import/[id]/commit` POST
  - `metrics` GET; `organizations/[id]/dnc` POST
  - `queue` GET; `queue/block` POST; `queue/block/[id]/end|reorder|skip` POST
  - `research` POST; `review-decisions` POST; `routes/[id]` PATCH
  - `runs/[id]` GET; `runs/[id]/retry` POST
  - `searches` GET; `searches/[id]` GET
  - `settings/providers` GET; `settings/territory` GET and PUT
  - `workspace` GET
- **Static paths to exclude from the gate:** `/_next/static/*` (including bundled Inter font files), `/_next/image`, `/icon.svg` (`src/app/icon.svg`), `/logo.svg` and `/logo-mark.svg` (`public/`), plus the new login page and auth API.
- **Helpers to reuse:**
  - `errorJson(status, error, code)` (`http.ts:29`) and the `ApiError` shape (`api-types.ts:41-44`) for a 401 with code `unauthorized`.
  - `handle()` (`http.ts:83`) for a second session check on every API route.
  - `appDb()` callers in server components (`app/page.tsx:8`, `workflow/workspace.ts:22`).
- **Client side:**
  - `api()` (`lib/client/api.ts:17-36`) throws `ApiClientError` on any non-2xx. It needs a 401 → `/login` redirect.
  - CSV downloads navigate with cookies (`HandoffList.tsx:95` `<a download>`, `HandoffEditor.tsx:110`).
  - The import upload uses FormData (`CrmImport.tsx:183-186`).

## 9. Test harness and what a driver change touches
- **DB setup:** every test uses a temp file through `openDb(file)` (no `:memory:`); 31 files call `openDb` and 56 import from `@/lib/db`. Helpers:
  - `tests/calls-fixtures.ts:23-43` (`tmpDb`; deletes `-wal`/`-shm`)
  - `tests/helpers/review.ts:13-26` (`reviewDb`)
  - `tests/helpers/acceptance.ts:47-74` (`tempWorkspace` with `reopen()` to simulate a restart)
  - A second connection to the same file: `tests/calls-queue.test.ts:73-79, 391`.
  - Raw better-sqlite3 for a legacy-schema migration test: `tests/company-retrieval-date.test.ts:94-114`.
- **Route tests** mock `@/lib/server` (`appDb: () => h.db`) in `apollo-routes`, `calls-routes`, `campaigns-routes`, `company-claude-status`, `company-routes`, `import-routes` and `review-decisions`, and mock `server-only`.
- **In-process run APIs used by tests:** `executeRun` 32, `awaitBatchIdle` 32, `launchBatch` 18, `resumeBatch` 15, `awaitRunsIdle` 14, `startRun` 3, `processBootId` 2. Files: `batch-runs`, `batch-integration`, `company-claude-status`, `company-routes`, `workflow-facts`.
- **Pid-lease tests:** `batch-runs.test.ts:590-603` asserts pid/bootId semantics.
- **Synchronous assumptions:** 27 `expect(() => …)` synchronous-throw assertions, and 432 synchronous `prepare` calls in tests.
- **Timing thresholds:** `review-revalidate-perf.test.ts:154-157` assumes in-process SQLite (1000 facilities; scoped run under 1.2 s).
- **Server harness** (`scripts/lib/server.mjs`):
  - `serverEnv` (`:40-59`) sets `SDR_DB_PATH` to a temp file, `NODE_ENV=production`, blank provider keys, `GEOCODER=none` and `SDR_ALLOW_CLOCK_OVERRIDE=1`.
  - `startServer` (`:62-101`) runs `next start` on a free port, waits for `/api/workspace` to return under 500, and stops it with `taskkill` on Windows.
  - The fetch-based `makeClient` (`:103-119`) sends no cookies.
- **Scripts that use this:**
  - `e2e-api.mjs` (restart and resume checks at `:152-157, 211, 580-586`)
  - `e2e-ui.mjs`, `screens.mjs`, `live-batch.mjs`
  - `acceptance/lib.mjs` `startWorkspace` and `restart` (`:59-92`), with `assertTempDb` (`:40-43`)
  - `capture.mjs`, `pilot-capture.mjs`, `sop.mjs`, `research-to-call.mjs`
  - Direct better-sqlite3 reads and writes on the temp DB: `capture.mjs:348-372`, `pilot-capture.mjs:93-101` (backup), `sop.mjs:735-769`.

**If the driver becomes async (libSQL)**
- **Driver and plumbing**
  - Replace `type DB` and `openDb`/`getDb`/`migrate` (run the migrations with `executeMultiple` or a batch).
  - Drop the WAL and busy_timeout pragmas, and check that foreign keys are actually enforced on Turso.
  - Make about 301 functions that take `db: DB` (in ~40 files), plus their route and page callers, async.
  - Map `.changes` to `rowsAffected` (17 sites).
  - Keep `@name` binding through named args.
  - Replace the ~41 reused statement handles with `execute` or `batch` calls.
  - Rewrite the message-based UNIQUE check for libSQL errors.
  - Replace `db.name` keys.
  - Remove the better-sqlite3 entry from `next.config.ts`.
- **Transactions**
  - Turn every synchronous `db.transaction` into a write transaction or an atomic batch.
  - Flatten or manually savepoint the 4 nested chains listed in section 1.
  - Keep `revalidateWorkspace`'s very large single transaction short over the network, or restructure it; it has many sequential round trips.
- **Run execution**
  - Remove pid liveness; use time-based leases with a heartbeat.
  - Replace the per-process run and batch maps with DB-claimed work, run with `after()`/`waitUntil` and an explicit `maxDuration`. Vercel Pro allows up to 800 s per function with fluid compute; the current defaults allow up to 15 min per run and two sequential phases per batch.
  - Add a cron or queue "pump" to resume stalled runs.
- **Tests and harness**
  - Keep tests on a local libSQL `file:` database.
  - Make all test DB access async.
  - Add a login helper or test-mode bypass for the gate in `serverEnv`, `makeClient` and the Playwright contexts.
  - Port the direct better-sqlite3 writes in the acceptance scripts (or keep better-sqlite3 as a dev-only dependency for local file databases).