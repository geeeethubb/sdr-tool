# Pilot pass · implementation plan

Specs: `docs/pilot/Formic_SDR_Usability_Pass_Prompt.md` (behavior, primary), `docs/pilot/Formic_SDR_Visual_Design_System_Prompt.md` (visuals), `docs/pilot/Formic_SDR_Usability_Review.md` (evidence).
Analysis: `docs/pilot/analysis/baseline.md` (BEFORE captures on a copy of the real workspace: `test-results/pilot-before/`), `docs/pilot/analysis/assess-*.json` (174 requirements: status, evidence, change, files, API needs, tests affected, conflicts, shared needs).
Prior work to keep: `docs/audit/IMPLEMENTATION_PLAN.md` (credibility review, rebuilt screens, guide), `docs/ARCHITECTURE.md`.

## Lead decisions (binding; they resolve the analysts' conflicts)

1. **Scope.** The usability prompt is the behavior spec; the design prompt governs visuals and copy. New behavior is allowed where the usability prompt asks for it: a read-only Calls start read model, the opener/question rule fix, atomic idempotent create-with-members, an add preview, "Edit this search", handoff next step. Eligibility and the credibility rules are never loosened. Rep decisions still win.
2. **Count labels (one builder in `src/lib/client/vocabulary.ts`, used by UI, guide and tests).** Research row: "View N eligible" with "N need review" beneath (design wording). Review-only: "Review N held". Zero: "0 matches" + the right recovery action. Calls shortcut: `Review N eligible in <search name>` — the stored search name verbatim, no heuristic shortening. Counts are distinct canonical facilities (linked same-site records once) and, across searches, the union of facility ids (never a sum).
3. **Campaign creation.** Prefilled editable name = the source search's stored name (else the facility name). Commit copy "Create campaign with N facility/facilities" where N = what will actually be added. One shared `planAdd()` computes the preview and the commit (held, linked→canonical, already-member, do-not-contact, outside-territory, reference site — reported, product rules unchanged: out-of-territory/reference sites stay addable deliberately and are named in the picker). Create-with-members is atomic and idempotent per dialog `requestKey` (additive migration 4); duplicate names stay allowed. Success reuses "Open call queue". One 80-character name limit constant shared by client and server.
4. **Calls empty state.** One composition (shared `EmptyState`), primary action derived from data (`GET /api/calls/start`, read-only): due callbacks → resume; campaign queue finished → choose another campaign; filter empty → clear filter; no campaign but eligible saved research → "Review N eligible in <search>" (+ other saved lists, provenance visible for curated saved records, "Find other plants" secondary); no eligible research → scoped search. Opening never adds or dials.
5. **Reference brief vs local target.** Out-of-territory reference: identity line "Reference site · <site>, <City, ST> · Outside territory" (vocabulary label; no "your"), lead with local matches ("View N eligible …" from counts, territory name from data — no "East Bay" literal anywhere in components/guide), connecting product/process; reference contact + script under "Contact the reference company" (secondary). In-territory briefs keep the call-prep-first layout (prior acceptance rule applies only to them).
6. **Fit line and call prep (one shared server path).** `src/lib/questions.ts` (presupposition guard: a question may name a work step only if that step is confirmed for the site; otherwise ask openly, e.g. "How do finished loaves get packed for wholesale orders today?") and `src/lib/callprep.ts` (fit line "Baking and mixing documented here in 2022." with document year only, caveat "Packing method unconfirmed", routing instruction "Company line · Ask for the production or packing manager", reception opener, once-routed question). QueueItem, FacilityDetail, match rows and briefs render the same strings. Adopt the review's opener form: "Hi, this is {SDR_NAME} with Formic. I'm trying to reach whoever oversees packing at the {site noun}. Are you the right person?" then "Once routed, ask: …". The rep name always comes from configuration (`SDR_NAME`), never a literal in components.
7. **Stored content.** Do not edit or delete stored quotes/evidence. Stored `question` evidence rows are research notes, not quotations: exclude them from source excerpts (show under "Research notes (not quoted from a source)" if at all) and guard them at read time. Bump `CREDIBILITY_RULES_VERSION` 2 → 3 once, so bootstrap rebuilds stored brief content and search-row text through the fixed path (repeatable; preserves ids, evidence, rep corrections, memberships, history). Fix `src/lib/saved/corpus.json` question texts additively.
8. **Matches.** Order: title → counts and scope → compact toolbar → facilities. Glossary closed, one instance in the header help row with Match criteria. Desktop: one shared grid for header and rows (checkbox · facility · fit · route · details). Mobile: name + city, one fit sentence, route + role; search visible, secondary filters under "Filters (N)" with clear. Row disclosure "Evidence & details" (text button). Match kind is a quiet secondary label (not a pill). Dated route shows its age beside the route. Selection bar: one compact line "{n} selected ▾" (names, Review, Clear inside) + "Add to campaign"; no will-add sentence; bottom inset so the last row stays reachable. Held results: named businesses with their missing fact and verify question first; directory/map/job/tagline records grouped under "Sources needing a business name" (by source kind, even with a suggested name, which is asked about, never headlined). Zero-result run: "Edit this search" → `/research?edit=<searchId>#find-similar` prefilled with query and reference; territory shown read-only (note if the active one differs); submitting creates a NEW run via `POST /api/discover` with `editedFromSearchId`; the original search and its history stay. Review-only run: lead straight to the held list.
9. **Brief / facility / evidence.** Facility first glance: plant, city, one supported fact (fit line + year), prominent phone + routing instruction block, opener callout (peach, own line, generous leading), caveats at the point of decision (company line, time zone, uncertain identity, historical evidence, DNC/customer). Fit shown once (no repeat under "Why it's on your list"). Route re-type note moves to route details. Unresolved identity leads with "Verify facility identity" + the missing evidence; never an unqualified "Production plant · Published" headline. A rep rename is not proof of process. Evidence: claim attribution "Publisher · year" (document year; "undated"; title/aria carry full date kinds) that focuses the exact source+excerpt; source index rows (title, publisher/domain, document date, excerpt count; identical sources grouped; the GOED packet one row collapsed); inside a source: what each excerpt supports, quotation, caveats, document vs retrieval date, original URL; scraped Markdown links / meta tags shown readably in the summary with the exact original in details — never silently edit a quotation.
10. **Visual system.** Tokens in `src/app/globals.css`: page title 28 px (26 px ≤720), section 20 px, working text 16 px, metadata 14 px, tags 13 px; `--measure` ≈ 35em for prose (60–70 characters); spacing 4–6 / 8–12 / 16–20 row padding / 28–36 between sections; hairline row dividers; amber uncertainty always with a text label; filled button only for the one primary action; pills only for selectable filters and consequential status (provenance and published/confirmed become plain metadata text); 16–18 px outline icons, one cue per action, accessible names. Instructional visuals in the guide look distinct from live controls (illustration frame, unfilled shapes, ringed target). Update the prior decision-6 note and the tests that pin 24 px/70ch.
11. **Workflow guide.** Each Quick start step: one short instruction + one cropped illustration of what to click (selection step shows a checked row and the selection bar); "Example" label kept; chapters keep the SOP depth. Every renamed control is updated in `guide.ts` CONTROLS, chapter text, `steps.ts`, `Previews.tsx` and DESIGN.md's copy table in the same change; ch4's Firebrand example uses the non-presupposing question. Contextual help links and `?from=` returns stay.
12. **Handoffs, metrics, settings.** Handoff draft: owner shown as "Unassigned" when none (CSV blank); new optional `nextStep` (agreed next step) separate from automation interest. Metrics: aligned numbers, the counting definition once (dial vs saved attempt), full definition behind "How these are counted". Settings: descriptions within the form-group width, headings above their controls. Empty states for Calls, Campaigns, Handoffs share one left-aligned composition.
13. **Workspace defaults to report, not build:** per-rep name/territory (SDR_NAME and `follow_ups.owner` default), "Nick · East Bay" saved scope — list for second-SDR testing.
14. **Verification.** Isolated data only; `./data` is never written by tests (captures use copies of `test-results/pilot-baseline/workspace-copy.sqlite`). Sizes 1366×768, 840×900, 390×844 for the pilot captures (keep the old acceptance sizes too). Targets: 1366×768 shows two eligible rows with route and role; 390×844 shows the first row's name, fit and route together; Mary's evidence list scannable (9 source rows, 0 excerpts open by default, 0 raw Markdown/meta-og in summaries); claim→excerpt→back works; keyboard-only pass through selection, campaign creation and cancel. Existing checks: typecheck, full Vitest (PowerShell), build, e2e:api, e2e:ui, ui-browser, acceptance (visual, flow, sop, data) + new first-use/returning-rep acceptance.

## Contracts, ownership and task lists

This section is the build brief. Read it with the lead decisions above and the five assessment files. Every assessment
item has an ID used throughout this section. The ID is a letter plus the item's 1-based position in its file:

| Prefix | File (`docs/pilot/analysis/`) | Items |
|---|---|---|
| **C** | `assess-content-logic-paths-and-backend-support-.json` | C1–C30 |
| **R** | `assess-research-home-and-match-list-saved-searc.json` | R1–R28 |
| **B** | `assess-company-brief-facility-record-and-eviden.json` | B1–B28 |
| **K** | `assess-calls-empty-and-populated-campaigns-the-.json` | K1–K47 |
| **V** | `assess-visual-system-tokens-type-spacing-surfac.json` | V1–V41 |

When an assessment's proposed `change` disagrees with a lead decision or with a contract below, the decision and this
section win. The places where they differ are called out in the tasks ("overrides").

### 0. Rules for every owner

1. **Data safety.** Tests and scripts never open `./data` for writing. Browser runs use temp copies (the scripts in
   `scripts/acceptance/` and `scripts/lib/server.mjs` already do). **Nobody runs `npm run dev` or `npm start` against
   `./data` until the final gate passes.** The rules version moves to 3 in wave 0. The first bootstrap at version 3
   rebuilds stored briefs and search rows once, so it must run with the finished code, not a half-built wave.
2. **Vitest runs from PowerShell** (`npm test` or `npx vitest run <files>`). Run browser suites one at a time. The
   browser suites are the test files that launch Chromium: `tests/ui-browser.test.ts`, `tests/ui-research-layout.test.ts`,
   `tests/ui-research-brief-layout.test.ts`, `tests/ui-facility-layout.test.ts`, `tests/workflow-browser.test.ts`, and
   any new file importing `tests/browser-harness.ts` or `tests/ui-brief-layout-fixtures.ts`. The full run excludes them
   and then runs each alone (E1 shows the commands). No linter: `npm run typecheck` is the static check.
3. **Contracts are additive.** New API fields are optional, and absent means the old behavior. New request fields are
   optional. Migrations are additive (migration 4 below is the only one in this pass). Do not rename or remove an
   exported function another owner imports.
