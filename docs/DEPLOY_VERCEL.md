# Deploying the SDR Workbench to Vercel (with Turso)

This guide puts the workbench on the internet for the team: Vercel runs the app, Turso keeps the data, and a shared
password keeps strangers out. It is written for someone who has not done this before; follow the steps in order.
Plan on about 30 minutes.

Running the app on your own computer is covered in `SETUP.md`; nothing in this guide changes how it runs there.

## What you need

- A **Vercel Pro** account, with this repository's GitHub project imported into a Vercel project. Pro is required:
  research runs need functions that can run for up to 800 seconds, and the job that resumes interrupted runs is a
  Cron Job that runs every minute. (Not imported yet? Vercel → **Add New → Project** → pick the repository → keep the
  defaults: framework Next.js, build command `npm run build` → **Deploy**. That first deployment will show **Setup
  needed** until you finish this guide.)
- A **Turso** account (turso.tech).
- Your **Anthropic API key** (Claude Console → API keys), for live research.
- **Node.js** on your computer, only to generate random secrets in step 4.

How the pieces fit:

| Piece | What it does |
|---|---|
| Vercel | Builds and runs the app. Functions run in the `iad1` region (Washington, D.C.), pinned in `vercel.json`. |
| Turso | The database. Everything you save (calls, campaigns, research, imports) lives there. |
| `SDR_PASSWORD` | One shared password. Every page and API asks for it; you stay signed in for 30 days per browser. |
| Vercel Cron | Calls `/api/cron/runs` every minute (set in `vercel.json`) so research runs that were cut off continue on their own. |

The deployed workbench starts **empty**: nothing from your local `./data` folder is copied. The first page load sets up
the database and loads the saved public research, the same way a fresh local workspace starts.

## Step 1 — Create the production database in Turso

Create it in **AWS us-east-1** (Turso calls it `aws-us-east-1`): that is next to Vercel's `iad1`, and every database
query travels between the two, so distance makes every page slower.

**In the Turso dashboard** (easiest):

