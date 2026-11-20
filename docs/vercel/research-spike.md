SPIKE RESULTS: libsql / Turso compatibility for the SDR Workbench data layer (2026-11-20)

Bottom line:
- Swapping in libsql 0.5.29 as-is breaks real app paths: 252 of 1620 repo tests fail and 8 are skipped.
- A thin compatibility wrapper (~170 lines) fixes every real-code problem. With it, all 1620 tests pass on a local libsql file; the only workaround needed was a Windows-only test-cleanup quirk.
- Turso Cloud's protocols for `@libsql/client` remote access and libsql embedded replicas could not be tested on this machine. No libsql server runs here natively.
- One accidental write to the repo happened and was reverted (details at the end).

Spike folder: <scratch>\vercel\spike\ (written as `<spike>` below)

**Setup**
- Installed (pinned, all published at least 2 weeks ago): libsql 0.5.29 (latest stable), @libsql/client 0.18.0 (latest), better-sqlite3 13.2.0 (same as the repo), tsx 4.23.15, @tursodatabase/sync 0.8.3.
- Node v24.14.1. better-sqlite3 bundles SQLite 3.54.1; libsql bundles 3.45.1. No SQL in `src` uses functions newer than 3.45 (checked by grep).
- The real repo code ran unmodified through `<spike>\alias.cjs`, a `--require` preload. It points `better-sqlite3` at libsql, the compat wrapper or the baseline (picked by `SPIKE_DRIVER`), and maps `@/` to the repo's `src`.
- Command: `node --require ./alias.cjs --import tsx <script>`

**1. Incompatibilities**

Full side-by-side table: `<spike>\out\probe-api.md`, produced by `<spike>\probe-api.cjs`. Each item below also says whether the real repo code hits it.

1. **Nested transactions fail.**
   - libsql's `transaction()` always sends `BEGIN`, so a transaction inside another throws `SqliteError{code:"SQLITE_ERROR", rawCode:1} "cannot start a transaction within a transaction"`. better-sqlite3 uses savepoints instead.
   - Repo sites hit:
     - `src/lib/review/content.ts:128` and `:131`, inside the `.immediate()` transaction at `src/lib/review/revalidate.ts:122/170`
     - `src/lib/review/decisions.ts:163` → `revalidate.ts:170`
     - `src/lib/research/briefStore.ts:115`
     - `src/lib/research/territory.ts:420`
   - Effects:
     - `ensureWorkspace` catches the error and only logs `[review] Credibility review at startup failed`. The startup credibility review never runs and the rules version is never stored.
     - `saveCall` and `upsertFacilityContact` log `[review] Credibility review could not run`.
     - `recordReviewDecision` and `revalidateWorkspace` throw.
2. **A single `null` or `undefined` argument fails.**
   - libsql treats any lone argument of type "object" as a named-parameter map. A lone `null` throws `TypeError "failed to downcast any to object"`.
   - Repo site: `src/lib/calls/queue.ts:527` `activeBlockFor(...).get(campaignId ?? null)`. This breaks `getQueue(db, null)` and therefore `saveCall` for any call not tied to a campaign (41 tests).
3. **Some values crash the whole process instead of throwing.**
   - A lone Buffer, a Date, a boolean, a Uint8Array, or `{}` in a positional slot causes a Rust panic. The process exits with code 3221226505 (0xC0000409).
   - Panic messages: "not yet implemented: bool" at `src\statement.rs:28`, or "called `Option::unwrap()` on a `None` value" at `statement.rs:396`.
   - better-sqlite3 throws a TypeError for these. A Buffer passed as one of two or more arguments works.
4. **Extra fields on results.**
   - `get()` rows carry an enumerable `_metadata:{duration}` key. `all()` and `iterate()` rows don't.
   - `run()` returns an extra `duration` field.
   - 9 test failures, all tests comparing a `get()` row with `toEqual`. No leak appeared in the app views I scanned.