4. **No literals** for "East Bay", "Nick", the seed companies (Mary's, World Pantry, True Story, Firebrand, TCHO, …) or
   the territory in reusable components, `src/lib/client/**`, the new lib modules or new copy. Derive them from data or
   configuration (`ProviderStatus.sdrName`, `sdrName()`, the territory name on the search or workspace). Test fixtures
   use invented names. The Workflow guide may name seed companies only inside labeled examples.
   **This applies to comments too**: the E1 scans read every line, code and comments. Each owner scrubs the existing
   hits in its own files (comments → "the rep", "the territory", an invented example name; code → data or config).
   The hits at plan time, by owner (re-run the scan on your own files; scrub anything else it prints there):

   | Owner | Files (line numbers at plan time) |
   |---|---|
   | FOUNDATION | `src/lib/client/vocabulary.ts:277` |
   | BE-CONTENT | `src/lib/talktrack.ts:13,25`; `src/lib/research/brief.ts:2,122,261,336` (code: the `"East Bay waterfront"` territory-name fallback → neutral "the territory"), `:339,946`; `src/lib/research/company.ts:3,10,171,175,729,979,1017,1035` (`:175` and `:1035` are code: the rep-visible `statusReason: "Site selected by Nick."` shown in `BriefView.tsx:907-910` → "Site selected by the rep."; stored reasons are not rewritten, decision 7) |
   | BE-PLUMBING | `src/app/api/batch/launch/route.ts:3` |
   | UI-RESEARCH | `src/components/research/{BatchTable.tsx:3,26,137,142,165,169, MatchRows.tsx:3, ResearchHome.tsx:202, ResearchTools.tsx:267, SavedSearchView.tsx:3,96,777, batchRows.ts:83,104,242,342,378, labels.ts:119,124, liveResearch.ts:22, matchFields.ts:2, research.module.css:1,515}`; `src/app/research/searches/[id]/page.tsx:4` (static metadata "East Bay matches" → `generateMetadata`, UR1) |
   | UI-BRIEF | `src/components/facility/{ContactForm.tsx:2,31, contactModel.ts:59,111, facilityModel.ts:217,496}`; `src/components/research/BriefView.tsx:592,604` (UB2 removes them) |
   | UI-CALLS | `src/components/calls/{CallWorkbench.tsx:92,121,172,186, OutcomeForm.tsx:117, calls.module.css:886, queue.ts:133}`; `src/components/campaigns/{AddToCampaign.tsx:152, messages.ts:15,28}`; `src/components/settings/importResolutions.ts:2,19` |
5. **No OpenAI.** Credentials are never put in client bundles, API responses, logs, test snapshots or commits.
6. **File ownership is exclusive within a wave.** Edit only files your task list owns. If you need a change in a file
   you don't own, write it in your handoff ("Requests for other owners") and work around it with the optional contract.
   If typecheck fails in a file you don't own while others are mid-edit, re-run later. Don't fix their file.
   Requests, rule-7 reports and QA findings are landed in **wave 2.5** (section A) by the file's owner.
   `tests/fixtures/**` is read-only for everyone in this pass; a new fixture goes in a new file the owner creates.
7. **Shared files in wave 1.** The two files below are the only exceptions to rule 6:
   - `src/lib/client/vocabulary.ts`: wave 0 creates one empty marked block per wave-1 owner at the end of the file:
     `// <wave1:OWNER>` … `// </wave1:OWNER>`. A wave-1 owner may add exports **only inside its own block**,
     append-only. Re-read the file right before each edit (other owners edit their own blocks at the same time). Never
     change or remove a wave-0 export. If a wave-0 label is wrong, report it in your handoff.
     **Every new rep-visible label goes here, not as a literal in a component** (decision 2, rule 9): each task below
     lists the labels its owner exports from its own block ("Labels:"), and the owner's Guide table names the export so
     UI-GUIDE can point `CONTROLS.source` at it. Labels used by more than one owner are wave-0 exports (B3).
   - `src/lib/api-types.ts`: only **BE-PLUMBING** may edit it in wave 1, and only inside
     `// <wave1:BE-PLUMBING>` … `// </wave1:BE-PLUMBING>` or by adding an optional field to a wave-0 type. UI owners
     ask BE-PLUMBING through the handoff and meanwhile code against the wave-0 types.
   - `src/lib/types.ts`: same rule as `api-types.ts`, for BE-PLUMBING and BE-CONTENT, each in its own marked block.
8. **Tests.** Each owner owns the test files listed in its task list. A broken assertion in a test file you don't own
   goes into your handoff ("Tests/scripts I broke: file:line, old → new expectation"). Wave 2 (QA, UI-GUIDE) fixes
   them. Exit criterion for a wave-1 owner: typecheck clean, all of its own test files green, and the full Vitest run
   shows no new failures outside the files named in its handoff.
9. **Guide renames.** Decision 11 requires the guide to match the UI in the same change. That means the same release.
   Wave-1 UI owners don't edit `src/components/workflow/**`. Instead, each records every renamed or new control in its
   handoff "Guide table": page, old label, new label, accessible name (exact or regex), the source constant or
   literal, and when it shows. UI-GUIDE applies the table in wave 2. `tests/workflow-*.test.ts` and
   `scripts/acceptance/sop.mjs` may be red between wave 1 and wave 2, and must be green at the gate. Use the vocabulary
   constants for labels, so the guide's `source` can name the constant.
10. **Handoff file.** Each owner appends its handoff to `docs/pilot/HANDOFF.md` under its own heading (`## OWNER`).
    The handoff contains: what changed for the rep, the Guide table, "Tests/scripts I broke", "Requests for other owners",
    and anything verified only with fixtures. Re-read the file before appending.

### A. Waves and ownership

```
Wave 0  FOUNDATION (one owner, runs first, ends with typecheck + full Vitest green)
Wave 1  BE-CONTENT ‖ BE-PLUMBING ‖ UI-RESEARCH ‖ UI-BRIEF ‖ UI-CALLS      (parallel, disjoint files)
Wave 2  UI-GUIDE ‖ QA                                                      (parallel, disjoint files)
Wave 2.5 FIX: FOUNDATION-2 ‖ BE-CONTENT ‖ BE-PLUMBING ‖ UI-RESEARCH ‖ UI-BRIEF ‖ UI-CALLS ‖ UI-GUIDE ‖ QA
         (parallel, each on its own files only; then rerun the gate; repeat 2.5 until the gate passes)
Gate    section E
```

**Wave 2.5 (FIX).** Wave 2 and the gate find problems in source files nobody owns in wave 2. Wave 2.5 lands them:
- Inputs: every HANDOFF.md "Requests for other owners" entry, every rule-7 "wrong wave-0 label" report, every QA
  finding (QA writes them under `## QA findings` in HANDOFF.md as `file:line · what is wrong · expected`), and every
  gate failure.
- Each wave-1 owner is re-run on **its own wave-1 files** (same globs as the table) to apply the entries addressed to
  it. UI-GUIDE and QA keep their wave-2 files.
- **FOUNDATION-2** owns FOUNDATION's files that no wave-1 owner took over: `src/components/ui/**`, `src/app/globals.css`,
  `src/lib/client/vocabulary.ts` outside the wave-1 blocks, `src/lib/api-types.ts` and `src/lib/types.ts` outside the
  wave-1 blocks, `src/lib/db/migrations.ts` (no new migration), `src/lib/review/version.ts` (no second bump), and
  `tests/{ui-shared,vocabulary-pilot,db-migration-4}.test.ts`.
- Same rules as wave 1 (exclusive files, additive contracts, handoff entries). Each owner appends `## <OWNER> (2.5)`
  to HANDOFF.md. Then the full gate (E1, E2) runs again.

| Owner | Scope | Files owned (globs) |
|---|---|---|
| **FOUNDATION** (wave 0) | Every shared contract: API and domain types, vocabulary, the three shared pure modules (working), tokens and shared UI components, migration 4, rules version 3, optional prop declarations other owners need | `src/lib/api-types.ts`, `src/lib/types.ts`, `src/lib/client/vocabulary.ts`, `src/lib/client/sources.ts` (new), `src/lib/questions.ts` (new), `src/lib/callprep.ts` (new), `src/lib/db/migrations.ts`, `src/lib/review/version.ts`, `src/lib/campaigns/campaigns.ts` (only the `CAMPAIGN_NAME_MAX` re-export), `src/app/globals.css`, `src/components/ui/**` (incl. new `icons.ts`, `hashTarget.ts`), prop-type declarations only in `src/components/research/Evidence.tsx` and `src/components/campaigns/AddToCampaign.tsx`, `src/lib/review/content.ts` (only the new `facilityTypeConfirmation` export, F12), `docs/audit/IMPLEMENTATION_PLAN.md` (decision-6 note only), `docs/pilot/HANDOFF.md` (creates it), any test needed to keep the suite green in wave 0, new `tests/{questions-presupposition,callprep,sources,vocabulary-pilot,db-migration-4,ui-shared,facility-type-confirmation}.test.ts` |
| **BE-CONTENT** (wave 1) | The words: question guard use, talk track, brief scripts and next step, routing wording in stored next actions, corpus and batch-hint fixes, the rules-v3 rebuild of stored briefs and its regression tests, rep-visible company-research reasons | `src/lib/talktrack.ts`, `src/lib/research/{brief,matching,company}.ts`, `src/lib/review/{content,revalidate}.ts`, `src/lib/batch/bootstrap.ts`, `src/lib/saved/{corpus.json,load.ts}`, `src/lib/batch/definitions.ts`, `src/lib/questions.ts`, `src/lib/callprep.ts` (tuning only, exported signatures frozen), `tests/{questions-presupposition,callprep,review-briefs,company-brief,discovery-saved,discovery-matching,discovery-fixture,discovery-claude-status,batch-bootstrap,review-revalidate,review-revalidate-perf,review-classify,review-contacts-routes,review-date-wording,review-route-retype,facility-type-confirmation}.test.ts`, new `tests/pilot-rebuild.test.ts` |
| **BE-PLUMBING** (wave 1) | Read models and routes: the shared call-prep builder and its wiring into Calls, facility, match rows and briefs; Calls start; campaign plan, preview and atomic create; Edit-this-search lineage; brief local-match fields; held-row fields; handoff fields; workspace territory; source publisher | `src/lib/calls/**` (incl. new `prep.ts`, `start.ts`), `src/lib/campaigns/**`, `src/lib/read.ts`, `src/lib/research/{discovery,briefStore}.ts`, `src/lib/batch/views.ts` (`workspaceView`, behind GET `/api/workspace`), `tests/calls-fixtures.ts` (append-only: add new seed helpers; never change what an existing helper seeds, because `calls-*`, `dates-workspace-zone` and `import-outcomes` share it), `src/app/api/**` (new `calls/start`, `campaigns/add-preview`; changed `campaigns`, `campaigns/[id]/members`, `discover`, `searches/**`, `briefs/**`, `facilities/**`, `workspace`), `tests/{calls-*,campaigns-*,review-held-rows,review-contact-names-queue,review-same-site-actionable,discovery-review-fixes,company-routes,batch-runs}.test.ts`, new `tests/{calls-start,campaigns-plan,discover-edit,pilot-callprep-paths}.test.ts` |
| **UI-RESEARCH** (wave 1) | Research home, match list, held grouping, Edit this search form, selection bar | `src/components/research/{ResearchHome,BatchTable,batchRows,ResearchTools,ResearchLists,SavedSearchView,searchFilters,matchFields,MatchRows,labels,StateIcon,useRunPoll,liveResearch}.*`, `src/components/research/research.module.css`, `src/app/research/page.tsx`, `src/app/research/searches/**`, `tests/ui-research-{rows,rows-render,filters,lists,layout,matches-fixes}.test.ts`, `tests/ui-research-matches-fixtures.ts`, `tests/ui-eligibility.test.ts`, new `tests/ui-research-edit.test.ts` |
| **UI-BRIEF** (wave 1) | Company brief, facility record, evidence (source index, attribution, excerpt focus), the shared call-prep block | `src/components/research/{BriefView,briefContent,Evidence}.*`, `src/components/research/{brief,Evidence}.module.css`, `src/components/facility/**` (incl. new `CallPrepBlock.tsx`), `src/app/research/briefs/**`, `src/app/facilities/**`, `src/lib/client/sources.ts`, `tests/ui-research-brief*.test.ts`, `tests/ui-brief-*.ts`, `tests/ui-facility*.test.ts`, `tests/ui-research-citations.test.ts`, `tests/ui-copy-{dedupe,repeats,repeats-dates}.test.ts`, `tests/sources.test.ts` |
| **UI-CALLS** (wave 1) | Calls (empty and populated), Campaigns, AddToCampaign picker, Handoffs, Metrics, Settings, shell nav | `src/components/{calls,campaigns,handoff,settings,shell}/**` (incl. new `calls/CallsStart.tsx`), `src/app/{calls,campaigns,handoffs,metrics,settings}/**`, `tests/ui-{outcome,queue,queue-empty,handoff,handoff-summary,campaigns,campaigns-add,campaigns-metrics,daily-dates,settings-import,settings-territory,settings-zones,settings-shell}.test.ts`, `tests/ui-fixtures.ts`, `tests/ui-daily-workflow-fixtures.ts` |
| **UI-GUIDE** (wave 2) | Workflow guide: CONTROLS, chapters, Quick start steps, previews, DESIGN.md copy table, guide acceptance | `src/components/workflow/**`, `src/app/workflow/**`, `DESIGN.md`, `tests/workflow-*.test.ts`, `tests/workflow-render-tsx.ts`, `scripts/acceptance/sop.mjs` |
| **QA** (wave 2) | Pilot capture AFTER with targets, acceptance and e2e updates, new first-use / returning-rep / keyboard / interrupted-work acceptance, the rules-v3 rebuild check on the workspace copy, cross-owner test fixes from the handoffs, docs, the closing comparison and summary | `scripts/**` except `sop.mjs` (incl. new `scripts/acceptance/{first-use,interrupted}.mjs`), `tests/ui-browser.test.ts`, `tests/browser-harness.ts`, `tests/acceptance-data-*.test.ts` (incl. new `acceptance-data-rebuild.test.ts`), `tests/helpers/**`, every non-workflow test file named in a wave-1 handoff "Tests/scripts I broke" list (incl. `tests/ui-shared.test.ts` when named), `docs/ARCHITECTURE.md`, `SETUP.md`, `package.json` (scripts only), `docs/pilot/HANDOFF.md` sections `## QA findings` and `## Pilot summary` (appended last), `test-results/pilot-after/**` |

Why this split (it differs slightly from the suggested one): `discovery.ts`, `queue.ts` and `facility.ts` mix content
and read-model code. One owner per file is required, so BE-PLUMBING owns them and BE-CONTENT supplies the rules as pure
functions (`questions.ts`, `callprep.ts`, `talktrack.ts`) that BE-PLUMBING calls. The DB-reading builder
`buildCallPrep` lives with the queue code in `src/lib/calls/prep.ts` (BE-PLUMBING), because it needs the queue's
role and route selection. Wave 0 implements the pure modules for real, so nobody waits for them. Rules that two
wave-1 owners both need are written once in wave 0 with frozen signatures, so nobody reimplements another owner's rule:
the question order (`chooseQuestion`, B4), the stored next-action format (`nextActionLine`, B5) and the facility type
rule (`facilityTypeConfirmation`, B13).

### B. Contracts

#### B1. `src/lib/api-types.ts` (wave 0 writes all of this; every field optional)

Add this block at the end of the file, then the field additions below it in their interfaces.

```ts
/* ------------------------------------------------------------------ */
/* Pilot pass (docs/pilot/IMPLEMENTATION_PLAN.md). Absent = old behavior. */
/* ------------------------------------------------------------------ */

/** One supported reason a site fits, built only by fitLine() in src/lib/callprep.ts. Same object on match rows, facility and Calls. */
export interface FitLine {
  /** "Baking and mixing documented here in 2022." / "Crackers documented here in 2025; no shared work step documented." */
  text: string;
  /** Document (publication) year of the supporting evidence. Null when undated or when the years differ. Never a retrieval year. */
  year: number | null;
  /** [first, last] document years when the supporting sources span several years. */
  yearRange?: [number, number] | null;
  scope: EvidenceScope | null;
  /** Evidence rows behind the sentence, in citation order (the claim attribution focuses the first). */
  evidenceIds: string[];
  /** PACKING_UNCONFIRMED ("Packing method unconfirmed") when a packing step is unconfirmed at this site; else null. */
  caveat: string | null;
}

/** Who to ask for. kind "contact" = a named person; "role" = a role to request. */
export interface AskFor {
  text: string; // "the production or packing manager" | "Brad Kintzer, Chief Chocolate Maker"
  kind: "contact" | "role";
}

/** Call prep for one facility. Built by buildCallPrep() (src/lib/calls/prep.ts); Calls and the facility page render it verbatim. */
export interface CallPrepView {
  /** false when the site is unresolved (identity under review, no street address, unverified type): verify first. */
  siteVerified: boolean;
  whyThisSite: FitLine | null;
  route: {
    routeId: string;
    routeType: RouteType;
    phoneDisplay: string | null;
    telUri: string | null;
    /** Dates with their kind, evidence-chip words: "Page date unknown · Retrieved Nov 18, 2026". */
    dates: string | null;
    /** The route's document (page) date only, ISO; null when unknown. Never a retrieval date. */
    datedAt: string | null;
    /** IANA zone to show beside the number, and whether it is the contact's ("route") or the site's ("site"). */
    timeZone: string | null;
    timeScope: "route" | "site" | null;
  } | null;
  askFor: AskFor | null;
  /** Row form: "Company line · Ask for the production or packing manager". */
  routeLine: string | null;
  /** Call form: "Company line · Ask for the Alameda Point bakery, then the production or packing manager". */
  routingInstruction: string | null;
  /** Reception line: "Hi, this is {SDR_NAME} with Formic. I'm trying to reach whoever oversees packing at the {site}. Are you the right person?". Null for do-not-contact. */
  opener: string | null;
  /** Asked once routed (label ONCE_ROUTED). Passed the presupposition guard. Null when siteVerified is false or DNC. */
  question: string | null;
  /** PACKING_UNCONFIRMED when the question is about packing and no site-confirmed packing step exists. */
  questionCaveat: string | null;
  /** Identity / site verification question (talktrack.identityQuestion); set when siteVerified is false. */
  verifyQuestion: string | null;
  followUps: string[];
  voicemail: string | null;
  /** Short caveat labels shown at the point of decision: "Company line", "Historical evidence (2022)", "Identity unresolved", "Number dated 2021". */
  caveats: string[];
  /** Shown instead of a call path: do not contact, Formic customer (route through owner), held for review, needs a number. */
  restriction: { kind: "dnc" | "customer" | "needs_review" | "needs_number"; text: string } | null;
}

/** GET /api/calls/start — read-only. What empty Calls should offer, from current-scope saved research. */
export interface CallsStartSource {
  searchId: string;
  /** Stored search name, verbatim (decision 2). */
  name: string;
  /** "saved_records" for curated public-record lists (no run, provenance saved); else "discovery". */
  kind: "discovery" | "saved_records";
  provenance: Provenance;
  isDemo: boolean;
  status: SavedSearchSummary["status"];
  referenceOrgName: string | null;
  referenceBriefId: string | null;
  executedAt: string | null;
  /** Distinct canonical facilities, same rule as SavedSearchSummary counts. */
  eligibleCount: number;
  callableCount: number;
  reviewCount: number;
  removedCount: number;
  /** Eligible facilities not active members of any active campaign (canonical-mapped). */
  notInCampaignCount: number;
  /** Eligible facilities already counted by a higher-ranked source. */
  overlapCount: number;
  /** Canonical eligible facility ids. */
  facilityIds: string[];
}
export interface CallsStartView {
  /** Active territory; lists are scoped to it. */
  territory: { id: string; name: string } | null;
  /** Open follow-ups due now for active members of active campaigns, canonical-mapped. */
  dueCallbacks: number;
  /** dueCallbacks split by campaign, count desc then name. The UI drops the campaign it is scoped to (UC1 case 1). */
  dueByCampaign: { id: string; name: string; count: number }[];
  campaigns: { active: number; withMembers: number; withCallable: number };
  /**
   * In-scope saved searches. Order: eligibleCount > 0 first (live non-demo discovery, then saved_records, then demo;
   * ties by notInCampaignCount desc, executedAt desc); then held-only (review > 0); then zero-result succeeded runs.
   */
  sources: CallsStartSource[];
  /** |union of sources[].facilityIds| — never a sum. */
  distinctEligible: number;
  distinctNotInCampaign: number;
  state: "callbacks_due" | "eligible_research" | "no_eligible" | "no_research";
  generatedAt: string;
}

/** Why a planned add is flagged. Reported, never a new block (decision 3). */
export type AddPlanNote =
  | "outside_territory"
  | "territory_unverified"
  | "reference_site" // the facility of a brief that seeds a saved search and is not inside the territory
  | "do_not_contact"
  | "customer"
  | "needs_number"
  | "held_in_search"; // eligible facility whose result is held in fromSearchId

export interface AddPlanFacility {
  facilityId: string; // as requested
  canonicalId: string; // after linked → canonical mapping
  name: string;
  city: string | null;
  state: string | null;
  territoryStatus: TerritoryStatus;
  outcome: "add" | "already_member" | "held" | "duplicate_in_request";
  /** Held reason in words (outcome "held"). */
  reason: string | null;
  notes: AddPlanNote[];
}

/** planAdd() result. The preview and the commit use the same function (decision 3). */
export interface AddPlan {
  campaignId: string | null; // null = a new campaign
  willAdd: number;
  alreadyPresent: number;
  alreadyPresentFacilityIds: string[]; // canonical
  held: { facilityId: string; name: string; reason: string }[];
  mapped: { fromFacilityId: string; toFacilityId: string }[];
  facilities: AddPlanFacility[];
  /** Requested ids that do not exist. Not counted. */
  unknown: string[];
  /** Number of facilities that will be added and carry each note. */
  noted: Partial<Record<AddPlanNote, number>>;
}

/** GET /api/campaigns/add-preview?ids=a,b&from=<searchId> — read-only. */
export interface AddPreview {
  /** Decision 3: the source search's stored name (else the single facility's name), cut to CAMPAIGN_NAME_MAX. Null for several facilities with no source search. */
  suggestedName: string | null;
  fromSearch: { id: string; name: string } | null;
  newCampaign: AddPlan;
  /** One plan per active campaign, most recent activity first. */
  campaigns: (AddPlan & { campaignId: string; name: string })[];
}

/** POST /api/campaigns with facilityIds → this (201 created; 200 on a replayed requestKey with created: false).
 *  A replay returns the ORIGINAL added / alreadyPresent / held / mapped / plan (read from the campaign's first
 *  "add_members" audit row, written in the create transaction) and the campaign's current state. The UI shows the same
 *  success note for created true and false (never an "already in campaign" note for a double click). */
export type CreateCampaignWithMembersResponse = AddMembersResponse & { created: boolean };

/** Lineage and prefill for "Edit this search" (decision 8). */
export interface EditSearchDraft {
  /** run.input.query, else queryText without its " · from brief:" tail. */
  query: string;
  kind: DiscoveryInput["kind"];
  referenceBriefId: string | null;
  referenceOrgName: string | null;
  /** Stored search name; the form shows it editable. */
  name: string;
  /** From the search's territory snapshot. The new run always uses the active territory; the UI notes any difference. */
  territoryId: string | null;
  territoryName: string | null;
}

/** One derived search on a brief. */
export interface BriefDerivedSearch {
  id: string;
  name: string;
  resultCount: number;
  status: string;
  eligibleCount?: number | null;
  reviewCount?: number | null;
  removedCount?: number | null;
  callableCount?: number | null;
  /** From the search's territory snapshot. */
  territoryName?: string | null;
  /** What connects the reference to its matches: product family + up to 2 shared verified processes, "snacks & bakery · baking, mixing". */
  connects?: string | null;
  /** True when the run input exists (Edit this search can prefill). */
  editable?: boolean;
}
```

Field additions in existing interfaces (all optional):

```ts
// SourceView
  /** Readable publisher for claim attributions, from publisherOf() (src/lib/client/sources.ts). */
  publisher?: string | null;

// EvidenceView
  /** "research_note" = a stored research question or other non-quoted note (field "question"). Never shown as a source excerpt. Absent = "claim". */
  kind?: "claim" | "research_note";

// WorkspaceView
  /** Active territory, so screens bind copy to it without another request. */
  territory?: { id: string; name: string; zoneCount: number } | null;

// BriefView
  /** reference: site not inside the territory AND the brief seeds ≥1 saved search; local_target: inside; needs_site: status needs_site_selection. */
  role?: "reference" | "local_target" | "needs_site";
  derivedSearches: BriefDerivedSearch[]; // was an inline type with the first six fields; compatible
  /** buildCallPrep(db, brief.facilityId, {now}) — the same strings as the facility page and Calls (decision 6). Rendered
   *  by CallPrepBlock in "Contact the reference company" (reference) and the call-prep-first layout (local target).
   *  The stored content_json.talkTrack is the fallback only when this is absent. Null when the brief has no facility. */
  callPrep?: CallPrepView | null;

// FacilityDetail
  callPrep?: CallPrepView | null;
// FacilityDetail.facility (the intersection type)
  /** Derived, read-only: verified type AND (no type evidence OR some accepted type evidence) AND identity not unresolved. */
  typeConfirmed?: boolean;
  typeBasis?: "accepted" | "weak_only" | "identity_unresolved" | "rep" | null;
// FacilityDetail.tags element
  acceptance?: EvidenceAcceptance | null;

// MatchReasonView
  fit?: FitLine | null;

// DiscoverRequest becomes:
export type DiscoverRequest = Pick<DiscoveryInput, "query" | "kind" | "referenceBriefId" | "name"> & {
  /** Edit this search: the saved search this run revises. Must exist (400 otherwise). Stored in the run input; the original is untouched. */
  editedFromSearchId?: string | null;
};

// SavedSearchSummary
  /** Set when this search was created through Edit this search. */
  editedFromSearchId?: string | null;
  editedFromName?: string | null;

// SavedSearchView
  /** Null for saved_records lists. */
  editDraft?: EditSearchDraft | null;

// SearchResultView
  fit?: FitLine | null;
  /** Row form of the routing instruction: "Company line · Ask for the production or packing manager". */
  routeLine?: string | null;
  askForKind?: "contact" | "role" | null;
  /** Held rows only: directory/map/job/tagline sources group under SOURCES_NEEDING_NAME (by source kind, even with a suggested name). */
  heldGroup?: "named" | "needs_business_name" | null;
  /** Held rows only: the one fact that is missing, "Business name at 221 7th St, Oakland", "Evidence that sausages are made here". */
  missingFact?: string | null;
  /** Held rows only: the yes/no question to ask first. A suggested name is asked about, never asserted. */
  verifyQuestion?: string | null;
  /** Held identity rows: the page the record came from. */
  identitySource?: { url: string; title: string | null; domain: string | null } | null;
  /** Active campaigns this facility (canonical) is in, for "In {name}" links to /campaigns/{id}?f={id}. */
  campaigns?: { id: string; name: string }[];
// SearchResultView.bestRoute (inline type) gains
  dates?: string | null; // already sent at runtime; now typed
  /** Document (page) date only, ISO. Drives routeAgeLabel(). */
  datedAt?: string | null;

// CampaignSummary
  /** Open follow-ups due now for this campaign's active members. */
  dueCallbackCount?: number;

// CreateCampaignRequest
  /** When present: create and add in one transaction (decision 3). */
  facilityIds?: string[];
  fromSearchId?: string | null;
  /** One per picker opening (crypto.randomUUID()). A repeat returns the first result; nothing is created twice. */
  requestKey?: string | null;

// AddMembersResponse
  alreadyPresentFacilityIds?: string[];
  /** The plan that was applied (same shape as the preview). */
  plan?: AddPlan;

// QueueItem
  /** For prospects: opener === callPrep.opener and followUpQuestions[0] === callPrep.question. Callbacks/referrals keep their personal opener. */
  callPrep?: CallPrepView | null;
```

#### B2. `src/lib/types.ts` (wave 0)

```ts
// DiscoveryInput
  /** Edit this search: the saved search this run revises (lineage only; the original stays). */
  editedFromSearchId?: string;

// BriefContent.talkTrack
  /** PACKING_UNCONFIRMED when no site-confirmed packing step exists. */
  unconfirmedNote?: string | null;

// HandoffFields (optional so old drafts parse; normalizeFields fills "")
  /** Agreed next step, from the meeting notes. Separate from automationInterest (decision 12). */
  nextStep?: string;
  /** "Not confirmed on a call: …" — research claims with scope and year, minus anything rep- or call-confirmed. */
  researchToVerify?: string;
// HANDOFF_FIELD_LABELS gains: nextStep: "Agreed next step", researchToVerify: "Unverified from research"

/** Campaign name limit, shared by client and server (decision 3). campaigns.ts re-exports it. */
export const CAMPAIGN_NAME_MAX = 80;
```

#### B3. `src/lib/client/vocabulary.ts` (wave 0, one block headed `/* Pilot pass labels (docs/pilot/IMPLEMENTATION_PLAN.md) */`)

Every UI string below comes from here. Tests and the guide import the same exports. Plurals: `1 facility` /
`2 facilities`, `1 needs review` / `2 need review`.

```ts
export function plural(n: number, one: string, many: string): string; // "1 facility" | "2 facilities"

// Constants
export const EVIDENCE_AND_DETAILS = "Evidence & details";
export const EDIT_THIS_SEARCH = "Edit this search";
export const SOURCES_NEEDING_NAME = "Sources needing a business name";
export const SOURCES_NEEDING_NAME_NOTE = "Pages that list several businesses, or a map. Name the business before it can be called.";
export const PACKING_UNCONFIRMED = "Packing method unconfirmed";
export const VERIFY_IDENTITY = "Verify facility identity";
export const TYPE_UNCONFIRMED = "Type unconfirmed";
export const CONTACT_REFERENCE = "Contact the reference company";
export const REFERENCE_SITE = "Reference site";
export const LOCAL_MATCHES = "Local matches";
export const ASK_FOR = "Ask for";
export const ONCE_ROUTED = "Once routed, ask:";
export const VERIFY_FIRST = "Verify first";
export const RESEARCH_NOTES = "Research notes (not quoted from a source)";
export const EXACT_SOURCE_TEXT = "Exact source text";
export const SHOWN_WITHOUT_FORMATTING = "Shown without formatting";
export const NOT_USED_AS_SUPPORT = "Not used as support";
export const UNASSIGNED = "Unassigned";
export const HOW_COUNTED = "How these are counted";
export const COUNTING_DEFINITION =
  "An attempt is a call with a saved outcome. Dials (Call or Copy number) are counted separately and are not attempts.";
export const OPEN_CALL_QUEUE = "Open call queue";
export const FIND_PLANTS = "Find plants";
export const FIND_OTHER_PLANTS = "Find other plants";
export const RESEARCH_A_COMPANY = "Research a company";
export const BUILD_FIRST_CALL_LIST = "Build your first call list";
export const NO_ELIGIBLE_YET = "No eligible facilities yet";
export const ALL_BRIEFS_AND_SEARCHES = "All briefs and searches";
export const ZERO_MATCHES = "0 matches";
export const LAST_OPENED = "Last opened";
// Shared by more than one wave-1 owner (rule 7), so they are wave-0 exports:
export const SEE_WHAT_WAS_REMOVED = "See what was removed"; // UR2, UB2
export const ASK_FIRST = "Ask first:";                       // UR7 held rows; the guide
export const NEEDS_A_NUMBER = "Needs a number";              // UR6 route cell, UB7, UC4
export const UNDATED = "undated";                            // sources.ts claimAttribution, UB5
export const MATCH_DEFINITIONS: { term: string; text: string }[] = [
  { term: "Eligible", text: "Can join a campaign." },
  { term: "Callable", text: "Eligible and has a phone route." },
  { term: "Match type", text: "What the evidence shows about the work at the site." },
];
/** Review codes whose record is a page, not a business: grouped under SOURCES_NEEDING_NAME (decision 8). */
export const NEEDS_NAME_CODES: ReadonlySet<string>; // directory_or_map_page, job_posting_address, generic_page_title, tagline_title
export const EXCERPT_KIND_LABEL: Record<ExcerptKind, string>; // plain "", list_link "Menu link on the page", email_link "Email link",
//   page_meta "Page metadata", page_description "Page description (metadata)", heading "Page heading", image "Image description", markdown "Link text"
// (ExcerptKind is exported from src/lib/client/sources.ts; vocabulary imports the type only.)

// Count labels (decision 2) — one builder for UI, guide and tests
export function eligibleLabel(n: number): string;        // "View 2 eligible"
export function needReviewLabel(n: number): string;      // "1 needs review" | "2 need review"
export function reviewHeldLabel(n: number): string;      // "Review 3 held"
export function removedLabel(n: number): string;         // "1 removed by validation"
export function needNumberLabel(n: number): string;      // "1 needs a number" | "2 need a number"
export function reviewHeldInLabel(n: number, searchName: string): string; // "Review 3 held in <search name>"
/** Calls shortcut: "Review 2 eligible in East Bay snack & bakery plants" — the stored name verbatim, no shortening. */
export function callsShortcutLabel(n: number, searchName: string): string;
/** Brief local-matches primary: "View 2 eligible in <territory name>" ("View 2 eligible" when the name is unknown). */
export function localMatchesLabel(n: number, territoryName: string | null | undefined): string;

export type MatchActionTarget = "matches" | "needs-review" | "edit-search";
export interface MatchAction {
  label: string;                                   // "View 2 eligible" | "Review 3 held" | "0 matches" | "View 4 matches" (unreviewed)
  target: MatchActionTarget;                       // where the primary link lands on /research/searches/<id>
  beneath: string | null;                          // "0 eligible" | "1 removed by validation" | null
  secondary: { label: string; target: MatchActionTarget | "edit-form" } | null; // "2 need review" → needs-review; EDIT_THIS_SEARCH → edit-form
}
/** Research row, brief and Calls all call this. counts null = not reviewed yet (falls back to "View N matches"). */
export function researchMatchAction(c: { eligible: number | null; review: number | null; removed: number | null; resultCount: number; status: string }): MatchAction;
export function matchActionHref(searchId: string, target: MatchActionTarget | "edit-form", from?: "calls"): string;
//   matches → /research/searches/<id>[?from=calls]; needs-review → …#needs-review; edit-search → …#edit-search;
//   edit-form → /research?edit=<id>#find-similar

// Campaign picker
export function createCampaignLabel(n: number): string;           // "Create campaign with 1 facility"
export function addToCampaignLabel(n: number, name: string): string; // "Add 2 to <name>"
export function alreadyInLabel(name: string): string;            // "Already in <name> · Open in queue"
export function alreadyThereLabel(m: number): string;            // "1 already in this campaign"
export function nothingToAddLabel(plan: Pick<AddPlan, "held" | "alreadyPresent">): string; // "Nothing to add: 1 held for review"
export const ADD_PLAN_NOTE_LABEL: Record<AddPlanNote, string>;   // outside_territory "Outside territory — will be queued", reference_site
//   "Reference site — outside the territory", do_not_contact "Do not contact — will not be called", customer
//   "Formic customer — routed to the account owner, not queued", needs_number "Needs a number — not callable yet",
//   held_in_search "Held for review in this search", territory_unverified "Territory unverified"

// Selection and filters
export function selectedCountLabel(n: number): string; // "1 selected"
export function filtersLabel(active: number): string;  // "Filters" | "Filters (2)"

// Territory and place (decision 5: no "your"; neutral fallback)
export function territoryNameOr(name: string | null | undefined): string; // name, else "the territory"
/** "in <name>" | "in the <name>" | "in the territory". Article rule: add "the " when the name's last word starts
 *  lowercase (a common noun: "North Shore waterfront" → "in the North Shore waterfront"); no article when it starts
 *  uppercase ("Reno" → "in Reno") or the name already starts with "the "/"The ". null/empty → "in the territory". */
export function inTerritoryPhrase(name: string | null | undefined): string;
export function placeText(city: string | null | undefined, state: string | null | undefined): string | null; // "Reno, NV"
export function siteDescriptor(facilityName: string | null | undefined): string; // text after " — ", else "Site"
/**
 * Driven by role, not territory status alone (decision 5: a reference is outside AND seeds ≥1 saved search):
 *   outside + isReference → "Reference site · Reno plant, Reno, NV · Outside territory"
 *   outside, not a reference (any facility record; a brief that seeds no search) → "Reno plant, Reno, NV · Outside territory"
 *   unverified → "<site>, <City, ST> · Territory unverified"; inside → "Alameda, CA · In territory · <zone>".
 * Brief callers pass isReference = (role === "reference"); the facility page passes false.
 */
export function identityLine(a: { facilityName: string | null; city: string | null; state: string | null; territoryStatus: TerritoryStatus | null; zone?: string | null; isReference?: boolean }): string;

// Dates on routes
/** "Number dated 2021" when the route's document date is more than 12 months before `now`; else null. Never from a retrieval date. */
export function routeAgeLabel(datedAt: string | null | undefined, now?: Date): string | null;

// Handoffs
export function ownerText(owner: string | null | undefined): string; // owner, else UNASSIGNED (display only; CSV keeps blank)

// Empty wave-1 blocks, in this order, at the end of the file:
// <wave1:BE-CONTENT> </wave1:BE-CONTENT>  <wave1:BE-PLUMBING> </wave1:BE-PLUMBING>
// <wave1:UI-RESEARCH> </wave1:UI-RESEARCH>  <wave1:UI-BRIEF> </wave1:UI-BRIEF>  <wave1:UI-CALLS> </wave1:UI-CALLS>
```

`researchMatchAction` table (decision 2; counts are distinct canonical facilities):

| eligible | review | status | label | target | beneath | secondary |
|---|---|---|---|---|---|---|
| > 0 | 0 | any | `View N eligible` | matches | null | null |
| > 0 | > 0 | any | `View N eligible` | matches | null | `M need review` → needs-review |
| 0 | > 0 | any | `Review M held` | needs-review | `0 eligible` | null |
| 0 | 0 | succeeded | `0 matches` | edit-search | `K removed by validation` (when K > 0) | `Edit this search` → edit-form |
| null | null | succeeded | `View N matches` (unreviewed fallback) | matches | null | null |
| any | any | pending/failed | existing state labels (unchanged) | — | — | — |

Where each screen gets the territory name (one source per label; never a literal):

| Label | Source |
|---|---|
| Research home intro, Research shortcuts, Calls "No research … yet", Calls start header | the active territory: `WorkspaceView.territory.name` (Research) / `CallsStartView.territory.name` (Calls) |
| Anything bound to one search: match-list scope line, brief Local matches heading and `localMatchesLabel`, Calls start source lines, Edit this search's read-only territory | that search's territory snapshot (`BriefDerivedSearch.territoryName`, `EditSearchDraft.territoryName`, the saved search's snapshot) |
| Workflow guide headings and examples (UG4) | the active territory (`getActiveTerritory`), falling back to `batchTerritoryName(...)`, then "local matches" |

All of them go through `territoryNameOr` / `inTerritoryPhrase`, so the article rule above applies everywhere.

#### B4. `src/lib/questions.ts` (new, pure, client-safe; wave 0 implements, BE-CONTENT owns in wave 1)

```ts
/**
 * The only place that decides whether a question may name a work step, pack format, process or product (decision 6).
 * A question may name a step only if that step is confirmed for the site; otherwise ask openly.
 */

/** Step ↔ format equivalents (moved here from matching.ts; matching.ts imports it). bagging↔bags, case packing↔shipping cases,
 *  canning↔cans, cartoning↔cartons, kitting↔kits / variety packs, palletizing↔pallets, sealing↔sealed retail packs. */
export const STEP_EQUIV: Readonly<Record<string, string>>;

/** Words never checked: pack, packed, packing, packaging, shipping, ship, orders, wholesale, line, finished, product(s). */
export const GENERIC_QUESTION_WORDS: ReadonlySet<string>;

/**
 * Canonical terms the question presupposes that `confirmed` does not support. Uses findTaxonomyHits() (kinds work_step,
 * pack_format, process, product) plus a bare /\bcases?\b/ as "shipping cases" (not "in case", "use case", "case study").
 * A hit is supported when its canonical value or its STEP_EQUIV partner is in `confirmed`. A yes/no question
 * (starts with Is/Are/Do/Does/Can) may name at most ONE unconfirmed term (the one it asks about).
 * `confirmed` = canonical values of verified-status facility tags whose evidence the review accepts
 * (acceptedFacilityTags); company-wide-only evidence is not confirmation.
 */
export function unsupportedPresuppositions(question: string, confirmed: Iterable<string>): string[];

/** The question when it presupposes nothing unconfirmed; else null. Trims; null/empty in → null. */
export function usableQuestion(question: string | null | undefined, confirmed: Iterable<string>): string | null;

/** First usable of the candidates in order (callers pass stored questions newest-first). */
export function firstUsableQuestion(candidates: readonly (string | null | undefined)[], confirmed: Iterable<string>): string | null;

/** "How do finished loaves get packed for wholesale orders today?" / "How does finished bread get packed for shipping today?".
 *  product null → "finished product"; plural from talktrack.isPluralNoun. */
export function packingQuestion(p: { product?: string | null; plural?: boolean; channel?: "wholesale orders" | "shipping" }): string;

/** "wholesale orders" when any text matches /wholesale|retail partners/i, else "shipping". */
export function packingChannel(texts: readonly (string | null | undefined)[]): "wholesale orders" | "shipping";

/**
 * THE question for a verified site (decision 6). The only place the order is decided; buildBrief (BC2), buildCallPrep
 * (BP1) and openingQuestionFor (BP4) all call it, so Calls, the facility page, match rows and the brief show the same
 * question. Fixed order:
 *   1. stored facility "question" evidence, newest-first (first usable wins);
 *   2. the hint (search or batch operatingQuestion; see below);
 *   3. packingQuestion({ product, plural: isPluralNoun(product) (from talktrack.ts, pure), channel: packingChannel(channelTexts) }).
 * Inputs the callers derive the same way:
 *   confirmed    = canonical values of acceptedFacilityTags(db, facilityId) (verified + accepted);
 *   product      = the first accepted tag of kind "product" in acceptedFacilityTags order, else null ("finished product");
 *   channelTexts = the quotes of the facility's accepted evidence rows (not research notes);
 *   hint         = the operatingQuestion of the search that supplies the fit (searchId, else the facility's first
 *                  eligible match's search); the brief passes its own hints.operatingQuestion.
 * Identity holds never call this (they use talktrack.identityQuestion).
 */
export function chooseQuestion(a: {
  stored: readonly (string | null | undefined)[];
  hint?: string | null;
  confirmed: Iterable<string>;
  product?: string | null;
  channelTexts?: readonly (string | null | undefined)[];
}): string;
```

Wave-0 test `tests/questions-presupposition.test.ts`: the 8 corpus questions × their confirmed tags (7 rejected,
Peerless passes; build the table from C1's evidence, invented facility names); the Firebrand acceptable question passes
with bread confirmed; `Is bagging done at this site?` passes; a Bayline-like positive control (bagging and case
packing confirmed) passes `How are bagged loaves packed into cases?`; "in case" / "use case" are ignored.
`chooseQuestion` order: a usable stored question beats the hint; an unusable stored question falls through to the
hint; both unusable → `packingQuestion` with the first confirmed product, its plural, and the channel from the quotes
("loaves" + a "wholesale" quote → `How do finished loaves get packed for wholesale orders today?`); no product →
"finished product".

#### B5. `src/lib/callprep.ts` (new, pure, client-safe; wave 0 implements, BE-CONTENT owns in wave 1)

```ts
/** Steps whose being unconfirmed yields PACKING_UNCONFIRMED: bagging, case packing, cartoning, wrapping, flow wrapping, sealing,
 *  kitting, palletizing, filling, canning, bottling, labeling. */
export const PACKING_STEPS: ReadonlySet<string>;

/** "Production / packing manager" → "production or packing manager"; null → "whoever oversees packing". Display only. */
export function roleText(role: string | null | undefined): string;

/** Named contact → { "Brad Kintzer, Chief Chocolate Maker", "contact" }; else { "the " + roleText(role), "role" }. */
export function askForPhrase(a: { contactName?: string | null; contactTitle?: string | null; role?: string | null }): AskFor;

/** From the facility type and confirmed tags: "bakery" | "roastery" | "brewery" | "chocolate factory" | "plant" | "site". */
export function siteNoun(a: { facilityType?: FacilityType | null; confirmedTags?: readonly string[] }): string;

/** The words for the site: the facility-name suffix after " — " when present ("Alameda Point bakery", "Reno plant");
 *  else "{City} {noun}"; else noun. Never includes an article. */
export function sitePhrase(a: { facilityName?: string | null; city?: string | null; noun: string }): string;

/**
 * Routing instruction (decision 6). form "row": "Company line · Ask for the production or packing manager".
 * form "call": company_line "Company line · Ask for the {site}, then {askFor}"; corporate_office "Corporate office · Ask who
 * runs the {site}, then for {askFor}"; facility_switchboard "Site switchboard · Ask for {askFor}"; direct_line
 * "Direct line · {contact}"; referral "Referral · Ask for {askFor}{, referred by X}"; email/web_form "{Type} only".
 * Uses ROUTE_TYPE_LABEL; no dates, no phone number.
 */
export function routingInstruction(a: { routeType: RouteType; askFor: AskFor | null; site?: string | null; referrer?: string | null }, form: "row" | "call"): string;

/**
 * Stored / row next-action text for a phone route (decision 6). The ONE format for content.ts nextActionText (BC4),
 * load.ts nextActionFor (BC4) and discovery.ts nextActionFor (BP4):
 *   "{routingInstruction(a, "call")} · {dateClause}"
 *   e.g. "Company line · Ask for the Alameda Point bakery, then the production or packing manager · page date unknown, retrieved Nov 18, 2026"
 *        "Site switchboard · Ask for the packaging manager · dated Feb 27, 2024"
 * No phone number (the number is shown beside it on every screen). dateClause = pageOrRetrievedDate(publishedAt,
 * retrievedAt) from src/lib/review/dates.ts for documented routes, or the existing rep/call-entered date words from
 * routeSummary; null → no " · " tail. Callers keep their existing no-route text ("Find a phone route — {domain}
 * contact page", "Research the packaging lead") and their "Verify who operates {address} before calling — " prefix.
 */
export function nextActionLine(a: { routeType: RouteType; askFor: AskFor | null; site?: string | null; referrer?: string | null; dateClause?: string | null }): string;

/** "Hi, this is {rep} with Formic. I'm trying to reach whoever oversees packing at the {site}. Are you the right person?" */
export function receptionOpener(rep: string, site: string): string;
/** "Hi, this is {rep} with Formic. {verifyQuestion}" */
export function verifyOpener(rep: string, verifyQuestion: string): string;

/** PACKING_UNCONFIRMED when any unconfirmed value is in PACKING_STEPS (or its STEP_EQUIV partner); else null. */
export function packingCaveat(unconfirmed: Iterable<string>): string | null;

export interface FitEvidence {
  id: string;
  field: string; // process | work_step | pack_format | product | …
  value: string | null; // canonical tag value
  acceptance?: EvidenceAcceptance | null;
  status?: EvidenceStatus;
  scope?: EvidenceScope | null;
  /** source.publishedAt — never retrievedAt. */
  publishedAt: string | null;
}
/**
 * The fit sentence (decision 6). Steps = accepted rows with field process | work_step | pack_format; if none, products.
 * site/historical: "{Steps} documented here in {YYYY}." · mixed years "{Steps} documented here ({Y1}–{Y2})." · no date
 * "{Steps} documented at this site." · company scope "{Steps} stated company-wide ({YYYY})." · product_comparison
 * "{Products} documented here in {YYYY}; no shared work step documented." List: "Baking and mixing", "A, b and c".
 * caveat = packingCaveat(unconfirmed). Null when no accepted evidence. Never names a company.
 */
export function fitLine(a: { matchKind: MatchKind; evidence: readonly FitEvidence[]; unconfirmed?: readonly string[] }): FitLine | null;
```

Wave-0 test `tests/callprep.test.ts`: Firebrand-like input → `Baking and mixing documented here in 2022.` with caveat
`Packing method unconfirmed`; retrieval date never becomes the year; product comparison wording; company scope; the
five route types in both forms; role normalization; `sitePhrase` with and without a " — " suffix; opener wording;
`nextActionLine` with a date clause, without one, and never matching `/\(\d{3}\)|\d{3}-\d{4}/` (no phone number).

#### B6. `src/lib/client/sources.ts` (new, pure; wave 0 implements, UI-BRIEF owns in wave 1)

```ts
export type ExcerptKind = "plain" | "list_link" | "email_link" | "page_meta" | "page_description" | "heading" | "image" | "markdown";
export interface ReadableExcerpt {
  kind: ExcerptKind;
  label: string | null;       // EXCERPT_KIND_LABEL[kind] or null for plain
  text: string;               // readable description; for plain, the quote unchanged
  links: { text: string; url: string }[];
  changed: boolean;           // true when text !== original
  original: string;           // always byte-for-byte the stored quote
}
/** "- [Snack Generator](https://…)" → list_link "Menu link on the page: “Snack Generator” (domain/path)"; "meta-og:site_name: X"
 *  → page_meta "Page metadata (site name): “X”"; inline [**FDA**](url) → plain text + links. Never edits `original`. */
export function readableExcerpt(quote: string): ReadableExcerpt;

/** Lowercased host without www., no fragment, no utm_*/fbclid, no trailing "/" or "index.html". Never merges by title. */
export function sourceKey(url: string): string;
export function sourceAnchorId(key: string): string;      // "src-" + 8 hex (FNV-1a of key)
export function excerptAnchorId(evidenceId: string): string; // "ex-" + evidenceId
export function claimAnchorId(n: number): string;          // "claim-" + n

/** source.publisher ?? title segment before " — " (≤ 40 chars) ?? segment after the last " | " or " – " (≤ 40 chars) ?? domain without www. */
export function publisherOf(s: { publisher?: string | null; title: string | null; domain: string | null; url: string }): string;
export function documentYear(publishedAt: string | null | undefined): number | null;

/** true for field "question" or kind "research_note". */
export function isResearchNote(e: Pick<EvidenceView, "field"> & { kind?: EvidenceView["kind"] }): boolean;

/** "Nevada GOED board packet · 2025" | "… · undated"; title carries both date kinds; anchor = excerptAnchorId(first row of its excerpt group). */
export function claimAttribution(evidenceIds: readonly string[], index: SourceIndex): { text: string; title: string; anchor: string } | null;

export interface SourceExcerpt { anchor: string; quote: string; readable: ReadableExcerpt; rows: EvidenceView[] }
export interface SourceIndexEntry {
  key: string; anchor: string; url: string;
  title: string | null; displayTitle: string; // generic titles ("Contact", "FAQ") → "Contact page · domain"
  publisher: string; domain: string | null;
  publishedAt: string | null; retrievedAt: string[]; provenance: Provenance[];
  excerptCount: number;        // distinct quotes
  supports: string[];          // field labels, first 3 + "+k more"
  excerpts: SourceExcerpt[];
  allRejected: boolean;
}
export interface SourceIndex {
  sources: SourceIndexEntry[];     // ordered: cited by frontPageIds first, then best acceptance, site scope, newest document date, title
  notUsed: SourceIndexEntry[];     // every row rejected → "Not used as support (n)"
  researchNotes: EvidenceView[];   // isResearchNote rows, never inside a source
  anchorOf: Map<string, string>;   // evidence id → excerpt anchor
}
export function sourceIndex(evidence: readonly EvidenceView[], opts?: { frontPageIds?: ReadonlySet<string> }): SourceIndex;
```

Wave-0 test `tests/sources.test.ts`: the 7 excerpt families from anonymized samples, `original` equals input
byte-for-byte, URL-pair grouping cases, question rows land in `researchNotes`, publisher fallbacks (including a .gov
packet title "X board packet — Company" → publisher "X board packet", the case BP11 relies on), `undated` (from
`UNDATED`).

#### B7. `src/lib/calls/prep.ts` (new, server; BE-PLUMBING)

```ts
export interface CallPrepOptions {
  now: Date;
  /** Defaults to sdrName(). */
  sdr?: string;
  /** The search the rep came from (?from=search:<id>): its result supplies the fit; else the first eligible match. */
  searchId?: string | null;
  judge?: EvidenceJudge;
}
/**
 * One call prep for a facility (decision 6). Built live every time: never copies a stored brief opener or question.
 * confirmed = acceptedFacilityTags(db, id) (verified + accepted); question = chooseQuestion({ stored: facility
 * "question" evidence newest-first, hint: the fit search's operatingQuestion, confirmed, product, channelTexts }) with
 * the inputs derived exactly as B4 says; opener = receptionOpener(sdr, sitePhrase(...)) or,
 * when the site is unverified, verifyOpener(sdr, identityQuestion(...)). Route and role come from the queue's
 * existing best-route and role logic (moved here from queue.ts). Returns null only when the facility does not exist.
 */
export function buildCallPrep(db: DB, facilityId: string, opts: CallPrepOptions): CallPrepView | null;
```

#### B8. Migration 4 and rules version (wave 0)

Append to `MIGRATIONS` in `src/lib/db/migrations.ts`:

```ts
{
  // Pilot pass (docs/pilot/IMPLEMENTATION_PLAN.md decision 3): idempotent create-with-members. Additive only:
  // one nullable column and a partial unique index; no existing row changes.
  id: 4,
  name: "campaign_create_key",
  sql: `
ALTER TABLE campaigns ADD COLUMN create_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_campaigns_create_key ON campaigns(create_key) WHERE create_key IS NOT NULL;
`,
},
```

`src/lib/review/version.ts`:

```ts
// 3: questions never presuppose an unconfirmed step (stored and hint questions guarded at read time; generated questions
//    only from confirmed steps); routing-instruction wording from src/lib/callprep.ts; brief scripts and next steps
//    rebuilt through the guarded path (docs/pilot/IMPLEMENTATION_PLAN.md decisions 6–7). Bump once for this pass.
export const CREDIBILITY_RULES_VERSION = 3;
```

Test `tests/db-migration-4.test.ts` (temp DB only): migration 4 applies on a fresh DB and on a DB migrated to 3; the
column exists; two campaigns with NULL keys coexist; a duplicate non-NULL key throws; re-running migrate is a no-op.

#### B9. Routes

| Method & path | Request | Response | Errors | Owner |
|---|---|---|---|---|
| GET `/api/calls/start` | — | `CallsStartView` | none (500 only on a bug). Read-only: no writes, no block start. | BE-PLUMBING |
| GET `/api/campaigns/add-preview?ids=<comma list>&from=<searchId>` | ids: 1–200 facility ids; from optional | `AddPreview` | 400 `validation` (no ids, > 200 ids, empty id). Unknown ids go to `plan.unknown`, never 404. Unknown `from` → `fromSearch: null`. Read-only GET so pilot captures stay view-only. | BE-PLUMBING |
| POST `/api/campaigns` | `CreateCampaignRequest` | without `facilityIds`: `CampaignView` 201 (unchanged). With `facilityIds`: `CreateCampaignWithMembersResponse`: 201 `created: true`, or 200 `created: false` when `requestKey` was already used (returns that campaign's current state with the original `added`, `alreadyPresent`, `held`, `mapped` and `plan` from its first `add_members` audit row, which the create transaction writes; nothing new is created). | 400 `validation` (name 1–80 after whitespace collapse, facilityIds 1–200, requestKey `^[A-Za-z0-9_-]{8,100}$`); 409 `nothing_to_add` with `details: AddPlan` when `willAdd === 0` (no campaign row is created and the key is not consumed). Create + plan + add run in ONE `db.transaction`; the plan is recomputed inside it (the preview is never trusted). Duplicate names stay allowed. | BE-PLUMBING |
| POST `/api/campaigns/[id]/members` | `AddMembersRequest` (unchanged) | `AddMembersResponse` + `alreadyPresentFacilityIds`, `plan` | unchanged | BE-PLUMBING |
| POST `/api/discover` | `DiscoverRequest` + `editedFromSearchId?` | `StartedRun` 202 (unchanged) | 400 `validation` when `editedFromSearchId` names no saved search. Always creates a NEW run and saved search; never calls retry; the original search, its results and history are untouched. | BE-PLUMBING |
| GET `/api/searches/[id]` | — | `SavedSearchView` + `editDraft`, result fields above | unchanged | BE-PLUMBING |
| GET `/api/searches` | — | `SavedSearchSummary[]` + `editedFromSearchId`, `editedFromName` | unchanged | BE-PLUMBING |
| GET `/api/briefs/[id]` | — | `BriefView` + `role`, `callPrep`, `BriefDerivedSearch` fields, `EvidenceView.kind` | unchanged | BE-PLUMBING |
| GET `/api/facilities/[id]?searchId=<id>` | optional `searchId` (the search the rep came from; picks the fit) | `FacilityDetail` + `callPrep`, `typeConfirmed`, `typeBasis`, `tags[].acceptance`, `EvidenceView.kind`, `MatchReasonView.fit` | unchanged | BE-PLUMBING |
| GET `/api/queue`, POST `/api/queue/block` etc. | unchanged | `QueueItem.callPrep` | unchanged | BE-PLUMBING |
| GET `/api/campaigns` | — | `CampaignSummary.dueCallbackCount` | unchanged | BE-PLUMBING |
| GET `/api/workspace` | — | `WorkspaceView.territory` | unchanged | BE-PLUMBING |
| GET `/api/handoffs*`, CSV | — | `HandoffFields.nextStep`, `researchToVerify`; CSV appends two columns at the END ("Agreed next step", "Unverified from research") | unchanged | BE-PLUMBING |

#### B10. URL contracts

| URL | Meaning | Producer → consumer |
|---|---|---|
| `/research#find-similar` | Find similar plants form (exists). Focus its first input on load. | UI-RESEARCH |
| `/research#research-company` | Research a company form (new id). Focus its first input on load. | UI-RESEARCH ← UI-CALLS |
| `/research?reference=<briefId>#find-similar` | Find similar with the reference preselected. | UI-RESEARCH ← UI-BRIEF |
| `/research?edit=<searchId>#find-similar` | Edit this search: form prefilled from `editDraft` (query, reference, editable name), territory read-only with a note when the active territory differs; nothing is posted before submit; submit = POST `/api/discover` with `editedFromSearchId`, then navigate to the new search. | UI-RESEARCH ← research rows, search page, brief, Calls |
| `/research/searches/<id>#needs-review` | Held list section (exists). Opens and focuses its heading. | all |
| `/research/searches/<id>#sources-needing-name` | The "Sources needing a business name" sub-group inside needs-review. | UI-RESEARCH |
| `/research/searches/<id>#edit-search` | Zero-result recovery block: why it's empty, `Edit this search` link (→ edit form), and "See what was removed". | UI-RESEARCH ← research rows |
| `/research/searches/<id>#removed-by-validation` | Removed group (exists). | all |
| `/research/searches/<id>?from=calls` | Back link reads "← Calls" (href `/calls`) instead of "← Research". | UI-RESEARCH ← UI-CALLS |
| `/campaigns/<id>?f=<canonicalFacilityId>` | That facility's queue entry (CallWorkbench already reads `?f=`). "Open call queue", "Already in … · Open in queue", "In <campaign>" links. | UI-CALLS, UI-RESEARCH, UI-BRIEF |
| `/facilities/<id>?from=search:<searchId>` | Facility opened from a match list (exists); passes `searchId` to the fit and `fromSearchId` to the picker. | UI-BRIEF |
| `/research/briefs/<id>#local-matches`, `#reference-contact`, `#call-prep` | Brief sections. | UI-BRIEF |
| `#src-<hash>`, `#ex-<evidenceId>`, `#claim-<n>` | Evidence anchors from `sources.ts`. A claim attribution opens the source, focuses the excerpt, and the excerpt offers "Back to <claim>". Browser Back also returns. | UI-BRIEF (UI-RESEARCH reuses in Evidence & details) |
| `/workflow#<chapter>?from=…` | Contextual help and return (exists, keep). | UI-GUIDE |

Hash handling uses `useHashTarget` / `openHashTarget` from `src/components/ui/hashTarget.ts` (B12).

Calls scoped to a campaign (`/campaigns/<id>`, or the Calls scope select) is unchanged. UC1's "Resume N callbacks
due" links to `/campaigns/<id>` of the campaign with the most due callbacks (`dueByCampaign` minus the scoped campaign,
first entry; N = its count); when another campaign also has due callbacks, a secondary "All due callbacks" links to
unscoped `/calls`, which lists every due callback first.

#### B11. Data hooks for tests and QA scripts

Keep every existing `data-*` hook unless the task says otherwise. Selectors in scripts use these, not visual text.

| Hook | Where |
|---|---|
| `data-empty-state` (root) + `data-state="<state>"` | every page-level `EmptyState` |
| `data-field="calls-start"`, `data-action="calls-start-primary"`, `data-field="calls-start-source" data-search-id`, `data-action="resume-callbacks" data-campaign-id` | Calls / Campaigns empty |
| `data-field="callbacks-due"` (Campaigns list cell/pill), `data-field="upcoming-callback"` (upcoming row: person, referrer, time, zone) | Campaigns list, members, Calls queue |
| `data-field="match-action"`, `data-field="match-secondary"`, `data-field="shared-provenance"`, `data-field="research-shortcuts"` | Research home |
| `data-field="match-counts"`, `data-field="help-row"`, `data-field="filters-toggle"` | Match list header |
| `data-field="fit"`, `data-field="route-line"`, `data-field="route-age"`, `data-field="ask-for"`, `data-action="evidence-details"`, `data-field="packing-caveat"` (on the visible fit line, beside `fit`; repeated inside details beside the opener), `data-field="needs-number"` (route cell of an eligible row with no phone route), `data-field="match-kind"` | Match rows |
| `data-field="held-named"`, `data-field="held-sources"` (section id `sources-needing-name`), `data-field="missing-fact"`, `data-field="verify-question"` | Held rows |
| `data-field="selection-bar"`, `data-action="selection-toggle"`, `data-field="selection-panel"` (replaces `data-field="will-add"`; holds names, Review, Clear, hidden note) | Selection bar |
| `data-field="edit-search"` (link), `id="edit-search"` (block) | Zero-result search |
| `data-field="campaign-dialog"`, `data-field="campaign-name"`, `data-action="create-campaign"`, `data-field="add-preview"`, `data-action="add-to-campaign" data-campaign-id`, `data-field="already-in"`, `data-action="open-queue"` | AddToCampaign |
| `data-field="identity-line"`, `data-field="local-matches"`, `data-action="view-matches"` (keep), `data-field="reference-contact"` | Brief |
| `data-prep="fact"`, `data-prep="number"`, `data-prep="route-line"`, `data-prep="say"` (keep), `data-prep="question"`, `data-prep="caveat"`, `data-field="verify-identity"`, `data-field="call-prep"` (the block root, white surface) | CallPrepBlock (facility, local brief, reference contact) |
| `data-field="source-row"`, `data-field="excerpt"` (id `ex-…`), `data-field="claim-attribution"`, `data-field="back-to-claim"`, `data-field="research-notes"` | Evidence |
| `data-field="owner"`, `data-field="next-step"`, `data-field="research-to-verify"` | Handoff summary/editor |
| `data-field="counting-definition"` | Metrics |

#### B12. Tokens and shared UI (wave 0)

`src/app/globals.css` `:root` additions (decision 10). Keep existing tokens; add:

```css
--fs-title: 28px;   /* 26px at <=720 */
--fs-section: 20px;
--fs-body: 16px;
--fs-meta: 14px;
--fs-tag: 13px;      /* pills, tags, quiet labels; nothing smaller */
--lh-say: 1.6;       /* opener callout */
--measure: 35em;     /* prose, ~60–70 characters */
--space-xs: 4px;     /* name → location */
--space-sm: 8px;
--space-md: 12px;    /* related facts */
--pad-row: 16px;     /* 20px at >=1100 */
--space-task: 32px;  /* between sections; 28px at <=720 (was 24) */
--icon: 16px;
--icon-lg: 18px;
--uncertain: var(--warn);
--uncertain-bg: var(--warn-bg);
```

Rules: `h1 { font-size: var(--fs-title) }`; `h2 { font-size: var(--fs-section) }`; `.prose` and notice/lead text
`max-width: var(--measure)`; `.pill`, `.xsmall` 13px; `.btn` weight 500, `.btn-primary` 600.

New utility classes (global, documented in a comment block):
- `.grid-list` (container, `grid-template-columns: var(--cols)`), `.grid-list > .grid-row` (`grid-column: 1 / -1;
  display: grid; grid-template-columns: subgrid`), with an `@supports not (grid-template-columns: subgrid)` fallback
  that repeats `var(--cols)`; stacked at ≤720.
- `.meta` (14px, `--text-2`), `.tag` (13px plain secondary label, no border: the match-kind label).
- `.uncertain` (amber text, 16px icon, optional `.uncertain--tint` background). Never color-only.
- `.text-button` (small underlined text button, 44px touch target at ≤720).
- `.btn-danger` (outline, `--bad` text and icon).
- `.illus` (illustration frame: 1px dashed `--border-control`, 14px base text, `pointer-events: none`); inside it
  `.btn` and `.btn-primary` render unfilled (accent border and text); `.illus-target` rings the taught control (2px
  dashed `--accent`, 3px offset) with a small step marker.
- `.say` (opener callout: `--ref-bg`, `line-height: var(--lh-say)`, `max-width: var(--measure)`, question on its own line).
  `.say` is the ONLY pale-peach (`--ref-bg`) surface in call prep: the call-prep block around it (`CallPrepBlock`,
  Calls' prep area, the brief's call prep) is a white `--surface` panel, so the one item deserving attention stands
  out (design prompt). Focused excerpts are the only other `--ref-bg` use.
- `[data-focused="true"]` and `:target` on excerpts: `--ref-bg` background + visible outline.
- `.empty` page composition: start-aligned at the h1's x, no border or panel, `margin-top: var(--space-task)`.

Selection-bar styles are not shared (only the match list has one; the guide illustrates it with `.illus`).

`src/components/ui/index.tsx`:

```tsx
/** Page-level empty state (decision 12): heading, at most one sentence, the action row. Start-aligned with the h1.
 *  Without `title` it renders the legacy panel (old callers keep working). Root has data-empty-state. */
export function EmptyState(p: {
  title?: ReactNode;
  children?: ReactNode;      // the sentence (page) or legacy body (panel)
  action?: ReactNode;        // one primary at most
  secondary?: ReactNode;     // secondary links row
  icon?: LucideIcon;         // only when it identifies the state
  headingLevel?: 2 | 3;      // default 2
  state?: string;            // → data-state
}): JSX.Element;

/** Amber uncertainty with a visible text label ("Packing method unconfirmed", "Site unverified", "Page date unknown"). */
export function Uncertain(p: { children: ReactNode; title?: string; tint?: boolean }): JSX.Element;

/** Plain metadata (icon + "Live research · Nov 19, 2026"), no pill. Fixture keeps the warn pill. Same props as today. */
export function ProvenanceBadge(p: { provenance: Provenance; date?: string | null; demo?: boolean }): JSX.Element;
/** Published / rep-confirmed as plain text; hypothesis → <Uncertain>Unconfirmed</Uncertain>. Same props as today. */
export function EvidenceBadge(p: { status: EvidenceStatus }): JSX.Element;
```

`src/components/ui/icons.ts`: `ICON = 16`, `ICON_LG = 18`, and `Icons = { site: MapPin, route: Phone, evidence:
FileText, expand: ChevronDown, external: ExternalLink, back: ArrowLeft, loading: LoaderCircle, logOutcome:
ClipboardPen, brief: BookOpenText, uncertain: CircleHelp, example: Image }` (lucide). One cue per action: text links
keep the underline only; chevrons only on disclosures.

`src/components/ui/hashTarget.ts`:

```ts
/** Open ancestor <details> (and the target if it is one), scroll it below the sticky header, focus its heading or the
 *  element (tabIndex -1), set data-focused="true" until blur. Returns false when the id is not in the DOM. */
export function openHashTarget(id: string, opts?: { focus?: boolean; block?: ScrollLogicalPosition }): boolean;
/** Calls openHashTarget(location.hash) once `ready` is true and on every hashchange. `skip` true (e.g. a pending
 *  sessionStorage scroll restore) suppresses the first run. */
export function useHashTarget(ready: boolean, opts?: { skip?: boolean }): void;
```

Optional prop declarations wave 0 adds (types only; the owner implements them in wave 1; absent = today's behavior):
- `AddToCampaignProps` (`src/components/campaigns/AddToCampaign.tsx`): `suggestedName?: string | null`;
  `subject?: { name: string; place: string | null; note: string | null } | null` (names the facility and city in the
  picker title, e.g. a reference site); `trigger?: "button" | "compact"` (compact = the selection bar's button).
- `src/components/research/Evidence.tsx`: `GroupedEvidence` gains `collapsedSources?: boolean` (source-index mode) and
  `frontPageIds?: ReadonlySet<string>`; `ClaimSource` / `CitedLine` gain `attribution?: "full" | "short"` and
  `claimId?: number`.

#### B13. `facilityTypeConfirmation` (wave 0 writes it in `src/lib/review/content.ts`; BE-CONTENT owns it in wave 1; signature frozen)

```ts
/**
 * The facility type rule, moved out of buildBrief (brief.ts:740-743, today inline and unexported) so the brief (BC2)
 * and the facility read model (BP3) use one rule instead of two copies.
 *   typeVerified  = facility exists AND type !== "unconfirmed" AND isVerified(facility_type_status) AND
 *                   (no verified facility_type evidence for that type OR some of it is accepted by `judge`)   // the brief's rule, unchanged
 *   typeConfirmed = typeVerified AND identity not unresolved (no open identity hold / review_status !== "needs_review")
 *   typeBasis     = "identity_unresolved" (identity hold) | "rep" (type set or confirmed by the rep) |
 *                   "accepted" (accepted type evidence) | "weak_only" (only weak/rejected evidence) | null (no facility / unconfirmed type)
 */
export function facilityTypeConfirmation(db: DB, facilityId: string, judge?: EvidenceJudge): {
  typeVerified: boolean;
  typeConfirmed: boolean;
  typeBasis: "accepted" | "weak_only" | "identity_unresolved" | "rep" | null;
};
```

Wave-0 test `tests/facility-type-confirmation.test.ts` (temp DB, invented names): accepted type evidence → confirmed
"accepted"; only weak evidence → `typeVerified false`, "weak_only"; directory-like identity hold → `typeConfirmed
false`, "identity_unresolved"; no type evidence + verified status → `typeVerified true`.

### C. Task lists

Each task: **items** (assessment IDs, area: requirement), **do**, **accept** (the check that proves it), **tests**
(add / update). Overrides of an assessment's proposal are marked.

---

#### FOUNDATION (wave 0)

**F1. API contract.** Items: C1–C29 API needs, K2/K18/K20/K21 (Calls/Campaigns: start view, preview, create), R10/R14/R15/R19/R20 (Research: edit, fit, route, held), B2/B7/B15–B18/B22/B23 (Brief/Facility: derived searches, publisher, call prep). Do: write B1 exactly, then add the empty `// <wave1:BE-PLUMBING>` … `// </wave1:BE-PLUMBING>` block at the end of the file (rule 7). Accept: `npm run typecheck` clean; no existing field changed except `BriefView.derivedSearches` (now `BriefDerivedSearch[]`, structurally compatible) and `DiscoverRequest` (intersection, compatible).

**F2. Domain types.** Items: C21 (edit lineage), K41/K42 (Handoffs: nextStep, unverified workflow), K26 (Campaigns: one 80-char limit), C3 (Content: unconfirmedNote). Do: B2, plus empty `// <wave1:BE-CONTENT>` and `// <wave1:BE-PLUMBING>` blocks at the end of `types.ts` (rule 7). Update `HANDOFF_FIELD_LABELS`. Make `campaigns.ts` import and re-export `CAMPAIGN_NAME_MAX` from `types.ts` (delete its local constant). Accept: typecheck; `tests/ui-handoff.test.ts` "every key in HANDOFF_GROUPS" — if it fails because the new keys are not grouped yet, add the two keys to the expected list in that test with a `// UI-CALLS adds the groups (K41/K42)` note.

**F3. Vocabulary.** Items: R2, K2, K17, B1, B3, B28, R20, R24, V31, K40 and every label in decision 2. Do: B3, including the empty wave-1 blocks. Accept: new `tests/vocabulary-pilot.test.ts` covers every builder in the `researchMatchAction` table, plurals (1/2), `callsShortcutLabel(2, "X plants") === "Review 2 eligible in X plants"`, `identityLine` for outside + reference ("Reference site · …"), outside + not a reference (no "Reference site", ends "· Outside territory"), unverified and inside, `routeAgeLabel` (13 months → "Number dated YYYY", 6 months → null, null → null), `territoryNameOr(null) === "the territory"`, `inTerritoryPhrase` article cases ("North Shore waterfront" → "in the North Shore waterfront", "Reno" → "in Reno", "The Valley" → "in The Valley", null → "in the territory"), the shared labels (`SEE_WHAT_WAS_REMOVED`, `ASK_FIRST`, `NEEDS_A_NUMBER`, `UNDATED`), and a scan asserting the file contains no "East Bay", "Nick" or seed-company name (scrub the comment at `vocabulary.ts:277`, rule 4).

**F4. `questions.ts`.** Items: C1 (Content: questions never presuppose unconfirmed steps). Do: B4, working implementation, including `chooseQuestion` (copy `STEP_EQUIV` from `matching.ts`; BE-CONTENT switches `matching.ts` to import it; import `isPluralNoun` from `talktrack.ts`, which is pure). Accept: `tests/questions-presupposition.test.ts` as specified in B4, including the `chooseQuestion` order cases.

**F5. `callprep.ts`.** Items: C8, C9, C26 (Content: routing wording, fit line, document year only), R14/R15 (Matches: fit sentence, route line), B16 (Facility: Ask-for line). Do: B5, working, including `nextActionLine` (the one stored next-action format). Accept: `tests/callprep.test.ts` as in B5.

**F6. `sources.ts`.** Items: C6, C24, C25 (Content: question rows not excerpts; source index; readable excerpts), B9, B13, B14 (Brief: grouping, readable excerpt, research notes). Do: B6, working. Accept: `tests/sources.test.ts` as in B6.

**F7. Migration 4 + rules version 3.** Items: K20/C18 (Campaigns: double submission), C5 (Content: stored content rebuilt). Do: B8. Accept: `tests/db-migration-4.test.ts`; `tests/acceptance-data-persistence.test.ts` and `tests/review-revalidate.test.ts` still green (they are parametric on the version).

**F8. Tokens and utilities.** Items: V2 (titles 28 px, 26 at ≤720), V3, V4, V5 (globals part), V6, V7 (globals part), V8, V12 (utility), V13, V14 (`.btn-danger`), V23 (`.illus`), V10 (`.uncertain`). Do: B12 CSS. Remove nothing other owners still use. Accept: `tests/ui-settings-shell.test.ts` updated: h1 28px (26px at ≤720), `.prose` `max-width` equals `var(--measure)`, contrast table extended with metadata on `--surface-2`, `--ref-bg`, `--warn-bg` and link hover (V11); a comment on `--surface-3` forbids `--text-3` on it.

**F9. Shared UI components.** Items: V10 (Uncertain), V15 (ProvenanceBadge/EvidenceBadge plain metadata), V16 (icons.ts), V18/K14 (EmptyState composition), R11/B7 (hash-target helper). Items also: V1 (Inter + lucide outline icons — verify only). Do: B12 components. Legacy `EmptyState` callers keep the panel. Accept: full Vitest green; fix any test that pinned the old badge markup (keep visible words identical); one render test per component in new `tests/ui-shared.test.ts` (FOUNDATION writes it; no one edits it in wave 1; QA may fix it in wave 2 only through a handoff entry; FOUNDATION-2 owns it in wave 2.5). `tests/ui-shared.test.ts` also asserts V1 still holds: `src/app/layout.tsx` still imports `@fontsource-variable/inter` and `--font` in `globals.css` still starts with `"Inter Variable", Inter`, `icons.ts` imports only from `lucide-react`, and `package.json` lucide-react version is unchanged.

**F10. Prop declarations.** Items: K16, K25, B5 (picker naming), R17/B7/B8 (Evidence modes). Do: add the optional props in B12 to `AddToCampaign.tsx` and `Evidence.tsx` as no-ops. Accept: typecheck; no behavior change.

**F11. Docs and handoff file.** Do: add one line under decision 6 in `docs/audit/IMPLEMENTATION_PLAN.md`: "Type sizes and measure superseded by docs/pilot/IMPLEMENTATION_PLAN.md decision 10 (28/26 px titles, 35em measure, 13 px tags)." Create `docs/pilot/HANDOFF.md` with one heading per owner, plus `## QA findings` and `## Pilot summary` (QA's). Accept: file exists.

**F12. Facility type rule.** Items: C23 (Content: typeConfirmed), B23 (no unqualified plant headline). Do: B13 in `src/lib/review/content.ts` (working; copy the rule from `brief.ts:740-743` without changing it; do not edit `brief.ts` — BC2 switches it). Accept: `tests/facility-type-confirmation.test.ts` as in B13.

**F exit:** `npm run typecheck`; `npm test` (PowerShell) fully green; `npm run build` succeeds. Handoff: list every
test you edited and why.

---

#### BE-CONTENT (wave 1)

**BC1. Guarded talk track.** Items: C1 (Content: use questions for uncertain steps; Firebrand acceptable question), C3 (part: World Pantry follow-up path). Do: in `buildTalkTrack`, use `operatingQuestion` only if `usableQuestion()` passes against the steps the caller passes as confirmed; otherwise use `packingQuestion()` (replace "Once the {p} come off the line, how do they get into shipping cases?"). Keep the case, kit and pallet branches only for confirmed steps. Apply the guard on the unverified-site follow-up path (talktrack.ts:95). Add `TalkTrack.unconfirmedNote` = `PACKING_UNCONFIRMED` when no confirmed packing step. Switch `matching.ts` to import `STEP_EQUIV` from `questions.ts`. Accept: no talk track names an unconfirmed step. Tests: update `tests/review-briefs.test.ts:62-86` (fallback → `packingQuestion`; keep "Once … are packed" as the positive control when case packing is confirmed); `discovery-claude-status` 281/579, `discovery-fixture` 181, `discovery-matching` 361 stay green (Bayline-like positive control).

**BC2. Brief scripts and next step.** Items: C3 (Content: no presupposition in brief scripts, open questions or next step), C10 (Content: rep name from SDR_NAME), B27 (server half). Do: in `buildBrief`: question = `chooseQuestion({ stored: stored facility questions newest-first, hint: hints.operatingQuestion, confirmed, product, channelTexts })` (B4: stored first, then the hint, then `packingQuestion`; overrides the earlier "hint first" order) where confirmed = verified + accepted, and pass that question to `buildTalkTrack` as its operating question; replace the inline `typeVerified` (brief.ts:740-743) with `facilityTypeConfirmation(db, facilityId, judge).typeVerified` (B13); pass `buildTalkTrack` only verified steps, formats and products; `handlingQuestion` only for a verified handling tag; for an unverified one emit one combined "Is {step} done at this site — and if so, by hand or on a machine?" and skip its separate siteStepQuestion; `switchboardOpener` = `receptionOpener(sdrName(), sitePhrase(...))` for verified sites (decision 6) so the brief, Calls and facility read the same words; expose `talkTrack.unconfirmedNote`. Accept: Mary's-like and Firebrand-like briefs have no unsupported presupposition; `expectGrammaticalQuestions` still passes. Tests: `tests/company-brief.test.ts:97,101`, `tests/review-briefs.test.ts:309` and openQuestions assertions, `:416-424` (SDR_NAME=Dana rebuild uses the current name), `:246` and `:63-67` (switchboard opener wording now from `receptionOpener`, C7).

**BC3. Content path fix.** Items: C4 (Content: fix corpus and batch-hint questions). Do: replace the question texts in `src/lib/saved/corpus.json` and `src/lib/batch/definitions.ts` with C4's list (Firebrand: "How do finished loaves get packed for wholesale orders today?"; Peerless unchanged). Do not edit or delete stored evidence (decision 7): the hash change reloads the corpus once and adds new question rows; the guard and newest-first rule pick them. In `load.ts`, new `question` rows carry no `sourceId` (README text is not a claim). Accept: every new corpus question passes `unsupportedPresuppositions(q, confirmed) == []` for its facility (assert in `tests/discovery-saved.test.ts`). Tests: `tests/discovery-saved.test.ts:84,147`, `tests/batch-bootstrap.test.ts` (definitions sync).

**BC4. Routing wording in stored text.** Items: C8 (Content: routing instruction next to the number). Do: `nextActionText` (`content.ts`) and `load.ts` `nextActionFor` produce their phone-route text with `nextActionLine(...)` (B5: routing instruction, then " · " + the date clause; no phone number; no-route text and the verify-site prefix unchanged). BP4's `discovery.ts` `nextActionFor` calls the same function, so all three writers agree. Accept: Firebrand-like next action is "Company line · Ask for the … bakery, then the production or packing manager · page date unknown, retrieved …". Tests: `tests/review-classify.test.ts:251` (`/^Facility switchboard \(510\) 555-0110 · page date unknown, retrieved … — ask for the packaging manager$/` → `/^Site switchboard · Ask for the packaging manager · page date unknown, retrieved …$/`; check the file for other next_action pins), `tests/review-contacts-routes.test.ts`, `tests/discovery-saved.test.ts` (`fire.nextAction` regex), `tests/review-route-retype.test.ts` if it pins wording.

**BC5. Rules-v3 rebuild and stored-script regression.** Items: C5 (Content: regression for previously saved scripts; rebuild decision), C10. Do: confirm `rebuildBriefs` + `revalidateSearchResults` rewrite brief `content_json` and `next_action` through BC1–BC4 when the stored version is < 3, preserving ids, evidence, rep corrections, memberships and history; audit `credibility_rebuild` with the previous content. New `tests/pilot-rebuild.test.ts` (temp DB): insert a brief whose `content_json.talkTrack` has "How are bagged loaves grouped into wholesale orders?" and an opener with an old rep name, with `settings.credibility_rules_version = 2` → `ensureWorkspace` rewrites it with a guarded question and the current `sdrName()`; brief id and evidence ids unchanged; the audit row exists; a second `revalidateWorkspace` returns total 0. Use `tests/helpers/acceptance-legacy.ts` read-only. The rebuild trigger and its `credibility_rebuild` audit live in `src/lib/review/revalidate.ts` and `src/lib/batch/bootstrap.ts` (both BE-CONTENT's this wave). Tests: `tests/review-revalidate.test.ts` (idempotency), `tests/review-revalidate-perf.test.ts` (budgets stay: full pass < 12 s, scoped < 1.2 s; BC1–BC5 add work to the rebuild path; the budgets are not loosened, so a miss means profiling and removing the cost).

**BC6. Rule tuning.** Items: C9 (Content: fit line rules), C26 (dates). Do: own `questions.ts` and `callprep.ts` for the wave; any rule fix found while doing BC1–BC5 goes there with a test. Exported signatures are frozen (including `chooseQuestion`, `nextActionLine` and B13's `facilityTypeConfirmation`). Accept: `tests/questions-presupposition.test.ts`, `tests/callprep.test.ts`, `tests/facility-type-confirmation.test.ts` green.

**BC7. Literals in owned files.** Items: C10 (rep name never a literal), C27 (territory from data). Do: the BE-CONTENT rows of the rule-4 scrub table: `company.ts:175,1035` `"Site selected by Nick."` → "Site selected by the rep." (new runs only; stored `statusReason` values stay, decision 7); `brief.ts:336` territory-name fallback `"East Bay waterfront"` → "the territory" (`territoryNameOr`-equivalent; `vocabulary.ts` is client code, so write the same words); scrub the comments listed. Accept: the E1 literal scans print nothing for `src/lib/talktrack.ts`, `src/lib/research/brief.ts`, `src/lib/research/company.ts`. Tests: `tests/company-brief.test.ts` and `tests/review-briefs.test.ts` if they pin the reason or fallback.

BE-CONTENT handoff to wave 2: the final opener and question strings for Firebrand-like and Mary's-like fixtures
(UI-GUIDE ch4 and `samples.ts` quote them), the list of acceptance-data assertions that changed wording, and the new
`next_action` format (BC4) with every test outside its files that pins the old "(510) … — ask for" form.

---

#### BE-PLUMBING (wave 1)

**BP1. `buildCallPrep`.** Items: C7 (Content: number, local time, routing instruction and opener at the top of facility call prep, consistent with Calls), C2 (Content: Calls opener only from supported facts, built live), C10, B16/B17/B18/B22 (server half: ask-for, opener, question caveat, verify question), K35 (Calls: same three cues). Do: B7 in new `src/lib/calls/prep.ts`. Move the queue's route/role selection (`roleContact`, `isSwitchboardRoute`, best-route pick) into it and have `queue.ts` call it. Rules: DNC → `opener: null`, `restriction.kind "dnc"`; Formic customer → `restriction "customer"`, routing through the owner; identity hold → `siteVerified false`, `verifyQuestion = identityQuestion(...)`, opener = `verifyOpener`, `question: null`, caveat "Identity unresolved"; dated route → caveat `routeAgeLabel(...)`; `whyThisSite` = the `fit` of the `searchId` result, else the first eligible match, else the site's what-happens claim through `fitLine`. Accept: Firebrand-like fixture → `whyThisSite.text` "Baking and mixing documented here in 2022.", `questionCaveat` "Packing method unconfirmed", `question` passes the guard, `routeLine` "Company line · Ask for the production or packing manager", opener built from `sdrName()`. The question comes from `chooseQuestion` (B4) with the inputs B4 defines; no other ordering. Seeds: add a Firebrand-like seed helper (invented names) to `tests/calls-fixtures.ts`, append-only (see the BE-PLUMBING ownership row); BP1 and BP12 use it.

**BP2. Queue wiring.** Items: C2, C28 (Content: personal opener area phrase from confirmed tags), K35. Do: `QueueItem.callPrep` for every item, built with `searchId` = the member's `addedFromSearch.id` (null when the member was added without a search, so the fit is the first eligible match, the same as the facility page opened without `?from`); for prospects `opener = callPrep.opener` and `followUpQuestions[0] = callPrep.question`; never reuse a stored brief opener or question verbatim (take only `whoKnowsTheWork.targetRoles[0]` and `siteVerified`/`verifyQuestion` from a brief); `storedQuestions()` returns all stored questions newest-first and the first usable wins; `personalOpener` keeps winning for callbacks and referrals, with its area phrase from confirmed tags only. Tests: update `tests/calls-queue.test.ts:162-212` (stored brief opener and question NOT used verbatim; opener carries the current `SDR_NAME`), `:219-231`, `tests/review-contact-names-queue.test.ts`; `tests/calls-save.test.ts` stays green unchanged (C28: one attempt per outcome, callback cues).

**BP3. Facility read model.** Items: C7, C23 (Content: unresolved identity, typeConfirmed), C6 (question rows), B15 (fit), B22, B23 (server half). Do: `FacilityDetail.callPrep = buildCallPrep(db, id, {now, searchId})` (GET `/api/facilities/[id]` accepts optional `?searchId=`; UI-BRIEF sends it from the page's `?from=search:<id>`); `facility.typeConfirmed`/`typeBasis` from `facilityTypeConfirmation(db, id, judge)` (B13, written in wave 0; never reimplemented); `tags[].acceptance` from `tagStrength()`; mark `field === "question"` evidence `kind: "research_note"`; `MatchReasonView.fit` via `fitLine`. Accept: directory-like record → `typeConfirmed false`, `typeBasis "identity_unresolved"`, `callPrep.siteVerified false`. Tests: `tests/calls-facility.test.ts` (shape), new assertions in `tests/pilot-callprep-paths.test.ts` (BP12).

**BP4. Saved-search read model.** Items: C1 (part: `openingQuestionFor` guarded), C8 (row route line, route age), C9 (fit), C22 (held fields), R14, R15, R18, R19, R20 (server halves), K19 (row campaigns). Do in `discovery.ts`: `openingQuestionFor` = `chooseQuestion({ stored, hint: this search's operatingQuestion, confirmed, product, channelTexts })` (B4 order: stored first, then the hint, then `packingQuestion`; overrides the earlier "hint first" order) for verified sites, `identityQuestion` for identity holds; `nextActionFor` uses `nextActionLine` (B5, same format as BC4); per result add `fit` (eligible rows only), `routeLine` (with a phone route: `routingInstruction(…, "row")`; an eligible row with no phone route: "Ask for {askFor.text}", which UR6 shows under `NEEDS_A_NUMBER`), `askForKind`, `bestRoute.dates`/`datedAt` (document date only), `campaigns`; for held rows `heldGroup` (`NEEDS_NAME_CODES` → `needs_business_name`, whether or not a suggested name exists), `missingFact` and `verifyQuestion` per C22's table (suggested name only inside the question: "Is this Fortune Cookie Factory at 221 7th St in Oakland?"), `identitySource`. `matchReasonsForFacility`: add `fit`, mark question rows `kind: "research_note"`. Accept: Firebrand-like row has no "bagged" in `openingQuestion`; directory-with-suggested-name row is `needs_business_name`. Tests: `tests/review-held-rows.test.ts`, `tests/discovery-review-fixes.test.ts`.

**BP5. Edit this search (server).** Items: C21 (Content: Edit restores query/reference/territory; new run on submit; history kept), R10 (server half). Overrides: no `criteriaHint` or `territoryId` on the request (R conflicts 9–10: the new run uses the rep's wording, the reference brief and the active territory). Do: `discover` schema accepts `editedFromSearchId` (must exist → else 400); store it in the run input; `SavedSearchView.editDraft` (null for saved_records); `SavedSearchSummary.editedFromSearchId`/`editedFromName`. Accept: new `tests/discover-edit.test.ts`: an edit creates a new run and saved search; the original row, its results, counts and run are unchanged; `editDraft` strips the " · from brief:" tail; GET never writes.

**BP6. Calls start read model.** Items: C11 (Content: connect empty Calls to eligible research), C12 (no double-counting), C13 (states), K2, K3, K4 (server halves), R27 (Research: what Calls needs; (b) `searchTopicName` is superseded by decision 2 — names verbatim). Do: refactor `read.searchCounts` to share a new `searchEligibleSets(db, ids): Map<searchId, Set<canonicalFacilityId>>` (same canonical mapping as `campaigns.ts`); new `src/lib/calls/start.ts` `getCallsStart(db, now): CallsStartView` scoped to `getActiveTerritory(db)`; ranking per B1; `dueByCampaign` (same due rule as `dueCallbacks`, grouped by campaign, count desc then name; the counts sum to `dueCallbacks`); `state`: `callbacks_due` if `dueCallbacks > 0`, else `eligible_research` if `distinctEligible > 0`, else `no_eligible` if any in-scope search exists, else `no_research`. New route GET `/api/calls/start`. Accept on the baseline-like fixture: sources = [the live snack search (2), the saved-records list (5)], `distinctEligible = 5` (shared facilities counted once). New `tests/calls-start.test.ts`: union not sum, linked duplicate counted once, out-of-territory never counted, ranking, provenance, `dueByCampaign` (two campaigns with 2 and 1 due → ordered 2, 1; sum = `dueCallbacks`), read-only (row counts of every table unchanged after the call).

**BP7. Campaign plan, preview, atomic create.** Items: C15–C19 (Content: reference site reported; suggested name; destination and count; atomic + idempotent; already-added), K11 (Calls: `dueCallbackCount`), K16–K21, K24–K26 (server halves). Overrides: suggested name is the stored search name verbatim (decision 3), not C16's stripped form; no new DNC or out-of-territory block (decision 3); idempotency uses the migration-4 `create_key`, not an audit-log lookup (C18 alternative). Do: split `addMembers` into `planAdd(db, campaignId | null, facilityIds, fromSearchId?)` (read-only; linked → canonical, held, already-member, duplicates; notes per `AddPlanNote`) and `applyPlan`; `addMembers` = plan + apply in a transaction and returns `plan`/`alreadyPresentFacilityIds`; GET `/api/campaigns/add-preview`; POST `/api/campaigns` create-with-members per B9 (insert campaign with `create_key`, re-plan inside the transaction, write the `add_members` audit row with `{added, alreadyPresent, held, mapped, plan}` in the same transaction, 409 `nothing_to_add` rolls back; a replayed key returns those original counts, B1/B9); `listCampaigns` adds `dueCallbackCount`. Accept: new `tests/campaigns-plan.test.ts`: preview counts equal commit counts for the same input; same `requestKey` twice → one campaign, second response `created: false`, status 200, and its `added`/`alreadyPresent`/`held` equal the first response's (not `added: 0, alreadyPresent: N`); all-held → 409 and no campaign row; linked pair adds one member; out-of-territory added with `outside_territory` note; DNC added with `do_not_contact` note (rule unchanged); two campaigns may share a name. Update `tests/campaigns-routes.test.ts:79-140`, `tests/campaigns-members.test.ts` (summary shape, `:88` duplicate names stay allowed).

**BP8. Brief read model.** Items: C14 (Content: reference vs local), B2/B3 (server half). Do: in `briefStore.ts`/the brief view: `role`; per derived search `removedCount`, `callableCount`, `territoryName` (snapshot), `connects` (reference's surviving product family label + up to 2 shared verified processes from `effectiveCriteria`), `editable`; `callPrep = buildCallPrep(db, brief.facilityId, {now})` (null without a facility); mark question evidence `kind: "research_note"`. Role never changes what can be added. Accept: Mary's-like fixture → `role "reference"`, derived search with `territoryName` from its snapshot, `callPrep.opener` built from `sdrName()`; an out-of-territory brief that seeds no search → not `"reference"`. Tests: brief route/shape assertions in the BP-owned tests; UI tests belong to UI-BRIEF.

**BP9. Handoff fields.** Items: C29 (Content: unverified workflow), K39 (optional "(company line)" after the phone), K41, K42, K43 (Handoffs: next step, unverified research, earlier call context). Do: `nextStep` from `meeting.notes`; `researchToVerify` = "Not confirmed on a call: " + the facility's (and canonical's) eligible results' shared workflow and unconfirmed items with scope and document year, minus rep- or call-confirmed items, using the same caveat source as `fitLine`/`packingCaveat`; `save.ts` passes the completed due follow-up's prior notes and referral into the draft notes ("Earlier: Nov 19 · Gatekeeper — …"), respecting the 4,000-character limit; CSV appends two columns at the end; `normalizeFields` fills "" for old drafts; owner blank stays blank (display shows `UNASSIGNED`). Tests: `tests/calls-handoffs.test.ts:47-147,177-195` + a new case for `researchToVerify` and `nextStep`.

**BP10. Workspace territory.** Items: C27 (Content: bind copy to the active territory). Do: `WorkspaceView.territory` from `getActiveTerritory`, in `workspaceView` (`src/lib/batch/views.ts`). Tests: `tests/batch-runs.test.ts` (workspace shape, additive).

**BP11. Source publisher.** Items: B7 (server half: attribution publisher), C24. Do: `read.sourceView()` sets `publisher = publisherOf(...)` (import from `src/lib/client/sources.ts`, read-only use). No schema change. Accept: a saved .gov packet title "X board packet — Company" → publisher "X board packet" — the `publisherOf` unit case lives in `tests/sources.test.ts` (FOUNDATION writes it in wave 0, F6; UI-BRIEF must keep it when extending that file), and BP11 asserts the read path (`getBriefView(...).evidence[].source.publisher`) in `tests/pilot-callprep-paths.test.ts`.

**BP12. Cross-path presupposition regression.** Items: C5 (path half), B27 (server half), B17 (facility = Calls). New `tests/pilot-callprep-paths.test.ts` (temp DB): a Firebrand-like facility with a stored `question` row "How are bagged loaves grouped into wholesale orders?" and bagging/case packing as hypothesis tags. Assert `unsupportedPresuppositions(text, accepted) == []` for `getSavedSearchView().results[].openingQuestion`, `computeQueue().items[].opener` and `followUpQuestions`, `getFacilityDetail().callPrep.{opener,question}`; and `getFacilityDetail().callPrep.opener === queueItem.opener`, `callPrep.question === queueItem.followUpQuestions[0]`, `callPrep.whyThisSite.text === searchRow.fit.text`. Also (one question everywhere, decision 6): `searchRow.openingQuestion === getFacilityDetail(id, {searchId}).callPrep.question`; `searchRow.routeLine === callPrep.routeLine`; the brief: `getBriefView(briefId).callPrep.opener` and `.question` equal the facility's `callPrep.opener` and `.question`; the brief's stored talk-track question (after the rules-v3 rebuild) equals `callPrep.question`; one facility in two searches: the queue item of a member added from search B has `whyThisSite` equal to `getFacilityDetail(id, {searchId: B}).callPrep.whyThisSite`, and a member added without a search equals the facility page opened with no `from`. Every stored `next_action` and search-row `nextAction` for the fixture matches `nextActionLine`'s format (no phone number).

**BP13. Literals in owned files.** Items: C27. Do: the BE-PLUMBING row of the rule-4 scrub table (`src/app/api/batch/launch/route.ts:3` comment). Accept: the E1 literal scans print nothing under `src/app/api` and `src/lib/calls`.

BE-PLUMBING handoff to wave 2: the e2e-api cases to add (B9 routes), expected baseline values (CallsStart sources,
`dueByCampaign`, Firebrand call prep strings), the CSV header change for SETUP.md, and every test outside its files
that pins the old next-action or opener wording.

---

#### UI-RESEARCH (wave 1)

**UR1. Research home.** Items: R1 (intro sentence bound to territory; no "East Bay"), R2 (row action variants), R3 (shared provenance line), R4 (Find plants / Research a company shortcuts), R5 (phone rows), R6 (history rows), R7 (blocked → open brief), R11 (part: review-only href), K6 (anchor `#research-company`), C27 (UI half). Do: refNote `Use a reference company to find similar plants ${inTerritoryPhrase(name)}.`; column header "Matches"; caption and sr-only context without geography; DiscoverTool placeholder without geography; search page `generateMetadata` from the search name (fallback "Matches · SDR Workbench"); cells via `researchMatchAction` + `matchActionHref` (B3 table); `sharedProvenance(rows)` → one `ALL_BRIEFS_AND_SEARCHES · <provenance · date>` line when every finished cell shares provenance and workspace-zone day, else per cell; header `<nav aria-label="Start new research">` with `FIND_PLANTS` and `RESEARCH_A_COMPANY` links (secondary, not filled; scroll + focus first input; 44px targets at ≤720); phone rows: company · city on line 1, actions on line 2, no cell labels, ≤ ~110px; history: name · count · date (provenance prefix only when not live), status pill only for non-succeeded, query in a closed `<details>`. The territory name is the active one, `WorkspaceView.territory.name` (B3 source table). Accept: no "East Bay" literal in owned files; at 390×844 both shortcuts in the first view. Tests: `tests/ui-research-rows.test.ts:130,243-280` (+ `sharedProvenance` cases), `tests/ui-research-lists.test.ts:148-152,162-189,199-228`, `tests/ui-research-layout.test.ts:628-667` (add shortcut-in-first-view at 390×844). Tests I break (handoff for QA8): `tests/ui-daily-dates.test.ts:70` (UI-CALLS's file; R3/R6 history-row and provenance wording).

**UR2. Edit this search.** Items: R10 (Research: Edit this search), B3 (target), K7 (target), C21 (UI half). Overrides R10's on-page disclosure: per decision 8 the form is the Research page's Find similar form. Do: `ResearchTools` reads `?edit=<id>` (load `GET /api/searches/<id>` → `editDraft`) and `?reference=<briefId>`; prefill query, reference and name (editable); show the territory read-only with a note when `editDraft.territoryId` ≠ active ("This search used X; a new run searches Y"); say in one line that the run uses the rep's wording plus the reference brief; submit posts `editedFromSearchId`; nothing is posted before submit. On the search page, a zero-result succeeded run renders `<section id="edit-search">` first: the reason line, `EDIT_THIS_SEARCH` link → `matchActionHref(id, "edit-form")`, then `SEE_WHAT_WAS_REMOVED`. History rows show "Edited from <name>" when `editedFromName` is set. Labels (UI-RESEARCH block): `editedFromLabel(name)` ("Edited from <name>"), `territoryDiffersNote(old, active)`, `EDIT_RUN_NOTE` (the one line about wording + reference brief). Accept: new `tests/ui-research-edit.test.ts` (render with a stubbed `editDraft`): query, reference and editable name prefilled; territory read-only with the differs note; no fetch other than GETs before submit; submit posts `editedFromSearchId` once and navigates to the new search; the original search still listed after submit. Tests: `tests/ui-research-rows-render.test.ts:267-286`.

**UR3. Match list header.** Items: R8 (order: title → counts and scope → toolbar → facilities; criteria and help together), R9 (glossary closed, one instance), R24 (eligible vs callable vs workflow), C20 (UI half; no `workflowFit` field is added: fit line + match kind carry it). Do: one scope line `{counts} · {territory} · Reference: {link} · {provenance as plain text}`; counts line adds `needNumberLabel(eligible − callable)` when > 0; one help row with "Match criteria" and "Match types" disclosure buttons (aria-expanded/aria-controls, panels open full width below) + the guide link; glossary closed by default, one `<dl id="match-kind-help">` kept in the DOM, plus `MATCH_DEFINITIONS`. Tests: `tests/ui-research-rows-render.test.ts:90-113`, `tests/ui-research-matches-fixes.test.ts:157-170`, `tests/ui-research-layout.test.ts:489-505`.

**UR4. Filters toolbar.** Items: R12. Do: search input always visible; at ≤720 a `filtersLabel(n)` toggle (`data-field="filters-toggle"`) + "Clear" when n > 0, panel `id="filter-panel"` (kind chips, route chips, Process, Clear filters); always open ≥721px; `activeFilterCount()` in `searchFilters.ts`; keep `role="group" aria-label="Filters"`. Tests: `tests/ui-research-filters.test.ts`.

**UR5. Shared grid.** Items: R13, V12 (match list). Do: `.grid-list` with `--cols` for checkbox · facility · fit · route · details; header labels "Facility · N", "Why it fits", "Contact route", blank; held and source-group rows on the same tracks. Accept: new regression in `tests/ui-research-layout.test.ts:400-445`: header label x == first-row cell x (±2px) at 1366.

**UR6. Match rows.** Items: R14 (fit sentence), R15 (route line + age; long basis/date line into details), R16 (mobile order; provenance line only when it differs; kind as quiet label; same-site note into details), R17 (`EVIDENCE_AND_DETAILS` text button; source index open at first level), R18 (packing caveat; no presupposition), R25 (TCHO product-only distinction kept), C8/C9 (UI half), V10 (qChip → `Uncertain`), K19 (row "In {campaign}" link → `/campaigns/<id>?f=<id>`). Do: fit = `r.fit?.text ?? old composition`; ScopeChip only for company or unverified scope; route cell: phone (bold, tabular) / `r.routeLine` / `routeAgeLabel(r.bestRoute?.datedAt)` in amber text; "Evidence & details" panel uses `GroupedEvidence collapsedSources` plus a "Contact route" block (basis, document date, retrieval date); when `r.fit?.caveat` is set, `PACKING_UNCONFIRMED` renders as `<Uncertain>` on the **visible fit line** (`data-field="packing-caveat"` right after `data-field="fit"`, outside any closed disclosure) and is repeated beside the opener inside Evidence & details; opener rendered verbatim. Eligible row with no phone route: the route cell shows `NEEDS_A_NUMBER` (`data-field="needs-number"`, amber text via `Uncertain`) with `r.routeLine` ("Ask for the production or packing manager", BP4) beneath, so the rep sees the role to request or the missing fact (usability item 3). Labels (UI-RESEARCH block): the route-cell and details headings you add ("Contact route", "Why it fits", "Facility · N" as `facilityColumnLabel(n)`). Accept: render regressions: a fixture with unconfirmed bagging shows no "bagged" opener and shows the caveat in the row's visible text with details closed; an eligible no-phone fixture row shows "Needs a number" and its ask-for. Tests: `tests/ui-research-rows-render.test.ts` (why text, route text, 143/166 Details), `tests/ui-research-rows.test.ts` (shortReasonText), `tests/ui-eligibility.test.ts:71-84`, fixture additions in `tests/ui-research-matches-fixtures.ts` (R shared need 11: weak-evidence named hold, map-page hold without suggested name, directory hold with one, dated route, product comparison, zero-result with removed rows, saved-provenance eligible row in a live search, eligible row with no phone route; invented names only). Tests I break (handoff for QA8): UI-BRIEF's `tests/ui-copy-repeats.test.ts`, `tests/ui-copy-repeats-dates.test.ts`, `tests/ui-copy-dedupe.test.ts:322`, `tests/ui-research-citations.test.ts:364` (R14–R17 row text, route line, details label) — list the exact lines and new expectations.

**UR7. Held rows and review-only runs.** Items: R11 (review-only → held list first), R19 (missing fact; named first), R20 (Sources needing a business name), R21 (identity rows never headlined as a plant), C22 (UI half). Do: when eligible = 0 and review > 0, render `#needs-review` right after the header with one line `NOTHING_ELIGIBLE_CONFIRM_FIRST` ("Nothing eligible yet — confirm these first"); named holds first (tag, `missingFact`, `ASK_FIRST` `verifyQuestion`, proposed kind, source link; full reasons in Evidence & details); then `<h3 id="sources-needing-name">SOURCES_NEEDING_NAME (N)</h3>` + `SOURCES_NEEDING_NAME_NOTE`, rows headlined by street + city (fallback `listingFallback(city)` "<city> listing"), `listedOnLabel(domain, title)` ("Listed on {domain}: “{title}”") with the source link, `ASK_FIRST` question, `NAME_THIS_BUSINESS` ("Name this business") → facility record; labels `NOTHING_ELIGIBLE_CONFIRM_FIRST`, `NAME_THIS_BUSINESS`, `listingFallback`, `listedOnLabel` and the identity-row strings below go in the UI-RESEARCH vocabulary block; no kind tag, no phone; identity rows: "Type stated on the page (business not identified)", "What the page lists" (unverified), "Verify who operates {address} before calling". Use `useHashTarget(dataReady, {skip: restorePending})`. Counts unchanged. Tests: `tests/ui-research-matches-fixes.test.ts:140-170`, `tests/ui-research-layout.test.ts:586-591`.

**UR8. Selection bar and picker hand-off.** Items: R22 (one compact bar; names, review, clear behind a disclosure; bottom inset), R23 (one restrained highlight; "Last opened" text cue), K28 (no will-add sentence), K16 (part: pass the stored name), K23 (selection kept on cancel). Do: one line `[selectedCountLabel(n) ▾ toggle] [· k hidden by filters · Show them] [Add to campaign]`; panel `data-field="selection-panel"` with names + Remove, Review, Clear selection; Escape closes and returns focus to the toggle; keep `useBarSpace` and safe-area padding; ≤ 64px + inset at 390. Pass `AddToCampaign` `facilityIds`, `fromSearchId={data.id}`, `suggestedName={data.name}`, `trigger="compact"`. Tests: `tests/ui-research-rows-render.test.ts:310-380`, `tests/ui-research-layout.test.ts:430-580`, `tests/ui-research-matches-fixes.test.ts:236-243`.

**UR9. Calls return.** Items: R27 (c). Do: `?from=calls` → "← Calls" back link. Search page stays mutation-free on load.

**UR10. First-view targets.** Items: R26. Do: strengthen `tests/ui-research-layout.test.ts:489-505`: 1366×768 two eligible rows with name, fit, route and role; 390×844 first row's name, fit and route.

**UR11. Tokens in owned CSS.** Items: V2 (remove local 24px h1 rules in `research.module.css` `.head`, `.searchHead h1`), V5 (12→13px, 13.5→14px), V7 (70ch/75ch/80ch prose → `var(--measure)`), V8 (`--pad-row`, `--space-xs`), V16 (Research cells: drop leading icons and trailing chevrons on text links; `Icons`/`ICON` sizes). Accept: the E1 type-size and icon-size scans print nothing for owned files.

**UR12. Literals in owned files.** Items: R1, C27. Do: the UI-RESEARCH row of the rule-4 scrub table (comments and the remaining code literals in `BatchTable.tsx` and `ResearchTools.tsx`, if UR1 left any). Accept: the E1 literal scans print nothing for `src/components/research/{BatchTable,batchRows,ResearchHome,ResearchTools,ResearchLists,SavedSearchView,searchFilters,matchFields,MatchRows,labels,StateIcon,useRunPoll,liveResearch}.*`, `research.module.css` and `src/app/research/**` outside `briefs/`.

UI-RESEARCH handoff: Guide table (at least: research.viewMatches → `eligibleLabel`, new needReview, reviewHeld,
zero/edit, shortcuts, matches.details → `EVIDENCE_AND_DETAILS`, filters toggle, selection toggle replacing
willAdd/reviewSelection, sourcesNeedingName, editSearch, seeWhatWasRemoved → `SEE_WHAT_WAS_REMOVED`, askFirst →
`ASK_FIRST`, nameThisBusiness, needsNumber → `NEEDS_A_NUMBER`, every UI-RESEARCH block export); scripts to fix (`research-to-call.mjs:82-124`, `sop.mjs:311,
408-452`, `capture.mjs:194,748`, `e2e-ui.mjs:144,289`); `Previews.tsx`/`researchState.ts` "East Bay matches" header.

---

#### UI-BRIEF (wave 1)

**UB1. Identity line.** Items: B1 (Brief: site, city and territory status near the title). Do: `identityLine({..., isReference: brief.role === "reference"})` under the h1 (`data-field="identity-line"`), before provenance (an out-of-territory brief that seeds no search reads "<site>, <City, ST> · Outside territory", never "Reference site"); remove territory and "Reference company" spans from the Site row. Overrides the Review's "Outside your territory": no "your" (decision 5). Tests: `tests/ui-research-brief-callprep.test.ts` (site row), `tests/ui-brief-layout-fixtures.ts`.

**UB2. Local matches lead.** Items: B2 (lead with local matches, counts and what connects them), B3 (zero eligible → review or edit), C14 (UI half). Do: `<section id="local-matches">` heading `LOCAL_MATCHES · {territoryName}`; per derived search: primary `localMatchesLabel(eligible, territoryName)` (accessible name adds the search name; `data-action="view-matches"`), `needReviewLabel` link to `#needs-review`, line "Matched on what the {siteDescriptor} makes and does: {connects}"; variants from `researchMatchAction`: held-only → `reviewHeldLabel` + `NONE_ELIGIBLE_YET` ("None eligible yet"); zero → `noEligiblePlantsLabel(k)` ("No eligible plants · K removed by validation") + `EDIT_THIS_SEARCH` (edit-form) + `SEE_WHAT_WAS_REMOVED`; the territory name is the derived search's snapshot `territoryName` (B3 source table); labels `NONE_ELIGIBLE_YET`, `noEligiblePlantsLabel`, `matchedOnLabel(descriptor, connects)` go in the UI-BRIEF vocabulary block; running/failed → status + "Open search"; no derived search → "Find similar plants" → `/research?reference=<briefId>#find-similar`. One filled button per page. Remove every "East Bay" literal; drop the duplicate "Saved searches from this brief" list. Tests: `tests/ui-research-brief-callprep.test.ts` (primary action regexes), `tests/ui-research-brief-layout.test.ts` (keyboard order, first-view).

**UB3. Contact the reference company.** Items: B4 (secondary labeled section), B5 (reference site deliberate in picker), K25 (brief side), C15 (UI half). Do: when `role === "reference"` (fallback `territoryStatus !== "inside"`): `<section id="reference-contact">` `CONTACT_REFERENCE` after Local matches, white surface, intro `referenceContactIntro(site)` ("{site} is outside the territory. Use this to learn from the reference company, not as a local prospect.", UI-BRIEF block), the call prep rendered by `CallPrepBlock` from `BriefView.callPrep` (the same strings as the facility page; the stored `talkTrack` rows only when `callPrep` is absent; keep `data-prep`), `AddToCampaign` secondary with `subject={{name, place: placeText(...), note: ADD_PLAN_NOTE_LABEL.reference_site}}`; header link "Contact the reference company" replaces "Jump to route and opener" on reference briefs; keep "How to read this brief" with `?from`. Overrides the prior acceptance rule for reference briefs only (decision 5). Tests: `tests/ui-research-brief-callprep.test.ts` (call-prep-first test now only for local targets), `tests/ui-research-brief-layout.test.ts` (reference first view = identity line + local-matches action). Tests I break (handoff for QA8): `tests/ui-campaigns-add.test.ts` (UI-CALLS's file; B5/K25 picker subject and title) — list lines and new expectations.

**UB4. Local target layout.** Items: B6 (ordinary calling path for in-territory briefs). Do: call prep first using the shared `CallPrepBlock` fed by `BriefView.callPrep` (fact + attribution → number + route line + time → Say → Confirm on the call → Site line); the stored `talkTrack` only when `callPrep` is absent. Fixture-only (no in-territory brief in the workspace): add a local-target brief (role `local_target`, with `callPrep`) to `tests/ui-brief-layout-fixtures.ts` and name that file in the handoff as the evidence. Tests: `tests/ui-research-brief-callprep.test.ts` (row order), `tests/ui-brief-facility-fixes.test.ts` (route clock).

**UB5. Evidence source index.** Items: B8 (one row per document; 9 rows, 0 excerpts open), B9 (sourceKey grouping), B10 (inside a source: supports, quote, caveat), B11 (document vs retrieval date; live vs saved), B12 (original URL, exact text), B13 (readable excerpts), B14 (research notes apart), C6/C24/C25 (UI half), R17 (collapsed mode for match rows). Do: rebuild `GroupedEvidence` on `sourceIndex()`: each source a closed `<details id="src-…">` whose summary is `displayTitle · publisher/domain · document date in words · n excerpts · provenance · Supports: …`; inside: per excerpt "Supports …", the quote (blockquote) or the readable description with its `EXCERPT_KIND_LABEL` and `SHOWN_WITHOUT_FORMATTING`, then scope chip and acceptance in words; source facts line `DOCUMENT_DATE` ": … · " `RETRIEVED` ": … (saved public record); re-read … (live research)"; `ORIGINAL` ": <url>" (labels `DOCUMENT_DATE` "Document date", `RETRIEVED` "Retrieved", `ORIGINAL` "Original" in the UI-BRIEF block; "undated" is the wave-0 `UNDATED`) (wrapped, `rel="noopener noreferrer nofollow"`, "(opens in new tab)"); `EXACT_SOURCE_TEXT` disclosure with the original as text; `NOT_USED_AS_SUPPORT (n)` group last; `RESEARCH_NOTES` list after sources; "Every evidence row (n)" kept for audit. Evidence count label stays "Evidence (N sources)". Target (Mary's at 1366×768): 9 rows, 0 quotations visible until a source opens, section under ~900px, 0 literal Markdown or `meta-og` in summaries. Tests: `tests/ui-research-brief-callprep.test.ts:272-286`, `tests/ui-research-brief-layout.test.ts:126-147`, `tests/ui-facility-detail.test.ts:305-320`, `tests/ui-research-brief.test.ts:166-178`, `tests/sources.test.ts` (extend; keep F6's publisher case). Tests I break (handoff for QA8): the match-row `GroupedEvidence` assertions in UI-RESEARCH's `tests/ui-research-rows-render.test.ts` and `tests/ui-research-layout.test.ts` (B8 source-index mode) — list lines and new expectations.

**UB6. Claim attribution and focus.** Items: B7 (concise linked attribution that focuses the exact excerpt and returns). Do: `ClaimSource attribution="short"` renders `claimAttribution(...)`; click opens the source (and the Evidence disclosure), focuses `#ex-…` via `openHashTarget`, marks it, shows "Back to {claim}" → `#claim-n`; uses `location.hash` so browser Back returns; title/aria carry both date kinds. Apply on the brief (site address, what we know, ownership, work steps) and the facility (header fact, address). Overrides the prior "every visible date carries its kind" rule for attributions only (decision 9). Tests: `tests/ui-research-citations.test.ts:458-545`, `tests/ui-copy-repeats-dates.test.ts`, keyboard test: attribution → excerpt focused → back to claim.

**UB7. Facility record.** Items: B15 (plant, city, one fact first; fit once; fetch `/api/facilities/<id>?searchId=<id>` when the page has `?from=search:<id>`), B16 (phone + Ask-for block), B17 (opener callout), B18 (packing caveat), B19 (no repeated fit), B20 (relabel note into Route details), B21 (caveats at the decision point; Site line), B22 (`VERIFY_IDENTITY` banner), B23 (no unqualified "Production plant · Published"; rename copy), B24 (overlaps: eligible match leads; "Removed from k searches by validation"), B25 (order; first-view targets), B27 (render regression), C7/C23 (UI half), K16/K19/K24 (picker: `fromSearchId` from `?from=search:`, `suggestedName` = match search name else facility name; "In {campaign}" → `/campaigns/<id>?f=<id>`). Do: new `src/components/facility/CallPrepBlock.tsx` rendering `CallPrepView` verbatim on a white `--surface` panel (`data-field="call-prep"`; NOT peach — only the `.say` callout inside uses `--ref-bg`, B12) (restriction line, `needs_number` shown as `NEEDS_A_NUMBER` + the ask-for → number + route type + time → `routingInstruction` → `.say` callout: opener, `ONCE_ROUTED` + question on its own line, `Uncertain` caveat; identity hold: `VERIFY_FIRST` + verifyQuestion; Scripts disclosure for follow-ups/voicemail); header: h1, place + territory, `whyThisSite.text` + short attribution + caveat; drop "CRM status unknown"/"New lead" from the header; drop the "Match reason" call-prep row; `MatchSummary` shows only what adds information; route re-type note, full citation, `ROUTE_TYPE_HELP` and retire/correct actions in a "Route details" disclosure in Contacts & routes; identity banner titled `VERIFY_IDENTITY` with the missing evidence first, then "Ask: …", then suggested name and actions; type shown as `TYPE_UNCONFIRMED (listing says … · weak evidence)` when `typeConfirmed === false`; Add to campaign not primary while no match is eligible, with "No eligible match yet: a source still has to show the work at this site."; rename confirmation "Name saved. The work at this site still needs a source before it counts as a match."; jump link "Jump to number and opener" only below 1100px when needed; the header identity uses `identityLine({..., isReference: false})`. Labels (UI-BRIEF block): `JUMP_TO_NUMBER` ("Jump to number and opener"), `ROUTE_DETAILS` ("Route details"), `removedFromSearchesLabel(k)` ("Removed from k searches by validation"), `NO_ELIGIBLE_MATCH_YET`, `NAME_SAVED_NOTE`, `typeUnconfirmedText(listing, strength)`. Fallback when `callPrep` is absent: today's rendering. Accept: 1366×768 number, route line and question above y=768; 390×844 name, fact and number above y=844. Tests: `tests/ui-facility-detail.test.ts` (139-160, 184-190, 225-320, 391-433, 466), `tests/ui-facility-layout.test.ts` (all sizes), `tests/ui-brief-facility-fixes.test.ts:116-280`, `tests/ui-copy-dedupe.test.ts:226-236`, plus a render test with a fixture whose stored question presupposes bagging: brief call prep, Scripts disclosure and facility Say callout show only the guarded strings.

**UB8. Tokens in owned CSS and buttons.** Items: V2 (remove local h1 sizes in `brief.module.css`, `facility.module.css`), V5, V7, V8, V14 (retire `.btn-dark` in ContactForm/ContactsRoutes/EnrichPanel/FacilityParts/ReviewBanner: sole commit → `.btn-primary`, others `.btn`, Mark do not contact / Retire → `.btn-danger`; one primary per view), V10 (Uncertain in FacilityParts/BriefView), V16 (icons on brief, facility and evidence via `Icons`/`ICON`: `MapPinned` → `MapPin`; drop the external icon and the chevron on attribution links — the underline is the one cue). Accept: the E1 type-size and icon-size scans print nothing for owned files. Tests: `tests/ui-facility-detail.test.ts:289,407,466`, `tests/ui-brief-facility-fixes.test.ts:220-243`, `tests/ui-research-brief-callprep.test.ts` btn-primary counts.

**UB9. Pass-condition checks.** Items: B26. Do: browser checks on fixtures at 1366×768, 840×900, 390×844: reference brief identity line (city + "Outside territory") and the primary local-matches control in the first view, its href is the derived search; Firebrand-like facility: header fact with the year, "Company line" next to the number, routed question in the first view at 1366; evidence: claim → excerpt → back with the keyboard; a shared source, an "undated" source and a company-wide claim; call-prep surface: the `data-field="call-prep"` block's computed background is `--surface` (white) and only `[data-prep="say"]` has the `--ref-bg` background (facility, local brief, reference contact). Tests: `tests/ui-research-brief-layout.test.ts`, `tests/ui-facility-layout.test.ts`.

**UB10. Literals in owned files.** Items: C10, C27. Do: the UI-BRIEF row of the rule-4 scrub table. Accept: the E1 literal scans print nothing for `src/components/facility/**`, `src/components/research/{BriefView,briefContent,Evidence}.*` and `src/app/{research/briefs,facilities}/**`.

UI-BRIEF handoff: Guide table (brief.viewMatches pattern via `localMatchesLabel`, brief.referenceContact, brief.jump
change, facility.nextAction/why/needsReview → verifyIdentity, facility.alsoMatched, routeDetails, onceRouted,
jumpToNumber, every UI-BRIEF block export); B28 label list; scripts (`sop.mjs:375-400`, `e2e-ui.mjs:201-208`,
`capture.mjs:34,304,978`); the "only fixture-verified" list (B6 local brief, evidence: the local-target brief in
`tests/ui-brief-layout-fixtures.ts`).

---

#### UI-CALLS (wave 1)

**UC1. Calls start (empty Calls).** Items: K1 (one empty state), K2 (named shortcut), K3 (no double count in copy), K4 (provenance visible), K5 (other lists, Find other plants), K6 (no research → scoped search), K7 (no eligible → review or edit), K8 (empty campaign), K9 (finished queue → another campaign), K10 (empty filter — already done, keep inside the composition), K11 (callbacks due → resume), K12 (never adds or dials), K13 (hide zero-count filters and scope select when there is nothing), C11/C13 (UI half). Do: new `src/components/calls/CallsStart.tsx`, rendered once spanning the grid when the queue is entirely empty (no items, no excluded summary, no future callbacks, no held due callback); nothing renders until `/api/campaigns` resolves; `GET /api/calls/start` is fetched only for this state. Order of cases (decision 4: callbacks first): (1) callbacks due elsewhere: Calls is scoped to a campaign whose queue is empty or finished, and `dueByCampaign` minus that campaign is non-empty → primary `resumeCallbacksLabel(n)` ("Resume N callbacks due", N = the first entry's count) → `/campaigns/<id>` of the campaign with the most due (`data-action="resume-callbacks" data-campaign-id`), plus secondary `ALL_DUE_CALLBACKS` ("All due callbacks") → unscoped `/calls` when another campaign also has due callbacks (B10). Unscoped Calls never needs this case: due callbacks of active members are queue items there, so the queue is not empty; (2) scoped campaign finished (no due callbacks elsewhere) → `CALL_ANOTHER_CAMPAIGN` ("Call another campaign": up to 3 active campaigns with `callableCount > 0` → `/campaigns/<id>`) or `CHOOSE_A_CAMPAIGN` ("Choose a campaign"); (3) chip filter empty → "Clear filter" (existing); (4) `eligible_research` → title `BUILD_FIRST_CALL_LIST` (no campaign with members) or `addFacilitiesToLabel(name)` ("Add facilities to <campaign>", empty campaign), primary `callsShortcutLabel(source.eligibleCount, source.name)` → `matchActionHref(id, "matches", "calls")`, secondary up to 3 other sources (`sourceLine(...)`: "{name} · {ProvenanceBadge with executedAt} · N eligible · M also in the list above") + `FIND_OTHER_PLANTS` → `/research#find-similar`; (5) `no_eligible` → `NO_ELIGIBLE_YET`, primary `reviewHeldInLabel` → `#needs-review`, or `EDIT_THIS_SEARCH` → edit-form for a zero-result source; (6) `no_research` → `noResearchLabel(territory)` ("No research {inTerritoryPhrase} yet", active territory from `CallsStartView.territory`), primary `FIND_PLANTS` → `/research#find-similar`, secondary `RESEARCH_A_COMPANY` → `/research#research-company`. Exactly one filled button. Show the scope select and chips only when a campaign exists or the queue has anything. Phone list: when the first pending item is a due callback, a primary `startWithCallbackLabel(when, name)` ("Start with callback due {when} · {name}") above the list (K11). Labels (UI-CALLS block): `resumeCallbacksLabel`, `ALL_DUE_CALLBACKS`, `CALL_ANOTHER_CAMPAIGN`, `CHOOSE_A_CAMPAIGN`, `startWithCallbackLabel`, `addFacilitiesToLabel`, `noResearchLabel`, `sourceLine`'s fixed words. Keep the desktop `?f=` auto-pin and the phone list/brief switch. Accept on the baseline: Calls shows one empty state, primary "Review 2 eligible in <snack search name>", the saved-records list as secondary with "Saved public record · <date>" and an overlap note; opening it changes no row (QA checks). Tests: `tests/ui-queue-empty.test.ts:19-74,140-156,213-226`, `tests/ui-daily-dates.test.ts:319-384,435-447` (`:70` is broken by UR1 in the same wave; leave it, QA8 applies UR1's handoff entry), new CallsStart render cases for every state including the callbacks-due-elsewhere case (scoped campaign empty, `dueByCampaign` = [{B, 2}, {C, 1}] → primary "Resume 2 callbacks due" → `/campaigns/B`, secondary "All due callbacks" → `/calls`; with the scoped campaign in `dueByCampaign` it is ignored) and the case precedence (callbacks due beats finished and filter-empty), `tests/ui-queue.test.ts` (due-callback start button), `tests/ui-fixtures.ts` (C2: the fixture opener text becomes the `receptionOpener` form). K38 (campaign filter switching) is verified here: a render test that switching the scope select between two campaigns shows each campaign's items and the matching empty state, with no stale items.

**UC2. Campaigns empty, members.** Items: K15 (empty Campaigns uses the same start), K29 (members' way back names the source search), K33 (future vs due callback), K8 (part). Do: `CampaignsEmpty` renders the CallsStart body with "Select facilities on a list, then choose Add to campaign." and the "Create an empty campaign" disclosure; members: `addMoreFromLabel(name)` ("Add more from {most common addedFromSearch name}") → search, else the top start source, else `/research#find-similar`; members show `CALLBACK_DUE` "Callback due …" vs `UPCOMING_CALLBACK` "Upcoming callback …"; queue group `UPCOMING_CALLBACKS_GROUP` ("Upcoming callbacks · not due yet"); every upcoming-callback row (members and the queue group, `data-field="upcoming-callback"`) shows person, referrer, time and time zone together, the same words as the due banner's line 1–2 (K32). Campaigns list: a `CALLBACKS_DUE` ("Callbacks due") column/pill from `CampaignSummary.dueCallbackCount` (`data-field="callbacks-due"`, shown only when > 0, linking to `/campaigns/<id>`) (K11). Labels (UI-CALLS block): `addMoreFromLabel`, `CALLBACK_DUE`, `UPCOMING_CALLBACK`, `UPCOMING_CALLBACKS_GROUP`, `CALLBACKS_DUE`. Tests: `tests/ui-campaigns-add.test.ts:87-93`, `tests/ui-daily-dates.test.ts:435-447` (upcoming row carries person, referrer, time, zone), `tests/ui-campaigns.test.ts` (the Callbacks due cell: 2 due → "2" shown with the label; 0 → nothing).

**UC3. AddToCampaign.** Items: K16 (prefilled editable name), K17 (explicit commit copy), K18 (preview before commit), K19 (already-added → queue entry), K20 (double submit), K21 (failure → no ghost; retry), K22 (Open call queue → actual entry), K23 (keep selection on cancel), K24 (bulk and single consistent), K25 (reference site named in picker), K26 (80-char limit), K27 (keyboard), C15–C19 (UI half). Overrides: preview comes from the server `GET /api/campaigns/add-preview` (decision 3: one `planAdd`), not K18's client-side plan; no new DNC block (K24 proposal dropped; DNC is reported with its note). Do: on open, generate `requestKey`, fetch the preview; name field prefilled with `AddPreview.suggestedName ?? suggestedName prop`, text selected on focus, `maxLength={CAMPAIGN_NAME_MAX}`; the same constant replaces the other client 120-character limits (`src/components/campaigns/CampaignList.tsx:66` `maxLength={120}` and `src/components/campaigns/messages.ts:70` `slice(0, 120)`); title "Add {name} to a campaign" (one) / "Add N facilities to a campaign", or `subject` name + place + note; per existing campaign a button `addToCampaignLabel(plan.willAdd, name)` + `alreadyThereLabel(m)`, or, when every selected facility is already there, a link `alreadyInLabel(name)` → `/campaigns/<id>?f=<canonicalId>`; one line per noted group from `ADD_PLAN_NOTE_LABEL`; new-campaign commit `createCampaignLabel(newCampaign.willAdd)`, disabled with `nothingToAddLabel` when 0; ONE request `POST /api/campaigns {name, facilityIds, fromSearchId, requestKey}`; `useRef` in-flight lock; on error `ErrorNotice` + Retry with the same key; a 200 `created: false` (replayed key) shows the same success note as 201 (B1); success note reuses `OPEN_CALL_QUEUE` → `/campaigns/<id>?f=<first added or present canonical id>`; Escape or cancel keeps the caller's selection; close on focus leaving the dialog (ignore focus moving into its own Retry); Enter in the name field submits the commit button. Tests: `tests/ui-campaigns-add.test.ts:59-93`, `tests/ui-campaigns.test.ts:40-45` (the name limit is `CAMPAIGN_NAME_MAX` = 80 in the picker, `CampaignList` and `messages.ts`), new preview-rendering cases (held, mapped, outside territory, reference site, DNC, already-in, `created: false` → same note).

**UC4. Populated Calls.** Items: K30 (number, route type and role together), K31 (whitespace between opener and outcome controls), K32 (callback banner: person, referrer, time, zone together), K34 (prior note before the opener), K35 (same three cues as the facility), K36/K37/K38 (already done: keep and re-verify), C9 (UI half). Do: dial block: number + Call/Copy; directly beneath, `item.callPrep?.routingInstruction` (fallback today's text); one muted meta line (basis · dates · source link, age caveat visible); route label and corrections into Sources; for prospects show `callPrep.whyThisSite.text` and `Uncertain` caveat under the header; `.actions` separated by `--space-task` + a hairline; banner line 1 "Callback due · {when} · {window} · {overdue}", line 2 "{contact} · {role} — referred by {referrer} on {date}" (keep a "Referred by" substring for the guide), line 3 the prior note, line 4 earlier tries; LAST above SAY when a prior note or referral exists (suppress it when equal to the due note). The prep area is a white surface; only the `.say` callout is peach (B12). A prospect with no phone route shows `NEEDS_A_NUMBER` + the ask-for from `callPrep.restriction`. Keep (verify only) K36 Save & next with no double save and K37 the last row reachable at 390×844; QA3/QA4 prove them in the browser. Tests: `tests/ui-queue.test.ts`. Tests I break (handoff for QA8): `tests/ui-copy-repeats-dates.test.ts` (UI-BRIEF's file; K30 dial-block and banner lines) — list lines and new expectations.

**UC5. Handoffs.** Items: K39 (done; keep), K40 (owner or explicit Unassigned), K41 (agreed next step), K42 (unverified research), C29 (UI half). Do: `ownerText()` in summary and list ("add the territory rep" on the detail page); OutcomeForm territory-rep placeholder `UNASSIGNED`; CSV and copy text keep blank; `NEXT_COMMITMENT` ("Next commitment") = `nextStep`, else `interestLabel(automationInterest)` ("Interest: …"); groups for "Agreed next step" and "Research to verify" (labels from `HANDOFF_FIELD_LABELS`); `NEXT_COMMITMENT`, `interestLabel` and the "add the territory rep" hint go in the UI-CALLS block. Tests: `tests/ui-handoff-summary.test.ts:29-58`, `tests/ui-handoff.test.ts:10-16`.

**UC6. Metrics, Settings, shell.** Items: V30 (aligned numbers), V31 (counting definition once + `HOW_COUNTED`), K44 (dials vs attempts — done, keep the words), V32 (settings width), V33 (headings above controls — done; settings section nav becomes plain links), V34 (nav unchanged), V12 (providers on `.grid-list`), V15 (provider "Optional" plain text), V13 (optional: metrics figures as one hairline row). Do: "Dials opened" as a quieter figure on the same track, or a one-row `dl` aligned to the figures (keep exactly 3 `[data-figure]` unless you update `ui-browser`'s expectation in your handoff); one `COUNTING_DEFINITION` line (`data-field="counting-definition"`) + `HOW_COUNTED` disclosure with the full rules; remove the other restatements; settings forms capped ~60rem, `.terrLine`/`.sectionLead` `var(--measure)`. Tests: `tests/ui-campaigns-metrics.test.ts:34-52`, `tests/ui-settings-zones.test.ts:81`, `tests/ui-settings-shell.test.ts:28-68`.

**UC7. Empty-state composition.** Items: K14 (one composition for Calls, Campaigns, Handoffs), V18 (EmptyState adoption). Do: `EmptyState` page variant for CallsStart, CampaignsEmpty, HandoffsEmpty ("No handoffs yet" + Open Calls with the phone icon), empty Members, PilotMetrics empty range ("No completed attempts in this range." + Open Calls), and the not-found states of `CampaignDetail` ("Campaign not found" + Campaigns) and `HandoffEditor` ("Handoff not found" + Handoffs); the titles and sentences go in the UI-CALLS block. Accept: heading x equals h1 x (±2px) at all three pilot sizes. Tests: `tests/ui-handoff-summary.test.ts:56`, `tests/ui-campaigns-add.test.ts:89-91`.

**UC8. Tokens in owned CSS.** Items: V5, V7, V8 (calls, campaigns, handoff, settings, metrics module CSS), V14 (CrmImport `.btn-dark` → `.btn-primary`/`.btn`), V15 (FacilityBriefPanel provenance/evidence pills → plain metadata), V16 (FacilityBriefPanel icons via `Icons`), V10 (`Uncertain` in FacilityBriefPanel). Accept: the E1 type-size and icon-size scans print nothing for owned files.

**UC9. Literals in owned files.** Items: C10. Do: the UI-CALLS row of the rule-4 scrub table. Accept: the E1 literal scans print nothing for `src/components/{calls,campaigns,handoff,settings,shell}/**` and `src/app/{calls,campaigns,handoffs,metrics,settings}/**`.

UI-CALLS handoff: Guide table (C.dialog regex, C.newCampaign → campaign name field, C.create →
`/^Create campaign with \d+ facilit(y|ies)$/`, C.added/openQueue, M.willAdd removed, Q.askFor, Q.referredBy, Q.scope
and chip `when` text, H.summaryOwner/notRecorded → Unassigned, addFromResearch, calls.emptyShortcut, findOtherPlants,
metrics.dials wording, resumeCallbacks, callAnotherCampaign, startWithCallback, addMoreFrom, upcomingCallbacks,
callbacksDue column, nextCommitment, every UI-CALLS block export); scripts (`research-to-call.mjs:109,150-171,186-216,317`, `sop.mjs:445-463`,
`e2e-ui.mjs:120-170`, `e2e-api.mjs` campaign create); `tests/ui-browser.test.ts:113-118,304-377` (stubs for
`/api/calls/start` and `/api/campaigns/add-preview`, empty-state texts, handoff owner, metrics figures).

---

#### UI-GUIDE (wave 2)

**UG1. Controls and chapters.** Items: R28 (Research labels in the guide), B28 (brief help links kept; guide labels), K47 (Calls/Campaigns/Handoffs labels), V25 (guide labels match the running UI), C30 (examples match), K8/K13/K32/K40 (guide parts). Do: apply every wave-1 Guide table: rename CONTROLS entries, accessible names (patterns for count-bearing labels), `source` = the vocabulary constant or builder name (wave-0 B3 exports and each owner's wave-1 block exports: `resumeCallbacksLabel`, `CALL_ANOTHER_CAMPAIGN`, `ASK_FIRST`, `NAME_THIS_BUSINESS`, `SEE_WHAT_WAS_REMOVED`, `JUMP_TO_NUMBER`, `ROUTE_DETAILS`, `NEXT_COMMITMENT`, …; a literal `source` only where the handoff says no export exists, and then report it), `when` text; update chapter text for run-research, evaluate-matches (Edit this search for the World Pantry decision, Sources needing a business name, Evidence & details, the selection disclosure), brief chapter (Local matches, Contact the reference company), facility chapter (Verify facility identity, Route details, Once routed), call-and-log (Calls start shortcut, callback banner), handoffs (Unassigned, Agreed next step), metrics (How these are counted). Keep contextual help links and `?from=` returns (V28). Tests: `tests/workflow-guide.test.ts` (per-control sources, coverage lists :156-219, brief source regexes :242-276, help links :367-391), `tests/workflow-calls-facts.test.ts`, `tests/workflow-facts.test.ts`.

**UG2. Quick start copy.** Items: V19 (one short instruction per step), V9 (DESIGN.md color row → shipped tokens; logo colors unchanged). Do: rewrite `steps.ts` and DESIGN.md's "Workflow tab · ready-to-use copy" table together with V19's six sentences, using the shipped labels (step 1 ready: "On **Research**, choose **View N eligible** beside {company}."). Tests: `tests/workflow-copy.test.ts:50-116`, `tests/workflow-state.test.ts:112-146,226-230`, `tests/workflow-page-render.test.ts:128-183`, `tests/workflow-browser.test.ts:213-217`, `tests/brand-logo.test.ts` stays green.

**UG3. Illustrations.** Items: V20 (one cropped illustration per step), V21 (keep the "Example" label, now a bordered label with an icon), V22 (selection step: checked row + bar), V23 (instructional visuals distinct from live controls), V16 (icons in Previews), V5/V7/V8 (`src/components/workflow/workflow.module.css`: 12px → 13px, 12.5px/13.5px → 14px, the 46ch measure → `var(--measure)` or a token-based width, spacing to `--space-*`/`--pad-row`/`--space-task`). Do: crop each frame to the taught control plus at most one line of context; `.illus` frame, unfilled buttons, `.illus-target` ring; step 3 shows one checked row + `1 selected ▾ · Add to campaign` (optionally the dialog commit "Create campaign with 1 facility" and "Open call queue"); neutral sample phrases (no bagging). Page height ≤ ~1800px at 1366. Accept: the E1 type-size and icon-size scans print nothing for `src/components/workflow/**`. Tests: `tests/workflow-copy.test.ts:144-190`, `tests/workflow-page-render.test.ts:144-183`.

**UG4. Data-derived guide.** Items: V27 (dynamic counts or labeled examples; no hard-coded territory, rep or seed names), C10 (sample opener uses the configured name). Do: `readWorkflowWorkspace` also returns the territory name (the active territory from `getActiveTerritory`, falling back to `batchTerritoryName(...)`; B3 source table) and `providerStatusFor(db).sdrName`; headings read "{territory} matches" (fallback "local matches"); in-sentence uses go through `inTerritoryPhrase` (article rule); seed names only inside labeled "From the saved public records" examples; `SAMPLE_OPENER` built with `receptionOpener` from the configured name or a labeled example name. Tests: `tests/workflow-guide.test.ts:113-125`, `tests/workflow-copy.test.ts` (compare after substitution).

**UG5. Quick start labels verified.** Items: V29. Do: register every Quick start bold label as a GuideControl (or map to one); unit test that every bold run in `steps.ts` is registered; `sop.mjs` asserts each resolves on its page. Tests: `tests/workflow-guide.test.ts`, `scripts/acceptance/sop.mjs`.

**UG6. Worked examples.** Items: V26 (no presupposition in guide examples), C30. Do: ch4 Firebrand: "Ask for the {site}, then the production or packing manager. Once routed, ask “{question}” — the packing method is unconfirmed." with the quotes taken from `getFacilityDetail(...).callPrep` and asserted in `tests/workflow-facts.test.ts` (replace the `facilityNextAction` regex at :205-218); ch3 quotes the new fit sentence and calls TCHO a product comparison through a company line dated 2021, asserted against `getSavedSearchView`.

**UG7. sop.mjs.** Items: V25, V29, B28. Do: update CONTROLS coverage, the `:311` count-label regex, the campaign dialog steps (campaign name field, `Create campaign with N facilities`), the brief steps (`:375-400`: Local matches action, Contact the reference company). V28 round trip: from Mary's brief, follow "How to read this brief" → the guide chapter → its return link lands back on the same brief URL (`?from` kept); from the snack match list, follow the help-row guide link → return lands on the same search with its filters (V28 verified here, not only in UB3). Accept: `npm run acceptance:sop` green.

V24 (eight deep-linkable chapters) is already done: verify only.

---

#### QA (wave 2)

**QA1. Pilot capture AFTER + targets.** Items: R26, B25, B26, V40 (capture parts), decision 14. Do: update `scripts/acceptance/pilot-capture.mjs` selectors to the B11 hooks; add AFTER measurements (identity line y, local-matches action y, evidence `sourceRows`/`excerptsVisible`/markdown/meta-og counts in summaries, Firebrand `phoneY`/`routeLineY`/`openerY`/`questionY` and fit-text occurrences, directory `verifyIdentityY` and "Production plant · Published" in first view, shortcuts y, selection bar height, dialog name value and commit label, Calls start primary text, empty-state Δx, claim→excerpt→back via keyboard (GET-only)); add `--check` that evaluates the E2 targets, writes `<out>/targets.json` and exits 1 on any miss. Keep it view-only (the add-preview call is a GET; the only allowed write stays POST `/api/queue/block`). Also, all GET-only:
- **Reference-site picker** (review success signal "no reference company or held record enters the list by accident", item 2): on Mary's brief open "Add to campaign" in "Contact the reference company"; assert the dialog title names the Reno site and "Reno, NV" and shows `ADD_PLAN_NOTE_LABEL.reference_site`; close with Escape (no POST).
- **Edit-this-search recovery** (pass condition "an editable search with the same reference and territory in ≤ 2 actions"): from World Pantry's zero-result search, follow `Edit this search` (action 1) → `/research?edit=<WP id>#find-similar`; assert the query, the reference (World Pantry's brief) and the read-only territory are prefilled, the name field holds the stored name, and no non-GET request was sent.
- **Text zoom and long names** (design verification): a second pass (`--zoom 125`) at 1366×768 with `document.documentElement.style.fontSize = "125%"`, on a temp copy in which one eligible facility of the snack search is renamed to an invented 80+-character name before the server boots (`--long-names`; the rename touches only the temp copy, never `workspace-copy.sqlite`). Assert on Research, snack matches, the renamed facility, Mary's brief and Calls: no horizontal page scroll, no overlapping boxes among the first-view elements of each page (bounding boxes of name, fit, route, actions, identity line), the packing caveat and identity caveats still visible, and the selection bar not covering the last row.
- **Populated Calls targets**: read `r2c/populated.json` (QA3) and add the E2 "Calls (populated)" rows to `targets.json`; fail when `r2c` predates the current build.
- **Visual comparison** (design deliverable): `test-results/pilot-after/comparison.html` (local file, not published) with BEFORE (`test-results/pilot-before/`) and AFTER first-view screenshots side by side for Research, snack matches, Firebrand facility and Mary's brief with evidence open, at the three pilot sizes, each pair captioned with the measured target it shows.

**QA2. Capture sizes.** Items: decision 14 (pilot sizes; the V-file conflict 15 on QA widths). Do: `scripts/acceptance/capture.mjs` default sizes `1366x768,840x900,390x844,855x643,1440x900`; update its selectors (`/^Details\b/` → Evidence & details, "Jump to route and opener", first eligible facility) and assertions; keep the old acceptance (snack first eligible facility in the first view at every size).

**QA3. Research-to-call + returning rep.** Items: K46 (returning rep), V37 (campaign creation test impact), K22/K19 (queue entry). Do: update `scripts/acceptance/research-to-call.mjs` for the new labels (match action, selection toggle and panel, dialog name field and `Create campaign with 1 facility`, `Open call queue` → `/campaigns/<id>?f=…`, repeat add → "Already in … · Open in queue" and one membership); returning-rep assertions: unassigned-owner meeting shows `Unassigned`; prior note once and above the opener; banner line 2 has person + referrer; campaign Attempts and metrics Completed attempts equal saved outcomes (not dials); the handoff has `nextStep` and `researchToVerify`; Pacific time zone shown with the callback; C28 callback cues (due banner names person, referrer, time and zone; the upcoming row carries the same four, K32). K36: Save & next saves once (one `call_activities` row per outcome; a double click or Enter+click creates no second attempt) and moves to the next item. K38: switch the campaign scope select between two campaigns and back; each shows its own items, the empty one shows its empty state, and no item from the other campaign remains. Regenerate the populated captures at the pilot sizes: `research-to-call.mjs` writes `test-results/acceptance/r2c` screenshots and a `populated.json` (dial block, banner and prep geometry) at 1366×768, 840×900 and 390×844, and E2 runs after it (E2's `--populated-from` must not read stale captures: `--check` fails when `r2c` is older than the build).

**QA4. First-use acceptance.** Items: K45 (first use from empty Calls), K12 (never adds or dials). Do: new `scripts/acceptance/first-use.mjs` (temp copy of `test-results/pilot-baseline/workspace-copy.sqlite` via `scripts/lib/server.mjs`): `/calls` → primary shortcut → assert the search URL and unchanged `campaign_members`, `dial_events`, `call_activities` counts → open Evidence & details → select Firebrand → Add to campaign → assert prefilled stored search name and `Create campaign with 1 facility` → submit → Open call queue → `/campaigns/<id>?f=…` shows Firebrand with Call and Log outcome and the call-prep cues → repeat the add → already-in link, member count 1 → select a held row of the same search and open Add to campaign → the preview shows `nothingToAddLabel(...)` and the commit is disabled (no POST). K37: on `/campaigns/<id>` at 390×844 with the populated queue, scroll to the last item; its name, Call and Log outcome controls are inside the viewport and not under the bottom bar or safe-area inset, and the outcome form's Save is reachable. Sizes 1366×768 and 390×844. Add `acceptance:first-use` to `package.json` and `all.mjs`.

**QA4b. Interrupted work.** Items: usability verification table (interrupted work), K21, K23, R27(c). Do: new `scripts/acceptance/interrupted.mjs` (temp copy, same server helper; added to `all.mjs` as `acceptance:interrupted`): (a) **retry after a failed save**: intercept the first POST `/api/campaigns` with a 500 (Playwright `route`), assert the `ErrorNotice` + Retry, click Retry, assert the second request carries the same `requestKey` and exactly one new `campaigns` row exists; (b) **return to the match list**: on the snack search set a filter and select two rows, open a facility record, go Back → filters, selection and scroll position restored; (c) **switch campaign filters** on Calls (as QA3's K38 check, at 390×844 too); (d) **a returned search keeps its scope**: open a facility from a search and come back, and open the search from `/calls` (`?from=calls`) and come back; then follow Edit this search and assert the reference and the read-only territory still match the original search. `tests/ui-browser.test.ts` (QA6) repeats (a) with route stubs (500 then 201; same `requestKey`; one success note) and (b) with fixtures.

**QA5. Keyboard acceptance.** Items: K27 (keyboard-only selection, creation, cancel), B26 (claim → excerpt → back). Do: in `tests/ui-browser.test.ts` and as a `--keyboard` variant of `first-use.mjs`: Space selects a row, Tab to `Add to campaign`, Enter opens, Tab to the commit, Enter submits, the result note is announced (`role=status`); reopen, Escape → focus on the trigger, selection kept; selection toggle opens and closes with Enter/Escape; visible focus on each step.

**QA6. e2e and ui-browser.** Items: V35–V41 (test impact), K2/K20/K21 (routes). Do: `scripts/e2e-api.mjs`: GET `/api/calls/start` shape, GET `/api/campaigns/add-preview`, POST `/api/campaigns` with members + replayed key + 409, POST `/api/discover` with `editedFromSearchId`; `scripts/e2e-ui.mjs`: empty Calls texts, labels, `/this is .* with Formic/` greeting (no rep literal); `tests/ui-browser.test.ts`: route stubs (`/api/calls/start`, `/api/campaigns/add-preview`), empty states, handoff owner, metrics figures, the QA4b interrupted-work cases (a) and (b).

**QA7. Data acceptance.** Items: C5 (item 4: invariant over all stored content), C12 (distinct counts), R27 (counts for Calls). Do: in `tests/acceptance-data-saved.test.ts` and `acceptance-data-new.test.ts`, assert for every brief talk track, `getBriefView(...).callPrep.{opener,question}`, search-row `openingQuestion`, queue opener and follow-up, and facility `callPrep.question`: `unsupportedPresuppositions(text, acceptedFacilityTags) == []`; `getCallsStart().distinctEligible` equals the union of per-search eligible sets; update wording assertions listed by BE-CONTENT (`acceptance-data-saved:109,243-244`, `acceptance-data-new:147-160,491-584`).
New `tests/acceptance-data-rebuild.test.ts` — **the rules-v3 rebuild on a copy of the real workspace**: copy `test-results/pilot-baseline/workspace-copy.sqlite` (rules v2) into a temp dir (skip with a clear message when the file is absent; the gate requires it present), record the before state, run `ensureWorkspace` (bootstrap) on the copy, and assert: counts of `evidence`, `facilities`, `campaign_members`, `call_activities`, `review_decisions` and rep corrections (rep-entered contacts/routes/renames as the existing acceptance-data helpers count them) unchanged; the sets of brief ids and saved-search ids unchanged; `credibility_rebuild` audit rows exist; `settings.credibility_rules_version` is 3; a second bootstrap gives revalidation total 0; no stored brief question (talk track, open questions) and no stored `next_action` fails `unsupportedPresuppositions` / the `nextActionLine` format. The source copy's hash is unchanged afterwards.

**QA8. Cross-owner test fixes.** Do: apply every "Tests/scripts I broke" entry from the wave-1 handoffs that is outside UI-GUIDE's files (e.g. `ui-research-layout.test.ts:673-681` provider innerText, `ui-copy-repeats-dates` Calls lines). Keep the asserted behavior; change only the expected copy or selectors the decisions changed. Expected same-wave entries (check each is in the handoffs): UR1 → `ui-daily-dates.test.ts:70`; UR6 → `ui-copy-repeats`, `ui-copy-repeats-dates`, `ui-copy-dedupe:322`, `ui-research-citations:364`; UB5 → match-row `GroupedEvidence` in `ui-research-rows-render` and `ui-research-layout`; UB3 → `ui-campaigns-add`; UC4 → `ui-copy-repeats-dates`; BC4/BP4 → any `next_action` pin outside BE-CONTENT's files. A failure that needs a source change (not a test change) goes under `## QA findings` in HANDOFF.md for wave 2.5.

**QA9. Docs.** Items: decision 13, C10 (report SDR name), K41 (CSV change). Do: `docs/ARCHITECTURE.md`: route table (new routes), contracts (B1 fields), migration 4, rules version 3, Visual system (decision 10 tokens), Shared vocabulary (pilot labels), call-prep path (`questions.ts` → `callprep.ts` → `calls/prep.ts`), Dates (attribution exception); `SETUP.md`: workspace defaults to test with a second SDR (`SDR_NAME`, `SDR_CALLBACK_NUMBER`, `follow_ups.owner` default, the saved territory scope), the handoff CSV's two new trailing columns for the Salesforce mapping, pilot questions for the lead (should a facility held in every search be held for campaigns; should DNC be held server-side; should reference sites need an explicit flag).
Then, after the gate passes, write `## Pilot summary` at the end of `docs/pilot/HANDOFF.md` (the usability prompt's closing deliverable): the rep-visible differences by screen; the tests and scripts actually run, with their results; checks demonstrated on the workspace copy vs. checks verified only with fixtures (from every owner's handoff); remaining pilot questions; the review's pilot task table with each task's result on the AFTER build; and an answer to "where would you have opened another tab" for each task; link `test-results/pilot-after/comparison.html` (QA1).

### D. Coverage table (all 174 items)

"Verify" = already done; the owner named checks it still holds after the change.

| ID | Requirement (short) | Status | Where |
|---|---|---|---|
| C1 | Questions never presuppose unconfirmed steps | missing | F4 (incl. `chooseQuestion`), BC1, BC2, BP1, BP4, BP12 |
| C2 | Calls opener/follow-ups only from supported facts, built live | missing | BP1, BP2 |
| C3 | Brief scripts, open questions, next step guarded | missing | BC1, BC2 |
| C4 | Fix corpus and batch-hint questions | missing | BC3 |
| C5 | Regression for stored scripts; rebuild (rules v3) | missing | F7, BC5, BP12, QA7 (incl. `acceptance-data-rebuild` on the workspace copy) |
| C6 | Research questions are not sourced evidence | conflict | F6, BP3, BP4, BP8, UB5 |
| C7 | Facility call prep top: number, time, routing, opener; = Calls | missing | BP1, BP3, BP8 (brief `callPrep`), BC2, UB3, UB4, UB7 |
| C8 | Routing instruction by the number; relabel note to details; route age | partial | F5 (incl. `nextActionLine`), BC4, BP4, UR6, UB7 |
| C9 | One fit reason with year; packing caveat | partial | F5, BC6, BP3, BP4, UR6, UB7, UC4 |
| C10 | Rep name from SDR_NAME; never a literal | partial | BP1, BP2, BC2, BC5, BC7, UB10, UC9, UG4, QA9, E1 scans |
| C11 | Empty Calls → eligible research shortcut (read model) | missing | BP6, UC1 |
| C12 | Facility identity across searches; no double count | partial | BP6, QA7 |
| C13 | Calls states (no research … callbacks due) | partial | BP6, UC1 |
| C14 | Reference brief vs local target read model | partial | BP8, UB1–UB3 |
| C15 | Reference site named in picker; effect before commit | partial | BP7, UC3, UB3 |
| C16 | Suggested campaign name from the search | missing | BP7 (verbatim, decision 3), UC3 |
| C17 | Destination and count before commit; button copy | missing | BP7, UC3 |
| C18 | Duplicates, holds, double submit, failure; atomic | partial | F7, BP7, UC3 |
| C19 | Already-added → queue entry | partial | BP7, UC3 |
| C20 | Distinguish eligible / callable / workflow fit | partial | UR3, UR6 (no `workflowFit` field; fit + kind carry it) |
| C21 | Edit this search restores query/reference/territory | partial | F1, F2, BP5, UR2 |
| C22 | Review-only → held list; named first; Sources needing a name | partial | BP4, UR7 |
| C23 | Unresolved identity: identity first; no plant headline | partial | F12, BP3, UB7 |
| C24 | Source index and claim attribution helpers | partial | F6, BP11, UB5, UB6 |
| C25 | Readable scraped excerpts; original kept | missing | F6, UB5 |
| C26 | Document vs retrieval dates kept | done | Verify: F5 test (year from publishedAt), UB5 |
| C27 | Territory bound to scope | partial | F3 (`inTerritoryPhrase` article; B3 source table), BP10, BP13, BC7, UR1, UR12 |
| C28 | Returning rep: callback cues; one attempt per outcome | done | Verify: BP2 (area phrase; `calls-save.test.ts` green), QA3 (callback cues, one attempt per Save & next) |
| C29 | Handoff carries unverified workflow | partial | BP9, UC5 |
| C30 | Guide examples match the implementation | partial | UG1, UG6 |
| R1 | Intro sentence bound to territory; no East Bay literal | partial | UR1 |
| R2 | Row action variants (View N eligible / N need review / Review N held / 0 matches) | partial | F3, UR1 |
| R3 | Shared provenance line | missing | UR1 |
| R4 | Find plants / Research a company near the title | missing | UR1 |
| R5 | Phone reference rows | missing | UR1 |
| R6 | History rows: name, count, date; query on expand | partial | UR1 |
| R7 | Each research state has a next step | partial | UR1, UR2 |
| R8 | Match list order; criteria + help together | partial | UR3 |
| R9 | Glossary closed by default | partial | UR3 |
| R10 | Edit this search on zero results | missing | BP5, UR2 (`ui-research-edit.test.ts`), QA1 (prefill, GET-only) |
| R11 | Review-only runs open the held list | partial | UR1, UR7 |
| R12 | Compact filters; Filters (N) on phones | partial | UR4 |
| R13 | One shared grid | partial | UR5 |
| R14 | Fit sentence with year | partial | F5, BP4, UR6 |
| R15 | Route line + age by the phone; details hold the rest | partial | F5, BP4, UR6 |
| R16 | Mobile row order; provenance line; kind label quiet | partial | UR6 |
| R17 | "Evidence & details" one-action disclosure | partial | UR6, UB5 |
| R18 | Packing caveat on rows; no presupposition | partial | BP4, UR6 (caveat on the visible fit line), E2 |
| R19 | Held rows: missing fact; named first | partial | BP4, UR7 |
| R20 | Sources needing a business name | missing | BP4, UR7 |
| R21 | Unresolved identity row never a plant headline | partial | UR7 |
| R22 | Compact selection bar with disclosure | partial | UR8 |
| R23 | One restrained selected highlight | partial | UR8 |
| R24 | Eligible / callable / match type explained | partial | F3, UR3 |
| R25 | TCHO product-only distinction kept | done | Verify: F5 (product wording), UR6 |
| R26 | First-view targets 1366 / 390 | partial | UR10, QA1 |
| R27 | What Research exposes for Calls | partial | BP6, UR9 ((b) superseded by decision 2) |
| R28 | Guide matches Research labels | partial | UG1 |
| B1 | Reference identity line near the title | partial | F3 (`identityLine` by role), UB1 |
| B2 | Lead with local matches, counts, connection | partial | BP8, UB2 |
| B3 | Zero eligible → review or edit action | missing | UB2 |
| B4 | "Contact the reference company" section | missing | UB3 |
| B5 | Reference site deliberate and named in picker | partial | UB3, UC3, QA1 (picker check) |
| B6 | Local target keeps call-prep-first path | partial | BP8 (`callPrep`), UB4 (fixture-only: local-target brief in `tests/ui-brief-layout-fixtures.ts`) |
| B7 | Claim attribution focuses the exact excerpt | missing | F6, BP11, UB6 |
| B8 | Source index rows | partial | UB5 |
| B9 | Identical sources grouped | partial | F6, UB5 |
| B10 | Inside a source: supports, quote, caveat | partial | UB5 |
| B11 | Document vs retrieval date; live vs saved | partial | UB5 |
| B12 | Original URL and exact text on demand | partial | UB5 |
| B13 | Readable scraped links/metadata | missing | F6, UB5 |
| B14 | Research notes not excerpts | missing | F6, BP3, BP8, UB5 |
| B15 | Facility: plant, city, one fact first | partial | BP3, UB7 |
| B16 | Phone + Ask-for block | partial | F5, BP1, UB7 |
| B17 | Opener callout consistent with Calls | missing | BP1, BP8, BP12, UB3, UB4, UB7, UB9 (white block, peach callout only) |
| B18 | Packing caveat with the question | missing | BP1, UB7 |
| B19 | Fit shown once | missing | UB7 |
| B20 | Relabel note into route details | missing | UB7 |
| B21 | Caveats at the decision point; Site line | partial | UB7 |
| B22 | "Verify facility identity" first | partial | BP1, UB7 |
| B23 | No unqualified "Production plant · Published"; rename ≠ proof | missing | F12, BP3, UB7 |
| B24 | Overlaps; eligible match leads | missing | UB7 |
| B25 | Facility order and first-view targets | partial | UB7, QA1 |
| B26 | Pass-condition checks | missing | UB9, QA1 (incl. text zoom and long names) |
| B27 | Same path regression incl. saved briefs | missing | BC5, BP12, UB7 |
| B28 | Help links kept; guide labels updated | partial | UB handoff, UG1, UG7 |
| K1 | One empty Calls state | missing | UC1 |
| K2 | Named shortcut from eligible research | missing | BP6, UC1 |
| K3 | No double counting in the shortcut | partial | BP6, UC1 |
| K4 | Provenance visible for curated records | missing | UC1 |
| K5 | Other lists and Find other plants | missing | UC1 |
| K6 | No research → scoped search | partial | UC1, UR1 (anchor) |
| K7 | Nothing eligible → review or edit | missing | UC1 |
| K8 | Empty campaign → next step | partial | UC1, UC2 |
| K9 | Finished queue → another campaign | partial | UC1 |
| K10 | Empty filter → clear | done | Verify: UC1 |
| K11 | Callbacks due → resume directly | partial | BP6 (`dueByCampaign`), BP7 (`dueCallbackCount`), UC1 (case 1, "Resume N callbacks due"; phone "Start with callback due"), UC2 (Callbacks due column on Campaigns) (nav-tab count not built: optional in the assessment) |
| K12 | Opening never adds or dials | done | Verify: QA4 |
| K13 | Hide zero-count filters on empty Calls | missing | UC1, UG1 |
| K14 | One empty-state composition | partial | F9, UC7 |
| K15 | Empty Campaigns uses the same start | partial | UC2 |
| K16 | Prefilled campaign name | missing | BP7, UC3, UR8, UB7 |
| K17 | "Create campaign with N facility/facilities" | missing | F3, UC3 |
| K18 | Destination + real count before commit | missing | BP7, UC3 |
| K19 | Already-added → queue entry | partial | BP7, UC3, UR6, UB7 |
| K20 | Double submission creates nothing twice | partial | F7, BP7, UC3 |
| K21 | Failure leaves no ghost campaign | missing | BP7, UC3, QA4b (500 → Retry, same key, one campaign), QA6 |
| K22 | "Open call queue" opens the entry | partial | UC3, QA3 |
| K23 | Selection kept on cancel/return | done | Verify: UR8, UC3, QA4b (return from a facility) |
| K24 | Bulk and single picker consistent | partial | BP7, UC3 (no new DNC block, decision 3), QA4 (held row → nothing to add) |
| K25 | Out-of-territory reference named in picker | missing | BP7, UC3, UB3, QA1 (picker check) |
| K26 | One 80-char name limit | conflict | F2, BP7, UC3 (picker, `CampaignList`, `messages.ts`) |
| K27 | Keyboard-only selection/creation/cancel | partial | UC3, QA5 |
| K28 | Selection bar without repeated names | partial | UR8 |
| K29 | Members' way back names the search | partial | UC2 |
| K30 | Number, route type, role together in Calls | partial | BP1, UC4 |
| K31 | Whitespace between opener and outcome | partial | UC4 |
| K32 | Callback banner: person, referrer, time, zone | partial | UC4 (due banner), UC2 (upcoming rows), QA3 |
| K33 | Future vs due callback | partial | UC2 |
| K34 | Prior note before the opener | partial | UC4 |
| K35 | Calls carries the facility's three cues | partial | BP1, BP2, UC4 |
| K36 | Save & next; no double save | done | Verify: UC4, QA3 (one attempt per Save & next), QA4b (retry after a failed save) |
| K37 | Last row reachable on a phone | done | Verify: UC4, QA4 (last Calls item and outcome controls at 390×844) |
| K38 | Campaign filter switching intelligible | done | Verify: UC1 (render test), QA3, QA4b |
| K39 | Handoff carries facility and contact | done | Verify: BP9 (optional "(company line)") |
| K40 | Owner or "Unassigned" | partial | F3, UC5 |
| K41 | Agreed next step | partial | F2, BP9, UC5 |
| K42 | Unverified research in the handoff | missing | F2, BP9, UC5 |
| K43 | Earlier call context in the draft | missing | BP9 |
| K44 | Dials vs attempts stay distinct | done | Verify: UC6, QA3 |
| K45 | First-use acceptance | missing | QA4 |
| K46 | Returning-rep acceptance | partial | QA3 |
| K47 | Guide matches Calls/Campaigns/Handoffs | partial | UG1 |
| V1 | Inter + lucide outline icons | done | Verify: F9 (`ui-shared.test.ts` asserts the Inter import and lucide-only icons) |
| V2 | Page titles 28 px (26 ≤720) | conflict | F8, UR11, UB8 |
| V3 | Section headings 20 px | done | F8 (token) |
| V4 | Regular body; semibold for names/primary | partial | F8 |
| V5 | Metadata 13–14 px | partial | F8, UR11, UB8, UC8, UG3, E1 type-size scan |
| V6 | Body line height 1.5 | done | Verify: F8 |
| V7 | Prose measure 60–70 characters | partial | F8, UR11, UB8, UC8, UC6, UG3 |
| V8 | Spacing scale | partial | F8, UR11, UB8, UC8, UG3 |
| V9 | Surfaces and colors | done | UG2 (DESIGN.md color row) |
| V10 | Amber with a text label | missing | F8, F9, UR6, UB8, UC8 |
| V11 | Contrast incl. metadata and hover | partial | F8 |
| V12 | Shared column tracks | partial | F8, UR5, UC6 |
| V13 | Hairlines, whitespace between sections | done | Verify; optional UC6 |
| V14 | Filled button only for the primary | partial | F8, UB8, UC8 |
| V15 | Pills only for filters/consequential status | partial | F9, UC6, UC8 |
| V16 | 16–18 px icons, one cue per action | partial | F9, UR11, UB8, UC8, UG3, E1 icon-size scan |
| V17 | Accessible names, visible focus | done | Verify: all UI owners, QA5 |
| V18 | Empty-state composition | partial | F9, UC7 (incl. CampaignDetail and HandoffEditor not-found states) |
| V19 | One short instruction per step | partial | UG2 |
| V20 | One cropped illustration per step | partial | UG3 |
| V21 | "Example" label kept | done | UG3 (bordered label) |
| V22 | Selection step shows checked row + bar | partial | UG3 |
| V23 | Illustrations distinct from live controls | partial | F8, UG3 |
| V24 | Eight deep-linkable chapters | done | Verify: UG1 |
| V25 | Guide labels match the UI | partial | UG1, UG7 |
| V26 | Guide examples don't presuppose | missing | UG6 |
| V27 | Dynamic counts; no hard-coded names | partial | UG4 |
| V28 | Contextual links and return | done | Verify: UR3, UB3, UC4, UG1, UG7 (brief and match-list help links round-trip via `?from`) |
| V29 | Every Quick start label verified | partial | UG5, UG7 |
| V30 | Metrics aligned numbers | partial | UC6 |
| V31 | Counting definition once + full definition | partial | F3, UC6 |
| V32 | Settings descriptions within form width | partial | UC6 |
| V33 | Settings headings above controls | done | UC6 (plain section links) |
| V34 | Navigation unchanged | done | Verify: UC6 |
| V35 | Test impact: Research rows | partial | UR1, UG1, QA2, QA3, QA6 |
| V36 | Test impact: match list | partial | UR3–UR8, QA2, QA3 |
| V37 | Test impact: campaign creation | missing | UC3, QA3, UG7 |
| V38 | Test impact: brief | partial | UB1–UB6, UG1, QA2 |
| V39 | Test impact: facility | partial | UB7, UG6, QA1 |
| V40 | Test impact: empty states | partial | UC1, UC7, QA1, QA6 |
| V41 | Test impact: opener path | missing | BC1–BC5, BP12, QA6, QA7 |

No item is deferred. Sub-parts not built, each because a lead decision or the assessment marks it optional: a Calls
nav-tab due count (K11, optional); `searchTopicName` shortening (R27b, C16: decision 2 uses names verbatim); a
`workflowFit` field (C20: fit line + match kind already carry it); a client-side add plan (K18: decision 3 uses one
server `planAdd`); a DNC block in the single picker (K24: decision 3 keeps product rules); per-run territory choice
in Edit this search (R conflict 9, decision 8); per-rep workspaces (decision 13: reported in SETUP.md).

### E. Gate

#### E1. Final gate (run in this order from PowerShell at the repo root; every step must pass)

```powershell
$before = (Get-FileHash data/sdr.sqlite -Algorithm SHA256).Hash   # skip if ./data has no sqlite
npm run typecheck                    # 0 errors
# Vitest (rule 2): everything except the browser suites in one run, then each browser suite alone.
$browser = @(git grep -l -e "browser-harness" -e "ui-brief-layout-fixtures" -e "chromium" -- "tests/*.test.ts")
npx vitest run @($browser | ForEach-Object { "--exclude=$_" })   # 0 failed
foreach ($f in $browser) { npx vitest run $f; if (-not $?) { throw "browser suite failed: $f" } }  # each 0 failed; a flaky file may be rerun alone once, then it must pass
npm run build                        # succeeds
npm run e2e:api                      # all checks pass
npm run e2e:ui                       # all checks pass
npm run acceptance                   # visual, flow, sop, data, first-use, interrupted: all PASS
(Get-FileHash data/sdr.sqlite -Algorithm SHA256).Hash -eq $before   # True: ./data never written
```

Static scans (PowerShell; each must print nothing, except the allowed hits named). The literal scans read every line,
**comments included**; the rule-4 scrub table lists the pre-existing hits each owner removes. The Workflow guide
(`src/components/workflow`, `src/app/workflow`) is excluded because it may name seed companies inside labeled examples
(UG4 keeps territory and rep names data-derived there).

```powershell
$lit = @("src/components", "src/lib/client", "src/app", ":!src/components/workflow", ":!src/app/workflow",
         "src/lib/questions.ts", "src/lib/callprep.ts", "src/lib/calls/prep.ts", "src/lib/calls/start.ts",
         "src/lib/talktrack.ts", "src/lib/research/brief.ts", "src/lib/research/company.ts")
# Territory and rep literals. Allowed: none.
git grep -n --untracked -e "East Bay" -e "Nick" -- $lit
# Seed-company literals in reusable code. Allowed: none.
git grep -n --untracked -e "Mary's" -e "World Pantry" -e "True Story" -e "Firebrand" -e "TCHO" -- $lit
# Type sizes (V5): nothing below 13px and no fractional px sizes in CSS. Allowed: none.
git grep -n -E "font-size:[[:space:]]*(([0-9]|1[0-2])(\.[0-9]+)?|[0-9]+\.[0-9]+)px" -- "src/**/*.css"
# Icon sizes (V16): lucide size below 16 outside pills. Allowed: hits inside an element with className containing
# "pill" — each listed with its reason in the owner's handoff; anything else fails.
git grep -n -E "size=\{(1[0-5]|[0-9])\}" -- "src/**/*.tsx"
# No OpenAI.
git grep -n --untracked -i "openai" -- src scripts package.json
# No credentials in the client bundle, the capture outputs (raw API JSON under test-results/**/api/) or the handoff.
Get-ChildItem .next/static -Recurse -File | Select-String -Pattern "sk-ant-[A-Za-z0-9_-]{8,}|(ANTHROPIC|APOLLO)_API_KEY\s*[=:]\s*[`"']?[A-Za-z0-9_-]{8,}" -List
# In test-results and the handoff a key NAME may appear in setup messages; a key VALUE may not.
Get-ChildItem test-results -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.Extension -in ".json", ".md", ".txt", ".html", ".log" } | Select-String -Pattern "sk-ant-|(ANTHROPIC|APOLLO)_API_KEY\s*[=:]\s*[`"']?[A-Za-z0-9_-]{8,}" -List
Select-String -Path docs/pilot/HANDOFF.md -Pattern "sk-ant-|(ANTHROPIC|APOLLO)_API_KEY\s*[=:]\s*[`"']?[A-Za-z0-9_-]{8,}" -List
```

Pass criteria beyond green commands:
- `tests/questions-presupposition.test.ts`, `tests/pilot-callprep-paths.test.ts`, `tests/pilot-rebuild.test.ts`,
  `tests/calls-start.test.ts`, `tests/campaigns-plan.test.ts`, `tests/discover-edit.test.ts`,
  `tests/db-migration-4.test.ts`, `tests/sources.test.ts`, `tests/callprep.test.ts`, `tests/vocabulary-pilot.test.ts`,
  `tests/ui-shared.test.ts`, `tests/facility-type-confirmation.test.ts`, `tests/ui-research-edit.test.ts`,
  `tests/acceptance-data-rebuild.test.ts` (not skipped: `test-results/pilot-baseline/workspace-copy.sqlite` present)
  exist and pass; `tests/review-revalidate-perf.test.ts` passes with the budgets unchanged.
- `docs/pilot/HANDOFF.md` has no open "Requests for other owners" or `## QA findings` entry (each is marked done in
  wave 2.5 or answered with a reason).
- `CREDIBILITY_RULES_VERSION === 3` and migration 4 is the last migration.
- Every wave-1 Guide table row is applied (`tests/workflow-guide.test.ts` green proves the sources exist).
- `docs/pilot/HANDOFF.md` lists what was verified only with fixtures, each with its evidence file (at least: the
  in-territory brief, B6/UB4 — `tests/ui-brief-layout-fixtures.ts`, which must contain a local-target brief with
  `callPrep`; the populated Calls layouts — the regenerated `test-results/acceptance/r2c/populated.json` on fixture data
  (QA3) and E2's populated targets; the returning-rep flow on fixture data — `research-to-call.mjs`).
- `docs/pilot/HANDOFF.md` ends with QA9's `## Pilot summary`.

#### E2. AFTER capture and targets

```powershell
npm run build
npm run acceptance:flow              # regenerates test-results/acceptance/r2c at 1366x768, 840x900, 390x844 (QA3); must run after the build
node scripts/acceptance/pilot-capture.mjs --db test-results/pilot-baseline/workspace-copy.sqlite --out test-results/pilot-after --sizes 1366x768,840x900,390x844 --populated-from test-results/acceptance/r2c --check
node scripts/acceptance/pilot-capture.mjs --db test-results/pilot-baseline/workspace-copy.sqlite --out test-results/pilot-after/zoom --sizes 1366x768 --zoom 125 --long-names --check
(Get-FileHash test-results/pilot-baseline/workspace-copy.sqlite -Algorithm SHA256).Hash   # E807B7F0…4755, unchanged
```

The run must report 0 page errors, 0 blocked non-GET requests (the only allowed write is the Calls screen's POST
`/api/queue/block` on the temp copy) and every target below met (`targets.json` all `pass: true`). Compare against
`test-results/pilot-before/measurements.json`.

| Page | Target (all sizes unless stated) |
|---|---|
| Research | "Find plants" and "Research a company" shortcuts inside the first view at 390×844. "Live research · <date>" appears once on the page when all items share it. Mary's row: `View 2 eligible` + `2 need review`; World Pantry: `0 matches` + `Edit this search`; True Story: `Review 3 held`. |
| Snack matches | 1366×768: ≥ 2 eligible rows with name, fit, route and role in the first view. 390×844: the first eligible row's name, fit and route in the first view. Header vs row Δx ≤ 2 px for every column at 1366. Glossary closed. Row control "Evidence & details". Firebrand fit "Baking and mixing documented here in 2022." with "Packing method unconfirmed" visible in the first view with Evidence & details closed (`data-field="packing-caveat"` beside `data-field="fit"`, not inside a closed disclosure); route line "Company line · Ask for the production or packing manager"; no opening question contains "bagged". TCHO shows a route-age label "Number dated 2021". |
| Snack selected | Bar ≤ 64 px tall (plus safe-area inset) at 390 and one line at 1366; no will-add sentence; last row reachable. Dialog: name field prefilled with the stored search name; commit "Create campaign with 1 facility"; Escape closes, selection kept. |
| Fulfillment (zero) | `Edit this search` visible in the first view, href `/research?edit=<id>#find-similar`; following it (one action) shows the query, reference and read-only territory prefilled, with no non-GET request. |
| Protein (held only) | Held list starts in the first view; glossary closed; directory/map rows under "Sources needing a business name"; named holds first with a missing fact and an "Ask first" question. |
| Firebrand facility | 1366×768: number, routing instruction and the routed question above y = 768. 390×844: name, fact and number above y = 844. Fit sentence appears once on the page (header). No relabel note in call prep. Opener starts "Hi, this is" + the configured rep name. The call-prep block background is `--surface`; only the `.say` callout is `--ref-bg`. The question equals the snack search row's opening question. |
| Directory record | "Verify facility identity" in the first view; no "Production plant · Published" in the first view; the identity sentence occurs once. |
| Mary's brief | Identity line with "Reference site" and "Outside territory", and the primary local-matches control, in the first view at all three sizes. "Add to campaign" in Contact the reference company opens a dialog naming the Reno site, "Reno, NV" and the reference-site note (GET-only). Evidence open: 9 source rows, 0 excerpts visible, 0 literal Markdown links and 0 "meta-og" in summaries; the GOED packet is one row; expanded section ≤ 900 px at 1366. Claim attribution → excerpt focused → back to claim works with the keyboard. |
| Calls (empty) | One empty state (`emptyStatePanels = 1`), heading Δx from h1 ≤ 2 px, primary text matches `^Review \d+ eligible in .+`, the saved-records list shown as secondary with its provenance. |
| Campaigns, Handoffs | One empty state each, heading Δx from h1 ≤ 2 px. |
| Metrics | The counting definition appears once; "How these are counted" present. |
| Calls (populated, from the regenerated `r2c`, all three sizes; fixture-verified, listed in HANDOFF) | In the dial block, `routingInstruction` sits directly under the number (no other element between them); number, route type and role in one group; at least `--space-task` (32 px, 28 at ≤720) between `.say` and `.actions`, with the hairline; due-callback banner line 2 carries the person and the referrer; at 390×844 the last queue item and its outcome controls are reachable. |
| Zoom + long names (`--long-names`, 1366×768 at 125 %) | No horizontal scroll, no overlapping first-view boxes on Research, snack matches, the renamed facility, Mary's brief and Calls; caveats still visible; the selection bar does not cover the last row. |
| All | `./data/sdr.sqlite` hash unchanged; no horizontal page scroll at 390. |

Keyboard-only selection, campaign creation and cancel are proven by `npm run acceptance` (first-use `--keyboard`) and
`tests/ui-browser.test.ts`, not by the view-only capture. Interrupted work (failed-save retry, return to the match
list, campaign filter switching, a returned search keeping its scope) is proven by `acceptance:interrupted` (QA4b) and
`tests/ui-browser.test.ts`.

### F. Critic gaps not applied

None of G1–G34 contradicts a lead decision, so none was rejected. Three were applied with a different mechanism than
the critique proposed, to keep file ownership exclusive (rule 6):
- **G6**: the scans keep reading comments (stricter than skipping them); instead each owner scrubs the listed hits in
  its own files (rule 4 table; tasks BC7, BP13, UR12, UB10, UC9, F3).
- **G14**: labels used by more than one owner (`SEE_WHAT_WAS_REMOVED`, `ASK_FIRST`, `NEEDS_A_NUMBER`, `UNDATED`) are
  wave-0 exports in B3, so two wave-1 blocks never define the same string; owner-only labels go in the owner's block
  as proposed.
- **G29**: the `publisherOf` "X board packet — Company" case goes into `tests/sources.test.ts` in wave 0 (F6), because
  UI-BRIEF owns that file in wave 1; BP11 asserts the read path in its own `tests/pilot-callprep-paths.test.ts`.

### G. Lead answers to the architect's open questions (binding)

1. **Company-research site reason:** new runs say "Site selected by the rep." (no configured name in stored reasons). Stored reasons are not rewritten (decision 7).
2. **No article heuristic for territory names.** Do not add "the" by rule. Phrase every label so the territory name stands alone as a value: e.g. "Local matches · {territory}", "{territory} · N eligible", "Territory: {territory}". Never build "in the {territory}".
3. **"Resume N callbacks due"** opens the campaign with the most due callbacks; a secondary "All due callbacks" link opens the full Calls list. As proposed.
4. **Stored next-action text without the phone number:** accepted, provided every surface that shows the routing instruction also shows the route's number from structured route data (bestRoute / QueueRoute), and no export or CSV reads the number out of next-action text (BE-PLUMBING verifies and notes it in the handoff).
5. **"rep" basis for facility type:** implement it only if a rep-set facility type exists in the current data model (a review decision or the contact/facility form). If none exists, omit the branch entirely (no dead code), and note it in the handoff.
6. **Gate requirements:** the rules-v3 rebuild check must not make the Vitest suite depend on a gitignored file: the test **skips with a clear message** when `test-results/pilot-baseline/workspace-copy.sqlite` is absent; the gate runs it with the file present (and never writes the file: copy it to a temp dir first). The populated Calls screenshots are regenerated by QA after each build, from fixtures, never from `./data`.

7. **Key names in the client bundle (QA finding 8, ruled after gate round 4):** an environment variable NAME is not a credential. Setup messages may say "add APOLLO_API_KEY" in the browser, as the README and setup docs already do. The E1 bundle scan therefore checks for key VALUES with the same pattern as the test-results and handoff scans: an `sk-ant-` prefix followed by key characters, or a key name assigned a value. Gate rounds 1–4 found 0 of either in `.next/static`.