1. Sign in at turso.tech and open the dashboard.
2. Create a database. Name it, for example, `sdr-production`.
3. For the location (or the group's location), choose **AWS us-east-1** (`aws-us-east-1`, US East, N. Virginia).
4. If you are asked which engine to use, choose **libSQL**: the app's driver (`libsql` 0.5.29) talks to libSQL.
5. Open the new database and copy its **URL**. It starts with `libsql://`, for example
   `libsql://sdr-production-your-org.turso.io`. This is `TURSO_DATABASE_URL`.

**Or with the Turso CLI** (macOS or Linux; on Windows use WSL, or use the dashboard):

```sh
turso auth login
turso db locations                                     # lists location names; look for aws-us-east-1
turso group create sdr --location aws-us-east-1        # a group of databases in that location
turso db create sdr-production --group sdr
turso db show sdr-production --url                     # prints the libsql:// URL → TURSO_DATABASE_URL
```

## Step 2 — Create a token for the database

The token is the database's password. Treat it like one: never put it in a chat, an email, a screenshot or a commit.

- **Dashboard:** on the database's page, create a token with **read and write** access. If it asks for an expiry,
  choose none, or note the date: when the token expires the app stops working until you replace it.
- **CLI:** `turso db tokens create sdr-production` prints the token.

This value is `TURSO_AUTH_TOKEN`.

## Step 3 — A separate database for Preview (or none)

Vercel builds a **Preview** deployment for every branch and pull request. A preview must **never** use the production
database: it would read and change production data, and an unfinished branch would apply its database changes
(migrations) to production on its first request. Choose one:

- **A separate Preview database (recommended if you use previews):** repeat steps 1 and 2 with another name, for
  example `sdr-preview`, and keep its URL and token apart from production's.
- **No database for Preview:** set no `TURSO_*` variables for Preview. Previews then keep their data in temporary
  storage and show the **Storage is temporary** notice (see below). Fine for a quick look; anything saved there is lost.

## Step 4 — Generate the secrets

| Variable | What to use |
|---|---|
| `SDR_PASSWORD` | The password the team will type. Pick a long passphrase (at least 16 characters) and share it privately. A blank or spaces-only value counts as **not set** (the deployment stays on **Setup needed**). The app never trims any other value, so check that no space was pasted at the start or end. |
| `SDR_SESSION_SECRET` | Optional, recommended: 32 random bytes. It signs the sign-in cookie. Without it the app derives the signing key from `SDR_PASSWORD`. |
| `CRON_SECRET` | 16 or more random characters. Vercel Cron sends it as `Authorization: Bearer <CRON_SECRET>`; the cron route answers 401 without it. |

To generate a random value, run this in a terminal (PowerShell, Terminal, any shell with Node.js) once per secret:

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

It prints 43 random letters, digits, `-` and `_`, which works for both `SDR_SESSION_SECRET` and `CRON_SECRET`. On
macOS or Linux `openssl rand -hex 32` works too. Paste each value straight into Vercel (step 5); do not save it
anywhere else.

Changing `SDR_PASSWORD` or `SDR_SESSION_SECRET` later signs everyone out.

## Step 5 — Add the environment variables in Vercel

In Vercel: **Project → Settings → Environment Variables**. Add each variable with its value, tick the environments it
applies to (**Production**, **Preview**; leave **Development** unticked), and mark the secrets **Sensitive**.

| Variable | Production | Preview | Notes |
|---|---|---|---|
| `TURSO_DATABASE_URL` | production database URL | Preview database URL, or not set | With it, all data goes to Turso. |
| `TURSO_AUTH_TOKEN` | production token | Preview token, or not set | Secret. Must belong to the same database as the URL. |
| `SDR_PASSWORD` | yes | yes (may be a different password) | Secret. Without it the deployment is locked: **Setup needed**. |
| `SDR_SESSION_SECRET` | optional | optional | Secret. Use a different value per environment. |
| `CRON_SECRET` | yes | not needed | Secret. Vercel Cron only calls Production. |
| `ANTHROPIC_API_KEY` | **later — step 8** | optional | Secret. Live research with Claude; billed to your Anthropic account. |
| `APOLLO_API_KEY` | optional | optional | Secret. Contact lookup. |

The other settings from `SETUP.md` (`ANTHROPIC_MODEL`, `GEOCODER`, `SDR_NAME`, `SDR_CALLBACK_NUMBER`,
`APOLLO_REVEAL_PHONE`) mean the same on Vercel; add them here if you use them.

Do **not** set these on Vercel:

- `SDR_DB_PATH`: a local-file setting. If you added it earlier (for example while trying temporary storage),
  **delete it when you switch to Turso**: with `TURSO_DATABASE_URL` set it is ignored, and on Vercel any path outside
  `/tmp` fails because the deployment's own folder is read-only.
- `SDR_DB_DRIVER`: a local test switch (`npm run test:libsql`); Turso is chosen by `TURSO_DATABASE_URL` alone.
- `SDR_ALLOW_CLOCK_OVERRIDE`: a test-only switch. The app ignores it on Vercel anyway.
- `VERCEL`, `VERCEL_ENV`, `VERCEL_URL`, `VERCEL_BRANCH_URL`, `VERCEL_PROJECT_PRODUCTION_URL`: Vercel sets these itself.
- `SDR_RUN_TIMEOUT_MS`: leave unset. On Vercel each research run gets 700 seconds by default, which leaves time to save
  results inside Vercel's 800-second function limit. If you do set it, stay below 740000 (milliseconds).
- `SDR_ALLOWED_HOSTS`: not needed until you add a custom domain. Once you do, it is required (see
  [Custom domains](#custom-domains)): the `vercel.app` address stops working without it.

## Step 6 — Redeploy

Environment variables only reach **new** deployments. After adding or changing any of them:

**Project → Deployments** → the latest Production deployment → **⋯** (three dots) → **Redeploy**.

(Pushing a new commit to the production branch also creates a new deployment.)

## Step 7 — Sign in

Open your production address (for example `https://your-project.vercel.app`). You land on **Sign in**; enter
`SDR_PASSWORD`. A wrong password shows an error after a short pause. **Sign out** is in the header (inside **More** on
narrow screens).

Without signing in, only these paths answer: `/login`, `/setup`, `/api/auth/*` (sign-in and sign-out) and
`/api/cron/*` (which needs `CRON_SECRET` instead), plus the static files those pages load (scripts, styles, logo and
icon). Every other page sends you to **Sign in**, and every other API answers 401 `"code":"unauthorized"`.

The very first page load after the deployment sets up the database (tables, then the saved public research, then a
credibility review). With Turso this can take several seconds; later loads are faster.

## Step 8 — Add `ANTHROPIC_API_KEY` (only after the password works)

Add the key only once sign-in works: anyone who can open the workbench can start research, and every research run is
billed to your Anthropic account. Add `ANTHROPIC_API_KEY` for **Production** (step 5), then **Redeploy** again (step 6).
Settings → Providers should then show *Live research: Claude web search · model* — **Configured**.

## Step 9 — Verification checklist

Do these on the production address after the last redeploy:

- [ ] **Sign in.** A private window opens on **Sign in**; the password opens the workbench; **Sign out** returns to
      **Sign in**.
- [ ] **First load.** No **Storage is temporary** bar under the header (it would mean Turso is not configured for this
      environment). A fresh workspace opens Research with **Run first research batch**.
- [ ] **Save a call.** Open Calls, log an outcome for a facility, reload the page: it is still there. Redeploy once more
      and check again: data in Turso survives deployments.
- [ ] **Run a research search.** On Research, run a lookup or search. It runs live (Claude web search) and the results
      show their sources. Settings → Providers shows **Configured**.
- [ ] **Cron resumes a run.** In **Project → Settings → Cron Jobs** the job `/api/cron/runs` is listed; the project's
      **Logs** show `GET /api/cron/runs` every minute with status 200. Start a research run and close the tab: it still
      finishes. A run cut off by the 800-second limit is picked up again within about four minutes and the log shows
      `[cron] resumed runs: …`.
- [ ] **Cron is locked.** Opening `https://<your-production-address>/api/cron/runs` in a browser answers 401
      (`"code":"unauthorized"`): only Vercel Cron, which sends `CRON_SECRET`, gets in.
- [ ] **Database timing (optional).** The log of the first request shows `[db] saved corpus load: … statements … in … ms`.

## What you may see

### The "Setup needed" page

On Vercel without `SDR_PASSWORD`, the deployment **fails closed**: every page shows **Setup needed** (at `/setup`),
listing the variables to set (names only, never values), and every API answers HTTP 503 with
`"code":"setup_required"`. Nothing can be read or changed until you add `SDR_PASSWORD` and redeploy. A blank or
spaces-only `SDR_PASSWORD` counts as not set.

The app treats itself as hosted, and so requires a password, when any of Vercel's own variables is set (`VERCEL`,
`VERCEL_ENV`, `VERCEL_URL`, `VERCEL_BRANCH_URL`, `VERCEL_PROJECT_PRODUCTION_URL`), or when `TURSO_DATABASE_URL` is set,
even on your own computer: a shared database is never open without a password. With `TURSO_DATABASE_URL` but none of
Vercel's variables, the app cannot tell your computer from a Vercel deployment that does not expose Vercel's system
variables, so the page and the 503 name both places: add `SDR_PASSWORD` to `.env.local` and restart the app, or add it
in the project's Environment Variables and redeploy (on your computer you can instead remove `TURSO_DATABASE_URL` to
use the computer's own database). Locally with none of these variables and no password, the workbench stays open as
before.

In `.env.local`, write the password in double quotes (`SDR_PASSWORD="…"`) and leave out `$`, `\` and `"`. Next.js
reads that file before the app sees the value: without quotes it drops spaces at the ends and cuts the value at a `#`,
and even in quotes it replaces `$NAME` with another variable's value (empty if there is none). A password changed that
way is refused with "That password is not right" although you typed exactly what the file says.

Do not confuse this page with the Research line **Live research: Setup needed — Add ANTHROPIC_API_KEY in Vercel → Project →
Settings → Environment Variables, then redeploy**. That one concerns live research only: the rest of the workbench
works, and saved research is shown meanwhile. On Vercel, every setup hint in the app names the Environment Variables
page and a redeploy; on your computer the same hints say `.env.local` and "restart the app".

If `CRON_SECRET` is missing, the cron route answers 503 `setup_required` and interrupted runs only resume when someone
opens Research.

### The "Storage is temporary" notice

A thin amber bar under the header on every page:

> Storage is temporary — data on this deployment is lost when the server restarts. Set TURSO_DATABASE_URL and
> TURSO_AUTH_TOKEN.

It appears on Vercel whenever `TURSO_DATABASE_URL` is not set for that environment. The app then keeps its database in
a file at `/tmp/sdr.sqlite` inside the running server instance. That file disappears when the instance stops (after a
quiet spell, on every redeploy) and each instance has its own copy, so two requests can even see different data. Fix:
set `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` for that environment, then redeploy. On a Preview without its own
database (step 3) the notice is expected. It never shows on your computer or with Turso.

### Deployment Protection and the cron job

Vercel's **Deployment Protection** (Project → Settings → Deployment Protection) puts a Vercel sign-in in front of
deployments. The workbench has its own sign-in (`SDR_PASSWORD`), so it does not need it.

- Keep the default, **Standard Protection**. It protects preview and deployment-specific URLs but not your production
  domain, so the team and Vercel Cron reach production normally.
- Vercel Cron calls the production deployment with only the `Authorization: Bearer <CRON_SECRET>` header. Vercel's
  documentation does not say whether those calls get past protection that also covers production (**All
  Deployments**). If you turn that on, check the Logs right away: `GET /api/cron/runs` must keep answering 200 every
  minute. If it does not, switch back to Standard Protection; otherwise interrupted research runs are only resumed
  while someone has Research open.
- Cron never calls Preview deployments. On a preview, a run keeps going while its request lasts and is resumed when
  someone opens Research.

### The 4 MB limit on CRM imports

Vercel refuses request bodies larger than 4.5 MB, so on Vercel **Settings → CRM import** accepts files up to **4 MB**.
A larger file is refused in the browser before anything is uploaded ("The file is larger than 4 MB, the upload limit
on this deployment. …"), and the import API answers HTTP 413 with `"code":"too_large"`. For a larger workbook, export
the tabs you need as separate CSV files and import them one at a time (choose which tab each CSV is). Locally the limit
stays 20 MB.

### Custom domains

The app answers API requests (sign-in included) only on these host names:

- localhost;
- the three addresses Vercel gives each deployment: `VERCEL_URL` (this deployment's own unique address),
  `VERCEL_BRANCH_URL` (the branch address, with `-git-` in it) and `VERCEL_PROJECT_PRODUCTION_URL`;
- the host names listed in `SDR_ALLOWED_HOSTS` (comma-separated, no `https://`).

`VERCEL_PROJECT_PRODUCTION_URL` is the project's `vercel.app` address **only while the project has no custom domain**.
As soon as you add one (Project → Settings → Domains), it becomes your shortest custom domain, and the `vercel.app`
production address (for example `https://your-project.vercel.app`, the address used in step 7) is in none of the three.
On that address the **Sign in** page still opens, but signing in and every data request fail with HTTP 403 "This
workbench only answers on its configured hosts."

So when you add a custom domain:

1. Add `SDR_ALLOWED_HOSTS` for **Production** with the `vercel.app` address, plus every custom domain except the
   shortest one, for example `your-project.vercel.app,sdr.your-company.example`. Keep the `vercel.app` address in the
   list even if the team will only use the custom domain: bookmarks keep working, and Vercel Cron may call production
   on its `vercel.app` address rather than on your domain.
2. Redeploy (step 6).
3. Check: sign in on the `vercel.app` address and on the custom domain, and in **Logs** `GET /api/cron/runs` still
   answers 200 every minute. A 403 there means the address Cron uses is missing from `SDR_ALLOWED_HOSTS`.

### Research runs on Vercel

Each run has 700 seconds (Vercel ends a function after 800). A run that is cut off anyway is resumed by the cron job; a
run cut off three times in a row stops with a message and a **Retry** button instead of starting over forever.

The first research batch runs in two phases: the company briefs first, then the discovery searches seeded by them. Two
phases do not fit in one 800-second function, so on Vercel the discovery searches may start up to a minute after the
briefs finish: the next cron call starts them in a fresh function (sooner if someone has Research open).

Each cron call answers with counts only, never data or secrets:
`{"ok":true,"requeued":0,"started":0,"batchRunnerStarted":false,"queued":0,"running":0}`. `requeued` is batch runs put
back in the queue, `started` is runs outside the first batch (lookups and searches started from Research) that this
call restarted, `batchRunnerStarted` says whether this call started the first-batch runner, and `queued` / `running`
count the runs still waiting or running afterwards.

## Troubleshooting

| You see | Do this |
|---|---|
| **Setup needed** page; APIs answer 503 `setup_required` | Add `SDR_PASSWORD` for this environment (a blank or spaces-only value counts as not set), then redeploy. On your own computer with `TURSO_DATABASE_URL` in `.env.local`: add `SDR_PASSWORD` there (in double quotes) and restart the app. (Only `/api/cron/runs` answering 503: see the `CRON_SECRET` row below.) |
| On your own computer, sign-in always answers "That password is not right" | `.env.local` changed the value before the app saw it: write `SDR_PASSWORD="…"` in double quotes, without `$`, `\` or `"`, then restart the app (see [The "Setup needed" page](#the-setup-needed-page)). |
| **Storage is temporary** bar although you set Turso | The variables are not set for this environment (Production vs Preview), or you did not redeploy after adding them. |
| Every page fails right after switching to Turso | Check the function log. A token that does not belong to the URL, has expired, or was pasted with extra characters is rejected by Turso: create a new token (step 2), replace `TURSO_AUTH_TOKEN`, redeploy. |
| Logs show `Hrana(Http("connection closed before message completed"))` (often on `GET /api/cron/runs`) | A connection to Turso went stale while the server sat idle between requests. The app replaces a connection idle for more than 8 seconds before using it, and retries a read once on a fresh connection; a write is never repeated, so an occasional one means that one request failed (the next cron call, or **Retry** on Research, picks the work up). If it appears on every request, check Turso's status page and that the database still exists. |
| Function log says `Cannot find module '@libsql/linux-x64-gnu'` | The Linux database driver is an optional dependency that `next.config.ts` adds to every function. Make sure the project does not skip optional dependencies (no `--omit=optional` or `--no-optional` in the install command), then redeploy. |
| Cron calls (`GET /api/cron/runs` in Logs) answer 503 `setup_required` | The running deployment has no `CRON_SECRET`: it is not set for **Production**, or it was added without a redeploy (a deployment only sees the variables it was built with). Add it (steps 4 and 5), then redeploy. Until then interrupted runs resume only when someone opens Research. |
| Cron calls answer 401 `unauthorized` | The `Authorization: Bearer …` header does not match the deployment's `CRON_SECRET`, for example after `CRON_SECRET` was changed without a redeploy. Redeploy. (Opening the URL in a browser gets 401 too: that is expected.) |
| Sign-in, or every data request, answers 403 "This workbench only answers on its configured hosts." | The address in the browser is not allowed: usually the `vercel.app` address after a custom domain was added, or a second custom domain. Add its host name to `SDR_ALLOWED_HOSTS` and redeploy (see [Custom domains](#custom-domains)). |
| Research line says the key was rejected | Fix `ANTHROPIC_API_KEY` in Project → Settings → Environment Variables, redeploy, then retry from Research. |
