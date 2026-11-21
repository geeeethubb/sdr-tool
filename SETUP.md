# Formic SDR Workbench — setup and verification

`README.md` is the product brief; this file covers running and checking the app. Architecture, module map and
behavior rules: `docs/ARCHITECTURE.md`. Verified vendor API notes: `docs/vendor/` (Claude web search:
`docs/vendor/anthropic-web-search.md`; Apollo: `docs/vendor/apollo.md`).

## Requirements

- Node.js 20.9 or newer (built and tested on Node 24.14, Windows 11), npm.
- An Anthropic API key for live research (Claude Console → API keys). Web search must be enabled for the key's
  organization (see [Anthropic account](#anthropic-account)).
- Chrome or Edge installed, only for the browser checks (`npm run e2e:ui`, `npm run screens`).

## Install and start

```sh
cp .env.example .env.local      # then set ANTHROPIC_API_KEY (the only required value)
npm install && npm run build && npm start
```

Open **http://127.0.0.1:3000** (localhost only). `npm run dev` runs the development server on the same port. The app
has no login on your computer because it is a single-user local pilot (unless you set `SDR_PASSWORD`, which turns on
the same shared-password sign-in the hosted version uses; with `TURSO_DATABASE_URL` set, a password is required). It
listens only on 127.0.0.1, answers only requests addressed to localhost, and refuses cross-site writes. To reach it
from another machine on purpose, change `-H` in `package.json` and list the host name in `SDR_ALLOWED_HOSTS`.

To host it for the team on Vercel with a Turso database, follow **`docs/DEPLOY_VERCEL.md`** (step by step: database,
token, environment variables, password, cron secret, redeploy, verification checklist).

On first start the app creates and migrates `./data/sdr.sqlite`. It also defines the six runs of the first research
batch, loads the saved public research, runs the credibility review over it, and opens **Research** with **Run first
research batch**. Later visits open **Calls**. Stop the server before you delete `./data` to reset the workspace. `./data`, `.env*` (except `.env.example`),
`*.xlsx`, `*.csv` and `*.pdf` are git-ignored.

Changes to `.env.local` take effect after a restart (`Ctrl+C`, then `npm start`). On Vercel, settings live in
Project → Settings → Environment Variables and take effect after a redeploy; the app's setup hints say so there.

### Upgrading an existing workspace

**Back up first.** Stop the server, then copy `data/sdr.sqlite` somewhere safe, together with any `sdr.sqlite-wal` /
`sdr.sqlite-shm` files beside it.

The first time the upgraded app opens the database (the first page load after `npm start`), it upgrades the workspace
automatically:
- It applies migration 3 (`credibility_review`). The migration only adds columns and tables.
- It runs the credibility review once over every saved record. This happens because the stored rules version
  (`settings.credibility_rules_version`) is older than the app's.

The review keeps every id, source, quote, rep correction, campaign member, call, callback, note and handoff. It fills in:
- which records need review;
- duplicate links;
- evidence verdicts;
- contact-name and route-type corrections;
- the search counts;
- the rebuilt briefs.

If the review fails, the error is logged with a `[review]` prefix and saved work stays usable; the next start tries
again. A second start changes nothing. How it works: `docs/ARCHITECTURE.md`
([Credibility review](docs/ARCHITECTURE.md#credibility-review-srclibreview)).

## Configuration (`.env.local`)

| Variable | Effect |
|---|---|
| `ANTHROPIC_API_KEY` | **Required for live research.** Named lookups and East Bay discovery run through Anthropic's Claude Messages API with hosted web search. Without it, live runs show **Setup needed**; saved research is shown with its original date and saved phone routes stay callable. |
| `ANTHROPIC_MODEL` | Optional. Model used for research; default `claude-opus-5-5`. Settings → Providers shows the model in use. |
| `APOLLO_API_KEY` | Optional contact lookup: people search, plus enrichment of one selected person, from a facility page. Research and calling work without it. `APOLLO_REVEAL_PHONE=1` also requests direct or mobile numbers, which costs Apollo credits. |
| `GEOCODER=census` | Optional. Geocodes street addresses with the US Census geocoder (no key) for polygon territory checks. Otherwise the check falls back to ZIP and neighborhood rules. |
| `SDR_NAME`, `SDR_CALLBACK_NUMBER` | The rep's name and callback number used in every opener ("Hi, this is {SDR_NAME} with Formic. …") and voicemail script. No screen has the name built in: change the variable and restart to test with another rep. |
| `SEARCH_PROVIDER=fixture` | Swaps in the labeled offline fixture corpus (test data) for demos and tests. Use it only with a separate `SDR_DB_PATH`, so fixture records never mix into Nick's workspace. `SEARCH_PROVIDER=none` turns live research off. |
| `SDR_DB_PATH` | Location of the SQLite database (default `./data/sdr.sqlite`; on Vercel without Turso `/tmp/sdr.sqlite`). Ignored when `TURSO_DATABASE_URL` is set. |
| `SDR_DB_DRIVER=libsql` | Opens the local database file through the libsql driver instead of better-sqlite3 (`npm run test:libsql` runs the test suite this way). Unset: better-sqlite3, as before. |
| `SDR_RUN_TIMEOUT_MS` | Per-run time limit for research and discovery (default 15 min; 700 s on Vercel). |
| `SDR_ALLOWED_HOSTS` | Extra host names (comma-separated, no scheme) the API answers on besides localhost (on Vercel also the deployment's own addresses). On Vercel, once a custom domain is added, list the project's `vercel.app` address here too, or it stops answering (`docs/DEPLOY_VERCEL.md` → Custom domains). |
| `SDR_ALLOW_CLOCK_OVERRIDE=1` | Test servers only: lets the `x-sdr-now` header move the request clock. Never set it for normal use; it is ignored on Vercel. |

Hosting only (`docs/DEPLOY_VERCEL.md`; leave unset on your computer and the app behaves exactly as described above):

| Variable | Effect |
|---|---|
| `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | Store everything in this Turso (libSQL) database instead of a local file. On Vercel without them the data is temporary and every page says **Storage is temporary**. A shared database is never open: with `TURSO_DATABASE_URL` set, `SDR_PASSWORD` is required, on your computer too. |
| `SDR_PASSWORD` | Shared sign-in password: every page and API then needs sign-in. Required on Vercel and with `TURSO_DATABASE_URL`; without it the app shows **Setup needed** and stays locked. A blank or spaces-only value counts as not set. In `.env.local`, write it in double quotes and leave out `$`, `\` and `"`: Next's .env loader changes them before the app sees the value (unquoted, it also drops spaces at the ends and cuts the value at a `#`). |
| `SDR_SESSION_SECRET` | Optional: signs the sign-in cookie (32+ random bytes). Changing it, or the password, signs everyone out. |
| `CRON_SECRET` | 16+ random characters. Vercel Cron sends it to `/api/cron/runs`, which resumes interrupted research runs every minute. |

Keys are read only on the server. They are never sent to the browser and never appear in responses or logs.

### Testing with a second SDR (workspace defaults)

The pilot workspace is set up for one rep. Before a second SDR tests it, check these defaults (they are reported, not
built into the screens):
- **`SDR_NAME`** — the name in every opener and voicemail script. It defaults to the first rep's name when unset, so set
  it for each person (one server per rep, each with its own `SDR_DB_PATH`).
- **`SDR_CALLBACK_NUMBER`** — the number read out in voicemail scripts; it is omitted when unset or invalid.
- **Callback owner** — each callback (`follow_ups.owner`) is stamped with `SDR_NAME` when it is saved (the column default is the first rep's name); there is no per-rep
  assignment yet, so two reps sharing one database see each other's callbacks.
- **Territory scope** — the saved searches, the Calls start shortcut and the Research intro use the active territory in
  **Settings → Territory** (the first rep's saved scope). A second rep with another territory needs that territory set
  as the default first; searches keep the territory they ran with and say so when it differs.
No other research provider is used: there is no fallback to another search API.

### Anthropic account

- **Web search must be enabled** for the organization that owns the key. An admin controls it in the
  [Claude Console → Settings → Capabilities](https://platform.claude.com/settings/capabilities); the same page
  controls web fetch, which the app uses to read operator pages and public filings in full. When either is turned
  off, the API rejects the request and the app shows **Setup needed** with that message.
- The key must be allowed to use the model (`ANTHROPIC_MODEL`, default `claude-opus-5-5`). An unknown or
  unavailable model, a rejected key, or a billing problem also shows **Setup needed** with the exact cause.
- Settings → Providers shows *Live research: Claude web search · model* with **Configured** or **Setup needed**, the
  action to take, and the last setup error with its date.

### Cost

Each research run is billed to the Anthropic account: web search costs **$10 per 1,000 searches** plus standard token
costs for the content it returns; a search that fails with an error is not billed; web fetch has no charge beyond the
tokens of the fetched content. Token prices depend on the model. Sources:
[web search pricing](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool#usage-and-pricing) ·
[web fetch pricing](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-fetch-tool#usage-and-pricing) ·
[model pricing](https://platform.claude.com/docs/en/about-claude/pricing).

Each research job caps searches and page reads with `max_uses` (continuations included) and allows a bounded number
of `pause_turn` continuations, so every attempt of a run has a fixed upper bound on searches. Retry re-runs one run
only; successful runs are never re-run. The Usage page in the Claude Console shows actual spend.

## Research statuses

| Shown | Meaning | What to do |
|---|---|---|
| **Setup needed** | No `ANTHROPIC_API_KEY`, or the API refused the setup: rejected key, key not allowed to use the model or web search, unknown model, web search / web fetch turned off for the organization, billing problem. | Follow the line on Research (it links to Settings), restart (on Vercel: redeploy), then **Run pending research**. |
| **Retry** | A transient failure: rate limit (HTTP 429, or a search error such as `too_many_requests` returned inside an HTTP 200 response), overload or server error, network or time limit, a run cut off after its continuation limit, a refusal, or a reply that ran no successful web search (no live evidence to save). | **Retry** re-runs that one run. Results saved before the failure stay visible ("N matches so far"); a retry replaces them without duplicating facilities, sources or campaign entries. |
| **N eligible · M need review** / **0 matches** | The discovery run finished: at least one web search executed and the qualification pass completed. Counts are distinct facilities. **0 matches** means nothing is eligible and nothing waits for review. It never appears for pending or failed runs. | Select eligible matches and **Add to campaign**. |
| **N saved matches** | Saved public records matched while live search waits for setup. | Usable now; live search adds to them once configured. |
| **Needs review (N)** | Records held by the credibility review, each with its reason: an unresolved site identity (a directory or map page, a returns address), a possible duplicate, or a match that rests only on weak evidence. (A contact whose name looks malformed shows **Name needs review** on the facility record and is never recommended until a rep decides.) They are not counted as eligible, are held back by **Add to campaign**, and stay out of new prospects in the call queue. Due callbacks and referrals still surface. | Open the facility record and choose **Confirm**, **Use this name**, **Not the same site** or **Reject**. A decision always wins over the rules and survives restarts. |
| **Removed by validation (N)** | The row's only basis failed validation (for example a navigation link or an allergen list). It is kept with its sources, collapsed at the end of the list. | Nothing; open it to see why. |
| **Fixture** | Labeled test data (`SEARCH_PROVIDER=fixture`). | Never mix into a real workspace. |

Every factual line in a brief or match (address, what happens there) shows a clickable source with the kind of date:
the source's own date first ("Dated Sep 20, 2022", "Documented in 2022" for an old record about work or equipment, or
"Page date unknown"), then "Retrieved …" or "Confirmed by rep …". The exact quote is in the link's tooltip and in the
facility's evidence list. A number is labeled **Facility switchboard** only when it is printed with the site's street
address on the operator's own page. A general or company number reads **Company line**; it is still callable.

## In-app help

**Workflow** has a compact Quick start and an **SDR operating guide** with eight chapters, from running research to
reading pilot metrics; provider and territory setup is under `/workflow#admin-setup`. Each chapter has a deep link
(for example `/workflow#read-a-brief`). The brief, Matches and Calls link to their chapter (**How to read this brief**,
**How to evaluate matches**, **How to log a call**), and the chapter offers a "Back to …" link to the same place.

## CRM workbook and CSV import

Open **Settings → Import**, choose `Formic_SDR_Account_Map.xlsx` (tabs *Customer sites*, *Salesforce rows*, *Call
list*, *Contact evidence*, *Call notes*) or a CSV file, review the column mapping and any ambiguous matches, then
commit. Importing the same export again keeps one copy of each row. An account missing from a partial import stays
**CRM status unknown**. Imported call history appears in a facility's history and is excluded from pilot metrics.
Imported sites count as curated records in the credibility review. The duplicate rules link a CRM site at a researched
site's address to that site; the two records are never merged. Files and notes stay on this machine. (On Vercel they go
into the deployment's database, and files are limited to 4 MB because Vercel refuses larger uploads: export the tabs
you need as separate CSV files. Locally the limit is 20 MB.)

### Handoff CSV (Salesforce mapping)

The handoff CSV (Download CSV on a handoff, Export CSV on Handoffs) keeps its earlier columns in the same order and
appends two at the END: **Agreed next step** (the next step agreed on the call, separate from the automation interest)
and **Unverified from research** (facts from research the rep still has to verify). The header ends
"…, Handoff status, Handoff ID, Agreed next step, Unverified from research". A blank territory rep stays blank in the
CSV (the app shows "Unassigned"). Map the two new columns in the Salesforce import, or ignore them.

## Pilot questions for the lead

Open product questions from the pilot pass (docs/pilot), to settle before a wider rollout:
1. Should a facility that is held for review in **every** search it appears in also be held from campaigns? Today only
   the search's own hold applies; the add preview names it ("Held for review in this search").
2. Should **do not contact** be enforced server-side when adding to a campaign? Today the add preview and the queue
   report it and the queue never calls it, but the member is added.
3. Should a **reference site** (the brief's own plant, usually outside the territory) need an explicit confirmation
   before it enters a campaign? Today it stays addable deliberately and the picker names it ("Reference site — outside
   the territory").

## Checks

Offline checks (no Anthropic calls, no cost). The tests and e2e scripts use temporary databases, never `./data`. Any
Claude traffic goes to a local mock of the Messages API (`scripts/lib/mock-anthropic.mjs`, test data only).

```sh
npm run typecheck            # TypeScript. This is the static check; the project has no lint tool.
npm test                     # Vitest unit, integration and data-acceptance tests (tests/**/*.test.ts).
                             # On Windows, run it from PowerShell.
npm run test:libsql          # the same suite (browser suites excluded) on the libsql driver (SDR_DB_DRIVER=libsql)
npm run build                # production build (the e2e and acceptance scripts need it)
npm run e2e:api              # API acceptance, three scenarios: A fixture corpus; B no key (Setup needed);
                             # C mock Claude — ANTHROPIC_API_KEY=test-key against the local mock: search results,
                             # citations, pause_turn, no search, empty results, tool errors inside HTTP 200,
                             # rejected key, interrupted run + retry. Run one with: node scripts/e2e-api.mjs C
npm run e2e:ui               # browser acceptance in Chrome/Edge at desktop and phone sizes
npm run test:mock-anthropic  # self-test of the mock through the official SDK and the app's provider (no build)
npm run screens              # screenshots of every screen (test-results/screens-all)
```

Audit acceptance (spec §6 in `docs/audit/Formic_SDR_Claude_Code_System_Prompt.md`). Like the checks above, these run on
temporary databases with the local mock Anthropic API and never touch `./data`:

```sh
npm run acceptance:visual    # AFTER captures at 390×844, 855×643 and 1440×900 (scripts/acceptance/capture.mjs),
                             # compared with the BEFORE captures in test-results/before
npm run acceptance:data      # every credibility fixture on saved-shaped and newly generated input; counts against
                             # distinct facilities; rep decisions and corrections surviving reloads
npm run acceptance:flow      # research to call: filters and hidden selections, add to a campaign twice, referral +
                             # callback, reload, meeting, handoff and CSV, metrics
npm run acceptance:sop       # brief → operating-guide chapter → back, in a fresh and a completed workspace
npm run acceptance:first-use # pilot: first use from empty Calls to a call-ready queue entry, at 1366×768 and 390×844,
                             # plus the keyboard-only pass (select, create, cancel)
npm run acceptance:interrupted # pilot: retry after a failed save, return to the match list, campaign scope switching,
                             # a returned search keeping its scope
npm run acceptance           # all of the above
```

The two pilot suites, `tests/acceptance-data-rebuild.test.ts` and the pilot capture run on a TEMP COPY of
`test-results/pilot-baseline/workspace-copy.sqlite` (a snapshot of the rep's workspace; not in git). The copy is made
from a read-only connection, so the snapshot and `./data` are never written. Without the snapshot the rebuild test
skips with a message and the two suites stop with exit code 2.

Pilot capture (docs/pilot/IMPLEMENTATION_PLAN.md E2), view-only, after a build:

```sh
npm run acceptance:flow      # regenerates test-results/acceptance/r2c (populated Calls at the pilot sizes)
node scripts/acceptance/pilot-capture.mjs --db test-results/pilot-baseline/workspace-copy.sqlite --out test-results/pilot-after --sizes 1366x768,840x900,390x844 --populated-from test-results/acceptance/r2c --check
node scripts/acceptance/pilot-capture.mjs --db test-results/pilot-baseline/workspace-copy.sqlite --out test-results/pilot-after/zoom --sizes 1366x768 --zoom 125 --long-names --check
```

`--check` writes `targets.json` next to the screenshots and exits 1 on any missed target; the first run also writes
`comparison.html` (BEFORE | AFTER first views, a local file).

Each e2e run starts its own production server against a temporary database, and so does each acceptance script that
needs a server. Those servers set `SDR_ALLOW_CLOCK_OVERRIDE=1`, which lets the `x-sdr-now` header fast-forward to a
callback's due time. Never set that variable for normal use.

A typical pre-merge check: `npm run typecheck`, `npm test`, `npm run build`, then `npm run e2e:api`, `npm run e2e:ui`
and `npm run acceptance`.

### Live verification (real Claude web search, billed)

`npm run verify:live` (`scripts/live-batch.mjs`) runs the first research batch (Mary's Gone Crackers, World Pantry,
True Story Foods, then their three East Bay searches) against the real Anthropic API. It starts the production server
on a temporary database — never `./data` — with only the Anthropic key (Apollo and `SEARCH_PROVIDER` unset), and
prints per seed whether a live search ran, the brief status, the qualified East Bay facility count and one cited match.
It writes `test-results/live-batch.json` (key redacted) and exits 0 only when every seed ran a live search and every
run finished. It is billed like normal research (see [Cost](#cost)); the script's header lists exactly what it checks.

```sh
npm run build
ANTHROPIC_API_KEY=... npm run verify:live          # or leave the key in .env.local
npm run verify:live -- --timeout-min 120            # allow slower runs
```

In PowerShell: `$env:ANTHROPIC_API_KEY = "..."; npm run verify:live`. Set `ANTHROPIC_MODEL` the same way to verify
another model.
