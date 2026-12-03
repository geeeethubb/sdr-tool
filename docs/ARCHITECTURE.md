# Formic SDR Workbench — architecture

Product spec: `README.md` (what), `CLAUDE_SYSTEM_PROMPT.md` (rules), `DESIGN.md` (look and copy).
Audit changes (credibility review, rebuilt screens, operating guide): `docs/audit/IMPLEMENTATION_PLAN.md`; the rules and
their rationale: `docs/audit/analysis/U1-credibility.md` §2–§3; UI map and contrast: `docs/audit/analysis/U2-ui.md`.
Stack: Next.js 16 (App Router) · TypeScript · SQLite via better-sqlite3 · Vitest · playwright-core for browser checks.
Run and verify: `SETUP.md` ([Checks](../SETUP.md#checks)).

## Conventions (all modules)

- **Domain functions take `db: DB` as their first argument** and never call `getDb()`. Route handlers obtain the
  handle with `appDb()` from `src/lib/server.ts` (migrates + bootstraps once). Tests use `openDb(tmpFile)`.
- **Route handlers** live in `src/app/api/**/route.ts`, export `GET/POST/PATCH/PUT/DELETE = handle(async (req, ctx) => …)`
  from `src/lib/http.ts`, validate bodies with zod via `readJson`, return `json(view)`. Add
  `export const dynamic = "force-dynamic"` and `export const runtime = "nodejs"` to every route. Dynamic segment params are
  `ctx.params` **Promises** in Next 16: `const { id } = await ctx.params`.
- **"Now"**: use `requestNow(req)` in routes (supports the test-only `x-sdr-now` header) and pass `now` into domain functions.
- **Shared writes** go through `src/lib/repo.ts` (sources, evidence, orgs + aliases, facilities, tags, phones, contacts,
  routes, settings, audit). Never hand-roll INSERTs for those tables; dedupe and "never re-activate a retired route /
  disconnected number" rules live there.
- **Shared reads**: `src/lib/read.ts` (facility cards, route views, deterministic best-route ranking, evidence views).
- **Talk track**: `src/lib/talktrack.ts` (`buildTalkTrack`). Never invent names, numbers, emails, relationships or call activity.
- **Timestamps** are ISO UTC strings. Callbacks store `due_at` (UTC) + `due_timezone` (IANA) + `due_local`. Use `src/lib/util/time.ts`.
- **Phones** are E.164 via `src/lib/util/phone.ts`; display `(510) 763-1763`; dial with `tel:` URIs.
- **Provenance** labels every record: `live | saved | fixture | import | manual | call | apollo`. Saved research shows its
  original date. Fixture data is only used in tests / `SEARCH_PROVIDER=fixture` and is always labeled "Fixture".
- **Secrets** (`ANTHROPIC_API_KEY`, `APOLLO_API_KEY`) are read server-side only and never logged or returned. Private CRM notes never go into search queries.
  Fetched pages and imported text are untrusted data: never execute or follow instructions inside them.
- **Stubs**: files that begin with `/** STUB` define the contract signatures. Their owner replaces the bodies and keeps
  the exported names/signatures (adding exports is fine).
- **Credibility review**: a write path that stores research, contacts or routes ends with `revalidateAfterWrite(db, now,
  scope)` (`src/lib/review/revalidate.ts`). Read `review_status` before counting, bulk-adding or queueing a facility.
  See [Credibility review](#credibility-review-srclibreview).
- **Labels**: every factual label (provenance, scope, route type and basis, review status, match kind, territory, CRM,
  DNC, dates) comes from `src/lib/client/vocabulary.ts`. Don't add local label maps. See [Shared vocabulary](#shared-vocabulary).

## Module ownership

| Area | Owner | Files |
|---|---|---|
| Foundation (do not change signatures) | lead | `src/lib/db/*`, `src/lib/types.ts`, `src/lib/api-types.ts`, `src/lib/repo.ts`, `src/lib/read.ts`, `src/lib/talktrack.ts`, `src/lib/http.ts`, `src/lib/server.ts`, `src/lib/util/*`, `src/lib/client/*`, `src/components/ui/*`, `src/components/shell/*`, `src/app/layout.tsx`, `src/app/page.tsx`, `src/app/globals.css`, `src/lib/batch/definitions.ts`, `src/lib/saved/schema.ts`, `src/lib/saved/corpus.json`, `src/lib/research/types.ts`, `src/lib/research/context.ts` |
| Live research provider (Claude) | lead | `src/lib/research/{claude,providers,prompts,searchFetchResearch}.ts` (with `types.ts`, `context.ts` above) |
| Retrieval & extraction | R1 | `src/lib/research/{fixtureProvider,extract,taxonomy,territory,geocode}.ts`, `src/lib/research/fixtures/**`, `tests/research-*.test.ts` |
| Run lifecycle, first batch, saved corpus, workspace | R2a | `src/lib/batch/**` (except definitions.ts), `src/lib/saved/load.ts`, `src/app/api/{workspace,batch,runs}/**`, `tests/batch-*.test.ts` |
| Company research, briefs, discovery, saved searches | R2b | `src/lib/research/{company,brief,discovery,matching,references}.ts`, `src/app/api/{research,briefs,discover,searches}/**`, `tests/discovery-*.test.ts`, `tests/company-*.test.ts` |
| Calls: queue, outcomes, follow-ups, retirements, DNC, history, facility detail, dial log, metrics, handoffs | C | `src/lib/calls/**`, `src/app/api/{queue,calls,followups,facilities,routes,organizations,dial,metrics,handoffs}/**`, `tests/calls-*.test.ts` |
| Campaigns, CRM import, Apollo, territory settings route | D | `src/lib/campaigns/**`, `src/lib/crm/**`, `src/lib/enrich/**`, `src/app/api/{campaigns,import,enrich,settings}/**`, `tests/{campaigns,import,apollo}-*.test.ts` |
| UI: Calls, Campaigns, Handoffs, Metrics | UI-A | `src/app/{calls,campaigns,handoffs,metrics}/**`, `src/components/calls/**`, `src/components/campaigns/**`, `src/components/handoff/**` |
| UI: Research, briefs, searches, facility detail, Settings (provider status, citations, setup lines) | UI-B | `src/app/{research,facilities,settings}/**`, `src/components/research/**` (incl. `liveResearch.ts`, `matchFields.ts`), `src/components/facility/**`, `src/components/settings/**`, `tests/ui-*.test.ts` |
| UI: Workflow tab (Quick start + SDR operating guide), logo + favicon | UI-C / UI-4 | `src/app/workflow/**`, `src/components/workflow/**`, `src/components/brand/**`, `src/app/icon.svg`, `public/logo*.svg`, `tests/workflow-*.test.ts` |
| Credibility review: content rules (evidence, match classification, contact names, route types, dates, brief rebuild) | BE-1 | `src/lib/review/{content,evidence,classify,contacts,routes,dates}.ts`, `tests/review-{evidence,classify,contacts-routes,briefs,date-wording,held-rows}.test.ts` |
| Credibility review: identity, duplicates, revalidation, rep decisions | BE-2 | `src/lib/review/{identity,duplicates,revalidate,decisions,version}.ts`, `src/app/api/review-decisions/**`, `tests/review-{identity,duplicates,revalidate,decisions}.test.ts` |
| Data acceptance suite (spec §6.2) | DATA | `tests/acceptance-data-*.test.ts`, `tests/helpers/acceptance*.ts` |

Cross-UI imports allowed: UI-B may import `@/components/campaigns/AddToCampaign` (owned by UI-A, props
`AddToCampaignProps`: `facilityIds`, `fromSearchId?`, `onAdded?`, plus optional `variant`, `size`, `resultPlacement` and
`blockedReason` — when set, the button is disabled and the reason is shown in words) and
`@/components/calls/FacilityBriefPanel` is internal to UI-A. UI-A may link to `/facilities/[id]` and `/research/briefs/[id]`.
UI-B owns `@/components/facility/EnrichPanel` (`{ facilityId: string }`).

## Route table (contract types in `src/lib/api-types.ts`)

| Method & path | Body → Response | Owner |
|---|---|---|
| GET `/api/workspace` | → `WorkspaceView` (also resumes an interrupted batch) | R2a |
| GET `/api/batch` | → `BatchView` | R2a |
| POST `/api/batch/launch` | → `BatchView` (idempotent; launches defined/pending runs once, phase 1 then phase 2) | R2a |
| GET `/api/runs` | → `OwnRunsView` (the rep's own "Research a company" runs with no settled brief yet: queued, running, pending or failed; most recently active first, at most 10, active in the last 14 days; read-only; Research home polls it every 2 s while one runs) | pilot |
| GET `/api/runs/[id]` | → `RunDetail` | R2a |
| POST `/api/runs/[id]/retry` | → `RunView` (one run only; successful runs untouched) | R2a |
| POST `/api/research` | `ResearchRequest` → `StartedRun` (202) | R2b |
| GET `/api/briefs` | → `BriefSummary[]` | R2b |
| GET `/api/briefs/[id]` | → `BriefView` | R2b |
| POST `/api/briefs/[id]/select-site` | `SelectSiteRequest` → `BriefView` | R2b |
| POST `/api/discover` | `DiscoverRequest` (+ optional `name`, `editedFromSearchId`) → `StartedRun` (202). With `editedFromSearchId` ("Edit this search") it always creates a NEW run and saved search; the original search, its results and history are untouched; 400 when the id names no saved search | R2b, pilot |
| GET `/api/searches` | → `SavedSearchSummary[]` (+ `editedFromSearchId`, `editedFromName`, `callableCount`) | R2b, pilot |
| GET `/api/searches/[id]` | → `SavedSearchView` (+ `editDraft`, result `fit` / `routeLine` / `askForKind` / `campaigns` / held-row fields) | R2b, pilot |
| GET `/api/queue?campaignId=` | → `QueueView` (active block for scope if any) | C |
| POST `/api/queue/block` | `StartBlockRequest` → `QueueView` (start or resume) | C |
| POST `/api/queue/block/[id]/skip` | `SkipRequest` → `QueueView` | C |
| POST `/api/queue/block/[id]/reorder` | `ReorderRequest` → `QueueView` | C |
| POST `/api/queue/block/[id]/end` | → `QueueView` | C |
| POST `/api/calls` | `SaveCallRequest` → `SaveCallResponse` (idempotent on `idempotencyKey`) | C |
| GET `/api/followups?status=open\|due\|all` | → `FollowUpView[]` | C |
| GET `/api/facilities/[id]?searchId=` | → `FacilityDetail` (+ `callPrep`, `typeConfirmed`, `typeBasis`, `tags[].acceptance`; `searchId` picks the fit line of the search the rep came from) | C, pilot |
| POST `/api/facilities/[id]/contacts` | `UpsertContactRequest` → `FacilityDetail` | C |
| PATCH `/api/routes/[id]` | `UpdateRouteRequest` → `RouteView` | C |
| POST `/api/organizations/[id]/dnc` | `DncRequest` → `{ ok: true, orgId, dnc }` | C |
| POST `/api/dial` | `DialRequest` → `DialResponse` (not a call attempt) | C |
| GET `/api/metrics?from=&to=` | → `MetricsView` | C |
| GET `/api/handoffs` | → `HandoffView[]` | C |
| GET/PATCH `/api/handoffs/[id]` | `UpdateHandoffRequest` → `HandoffView` | C |
| GET `/api/handoffs/[id]/csv`, GET `/api/handoffs/csv` | → `text/csv` attachment | C |
| GET/POST `/api/campaigns` | `CreateCampaignRequest` → `CampaignSummary[]` (+ `dueCallbackCount`) / `CampaignView`. With `facilityIds` + `requestKey`: create-with-members in ONE transaction → `CreateCampaignWithMembersResponse` (201 `created: true`; 200 `created: false` when the key was used, with the original counts); 409 `nothing_to_add` (no row written, key not consumed); 400 for a name outside 1–80 characters or a malformed key | D, pilot |
| GET `/api/campaigns/add-preview?ids=&from=` | → `AddPreview` (read-only; the same `planAdd()` as the commit; unknown ids in `plan.unknown`; 400 for no ids, an empty id or > 200 ids) | pilot |
| GET `/api/calls/start` | → `CallsStartView` (read-only: what an empty Calls screen offers; counts are distinct canonical facilities, unions across searches) | pilot |
| GET `/api/campaigns/[id]` | → `CampaignView` | D |
| POST/PATCH `/api/campaigns/[id]/members` | `AddMembersRequest` → `AddMembersResponse` / `UpdateMembersRequest` → `CampaignView` | D |
| POST `/api/import/preview` | multipart `file` → `ImportPreview` | D |
| POST `/api/import/[id]/commit` | `ImportCommitRequest` → `ImportCommitResult` | D |
| GET/PUT `/api/settings/territory` | `TerritorySettings` | D |
| GET `/api/settings/providers` | → `ProviderStatus` | D |
| POST `/api/enrich/people-search` | `PeopleSearchRequest` → `PeopleSearchResponse` | D |
| POST `/api/enrich/person` | `EnrichPersonRequest` → `EnrichPersonResponse` | D |
| POST `/api/review-decisions` | `ReviewDecisionRequest` → `ReviewDecisionResponse` (see [Review decisions](#review-decisions)) | BE-2 |

Pilot fields (docs/pilot/IMPLEMENTATION_PLAN.md B1) are all optional too: `CallPrepView` on `QueueItem`, `FacilityDetail` and
`BriefView`; `BriefView.role` and the derived-search fields; `EvidenceView.kind` ("research_note" for stored questions);
`SourceView.publisher`; `WorkspaceView.territory`; `HandoffFields.nextStep` / `researchToVerify`. Absent means the old
behavior.

Review fields on the views (`EvidenceView.acceptance`/`scope`, `FacilityCard.reviewStatus`/`reviewReasons`/`linkedTo`,
`SearchResultView.reviewStatus`/`shortReason`, `SavedSearchSummary.eligibleCount`/`reviewCount`/`removedCount`/`callableCount`,
`ContactView.nameStatus`, `RouteView.routeTypeOriginal`/`basis`, `AddMembersResponse.held`/`mapped`,
`QueueView.excluded.needsReview`, …) are optional in the types: absent means eligible or accepted. The server always fills them.

## Live research provider (Claude web search)

Anthropic's Claude Messages API with the hosted **web search** and **web fetch** tools is the only live research
provider (official SDK `@anthropic-ai/sdk`, server-side). There is no other search API and no fallback provider.
Apollo stays an optional, separate contact lookup. Request/response facts with their official doc links:
`docs/vendor/anthropic-web-search.md`.

**Selection** (`providers.ts`). `getResearchProvider()` returns `ClaudeWebResearch` (`claude.ts`) when
`ANTHROPIC_API_KEY` is set (model `ANTHROPIC_MODEL`, default `claude-opus-5-5`); the fixture adapter when
`SEARCH_PROVIDER=fixture`; otherwise `null` (Setup needed). Run executors put it in `ResearchContext.research`.
`getProviderStatus()` reports what is configured (never key values) plus `lastSetupError` for Settings.

**One job = one assistant turn** (`WebResearchJob` in `types.ts`). The orchestrators build the task text
(`prompts.ts`: Q1 `companyTask` — what the company actually does at its facilities, non-East-Bay sites as
benchmarks; Q2 `discoveryTask` — East Bay waterfront facilities doing similar work, qualified on the physical
facility address and supported activities), planned queries, seed URLs (operator pages, filings), excluded domains
(the reference company's own, sent as `blocked_domains`), `user_location` for discovery, and `maxSearches` /
`maxFetches`. Seed URLs go in the user message because web fetch only reads URLs already in the conversation.

**Request.** Streaming beta Messages request (`stream(...).finalMessage()`), stable system prompt with the attribution
rules, automatic prompt caching, adaptive thinking, effort `high`, server-side refusal fallback where the model
supports it. Tools: `web_search_20260209` and `web_fetch_20260209` (basic `_20250305` / `_20250910` on older models)
with `allowed_callers: ["direct"]` — no dynamic filtering, so every search result and fetched document arrives in the
response — `max_uses` per tool, web fetch `citations: {enabled: true}` and `max_content_tokens`.

**Bounds.** `max_uses` caps searches and fetches for the whole turn (continuations included); `pause_turn` is
continued by sending the paused assistant content back unchanged with no new user message, at most a fixed number of
continuations per job; the SDK retries each request a bounded number of times (408/409/429/5xx, connection errors);
`SDR_RUN_TIMEOUT_MS` limits a run. Retry re-runs one run only.

**Parsing** (`ResearchCollector`). `server_tool_use` gives each query/URL; a `web_search_tool_result` list is a
successful search (an empty list is still a success) with `url`, `title`, `page_age`; an error object inside the
HTTP 200 response (`web_search_tool_result_error`, `web_fetch_tool_result_error`) is recorded as a tool error;
`web_fetch_tool_result` documents give the verbatim page text (PDFs: only the passages Claude cited) and
`retrieved_at`; text citations (`web_search_result_location`, `char_location`, `page_location`) give the exact cited
passages, each checked against its document.

**Evidence that a search ran.** A live result needs at least one successful web search in the outcome. A reply that
ran none (or whose searches all failed in-band) is an error, so nothing is saved as live research.

**Verbatim-document extraction.** Facts — operator, facility address, activities, phones, people, relationships —
are extracted (`extract.ts`) only from the verbatim documents: fetched page text and the exact cited passages, never
Claude's prose (its cited sentences are kept as research notes). Every evidence row keeps the exact quote, the URL,
the retrieval date (`retrieved_at`) and the page date (`page_age`) when known; the UI shows a clickable source with
its date beside each factual line. Attribution is strict: a client's or retailer's product is not the company's own
work, a plant address alone does not show which brand's products are processed there, and network-wide claims are
not site-specific. A filing that can't be read live keeps its saved evidence with the original date; new claims stay
unverified.

**Statuses.**

| Outcome | Run status | UI |
|---|---|---|
| No key; rejected key (401); key not allowed (403); unknown model (404); web search / web fetch not enabled for the organization or billing problem (400) | `pending` with the message as `statusReason`; `ProviderStatus.search.lastSetupError` until the next successful run | **Setup needed** with the exact action (Settings → Providers; one line on Research) |
| Rate limit (429 or in-band `too_many_requests`), overload/5xx, network, timeout, continuation cap, refusal, no successful search | `failed`, `canRetry` | **Retry** |
| Failure after partial progress | `failed`; partial results saved | **Retry**; "N matches so far"; a retry replaces them without duplicate facilities, sources or campaign entries |
| Search and qualification pass completed | `succeeded` | **N eligible · M need review** (distinct facilities, see [Counts](#counts-campaigns-and-the-queue)) — **0 matches** only here, and only when eligible and review are both 0 |

**Fixture adapter** (`searchFetchResearch.ts`). `SearchFetchResearch` runs the job's planned queries exactly against
the labeled offline corpus and reads the pages the orchestrator's `selectPages` picks, so tests and demos use the same
orchestrator code path. Its records carry provenance `fixture` and are always labeled Fixture (test data).

**Tests never call Anthropic.** Unit tests inject `send` into `ClaudeWebResearch`; `npm run e2e:api`, the acceptance
scripts and the data acceptance tests (`tests/acceptance-data-new.test.ts`) run the real provider against a local mock
of the Messages API (`scripts/lib/mock-anthropic.mjs`; the `observed` scenario in `mock-anthropic-observed.mjs`
reproduces the audited defect shapes as test data) through the real SDK; only `npm run verify:live`
(`scripts/live-batch.mjs`) uses a real key.

## Key behaviors (acceptance-critical)

**First batch.** Bootstrap creates the singleton batch and six runs (status `defined`) from `src/lib/batch/definitions.ts`
exactly once. Launch runs slots 1–3 (company research) first, then 4–6 (discovery), each discovery using its own slot's
brief. A discovery whose brief lacks verified operating evidence becomes `blocked` while the others continue. Reopening
the app resumes (stale `running` leases → re-queued) without duplicating runs, sources, facilities or campaign entries.
Retry touches one run only.

**No provider.** With no `ANTHROPIC_API_KEY` (and not fixture mode) live runs are `pending` with reason
"Live research needs ANTHROPIC_API_KEY (Claude web search)". Company runs attach the saved brief (provenance `saved`,
original date). Discovery runs evaluate the saved corpus with the same matcher and save a `partial` result set labeled
saved; live web search stays pending. The Research tab shows **Setup needed** next to saved material, as one line that
links to Settings. Details: [Live research provider](#live-research-provider-claude-web-search).

**Discovery matching.** A facility enters a list only with site-specific evidence for the comparison (product family or
work step from the reference brief's verified facts) and a territory check of `inside` (geocode polygon, or street
address in a zone ZIP/neighborhood). A city alone is `unverified` and excluded from East Bay lists. Reference companies and
their aliases/domains are excluded from their own results. One facility matching two briefs = one facility record with two
`search_results` rows (separate reasons). Unconfirmed manual work is listed in `unconfirmed` with a "?".
Existing Formic customers get `match_kind = existing_customer` and surface their CRM owner. The kind (company peer,
workflow comparison, product comparison) and whether the row is eligible, held or removed come from the
[credibility review](#match-kinds), which re-checks every stored result with the same matcher.

**Queue (deterministic).** Buckets in order: (1) due callbacks (open follow-up, `due_at <= now`), (2) referred / warm
contacts with a callable route, (3) research-backed prospects with a callable phone. Scope = a campaign's members, or all
campaigns; due callbacks always surface. Excluded (shown in `excluded`): future callbacks, closed leads
(meeting booked / disqualified), DNC accounts, facilities without a callable route ("needs contact route"), existing
customers (by default), and new prospects whose facility needs review or is linked to another record
(`excluded.needsReview`, with the reason). Each item carries `shortReason` + one-sentence `reason`. Skip / reorder / resume persist per call
block. An item is `done` for the block once an outcome is saved for it in that block.

**Saving an outcome (one transaction, idempotent).** Count an attempt. Referral → create/upsert the referred contact
(name only if given; else the role to ask for), link `referred_by`, create a referral route on the same switchboard unless a
direct line was given. Follow-up → absolute `due_at` from `dueLocal` + `timezone`. Wrong person → retire the contact–phone
pairing only (other contacts keep the switchboard). Confirmed disconnected → retire the number for everyone (all routes on
it). DNC → organization-level flag, suppressed across campaigns. Meeting → handoff draft with only known fields filled.
`completesFollowUpId` closes the callback when a person was reached; otherwise it stays open with `attempts + 1`.
A retried save with the same `idempotencyKey` returns the original activity (`duplicate: true`) and changes nothing.

**Settings keys** (table `settings`): `saved_corpus_hash` / `saved_corpus_index` (saved corpus loaded once per
content hash), `run_sufficiency:<runId>` (whether a company brief has enough verified operating evidence to seed its
discovery run), `run_lease_owner:<runId>` (execution lease owner), `credibility_rules_version` (the
`CREDIBILITY_RULES_VERSION` the review columns were last computed with by a whole-workspace pass). `POST /api/batch/launch` after the first launch only
re-runs work that was left pending for lack of a provider (the Research tab's "Run pending research").

**Phone identity.** A number is identified by (E.164, extension): "main line x214" given in a referral is its own
number, so retiring or confirming it never touches the shared switchboard. A confirmed-disconnected main line also
retires its extensions (the whole trunk is dead).

**Org sets.** Research groups related organizations, but only structural links (brand, operator, parent, subsidiary)
contribute operating facts to a brief or to discovery criteria. Loose "related" partners (e.g. teapigs and Mariani
for World Pantry) are used for identity and exclusion only. Their own products never become the reference
company's facts.

**Requests.** The server binds to 127.0.0.1. `handle()` rejects requests whose Host is not local (DNS rebinding) and
cross-site writes (CSRF). See `guardRequest` in `src/lib/http.ts`.

**Imported history and private CRM data.** Imported call notes become `call_activities` with
`idempotency_key LIKE 'import:%'` — shown in history, excluded from every metric. CRM notes and customer claims are
evidence with `field = 'crm'` / `provenance = 'import'`; they never feed public search queries or discovery criteria.

**Metrics.** Completed attempts = saved outcomes (dial clicks are counted separately). Reached a person = gatekeeper, live
conversation, referral, callback agreed, meeting booked, disqualified. Opened a next step = referral or agreed follow-up or
meeting, counted once per call. Show counts and denominators.

## Credibility review (`src/lib/review/`)

Research output is checked before a rep relies on it, with the same rules for a new run and for stored records. Every
rule is general (no rule names a company), pure and deterministic, and has a positive control in `tests/review-*.test.ts`.
Rules version: `CREDIBILITY_RULES_VERSION` in `src/lib/review/version.ts`. Bump it when a rule changes; the next start
then re-runs the whole review over saved records.

Three dimensions stay separate and are labeled separately: **provenance** (where a record came from; "Live" describes
the research run, not the contact), **evidence scope** (what the quote supports) and **readiness** (route type and basis,
review status, do-not-contact).

**Review states.**
- `facilities.review_status`:
  - `eligible`;
  - `needs_review`: kept with its source and reasons; never counted as eligible or callable, never bulk-added, never
    offered as a new prospect;
  - `linked`: the same site as a canonical facility, and shown on that facility.
- `search_results.review_status` adds `unsupported`: the row's only basis failed validation. It is kept and shown only
  under "Removed by validation (N)".
- Reasons are `{code, text}` lists in `review_reasons_json`. A held record leads with its identity reason, then a
  duplicate reason (`orderReviewReasons` / `leadReviewReason` in `vocabulary.ts`).

### Identity

`identity.ts`, rules I0–I9, checked in order. A page title, an address and a phone never establish a facility on their
own.

| Rule | Basis | Outcome |
|---|---|---|
| I0 | Rep or call confirmed: a rep-entered contact or route, a reached-person call, or a rep Confirm / Use this name | Eligible (`rep_confirmed`); never re-evaluated |
| I1 | Curated saved or CRM record | Eligible (`curated`). With no street address: needs review, `site_unverified` |
| I2 | List, directory or map page (`LIST_TITLE`), or a platform domain without a single-profile path | Needs review, `directory_or_map_page`. A `suggested_name` printed beside the address is offered and never applied. A job-board posting gets `job_posting_address` |
| I3–I5 | Returns or policy page; social post or event; another source at the address names a different employer | Needs review: `returns_or_policy_address`, `event_or_post_address`, `operator_conflict` |
| I6 | One business on a platform (single-profile path) | Eligible (`single_listing`) |
| I7 | The page's own site names the business | Eligible (`own_site`). If the page only publishes another business's story at the address: needs review, `publisher_page`, with that business suggested |
| I8 | Generic page label, bare domain label or tagline | Resolved through an organization with the same domain (`domain_org`) or a name printed on the page (`page_text`). Otherwise needs review |
| I9 | Third-party page printing the name with the address | Eligible (`named_with_address`). Otherwise `unresolved_identity` |

- A resolved or rep-chosen name goes in `facilities.display_name`. `facilities.name` is never changed.
- New discovery pages go through `pageIdentity` before an organization is created. A directory title therefore never
  becomes an operator.

### Duplicates and `facility_links`

`duplicates.ts`. Records in the same ZIP, or the same city and state, are compared on four signals:
- the base street address (units and suites stripped, the house-number letter dropped, ordinals normalized);
- their own domains;
- the resolved operator and its org set;
- name similarity.

| Outcome | Condition | Result |
|---|---|---|
| Same site | Same base address and a shared domain, or the same or a related operator without conflicting own domains | A `facility_links` row with relation `same_site`. The other record becomes `linked`. Canonical record: rep-confirmed > curated > has its own domain > more evidence > older |
| Ambiguous | Same base address with an unknown operator; related operators that each have their own domain; the same street within 100 house numbers with a related operator or shared domain; or the same operator and city with no street on one side | A `possible_duplicate` link. The weaker record goes to needs review. A curated or rep-confirmed record keeps its status |
| Distinct | Different operators with their own domains: co-located businesses or neighbors | No link |

- Nothing is merged or deleted. Both evidence trails and both records' search memberships stay.
- `facility_links` is derived state, rebuilt on every pass. The exception is rep decisions:
  - **link** makes a `same_site` row with origin `rep`;
  - **unlink** ("Not the same site") makes a `distinct` row that holds on every later pass.
- The write path no longer merges a city-only record into a street record silently. `ambiguousSameOperatorCity` in
  `repo.ts` records a possible duplicate instead.

### Evidence acceptance and scope

`evidence.ts`. Only operating claims are judged: product, work_step, pack_format, process and facility_type. The quote
is markdown-stripped first. Extraction (`extract.ts`) uses the same judge at write time.

| Verdict | When |
|---|---|
| Rejected (never promotes) | Boilerplate or footer · term only in a URL or file name · navigation link on another site · negation · allergen or ingredient list · nutrient claim · job perk or requirement · magazine, award or association title · instruction to the reader · client or handled-goods example · equipment compound noun · botanical or power "plants" |
| Weak (kept and shown; never decides a match alone) | Menu link on the company's own site · image caption · term only inside a business name · heading, title or product name · unanswered question · event post · company description stored as a site fact · navigation fragment |
| Accepted | An affirmative excerpt. Always accepted: rep- or call-confirmed, manual, call and import evidence, and curated saved summaries |

- Verdicts are stored in `evidence.acceptance` and `acceptance_reason`. A company-wide sentence stored on a site gets
  `scope_override = 'company'`.
- `evidenceScopeOf` gives the scope chip:
  - **This site**;
  - **Company-wide**;
  - **Historical (YYYY)**: a dated record about work or equipment, more than 12 months old;
  - **Unverified**: a hypothesis, or weak or rejected evidence.

### Match kinds

`classify.ts` over `src/lib/research/matching.ts`. Each stored result is evaluated twice against criteria rebuilt from
the reference's accepted facts: once on accepted evidence (strong) and once on accepted plus weak evidence (weak).
- A strong match is `eligible`.
- A weak-only match is `needs_review` (`weak_evidence_only`).
- Neither is `unsupported`, with the reason: `rejected_evidence`, `criterion_dropped`, `service_needs_step`,
  `family_scope`, `process_only` or `no_basis`.

The kinds (`matchKindFor`):
- `company_peer`: same product family. In a service search it also needs a shared work step.
- `workflow_comparison`: a shared work step at the site. A process such as baking or roasting doesn't count.
- `product_comparison`: comparable product only, with no shared work step documented. Weaker than a peer, and never
  used in a service search.
- `existing_customer` and `possible_introduction`.

**Service-search rule** (`isServiceSearch`): a search is a service search when every facility type it looks for is
fulfillment, co-packer or distribution, or when the reference's own products only describe its customers. A service
search matches only on the same documented work step; a product-only overlap is not a match.

The reason and `shared_workflow` name only the overlapping facts, and `shared_workflow` is null for product comparisons.
Counts, kind chips, filters and row labels all read the same `match_kind` and `review_status`. The first-seen match
fields are kept in `search_results.original_json`.

### Contact names

`contacts.ts`, stored in `contacts.name_status`. `full_name` is never changed.

| Status | When |
|---|---|
| `ok` | A name |
| `first_name_only` | One word; labeled "(first name only)" |
| `role_only` | No name: "Role to ask for: … (no name published)" |
| `needs_review` | Malformed: starts with a closed-class word. The remaining words are suggested. Never recommended until a rep decides |
| `rejected` | A place name, or a site or company label. Kept for audit and shown as not a person |

Names a rep entered or a call confirmed are never downgraded. A rep's "Use this name" is applied for display through
`suggested_name`.

### Route types

`routes.ts`, `classifyRouteType`. The same function runs when research stores a phone (`persistResearch.ts`) and when
the pass re-checks stored routes.
- `facility_switchboard`: only when the number is printed with this site's street address on the operator's own page.
- `corporate_office`: a corporate or headquarters label.
- `company_line` ("Company line"): a company, general, footer, customer-service or sales label; a toll-free number with
  no site label; a number listed on a directory or platform; anything else. It ranks 70, between switchboard (80) and
  corporate (60), and stays callable.

Never re-typed: manual, call, rep- or call-confirmed, Apollo and import routes, direct lines and referrals. The first
changed type is kept in `route_type_original`, with `route_type_reason`.

Origin is a separate label (`ROUTE_BASIS_LABEL`): Published · Rep-confirmed · Confirmed on call · From CRM import ·
Apollo (unverified).

### Dates

`dates.ts`, using the words of `evidenceDates` in `vocabulary.ts`. Every date says what kind it is and carries its year.
- **Source date** comes first:
  - "Dated Sep 20, 2022";
  - "Documented in 2022" when the source is more than 12 months older than the record's own retrieval or research date
    and is about work, equipment, capability, facility type or a person's title;
  - "Page date unknown".
- **Then the check date**: "Retrieved Nov 18, 2026", "Confirmed by rep …" or "Confirmed on a call …".
- Inside a sentence (route summaries, next actions, match reasons, brief lines) the same words are lowercased.
- "Old" is judged against the stored reference date, never the wall clock, so stored text doesn't change between passes.

**Claim attribution (pilot exception).** A claim's attribution reads "Publisher · year" with the DOCUMENT year (or
"undated"), not a full date: it is a pointer to the excerpt, and the full date words (document date and retrieval date)
are in its `title` / accessible name and inside the source row ("Document date: …", "Retrieved: …"). Built by
`claimAttribution` in `src/lib/client/sources.ts`.

### Site-verification openers

`talktrack.ts` and `src/lib/research/brief.ts`.
- A site is verified only when it has a street address, a verified facility type and an identity that isn't under
  review.
- When it isn't verified, the brief's opener and next step ask who operates the location and what work happens there
  (`talkTrack.siteVerified = false`, `verifyQuestion`). The operating question moves to the follow-ups.
- A held match row asks the identity question instead (`identityQuestion`: "Is this {suggested name} at {street}?" or
  "Who operates the site at …?") and shows no packing opener.
- Questions are never generated from weak or rejected facts.

### Migration 3 `credibility_review`

Additive only, in `src/lib/db/migrations.ts`. Nothing is dropped or rewritten.

| Table | Added |
|---|---|
| `facilities` | `review_status`, `review_reasons_json`, `identity_basis`, `display_name`, `suggested_name`, `reviewed_at`, `review_rules_version` |
| `facility_links` (new) | `facility_id`, `canonical_facility_id`, `relation` (same_site / possible_duplicate / distinct), `origin` (auto / rep), `signals_json`, `rules_version` |
| `evidence` | `acceptance`, `acceptance_reason`, `scope_override` |
| `search_results` | `review_status`, `review_reasons_json`, `original_json` |
| `saved_searches` | `eligible_count`, `review_count`, `removed_count`, `callable_count` |
| `contacts` | `name_status`, `name_review_reason`, `suggested_name` |
| `contact_routes` | `route_type_original`, `route_type_reason` |
| `review_decisions` (new) | `subject_type`, `subject_key`, `decision`, `value_json`, `note`, `decided_at`; one row per subject and decision |

### Revalidation

`revalidateWorkspace(db, now, scope?)` in `revalidate.ts` runs these steps in one transaction:
1. Evaluate identities without writing them, so the evidence judge already sees the display names this run will write.
2. Evidence acceptance.
3. Identity: `identity_basis`, `display_name`, `suggested_name`.
4. Duplicates: `facility_links` and each facility's final review status and reasons.
5. Contacts and routes.
6. Search results (kind, reason, shared workflow, next action, review state) and the saved-search counts.
7. Briefs, rebuilt with `buildBrief` at the same `as_of`. The previous content goes to `audit_log`.
8. The version: `settings.credibility_rules_version`, written by whole-workspace runs only.

**Scope.** Identity and duplicates always cover the whole workspace, because a new record can change an old record's
duplicate state. The content passes take the given scope, widened to:
- facilities whose review state changed, and their linked partners;
- the saved searches that list those facilities;
- the briefs about those facilities or seeding those searches.

**Idempotent.** Every pass is a pure function of the stored records, the rules version and `review_decisions`, and it
writes a row only when a value differs. A second run returns `total: 0`.

**Never changed:** ids, quotes, sources, evidence `status` (only `acceptance`), facility `name` (only `display_name`),
contact names, route status and retired fields, phone status, DNC, CRM status, lead status, campaign members, call
blocks, calls, referrals, callbacks, notes, handoffs and imports. Rep- and call-confirmed data is never downgraded.

Besides the review columns, the pass rewrites only derived values, and keeps the earlier value each time:
- `contact_routes.route_type`: the original is kept in `route_type_original`;
- the `search_results` match fields: the first-seen values are kept in `original_json`;
- brief `content_json`: the previous content goes to `audit_log`.

**When it runs:**
- **At startup.** `ensureWorkspace` (`src/lib/batch/bootstrap.ts`) calls `revalidateIfOutdated`. That runs a
  whole-workspace pass when `settings.credibility_rules_version < CREDIBILITY_RULES_VERSION`, or when the saved corpus
  was (re)loaded. If the pass fails, the error is logged, the version is not written and the next start retries.
- **After writes**, scoped to what changed, through `revalidateAfterWrite`. It logs a failure and never fails the
  operation that triggered it. Callers:
  - `executeCompanyResearch` and `selectBriefSite` (`research/company.ts`);
  - `executeDiscovery` (`research/discovery.ts`);
  - `upsertFacilityContact` (`calls/facility.ts`);
  - `saveCall` (`calls/save.ts`), when a person was reached at a site that isn't eligible;
  - `commitImport` (`crm/import.ts`);
  - `enrichPersonForFacility` (`enrich/people.ts`).
- **After every review decision**, inside the decision's own transaction.

Scoped runs never record the version. An older workspace therefore still gets its full pass at the next start.

### Review decisions

`POST /api/review-decisions` calls `recordReviewDecision` in `review/decisions.ts`. The body is
`{subjectType, subjectKey, decision, value?, note?}`.

| `subjectType` | `subjectKey` | Decisions |
|---|---|---|
| `facility` | facility id | `confirm` · `reject` · `rename` (`value.name`) |
| `search_result` | `<savedSearchId>\|<facilityId>` (result ids change on retry) | `confirm` · `reject` |
| `contact` | contact id | `confirm` · `reject` · `rename` |
| `facility_link` | `<facilityId>\|<canonicalFacilityId>` | `link` · `unlink` |

**Decisions always win over the rules.**
- The latest decision wins: a conflicting earlier one is deleted.
- Every decision is written to `audit_log`, and its subject is revalidated in the same transaction.
- Every later pass applies the stored decision.
- A facility confirmed or renamed by a rep gets identity `rep_confirmed`. It stays eligible and is protected from
  duplicate review.
- A facility a rep rejected moves its rows to "Removed by validation".

UI controls:
- Facility record: **Confirm**, **Use this name**, **Not the same site**, and **Reject** (which asks once more).
- Contact: **Use this name**, **Name is correct**, **Not a person** and **This is a person**.

The passes also honor `evidence` (confirm / reject) and `route` (retype / confirm) rows. Those two have no API yet.

### Counts, campaigns and the queue

`searchCounts` (`read.ts`) counts **distinct canonical facilities**. A linked record counts as its canonical facility,
and each facility lands in one bucket only (eligible > review > removed).

| Count | Meaning |
|---|---|
| eligible | Facility and result eligible, inside the territory, not DNC |
| callable | Eligible with a callable phone route (`company_line` counts) |
| review | Facility or result needs review |
| removed | `unsupported`; shown only under "Removed by validation (N)" |

- The pass stores these counts in `saved_searches.*_count`.
- Research rows, the Matches header ("3 eligible · 2 need review"), the kind chips and the rows all agree.
- **"0 matches"** appears only after a successful search, and only when eligible and review are both 0. When only
  held rows exist, the first screen says "No eligible matches yet — N need review".

**Campaigns.** `addMembers` (`src/lib/campaigns/campaigns.ts`) handles held and linked records:
- A linked duplicate maps to its canonical facility and is reported in `mapped`.
- A needs-review or linked facility is held with its reason (`held`) instead of being added.
- Existing members are never removed.
- The add result shows added, already present and held counts, with **Open call queue**.

**Queue.** Bucket 3 (new research-backed prospects) skips needs-review and linked facilities and lists them in
`QueueView.excluded.needsReview`. Due callbacks, pending referrals and engaged leads always surface.

## Pilot pass (docs/pilot)

The usability pass and the visual redesign (`docs/pilot/IMPLEMENTATION_PLAN.md`, handoffs in `docs/pilot/HANDOFF.md`).

**Call-prep path (one shared server path, decision 6).** Every surface that says what to ask renders the same strings:
1. `src/lib/questions.ts` (pure): the presupposition guard. `unsupportedPresuppositions(question, confirmed)` lists the
   work steps a question names that the site has not confirmed (taxonomy hits plus `STEP_EQUIV` partners; a yes/no
   question may name the one step it asks about). `chooseQuestion` takes, in order, stored research questions (newest
   first), the request's hint and `generatedQuestion`, using each only when the guard passes.
2. `src/lib/callprep.ts` (pure): the fit line ("Baking and mixing documented here in 2022.", document year only) and
   its caveat ("Packing method unconfirmed", `packingNote`), the routing instruction ("Company line · Ask for the
   production or packing manager"), the stored next-action format `nextActionLine` (no phone number), the reception
   opener ("Hi, this is {SDR_NAME} with Formic. I'm trying to reach whoever oversees packing at the {site}. Are you the
   right person?") and the verify opener.
3. `src/lib/calls/prep.ts` (server): `buildCallPrep(db, facilityId, …)` picks the queue's route and role and returns the
   `CallPrepView` that `QueueItem`, `FacilityDetail`, match rows (`fit`, `routeLine`) and briefs carry. The rep's name
   always comes from configuration (`SDR_NAME`), never from a literal.

**Calls start** (`src/lib/calls/start.ts`, `GET /api/calls/start`): the read-only model behind the empty Calls and
Campaigns screens (callbacks due elsewhere, a finished queue, eligible saved research named by its stored search name,
no eligible research, no research). Opening it never adds or dials.

**Campaign plan** (`src/lib/campaigns/`): one `planAdd()` computes the add preview and the commit (held, linked →
canonical, already a member, do not contact, outside the territory, reference site — reported, never a new block).
Create-with-members is atomic and idempotent per dialog `requestKey`. `CAMPAIGN_NAME_MAX` = 80 is shared by client and
server.

**Migration 4 `campaign_create_key`** (the last migration): `campaigns.create_key` (nullable) and a partial unique
index on it. Additive; no existing row changes.

**Rules version 3.** `CREDIBILITY_RULES_VERSION` is 3 (`src/lib/review/version.ts`). The first bootstrap at version 3
rebuilds stored brief content and search-row text (questions, openers, next actions) through the guarded path. It is
repeatable and preserves ids, evidence rows, rep corrections, campaign memberships and history; the previous content is
audited as `credibility_rebuild`. Stored research questions are research notes, not quotations: they are never shown as
source excerpts. `tests/acceptance-data-rebuild.test.ts` runs the rebuild on a temp copy of the workspace snapshot.

**Checks added in the pilot pass:** `npm run acceptance:first-use` (first use from empty Calls, keyboard-only selection
and campaign creation), `npm run acceptance:interrupted` (retry after a failed save, return to the match list, campaign
scope switching, a returned search keeping its scope), and `node scripts/acceptance/pilot-capture.mjs … --check` (the
view-only AFTER capture on a temp copy of the workspace snapshot, with the E2 targets in `targets.json`).

## Visual system

The tokens are on `:root` in `src/app/globals.css` (decision 10 of the pilot pass; the comment block at the end of
the file documents the utilities). Contrast pairs are in `docs/audit/analysis/U2-ui.md` §1.4.

| Group | Tokens |
|---|---|
| Surfaces | `--bg` #F8F7F4 (page) · `--surface` white (work surfaces) · `--ref-bg` #FFF3E8 / `--ref-border` #E8D5C5 (Reference companies, the brief's call-prep panel) · `--select-bg` (selected row) |
| Text | `--text` #242321 · `--text-2` #58534F · `--text-3` (restricted: placeholders, "?" marks) |
| Action | `--accent` #963C0D (the one primary action per view, `--accent-ink` white lettering) · `--link` (always underlined in text) |
| Focus | `--focus`: a 2 px outline with a 2 px offset · `--focus-on-fill`: inner ring on filled controls |
| Disabled | `--disabled-bg` / `--disabled-text` / `--disabled-border`. Never opacity |
| Status | `--ok`, `--warn`, `--bad`, `--info`, each with a `-bg`. A status always pairs an icon with words; color never carries meaning alone |
| Spacing | `--space-task` 32 px between sections (28 px at ≤ 720) · `--pad-row` 16 px row padding (20 px at ≥ 1100) · `--space-xs` 4 / `--space-sm` 8 / `--space-md` 12 px · `--space-panel` 16 px (20 px wide) · `--divider` hairline row dividers |
| Uncertainty | `.uncertain` (amber text with a 16 px icon and a text label, `--uncertain` / `--uncertain-bg`); never color alone |

**Type:** `--fs-title` 28 px page titles (26 px at ≤ 720), `--fs-section` 20 px section titles, `--fs-body` 16 px working
text at 1.5, `--fs-meta` 14 px metadata, `--fs-tag` 13 px tags and pills (nothing smaller; no fractional px sizes).
Prose, notices and the opener callout are capped at `--measure` (35em, about 60–70 characters).

**Rules:** the filled button (`.btn-primary`) is only for the one primary action of a view; pills are only for
selectable filters and consequential status (provenance and published/confirmed are plain metadata text); icons are
16–18 px outline icons (`ICON`, `ICON_LG` in `src/components/ui/icons.ts`) with one cue per action and an accessible
name. The call-prep block is a white `--surface` panel; the opener callout `.say` is its only `--ref-bg` element.
Page-level empty states share one left-aligned composition (`EmptyState` with a title → `.empty-page`, root
`data-empty-state`). Instructional visuals in the guide sit in `.illus` frames (unfilled buttons, a ringed target) so
they never look like live controls.

**Tiers:** wide ≥ 1100 px, side panel 721–1099 px (checked at 855×643), phone ≤ 720 px. The pilot capture sizes are
1366×768, 840×900 and 390×844; the older acceptance sizes 855×643 and 1440×900 are still captured.

There is no lint tool; `npm run typecheck` is the static check.

## Shared vocabulary

`src/lib/client/vocabulary.ts` is the single source of factual labels, so a fact reads the same on the brief, the match
row, the facility record and Calls:
- provenance: `PROVENANCE_LABEL`;
- evidence scope: `scopeLabel`;
- route type, help and basis: `ROUTE_TYPE_LABEL` (re-exported from `types.ts`), `ROUTE_TYPE_HELP`, `ROUTE_BASIS_LABEL`;
- review status: `FACILITY_REVIEW_LABEL`, `RESULT_REVIEW_LABEL`;
- match kind: `MATCH_KIND_LABEL`, `MATCH_KIND_HELP`;
- territory, CRM, DNC and contact name status: `TERRITORY_LABEL`, `territoryText`, `CRM_LABEL`, `DNC_LABEL`,
  `CONTACT_NAME_LABEL`;
- dates: `evidenceDates`, `fmtDateWithYear`;
- lead status, territory method, Formic reference kind and basis, phone kind, facility relation and review decision;
- the reason a held record leads with: `leadReviewReason`.

Server text uses the same words (`review/dates.ts` imports from this file). The operating guide imports these
constants too.

Pilot labels live in the same file: the shared builders (`researchMatchAction` — "View N eligible" with "N need
review", "Review N held", "0 matches" + "Edit this search"; `callsShortcutLabel` — "Review N eligible in <stored search
name>"; `createCampaignLabel`; `alreadyInLabel`; `identityLine`; `localMatchesLabel`; `PACKING_UNCONFIRMED`,
`ASK_FIRST`, `NEEDS_A_NUMBER`, `UNDATED`, `ADD_PLAN_NOTE_LABEL`, …) and one marked block per owner
(`// <wave1:OWNER>` … `// </wave1:OWNER>`) for labels only one screen uses. Territory and rep names are values from
data or configuration; labels never build "in the {territory}". Every rep-visible label a component shows comes from
here, so the guide's `CONTROLS.source` can name the constant.

## Workflow operating guide

`/workflow` (`src/app/workflow/page.tsx`, rendered per request) shows a compact **Quick start** and then the **SDR
operating guide**.

**Quick start.** Six steps (`steps.ts`, `WorkflowSteps.tsx`). The illustrations in `Previews.tsx` are inert and use
fictional values. Step 1 adapts to the workspace:
- `readWorkflowWorkspace` (`src/app/workflow/workspace.ts`) makes the same reads as Research.
- `researchState` (`researchState.ts`) returns `fresh`, `running`, `ready` or `attention`, and names the on-screen
  labels of the first reference row.

**Guide.** `guide.ts` holds the eight chapters (`GUIDE_CHAPTERS`) and a registry of every named control (`CONTROLS`).
Each control records its page, role, accessible name, and the literal source text that renders it.
- `OperatingGuide.tsx` renders each chapter as a `<details id>` disclosure.
- The chapter ids are stable deep links: `run-research`, `read-a-brief`, `evaluate-matches`, `use-a-facility-record`,
  `build-a-campaign`, `call-and-log`, `referrals-callbacks-meetings`, `metrics-and-setup`, plus `#admin-setup` inside
  chapter 8.
- Opening a hash opens its chapter, scrolls it below the sticky header and focuses its summary.

When you rename a button or link the guide names, update its `CONTROLS` entry and the chapter text.
`tests/workflow-guide.test.ts` fails when a control's source text, a bold label, or an internal link or anchor no
longer exists.

**Contextual help links.** `guideHref(chapter, from)` (`guideNav.ts`) builds `/workflow?from=<path+query>#<chapter>`.

| From | Link | Chapter | `from` |
|---|---|---|---|
| Brief | How to read this brief | `#read-a-brief` | the brief |
| Matches | How to evaluate matches | `#evaluate-matches` | the saved search |
| Calls | How to log a call | `#call-and-log` | the queue URL with `?campaign` and `?f` |

The way back:
- The server accepts `from` only through `safeFrom`: a single leading `/`, no scheme, backslash, whitespace or control
  characters, a real route in `APP_ROUTES`, and never `/workflow`.
- A valid `from` shows "Back to …" (`backLabel`, for example "Back to World Pantry brief") at the top of the targeted
  chapter.
- Without a valid `from`, a same-origin referrer gives **Back to the previous page** (`history.back()`). Otherwise
  nothing is shown.
- Add any new page route to `APP_ROUTES`; the tests keep that list in sync with `src/app/**/page.tsx`.