5. **`db.name` is `""`** instead of the file path. The repo uses it as a key prefix (`batch/runs.ts:179,200`, `batch/runner.ts:53,62`, `server.ts:15`).
6. **Wrong argument counts are silently accepted.** Too few arguments bind NULL and too many are ignored. better-sqlite3 throws `RangeError`.
7. **`get()` on a statement that returns no data** (e.g. an INSERT) executes it and returns `undefined`. better-sqlite3 throws a TypeError.
8. **`run()` on `INSERT … RETURNING`** reports `changes:0` and leaves the statement open. While that statement object is alive, every later COMMIT fails with `SQLITE_BUSY "cannot commit transaction - SQL statements in progress"`. The repo has no RETURNING, so this is not hit today.
9. **`pluck()` and `pragma(x,{simple:true})` are not honoured.** `pluck().get()` still returns the row object, and `pragma(x,{simple:true})` returns the row object (with `_metadata`) instead of a scalar. The repo uses neither.
10. **Unimplemented methods.** `function()`, `aggregate()`, `table()`, `backup()`, `serialize()` and `unsafeMode()` throw "not implemented". `src` uses none of them. `scripts/acceptance/pilot-capture.mjs:97` uses `db.backup()`.
11. **`close()` doesn't release the file on Windows** once any statement has run or WAL is on. Deleting the file in the same process fails with EPERM (no-WAL plus executed statements also fails). Repo test cleanup fails in about 110–144 tests. On Linux, deleting an open file works.
12. **Same behaviour in both drivers:**
    - Error class name `SqliteError`, the codes (`SQLITE_CONSTRAINT_UNIQUE`, `_FOREIGNKEY`, `_NOTNULL`, `SQLITE_BUSY`) and the messages. libsql only adds `rawCode` (2067, 787, 1299, 1, 5).
    - The `save.ts` `isUniqueKeyError` regex matches libsql's error text.
    - `lastInsertRowid` is a number.
    - Outputs of the `journal_mode = WAL`, `foreign_keys`, `busy_timeout` pragmas.
    - `.deferred`, `.immediate`, `.exclusive` exist; rollback on throw works.
    - `busy_timeout` is honoured: about 290 ms vs 308 ms for a 200 ms timeout.
    - libsql's constructor `timeout` option is in milliseconds: 200 waited 296 ms, 0.2 failed at once.

**2. Real repo code paths and the full test suite**

| Run | Steps / tests | Result |
|---|---|---|
| `<spike>\repo-compat.ts` on better-sqlite3 | 27 steps | 27 OK |
| `<spike>\repo-compat.ts` on raw libsql | 27 steps | 5 fail: two revalidations and the review decision (nested transaction), `getQueue` and the plain `saveCall` (lone null) |
| `<spike>\repo-compat.ts` on libsql + wrapper | 27 steps | 27 OK |
| Repo test suite on better-sqlite3 | 1620 | 1620 pass |
| Repo test suite on raw libsql | 1620 | 252 failed, 8 skipped, in 43 files |
| Suite on libsql + wrapper | 1620 | 1476 pass; all 144 failures are EPERM in temp-file cleanup |
| Suite on libsql + wrapper, EPERM tolerated for temp test files only | 1620 | 1620 pass |

- `repo-compat.ts` runs: migrations, `ensureWorkspace` twice, `revalidateWorkspace` twice, 10 read models, the call fixtures with `saveCall` (referral plus callback, a duplicate key, a plain call), a forced UNIQUE check, `createCampaign` / `addMembers` / `updateMembers`, and `recordReviewDecision`. Output: `<spike>\out\repo-compat-*.json`.
- With the wrapper, row counts in all 37 tables match better-sqlite3 exactly.
- The suite runs used the repo's own vitest with `<spike>\vitest.spike.config.mjs`, excluding the 6 browser/layout suites. Results are in `<spike>\out\vitest-*.json`.
- Raw libsql failures by cause (from `<spike>\classify-vitest.cjs` → `out\vitest-libsql-classified.json`):
  - 110 EPERM on cleanup after close
  - 54 knock-on failures because the review never ran (e.g. `Cannot read properties of undefined (reading 'value_json')`)
  - 41 lone null argument
  - 38 nested transaction
  - 9 `_metadata`
- Wrapper: `<spike>\libsql-compat.cjs`. It nests transactions with savepoints, binds positionally safely, throws a TypeError instead of panicking, strips `_metadata` and `duration`, sets `db.name` to the file path, and fixes `pluck`/`simple`.
- EPERM tolerance: `<spike>\tolerate-eperm.setup.mjs`.
- Size of an async rewrite if `@libsql/client` were used instead: 468 `.prepare(` call sites in 40 files, 35 `.transaction(` calls, 282 functions taking `(db: DB`.

**3. Local server for remote and embedded-replica tests**
- None of the usual options exist here:
  - No Docker or Podman.
  - WSL is not installed ("The Windows Subsystem for Linux is not installed").
  - No turso CLI or sqld on PATH.
  - turso-cli v1.0.34 and libsql-server v0.24.32 publish no Windows builds.
