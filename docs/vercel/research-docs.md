# Moving the SDR Workbench to Vercel Pro and Turso: research findings and recommended architecture

**Bottom line:** keep the synchronous data layer. Swap `better-sqlite3` for `libsql@0.5.29` (the synchronous libSQL client) behind a thin wrapper. Default to remote mode, where every query goes to Turso. Start research runs with `after()` and set `maxDuration = 800`. Add a once-a-minute Vercel Cron that resumes stalled runs, using database leases only. Before trusting any of it, two problems found in the libsql source must be fixed and tested: nested transactions and named parameters.

## Confidence labels and sources

- **[doc]** means confirmed in official documentation.
- **[src]** means I read it in the package or GitHub source.
- **[unc]** means uncertain and needs verification.

Versions are taken from the npm registry on 2026-11-20. The repo has `next` 16.4.6, and I read its bundled docs in `node_modules/next/dist/docs` without changing anything. I did not edit, create or delete anything in the repo. Downloaded sources are in `<scratch>/vercel/dl/`.

---

## 1. libSQL and Turso Node clients

### 1(a) The `libsql` npm package (libsql-js)

- **Versions:** `latest` is **0.5.29** (2026-03-25). The `next` tag is `0.6.0-pre.43` (2026-09-29), a pre-release rewrite. Pin `libsql@0.5.29` exactly.
- **API style:** the default import is **synchronous**, and the README says it "aims to be compatible with better-sqlite3" [doc]. There is also an opt-in promise API at `libsql/promise`. Under the hood every call runs the network request to completion before returning, so a remote call blocks the Node event loop for the whole round trip [src].

**What works and what doesn't**, from `index.js` of 0.5.29 [src]:

| API | Status in 0.5.29 |
|---|---|
| `prepare`, `exec`, `close` | Works. `exec` accepts multi-statement strings. |
| `Statement.run`, `get`, `all`, `iterate`, `raw`, `columns` | Works. `run` returns `{changes, lastInsertRowid}`. |
| `safeIntegers`, `defaultSafeIntegers`, `inTransaction`, `interrupt`, `authorizer`, `loadExtension` | Works. |
| `sync()`, `syncUntil()` | Works (replica only). |
| `pluck()` | Only applied in `all()`. Ignored by `get()` and `iterate()`. |
| `pragma()` | Exists, but `{simple: true}` returns a row object, because it relies on `pluck().get()`. |
| `backup`, `serialize`, `function`, `aggregate`, `table`, `unsafeMode` | Throw "not implemented". |
| `Statement.bind`, `expand` | Not supported. |

**Transactions** [src]. `transaction(fn)` has `.deferred`, `.immediate` and `.exclusive` variants, but it is only a plain `BEGIN <mode>` / `COMMIT` / `ROLLBACK` wrapper. **Nested calls do not become savepoints the way they do in better-sqlite3.** An inner call issues a second `BEGIN` and fails. Its `ROLLBACK` then undoes the outer transaction, and the outer `ROLLBACK` throws, which hides the original error.

This codebase does nest: `recordReviewDecision` (`src/lib/review/decisions.ts:140`) opens a transaction and calls `revalidateWorkspace`, which opens `.transaction(...).immediate()` (`src/lib/review/revalidate.ts:122`). The wrapper also does not reject a transaction function that returns a promise.

**Named parameters** [src]:
- Locally, an object passed as the single argument binds `@x`, `:x` and `$x` to key `x`, the same as better-sqlite3.
- Edge cases: a single `null` argument, or a single Buffer argument, is treated as a named-parameter object because `typeof === "object"`.
- **Remote statements are broken in 0.5.29 and in 0.6 main.** For statements executed on the server, the code reads the statement's parameter count before anything is bound, and for a remote statement that count is 0. As a result **no named parameters are bound at all**, and SQLite runs the statement with NULLs.
- Example: `WHERE id = @id` silently matches nothing and returns `changes = 0`.
- This affects remote mode and the newer "v2" replica sync path. It does not affect the classic replica path, which fetches parameter metadata. **[unc]** I found this in the source; there is no reported issue. Prove it with a test.
- Affected call sites: `src/lib/batch/runs.ts:974`, `src/lib/repo.ts:82/474/510/672/694`, `src/lib/saved/load.ts:521/590/616`.

**Remote mode** [src]. Remote mode is used when the path starts with `libsql://`, `https://` or `http://`. It speaks Turso's HTTP protocol (Hrana).
- **Every `prepare()` makes a describe request first**, so each statement costs 2 network round trips.
- Outside a transaction, the server connection is closed after every statement. Connection-level settings such as `PRAGMA foreign_keys=ON` therefore do not carry over to the next statement.
- Interactive transactions work: the client holds one server connection from `BEGIN` to `COMMIT`.
- `PRAGMA foreign_keys` has no effect inside a transaction (standard SQLite behaviour).
- Turso documents that foreign-key enforcement is off by default ("off by default for SQLite compatibility", https://docs.turso.tech/sql-reference/pragmas).
- **[unc]** Whether foreign keys are enforced in practice in remote mode. This matters because the schema has 17 `ON DELETE CASCADE` relationships.

### 1(b) Embedded replicas

**Constructor options in 0.5.29** [src]:
- `syncUrl` and `authToken`. The older `syncAuth` is deprecated.
- `syncPeriod`, in seconds. The default 0 means no periodic sync.
- `readYourWrites`, default `true`.
- `encryptionKey`, plus `encryptionCipher` (default `aes256cbc`).
- `remoteEncryptionKey`.
- `offline`, default `false`. Setting it to `true` switches to a different mode where you write locally and push later; that mode is removed in 0.6.
- `timeout` only applies to local databases, not replicas.
- `@libsql/client` maps `syncInterval` to the same setting (`syncPeriod`).

**Documented behaviour** [doc] (https://docs.turso.tech/features/embedded-replicas/introduction):
- Reads are served from the local copy.
- Writes go to the remote primary, not to the local file first.
- "Write transactions that include reads are also sent to the primary."
- The replica that wrote sees its own data immediately. Other replicas only see it after their own `sync()` or periodic sync.
- "Do not open the local database while the embedded replica is syncing… data corruption."
- Embedded replicas are not possible in serverless environments without a filesystem.
- Deployment guides exist for Fly, Render, Koyeb, Railway and Akamai. **There is no guide for Vercel.**
- Embedded replicas are described as "fully supported in production". For new projects that need sync, Turso recommends Turso Sync instead.

**How the classic replica decides where each statement runs** (`libsql/src/replication/connection.rs`, `parser.rs`) [src]:
- Read-only statements outside a transaction run locally.
- Writes run on the primary.
- After `BEGIN`, `BEGIN IMMEDIATE` or `BEGIN DEFERRED`, **every statement until `COMMIT`, including reads, runs on the primary.** So interactive transactions with write delegation do work.
- Each delegated statement costs a describe round trip plus an execute round trip. With `readYourWrites` on, a one-off pull of new changes follows each write.
- Savepoints are allowed inside a transaction.
- `PRAGMA journal_mode=…` and `PRAGMA busy_timeout=…` with a value are rejected as an unsupported statement on this path.

**Newer sync path** [src, unc]. The current libsql Rust crate first checks `GET {url}/info`. If the server answers, it switches to a newer "v2" sync database that sends writes remotely over Turso's HTTP protocol. On that path, named parameters break as described above, and unparseable pragmas run locally instead of failing. Which path Turso Cloud triggers is unknown.

**Several Vercel instances:** each instance has its own `/tmp` copy. There is no cross-instance freshness unless each request calls `sync()` [doc + inference].

**Transaction timeout:** "Interactive transactions in libSQL lock the database for writing until committed or rolled back, with a 5-second timeout" [doc, https://docs.turso.tech/sdk/ts/reference]. The libsql-server source suggests that a transaction past 5 s is only aborted (with a transaction-timeout error) when another writer is waiting for the lock [src, unc].

**Turso Cloud limitations** [doc] (https://docs.turso.tech/cloud/limitations): `journal_mode` and `busy_timeout` are unsupported; `user_version` and `application_id` are read-only.

### 1(c) `@libsql/client`

- **Version:** **0.18.0** (2026-09-02). It depends on `libsql ^0.5.28`. The API is asynchronous.
- **`batch(stmts, mode)`** sends all statements in one request and runs them in an implicit transaction: "any failure results in a full rollback".
- **Modes:** `write` maps to `BEGIN IMMEDIATE` (forwarded to the primary and serialized), `read` to `BEGIN TRANSACTION READONLY`, and `deferred` to `BEGIN DEFERRED` [doc].
- **`transaction("write")`** returns an interactive transaction with `execute`, `batch`, `commit`, `rollback` and `close`. Each statement is a network round trip, the 5-second timeout applies, and the docs warn it "can impact performance on high-latency or busy databases" [doc].
- **URL handling:** in Node, `libsql://` is treated as HTTPS [src].
- **Local and replica connections:** these use `libsql` underneath (so the native binary is loaded even for remote URLs), with a single connection per replica, and the client runs `PRAGMA foreign_keys=on` itself [src].
- **Turso's Vercel page** says to use `@libsql/client/web` (HTTP only, no native module) on Vercel [doc, https://docs.turso.tech/integrations/vercel].
- **Fit:** switching would mean making all 468 `.prepare()` call sites and 282 functions that take `db` asynchronous. Not a good fit.

### 1(d) Newer Turso packages

- **`@tursodatabase/database` 0.8.3** (2026-10-12; 0.9.0 pre-releases exist).
  - Turso's from-scratch rewrite of SQLite. The main API is asynchronous.
  - `./compat` is a synchronous better-sqlite3-style API, **local files only**.
  - The README says it "has not yet reached 1.0", and recommends keeping backups.
- **`@tursodatabase/sync` 0.8.3:**
  - Asynchronous only.
  - `push()` and `pull()` with **"last push wins"** conflict resolution. On pull, unpushed local changes are rolled back and replayed [doc].
  - `remoteWritesExperimental` is marked experimental, and its `transactionAsync` is not supported with that flag.
  - The `./compat` export points to `dist/compat.js`, which is **missing from the 0.8.3 tarball** [src].
  - **Unsafe for leases and claims across several instances.**
- **`@tursodatabase/serverless` 1.4.1:** HTTP only (uses `fetch`), asynchronous, with `batch()` and `transaction(...)`. It is meant for databases on the new Turso engine [doc].
- **`@tursodatabase/vercel-experimental` 0.1.0:** copies database pages into the function and sends writes remotely. Asynchronous and explicitly **beta** [doc].
- **Turso's own guidance:** libSQL is "battle-tested" and right for mission-critical work, while the Turso Database engine is recommended for new projects [doc, https://docs.turso.tech/libsql].
- **Verdict:** none of these is production-ready for a synchronous data layer on Vercel.
- **Database engine:** create a **libSQL** database; `libsql` and `@libsql/client` target libSQL. **[unc]** The CLI docs show no flag for choosing the engine. Check in the dashboard.

### 1(e) Native binary on Vercel

- **Binary:** the `libsql` package pulls in `@libsql/linux-x64-gnu@0.5.29` as an optional dependency, a 9.7 MB `index.node`. It needs at most **glibc 2.18** [src], which is fine on Vercel's Linux.
- **Next.js externals:** both `libsql` and `@libsql/client` are on Next 16's built-in list of server packages it never bundles (bundled `serverExternalPackages.md`). `@tursodatabase/*` is not on that list.
- **[unc] Build tracing.** The binary is loaded with a dynamic `require(`@libsql/${target}`)`. Next's build tracer (nft) has no special case for libsql, and similar "Cannot find module '@libsql/linux-x64-gnu'" errors are reported on Netlify and SST.
  - Check that the deployed trace includes `node_modules/@libsql/linux-x64-gnu/index.node`.
  - The fallback is an `outputFileTracingIncludes` entry (shown in section 3).
- **[unc] Windows lockfile.** Make sure `package-lock.json`, generated on Windows, contains `node_modules/@libsql/linux-x64-gnu`. As insurance, add it to `optionalDependencies`; npm skips it on Windows.

---

## 2. Next.js 16 on Vercel Pro

### `after()` and `waitUntil`

- `after()` is stable since 15.1.
- It runs "for the platform's default or configured max duration of your route", and runs even when the response errors [doc, bundled `after.md`].
- It accepts a **Promise or a callback** (`AfterTask<T> = Promise<T> | AfterCallback<T>`).
- Called outside a request it throws "`after` was called outside a request scope" [src].
- On Vercel it is built on `waitUntil`: "Promises passed to `waitUntil()` will have the same timeout as the function itself… cancelled" on timeout. There are "no retries, queue, or task record" [doc].

### `maxDuration` on Pro with Fluid compute

| | Default | Maximum | Extended |
|---|---|---|---|
| Pro | **300 s** | **800 s** | **1800 s** beta (nodejs22/24/26), per function only |

Source: https://vercel.com/docs/functions/configuring-functions/duration [doc].

- Set it per route with `export const maxDuration = 800` in `route.ts`, `page.tsx` or `layout.tsx`.
- Server Actions take it from the page.
- `vercel inspect <url> --json` shows the effective `timeout`.

### Cron Jobs

- **Limits on Pro:** up to 100 per project, minimum interval **once per minute**, per-minute precision. Times are UTC [doc].
- **Request:** Vercel sends an HTTP GET to the **production** deployment, with user agent `vercel-cron/1.0` and an `x-vercel-cron-schedule` header.
- **Authentication:** add a `CRON_SECRET` environment variable; Vercel sends `Authorization: Bearer <CRON_SECRET>`.
  - Each deployment captures the secret at build time, so you must redeploy after changing it.
- **Behaviour:**
  - Vercel does **not retry** failed runs.
  - Delivery is best effort: runs can be missed or **duplicated**.
  - Runs can **overlap**.
  - Cron does not follow redirects.
- **Syntax:**
  ```json
  {"crons":[{"path":"/api/cron/runs","schedule":"* * * * *"}]}
  ```
- **Status:** Cron Jobs are now called a "legacy feature" that will move to **Schedules** (beta). `crons` in `vercel.json` still works.
- **[unc]** Whether Cron reaches a production deployment that has Deployment Protection set to "All Deployments". Not confirmed in the docs.

### Middleware versus proxy in Next 16

- The file is **`proxy.ts`** at the project root, or in **`src/proxy.ts`** when `app/` lives in `src/` (as it does here).
- Export a function named `proxy`, or a default export, plus an optional `config.matcher` [doc, bundled `proxy.md`].
- **The runtime is always Node.js and cannot be configured.** Setting `runtime` throws an error. To keep the edge runtime you must stay on the deprecated `middleware.ts` [doc, `version-16.md`].
- **Matchers:** use constants. Exclude `_next/static`, `_next/image` and assets, for example `'/((?!api|_next/static|_next/image|.*\\.png$).*)'`.
- **Cookies and redirects:** read with `request.cookies.get(name)?.value`, and redirect with `NextResponse.redirect(new URL('/login', request.url))`.
- **Auth guidance:** the docs say to do only optimistic, cookie-only checks in proxy and to re-verify inside Server Functions and route handlers.

### System environment variables

- `VERCEL=1`.
- `VERCEL_ENV` is `production`, `preview` or `development`.
- `VERCEL_URL`, `VERCEL_BRANCH_URL` and `VERCEL_PROJECT_PRODUCTION_URL` all **exclude the protocol**.
- `VERCEL_PROJECT_PRODUCTION_URL` is always set, even in previews, and is the shortest custom domain or the `vercel.app` domain [doc].

### Filesystem

- The filesystem is read-only, with a writable `/tmp` of **up to 500 MB**.
- `/tmp` belongs to one instance and is lost when the instance stops [doc].

### Concurrency

- With Fluid compute, several requests share one Node process on an instance, and the platform scales out to more instances automatically.
- Module and global memory is per instance and is not shared between instances.
- An unhandled rejection stops the process once the current requests finish.
- Default region for new projects is **iad1** (Washington, D.C.), which can be changed with `"regions"` in `vercel.json` [doc].

### Other background options

- **Vercel Workflows** is generally available (since April 2026): durable steps with retries and no overall time limit, with each step bounded by the function's `maxDuration`.
- **Queues** and **Daemons** are in public beta [doc].

---

## 3. Recommended architecture for this codebase

### Choice: `libsql@0.5.29` synchronous API, remote mode by default

**Why remote mode:** a single primary means every read sees the latest data from any instance. There is no `/tmp` state, no sync step and no initial download on cold start.

**Cost:** 2 round trips per statement, and each one blocks the event loop. To keep that small:
- Create the Turso database in the AWS region that matches the Vercel function region, for example `aws-us-east-1` with `iad1`.
- **[unc]** Region names: check with `turso db locations -l`.

**Embedded replica (`SDR_DB_MODE=replica`)** is an optional later optimization behind the same wrapper:
- Use a fresh `/tmp` file per process and no `syncPeriod`.
- Call `db.sync()` at the start of every request (in `appDb()` and in pages) and between research steps.
- It makes reads local, but transactions still run remotely. It adds the uncertain sync-path choice from 1(b), and Vercel is not a documented target.
- Adopt it only if measurements show pages are slow.

**Rejected:**
- `@libsql/client`, `@tursodatabase/serverless` and `@tursodatabase/vercel-experimental`, because all are asynchronous.
- `@tursodatabase/sync`, because last-push-wins conflict resolution breaks claims across instances.

### Required database wrapper (`src/lib/db/index.ts`)

```ts
import Database from "libsql";                  // pin "libsql": "0.5.29"
import { randomUUID } from "node:crypto";
type Raw = InstanceType<typeof Database>;
export const dbMode = () => !process.env.TURSO_DATABASE_URL ? "local"
  : process.env.SDR_DB_MODE === "replica" ? "replica" : "remote";

function openRaw(file: string): Raw {
  const url = process.env.TURSO_DATABASE_URL!, authToken = process.env.TURSO_AUTH_TOKEN;
  if (dbMode() === "remote") return new Database(url, { authToken });          // libsql://<db>-<org>.turso.io
  if (dbMode() === "replica") {
    const db = new Database(`/tmp/sdr-${randomUUID()}.db`, { syncUrl: url, authToken, readYourWrites: true });
    db.sync();                                                                  // bootstrap before first read
    return db;
  }
  const db = new Database(file);                                               // local dev/tests (:memory: ok)
  if (file !== ":memory:") db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000");             // never on Turso (unsupported)
  return db;
}

// better-sqlite3-faithful transaction: top level BEGIN <mode>, nested -> SAVEPOINT
let sp = 0;
export function makeTx(raw: Raw) {
  return <A extends unknown[], R>(fn: (...a: A) => R) => {
    const run = (mode: "" | "IMMEDIATE" | "EXCLUSIVE") => (...a: A): R => {
      const nested = raw.inTransaction, name = `sp${++sp}`;
      raw.exec(nested ? `SAVEPOINT ${name}` : `BEGIN ${mode}`);
      try {
        const r = fn(...a);
        if (r && typeof (r as any).then === "function") throw new TypeError("Transaction function cannot return a promise");
        raw.exec(nested ? `RELEASE ${name}` : "COMMIT");
        return r;
      } catch (e) {
        if (raw.inTransaction) raw.exec(nested ? `ROLLBACK TO ${name}; RELEASE ${name}` : "ROLLBACK");
        throw e;
      }
    };
    return Object.assign(run(""), { deferred: run(""), immediate: run("IMMEDIATE"), exclusive: run("EXCLUSIVE") });
  };
}
// Statement wrapper: always pass ONE array (avoids null/Buffer/named pitfalls);
// throw on a plain-object argument in ALL modes, and convert the ~9 named-param call sites to positional "?".
```

Keep the `globalThis` singleton, so there is one connection per instance and the replica file is never opened twice.

### Migrations

- **The race:** two cold instances can both run migrations at once. The second fails with "already exists".
- **The fix:** run the migration loop inside one `BEGIN IMMEDIATE`, re-reading `schema_migrations` inside it, or run migrations in the build command.
- **Separate databases:** give Preview its own Turso database and token (scope the environment variables per environment). Otherwise a preview build migrates production.

### Transactions and the revalidation pass

Whole-transaction latency is roughly statement count × 2 round trips in either mode. To avoid the 5-second timeout:
- Log the statement count and elapsed time per transaction.
- Keep write transactions under about 2–3 s.
- Batch per-row reads into `IN (…)` lists.
- If the revalidation pass is too slow, move the read and compute phase out of the transaction and keep only the writes inside it.
- Handle the transaction-timeout error by retrying, or by leaving the pass to the next bootstrap. `revalidateAfterWrite` already swallows failures.

### Background research runs

- **Starting a run:** `startRun` becomes:
  ```ts
  const p = runInProcess(db, id); try { after(p); } catch {}
  ```
  The `catch` covers tests and scripts outside a request.
- **Route config:** add `export const maxDuration = 800` to every route or page that starts runs, and to the cron route.
- **Run budget:** keep `runTimeoutMs()` and the soft deadline at or below about 700 s, or move to the 1800 s beta. Today a stale run is re-queued and **restarts from scratch**, so a run that needs more than `maxDuration` would loop forever.
  - The real fix is checkpointing per Claude call. Long term, Vercel Workflows can run each Claude call as a separate step.
- **Leases on Vercel:**
  - **Disable `pidAlive`** in `isLeaseStale` when `process.env.VERCEL` is set. Process IDs are per instance and meaningless across instances, so a missing pid could trigger a double execution.
  - Rely on `lease_until` only: about 3 minutes, renewed every 30 s.
  - Keep the claim as a conditional `UPDATE` that checks `changes`.
- **Cron resume:** `GET /api/cron/runs`, every minute.
  - Check the Bearer `CRON_SECRET`.
  - Call `resumeOrphanedRuns` plus the batch runner's resume.
  - Shorten `ORPHANED_QUEUED_MS` to about 90 s.
  - Overlapping or duplicate cron runs are safe because claims are atomic.
  - Cron only reaches production, so previews rely on `after()` alone.

### Sign-in and configuration

- **`src/proxy.ts`** checks an HMAC-signed `exp.sig` cookie with `node:crypto` (`timingSafeEqual`).
  - On failure it returns 401 for `/api/*` and otherwise redirects to `/login?next=…`.
  - Matcher:
    ```ts
    ['/((?!login|api/auth|api/cron|_next/static|_next/image|favicon.ico).*)']
    ```
  - Re-check the session inside route handlers and Server Actions.
- **Allowed hosts:** add `VERCEL_URL`, `VERCEL_BRANCH_URL` and `VERCEL_PROJECT_PRODUCTION_URL` (hostnames, no scheme) automatically to `SDR_ALLOWED_HOSTS`.
- **Environment variables:**
  - `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`.
  - `SDR_PASSWORD`, `SDR_SESSION_SECRET` (32 or more random bytes).
  - `CRON_SECRET` (16 or more characters).
  - `ANTHROPIC_API_KEY`, only after sign-in is live.
- **`next.config`:**
  ```ts
  serverExternalPackages: ["libsql","exceljs"],
  outputFileTracingIncludes: {"/**":["./node_modules/@libsql/linux-x64-gnu/**/*"]}
  ```
  The include is only needed if the trace check fails. The docs show `'/*'` as the all-routes key; `'/**'` is the safer pattern.
- **`vercel.json`:**
  ```json
  {"regions":["iad1"],"crons":[{"path":"/api/cron/runs","schedule":"* * * * *"}]}
  ```

### Verification gates

1. **Full test suite against `turso dev`** (a local libSQL server) in remote mode, plus the suite on local `libsql` `:memory:`.
2. **Named-parameter test:** an object binding to `@id` gives `changes === 1`. This confirms or refutes the bug from 1(a).
3. **Nested transaction test:** `recordReviewDecision` → `revalidateWorkspace`.
4. **Foreign keys on Turso Cloud:** inserting an orphan row should fail, and a cascade delete should fire. If not, add explicit child deletes, or test running `PRAGMA foreign_keys=ON; BEGIN IMMEDIATE` as one `exec`.
5. **Transaction timing:** for a full `revalidateWorkspace` and for research persistence, check duration against the 5 s limit, and log any transaction-timeout errors.
6. **Deployment trace and lockfile:** the deployed function trace contains `@libsql/linux-x64-gnu/index.node`, and the lockfile contains that package.
7. **Background run survival:** a run survives closing the tab (via `after()`), and a forced timeout is resumed by cron within about 4 minutes. A request without the secret gets 401.
8. **Cold-deploy migrations:** two concurrent first requests do not fail on migrations.
9. **Deployment Protection:** if production protection is enabled, confirm Cron still reaches `/api/cron/runs`.

**Sources:**
- https://github.com/tursodatabase/libsql-js (README, `docs/api.md`, `index.js` at v0.5.29, `src/statement.rs` at v0.5.29)
- https://github.com/tursodatabase/libsql (`libsql/src/replication/connection.rs`, `parser.rs`, `hrana/hyper.rs`, `hrana/mod.rs`, `sync/connection.rs`, `database/builder.rs`; `libsql-server/src/connection/connection_manager.rs`)
- https://www.npmjs.com/package/libsql, https://www.npmjs.com/package/@libsql/client, https://www.npmjs.com/package/@tursodatabase/database, https://www.npmjs.com/package/@tursodatabase/sync, https://www.npmjs.com/package/@tursodatabase/serverless
- https://docs.turso.tech/features/embedded-replicas/introduction, https://docs.turso.tech/sdk/ts/reference, https://docs.turso.tech/integrations/vercel, https://docs.turso.tech/cloud/limitations, https://docs.turso.tech/libsql, https://docs.turso.tech/sync/usage, https://docs.turso.tech/sync/conflict-resolution, https://docs.turso.tech/sql-reference/pragmas
- Bundled Next 16.4.6 docs: `node_modules/next/dist/docs/01-app/03-api-reference/04-functions/after.md`, `03-file-conventions/proxy.md`, `02-route-segment-config/maxDuration.md`, `05-config/01-next-config-js/serverExternalPackages.md`, `05-config/01-next-config-js/output.md`, `02-guides/upgrading/version-16.md`, `02-guides/authentication.md`; `next/dist/server/after/after.d.ts`
- https://vercel.com/docs/functions/configuring-functions/duration, https://vercel.com/docs/fluid-compute, https://vercel.com/docs/cron-jobs, https://vercel.com/docs/cron-jobs/manage-cron-jobs, https://vercel.com/docs/cron-jobs/usage-and-pricing, https://vercel.com/docs/schedules, https://vercel.com/docs/environment-variables/system-environment-variables, https://vercel.com/docs/functions/runtimes, https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package, https://vercel.com/kb/guide/background-workers-on-vercel, https://vercel.com/docs/functions/configuring-functions/region, https://vercel.com/docs/deployment-protection
- https://github.com/tursodatabase/libsql-client-ts/issues/186