- The only option was the tursodb 0.8.3 Windows build from the tursodatabase/turso releases (sha256 ab97196b…f6 verified). It runs `--sync-server` with no admin prompt, but it is not a libsql server.
- Runner: `<spike>\run-server-tests.mjs` starts a fresh server for each script.
- **`@libsql/client` remote** (`<spike>\server-test.mjs` → `out\server-test.json`): every call fails with HTTP 500. The server only accepts `execute`/`batch` pipeline requests ("unknown variant `close`" / "`store_sql`"). The first call on a freshly started server took 29.9 s before failing; I did not find out why.
- **libsql-js embedded replica** (`syncUrl`):
  - `sync()` fails with `Replication(PrimaryHandshakeTimeout)` after about 3 s.
  - Writes fail with `WriteDelegation(status: Internal, "Invalid header bit 78 expected 0 or 1")`.
  - So these were not tested: replica writes, transactions including `.immediate()`, read-your-writes, two replicas seeing each other, write latency, and remote batch/transaction semantics.
- **@tursodatabase/sync 0.8.3**, the client built for this server (`<spike>\turso-sync-test.mts` → `out\turso-sync-test.json`). It is a Promise-only API, and its declared `./compat` export file is not shipped in the package.
  - The repo's 3 migrations applied: 41 tables, including the engine's internal tables.
  - Push and pull between two replicas work, and local reads see local writes.
  - When both replicas update the same row, the last push silently wins.
  - Latency on localhost: local INSERT p50 about 1 ms; `push()` p50 about 21 ms, max 24–46 ms.
  - A fresh replica connects in about 23 ms (tiny database).
  - A UNIQUE violation gives `code:"GenericFailure"` with message "step failed: UNIQUE constraint failed…".
  - `remoteWritesExperimental` returns HTTP 404.
- **@libsql/client in local `file:` mode** (`<spike>\client-local-test.mjs` → `out\client-local-test.json`):
  - The repo migrations run through `transaction('write')` + `executeMultiple` (37 tables).
  - `lastInsertRowid` is a **bigint**. Rows are objects whose values can also be read by index.
  - Bound values: `undefined` throws "cannot be passed as argument"; `true` is stored as 1 (typeof real); a Date is stored as a number.
  - Constraint errors: `code:"SQLITE_CONSTRAINT"`, `extendedCode:"SQLITE_CONSTRAINT_PRIMARYKEY"`, message prefixed "SQLITE_CONSTRAINT: …". The `save.ts` regex still matches.
  - `batch('write')` is atomic, and savepoints work inside a transaction.
  - 200 single-statement inserts took 659 ms.

**4. Timings** (`<spike>\bench.ts` → `out\bench-*.json`)

Each run used a fresh WAL file; figures are the median of 10 runs, repeated twice.

| Phase | better-sqlite3 | libsql + wrapper |
|---|---|---|
| Migrations | 16.6 / 16.9 ms | 26.9 / 25.8 ms |
| `ensureWorkspace` (corpus load + review) | 19.9 / 19.0 ms | 28.5 / 29.1 ms |
| Forced full revalidate | 6.0 / 7.5 ms | 8.2 / 8.7 ms |
| Revalidate with nothing to do | 6.2 / 6.0 ms | 7.4 / 7.6 ms |
| Total | 49.8 / 48.0 ms | 70.8 / 71.2 ms (about 1.45x) |

- Raw libsql looks faster on the review steps (about 1 ms) only because it aborts early on the nested-transaction error.

Driver micro-benchmarks:

| Operation | better-sqlite3 | libsql |
|---|---|---|
| 20k inserts in one transaction | 24 ms | 52 ms |
| 20k point `get()` calls | 46 ms | 95–101 ms |
| 200 × prepare + `all()` of 100 rows | 4.5 ms | 13.5–14.6 ms |
| 300 single-statement inserts | 3.6–4.8 ms | 266–311 ms |

- The single-statement insert gap disappears with `synchronous=NORMAL`: 5.5 ms on libsql. Both drivers report `synchronous=2` after WAL; only libsql pays about 1 ms per commit.
- Whole test suite, sum of per-file time: better-sqlite3 82.3 s, raw libsql 154.2 s, libsql + wrapper 156.2 s.

**Rule incident**
- My first suite run used a relative `--outputFile=out/...`, which vitest resolved against the repo. It created `<repo>\out\` (created 00:57:32) holding only `vitest-libsql.json` and `vitest-better-sqlite3.json`.
- I moved both files into `<spike>\out\` and deleted that empty folder. `Test-Path` now returns False. Later runs used absolute output paths.
- The repo's `node_modules\.vite` cache is unchanged (last written 11/19 11:42 PM).
- Nothing else in the repo was written by me, and no `.env`, key or `data/` file was read.
- Other recent changes in the repo (`x-client`, `x-core`, `x-serverless`, `test-results\pilot-*`, `scripts\acceptance\pilot-capture.mjs`) predate my runs and are not mine.