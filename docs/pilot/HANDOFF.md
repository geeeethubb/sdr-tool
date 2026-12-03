# Pilot pass · handoffs

One section per owner (docs/pilot/IMPLEMENTATION_PLAN.md rule 10). Re-read this file right before you edit it and add
your handoff under your own heading only. Each handoff carries: what changed for the rep, the Guide table, "Tests/scripts
I broke", "Requests for other owners", and what was verified only with fixtures. Wave 2.5 owners add
`## <OWNER> (2.5)` sections. Requests and QA findings are marked done (or answered with a reason) before the gate.

## FOUNDATION

Wave 0. Tasks F1–F12 done. Contracts are in place for every wave-1 owner. Everything here is additive: new API fields
and props are optional, and leaving them out keeps the old behavior.

### What changed for the rep

- Type and spacing (decision 10, `src/app/globals.css`):
  - Page titles are 28 px (26 px at ≤720) through `--fs-title`. Section titles use `--fs-section` (20 px).
  - Pills and `.xsmall` are 13 px (`--fs-tag`). Nothing in globals.css is below 13 px.
  - `.prose` and `.notice` are capped at `--measure` (35em).
  - `--space-task` is 28 px at ≤720 (it was 24). `--pad-row` is 16 px, or 20 px at ≥1100.
  - `.btn` weight is 500. `.btn-primary` stays 600.
  - New utilities: `.grid-list`/`.grid-row`, `.meta`, `.tag`, `.uncertain` (+ `--tint`), `.text-button`, `.btn-danger`,
    `.illus`/`.illus-target`, `.say`, focused-excerpt styles, and `.empty-page`. All are documented in the comment
    block at the end of globals.css.
- Shared badges (`src/components/ui/index.tsx`):
  - `ProvenanceBadge` is now plain metadata: an icon and the words, with no pill. A fixture keeps its warn pill.
  - `EvidenceBadge` is plain text for published and confirmed evidence. A hypothesis shows amber `Uncertain` with its
    words and an icon.
  - The visible words are unchanged ("Live research · Nov 19, 2026", "Published", "Unverified").
  - Pill icons and the source-link external icon are now 16 px (`ICON`).
- Nothing else is visible yet. Wave 1 wires in the vocabulary, questions, call prep and sources modules.

### Contracts delivered (for wave-1 owners)

- `src/lib/api-types.ts`:
  - The B1 block is appended verbatim: `FitLine`, `AskFor`, `CallPrepView`, `CallsStart*`, `AddPlan*`, `AddPreview`,
    `CreateCampaignWithMembersResponse`, `EditSearchDraft` and `BriefDerivedSearch`.
  - Every optional field addition from B1 is in place (`SearchResultView.bestRoute.dates/datedAt` included).
  - The file ends with an empty `// <wave1:BE-PLUMBING>` block.
- `src/lib/types.ts`:
  - New optional fields: `DiscoveryInput.editedFromSearchId`, `BriefContent.talkTrack.unconfirmedNote`, and
    `HandoffFields.nextStep` / `researchToVerify`.
  - `HANDOFF_FIELD_LABELS` gains "Agreed next step" and "Unverified from research" at the end.
  - `CAMPAIGN_NAME_MAX = 80` now lives here. `campaigns.ts` imports and re-exports it, and its local constant is gone.
  - The file ends with empty `<wave1:BE-CONTENT>` and `<wave1:BE-PLUMBING>` blocks.
- `src/lib/client/vocabulary.ts`:
  - Every B3 export is in place.
  - The file ends with five empty marked blocks, in order: BE-CONTENT, BE-PLUMBING, UI-RESEARCH, UI-BRIEF, UI-CALLS.
  - The comment at the old line 277 is scrubbed (it now uses an invented name).
- Three new pure modules, each working and tested:
  - `src/lib/questions.ts` (B4, including `chooseQuestion`).
  - `src/lib/callprep.ts` (B5, including `nextActionLine`).
  - `src/lib/client/sources.ts` (B6).
- Migration 4 `campaign_create_key` is the last migration. `CREDIBILITY_RULES_VERSION` is 3 (bumped once).
- `facilityTypeConfirmation(db, facilityId, judge?)` is exported from `src/lib/review/content.ts` (B13). It copies the
  brief's rule unchanged, and `brief.ts` is not edited.
- `src/components/ui/icons.ts` provides `ICON`, `ICON_LG` and `Icons`. `src/components/ui/hashTarget.ts` provides
  `openHashTarget` and `useHashTarget`.
- `EmptyState` gains `title`, `secondary`, `icon`, `headingLevel` and `state`:
  - With a title it renders the `.empty-page` composition.
  - Without a title it renders the legacy panel.
  - The root carries `data-empty-state` (and `data-state` when given) in both modes.
- New component: `Uncertain`.
- Optional prop declarations, which do nothing yet:
  - `AddToCampaignProps`: `suggestedName`, `subject`, `trigger`.
  - `Evidence.tsx`: `GroupedEvidence.collapsedSources` and `frontPageIds`; `ClaimSource` and `CitedLine` get
    `attribution` and `claimId`.
- `docs/audit/IMPLEMENTATION_PLAN.md` decision 6 has the supersession note.

### Decisions and overrides taken in wave 0 (read before using the contracts)

1. **Lead answer G2 overrides B3's article rule.**
   - `inTerritoryPhrase(name)` never adds "the". It returns `in <name>` verbatim, or `in the territory` when the name
     is unknown.
   - `localMatchesLabel(n, t)` returns `View N eligible · <territory>`, so the name stands alone as a value. It
     returns `View N eligible` when the name is unknown.
   - The F3 test cases follow G2, not the B3 examples.
2. **`STEP_EQUIV` is a superset of the map in `matching.ts`.** It has matching.ts's 5 format→step entries plus these 4:
   `shipping cases→case packing`, `variety packs→kitting`, `pallets→palletizing`, `sealed retail packs→sealing`.
   - The guard reads the map in both directions.
   - When BE-CONTENT switches `matching.ts` to import it, `canonicalKeys` gains those 4 equivalences. If matching
     tests shift, keep the old 5-entry subset locally in `matching.ts`, filtered from the import.
3. **`EvidenceBadge` hypothesis keeps the word "Unverified".** B12 suggested "Unconfirmed", but F9 says to keep the
   visible words identical, and `tests/ui-copy-repeats-dates.test.ts` pins "Unverified". A UI owner may change it
   with that test.
4. **The `"rep"` type basis is never returned (lead answer G5).** No rep-set facility type exists in the data model:
   type status is only ever `published` or `hypothesis`. `"rep"` stays in the frozen return type, but there is no
   branch for it.
   - "Identity unresolved" means `identity_basis = 'unresolved'`, or `review_status = 'needs_review'` with an
     `IDENTITY_REVIEW_CODES` reason.
   - A possible-duplicate hold alone does not block `typeConfirmed`.
   - A verified type with no type evidence gets basis `"accepted"`.
5. **Empty-state class.** B12's "`.empty` page composition" is implemented as `.empty-page`. The legacy `.empty`
   (centered text) is unchanged for old callers. Scripts should select on `data-empty-state`, not the class.
6. **Routing words** come from a local map in `callprep.ts`; `ROUTE_TYPE_LABEL` is unchanged:
   - "Site switchboard" for `facility_switchboard` (BC4 expects this wording).
   - "Direct line", "Email only", "Web contact form only".
   - With no role, the ask-for text is "whoever oversees packing" (no "the").
7. **`fitLine` rules:**
   - It uses at most 3 terms.
   - Site and historical rows win over company-scope rows. "Stated company-wide" is used only when nothing at the site
     supports the line.
   - Rows with scope `unverified` are ignored.
   - A row counts when acceptance is `accepted`, or when its status is rep- or call-confirmed (unless rejected).
   - The year comes only from `publishedAt`.
8. **`researchMatchAction` and pending runs.** For `pending`/`failed` runs with no reviewed counts it returns a
   neutral "Open search". Callers keep their existing state labels for those runs.
9. **`identityLine` and site names.** It omits the site part when the facility name has no " — " suffix (no bare
   "Site" word).
10. **Handoff columns.** Copy text and CSV already carry the two new handoff columns at the END. They stay blank until
    BP9 fills them; `normalizeFields` fills "".

### Guide table

No control is renamed in wave 0. New labels that later owners will surface come from `vocabulary.ts` (B3 exports) and
`callprep.ts`. The `callprep.ts` route words ("Site switchboard", "Direct line", "Email only", "Web contact form only")
first appear when wave 1 wires them in. The owner who wires them lists them in its own Guide table.

### Tests/scripts I edited (and why)

- `tests/ui-settings-shell.test.ts`:
  - The type-scale test now pins 28/26 px titles through `--fs-title`, `--fs-section`, the 35em `--measure` and the
    13 px `--fs-tag`.
  - New check: the `--surface-3` token comment forbids `--text-3` on it.
  - Contrast table extended (V11): `--text-2` on surface/bg/ref-bg/warn-bg; link hover on bg/surface/ref-bg; `--warn`
    on surface.
- `tests/ui-handoff.test.ts:10`:
  - "Every key in HANDOFF_GROUPS" now allows the two new keys to be ungrouped (`PENDING_GROUP_KEYS`, with the
    `// UI-CALLS adds the groups (K41/K42)` note).
  - UI-CALLS removes that allowance once it groups them.
- `tests/calls-handoffs.test.ts:55,146`:
  - The expected draft now has `nextStep: ""` and `researchToVerify: ""`.
  - The copy text's last lines are "SDR owner: …", "Agreed next step:", "Unverified from research:".
- New: `tests/{questions-presupposition,callprep,sources,vocabulary-pilot,db-migration-4,ui-shared,facility-type-confirmation}.test.ts`.

### Requests for other owners

- **UI-CALLS:**
  - Add `nextStep` and `researchToVerify` to `HANDOFF_GROUPS` in `src/components/handoff/fields.ts`, then delete
    `PENDING_GROUP_KEYS` from `tests/ui-handoff.test.ts`.
  - Implement the declared `AddToCampaignProps` (`suggestedName`, `subject`, `trigger`).
  - Use `CAMPAIGN_NAME_MAX` from `@/lib/types` in the picker.
- **UI-BRIEF:** implement the declared Evidence props (`collapsedSources`, `frontPageIds`, `attribution`, `claimId`).
- **BE-CONTENT:**
  - `matching.ts` → import `STEP_EQUIV` from `@/lib/questions` (see decision 2 above).
  - `brief.ts` → `facilityTypeConfirmation(...).typeVerified`.
- **BE-PLUMBING:**
  - Migration 4 is ready (`campaigns.create_key` and a partial unique index).
  - `src/lib/campaigns/index.ts` still re-exports `CAMPAIGN_NAME_MAX` from `campaigns.ts`, which is now the same
    constant.
- **QA:**
  - `tests/dates-workspace-zone.test.ts:86` fails with expected "2026-11-19", received "2026-11-20".
  - It already failed in the baseline run before any wave-0 change, in a full run at 02:07 local on 2026-11-20. It is
    clock- or zone-dependent and unrelated to this pass.
  - It is the only red test in the full Vitest run after wave 0 (1805/1806 pass). Please triage it.

### Checks run

- `npm run typecheck`: clean.
- Full `npx vitest run` (PowerShell): 107 files, 1805 passed, 1 failed (the pre-existing `dates-workspace-zone` case
  above).
- Each browser suite run alone: `ui-browser` 13/13, `ui-facility-layout` 5/5, `ui-research-brief-layout` 6/6,
  `ui-research-layout` 14/14, `workflow-browser` 13/13.
- E1 literal, type-size, icon-size and OpenAI scans on FOUNDATION's files: no hits.
- `npm run build` was not run, because only QA and the gate run builds (concurrent `.next` builds collide).

### Verified only with fixtures

- Every wave-0 module is unit-tested on invented inputs only:
  - questions, call prep and sources: pure tests;
  - migration 4 and `facilityTypeConfirmation`: temp SQLite databases.
- The corpus question table in `tests/questions-presupposition.test.ts` mirrors the eight saved-corpus questions and
  their published tags under invented site names. The result matches the C1 analysis: 7 rejected, 1 passes.
- No browser capture was run on the workspace copy in wave 0.

## BE-CONTENT

Wave 1. Tasks BC1–BC7 done. Every change is in BE-CONTENT's files. The new exports are additive, and no frozen signature
changed.

### What changed for the rep

- **Questions never name an unconfirmed step (BC1, BC2, C1, C3).** This covers the brief talk track, its follow-ups,
  the next step and the generated questions.
  - The question comes from `chooseQuestion`, in this order:
    1. Stored research questions, newest first.
    2. The request's hint.
    3. A generated question.
  - Each candidate is used only when `usableQuestion` passes against the site's confirmed values (verified status plus
    accepted evidence, the same set as `acceptedFacilityTags`).
  - A generated question asks about a case, kit or pallet step only when that step is confirmed. Otherwise it asks the
    open question: "How do finished crackers get packed for shipping today?" (or "… for wholesale orders today?" when
    the site's accepted quotes mention wholesale or retail partners).
  - On an unresolved site, only a usable stored or hint question becomes a follow-up. A generated packing question is
    never added there.
- **The reception opener is the same in the brief and in Calls.** `buildTalkTrack` uses `callprep.receptionOpener`:
  "Hi, this is {SDR_NAME} with Formic. I'm trying to reach whoever oversees packing at the {site}. Are you the right
  person?"
  - {site} is the facility name's " — " suffix ("Alameda Point bakery"), or else "{City} {noun}".
  - The rep name always comes from configuration.
- **Brief open questions:**
  - An unconfirmed handling step is asked once: "Is case packing done at this site — and if so, by hand or on a
    machine?" Pack formats get "Are products packed in {format} at this site — and if so, …". The step's separate
    "Is X done at this site?" is dropped, and so is its pack-format partner's question (kitting ↔ variety packs).
  - "Is X done by hand today?" stays only for a confirmed step.
  - The volume question names cases or kits only when they are confirmed. Otherwise it reads "How much finished
    product goes out on a typical production day?" or "How many orders go out on a typical day?".
- **`talkTrack.unconfirmedNote`** is "Packing method unconfirmed" in two cases: a packing step on record is not
  confirmed (bagging?, case packing?), or no packing step is confirmed at all. The rule is `callprep.packingNote`.
- **Key unknown:** "Packaging step unconfirmed: no source says how crackers are packed for shipping at Reno, NV." It
  used to presuppose shipping cases.
- **Stored next action** (search rows and the saved public-records list; BC4) uses one format: the routing instruction,
  then the kind of date. The number is never in the text.
  - "Company line · Ask for the Alameda Point bakery, then the production or packing manager · page date unknown,
    retrieved Nov 18, 2026"
  - "Site switchboard · Ask for the wholesale packing or production lead · dated Feb 27, 2024"
  - "Direct line · Dana Ruiz (Fixture), Production manager · confirmed by rep Nov 19, 2026"
  - Role words drop a parenthetical research note. "Packaging lead (name not published)" becomes "packaging lead".
  - A held contact name is never used. A rep-set name replaces the stored one.
  - The no-route text and the "Verify who operates … before calling — " prefix are unchanged.
- **Corpus and batch hints (BC3):** seven saved-corpus questions and the three first-batch hints were replaced with
  C4's wording. Peerless is unchanged.
  - New question rows cite no source (README text is not a claim) and are not added again when the same text is
    already stored.
  - Old rows are never edited or deleted. The guard and the newest-first order make the new row win.
- **Literals (BC7):**
  - New site selections say "Site selected by the rep." Stored reasons are not rewritten.
  - The territory-name fallback in `brief.ts` is "the territory".
  - The comments in `talktrack.ts`, `brief.ts` and `company.ts` are scrubbed. The E1 literal scan prints nothing for
    those three files, `questions.ts` or `callprep.ts`.
- **Rules-v3 rebuild (BC5):** `ensureWorkspace` on a v2 workspace rewrites stored brief content and next actions
  through the guarded path. The opener uses the current `SDR_NAME`.
  - It keeps brief ids, every evidence row (byte-identical), campaign members and review decisions.
  - It audits `credibility_rebuild` with the previous content, and a second pass returns total 0.
  - `tests/pilot-rebuild.test.ts` checks all of this.
  - `revalidate.ts` and `bootstrap.ts` needed no change.

### Final strings (saved corpus, offline, temp DB; for UI-GUIDE ch4 / `samples.ts` and QA)

- **Mary's-like brief (slot 1, Reno plant):**
  - Opener: "Hi, this is {SDR_NAME} with Formic. I'm trying to reach whoever oversees packing at the Reno plant. Are
    you the right person?"
  - Question: "How do finished crackers get packed for shipping today?"
  - Next step: "Call Dan Robinson on the direct business line (289) 925-8633 and ask: “How do finished crackers get
    packed for shipping today?”"
  - Open questions: "Is case packing done at this site — and if so, by hand or on a machine?", "How much finished
    product goes out on a typical production day?", "How many people work that step per shift?"
  - `unconfirmedNote`: "Packing method unconfirmed".
- **Firebrand-like (Alameda Point bakery):**
  - Question everywhere (brief path / `chooseQuestion`): "How do finished loaves get packed for wholesale orders
    today?"
  - Opener: "… whoever oversees packing at the Alameda Point bakery. Are you the right person?"
  - Stored next action: "Company line · Ask for the Alameda Point bakery, then the production or packing manager ·
    page date unknown, retrieved Nov 18, 2026".
  - The ch4 example should use this question. It replaces "How are bagged loaves grouped into wholesale orders?".
- **World Pantry (slot 2, unresolved Newark site):**
  - The opener verifies the site, as before.
  - Follow-ups: "What gets packed and shipped from the Newark site today?", "Who would know what work happens at that
    site day to day?" The old "Who oversees packing when the same assortment runs for several customers?" is gone.
- **True Story (slot 3, Courage Fairfield plant):**
  - Question: "How do sliced deli products get packed for shipping in Fairfield today?"
  - Opener: "… at the Fairfield plant. …"
- **`SAMPLE_OPENER`** (`src/components/workflow/samples.ts`, generic Alameda plant) now evaluates to "Hi, this is
  Nick with Formic. I'm trying to reach whoever oversees packing at the Alameda plant. Are you the right person?"
  - `samples.ts` still passes the literal `sdrName: "Nick"`.
  - UI-GUIDE: keep it inside a labeled Example, or pass the configured name (C10).

### New exports (additive; for other owners)

- `src/lib/questions.ts`:
  - `generatedQuestion({ confirmed, steps?, product?, plural?, channel? })` is B4's step 3.
  - `chooseQuestion` now calls it. Its signature is unchanged.
- `src/lib/callprep.ts`:
  - `packingNote({ confirmed, unconfirmed? })` is the talk-track and brief packing caveat.
  - `roleText` now drops parentheticals.
- `src/lib/talktrack.ts`:
  - `TalkTrackInput` gains `facilityName`, `confirmed`, `unconfirmed` and `channel`.
  - `TalkTrack` gains `unconfirmedNote`.
  - `SITE_WORD` was removed (unused).
- `src/lib/research/brief.ts`: `routeDateClause(db, route)` (the date words `routeSummary` uses), `storedQuestionsOf`
  and `unconfirmedHandlingQuestion`.
- `src/lib/review/content.ts`:
  - `sitePhraseFor(db, facilityRow, judge?)` uses the same inputs as `prep.ts`: `facilityDisplayName`, the raw
    facility type and the accepted tags.
  - `routeNextAction(db, facilityRow, route, { role?, judge? })` builds the stored next-action line.
  - `nextActionText(db, f, verifySite, judge?)` gains an optional judge.

### Decisions and deviations (read before wave 2)

1. **`chooseQuestion` step 3 was tuned (BC6).** It now runs `generatedQuestion`: a guarded case, kit or pallet question
   for a confirmed step, then `packingQuestion`.
   - Why: BC1 keeps the case, kit and pallet questions for confirmed steps, and the Bayline positive controls must
     stay green.
   - Effect: the per-search "focus" question is gone. One question per site appears in every search, Calls and the
     facility page (decision 6).
   - `discovery-claude-status`'s two-seed test now expects the same question in both searches.
   - The pallet wording no longer names cases: "How does finished product get onto pallets at the end of the line
     today?"
2. **Product for the question.** It is the first accepted product tag (B4). The fixture Bayline row now asks "Once the
   pretzels are packed, …", where it used to say crackers.
3. **`matching.ts` imports `STEP_EQUIV`** but keeps its original 5 format→step pairs as a subset. Adding "shipping
   cases", "pallets", "variety packs" or "sealed retail packs" would broaden criteria and loosen eligibility.
4. **Packing caveat rule (`packingNote`).** Firebrand's 2022 equipment list confirms flow wrapping. A rule of "no
   confirmed packing step → caveat" (BP's local `hasConfirmedPackingStep` in `prep.ts`) therefore gives no caveat for
   Firebrand. `packingNote` also raises it when a packing step on record is unconfirmed, which is the same rule as the
   fit line's caveat. See the request to BE-PLUMBING.
5. **The saved public-records list keeps its loader-written next action.** `computeResult` leaves `next_action` as it
   is for `saved_records`. Its rewrite therefore comes from the corpus reload, which the `corpus.json` change forces
   once on the real workspace (hash change). Discovery rows are rewritten by `revalidateSearchResults`.
6. **G5 ("rep" type basis):** unchanged from FOUNDATION. There is no branch, because no rep-set facility type exists.
   `brief.ts` now uses `facilityTypeConfirmation(...).typeVerified`.

### Guide table

No control was added or renamed, and no vocabulary label was added (the BE-CONTENT block in `vocabulary.ts` is still
empty). Wording that the guide quotes changed as follows:

| Page | Old | New | Accessible name | Source | When |
|---|---|---|---|---|---|
| Brief call prep / talk track | "Hi, this is {rep} with Formic. Who oversees packaging at the {City} plant?" | "Hi, this is {rep} with Formic. I'm trying to reach whoever oversees packing at the {site}. Are you the right person?" | (text) | `callprep.receptionOpener` via `talktrack.buildTalkTrack` | verified site |
| Brief question / next step | stored or hint question verbatim | guarded `chooseQuestion` result (strings above) | (text) | `questions.chooseQuestion` | verified site |
| Brief open questions | "Is {step} done by hand today?" for any accepted-strength step | "Is {step} done at this site — and if so, by hand or on a machine?" for an unconfirmed step | (text) | `brief.unconfirmedHandlingQuestion` | step not confirmed |
| Match rows / saved list "next action" | "Facility switchboard · dated … — ask for the plant manager" | "Site switchboard · Ask for the plant manager · dated …" (company line: "Company line · Ask for the {site}, then {role} · …") | (text) | `callprep.nextActionLine` via `content.routeNextAction` | row with a phone route |
| Brief packing caveat | — | "Packing method unconfirmed" (`talkTrack.unconfirmedNote`) | (text) | `PACKING_UNCONFIRMED` (wave 0) | packing step unconfirmed |

### Tests I edited (my files)

- `tests/review-briefs.test.ts`:
  - The opener is now `receptionOpener`, and the brief fixture site reads "Reno site" from the name suffix.
  - Guarded follow-ups and hints. The verb-agreement test now pins `packingQuestion`, with "Once … are packed" kept
    as the case-packing positive control.
  - New BC2 block: a bakery with a presupposing stored question, newest-usable-first and the hint fallback, and a
    confirmed-step positive control.
- `tests/company-brief.test.ts`: Mary's open questions, question, opener, next step and key unknown; Peerless open
  question.
- `tests/discovery-saved.test.ts`:
  - Updated expectations: Mary's question, Firebrand's next action and Firebrand's question.
  - New assertions: every corpus question passes the guard for its facility (BC3), and saved briefs presuppose
    nothing (BC2).
- `tests/discovery-fixture.test.ts`, `tests/discovery-claude-status.test.ts`, `tests/discovery-matching.test.ts`,
  `tests/review-classify.test.ts`: next-action format. The fixture's opening question names pretzels; the two-seed
  test expects the same question in both searches.
- `tests/batch-bootstrap.test.ts`:
  - README question rows cite no source.
  - New test: a changed README question adds a row and keeps the old one, and an unchanged question is not
    duplicated.
  - Saved-list next actions are in the new format, with no number.
- `tests/callprep.test.ts`: `packingNote`; `roleText` parentheticals.
- `tests/questions-presupposition.test.ts`: `generatedQuestion` and `chooseQuestion` step 3.
- New: `tests/pilot-rebuild.test.ts`.

### Tests/scripts I broke (outside my files; old → new expectation)

Each failure below is a wording change. I verified the persistence one on a temp copy: with the new regex the cascade
clears.

- `tests/acceptance-data-new.test.ts`:
  - `:492`: "Is case packing done by hand today?" → "Is case packing done at this site — and if so, by hand or on a
    machine?" (case packing is a hypothesis at that site).
  - `:518`: World Pantry follow-ups `/packing/` → `/pack/`. The follow-up is now "What gets packed and shipped from the
    Newark site today?".
  - `:534`: `/^Company line · page date unknown, retrieved Nov 18, 2026/` → `/^Company line · Ask for the Alameda Point
    bakery, then the production or packing manager · page date unknown, retrieved Nov 18, 2026/`.
- `tests/acceptance-data-saved.test.ts`: `:244` gets the same change as new `:492`, and `:340` the same as new `:534`.
- `tests/acceptance-data-persistence.test.ts`:
  - `:128`: `/^Direct business line · Dana Ruiz \(Fixture\) · confirmed by rep Nov 19, 2026/` → `/^Direct line · Dana
    Ruiz \(Fixture\), Production manager · confirmed by rep Nov 19, 2026/`.
  - `:349`: `/rep-confirmed\): \(510\) 555-0188/` → the same new regex as `:128`. This is the saved public-records row
    after the corpus reload.
  - The other 6 failures in that file cascade from these two.
- `tests/workflow-copy.test.ts:115` (UI-GUIDE): `SAMPLE_OPENER` → "Hi, this is Nick with Formic. I'm trying to reach
  whoever oversees packing at the Alameda plant. Are you the right person?"
- `tests/workflow-facts.test.ts:184` (UI-GUIDE): the chapter-2 World Pantry follow-up `/assortment runs for several
  customers/` → "What gets packed and shipped from the Newark site today?"
- Not failing, but stale: the static fixture strings in `tests/ui-brief-layout-fixtures.ts:189-191` and
  `tests/ui-brief-render-fixtures.ts:62,169-172` still carry the old opener, question and key-unknown wording
  (UI-BRIEF, optional).
- Scripts: a grep of `scripts/**` found no old opener, question or next-action wording.

### Requests for other owners

- **BE-PLUMBING:**
  1. In `src/lib/calls/prep.ts`, compute `questionCaveat` with `callprep.packingNote({ confirmed, unconfirmed })` (the
     site's unconfirmed step values) instead of the local `hasConfirmedPackingStep`. With flow wrapping confirmed,
     the local rule returns null for Firebrand, which breaks BP1's accept and E2's caveat target. It also lets the
     brief and Calls agree.
  2. Have `discovery.ts` `nextActionFor` call `content.routeNextAction(db, facilityRow, route)` so all three writers
     agree byte-for-byte. Alternatively, use `brief.routeDateClause`: `prep.ts`'s `routeDateClause` returns null for
     import and Apollo routes, where the stored text says "from CRM import …" or the Apollo word.
  3. G4: confirm that no CSV or export reads the phone number from `next_action` (it no longer contains one).
  4. Typecheck currently fails in `tests/calls-fixtures.ts:339` (BE-PLUMBING's file).
- **UI-GUIDE:** update `samples.ts` and ch4 to the strings above, plus `workflow-copy:115` and `workflow-facts:184`.
- **UI-BRIEF:** optionally show `talkTrack.unconfirmedNote` beside the brief question when `callPrep` is absent (the
  fallback path).
- **QA:** apply the "Tests I broke" entries above. QA7's invariant (`unsupportedPresuppositions(text,
  acceptedFacilityTags) == []`) holds for the saved-corpus briefs (asserted in `discovery-saved`).

### Checks run

- `npm run typecheck`: no errors in BE-CONTENT files. Two errors remain, both in files mid-edit by other owners:
  `tests/calls-fixtures.ts:339` (BE-PLUMBING) and `tests/ui-campaigns.test.ts:112` (UI-CALLS).
- My 17 test files (PowerShell `npx vitest run …`): 219/219 pass. `review-revalidate-perf` passes with the budgets
  unchanged.
- Neighbouring BE-PLUMBING suites (`calls-*`, `campaigns-*`, `pilot-callprep-paths`, `discovery-review-fixes`,
  `company-*`, `batch-runs`, `review-held-rows`, …): 23 files, 221/221 pass.
- Full non-browser run: failures only in the files listed under "Tests/scripts I broke" and in UI owners' files
  mid-edit (`ui-*`, `workflow-guide`, `workflow-state`), plus the pre-existing `dates-workspace-zone:86`. I made no UI
  change, so I did not run the browser suites.
- E1 literal scans on `talktrack.ts`, `brief.ts`, `company.ts`, `questions.ts` and `callprep.ts`: no hits. OpenAI
  scan on my files: none.

### Verified only with fixtures

- The rules-v3 rebuild ran on a temp DB: the saved corpus plus a seeded legacy brief, question row and old-format next
  actions (`tests/pilot-rebuild.test.ts`). It was not run on `test-results/pilot-baseline/workspace-copy.sqlite`
  (QA7's `acceptance-data-rebuild`).
- The final strings above come from the saved corpus on a temp DB, offline.

## BE-PLUMBING

Wave 1. Tasks BP1–BP13 done. Every change is additive: new API fields are optional, and every old field keeps its
meaning.

### What changed for the rep

- **One call prep everywhere (BP1–BP3, BP8).** `buildCallPrep` in `src/lib/calls/prep.ts` builds the call prep
  live from stored records. It never copies a stored brief opener or question. Calls (`QueueItem.callPrep`), the
  facility record (`FacilityDetail.callPrep`) and the brief (`BriefView.callPrep`) get the same object, so they show
  the same strings.
  - Prospects in Calls open with the reception opener ("Hi, this is {SDR_NAME} with Formic. I'm trying to reach
    whoever oversees packing at the {site}. Are you the right person?"). The first follow-up is THE question from
    `chooseQuestion`. A stored question that names an unconfirmed step (for example, "bagged loaves") is never asked.
  - Callbacks and referrals keep their personal opener. Its area phrase ("packaging at the Alameda plant") now uses
    the site's confirmed tags only.
  - The voicemail is built live and always names the current `SDR_NAME`. A brief's stored voicemail is no longer
    reused.
- **Match rows (BP4).** Each row gains:
  - `fit` (eligible rows only);
  - `routeLine` ("Company line · Ask for the production or packing manager"; an eligible row with no phone route gets
    "Ask for …");
  - `askForKind`, `bestRoute.datedAt` (the page date only, for "Number dated 2021") and `campaigns` (active
    campaigns of the site).
  - Held rows also gain `heldGroup`, `missingFact`, `verifyQuestion` and `identitySource`. A directory, map, job post
    or tagline page is `needs_business_name` even when it has a suggested name; the name only appears inside the
    question.
  - `openingQuestion` is THE question for a verified site (the same as Calls and the facility page). For an identity
    hold it is the identity question.
- **Stored next action (BP4 with BC4).** `discovery.nextActionFor` now calls `content.nextActionText`, which is
  BE-CONTENT's writer. A run and the next revalidation therefore store byte-identical text: "Company line · Ask for
  the Alameda Point bakery, then the production or packing manager · page date unknown, retrieved Nov 18, 2026". It
  contains no phone number.
- **Facility record (BP3).**
  - `facility.typeConfirmed` and `typeBasis` come from `facilityTypeConfirmation`.
  - `tags[].acceptance` comes from `tagStrength`.
  - `MatchReasonView.fit` is added.
  - Stored `question` evidence is marked `kind: "research_note"`. This is done once in `read.toEvidenceView`, so it
    holds on every path (facility, brief, match rows).
  - GET `/api/facilities/[id]?searchId=` picks the fit from the search the rep came from.
- **Brief (BP8).**
  - `role` is `reference`, `local_target` or `needs_site`. An out-of-territory brief that seeds no search has no role.
  - Each derived search gains `removedCount`, `callableCount`, `territoryName` (from the search's own snapshot),
    `connects` ("snacks & bakery · baking, mixing") and `editable`.
  - `callPrep` is added.
- **Calls start (BP6).** New GET `/api/calls/start` → `CallsStartView`. It is read-only and scoped to the active
  territory.
  - Counts are distinct canonical facilities. Across searches it takes the union, never a sum.
  - `dueByCampaign` always sums to `dueCallbacks`. A site in two campaigns is attributed to the campaign it joined
    first.
- **Campaigns (BP7).** One planner, `planAdd`, serves the preview and the commit:
  - GET `/api/campaigns/add-preview?ids=&from=` → `AddPreview`. It is read-only. The suggested name is the stored
    search name, verbatim.
  - POST `/api/campaigns` with `facilityIds` creates the campaign and adds the members in one transaction. It is
    idempotent per `requestKey` (migration-4 `create_key`):
    - 201 `created: true`;
    - 200 `created: false` on a replay, with the original counts read from the first `add_members` audit row;
    - 409 `nothing_to_add` (details: the plan). No campaign row is created and the key stays usable.
  - `addMembers` returns `plan` and `alreadyPresentFacilityIds`.
  - GET `/api/campaigns` adds `dueCallbackCount`.
  - Out-of-territory, reference, do-not-contact, customer and no-number sites stay addable. Each carries a note.
- **Edit this search (BP5).**
  - POST `/api/discover` accepts `editedFromSearchId`. It returns 400 when that names no saved search. The id is
    stored in the run input as lineage only. The request always creates a new run and search; it never retries.
  - `SavedSearchView.editDraft` is null for saved-records lists.
  - `SavedSearchSummary.editedFromSearchId` and `editedFromName` are added.
- **Handoffs (BP9).**
  - `nextStep` is the meeting's own note. It no longer repeats in Notes.
  - `researchToVerify` reads: "Not confirmed on a call: Baking (documented at the site, 2022); Packing method
    unconfirmed (bagging, case packing)." Anything confirmed by a rep or on a call is left out. It uses the same
    caveat source as the fit line.
  - A meeting booked on a due callback appends "Earlier: Nov 18 · Front desk — … (referred by … to …)" to Notes,
    within the 4,000-character limit.
  - The CSV appends "Agreed next step" and "Unverified from research" after "Handoff ID", so every earlier column
    keeps its position. A blank owner stays blank.
- **Workspace (BP10).** `WorkspaceView.territory` is `{ id, name, zoneCount }`, from `getActiveTerritory`.
- **Sources (BP11).** `SourceView.publisher` is `publisherOf(...)`. For example, "Test State board packet — Granite
  Test Crackers, Inc." becomes "Test State board packet".
- **Literals (BP13).**
  - `src/app/api/batch/launch/route.ts:3` is scrubbed. The "Nick" comments in `src/lib/calls/*`, `read.ts` and
    `discovery.ts` are scrubbed too.
  - The E1 literal scan over my files now prints one hit: the configured-rep fallback `return
    env.SDR_NAME?.trim() || "Nick"` (`src/lib/calls/common.ts:20`). It is outside the E1 `$lit` paths and mirrors
    `research/providers.ts:135`. It is a decision-13 workspace default, reported and not changed, because dozens of
    tests in other owners' files rely on it.

### New exports (for other owners)

- `src/lib/calls/prep.ts`:
  - `buildCallPrep`, `buildCallPrepWithInputs`;
  - `callRouteFor` (route + contact + `askFor`, the queue's rule);
  - `roleContact`, `isSwitchboardRoute`, `pickRoute` (moved from `queue.ts`);
  - `siteContacts`, `askForOf`, `defaultRoleFor`;
  - `questionInputs`, `siteQuestion`, `searchOperatingQuestion`;
  - `fitForResult`, `whyThisSite`, `routeDocumentDate`.
- `src/lib/calls/start.ts`: `getCallsStart` and `dueCallbacksByCampaign`.
- `src/lib/read.ts`: `searchFacilitySets` and `searchEligibleSets`. `searchCounts` now uses them; the counts are
  unchanged.
- `src/lib/campaigns`:
  - `planAdd`, `addPreview`, `createCampaignWithMembers`;
  - `parseAddPreviewQuery`, `MAX_SELECTION` (200).
- `src/lib/calls/handoffs.ts`: `researchToVerifyFor` and `HANDOFF_FIELD_MAX`.
- `src/lib/calls/common.ts`: `storedQuestions` now returns every stored question, newest first (`Map<id,
  string[]>`).
- `src/lib/client/vocabulary.ts`, my block:
  - `CAVEAT_COMPANY_LINE`, `CAVEAT_IDENTITY_UNRESOLVED`, `CAVEAT_HELD_FOR_REVIEW`, `CAVEAT_NO_STREET_ADDRESS`;
  - `historicalEvidenceLabel(year)`;
  - `NOT_CONFIRMED_ON_CALL`.

### Decisions (read before using)

1. **Site verified.** `siteVerified` uses the brief's rule: a street address, `typeVerified`, and not
   `needs_review`. When it is false:
   - `verifyQuestion` is `identityQuestion(...)` and `opener` is `verifyOpener`;
   - `question` is null;
   - the caveat is "Identity unresolved" for an identity hold, else "Held for review", "Street address unknown" or
     `TYPE_UNCONFIRMED`.
2. **Restrictions.**
   - `dnc`: opener and question are null.
   - `customer`: "Formic customer — route through {owner}".
   - `needs_review`: only for a record linked as the same site ("call it from that record").
   - `needs_number`: no callable route.
3. **`questionCaveat`** comes from `callprep.packingNote({ confirmed, unconfirmed })`. Here `unconfirmed` is the
   site's hypothesis step tags plus the fit result's unconfirmed list. It applies only when the question is about
   packing. This is BE-CONTENT's request 1: a confirmed flow-wrapping step no longer hides a hypothesis bagging step.
4. **Ask-for** is the queue's rule: the best route's contact, else `roleContact` (the brief's target role, else the
   site's contacts by priority), else the facility type's role ("packaging manager"). The legacy
   `SearchResultView.askFor` string is unchanged (named contact with a published title, else the role). The new
   `routeLine` and `askForKind` carry the shared rule.
5. **The B4 "hint" for a search** is `operatingQuestion` in the search's run input. No stored definition sets one
   today, so in practice the order is stored question → generated question.
6. **Time zone** comes from `routeClock` in `src/components/facility/facilityModel.ts`, imported read-only
   (rule 3 protects that export). A documented zone wins; otherwise the site's zone, scope "route" for a site
   switchboard and "site" for anything else.
7. **Calls start sources** include held-only and zero-result succeeded searches after the eligible ones (B1 order).
   Pending and failed searches with no counts are left out. A search with no territory recorded is kept, because its
   counts only include inside facilities.
8. **Create-with-members** without `facilityIds` keeps the old 201 `CampaignView`. `requestKey` is ignored there.
   Unknown facility ids are a 400 (as `addMembers` already did). The preview lists them in `plan.unknown`.
9. **K39 "(company line)" after the phone:** not added. `contactPhone` stays the bare dialed number so the CRM
   import parses it. K39 was already done.
10. **G4 verified.** No export, CSV or script reads a number out of next-action text:
    - match rows show `bestRoute.phoneDisplay` / `facility.bestPhone`;
    - Calls and the facility page show `QueueRoute` / `callPrep.route`;
    - the handoff CSV phone is the dialed number.

### Guide table

No control is renamed. These new server strings reach the screen through the UI owners' components; UI-GUIDE
quotes them from these sources.

| Page | Old label | New label | Accessible name | Source | When it shows |
|---|---|---|---|---|---|
| Calls, facility, brief call prep | "Hi, this is Nick with Formic. Who oversees packaging at the Alameda plant?" | "Hi, this is {SDR_NAME} with Formic. I'm trying to reach whoever oversees packing at the {site}. Are you the right person?" | text | `callPrep.opener` (`callprep.receptionOpener`) | verified site, not DNC |
| Calls, facility | — | "Company line · Ask for the production or packing manager" | text | `callPrep.routeLine` (`callprep.routingInstruction`, row form) | a phone route exists |
| Calls, facility | — | "Company line · Ask for the Alameda Point bakery, then the production or packing manager" | text | `callPrep.routingInstruction` (call form) | a phone route exists |
| Calls, facility, brief | — | "Company line", "Identity unresolved", "Held for review", "Street address unknown", "Historical evidence (2022)", "Number dated 2021" | text | `CAVEAT_*`, `historicalEvidenceLabel`, `routeAgeLabel` (vocabulary) | per caveat rule above |
| Match list (held) | — | "Business name at 221 7th St, Oakland" / "Who operates …" / "Evidence that sausages are made here" | text | `SearchResultView.missingFact` | held rows |
| Handoff | — | "Not confirmed on a call: …" | text | `NOT_CONFIRMED_ON_CALL` + `researchToVerify` | research left to verify |

### Tests I edited or added (my files)

- New:
  - `tests/pilot-callprep-paths.test.ts`: BP1, BP3, BP8, BP11 and BP12, including the brief's rebuilt question ==
    `callPrep.question`, and next actions in one format.
  - `tests/calls-start.test.ts`: union not sum, linked duplicate counted once, outside territory and other
    territories, ranking, provenance, `dueByCampaign` 2/1, states, and read-only (every table's row count, and the
    route).
  - `tests/campaigns-plan.test.ts`: preview == commit, replay 200 `created: false` with the original counts, 409 with
    no row, a failure leaving nothing, the linked pair, the notes, duplicate names, and the 400s.
  - `tests/discover-edit.test.ts`: new run and search, the original untouched, lineage, the " · from brief:" tail,
    GET never writes, and the 400.
- `tests/calls-fixtures.ts`: appended `seedBakeryMatch` (invented names). Existing helpers are unchanged.
- `tests/calls-queue.test.ts:163-247`:
  - the stored brief opener, question and voicemail are not used verbatim;
  - the opener and first question equal `callPrep`'s;
  - `SDR_NAME=Dana` → "Hi, this is Dana …";
  - the direct-line test now expects the reception opener and the contact ask-for.
- `tests/calls-facility.test.ts`: `callPrep` == `buildCallPrep`, `typeConfirmed`/`typeBasis`, `tags[].acceptance`,
  and a new directory-record case.
- `tests/calls-handoffs.test.ts`:
  - `researchToVerify` in the expected draft;
  - the CSV header with the two columns after "Handoff ID";
  - new `nextStep`, `researchToVerify` and "Earlier:" cases.
- `tests/campaigns-members.test.ts` and `tests/campaigns-routes.test.ts`: `dueCallbackCount`, `plan`,
  `alreadyPresentFacilityIds`.
- `tests/review-held-rows.test.ts`: held fields, a directory with a suggested name, weak evidence, possible duplicate.
- `tests/discovery-review-fixes.test.ts:146`: the next-action regex → `/^Site switchboard · Ask for .+ · dated /`.
- `tests/batch-runs.test.ts`: `workspaceView.territory`.

### Tests/scripts I broke (outside my files; old → new expectation)

These are the next-action wording changes shared with BE-CONTENT's BC4. BE-CONTENT's handoff lists the same entries
with exact regexes:

- `tests/acceptance-data-new.test.ts:534` and `tests/acceptance-data-saved.test.ts:340`: `/^Company line · page date
  unknown, retrieved Nov 18, 2026/` → `/^Company line · Ask for the Alameda Point bakery, then the production or
  packing manager · page date unknown, retrieved Nov 18, 2026/`.
- `tests/acceptance-data-persistence.test.ts:128` and `:349`: `/^Direct business line · Dana Ruiz …/` → `/^Direct
  line · Dana Ruiz \(Fixture\), Production manager · confirmed by rep Nov 19, 2026/`. The other 6 failures in that
  file cascade from these two.

No script pins the old opener, CSV header or next action:

- `scripts/acceptance/capture.mjs:479` checks only that the next action is NOT "Facility switchboard…", which still
  holds.
- `scripts/e2e-api.mjs:180` checks only that an opener exists.

The other red files in the full run belong to other owners' in-progress work:

- `workflow-*` (UI-GUIDE, wave 2);
- `ui-copy-dedupe:323,328` and `ui-research-citations:376,413` (ResultRow markup);
- `workflow-state:130,226`;
- `acceptance-data-new:492,518` and `acceptance-data-saved:244` (BE-CONTENT brief wording);
- `dates-workspace-zone:86`, which was already red before wave 0.

### Answers to requests addressed to BE-PLUMBING

- **FOUNDATION:** migration 4 is used (`create_key`). `campaigns/index.ts` re-exports `CAMPAIGN_NAME_MAX` and now
  also `MAX_SELECTION`.
- **BE-CONTENT:**
  1. Done: `questionCaveat` uses `packingNote` (test in `pilot-callprep-paths`).
  2. Done: `discovery.nextActionFor` = `content.nextActionText(db, f, false)`, so the text is byte-identical. My
     duplicate `routeDateClause` was removed.
  3. Done: G4 verified (decision 10 above).
  4. Done: the typecheck error in `tests/calls-fixtures.ts` is fixed.
- **UI-CALLS:** every route and field on the list is implemented:
  - `/api/calls/start`;
  - `/api/campaigns/add-preview`;
  - create-with-members with `requestKey`;
  - `dueCallbackCount`;
  - `QueueItem.callPrep`;
  - `plan.facilities[].outcome` and `canonicalId`.

### Requests for other owners

- **BE-CONTENT:** `callprep.sitePhrase` with a bare-place suffix ("Courage-like Plant — Fairfield") produces "the
  Fairfield" in the opener ("…oversees packing at the Fairfield."). Consider appending the noun when the suffix is
  only a place name ("Fairfield plant"). Real names ("— Alameda Point bakery", "— Reno plant", "— Oakland site") are
  fine.
- **UI-RESEARCH:** render `routeLine` beside the number. Use `askForKind` to style a person against a role. Group held
  rows by `heldGroup`, and show `missingFact` and `verifyQuestion` (`ASK_FIRST`) and `identitySource`. Use
  `bestRoute.datedAt` with `routeAgeLabel`. Use `campaigns` for the "In {name}" links. Use `editDraft` for the
  `?edit=` form and POST `editedFromSearchId`.
- **UI-BRIEF:** fetch the facility with `?searchId=` from `?from=search:<id>`. Use `callPrep`,
  `facility.typeConfirmed`/`typeBasis`, `tags[].acceptance`, `EvidenceView.kind === "research_note"` and
  `SourceView.publisher`. On briefs, use `role`, `callPrep`, and the derived-search
  `territoryName`/`connects`/`editable`.
- **QA:**
  - apply the "Tests/scripts I broke" entries;
  - SETUP.md: the handoff CSV now ends with "…, Handoff status, Handoff ID, Agreed next step, Unverified from
    research";
  - add the e2e-api cases below.
- **e2e-api cases to add (B9 routes):**
  - GET `/api/calls/start`: 200, `state`, and no write (row counts unchanged).
  - GET `/api/campaigns/add-preview?ids=<firebrand>&from=<snack>`: `suggestedName` = the stored search name,
    `newCampaign.willAdd` = 1. Also 400 for `?ids=` and for an empty id.
  - POST `/api/campaigns` with `facilityIds` + `requestKey`: 201, then 200 `created: false` with the same counts; an
    all-held selection → 409 `nothing_to_add`.
  - POST `/api/discover` with an unknown `editedFromSearchId` → 400.
  - GET `/api/searches/<id>` → `editDraft`.
  - GET `/api/facilities/<id>?searchId=<snack>` → `callPrep`.
  - GET `/api/workspace` → `territory`.
  - GET `/api/campaigns` → `dueCallbackCount`.
- **Expected baseline values.** I checked these on a temp copy of `test-results/pilot-baseline/workspace-copy.sqlite`.
  The source file's hash was unchanged, and the copy was deleted.
  - CallsStart `sources`, in order:
    1. "East Bay snack & bakery plants" (live, 2 eligible, overlap 0);
    2. "Saved East Bay public records" (`saved_records`, demo, 5 eligible, overlap 2);
    3. the protein search (held-only, 3);
    4. the fulfillment search (zero).
  - CallsStart totals: `distinctEligible` 5, `distinctNotInCampaign` 5, `state` `eligible_research`,
    `dueByCampaign` `[]`.
  - Firebrand `callPrep` (with `searchId` = snack):
    - `whyThisSite.text` "Baking and mixing documented here in 2022." (`scope` historical, `caveat` "Packing method
      unconfirmed");
    - `routeLine` "Company line · Ask for the production or packing manager";
    - `routingInstruction` "Company line · Ask for the Alameda Point bakery, then the production or packing manager";
    - `opener` "Hi, this is {SDR_NAME} with Formic. I'm trying to reach whoever oversees packing at the Alameda Point
      bakery. Are you the right person?";
    - `question` "How does finished bread get packed for wholesale orders today?" (BE-CONTENT's rule; the first
      accepted product is "bread");
    - `questionCaveat` "Packing method unconfirmed";
    - `caveats` ["Company line", "Historical evidence (2022)"];
    - `route.datedAt` null.
  - Add preview for Firebrand from snack: `suggestedName` "East Bay snack & bakery plants", `willAdd` 1.

### Checks run

- `npm run typecheck`: clean (last run after all my edits).
- My 20 test files (the 15 owned ones, the 4 new ones, and `review-revalidate-perf`), run from PowerShell: 184/184
  pass. `review-revalidate-perf` passes with the budgets unchanged.
- Full Vitest without the browser suites: 1867 passed and 42 failed, in 10 files. Each failure is listed above,
  either as broken by this change (the next-action pins, shared with BC4) or as another owner's in-progress files or
  the `dates-workspace-zone` failure that predates wave 0. None of the failing files is mine.
- I did not run the browser suites. No UI file is mine, and they need a build, which only QA and the gate run.
- I did not run `npm run build`, because only QA and the gate do.
- E1 literal, icon-size and OpenAI scans on my files: clean, except the `SDR_NAME` fallback noted under BP13.
- `./data` was never opened. No server or browser was started.

### Verified only with fixtures

- Every BP test runs on temp databases with invented names:
  - the bakery-like call prep and the cross-path equality: `tests/pilot-callprep-paths.test.ts`, seed
    `seedBakeryMatch` in `tests/calls-fixtures.ts`;
  - the Calls start ranking and counts: `tests/calls-start.test.ts`;
  - plan, preview and idempotent create: `tests/campaigns-plan.test.ts`;
  - edit lineage: `tests/discover-edit.test.ts`, fixture provider.
- The baseline values above come from one read-only probe on a temp copy of the workspace snapshot. The rules-v3
  rebuild was not run there, so stored `next_action` text on that copy is still the old one; `callPrep` is live and
  does not depend on it.

## UI-RESEARCH

Wave 1. Tasks UR1–UR12 done. Every new label is a vocabulary export (`// <wave1:UI-RESEARCH>` block) or a wave-0
export; the territory name comes from data (`WorkspaceView.territory.name` on Research, the search's snapshot on the
match list). Pilot API fields are read when present (`fit`, `routeLine`, `askForKind`, `heldGroup`, `missingFact`,
`verifyQuestion`, `identitySource`, `campaigns`, `bestRoute.datedAt`, `editDraft`, `editedFrom*`, `callableCount`,
`WorkspaceView.territory`); absent, each falls back to today's data as described below.

### What changed for the rep

- **Research home (UR1, UR12):**
  - Title row: "Research" plus two secondary links, "Find plants" and "Research a company"
    (`<nav aria-label="Start new research" data-field="research-shortcuts">`). They scroll to the tool and focus its
    first field; they are 44 px tall at ≤720 and sit in the first view at 390×844. `/research#find-similar` and
    `/research#research-company` (new id) land on the tool the same way once the workspace has loaded.
  - The reference section's intro is one sentence: "Use a reference company to find similar plants in the territory
    (<active territory>)." (G2: the name stands alone; "…in the territory." when unknown.)
  - Column header "Matches" (was "East Bay matches"); caption and sr-only context carry no geography.
  - Matches cell (shared `researchMatchAction`): "View N eligible" with "M need review" (a link to `#needs-review`)
    beneath; "Review M held" (→ `#needs-review`, "0 eligible" beneath); "0 matches" (→ `#edit-search`) with
    "Edit this search" (→ `/research?edit=<id>#find-similar`) and "K removed by validation" beneath. Unreviewed runs keep
    "View N matches". A blocked search whose brief exists offers "Open brief to confirm evidence" (R7).
  - Provenance: one line "Reference company briefs and searches · Live research · Nov 19, 2026" (`data-field="shared-provenance"`) when
    every finished reference brief and search shares it; otherwise each cell keeps its own. "Gaps"/"Setup needed" stay per cell.
  - Text links in cells have no leading icon or trailing chevron.
  - Phone rows: "Company · City, ST" on one line, the two actions on the next, no cell labels (row ≤ 120 px at 390).
  - History rows: name · count · date (provenance in front of the date only when not live; fixtures always), a status
    pill only when not done, the query in a closed "Query" disclosure, "Edited from <name>" on edited searches. Only the
    name is a link now (the row was one big link).
  - The Find similar plants placeholder and the Research a company placeholder name no place or company.
  - The search page's tab title is the stored search name (`generateMetadata`, "Matches · SDR Workbench" fallback).
- **Edit this search (UR2):** `/research?edit=<id>#find-similar` turns Find similar plants into "Edit this search":
  query, reference brief and an editable "Search name" prefilled from `editDraft` (GET only); the territory is shown
  read-only (the search's snapshot) with "This search used X; a new run searches Y." when the active one differs; one
  line says the original search and its results stay. "Run edited search" posts `/api/discover` once with
  `editedFromSearchId` and the edited name, then opens the new search. "Cancel edit" returns to a blank form.
  `?reference=<briefId>` preselects a reference. Without `editDraft` the same fields come from the search (run input,
  else the stored query without its " · from brief:" tail); a saved public-records list (`editDraft: null`) has none.
- **Match list (UR3–UR9):**
  - Order: back link ("Research", or "Calls" with `?from=calls`) → title → one scope line (counts with "N need a number"
    when eligible > callable · territory · Reference · provenance as plain text · "Edited from …") → one help row
    ("Match criteria" and "Match types" disclosure buttons, closed at rest, panels full width below; the guide link).
    "Match types" holds the three `MATCH_DEFINITIONS` and the match-kind lines; one `<dl id="match-kind-help">` stays
    in the DOM on every list.
  - Filters: the search box always shows; at ≤720 the chips sit behind "Filters"/"Filters (N)"
    (`data-field="filters-toggle"`, panel `#filter-panel`) with "Clear" beside it; always open above 720.
  - One shared grid (`--cols`: checkbox · facility · fit · route · Evidence & details); header "Facility · N",
    "Why it fits", "Contact route"; held and source rows on the same tracks (header x = row x ±2 px at 1366).
  - Rows: name; "City, ST · zone" (eligible rows; others keep the territory status); a provenance line only when the
    row's evidence differs from the list's; "In <campaign>" links to `/campaigns/<id>?f=<facility>` (K19); "Last opened"
    as a text cue (no bar); the fit sentence (`fit.text`, else the old workflow + short reason); "Packing method
    unconfirmed" in amber right after it on the visible line (`data-field="packing-caveat"`); the match kind as a quiet
    `.tag`; a scope chip only for company-wide/unverified support (old payloads keep the historical chip); the number;
    the routing line (`routeLine`, else built with callprep `routingInstruction` from the route type and ask-for);
    "Number dated YYYY" in amber; eligible rows with no number show "Needs a number" + the ask-for line.
  - "Evidence & details" (text button, 44 px at ≤720) holds: site, what happens, the full reason, "Not confirmed:"
    items in amber, a "Contact route" block (type, basis, document and retrieval dates, the stored next action), the
    opening question verbatim with the packing caveat beside it, "Sources" (the source index via
    `GroupedEvidence collapsedSources`, open at the first level), and the record (provenance, reference, also in,
    same-site records, Open facility record).
  - Held rows: named holds first (missing fact, "Ask first:" question, proposed kind, source). Directory/map/job/tagline
    records go under `<h3 id="sources-needing-name">Sources needing a business name (N)</h3>` + the note, headlined by
    street + city (else "<city> listing"), "Listed on <domain>: “<title>”" linking to the page, the question, and
    "Name this business" → the facility record; no kind tag, no phone. Identity details read "Type stated on the page
    (business not identified)", "What the page lists" (unverified) and "Verify who operates <address> before calling".
  - Review-only runs: `#needs-review` comes straight after the header with "Nothing eligible yet — confirm these first".
  - Zero-result finished runs: `<section id="edit-search">` first: "0 matches", why ("No facility in this search could be
    confirmed: N removed by validation." / "The search found no facilities that fit."), "Edit this search"
    (`data-field="edit-search"`, the one filled button), then "See what was removed" / "See them" / "See what was
    rejected". Saved public-records lists offer "Find similar plants" instead.
  - Hash links (`#needs-review`, `#sources-needing-name`, `#edit-search`, `#removed-by-validation`) open, scroll below
    the header and focus via `useHashTarget`.
  - Selection bar: one line — "{n} selected" toggle (`data-action="selection-toggle"`, panel
    `data-field="selection-panel"` with the names, Remove and Clear selection), "· k hidden by filters" + "Show them",
    and Add to campaign (`suggestedName` = stored search name, `fromSearchId`, `trigger="compact"`, `size="sm"`). The
    will-add sentence is gone. Escape closes the panel and returns focus to the toggle. ≤ 64 px at 390 and 1280.
    Selected rows keep the 3 px accent rule with no fill.
- **Tokens (UR11):** no local 24 px titles; 12/13.5 px sizes → 13/14 via tokens; prose capped at `--measure`; row padding
  `--pad-row`; name → place `--space-xs`; icons 16/18 (`ICON`, `ICON_LG`); StatusPill icons 16.

### Decisions (read before wave 2)

1. **Intro sentence (G2 over UR1's `inTerritoryPhrase`).** "…in the territory (<name>)." keeps the name as a value
   instead of "in <name>".
2. **`#edit-search` is the zero-result block on the search page**, not a disclosure of the form (decision 8 over R10):
   the form is Research's Find similar plants.
3. **The help row uses disclosure buttons** (`aria-controls="match-criteria"` / `"match-types"`), not `<details>`;
   panels use the `hidden` attribute.
4. **The shared grid is the module's own** (`--cols` on `.resultsHead`/`.rowLine` inside the results container
   query), not the global `.grid-list`: the global one stacks at ≤720 by viewport, while the list must also lay out
   by its container (the 855 px side panel). No `auto` track, so the columns line up.
5. **`data-field="identity-question"` is now `data-field="verify-question"`** (B11) on named and source holds; the
   missing fact is `data-field="missing-fact"`.
6. **Blocked (DNC / outside) rows with nothing eligible or held** count as a zero result: the `#edit-search` block
   explains them and links "See them".

### Guide table

| Page | Old label | New label | Accessible name | Source | When |
|---|---|---|---|---|---|
| `/research` | research.viewMatches "View N matches" | View N eligible | `/^View \d+ eligible\b/` | `eligibleLabel` via `researchMatchAction` (wave 0); `data-field="match-action"` | a reviewed search has eligible facilities ("View N matches" stays for unreviewed runs) |
| `/research` | (new) | N need review / 1 needs review | `/^\d+ needs? review\b/` | `needReviewLabel` (wave 0); `data-field="match-secondary"`, href `…#needs-review` | eligible and held both > 0 |
| `/research` | research.reviewMatches "Review N matches" | Review N held (beneath: 0 eligible) | `/^Review \d+ held\b/` | `reviewHeldLabel` (wave 0) | nothing eligible, some held |
| `/research` | research.openSearch "Open search" (0 matches) | 0 matches + Edit this search (beneath: N removed by validation) | `/^0 matches\b/`; `/^Edit this search\b/` | `ZERO_MATCHES`, `EDIT_THIS_SEARCH`, `removedLabel` (wave 0) | a finished search with nothing eligible or held |
| `/research` | (new) | Open brief to confirm evidence | `/^Open brief to confirm evidence/` | `OPEN_BRIEF_TO_CONFIRM` | a match search is blocked and its brief exists |
| `/research` | research.why "Why" | unchanged label; the source is now `<summary>Why</summary>` (no icon) | `Why` | literal in `BatchTable.tsx` | pending/partial/failed run |
| `/research` | research.live / saved / fixture (per cell) | Reference company briefs and searches · <provenance> (once) | text | `sharedProvenanceLabel`, `REFERENCE_BRIEFS_AND_SEARCHES`; `data-field="shared-provenance"` | every finished cell shares provenance and day (else per cell, unchanged words) |
| `/research` | (new) | Find plants · Research a company (shortcuts) | nav `Start new research`; links `Find plants`, `Research a company` | `START_NEW_RESEARCH`, `FIND_PLANTS`, `RESEARCH_A_COMPANY` (wave 0) | always |
| `/research` | Reference intro paragraph | Use a reference company to find similar plants in the territory (<territory>). | text | `researchIntroText` | always |
| `/research` | "East Bay matches" column | Matches | column header | `MATCHES_COLUMN` | desktop table |
| `/research` | history row provenance pill + query line | name · count · date; Query (disclosure); Edited from <name> | `Query`; `/^Edited from /` | `QUERY_LABEL`, `editedFromLabel`, `historyDateText` (`ResearchLists.tsx`) | history open |
| `/research` (form) | Find similar plants (heading) | Edit this search (heading in edit mode) | heading | `EDIT_THIS_SEARCH` | `/research?edit=<id>` |
| `/research` (form) | (new) | Search name (field) · Territory (read-only) · territory note · run note | `Search name` | `SEARCH_NAME_LABEL`, `TERRITORY_FIELD_LABEL`, `territoryDiffersNote`, `EDIT_RUN_NOTE`; `data-field="edit-territory"`, `"edit-run-note"` | edit mode |
| `/research` (form) | findPlants "Find plants" (submit) | Run edited search (edit mode only) | `Run edited search` | `RUN_EDITED_SEARCH` (else `FIND_PLANTS`) | edit mode |
| `/research` (form) | (new) | Cancel edit | `Cancel edit` | `CANCEL_EDIT` | edit mode |
| `/research/searches/[id]` | matches.criteria (disclosure) | Match criteria (disclosure button) | button `Match criteria` | `MATCH_CRITERIA`; `aria-controls="match-criteria"` | always |
| `/research/searches/[id]` | matches.kindHelp "What the match types mean" | Match types (disclosure button; adds Eligible / Callable / Match type) | button `Match types` | `MATCH_TYPES`, `MATCH_DEFINITIONS` (wave 0); `aria-controls="match-types"` | always |
| `/research/searches/[id]` | "How to evaluate matches" | unchanged label | link | `HOW_TO_EVALUATE` | always |
| `/research/searches/[id]` | matches.filter searchbox | unchanged label; the source is now `aria-label={FILTER_MATCHES}` | `Filter matches` | `FILTER_MATCHES` | eligible rows exist |
| `/research/searches/[id]` | (new) | Filters / Filters (N) + Clear | `/^Filters( \(\d+\))?$/`; `Clear` | `filtersLabel` (wave 0), `CLEAR`; `data-field="filters-toggle"` | ≤720 px |
| `/research/searches/[id]` | matches.clearFilters | unchanged label | `Clear filters` | `CLEAR_FILTERS` | a filter is on |
| `/research/searches/[id]` | "Facility · N" | unchanged words | text | `facilityColumnLabel` | eligible rows |
| `/research/searches/[id]` | matches.whyItFits | unchanged label | text | `WHY_IT_FITS` | wide list |
| `/research/searches/[id]` | matches.routeNext "Route and next step" | Contact route | text | `CONTACT_ROUTE` | wide list; also the details block heading |
| `/research/searches/[id]` | matches.askFor "Ask for:" | routing line "<Route type> · Ask for <the role / Name, Title>" | text `/Ask for /` | `routeLine` (server, callprep `routingInstruction`) or `routeLineText` (`matchFields.ts`), `ASK_FOR` (wave 0); `data-field="route-line"`, `"ask-for"` | a row has a route or an ask-for |
| `/research/searches/[id]` | matches.details "Details" | Evidence & details | `/^Evidence & details\b/` | `EVIDENCE_AND_DETAILS` (wave 0); `data-action="evidence-details"` | every row |
| `/research/searches/[id]` | matches.evidence "Evidence (N sources)" (disclosure) | Sources (label; source index open at the first level) | text `Sources` | `GroupedEvidence collapsedSources` (UI-BRIEF) | Evidence & details open, evidence exists |
| `/research/searches/[id]` | matches.openRecord | unchanged label | `/^Open facility record/` | `OPEN_FACILITY_RECORD` | Evidence & details open |
| `/research/searches/[id]` | (new) | Packing method unconfirmed (row, beside the fit; again beside the opener) | text | `fit.caveat` = `PACKING_UNCONFIRMED` (wave 0); `data-field="packing-caveat"` | the packing step is unconfirmed |
| `/research/searches/[id]` | (new) | Needs a number (route cell) | text | `NEEDS_A_NUMBER` (wave 0); `data-field="needs-number"` | eligible row without a phone route |
| `/research/searches/[id]` | (new) | Number dated YYYY | text `/^Number dated \d{4}$/` | `routeAgeLabel` (wave 0); `data-field="route-age"` | the number's page is > 12 months old |
| `/research/searches/[id]` | (new) | N need a number (scope line) | text | `needNumberLabel` (wave 0) | eligible > callable |
| `/research/searches/[id]` | (new) | In <campaign> | `/^In .+/` link to `/campaigns/<id>?f=<id>` | `inCampaignLabel`; `data-field="in-campaign"` | the facility is in an active campaign |
| `/research/searches/[id]` | last-opened bar | Last opened (text) | text | `LAST_OPENED` (wave 0) | back from a facility |
| `/research/searches/[id]` | "Unconfirmed" chips | Not confirmed: <items in amber> | group `Not confirmed` | `NOT_CONFIRMED` | Evidence & details open |
| `/research/searches/[id]` | "Opening question" | unchanged | text | `OPENING_QUESTION` | Evidence & details open |
| `/research/searches/[id]` | "Ask first:" (literal) | unchanged words | text | `ASK_FIRST` (wave 0); `data-field="verify-question"` (was `identity-question`) | held rows |
| `/research/searches/[id]` | (new) | missing fact line | text | `missingFact` / lead reason; `data-field="missing-fact"` | named holds |
| `/research/searches/[id]` | (new) | Sources needing a business name (N) + note | heading `/^Sources needing a business name \(\d+\)$/` | `SOURCES_NEEDING_NAME`, `SOURCES_NEEDING_NAME_NOTE` (wave 0); `#sources-needing-name`, `data-field="held-sources"` | directory/map/job/tagline holds |
| `/research/searches/[id]` | (new) | Name this business · Listed on <domain>: “<title>” · <city> listing | `/^Name this business/` | `NAME_THIS_BUSINESS`, `listedOnLabel`, `listingFallback`; `data-action="name-business"` | source rows |
| `/research/searches/[id]` | (new) | Type stated on the page (business not identified) · What the page lists · Verify who operates <address> before calling | text | `TYPE_STATED_ON_PAGE`, `WHAT_PAGE_LISTS`, `verifyOperatorLabel` | identity holds, details open |
| `/research/searches/[id]` | first-screen "No eligible matches yet — N need review" + "Review them" | Nothing eligible yet — confirm these first (under the held heading, list first) | text | `NOTHING_ELIGIBLE_CONFIRM_FIRST`; `data-field="review-only"` | nothing eligible, some held |
| `/research/searches/[id]` | "0 matches" box + "Find similar plants" | 0 matches · <why> · Edit this search · See what was removed | `Edit this search` | `ZERO_MATCHES`, `zeroResultReason`, `EDIT_THIS_SEARCH`, `SEE_WHAT_WAS_REMOVED` (wave 0); `#edit-search`, `data-field="edit-search"` | a finished search with nothing eligible or held |
| `/research/searches/[id]` | matches.hidden "N selected rows hidden by filters" (bar) | N hidden by filters (bar); the empty-filter line keeps "N selected rows hidden by filters" | text | `hiddenByFiltersLabel`; `hiddenSelectionText` | filters hide a selected row |
| `/research/searches/[id]` | matches.showThem | unchanged label (now a text button) | `Show them` | `SHOW_HIDDEN` | filters hide a selected row |
| `/research/searches/[id]` | matches.reviewSelection "Review selection" | {n} selected (toggle; its panel lists names, Remove, Clear selection) | `/^\d+ selected$/` | `selectedCountLabel` (wave 0), `SELECTED_FACILITIES`, `CLEAR_SELECTION`; `data-action="selection-toggle"`, `data-field="selection-panel"` | something is selected |
| `/research/searches/[id]` | matches.remove | unchanged, "when": the selection panel is open | `/^Remove\b/` | literal | the selection panel is open |
| `/research/searches/[id]` | matches.willAdd | removed | — | — | — |
| `/research/searches/[id]` | back link "Research" | Research / Calls (`?from=calls`) | link | `BACK_TO_RESEARCH`, `BACK_TO_CALLS` | always |
| guide previews | `Previews.tsx` / `researchState.ts` "East Bay matches" header | Matches | — | `MATCHES_COLUMN` | Quick start / chapter previews |

### Tests/scripts I broke (old → new expectation)

- **`tests/ui-copy-dedupe.test.ts`** (UI-BRIEF; QA8):
  - `:323` `/aria-expanded="false"[^>]*>[\s\S]*?Details<span class="sr-only"> for …<\/span><\/button>/` → the button
    text is `Evidence &amp; details<span class="sr-only"> for <name></span>` followed by a chevron `<svg …>` before
    `</button>` (`data-action="evidence-details"`).
  - `:328-329` `role="group" aria-label="Unconfirmed"` → `role="group" aria-label="Not confirmed"` (still inside the
    details panel; items are amber `Uncertain` labels).
- **`tests/ui-research-citations.test.ts`** (UI-BRIEF; QA8):
  - `:356-370` order list: "Alameda, CA · In territory" → "Alameda, CA" (eligible rows: city + zone); "Ask for:
    Operations manager" → the routing line "Ask for the operations manager" (with "<Route type> · " in front when the
    row has a typed `bestRoute`); "Details" → "Evidence & details". The details then read Site, What happens there,
    Why it matches, Not confirmed, Contact route, Opening question, Sources, Record.
  - `:384` `.*?Details/s` → `.*?Evidence &amp; details/s`.
  - `:413` "Ask for: ?" → nothing: without a route type or an ask-for the routing line is absent (with a typed route it
    reads "<Type> · Ask for whoever oversees packing").
- **`tests/workflow-guide.test.ts`, `tests/workflow-state.test.ts`** (UI-GUIDE): every research row in the Guide table
  above; `workflow-state` `researchState` expects "View N matches" → "View N eligible" (and per-cell provenance →
  `CellState.provenance` / the shared line). `tests/workflow-browser.test.ts` is green (13/13).
- **Scripts (QA):**
  - `scripts/acceptance/research-to-call.mjs:9,90,103-114`: `[data-field="will-add"]` is gone; "1 selected row hidden by
    filters" in the bar → "1 hidden by filters"; "Review selection" → `[data-action="selection-toggle"]` (panel
    `[data-field="selection-panel"]`, list "Selected facilities"); "View N matches" → "View N eligible".
  - `scripts/acceptance/sop.mjs:311,434,439,707` (UI-GUIDE owns it): "View N matches" → "View N eligible"; "Review
    selection" → the selection toggle; `{ name: /^Details\b/ }` → `/^Evidence & details\b/`; "Review N matches" →
    "Review N held".
  - `scripts/acceptance/capture.mjs:194,748`: `/^Details\b/` → `/^Evidence & details\b/`; the count words above.
  - `scripts/e2e-ui.mjs:144-148,179,286`: links are found by href (unchanged); the wording "View N matches" → "View N
    eligible" where asserted.
  - `scripts/acceptance/pilot-capture.mjs:460`: `[data-field="identity-question"]` → `[data-field="verify-question"]`.
- **`tests/ui-research-layout.test.ts:843-865`** (mine) "brief: the site line and the address carry a clickable source":
  0 source links inside `#call-prep` against UI-BRIEF's in-progress BriefView. I left it as is; I will re-point it in
  2.5 to wherever UI-BRIEF puts the address source (or UI-BRIEF/QA can tell me the new hook).

### Requests for other owners

- **BE-PLUMBING:** please send (all optional; the UI falls back):
  - `SearchResultView.fit`, `routeLine`, `askForKind`, `bestRoute.datedAt`, `campaigns` (canonical), and on held rows
    `heldGroup`, `missingFact`, `verifyQuestion`, `identitySource`.
  - `SavedSearchView.editDraft` (`null` for saved public-records lists), `SavedSearchSummary.editedFromSearchId/
    editedFromName`, `callableCount`, and `WorkspaceView.territory`.
  - `POST /api/discover` must accept `name` and `editedFromSearchId` (the edit form sends both) and create a new run
    and search.
  - The search page's `generateMetadata` reads `SELECT name FROM saved_searches WHERE id = ?` through `appDb()`; tell me
    if you prefer an exported read helper.
- **UI-BRIEF:** `GroupedEvidence collapsedSources` is passed from Evidence & details (source index open at the first
  level, excerpts per source). Brief "View N eligible"/`localMatchesLabel` links can target `matchActionHref(id, …)`
  so they land where the Research row does.
- **UI-GUIDE:** apply the Guide table; `Previews.tsx`/`researchState.ts` still say "East Bay matches".
- **QA:** the script and test entries above. Wave-0 labels: none wrong.

### Checks run

- `npm run typecheck`: 0 errors.
- Owned Vitest files, all green: `tests/ui-research-{rows,rows-render,filters,lists,matches-fixes}.test.ts`,
  `tests/ui-eligibility.test.ts` (163 tests); new `tests/ui-research-edit.test.ts` alone 7/7 (pure + real Chrome).
- `tests/ui-research-layout.test.ts` alone: 17/18 (the brief case above). New cases: first-view targets (1366×768 two
  eligible rows with name, fit, route and role; Firebrand-like caveat visible; 390×844 first row name, fit, route),
  header/row x ±2 px at 1366 for all four columns and held rows, shortcuts in the first view at 390/855/1440, phone
  reference row ≤ 120 px, shared provenance once, review-only held list in the first view, `#needs-review` hash focus,
  `?from=calls`, selection bar ≤ 64 px, Escape returns focus to the toggle.
- `tests/workflow-browser.test.ts` alone: 13/13.
- Full Vitest without browser suites: failures outside my files are the ones listed above (mine: `ui-copy-dedupe`,
  `ui-research-citations`, `workflow-guide` research rows, `workflow-state`) plus other owners' mid-edit or
  pre-existing ones (`acceptance-data-{new,saved,persistence}` question/next-action wording, `workflow-copy`,
  `workflow-facts`, `dates-workspace-zone`).
- E1 scans on owned paths (literal, seed-company, type-size, icon-size, OpenAI): nothing printed.
- No server or browser left running (the browser suites close their own Chrome and HTTP server).

### Verified only with fixtures

- Every pilot field on match rows (fit, routeLine, caveat, route age, needs a number, held groups, source rows,
  campaigns) is verified on invented fixtures in `tests/ui-research-matches-fixtures.ts` and the layout suite's own
  fixture; the real data path depends on BE-PLUMBING's read model.
- Edit this search (prefill, GET-only, one POST with `editedFromSearchId`, the new search opens, the original stays
  listed): `tests/ui-research-edit.test.ts` against canned answers.
- First-view targets and grid alignment: `tests/ui-research-layout.test.ts` on fixtures (E2 checks them on the
  workspace copy).

## UI-BRIEF

Wave 1. Tasks UB1–UB10 done. Owned files: `src/components/research/{BriefView,briefContent,Evidence}.*`,
`src/components/research/{brief,Evidence}.module.css`, `src/components/facility/**` (new `CallPrepBlock.tsx`,
`callPrep.module.css`), `src/lib/client/sources.ts`, the UI-BRIEF block in `src/lib/client/vocabulary.ts`, and the owned
tests. `src/app/research/briefs/**` and `src/app/facilities/**` needed no change (no literals; the facility page already
reads `?from=` through `FacilityDetail`).

### What changed for the rep

- **Brief, two layouts by role** (`briefRole()` in `briefContent.ts`: the read model's `role`, else the same rule from
  territory status and derived searches):
  - **Reference** (outside, or territory unverified):
    - Under the title, the identity line: "Reference site · Reno plant, Reno, NV · Outside territory"
      (`data-field="identity-line"`, `identityLine(...)`). A brief that seeds no search reads "<site>, <City, ST> ·
      Outside territory". The Site row no longer repeats territory or "Reference company".
    - **Local matches** (`#local-matches`, `data-field="local-matches"`) comes next, with heading "Local matches ·
      <territory>". The territory is the derived search's snapshot `territoryName`, and the heading has no name when the
      snapshot has none.
    - One row per derived search, the lead first: eligible, then unreviewed, held, zero, running, failed.
      - Eligible: "View N eligible · <territory>" (the one filled button, `data-action="view-matches"`, accessible name
        "… in <search name>"), plus "M need review" → `#needs-review`.
      - Held-only: "Review N held" → `#needs-review`, with "None eligible yet".
      - Zero: "No eligible plants · K removed by validation", **Edit this search** (filled) →
        `/research?edit=<id>#find-similar` (`data-field="edit-search"`), and "See what was removed" →
        `#removed-by-validation`.
      - Running or failed: "Search running" / "Search failed" and a plain "Open search" link.
      - No derived search: **Find similar plants** → `/research?reference=<briefId>#find-similar`.
      - When `connects` is sent: "Matched on what the <site> makes and does: <connects>".
    - **Contact the reference company** (`#reference-contact`, `data-field="reference-contact"`) follows: an intro from
      data ("<site> is outside the territory. Use this to learn from the reference company, not as a local prospect."),
      the reference site's call prep, Verify the site, and Add to campaign.
      - Add to campaign is never primary here. It passes `subject = {name, place: placeText, note:
        ADD_PLAN_NOTE_LABEL.reference_site}` (outside non-reference → `outside_territory`; unverified →
        `territory_unverified`) and `suggestedName` = the facility name.
    - The header link "Contact the reference company" (`#reference-contact`) replaces "Jump to route and opener". "How to
      read this brief" keeps its `?from`.
  - **Local target** (inside): Call prep comes first. When `callPrep` is present it renders through the shared
    `CallPrepBlock`, in this order: the fact with its attribution → number, route type and clock → routing instruction →
    opener callout → Confirm on the call → Site line. Add to campaign is the one filled button. The header shortcut is
    "Jump to number and opener".
  - Call prep comes from `BriefView.callPrep` whenever it is present. In that case the stored talk track (openers,
    follow-ups, Ask, next step) is not shown anywhere. The block's own closed "Scripts" disclosure carries the
    server's follow-ups and voicemail. The stored talk track is the fallback only when `callPrep` is absent:
    - the old rows remain (site, fact, unknown, route, say);
    - `talkTrack.unconfirmedNote` shows in amber beside the stored opener (BE-CONTENT's request);
    - the "Scripts" disclosure remains.
  - "Similar facilities" now lists only peers. The derived searches lead the page instead.
  - Call prep and Contact the reference company are white (`--surface`) panels. The opener callout (`.say`) is the only
    pale-peach item.
- **Claim attribution (UB6):**
  - The site address, What we know, ownership notes and work steps (brief), and the fit line and the address
    (facility) carry "Publisher · year" (document year, else "undated").
  - The attribution is linked to `#ex-<evidenceId>`. Its title and accessible name carry both date kinds.
  - Following it opens the Evidence disclosure and the source, focuses and marks the excerpt, and shows "Back to
    <claim>" → `#claim-n`. Both moves go through `location.hash`, so browser Back returns.
  - There is no external icon on attributions or source chips; the underline is the one cue.
- **Evidence source index (UB5):** `GroupedEvidence` is now built on `sourceIndex()`.
  - Each document is one row. With `collapsedSources` (brief, facility; UI-RESEARCH uses it too) the row is a closed
    `<details id="src-…" data-field="source-row" data-source=url>` whose summary reads "<title> · <publisher> · Dated
    <date> | Page date unknown · N excerpt(s) · <provenance> · Supports: …".
  - Inside a source:
    - "Document date: … · Retrieved: … (saved public record); re-read … (live research)";
    - "Original: <url> (opens in new tab)";
    - per excerpt (`<div id="ex-…" data-field="excerpt" tabindex="-1">`): Supports + claims → the quotation (or, for a
      scraped link or meta tag, its readable description, "Shown without formatting", and an "Exact source text"
      disclosure with the stored quote verbatim) → scope and acceptance in words ("Weak evidence: <reason>").
  - Sources whose every row is rejected sit last under "Not used as support (n)".
  - Stored questions are listed under "Research notes (not quoted from a source)" and never appear as an excerpt.
  - "Every evidence row (n)" is kept.
  - "Evidence (N sources)" counts documents by `sourceKey` and excludes research notes.
- **Facility record (UB7):**
  - Header:
    - the identity line ("Alameda, CA · In territory · Alameda Point");
    - the fit sentence (`data-field="fit"`, from `callPrep.whyThisSite`, else the leading match's `fit`) with its
      attribution and the packing caveat (`data-field="packing-caveat"`);
    - only consequential status: customer or prospect, Do not contact, review state, a lead status other than New, and
      provenance. "CRM status unknown" and "New lead" are gone.
  - The page fetches `/api/facilities/<id>?searchId=<id>` when it has `?from=search:<id>`.
  - With `callPrep`, Call prep is the `CallPrepBlock`:
    - a restriction line (do not contact / customer / held);
    - the number, route type and "Site time" / "Local time";
    - the routing instruction directly under the number;
    - caveats in words (the route type is never repeated as a caveat; "Number dated YYYY" gets
      `data-field="route-age"`);
    - the opener callout ("Say this", reception line, "Once routed, ask:" and the question on its own line, its
      packing caveat), or "Verify first" with the verification opener for an unresolved site (`data-field="verify-identity"`);
    - the Site line (address with attribution, type);
    - Add to campaign.
  - With `callPrep`, the "Match reason" row is gone, and so is "Next action", except as a status line for states the
    call prep does not state (linked, callback due, meeting booked).
  - Without `callPrep`, the previous rows stay (site, route, next action, match reason).
  - "Why it's on your list":
    - The leading match no longer repeats the fit: when the fit heads the page, the shared work step and the reason's
      first sentence are left out.
    - The match kind is a quiet `.tag`.
    - Without `?from`, the first eligible match leads.
    - Searches whose validation removed the facility are named apart: "Removed from k search(es) by validation: <links
      to #removed-by-validation>".
  - Contacts & routes: each route row has a **Route details** disclosure holding the full dated citation, the re-type
    note ("Was labeled …"), what the route type means, and Retire / Restore. The re-type note no longer appears in any
    call prep (brief included).
  - Identity hold: the banner is titled **Verify facility identity** and leads with the missing evidence, then "Ask:
    <callPrep.verifyQuestion>", then the hold note, suggested name and decisions. Duplicate and linked holds keep their
    titles.
  - Type: when `typeConfirmed === false` the type reads "Type unconfirmed (listing says production plant · weak
    evidence | identity unresolved)", in amber. There is no plain "Production plant · Published".
  - Add to campaign is not primary while saved matches exist and none is eligible. It then says "No eligible match yet:
    a source still has to show the work at this site."
  - The picker gets `fromSearchId` (from `?from=search:`) and `suggestedName` (that search's name, else the facility
    name). "In <campaign>" links go to `/campaigns/<id>?f=<facilityId>` (brief and facility).
  - "Use this name" now confirms "Name saved. The work at this site still needs a source before it counts as a match."
  - Verified tags whose evidence is weak or rejected read "· weak evidence" / "· not used as support" (`tags[].acceptance`).
- **Visual (UB8):**
  - The local h1 sizes are removed; titles use `--fs-title`.
  - 12 px tag kinds → `--fs-tag`. 70ch/75ch/80ch measures → `--measure`.
  - `.btn-dark` is retired: sole commits → `.btn-primary`; Mark do not contact, Retire and the second step of
    Reject / Not a person → `.btn-danger`; the rest → `.btn`.
  - "Site unverified" and held match lines use `Uncertain`.
  - Every lucide icon in owned files is ≥ 16 px (`ICON` / `ICON_LG`). `MapPinned` → `MapPin`.
- **`sources.ts` (owned now):**
  - Repeated excerpts group whitespace- and case-insensitively.
  - New `SourceIndexEntry.retrievals` (each row's own read, else its source's, with provenance). The attribution title
    uses the newest read.
  - A generic page title before " — " ("Contact — Harbor Bakery") is not the publisher (the tail is).
  - The generic display title drops "www.".
- **Anchors are unique:** `GroupedEvidence anchors={false}` is used for the facility's per-match evidence lists, so
  each `#ex-`/`#src-` id exists once per page.

### Guide table

| Page | Old label | New label | Accessible name (exact or regex) | Source | When it shows |
|---|---|---|---|---|---|
| /research/briefs/[id] | brief.jump "Jump to route and opener" | Contact the reference company (link to `#reference-contact`) | `Contact the reference company` | `CONTACT_REFERENCE` (wave 0) | reference / outside / unverified brief |
| /research/briefs/[id] | brief.jump "Jump to route and opener" | Jump to number and opener | `Jump to number and opener` | `JUMP_TO_NUMBER` | local-target brief, below 1100 px |
| /research/briefs/[id] | brief.viewMatches "View East Bay matches" | View N eligible · <territory> | `/^View \d+ eligible( · .+)? in .+$/` | `localMatchesLabel` + `localMatchesActionName`; `data-action="view-matches"` | a derived search has eligible facilities |
| /research/briefs/[id] | (new) | N need review | `/^\d+ needs? review$/` | `needReviewLabel` (wave 0) | eligible > 0 and held > 0 |
| /research/briefs/[id] | brief.viewMatches (held-only) | Review N held · None eligible yet | `/^Review \d+ held in .+$/` | `reviewHeldLabel` (wave 0), `NONE_ELIGIBLE_YET` | 0 eligible, held > 0 |
| /research/briefs/[id] | brief.viewMatches (zero) | No eligible plants · K removed by validation · Edit this search · See what was removed | `/^Edit this search in .+$/`; `See what was removed` | `noEligiblePlantsLabel`, `EDIT_THIS_SEARCH`, `SEE_WHAT_WAS_REMOVED` (wave 0); `data-field="edit-search"` | finished run, 0 eligible, 0 held |
| /research/briefs/[id] | brief.viewMatches (unreviewed) | View N matches | `/^View \d+ match(es)? in .+$/` | `researchMatchAction` (wave 0) | counts not reviewed yet |
| /research/briefs/[id] | (new) | Search running / Search failed · Open search | `Open search` | `SEARCH_RUNNING`, `SEARCH_FAILED`, `OPEN_SEARCH` | the derived search is pending or failed |
| /research/briefs/[id] | (new) | Find similar plants | `Find similar plants` | `FIND_SIMILAR_PLANTS`; `data-action="find-similar"` | outside brief with no derived search |
| /research/briefs/[id] | (new) heading | Local matches · <territory> | heading text | `localMatchesHeading` (`LOCAL_MATCHES`) | non-local briefs |
| /research/briefs/[id] | (new) | Matched on what the <site> makes and does: … | text | `matchedOnLabel` | `BriefDerivedSearch.connects` sent |
| /research/briefs/[id] | (new) heading | Contact the reference company + intro | heading text | `CONTACT_REFERENCE`, `referenceContactIntro` | non-local briefs |
| /research/briefs/[id] | brief.outside / brief.referenceCompany (Site row spans) | identity line "Reference site · <site>, <City, ST> · Outside territory" | text | `identityLine`, `REFERENCE_SITE` (wave 0); `data-field="identity-line"` | every brief with a place |
| /research/briefs/[id] | brief.say "Say this" / "Verify first" | unchanged words; with call prep also "Once routed, ask:" | text | `SAY_THIS`, `VERIFY_FIRST`, `ONCE_ROUTED` | always |
| /research/briefs/[id] | disclosure "Scripts" | Scripts (inside the call-prep block when `callPrep` is present; the page-level disclosure only without it) | `Scripts` | `SCRIPTS` | follow-ups or voicemail exist |
| /research/briefs/[id] | "Saved searches from this brief" (Similar facilities) | removed | — | — | — |
| /research/briefs/[id], /facilities/[id] | source chip "domain · dates" beside claims | Publisher · year (attribution) | `/^.+ · (\d{4}\|undated): show the excerpt \(.+\)$/` | `claimAttribution` (sources.ts), `claimAttributionName`; `data-field="claim-attribution"` | a claim with a source |
| /research/briefs/[id], /facilities/[id] | (new) | Back to <claim> | `/^Back to .+/` | `backToClaimLabel`; `data-field="back-to-claim"` | an excerpt reached from a claim |
| /research/briefs/[id], /facilities/[id] | Evidence groups (h3 per source) | source rows: title · publisher · date · N excerpts · provenance · Supports | summary text | `excerptCountLabel`, `supportsLabel`; `data-field="source-row"` | Evidence opened |
| /research/briefs/[id], /facilities/[id] | (new) | Document date / Retrieved / Original | text | `DOCUMENT_DATE`, `RETRIEVED`, `ORIGINAL` | a source opened |
| /research/briefs/[id], /facilities/[id] | (new) | Exact source text · Shown without formatting | `Exact source text` | `EXACT_SOURCE_TEXT`, `SHOWN_WITHOUT_FORMATTING` (wave 0) | a scraped link / meta / heading excerpt |
| /research/briefs/[id], /facilities/[id] | (new) | Research notes (not quoted from a source) · Not used as support (n) | text | `RESEARCH_NOTES`, `NOT_USED_AS_SUPPORT` (wave 0); `data-field="research-notes"` | stored questions / all-rejected sources |
| /facilities/[id] | facility.jump "Jump to next action and match reason" | Jump to number and opener | `Jump to number and opener` | `JUMP_TO_NUMBER` | `callPrep` present, below 1100 px (the old label stays without call prep) |
| /facilities/[id] | facility.why "Match reason" (call-prep row) | removed; the fit line under the title | `data-field="fit"` | `CallPrepView.whyThisSite` / `MatchReasonView.fit` | `callPrep` present (the row stays without it) |
| /facilities/[id] | facility.nextAction "Next action" | removed; a status line only for linked / callback due / meeting booked | `data-prep="next"` | `facilityNextAction` | `callPrep` present (the row stays without it) |
| /facilities/[id] | (new) | Say this · Once routed, ask: | text | `SAY_THIS`, `ONCE_ROUTED` (wave 0) | `callPrep` with an opener |
| /facilities/[id] | (new) | Needs a number · Ask for … | text | `NEEDS_A_NUMBER`, `ASK_FOR` (wave 0); `data-field="needs-number"` | no phone route |
| /facilities/[id] | facility.needsReview "Needs review" (banner title) | Verify facility identity (+ "Ask: …") | heading `Verify facility identity` | `VERIFY_IDENTITY` (wave 0), `askVerifyLabel` | identity hold (directory, job post, page title, tagline) |
| /facilities/[id] | facility.alsoMatched | unchanged + "Removed from k search(es) by validation: …" | `/^Removed from \d+ search(es)? by validation/` | `removedFromSearchesLabel`; `data-field="removed-from-searches"` | a search removed it |
| /facilities/[id] | (route row) Retire / re-type note | Route details (disclosure holding them) | `Route details` | `ROUTE_DETAILS` | every route row |
| /facilities/[id] | (new) | No eligible match yet: a source still has to show the work at this site. | text | `NO_ELIGIBLE_MATCH_YET`; `data-field="no-eligible-match"` | saved matches, none eligible |
| /facilities/[id] | rename notice "Name saved. The record is updating." | Name saved. The work at this site still needs a source before it counts as a match. | status text | `NAME_SAVED_NOTE` (`DECISION_DONE.rename`) | after Use this name |
| /facilities/[id] | type "Production plant · Published" | Type unconfirmed (listing says … · …) | text | `typeUnconfirmedText` (`TYPE_UNCONFIRMED`) | `typeConfirmed === false` |
| /facilities/[id] | header "CRM status unknown", "New lead" | removed; identity line | `data-field="identity-line"` | `identityLine` | always |

B28 label list for the guide: the labels in the table, plus "Local matches", "Reference site", "Packing method unconfirmed",
"Exact source text", "Research notes (not quoted from a source)" and "How to read this brief". The last is unchanged
and keeps `?from`.

### Tests/scripts I broke (outside my files; old → new expectation)

- **`tests/workflow-guide.test.ts`** (UI-GUIDE):
  - `:249`: the regex `/const matchesPrimary = outside && !!primarySearch && hasResults\(primarySearch\);/` → the rule
    now reads `const matchesPrimary = !local && (matchRows.length ? leadsWithPrimary(matchRows[0].variant) : true);`.
    The guide step "View East Bay matches leads only while…" becomes: the Local matches action leads on a reference
    brief (eligible / held / zero → Edit this search); otherwise Verify the site.
  - `:326` controls `/research/briefs/[id]`: "Jump to route and opener" and "View East Bay matches" → see the Guide
    table. "Scripts" still exists only without `callPrep`; with it, Scripts is a summary inside `[data-field="call-prep"]`.
- **`tests/ui-research-layout.test.ts:856-870`** (UI-RESEARCH asked for the new hook). The site line and address
  sources in `#call-prep` are in-page attributions, not `a[target="_blank"]`:
  - `site.locator('[data-field="claim-attribution"]')` count ≥ 2;
  - `href` matches `/^#ex-/`;
  - text matches `/ · (\d{4}|undated)$/`;
  - `title` contains "Retrieved Nov 18, 2026".
  - The original URLs (`…/contact`) are in the Evidence source rows (`[data-field="source-row"][data-source$="/contact"]`).
- **`scripts/acceptance/sop.mjs:375-400`** (UI-GUIDE, UG7). On World Pantry's brief:
  - "View East Bay matches" moves out of `#call-prep` into `#local-matches`, and reads "Edit this search" for the
    zero-result search (or the derived search's variant).
  - The fact source is `[data-prep="fact"] [data-field="claim-attribution"]` (href `#ex-…`), not `a[href^="http"]`.
  - With `callPrep`, `[data-prep="route"]` wraps the number, routing instruction and dates. It has no "Published" word
    (the route basis is not in `CallPrepView`); check the number and "Corporate office" instead.
  - `[data-prep="say"]` starts "Verify first" and carries `callPrep.opener` (verifyOpener).
- **`scripts/e2e-ui.mjs:201-208`** (QA): on the True Story brief, `[data-prep="say"]` shows `callPrep.opener` = "Hi, this
  is <SDR_NAME> with Formic. <identityQuestion>". Compare against `brief.callPrep?.verifyQuestion ??
  content.talkTrack.verifyQuestion`; `^Verify first` still holds.
- **`scripts/acceptance/capture.mjs`** (QA):
  - `:34,304`: the shortcut `a[href="#prep-route"]` → `a[href="#reference-contact"]` (reference) or
    `a[href="#prep-number"]` (local target with call prep).
  - `:743,801`: the `probeLinks(#call-prep)` count of `a[href^="http"]` → 0 by design. Probe
    `#call-prep [data-field="claim-attribution"]` (focusable, in-page) instead.
  - `:978`: add `^view \d+ eligible` / `^review \d+ held$` / `^edit this search$` to the `primaryAction` patterns. The
    primary now sits in `#local-matches` on reference briefs.
- **`scripts/acceptance/pilot-capture.mjs`** (QA): no selector change is needed. Source rows keep `[data-source]`, quotes
  are `blockquote`, and summaries carry no raw Markdown. `brief.matchesAction` should look in `#local-matches` for
  `a.btn-primary`.
- **`tests/ui-campaigns-add.test.ts`** (UI-CALLS): nothing breaks. The brief and facility only pass the optional picker
  props, and UI-CALLS renders them.

My own test files that other owners' changes had broken are green again:

- `ui-copy-dedupe:323,328` and `ui-research-citations:356-414`: UI-RESEARCH's ResultRow wording ("Evidence & details",
  "Not confirmed", the routing line).
- The brief citations in `ui-research-citations`, which now test the short attribution.

### Requests for other owners

- **BE-PLUMBING:**
  - Please make `BriefView.callPrep` (reference briefs) and `FacilityDetail.callPrep` always non-null for an existing
    facility. The UI falls back to the stored talk track only when it is absent.
  - Optionally add the route basis ("Published", "Confirmed by rep …") to `CallPrepView.route.dates`, so the brief keeps
    saying where the number came from.
- **UI-GUIDE:** apply the Guide table; update `sop.mjs` per the entries above.
- **QA:** apply the script entries above (`e2e-ui.mjs`, `capture.mjs`, `pilot-capture.mjs` `matchesAction`).
- Wave-0 labels: none wrong.
- Requests addressed to UI-BRIEF:
  - FOUNDATION's Evidence props: done.
  - BE-CONTENT's `unconfirmedNote`: done on the fallback path.
  - BE-PLUMBING's `?searchId=`, `callPrep`, `typeConfirmed`/`typeBasis`, `tags[].acceptance`, `EvidenceView.kind`,
    `SourceView.publisher`, `role`, and derived-search `territoryName`/`connects`/`editable`: all used.
  - UI-CALLS's picker props: done (`suggestedName`, `subject`, `fromSearchId`).
  - UI-RESEARCH's `collapsedSources` and `matchActionHref`: done.

### Checks run

- `npm run typecheck`: 0 errors.
- Owned non-browser files, 247/247 green: `tests/{ui-research-brief-callprep,ui-research-brief,ui-brief-facility-fixes,ui-facility-detail,ui-facility-contact,ui-research-citations,ui-copy-dedupe,ui-copy-repeats,ui-copy-repeats-dates,sources}.test.ts`.
  - New or rewritten cases: reference vs local layout; every Local matches variant; one filled button;
    attributions/anchors; source rows, source facts, readable excerpts and research notes; B27 (a stored question
    presupposing bagging shows in no script or Say callout); facility header fit, CallPrepBlock order and strings,
    identity banner, type unconfirmed, no eligible match, removed searches, DNC, needs a number; brief role and variant
    unit tests; sources retrievals, publisher and grouping.
- Browser suites, each run alone:
  - `tests/ui-research-brief-layout.test.ts` 12/12:
    - at 1366×768, 840×900, 390×844, 855×643 and 1440×900: the identity line and the primary Local matches control
      are in the first view, and the href is the derived search;
    - evidence: 5 source rows, 0 excerpts visible, no Markdown/meta-og in summaries, section < 900 px;
    - keyboard: attribution → excerpt focused (source and Evidence open) → Back to claim → browser Back;
    - white call-prep block with exactly one peach element (`.say`) on reference and local briefs;
    - local target: number, routing instruction and question above 768 at 1366×768.
  - `tests/ui-facility-layout.test.ts` 10/10:
    - the call-prep facility at the three pilot sizes: 1366 → number, route line and question above 768; 840 and 390 →
      name, fact and number in the first view, plus the jump link;
    - the fit once, "Company line" beside the number, the opener starting "Hi, this is <rep>", white block with peach
      `.say` only;
    - keyboard attribution → excerpt → back;
    - the directory record: "Verify facility identity" in the first view, no "Production plant Published", the identity
      sentence once.
  - `tests/workflow-browser.test.ts`: 13/13.
  - `tests/ui-browser.test.ts`: 10/13. The 3 failures are UI-CALLS pages (Campaigns, Handoff, Metrics), already listed
    in UI-CALLS' handoff.
  - `tests/ui-research-layout.test.ts`: 17/18. The failure is the brief entry above.
- Full Vitest without browser suites: 1872 passed, 38 failed. None is in my files. They are:
  - `workflow-{guide,state,copy,facts}` (UI-GUIDE, wave 2; the brief rows above are mine);
  - `acceptance-data-{new,saved,persistence}` (BE-CONTENT and BE-PLUMBING wording, listed in their handoffs);
  - `dates-workspace-zone:86` (pre-existing).
- E1 scans on owned paths (territory/rep literals, seed companies, type sizes, icon sizes, OpenAI): nothing printed. No
  icon below 16 px remains, so there are no pill exceptions to list.
- No server or browser left running. The suites close their own Chrome and HTTP server. `./data` was never touched.

### Verified only with fixtures

- **The in-territory (local target) brief (B6/UB4):** `localTargetBrief()` in `tests/ui-brief-layout-fixtures.ts`
  (role `local_target`, `callPrep` set; built on `tests/ui-brief-render-fixtures.ts`). The workspace has no such brief.
- **Every `CallPrepView`-driven rendering** (brief reference contact, local target, facility): `callPrepView()` /
  `verifyCallPrep()` in `tests/ui-brief-render-fixtures.ts`. No run against BE-PLUMBING's live `buildCallPrep` output
  on the workspace copy (QA's AFTER capture covers it).
- **The Mary's evidence targets** (9 rows, GOED packet one row, < 900 px): checked on the long reference fixture (5
  rows, the shared filing one row). The real counts need QA's capture on the workspace copy.
- **The derived-search `territoryName` / `connects` / `editable` fields:** fixtures only.

## UI-CALLS

Wave 1. Tasks UC1–UC9 done. Every rep-visible label is in the `// <wave1:UI-CALLS>` block of
`src/lib/client/vocabulary.ts` (or a wave-0 export). Data comes from the wave-0 contracts only: `CallsStartView`
(`GET /api/calls/start`), `AddPreview` (`GET /api/campaigns/add-preview`), `CreateCampaignWithMembersResponse`,
`CampaignSummary.dueCallbackCount`, `QueueItem.callPrep` and `HandoffFields.nextStep/researchToVerify`. Each one is
optional, and the screen falls back when it is absent (details below).

### What changed for the rep

- **Empty Calls (UC1, K1–K13).**
  - When the queue is entirely empty (no items, nothing held out, no future callback), the two empty panels are
    replaced by one left-aligned empty state (`CallsStart`, `src/components/calls/CallsStart.tsx`). Its decision
    logic is `callsStartModel()` in the new pure module `src/components/calls/start.ts`.
  - It renders nothing (a spinner) until `/api/campaigns` and `/api/calls/start` have answered. The start view is
    fetched only when nothing is pending.
  - Case order, callbacks first:
    1. "Resume N callbacks due" opens the campaign with the most due callbacks; "All due callbacks" links to `/calls`
       when another campaign also has some.
    2. A scoped campaign that was worked through offers "Call another campaign" with up to 3
       "<name> · N callable" links, or "Choose a campaign". The queue's own detail line stays.
    3. A filter that hides calls offers "Show all".
    4. Eligible research offers "Review N eligible in <stored search name>", with the source's provenance beside
       it, "Other saved lists" (provenance, "N eligible", "M also in the list above") and "Find other plants".
    5. Nothing eligible offers "Review N held in <search>" or "Edit this search".
    6. No research offers "No research yet · <territory>", "Find plants" and "Research a company".
  - There is exactly one filled button. Every action is a link (or Show all), so nothing is added or dialed.
  - The scope select and the chips show only when a campaign exists or the queue has something.
  - If the start view is unavailable, the queue's own message shows in the same page composition.
- **Scope switching (K38).** The queue is stored with the scope it was loaded for (`queueForScope`). Switching the
  scope select never shows the previous campaign's items.
- **Phone list (K11).** When the first pending call is a due callback, one primary button sits above the list:
  "Start with callback due <when> · <name>".
- **Populated Calls (UC4, K30–K35).**
  - The dial block reads: number + Call / Copy number; directly beneath, the routing instruction
    (`callPrep.routingInstruction` for prospects; for callbacks and referrals the same wording built from the queue's
    route and contact with `routingInstruction()`); then one quiet line (basis · dates · source link) with
    "Number dated YYYY" in amber when the number's page is old.
  - The route-type pill and the route's own label are gone from the dial block. The label is under Sources
    ("Number · <type> · <label>"). The separate "Ask for" row is gone, because the routing line names who to ask
    for.
  - A prospect shows the fit line (`callPrep.whyThisSite.text`) with its caveat as amber `Uncertain` text instead of
    the generic reason.
  - The opener is the one peach `.say` callout, with "Once routed, ask: …" on its own line and the question caveat
    under it.
  - The prior note ("Last") moves above the opener when there is a note or a referral reason. A note equal to the
    due banner's note is not repeated.
  - The outcome controls sit after `--space-task` and a hairline.
  - Due banner: line 1 "Callback due · when · window · overdue"; line 2 "<person> · <role> · Referred by <referrer>
    on <date>"; line 3 the prior note; line 4 earlier tries.
  - A prospect with no number shows "Needs a number" plus the restriction text.
  - "Logged" and "Skipped" are plain metadata (no pill). Icons are 16/18 px from `Icons`.
- **Upcoming callbacks (K32, K33).**
  - The queue group is now "Upcoming callbacks · not due yet". Each row (`data-field="upcoming-callback"`) carries
    the time with its zone, the person, "Referred by X on <date>", the action and the prior note.
  - Campaign members read "Callback due …" (`data-field="callback-due"`) or "Upcoming callback … · person ·
    Referred by …".
- **Campaigns (UC2).**
  - Empty Campaigns uses the same Calls start body (title "No campaigns yet", sentence "Select facilities on a list,
    then choose Add to campaign."), with "Create an empty campaign" in a disclosure. Without a start view it offers
    Find plants.
  - The list gains a "Callbacks due" column when any campaign has callbacks due. The cell is a link to
    `/campaigns/<id>` and is empty when the count is 0.
  - The Members link reads "Add more from <most common source search>", else the top saved list, else "Add from
    Research" (to `/research#find-similar`).
  - An empty campaign's Members view uses the same page composition.
  - "Campaign not found" now uses the page composition too.
- **Add to campaign (UC3, K16–K27).**
  - Opening the picker makes a `requestKey` and reads `GET /api/campaigns/add-preview`. Nothing can be committed
    until the preview loads; a failed preview shows Retry.
  - Title: "Add <facility> to a campaign" or "Add N facilities to a campaign" (or the `subject` name with
    "place · note").
  - Each existing campaign shows "Add N to <campaign>" (+ "M already in this campaign"). When every selected
    facility is already there, it shows the link "Already in <campaign> · Open in queue" to `/campaigns/<id>?f=<id>`.
  - Noted groups appear one line each (a reference site is not also reported as outside the territory). Held
    facilities are listed by name. Same-site records are counted once.
  - The name field is prefilled from `suggestedName` (server), else the prop. It is editable, selected on focus, and
    capped at `CAMPAIGN_NAME_MAX`.
  - The commit reads "Create campaign with N facility/facilities". It is disabled with "Nothing to add: …" when N = 0.
  - One `POST /api/campaigns {name, facilityIds, fromSearchId, requestKey}` per commit, behind an in-flight `useRef`
    lock. An error shows Retry with the same key. A 200 `created: false` shows the same note as a 201.
  - "Open call queue" goes to `/campaigns/<id>?f=<first added or present canonical id>`.
  - Escape, Cancel or focus leaving the dialog closes it. The caller's selection is never touched.
  - `trigger="compact"` gives a small button.
  - `CampaignList` and `messages.ts` use `CAMPAIGN_NAME_MAX` (80); the 120 limits are gone.
- **Handoffs (UC5).**
  - Next commitment is the agreed next step, else "Interest: <automation interest>", else (older drafts) the notes.
  - A blank owner reads "Unassigned" in the summary and the list. The detail page adds "· add the territory rep".
  - "Research to verify" is a summary row (when present) and an editor group. "Agreed next step" is its own group.
  - The outcome form's Territory rep placeholder is "Unassigned". CSV and copy text are server-side and unchanged
    (blank owner stays blank).
- **Metrics (UC6).**
  - "Dials opened" is a quieter fourth figure on the same hairline row (`data-quiet-figure="dials"`, "Not
    attempts"). There are still exactly 3 `[data-figure]`.
  - The counting definition appears once (`data-field="counting-definition"`), and the full rules sit behind "How
    these are counted".
  - The restatements are removed. An empty range is the page composition ("No completed attempts in this range." +
    Open Calls).
- **Settings (UC6).**
  - Section links are plain links.
  - Providers sit on `.grid-list` with the tracks `minmax(12rem,16rem) minmax(0,1fr) 9rem`. "Optional" is plain
    text.
  - Section content is capped at 60rem (territory at 72rem). The lead and the territory line use `--measure`.
  - CRM import: Preview is a plain `.btn` and Import is `.btn-primary` (no `.btn-dark`).
- **Empty states (UC7).** Calls start, Campaigns, Handoffs ("No handoffs yet" + Open Calls with the phone icon),
  empty Members, the metrics empty range, "Campaign not found" and "Handoff not found" all use
  `EmptyState` with a title (`.empty-page`, `data-empty-state`, `data-state`).
- **Tokens and literals (UC8, UC9).**
  - No font-size below 13 px and no fractional px sizes in owned CSS. The 12 px values became `--fs-tag`.
  - `70ch`/`60ch` became `--measure`.
  - No lucide size below 16 in owned TSX.
  - The rule-4 literal hits in owned files are scrubbed. The E1 literal, type-size and icon-size scans print
    nothing for `src/components/{calls,campaigns,handoff,settings,shell}/**` and
    `src/app/{calls,campaigns,handoffs,metrics,settings}/**`.

### Decisions taken (read before using)

1. **`noResearchLabel` follows lead answer G2.** It returns "No research yet · <territory>", not "No research in …
   yet", so the territory name stands alone (the same choice FOUNDATION made for `localMatchesLabel`).
2. **Calls start primary source.** The primary is the first eligible source with `notInCampaignCount > 0`, else the
   first eligible one, in server order. The other eligible sources (up to 3) are secondary.
3. **"Show all" stays the empty-filter label.** It is the existing label, and tests and the guide use it.
4. **Case 1 also applies when a chip filter hides pending calls.** "Show all" is then kept as a secondary.
5. **The next-commitment fallback.** Notes are kept as a third fallback so that drafts saved before `nextStep`
   existed still show their meeting notes.
6. **The fixture opener keeps the rep name "Nick".** In `tests/ui-fixtures.ts` the opener text is now the
   reception-opener form, but the name stays "Nick" because `tests/ui-browser.test.ts:106,186` (QA) stubs and
   looks for that name. QA may rename both together.

### Guide table

| Page | Old label | New label | Accessible name | Source | When |
|---|---|---|---|---|---|
| `/research/searches/[id]` (picker) | Add N facilities | Add <facility> to a campaign / Add N facilities to a campaign | `/^Add .+ to a campaign$/` (dialog) | `addToCampaignTitle` | after Add to campaign |
| picker | New campaign | New campaign name (prefilled with the stored search name) | `New campaign name` | `NEW_CAMPAIGN_NAME`; `data-field="campaign-name"` | after Add to campaign |
| picker | Create | Create campaign with N facility/facilities | `/^Create campaign with \d+ facilit(y\|ies)$/` | `createCampaignLabel` (wave 0); `data-action="create-campaign"` | after Add to campaign |
| picker | (new) | Add N to <campaign> + "M already in this campaign" | `/^Add \d+ to /` | `addToCampaignLabel`, `alreadyThereLabel` (wave 0); `data-action="add-to-campaign"` | a campaign exists |
| picker | (new) | Already in <campaign> · Open in queue | `/^Already in .+ · Open in queue$/` | `alreadyInLabel` (wave 0); `data-field="already-in"` | every selected facility is already there |
| picker | (new) | Existing campaigns (section label) | text | `EXISTING_CAMPAIGNS` | a campaign exists |
| picker | (new) | Cancel | `Cancel` | literal in `AddToCampaign.tsx` | after Add to campaign |
| picker | (new) | noted-group lines, "Held for review, not added:", "Nothing to add: …" | text | `ADD_PLAN_NOTE_LABEL` via `planNoteLines` (`campaigns/messages.ts`), `nothingToAddLabel` | when the plan notes them |
| picker | (new) | Checking what will be added | text | `LOADING_PREVIEW` | while the preview loads |
| result note | Open call queue | unchanged label; href now `/campaigns/<id>?f=<facility>` | `Open call queue` | `OPEN_CALL_QUEUE`; `data-action="open-queue"` | after adding |
| result note | Added N to <campaign> | unchanged | `/^Added \d+ to /` | `addedMessage` (`messages.ts`) | after adding |
| `/research/searches/[id]` | M.willAdd "Add to campaign adds N facilities: …" | removed (counts are in the dialog) | — | (UI-RESEARCH removed it from the selection bar) | — |
| `/campaigns/[id]` Members | Add from Research | Add more from <search> / Add from Research | `/^(Add more from .+\|Add from Research)$/` | `addMoreFromLabel`, `ADD_FROM_RESEARCH`; `data-action="add-more"`; href is the search, else `/research#find-similar` | the Members view |
| `/campaigns/[id]` Members | Callback <when> | Callback due <when> · … / Upcoming callback <when> · <person> · Referred by … | `/^(Callback due\|Upcoming callback) /` | `CALLBACK_DUE`, `UPCOMING_CALLBACK`; `data-field="callback-due"` / `"upcoming-callback"` | a member has an open follow-up |
| `/campaigns/[id]` | Campaign not found (panel) | Campaign not found (h2) + All campaigns | `Campaign not found` | `CAMPAIGN_NOT_FOUND`, `ALL_CAMPAIGNS` | unknown id |
| `/campaigns` | Find facilities in Research | Calls start primary (e.g. Review N eligible in <search>) or Find plants | `/^Review \d+ eligible in /` or `Find plants` | `callsShortcutLabel` / `FIND_PLANTS` | no campaigns |
| `/campaigns` | No campaigns yet (span) | No campaigns yet (h2) + "Select facilities on a list, then choose Add to campaign." | heading | `NO_CAMPAIGNS_YET`, `CAMPAIGNS_EMPTY_SENTENCE` | no campaigns |
| `/campaigns` | Create an empty campaign | unchanged | — | `CREATE_EMPTY_CAMPAIGN` | no campaigns |
| `/campaigns` | (new) | Callbacks due (column) | header text; the cell link is named "N callbacks due in <campaign>" | `CALLBACKS_DUE`; `data-field="callbacks-due"` | a campaign has callbacks due now |
| `/calls` | Q.scope, chips | unchanged labels; `when` is now "a campaign exists or the queue has something" | — | `htmlFor="calls-scope"` | see when |
| `/calls` (empty) | (new) calls.emptyShortcut | Review N eligible in <stored search name> | `/^Review \d+ eligible in .+/` | `callsShortcutLabel` (wave 0); `data-action="calls-start-primary"` | eligible saved research, nothing to call |
| `/calls` (empty) | (new) titles | Build your first call list / Add facilities to <campaign> / No eligible facilities yet / No research yet · <territory> | heading | `BUILD_FIRST_CALL_LIST`, `addFacilitiesToLabel`, `NO_ELIGIBLE_YET`, `noResearchLabel` | empty Calls |
| `/calls` (empty) | (new) findOtherPlants | Find other plants | `Find other plants` | `FIND_OTHER_PLANTS`; `data-action="find-other-plants"` | eligible or held research |
| `/calls` (empty) | (new) | Other saved lists · "<name> · <provenance> · N eligible · M also in the list above" | text | `OTHER_SAVED_LISTS`, `eligibleCountLabel`, `alsoAboveLabel`; `data-field="calls-start-source"` | more than one eligible list |
| `/calls` (empty) | (new) | Review N held in <search> / Edit this search | as shown | `reviewHeldInLabel`, `EDIT_THIS_SEARCH` | nothing eligible |
| `/calls` (empty) | (new) | Find plants / Research a company | as shown | `FIND_PLANTS`, `RESEARCH_A_COMPANY` | no research |
| `/campaigns/[id]` (Calls view) | (new) resumeCallbacks | Resume N callbacks due (+ All due callbacks) | `/^Resume \d+ callbacks? due$/` | `resumeCallbacksLabel`, `ALL_DUE_CALLBACKS`; `data-action="resume-callbacks" data-campaign-id` | scoped campaign has nothing pending; another has due callbacks |
| `/campaigns/[id]` (Calls view) | (new) callAnotherCampaign | Call another campaign · "<name> · N callable" / Choose a campaign | `/ · \d+ callable$/` | `CALL_ANOTHER_CAMPAIGN`, `campaignCallableLabel`, `CHOOSE_A_CAMPAIGN` | scoped campaign worked through |
| `/calls` (phone list) | (new) startWithCallback | Start with callback due <when> · <name> | `/^Start with callback due /` | `startWithCallbackLabel`; `data-action="start-with-callback"` | the first pending call is a due callback (390 px) |
| `/calls` | Q.askFor "Ask for" (label column) | removed; who to ask for is in the routing line under the number ("Company line · Ask for the <site>, then <role>") | text | `callPrep.routingInstruction` / `routingInstruction()` (`src/lib/callprep.ts`); `data-prep="route-line"` | a facility is selected |
| `/calls` | route-type pill + route label in the dial block | removed; Sources shows "Number · <type> · <label>" | — | `data-field="route-source"` | — |
| `/calls` | Q.referredBy | unchanged words; now in the banner line 2 "<person> · <role> · Referred by <referrer> on <date>" (and the referral line under the routing line) | `/^Referred by /` | `Referred by {referrer}` (still literal in `FacilityBriefPanel.tsx`) | a referral is on record |
| `/calls` | Q.upcoming "Upcoming callbacks (N)" | Upcoming callbacks · not due yet (N) | `/^Upcoming callbacks/` (still matches) | `UPCOMING_CALLBACKS_GROUP` | callbacks scheduled later |
| `/calls` | (new) | Once routed, ask: <question> | text | `ONCE_ROUTED` (wave 0); `data-prep="question"` | a prospect with a question |
| `/calls` | Open brief / Facility / Log outcome | unchanged labels, new icons (`Icons.brief`, `Icons.site`, `Icons.logOutcome`) | unchanged | the sources "/> Open brief", "/> Facility", "/> Log outcome" still exist | — |
| `/handoffs/[id]` | H.summaryCommitment (source `label: "Next commitment"`) | Next commitment (value = agreed next step, else "Interest: …") | `Next commitment` | `NEXT_COMMITMENT`, `interestLabel` (source text is now `label: NEXT_COMMITMENT`) | — |
| `/handoffs/[id]` | H.summaryOwner / H.notRecorded on Owner | Owner: "Unassigned · add the territory rep" when blank | `Unassigned` | `UNASSIGNED` (wave 0), `ADD_TERRITORY_REP`; `data-field="owner"` | no territory rep |
| `/handoffs/[id]` | (new) | Research to verify (summary row + editor group), Agreed next step (editor group) | headings and labels | `RESEARCH_TO_VERIFY_GROUP`, `AGREED_NEXT_STEP_GROUP`, `HANDOFF_FIELD_LABELS.nextStep/researchToVerify` | research to verify recorded (row) / always (groups) |
| `/handoffs/[id]` | Handoff not found | Handoff not found (h2) + All handoffs | heading | `HANDOFF_NOT_FOUND`, `ALL_HANDOFFS` | unknown id |
| `/handoffs` | No handoffs yet (span) + "…outcome **Meeting booked**." | No handoffs yet (h2) + "…outcome Meeting booked." + Open Calls | `Open Calls` | `NO_HANDOFFS_YET`, `HANDOFFS_EMPTY_SENTENCE`, `OPEN_CALLS` (source is now `/> {OPEN_CALLS}`) | no handoffs |
| `/handoffs` list | Owner "Not recorded" | Owner "Unassigned" | — | `UNASSIGNED` | blank owner |
| `/calls` outcome form | Territory rep (no placeholder) | placeholder "Unassigned" | `Territory rep` | `UNASSIGNED` | outcome Meeting booked |
| `/metrics` | metrics.dials "Dials opened: N — dialer or copy actions, not attempts…" | figure "Dials opened" N "Not attempts" | `/^Dials opened/` (still matches) | `DIALS_OPENED`, `NOT_ATTEMPTS`; `data-quiet-figure="dials"` | always |
| `/metrics` | (new) | counting definition, once | text | `COUNTING_DEFINITION` (wave 0); `data-field="counting-definition"` | always |
| `/metrics` | (new) | How these are counted (disclosure) | `How these are counted` | `HOW_COUNTED` (wave 0), `COUNTING_RULES` | always |
| `/metrics` | metrics.empty | No completed attempts in this range. (now an h2; "Numbers appear after…" removed) | heading | `NO_ATTEMPTS_IN_RANGE` | nothing saved in range |
| `/metrics` | metrics.openCalls | Open Calls (unchanged label; the source "/> Open Calls" is now `/> {OPEN_CALLS}`) | `Open Calls` | `OPEN_CALLS` | nothing saved in range |
| `/settings` | section nav pills | plain links (same labels) | unchanged | — | — |
| `/settings` | provider "Optional" pill | plain text "Optional" | unchanged | `stateLabel` (`liveResearch.ts`) | provider not configured |

### Tests/scripts I broke

- **`tests/workflow-guide.test.ts`** (UI-GUIDE). The control-source checks fail for C.dialog (`Add {plural(count`),
  C.newCampaign (`New campaign\n`), C.create (`Create\n`), H.summaryCommitment (`label: "Next commitment"`) and
  metrics.openCalls (`/> Open Calls`). Apply the Guide table above. (M.willAdd and the research rows in that run
  belong to UI-RESEARCH.)
- **`tests/ui-browser.test.ts`** (QA). 3 cases, run alone: 10 of 13 pass.
  - `:309` empty Campaigns. Old: a link "Find facilities in Research" to `/research`. New: stub
    `GET /api/calls/start`; the primary is then the Calls start shortcut, or "Find plants" to
    `/research#find-similar` with no stub (or a 404).
  - `:336` handoff detail. `values[0]`: old "End-of-line case packing", new "Interest: End-of-line case packing" (no
    `nextStep` in the stub). `values[3]`: old "Not recorded", new "Unassigned · add the territory rep".
  - `:370` metrics with attempts. Old `/Dials opened: 4/`; new: `[data-quiet-figure="dials"] dd` starts with "4".
  - `:113-118` stubs: add `/api/calls/start` (a `CallsStartView`) and `/api/campaigns/add-preview` (an `AddPreview`)
    for picker or empty-state checks. Without them the screens fall back as described above.
- **`scripts/e2e-ui.mjs`** (QA):
  - `:125`: empty Campaigns no longer has "Find facilities in Research" (see above).
  - `:161`: the dialog button is "Create campaign with N facilities".
  - `:170`: the Open call queue href is `/campaigns/<id>?f=<facility>`.
  - `:128`: the "New campaign" button on /campaigns is unchanged.
- **`scripts/acceptance/research-to-call.mjs`** (QA):
  - `:151`: the button is "Create campaign with N facilities".
  - `:162`: the href now ends `?f=<canonical id>`.
  - The picker now makes one `POST /api/campaigns` with `facilityIds` and `requestKey` (no separate `POST /members`
    for a new campaign) and a `GET /api/campaigns/add-preview` on open.
  - `:319`: the banner's referrer comes from the structured `referrer` field ("Referred by <referrer> on <date>").
    The `/Referred by .*Receptionist/` check holds only if the stored referrer includes the role.
- **`scripts/acceptance/sop.mjs:448`** (UI-GUIDE): `{ name: "Create" }` becomes
  `/^Create campaign with \d+ facilit/`.
- **`scripts/e2e-api.mjs`**: no UI selector of mine. Campaign create with members is BE-PLUMBING's contract.
- **`scripts/acceptance/pilot-capture.mjs:853` `ROUTE_LABELS`** (QA). The Calls dial block no longer shows a route
  pill. The route words now come from the routing line ("Site switchboard", "Company line", …).
- **`tests/ui-copy-repeats-dates.test.ts`** (UI-BRIEF). It does not render the Calls dial block or banner and is
  green. No change is needed there for K30.

### Requests for other owners

- **BE-PLUMBING:** implement the following; until then the UI falls back as noted.
  - `GET /api/calls/start`. Without it, empty Calls shows the queue's own message in the page composition, and
    empty Campaigns shows Find plants.
  - `GET /api/campaigns/add-preview`. Without it the picker shows "Could not check what will be added" + Retry, and
    nothing can be committed.
  - `POST /api/campaigns` with `facilityIds`/`requestKey`, returning `CreateCampaignWithMembersResponse`.
  - `CampaignSummary.dueCallbackCount`.
  - `QueueItem.callPrep`. Without it, Calls uses the queue's route/contact wording and the reason line.
  - The picker reads `plan.facilities[].outcome/canonicalId` for the `?f=` target. When the response has no `plan`,
    it falls back to `requested` minus `held` mapped through `mapped`.
- **QA:**
  - Apply the `ui-browser`/script entries above.
  - E2 "Calls (empty)" expects `data-field="calls-start"` around one `[data-empty-state]`.
  - The primary carries `data-action="calls-start-primary"`.
  - The phone due-callback button is `data-action="start-with-callback"`.
  - Rename "Nick" in `tests/ui-fixtures.ts:34` together with `ui-browser.test.ts:106,186` if invented names are
    wanted there.
- **UI-GUIDE:** apply the Guide table. K47: update the call-and-log chapter step 1 to the Calls start shortcut.
  CampaignPreview: crop it to the checked row, the bar and the dialog commit ("Create campaign with 1 facility").
- **UI-RESEARCH / UI-BRIEF:** pass the new picker props.
  - `suggestedName`: the stored search name on a match list; the facility or primary-search name on briefs and
    facilities.
  - `fromSearchId`, when the rep came from a search.
  - `subject`: name, `placeText`, and a note such as `REFERENCE_SITE` for a reference site.
  - `trigger="compact"`: the selection bar.
  - Pass `AddResultNote` the full `AddMembersResponse`, so `plan` reaches the `?f=` link.

### Checks run

- `npm run typecheck`: 0 errors on the final run. An earlier run showed only `tests/calls-fixtures.ts:339` (BE-PLUMBING,
  mid-edit).
- Owned Vitest files, all green (13 files, 226 tests): `tests/ui-{outcome,queue,queue-empty,handoff,handoff-summary,campaigns,campaigns-add,campaigns-metrics,daily-dates,settings-import,settings-territory,settings-zones,settings-shell}.test.ts`.
- New and updated cases:
  - Calls start: every state; the callbacks-due-elsewhere case (B, 2 / C, 1 → Resume 2 → `/campaigns/B` + All due
    callbacks; the scoped campaign's own entry is ignored); case precedence; K12 (no form, no `/api/` or `tel:`
    links).
  - The K38 scope guard and render.
  - Phone due-callback start.
  - The UC4 dial block, fit and caveat, `.say`, needs-number, banner lines and `.actions` spacing.
  - Upcoming rows (person, referrer, time, zone).
  - Members' Add more from, the Callbacks due column (2 → shown, 0 → nothing) and `CAMPAIGN_NAME_MAX` = 80
    everywhere.
  - Picker previews: held, mapped, outside territory, reference site, DNC, customer, needs a number, already-in,
    nothing to add, preview failure and Retry.
  - `created: false` gives the same note.
  - Handoff Unassigned / next step / research to verify, and the metrics definition.
- `npx vitest run tests/ui-browser.test.ts` (alone): 10/13. The 3 failures are listed above. No Chrome was left
  running.
- Full Vitest run (browser suites excluded): the failures outside my files are in other owners' areas, mid-edit or
  pre-existing:
  - `workflow-{state,copy,facts}`, `ui-copy-dedupe`, `ui-research-citations`, `ui-research-matches-fixes`,
    `ui-facility-detail`, `calls-facility`, `acceptance-data-{new,saved,persistence}` and the pre-existing
    `dates-workspace-zone`.
  - `workflow-guide` fails both for my rows (above) and for research rows.
- E1 scans on owned paths: the literal, OpenAI, type-size and icon-size scans print nothing.

### Verified only with fixtures

- No server ran and the workspace copy was not used. Every UI-CALLS screen was checked with static renders on
  invented fixtures (`tests/ui-daily-workflow-fixtures.ts`: `callsStartView`, `startSource`, `campaignSummary`,
  `planFacility`, `addPlan`, `addPreview`) and with the stubbed `tests/ui-browser.test.ts`.
- These still need QA's browser checks on real routes: the populated Calls layout (dial-block order, the
  `--space-task` gap, banner lines) and the "heading x = h1 x" alignment at the pilot sizes.

## UI-GUIDE

Wave 2. Tasks UG1–UG7 done (V24 verified). Every wave-1 Guide table row is applied, and each control was checked
against the component source, not only the tables. Owned files only: `src/components/workflow/**`,
`src/app/workflow/**`, `DESIGN.md`, `tests/workflow-*.test.ts` and `scripts/acceptance/sop.mjs`.

### What changed for the rep

- **Quick start (UG2, V19).** Each step is now one short instruction. The same six rows are in `steps.ts` and in
  DESIGN.md's "Workflow tab · ready-to-use copy" table:
  1. "Open **Research** and choose **Run first research batch**."
  2. "Open a match list and read each row’s reason, route and role; **Evidence & details** shows the source."
  3. "Tick the facilities you want, then choose **Add to campaign**."
  4. "Choose a facility, press **Call** and read the opener."
  5. "Choose **Log outcome**; add **Referral** or **Add callback** if you agreed one, then **Save & next**."
  6. "When a callback is due, open **Calls**: the person, who referred you and your note are there."
- **Step 1 after the batch has run** is one sentence naming the label from the rep's own Research tab:
  - The form is "On **Research**, choose **<label>** beside <company>.", where <label> is View N eligible, Review N
    held, 0 matches or N saved matches, or else the brief label.
  - The second link opens that list directly.
  - When live research needs setup, the reason ("…these are the saved versions until it runs.") is a small note
    under the links (`WorkflowStep.note`).
  - The running and attention variants are one sentence each.
- **Illustrations (UG3, V20–V23, V16, V5/V7/V8).** Each step has one cropped picture of what to click:
  - The picture uses the global `.illus` frame (dashed, unfilled buttons). The taught control is ringed by
    `.illus-target`, with the step number on the ring.
  - A bordered "Example" label with a 16 px icon sits in the frame's corner, or above the picture at ≤860 px.
  - The six pictures:
    1. The batch button, plus one reference row in the "Reference company · Company brief · Matches" columns.
    2. One match row (name and city, fit with year plus the amber "Packing method unconfirmed", number and "Company
       line · Ask for …"), with Evidence & details ringed.
    3. **One checked row and the one-line selection bar "1 selected ▾ · Add to campaign"**, then "Create campaign with
       1 facility → Open call queue".
    4. The number with Call and Copy number, the routing line, then "Say this: <reception opener> / Once routed, ask:
       <question>".
    5. The Referral outcome pressed, Add callback on, and Save & next.
    6. The due-callback banner (time and zone, the person, "Referred by … on …", the prior note).
  - Every label comes from vocabulary.ts or the product builders. The call lines are built by
    `callprep.receptionOpener` / `routingInstruction` and `questions.packingQuestion` ("How do finished loaves get
    packed for wholesale orders today?"). No sample phrase mentions bagging.
  - Page height at 1366×768 with the chapters closed is ≤ 1800 px (it was 3198), and a browser test checks this.
  - `workflow.module.css` now uses tokens (`--fs-*`, `--measure`, `--space-*`). There is no size below 13 px and no
    fractional px, and every icon is 16 px (`ICON`), including the Open links and the back arrow.
- **Data-derived (UG4, V27, C10).**
  - `readWorkflowWorkspace` also returns `sdrName` (`providerStatusFor(db).sdrName`) and `territoryName`
    (`getActiveTerritory`, else `batchTerritoryName`).
  - The sample opener names the configured rep, or the labeled example caller "Sam Example" when no name is passed.
  - The match picture's scope line shows the territory as a value: "Example bakery plants · 2 eligible · <territory>"
    (lead answer G2: no article, no "in the …").
  - The step instructions, previewLabels and chapter steps name no territory or rep. Seed names appear only in the
    labeled "From the saved public records" examples (the ch1 reference list moved there).
- **Chapters (UG1, UG6).**
  - **Chapter 1:** View N eligible / N need review / Review N held / 0 matches. The Find plants and Research a company
    shortcuts. A new Edit this search step (Search name, territory read-only, Run edited search, Cancel edit; the
    original search stays). The shared provenance line. A reference brief's searches are listed under Local matches.
  - **Chapter 2 (World Pantry):**
    - The identity line "Reference site · <site>, <City, ST> · Outside territory".
    - Local matches first (View N eligible · <territory> / Review N held / Edit this search).
    - Contact the reference company: the fact with its "publisher · year" attribution that opens the excerpt; the
      source rows; the number line with the routing line under it.
    - Verify first ("Who operates the Newark location, and what work happens there?"), with Say this / Once routed,
      ask: for a verified site. Scripts holds the follow-ups and voicemail.
    - The next step: the Local matches action leads; Add to campaign stays secondary on a reference.
  - **Chapter 3:** Match criteria and Match types (buttons); Filters (N); the fit sentence and "Packing method
    unconfirmed"; Contact route with "Ask for …"; Evidence & details (Opening question, sources by document); held
    named businesses with "Ask first:"; Sources needing a business name (N) and Name this business; 0 matches and Edit
    this search; the selection toggle "{n} selected" (Remove, Clear selection, "N hidden by filters", Show them).
    - Worked example: Firebrand "Baking documented here in 2022." plus the packing caveat. TCHO is a product comparison
      whose company line reads "Number dated 2021".
  - **Chapter 4:**
    - The header (identity line, fit with source and year, consequential status only).
    - The call prep: number, route type and clock, the routing instruction under the number, caveats, Say this and
      Once routed, ask:, and Jump to number and opener.
    - Contacts & routes with Route details, Verify facility identity, and "A name you set is not proof of the work".
    - Worked example (UG6), quoted from `getFacilityDetail(...).callPrep`: "Company line · Ask for the Alameda Point
      bakery, then the production or packing manager". Then: Once routed, ask "How do finished loaves get packed for
      wholesale orders today?" — the packing method is unconfirmed.
  - **Chapter 5:** the dialog (Add N facilities to a campaign: what will be added before saving), New campaign name
    prefilled from the search, Create campaign with N facilities, Add N to <campaign>, Already in <campaign> · Open in
    queue, and Add more from <search>. The sample campaign is renamed "Example bakery calls".
  - **Chapter 6:** the Calls start shortcut Review N eligible in <search> and Find other plants ("never adds or
    dials"), "Call another campaign", the routing line under the number (the old "Ask for" row is gone), and Say with
    Once routed, ask:.
  - **Chapter 7:** "Callback due · <time>" plus the person and "Referred by …"; "Upcoming callbacks · not due yet
    (N)"; "Resume N callbacks due"; and the handoff's Next commitment (the agreed next step), Unassigned, and the
    Agreed next step and Research to verify groups.
  - **Chapter 8:** Dials opened as the quieter figure, the definition said once, and How these are counted.
  - The contextual help links and `?from=` returns are unchanged (V28).

### Guide table

There are no new product labels. The guide imports the vocabulary exports (`EVIDENCE_AND_DETAILS`,
`EDIT_THIS_SEARCH`, `ZERO_MATCHES`, `ASK_FIRST`, `NAME_THIS_BUSINESS`, `ROUTE_DETAILS`, `JUMP_TO_NUMBER`,
`NEXT_COMMITMENT`, `UNASSIGNED`, `HOW_COUNTED`, …). Its `source` strings are the component expressions that render
them: `{EVIDENCE_AND_DETAILS}`, `label: eligibleLabel(e)`, `callsShortcutLabel(primarySource.eligibleCount,
primarySource.name)`, `{createCampaignLabel(willAdd)}`, `addToCampaignTitle(p.count`, and so on.

- **Literal sources**, used where the handoffs say no export exists: "Why" (`<summary>Why</summary>`), "Remove"
  (`Remove<span`), "Cancel", "Referred by {referrer}", "/> Open brief", "/> Facility", "/> Log outcome".
- **Removed controls** (the UI no longer has them):
  - Research: View N matches, Review N matches, Open search.
  - Brief: Jump to route and opener, View East Bay matches, Reference company, What we know, Contact route, Similar
    facilities.
  - Matches: What the match types mean, Route and next step, Ask for:, Details, Evidence (N sources), Review
    selection, Add to campaign adds …
  - Campaign dialog: New campaign, Create, Add from Research.
  - Facility: CRM status unknown, Contact route, Next action, Documented in YYYY.
  - Calls: Ask for.
- **Mentioned in words, not registered:**
  - Two brief controls appear only on a local-target brief: Call prep (the `call-prep-h` heading) and Jump to number and
    opener. No such brief exists in the saved records or the SOP mock, so they are described in plain text.
  - "Resume N callbacks due" and "Call another campaign" are quoted in chapter text. Registering them would add
    unreachable sop states.

### Tests/scripts I edited (my files)

- `tests/workflow-guide.test.ts`:
  - Per-control sources: all 285 registered controls are checked against their page's import graph.
  - Coverage lists for chapters 1–8.
  - Behavior checks rewritten against the shipped code:
    - the reference-brief primary rule (`leadsWithPrimary`, `variant="secondary"`);
    - attribution and source rows;
    - Contact the reference company / Jump to number and opener;
    - the dialog prefill and count;
    - empty Calls never adds or dials;
    - `HOW_TO_EVALUATE`.
  - New UG5 suite: every bold label in `steps.ts`, and in 10 adapted step-1 states, maps to a registered control
    (`quickStartControl`). Each step is one sentence under 140 characters.
  - New "no renamed label survives" checks: 14 retired labels are absent; no "East Bay"/"Nick" outside the labeled
    examples.
- `tests/workflow-copy.test.ts`:
  - DESIGN.md is still verbatim; new bold list and step 5 text.
  - The samples are built with the call-prep builders (`SAMPLE_OPENER` = `receptionOpener("Sam Example", "Alameda
    plant")`, `sampleOpener(sdrName)`). They make no presupposition and do not mention bagging.
  - Each frame has exactly one ring numbered with its step, an `.illus` canvas, and the expected text per frame
    (V22: one checked input, "1 selected", "Create campaign with 1 facility", "Open call queue").
  - `sdrName` and `territoryName` render.
- `tests/workflow-state.test.ts`: the one-sentence step 1 and `note`, with "View N eligible" labels.
- `tests/workflow-page-render.test.ts`: the READY fixture → "View 3 eligible"; the ring on the lead cell; the new
  previewLabel; the note.
- `tests/workflow-facts.test.ts` (saved corpus, temp DB):
  - Step 1 → "On Research, choose 2 saved matches beside Mary’s Gone Crackers." plus the note.
  - Chapter 2: 5 quotes; `callPrep.verifyQuestion`; the identity line equals "Reference site · Newark, CA operation,
    Newark, CA · Outside territory"; the Local matches variant is `zero`; follow-ups pass the presupposition guard
    with accepted tags.
  - Chapter 3: the fit texts, the packing caveat, and TCHO's `routeAgeLabel` = "Number dated 2021".
  - Chapter 4 (UG6, replacing the `facilityNextAction` regex): `callPrep.routingInstruction`, `question`,
    `whyThisSite.text` and the identity line are quoted. `unsupportedPresuppositions` is empty, and there is no
    bagging.
  - Chapter 5: the "Example bakery calls" result line and `alreadyThereLabel(1)`.
- `tests/workflow-calls-facts.test.ts`: the success line names "Upcoming callbacks · not due yet (N)".
- `tests/workflow-browser.test.ts`:
  - The READY fixture uses "View 3 eligible".
  - New case at 1366×768 (fresh and ready): page ≤ 1800 px; 6 frames, each with a dashed, `pointer-events:none`
    canvas, exactly one ring and the Example label first; every illustration button is unfilled.
- `scripts/acceptance/sop.mjs` (UG7):
  - Step-1 checks: one sentence plus the note; the count label "View N eligible / Review N held / 0 matches".
  - New: every Quick start bold label in every state maps to a control found on its page (V29).
  - Empty `/calls` and `/campaigns` are inventoried after the no-key batch (the Calls start shortcut).
  - `/research?edit=<WP search>#find-similar`: prefilled with no write, plus its inventory.
  - Matches:
    - the selection toggle replaces Review selection;
    - the Match criteria / Match types buttons;
    - Evidence & details and the source rows;
    - the campaign flow: Firebrand alone → the dialog prefill equals the stored search name and "Create campaign with 1
      facility"; then Select all → "Add N to SOP test campaign"; then "Already in SOP test campaign · Open in queue"
      → Escape.
  - The WP brief:
    - SOP questions via the identity line, the `claim-attribution` link, `[data-prep="route-line"]`, and Local matches
      / Contact the reference company actions;
    - the reference's Add to campaign is never primary;
    - `add-blocked` is found under `#reference-contact`.
  - `node --check` passes.

### Tests/scripts I broke

- None outside my files.
- Heads-up for QA: `scripts/e2e-ui.mjs:323` reads the whole Workflow page text for `Open brief`. Step 1 now names
  only one label, but "Open brief" is still in the step-1 picture, so the check should hold.

### Requests for other owners

None. Every wave-1 entry addressed to UI-GUIDE is applied:

- BE-CONTENT: `samples.ts`, ch4, `workflow-copy:115`, `workflow-facts:184`.
- UI-RESEARCH: Previews/researchState "East Bay matches" → `MATCHES_COLUMN`; `sop.mjs:311,434,439,707`.
- UI-BRIEF: `workflow-guide:249,326`; `sop.mjs:375-400`.
- UI-CALLS: the Guide table; ch6 step 1; the CampaignPreview crop; `sop.mjs:448`.

### Checks run

- `npm run typecheck`: 0 errors.
- From PowerShell, `npx vitest run` on `tests/workflow-{guide,state,copy,facts,calls-facts,page-render,nav}.test.ts`:
  7 files, 389/389.
- `tests/workflow-browser.test.ts` alone: 14/14. Chrome and the HTTP server are closed by the suite.
- E1 scans on `src/components/workflow/**` and `src/app/workflow/**`:
  - type-size and icon-size scans print nothing;
  - OpenAI scan: none;
  - literal scan: "East Bay" appears only in two labeled saved-records examples in `guide.ts`, and the workflow
    directory is excluded from E1. The `guideNav.ts` comment was scrubbed.
- Not run:
  - `npm run build` and `npm run acceptance:sop` (only QA and the gate build). `sop.mjs` is syntax-checked
    (`node --check`).
  - Its guide data loads as the script loads it: an esbuild bundle of `guide.ts` → 8 chapters, and
    `quickStartControl` maps all 10 static labels plus "View 2 eligible", "2 saved matches" and "Retry …".

### Verified only with fixtures

- The Quick start pictures and the page height: static renders and the bundled WorkflowPage in Chrome
  (`tests/workflow-copy.test.ts`, `tests/workflow-browser.test.ts`), with fictional samples.
- The chapter facts (World Pantry, Firebrand, TCHO, the step-1 labels) were checked on the saved corpus in a temp
  DB (`tests/workflow-facts.test.ts`), not on `test-results/pilot-baseline/workspace-copy.sqlite`.
  - On the workspace copy BE-PLUMBING measured Firebrand's question as "How does finished bread get packed…" and its
    fit as "Baking and mixing…". The chapter-4 example quotes the saved-corpus strings ("loaves", "Baking documented
    here in 2022."), as the test asserts.
  - QA: if the AFTER capture is taken on the workspace copy, expect the guide's labeled example to quote the
    saved-corpus wording.
- The on-screen guide control walk (`acceptance:sop`) has not run against the wave-2 build.

## QA

Wave 2. Tasks QA1–QA9 done, except QA9's `## Pilot summary`, which is written after the gate passes (the findings
below must land in wave 2.5 first). Every check ran on temp databases: temp copies of
`test-results/pilot-baseline/workspace-copy.sqlite` (backup API from a read-only connection), or fresh temp
workspaces. `./data/sdr.sqlite` SHA-256 `6AA94DFD…F582` before and after all runs; the snapshot is still `E807B7F0…4755`.

### What changed (QA's files)

- **QA8 · cross-owner test fixes** (the asserted behavior kept; only the copy the decisions changed):
  - `tests/acceptance-data-new.test.ts:492`, `tests/acceptance-data-saved.test.ts:244`: "Is case packing done at this
    site — and if so, by hand or on a machine?"; `acceptance-data-new.test.ts:518` `/pack/`; `:534` and
    `acceptance-data-saved.test.ts:340`: the "Company line · Ask for the Alameda Point bakery, then the production or
    packing manager · page date unknown, retrieved Nov 18, 2026" next action.
  - `tests/acceptance-data-persistence.test.ts:128,349`: "Direct line · Dana Ruiz (Fixture), Production manager ·
    confirmed by rep Nov 19, 2026" (the 6 cascading failures clear).
  - `tests/ui-browser.test.ts`: empty Campaigns (Calls start shortcut from a stubbed `GET /api/calls/start`), handoff
    owner ("Unassigned · add the territory rep", Next commitment "Interest: …"), metrics (the quiet dials figure, 3
    `[data-figure]`, the counting definition once, "How these are counted").
  - `tests/dates-workspace-zone.test.ts:86` (FOUNDATION's triage request): the repair reads the confirmation instant
    from rows stamped with the wall clock, so the case passed only between 4 PM and midnight Pacific. The case now pins
    `Date` to the evening call (`vi.useFakeTimers({ toFake: ["Date"] })`); the asserted repair is unchanged.
- **QA7 · data acceptance:** new `tests/helpers/pilot.ts` (`expectNoPresuppositions`: every brief talk track and open
  question, `BriefView.callPrep.{opener,question}`, every search-row `openingQuestion`, the queue opener and
  follow-ups, and facility `callPrep.question` pass `unsupportedPresuppositions` against `acceptedFacilityTags`;
  `expectCallsStartUnion`: `distinctEligible` = |union of the per-search eligible sets computed from the Matches rows,
  canonical-mapped|). Used by `acceptance-data-{saved,new}` and the new `tests/acceptance-data-rebuild.test.ts` (the
  rules-v3 rebuild on a temp copy of the snapshot; skips with a message when the snapshot is absent; checks counts,
  rep corrections, brief/search ids, byte-identical evidence rows, `credibility_rebuild` audit rows, version 3, a
  second bootstrap + full revalidation = 0, no stored question presupposes, every stored next action in the pilot
  format with no phone number, the snapshot hash unchanged).
  - Two normalizations in the helper, both narrow: names the rep says aloud (stored, display, suggested, operator and
    rep-set names) are blanked before the guard ("Is this Fortune Cookie Factory at …?" names a business, not a cookie
    line), and the alternatives identity question "What happens at the Newark location — production, co-packing or
    fulfillment?" is exempt (it asks which; see QA findings).
  - Deviation from QA7's text: the evidence count is not constant. The corpus change (BC3) adds the reworded research
    questions as NEW `field = 'question'` rows (+7 on the snapshot; the old rows are kept). The test checks every old
    evidence row byte-identical, non-question evidence count unchanged, and that the only new rows are source-less
    question rows.
- **QA6 · e2e and ui-browser:**
  - `scripts/e2e-api.mjs` scenario A: `GET /api/calls/start` (shape, union ≠ sum, state, read-only by table counts),
    `GET /api/campaigns/add-preview` (suggested stored name, `willAdd` 1, 400s, unknown ids in `plan.unknown`, no write),
    `POST /api/campaigns` with members (201, replayed key → 200 `created: false` with the same counts and no new rows,
    400 for a bad key / 81-character name, unknown id refused with no row), `dueCallbackCount`, `editDraft`,
    `POST /api/discover` with an unknown `editedFromSearchId` → 400 and with a real one → a NEW saved search with
    lineage and the original untouched, facility `?searchId=` → `callPrep`, `WorkspaceView.territory`, and the handoff
    (blank owner stays blank, `nextStep` / `researchToVerify`, the CSV ending "Agreed next step,Unverified from research").
  - `scripts/e2e-ui.mjs`: empty Calls (one empty state, one primary into Research, no write), empty Campaigns (the
    Calls start primary), View N eligible / Review N held / 0 matches counts, the dialog's prefilled name and "Create
    campaign with 2 facilities", Open call queue → `/campaigns/<id>?f=…`, the repeat add → "Already in … · Open in
    queue", the existing-campaign button `[data-action="add-to-campaign"]`, the True Story brief's `callPrep` verify
    opener, `/this is .+ with Formic/` (no rep literal).
  - `tests/ui-browser.test.ts`: stubs for `/api/calls/start`, `/api/campaigns/add-preview`, create-with-members;
    new cases: empty Calls (one empty state, the named shortcut, nothing written), keyboard-only selection → toggle →
    Add to campaign → Escape → Enter create (QA5), retry after a failed create (500 then 201, same `requestKey`, one
    success note; QA4b a), back from a facility keeps the filter and selection (QA4b b). `tests/browser-harness.ts`
    now also serves the match list (`SavedSearchView`) and a facility stand-in page.
- **QA3 · `scripts/acceptance/research-to-call.mjs`:** the new labels and hooks; one create POST with `requestKey`;
  the repeat add; returning-rep checks (banner line 1 time + PT, line 2 person + referrer; the upcoming row with the
  same four; the prior note once and above the opener; a double click on Save & next saves once; campaign Attempts =
  metrics Completed attempts = 3 saved outcomes; the handoff's `nextStep` / `researchToVerify` and the agreed next step
  saved from the editor; a meeting with no territory rep reads "Unassigned" in the list and detail and the form
  placeholder); K38 scope switching; the populated Calls captures at 1366×768, 840×900 and 390×844 with
  `test-results/acceptance/r2c/populated.json` (dial block, banner, prep spacing, the last item reachable on a phone).
- **QA2 · `scripts/acceptance/capture.mjs`:** default sizes `1366x768,840x900,390x844,855x643,1440x900`; "Evidence &
  details"; the reference-brief shortcut (`#reference-contact` / `#prep-number` / `#prep-route`); call-prep sources as
  in-page claim attributions; zero-result searches lead with `#edit-search`; a reference brief is checked for its
  identity line and local-matches primary (decision 5) instead of the site / key unknown, which only local briefs lead
  with; new primary-action patterns.
- **QA4 · new `scripts/acceptance/first-use.mjs`** (`npm run acceptance:first-use`, in `all.mjs`): mouse pass at
  1366×768 and 390×844 and the keyboard pass (QA5), each on its own temp copy.
- **QA4b · new `scripts/acceptance/interrupted.mjs`** (`npm run acceptance:interrupted`, in `all.mjs`).
- **QA1 · `scripts/acceptance/pilot-capture.mjs`:** B11 hooks; AFTER measurements; `--check` (E2 targets →
  `<out>/targets.json`, exit 1 on a miss, a page error or a blocked non-GET); `--zoom <pct>`, `--long-names` (renames
  in the TEMP copy only), the reference-site picker, Edit this search in one action, claim → excerpt → back by
  keyboard, populated targets from `r2c/populated.json` (fails when it predates the build), and
  `test-results/pilot-after/comparison.html` (local file).
- `scripts/acceptance/lib.mjs`: `PILOT_DB`, `copyWorkspaceDb`, `rowCounts`, `focusState`, `tabUntil`.
- `package.json` scripts: `acceptance:first-use`, `acceptance:interrupted`, `pilot:capture`.
- **QA9 · docs:** `docs/ARCHITECTURE.md` (routes, B1 fields, a "Pilot pass" section with the call-prep path, Calls
  start, campaign plan, migration 4, rules version 3, the new checks; the visual system tokens; pilot vocabulary;
  the claim-attribution date exception); `SETUP.md` (`SDR_NAME`, second-SDR defaults, the handoff CSV's two trailing
  columns, the pilot questions for the lead, the new acceptance and capture commands).

### Checks run (after `npm run build`, build `5-dVSxLZyBe420WOAcWnH`, all from PowerShell, one at a time)

| Check | Result |
|---|---|
| `npm run typecheck` | 0 errors |
| `npx vitest run` without the 6 browser suites | 108 files, 1950/1950 |
| `tests/acceptance-data-rebuild.test.ts` alone (snapshot present) | 7/7, not skipped |
| `tests/ui-browser.test.ts` | 16/17 — empty Campaigns at 390 scrolls sideways (finding 1) |
| `tests/ui-facility-layout.test.ts` · `ui-research-brief-layout` · `ui-research-edit` · `workflow-browser` | 10/10 · 12/12 · 7/7 · 14/14 |
| `tests/ui-research-layout.test.ts` | 17/18 — UI-RESEARCH's own `:856-870` brief-source case (their 2.5 item, hook in UI-BRIEF's handoff) |
| `npm run build` | succeeds |
| `npm run e2e:api` | 254/255 on the full run; the one miss (all-held 409 with no held row in the fixture corpus) was fixed and scenario A re-run: 94/94 |
| `npm run e2e:ui` | 49/49 |
| `npm run acceptance:visual` | 178/178 assertions |
| `npm run acceptance:flow` | 66/66 |
| `npm run acceptance:sop` (UI-GUIDE's) | 28/29 (finding 6) |
| `npm run acceptance:data` (in the Vitest run) | green |
| `npm run acceptance:first-use` | 30/30 (mouse 1366 + 390, keyboard 1366) |
| `npm run acceptance:interrupted` | 12/13 — scroll position not restored after Back (finding 2) |
| E2 AFTER capture `--check` (3 pilot sizes, `--populated-from r2c`) | 157/160 targets; 0 page errors; 0 blocked non-GET (3 allowed POST `/api/queue/block`) — misses: the directory identity sentence (finding 3) |
| E2 zoom pass (`1366x768 --zoom 125 --long-names --check`) | 17/17 — but see finding 4 (root font-size does not grow px type) |
| E1 literal, seed-company, type-size, icon-size scans | print nothing |
| E1 OpenAI scan | prints pre-existing guard lines in `scripts/` (finding 7) |
| E1 bundle scan | key NAMES only in setup messages, no values (finding 8); test-results and handoff scans print nothing |

### AFTER metrics vs targets (workspace copy; `test-results/pilot-after/targets.json`, BEFORE → AFTER)

- Snack matches, 1366×768: 2 eligible rows with name, fit, route and role in the first view (2 → 2); 390×844: the
  first eligible row's name, fit and route in view (0 rows → 1); header vs row Δx ≤ 2 px for every column; glossary
  closed; "Evidence & details"; Firebrand fit "Baking and mixing documented here in 2022." with "Packing method
  unconfirmed" beside it on the visible line; route line "Company line · Ask for the production or packing manager";
  no "bagged" question; TCHO "Number dated 2021"; first facility y 440 → 346 (1366).
- Selection bar 87/87/146 px → 54 px at every size, one line at 1366, no will-add sentence, last row reachable;
  dialog name = the stored search name, commit "Create campaign with 1 facility", Escape keeps the selection.
- Mary's evidence: 9 source rows; excerpts visible 44 → 0; Markdown links 3 → 0; meta-og 1 → 0; the GOED packet one
  row; section height 7358 → 828 px at 1366; claim → excerpt → back by keyboard works. Identity line and the local
  matches primary in the first view at all three sizes; the reference picker names the Reno site, "Reno, NV" and
  "Reference site — outside the territory", GET-only.
- Research: provenance strings 6 → 1 (shared line); Mary's "View 2 eligible" + "2 need review", World Pantry "0 matches"
  + "Edit this search", True Story "Review 3 held"; both shortcuts in the first view at 390.
- Fulfillment: Edit this search in the first view and one action to a prefilled form (query, reference, stored name,
  read-only territory), no non-GET. Protein: the held list in the first view, named holds first with "Ask first".
- Firebrand facility: number, routing line and question above 768 at 1366; name, fact and number above 844 at 390;
  phone y 371 → 350 (1366), 553 → 412 (390); fit once; no relabel note; opener from `SDR_NAME`; white block, `.say` the
  only peach; the question equals the snack row's question.
- Calls / Campaigns / Handoffs: one empty state each, heading Δx 0; Calls primary "Review 2 eligible in <stored search
  name>" with the saved-records list as secondary; Metrics: the definition once + "How these are counted".
- Calls (populated, fixture data from `r2c`): routing line directly under the number, ≥ 32/28 px + hairline before the
  outcome controls, banner line 2 with person and referrer, the last item reachable at 390 — all met.
- Missed: the directory record's identity sentence occurs twice (finding 3).

### Tests/scripts I broke

None outside my files.

### Requests for other owners

The QA findings below (wave 2.5). No wave-0 label is wrong.

### Verified only with fixtures

- Populated Calls layouts (dial block, banner, spacing, the phone's last item): `test-results/acceptance/r2c/populated.json`
  and `populated--*.png`, generated by `research-to-call.mjs` on the mock-research temp workspace (fixture data), and
  E2's "Calls (populated)" rows.
- The returning-rep flow (callback cues, upcoming row, prior note, Save & next once, attempts = outcomes, handoff
  fields, Unassigned owner, scope switching): `research-to-call.mjs` on fixture data. First use, keyboard and
  interrupted work ran on temp copies of the workspace snapshot.
- `tests/ui-browser.test.ts` keyboard / retry / return cases: stubbed API answers with invented names.

## QA findings

Each item: `file:line · what is wrong · expected`. Owner in brackets.

1. [UI-CALLS / FOUNDATION-2] `src/components/calls/CallsStart.tsx:38` with `src/app/globals.css:556` (`.btn`
   `white-space: nowrap`) · the Calls start primary ("Review N eligible in <stored search name>") never wraps; with a
   41-character search name the page scrolls sideways at 390 px on empty Campaigns (`tests/ui-browser.test.ts`
   "empty Campaigns…", scrollWidth 400 > 390). Stored names may be up to 80 characters · the primary wraps (e.g.
   `white-space: normal` + `text-align: start` for the empty-state action), no horizontal scroll at 390.
2. [UI-RESEARCH] `src/components/research/SavedSearchView.tsx:958-972` (restore effect) · back from a facility record
   restores the filter and the selection and marks "Last opened", but the page comes back at the top (scrollY 160 → 0
   on the real build, `scripts/acceptance/interrupted.mjs` (b)) · the scroll position is restored (or the last-opened
   row is scrolled back into view below the header) once the list has rendered (QA4b b, K23).
3. [UI-BRIEF] `src/components/facility/ReviewBanner.tsx:139` and `src/components/facility/CallPrepBlock.tsx:122` · on the
   directory record the identity question "Is this Fortune Cookie Factory at 221 7th St in Oakland?" is shown twice:
   "Ask: …" in the Verify facility identity banner and again in the "Verify first" opener · E2 "the identity sentence
   occurs once" (assessment B: show it in one place; the other refers to it, e.g. the opener keeps only the greeting
   + "the question above"). `tests/ui-facility-layout.test.ts` counts the hold reason, not this question.
4. [FOUNDATION-2] `src/app/globals.css:53-63` · the type tokens are px, so the E2 zoom pass (`--zoom 125` sets the root
   font-size, as QA1 specifies) does not enlarge any text (body 16 px → 16 px); the zoom targets pass vacuously and a
   rep's browser font-size setting has no effect · rem-based type tokens (e.g. `--fs-body: 1rem`) so text grows with
   the user's setting, or the lead accepts page zoom as the check (then the capture should use CSS zoom).
5. [BE-CONTENT] `src/lib/questions.ts:92-125` · `unsupportedPresuppositions` flags the identity question "What happens
   at the Newark location — production, co-packing or fulfillment?" (stored brief open question on both the
   saved-shaped and the generated World Pantry brief) as presupposing "co-packing"; it offers alternatives and
   presupposes none · treat an "A, B or C?" alternatives question as asking (like the yes/no rule), or reword the
   question; then drop `ALTERNATIVES_IDENTITY_QUESTION` from `tests/helpers/pilot.ts`.
6. [UI-GUIDE] `scripts/acceptance/sop.mjs:924` (`UNREACHABLE`) · `brief.reviewHeld` and `handoffs.notRecorded` are not
   found in the sop run (no reference brief whose local search holds everything; no handoff with a blank non-owner
   summary field in that data) and are not listed as unreachable · produce those states or list them with the reason
   (28/29 now).
7. [lead] E1 OpenAI scan prints pre-existing lines in `scripts/e2e-api.mjs:6,443,450,505,510`,
   `scripts/lib/server.mjs:37,43`, `scripts/live-batch.mjs:11`: they set or strip fake `OPENAI_*` keys to prove OpenAI is
   never used (scenario B2) · accept them as allowed hits (they are guards, no OpenAI code), or QA rewords them in 2.5
   if the lead prefers a silent scan.
8. [lead] E1 bundle scan matches the key NAMES `ANTHROPIC_API_KEY` / `APOLLO_API_KEY` in the client bundle: they are
   the "Setup needed — add …" messages (`src/components/research/liveResearch.ts`, the guide's Apollo setup line); no
   value and no key prefix appears · accept names in setup messages (as the test-results scan already does), or narrow
   the bundle pattern to values.
9. [UI-RESEARCH] `tests/ui-research-layout.test.ts:856-870` · still expects external source links in `#call-prep`;
   UI-BRIEF's handoff gives the new hooks · re-point it (UI-RESEARCH 2.5).

## GATE (round 1)

Result: **FAIL**. Plan section E1 + E2 run in order from PowerShell, 2026-11-20 03:56–04:16 local, on builds
`L2syeYJodtXDcR2QrcLWo` (E1) and `d1lE6xVLMniZJvs8r6iQe` (E2 rebuild). No source file edited. `./data/sdr.sqlite`
SHA-256 `6AA94DFD2B642337…F582` before and after (never written); snapshot `E807B7F0…4755` unchanged. No server or
headless browser left running.

| Step | Result |
|---|---|
| `npm run typecheck` | 0 errors |
| Vitest without browser suites | 108 files, 1950/1950 (`acceptance-data-rebuild` 7/7, not skipped) |
| `ui-facility-layout` · `ui-research-brief-layout` · `ui-research-edit` · `workflow-browser` | 10/10 · 12/12 · 7/7 · 14/14 |
| `tests/ui-browser.test.ts` (run twice) | **16/17** — `:397` empty Campaigns at 390 scrolls sideways (QA finding 1) |
| `tests/ui-research-layout.test.ts` (run twice) | **17/18** — `:863` 0 external links in `#call-prep` (QA finding 9) |
| `npm run build` | succeeds |
| Literal, seed-company, type-size, icon-size scans | print nothing |
| OpenAI scan | **prints** guard lines in `scripts/e2e-api.mjs:6,443,450,505,510`, `scripts/lib/server.mjs:37,43`, `scripts/live-batch.mjs:11` (QA finding 7, lead decision open) |
| Bundle scan | **prints** 6 chunks: key NAMES in "Setup needed — add …" messages; no key prefix, no value (QA finding 8, lead decision open) |
| test-results / handoff key scans | print nothing |
| `npm run test:mock-anthropic` | 68/68 |
| `npm run e2e:api` · `e2e:ui` | 256/256 · 49/49 |
| `npm run acceptance` | visual 241/241, flow 66/66, **sop 28/29** (`brief.reviewHeld`, `handoffs.notRecorded` not found and not listed unreachable; QA finding 6), data 78/78, first-use 30/30 (mouse + keyboard), **interrupted 12/13** ((b) scroll not restored, y 160 → 0; QA finding 2) |
| E2 capture, 3 pilot sizes, `--populated-from r2c` | **157/160**; 0 page errors, 0 blocked, 3 allowed `/api/queue/block` — Directory record "identity sentence occurs once" n = 2 at all sizes (QA finding 3) |
| E2 zoom + long names | 17/17 — passes vacuously: type tokens are px (`globals.css:53-57`), so 125 % root font-size grows no text (QA finding 4) |

Also open: every `## QA findings` entry (1–9); BE-PLUMBING → BE-CONTENT `sitePhrase` bare-place suffix; UI-BRIEF →
BE-PLUMBING non-null `callPrep` / route basis; UI-CALLS → QA "Nick" in `tests/ui-fixtures.ts:34`; `## Pilot summary`
not written. Gate note: E1's `git grep -l` for browser suites misses the untracked `tests/ui-research-edit.test.ts`
(it launches Chromium); the gate ran it alone with `--untracked`.

## UI-CALLS (2.5 r1)

Fix round 1. Owned files only. No gate failure was assigned to UI-CALLS.

### Done

- **QA finding 1** (Calls start primary never wraps; empty Campaigns scrolls sideways at 390 px):
  - Fixed in `src/components/calls/calls.module.css` (`.start :global(.empty-page-actions .btn)` and
    `.empty-page-secondary .btn`): `white-space: normal`, `text-align: start`, `justify-content: flex-start`,
    `min-width: 0`, `max-width: 100%`, `overflow-wrap: anywhere`.
  - The rule is scoped to the Calls start, so it covers empty Calls, empty or finished campaigns and empty Campaigns.
    The global `.btn` (`globals.css:557`, FOUNDATION-2) stays `nowrap`, and no globals change is needed for this
    finding.
- **FOUNDATION wave-0 requests:** all were already done in wave 1. These were re-checked:
  - `nextStep` and `researchToVerify` are in `HANDOFF_GROUPS`.
  - `PENDING_GROUP_KEYS` no longer exists in `tests/`.
  - The `AddToCampaignProps` are implemented.
  - The picker uses `CAMPAIGN_NAME_MAX`.
- **"Nick" in `tests/ui-fixtures.ts:34`:** left unchanged on purpose. It was an optional request to QA. The name is a
  test fixture, not reusable code or copy (rule 4). QA's `tests/ui-browser.test.ts:132,264` stubs `sdrName: "Nick"`
  and matches it, and other owners' tests use the same name. Renaming only my file would break QA's case.

### Tests

- `tests/ui-queue-empty.test.ts`: new case "a long stored name in the start actions wraps…". It renders the start
  with a long stored name and pins the wrap rule in `calls.module.css`.

### Checks run

- `npm run typecheck`: 0 errors.
- Owned Vitest files (13 files): 227/227.
- `tests/ui-browser.test.ts`, run alone: 17/17. This includes `:397` empty Campaigns with no side scroll at 390; it
  was 16/17 at the gate. The suite closes its own Chrome and server.
- `npm run build` was not run (only QA and the gate run builds).

### Requests for other owners

None.

### Verified only with fixtures

- The wrap was verified only on the stubbed browser harness (`ui-browser`, fixture name "Harbor snack plants (QA
  fixture)") and in the static render. The workspace-copy capture at 390 px is QA's or the gate's re-run.

## BE-CONTENT (2.5 r1)

Fix round 1. Two items were open for BE-CONTENT: QA finding 5 and BE-PLUMBING's `sitePhrase` request. No gate failure
was assigned. Both fixes are in `src/lib/questions.ts` and `src/lib/callprep.ts` (BC6 tuning). Exported signatures are
unchanged.

### What changed for the rep

- **Alternatives questions pass the guard (QA finding 5).** `unsupportedPresuppositions` no longer flags terms inside
  a trailing alternatives clause. That clause is the text after the last " — " or ": " up to the closing "?". It must
  be a short list joined by "or": at least 2 items, each at most 4 words.
  - Example: "What happens at the Newark location — production, co-packing or fulfillment?" now returns `[]`.
  - It works like the yes/no rule: the question asks which one is true and presupposes none of them.
  - A term before the clause is still flagged ("Who runs bagging and case packing — day or night shift?" → bagging,
    case packing). A long clause is not treated as a list.
  - The brief's identity open question (`brief.ts:948-949`) keeps its wording.
- **Bare-place suffix gets the site noun (BE-PLUMBING request).** `sitePhrase` appends the noun when the facility-name
  suffix after " — " does not end in a site word. "Courage-like Plant — Fairfield" now gives "Fairfield plant", so the
  opener reads "…oversees packing at the Fairfield plant."
  - The site words include plant, bakery, site, facility, factory, roastery, brewery, operation, center and location.
  - Real suffixes are unchanged: "Alameda Point bakery", "Reno plant", "Fairfield plant", "Newark, CA operation",
    "Oakland roasting plant", "Berkeley factory". Every saved-corpus facility name keeps its phrase.
  - "WorldPantry.com returns center — Union City, CA" now gives "Union City, CA site". It used to give
    "Union City, CA".

### Tests I edited (my files)

- `tests/questions-presupposition.test.ts`: two new cases.
  - Alternatives questions return `[]`, including the brief's "this address" form, and `usableQuestion` keeps them.
  - A term before the clause is still flagged, and a long clause is not exempt.
- `tests/callprep.test.ts`: a new `sitePhrase` case for a bare place, "Place, ST", a capitalized site word, "operation"
  and "roasting plant". It includes the opener built with `receptionOpener`.

### Requests for other owners

- **QA:** in `tests/helpers/pilot.ts:62-72`, drop `ALTERNATIVES_IDENTITY_QUESTION` and its early return in
  `presupposes()`. The guard now accepts that question shape itself (QA finding 5's "then" step). The helper file is
  QA's, so I did not edit it.

### Checks run

- `npm run typecheck`: 3 errors, all in `src/lib/calls/prep.ts:180-183` (BE-PLUMBING mid-edit: `routeBasisOf`,
  `fmtDateWithYear`, `ROUTE_BASIS_LABEL` not found). There are none in BE-CONTENT files.
- My 17 test files (PowerShell `npx vitest run …`): 222/222 pass, including `review-revalidate-perf` with the budgets
  unchanged.
- The neighbouring non-browser suites `acceptance-data-*`, `calls-*`, `pilot-*`, `campaigns-*`, `company-*`,
  `workflow-copy` and `workflow-facts`: 26 files, 290/290 pass. That run still used the helper's exemption.
- No browser suite and no build were run, because there was no UI change.

### Verified only with fixtures

- The guard change was checked on invented strings in unit tests. I did not re-run `acceptance-data-*` without the
  helper exemption. That check belongs to QA, after the request above.

## UI-BRIEF (2.5 r1)

Fix round 1. Landed: QA finding 3 / the E2 gate failure "Directory record: the identity sentence occurs once"
(n = 2 at 1366×768, 840×900, 390×844). Every earlier request addressed to UI-BRIEF was already done in wave 1; none new
was found in this file.

### What changed for the rep

- On a facility record with an identity hold, the identity question is said once: in the **Verify facility identity**
  banner ("Ask: <callPrep.verifyQuestion>", now `id="verify-question"`).
- The call prep's **Verify first** callout keeps only the greeting ("Hi, this is <rep> with Formic.") and then a link,
  "Then ask the identity question above." → `#verify-question` (`data-field="verify-question-ref"`).
- The full verification opener still shows wherever no banner asks the question:
  - a hold for another reason (weak evidence, duplicate);
  - every brief (the brief has no identity banner);
  - Calls.
- Code:
  - `src/components/facility/facilityModel.ts`: new `isIdentityHold`, `bannerAsksIdentity(review, verifyQuestion)` and
    `openerWithoutQuestion(opener, question)`.
  - `ReviewBanner.tsx` uses `isIdentityHold`.
  - `CallPrepBlock.tsx` has a new optional prop `verifyQuestionAt` (the anchor id). `FacilityDetail.tsx` passes it.
  - New label `ASK_IDENTITY_QUESTION_ABOVE` in the UI-BRIEF block of `vocabulary.ts`.

### Guide table (addition)

| Page | Old label | New label | Accessible name | Source | When it shows |
|---|---|---|---|---|---|
| /facilities/[id] | Verify first: "Hi, this is <rep> with Formic. <identity question>" | Verify first: "Hi, this is <rep> with Formic." + Then ask the identity question above. (link to `#verify-question`) | `Then ask the identity question above.` | `ASK_IDENTITY_QUESTION_ABOVE`; `data-field="verify-question-ref"` | identity hold with call prep (the banner asks the question) |

### Tests updated

- `tests/ui-facility-detail.test.ts`:
  - The identity-hold case now expects "Verify first Hi, this is Sam Rep (Fixture) with Formic. Then ask the identity
    question above.", the `#verify-question` link and its target, and the question once in the page text.
  - New case: `openerWithoutQuestion` and `bannerAsksIdentity` units. A non-identity hold keeps the full opener and has
    no link.
- `tests/ui-facility-layout.test.ts` (directory record, 3 pilot sizes): the verify question occurs once in `main`, and
  the "Then ask the identity question above." link is present.

### Checks run

- `npm run typecheck`: 0 errors.
- Owned non-browser files: 10 files, 248/248.
  - `tests/{ui-research-brief-callprep,ui-research-brief,ui-brief-facility-fixes,ui-facility-detail,ui-facility-contact,ui-research-citations,ui-copy-dedupe,ui-copy-repeats,ui-copy-repeats-dates,sources}.test.ts`.
- Neighbors: 6 files, 387/387.
  - `tests/{ui-eligibility,workflow-facts,workflow-guide,pilot-callprep-paths,review-same-site-actionable,callprep}.test.ts`.
- `tests/ui-facility-layout.test.ts`, run alone: 10/10.
- Literal and icon scans on the changed files print nothing. No build was run (QA/gate only).
- No server or browser left running. `./data` was not touched.

### Requests for other owners

- **UI-GUIDE:** add the Guide table row above. The facility identity-hold step reads: ask the question in the banner;
  the Verify first callout gives the greeting.
- **QA / gate:** re-run E2 "Directory record: the identity sentence occurs once". `pilot-capture.mjs` needs no change.
  `scripts/e2e-ui.mjs:242` and `sop.mjs:440` check briefs only, and briefs are unchanged.

### Verified only with fixtures

- The directory record is checked on `fac_dirprep` (`heldFacilityDetail` + `verifyCallPrep()`), not on the workspace's
  real directory record. E2 on the workspace copy confirms it.

## BE-PLUMBING (2.5 r1)

Fix round 1. No gate failure and no `## QA findings` entry is assigned to BE-PLUMBING. The one open request was UI-BRIEF's
(wave 1, repeated in GATE round 1: "non-null `callPrep` / route basis"). It is landed. Every other request addressed to
BE-PLUMBING was already done in wave 1 (see "Answers to requests addressed to BE-PLUMBING").

### What changed for the rep

- **Brief call prep whenever the brief has a site.** `getBriefView` builds `callPrep` for the brief's site in the
  UI's own order: `content.site.facilityId`, else the brief row's `facility_id`. Before, a brief whose content named a
  site while the row named none fell back to the stored talk track. `FacilityDetail.callPrep` was already always set for
  an existing facility. `buildCallPrep` returns null only when the facility does not exist. (`src/lib/research/briefStore.ts`)
- **Where the number came from.** `CallPrepView.route.dates` now starts with the route's basis, in the Calls dial
  block's words (`components/calls/queue.routeDatesLine`), so the brief, the facility page and Calls agree:
  - "Published · Page date unknown · Retrieved Nov 18, 2026" or "Published · Dated Feb 27, 2024 · Retrieved …";
  - "Rep-confirmed · Confirmed by rep Nov 11, 2026"; "Confirmed on call · Confirmed on a call …";
  - "From CRM import · Source date Nov 11, 2026"; "Apollo (unverified) · date unknown".
  The basis is `RouteView.basis` (a rep-confirmed source counts), labelled with `ROUTE_BASIS_LABEL`. The new export
  is `routeDatesWithBasis` in `src/lib/calls/prep.ts`. Only `CallPrepBlock` reads this field; `QueueRoute.dates` and
  `bestRoute.dates` are unchanged.

### Guide table

No control renamed. One server string changed:

| Page | Old label | New label | Accessible name | Source | When it shows |
|---|---|---|---|---|---|
| Facility, brief call prep (route meta line) | "Page date unknown · Retrieved Nov 18, 2026" | "Published · Page date unknown · Retrieved Nov 18, 2026" (basis first) | text | `callPrep.route.dates` (`prep.routeDatesWithBasis`, `ROUTE_BASIS_LABEL`) | a route exists |

### Tests added (my files)

- `tests/pilot-callprep-paths.test.ts`:
  - "route dates name where the number came from": the published, rep-entered and imported forms;
  - "call prep is set whenever the brief has a site": `content.site.facilityId` with a NULL row facility gives the
    facility's `buildCallPrep`; no site gives null.

### Tests/scripts I broke

- None found. No test or script pins `callPrep.route.dates`; the UI fixtures carry their own strings.
- QA heads-up: E2's directory check "no line with production plant + published in the first view"
  (`pilot-capture.mjs:900`) should still hold, because the dates sit in their own meta line under the routing line.
  If the directory record shows a route, that line now starts with "Published".

### Requests for other owners

- **FOUNDATION-2** (`src/lib/api-types.ts`, the comment only): the doc comment on `CallPrepView.route.dates` should
  read "Where the number came from, then its dates (Calls' routeDatesLine words): 'Published · Page date unknown ·
  Retrieved Nov 18, 2026', 'Rep-confirmed · Confirmed by rep Nov 20, 2026'." No type change.
- **UI-BRIEF** (optional): `CallPrepBlock` now gets the basis inside `route.dates`. Do not prepend `ROUTE_BASIS_LABEL`
  there again.
- **UI-RESEARCH:** about `generateMetadata` reading `saved_searches.name` through `appDb()`, a direct query is fine. No
  helper is needed.

### Checks run

- `npm run typecheck`: 0 errors. This covers the `prep.ts` errors BE-CONTENT saw while my file was mid-edit.
- My suites plus neighbours, run from PowerShell: 31 files, 346/346 pass. They include `calls-*`, `campaigns-*`,
  `acceptance-data-*`, `pilot-callprep-paths`, `pilot-rebuild`, `discovery-*`, `company-*`, `review-*`, `batch-runs`,
  `ui-daily-dates`, `dates-workspace-zone` and `import-outcomes`.
- Full Vitest without the 6 browser suites: 1959/1960. The one failure is
  `tests/ui-settings-shell.test.ts` "globals.css … sets the type scale 16px …". It is UI-CALLS' test against
  FOUNDATION-2's rem change for QA finding 4, and it is not mine.
- I did not run browser suites or a build, because I made no UI change and only QA and the gate build. No server or
  browser was started, and `./data` was not touched.

### Verified only with fixtures

- Both changes were checked on temp DBs with invented names (`seedBakeryMatch`). On the workspace copy, Firebrand's
  `callPrep.route.dates` should read "Published · Page date unknown · Retrieved …", and QA's E2 capture would show it.

## FOUNDATION-2 (2.5 r1)

Inputs addressed to FOUNDATION-2: the gate failure `globals.css:53-57` (QA finding 4) and the globals half of QA
finding 1. No other "Requests for other owners" entry names FOUNDATION / FOUNDATION-2 or its files. Files edited:
`src/app/globals.css`, `tests/ui-shared.test.ts`.

### What changed for the rep

- **Text follows the browser's text size (QA finding 4 / gate `globals.css:53-57`: done).** The type tokens are rem:
  `--fs-title 1.75rem` (1.625rem at ≤720), `--fs-section 1.25rem`, `--fs-body 1rem`, `--fs-meta 0.875rem`,
  `--fs-tag 0.8125rem`. `html, body` no longer pins `font-size: 16px`; it is `100%`. Every other px font size in
  globals.css is now a token or rem (14px → `var(--fs-meta)`, 16px → `var(--fs-body)`, 13px → `var(--fs-tag)`,
  15px → `0.9375rem`, 18px → `1.125rem`). globals.css now has no px font size.
  - At the default 16 px root every size is unchanged: body 16, h1 28 (26 at ≤720), h2 20, `.meta` 14, `.pill` 13,
    `.btn` 15. The `ui-facility-layout` and `ui-research-brief-layout` "body 16px" checks pass.
  - At `document.documentElement.style.fontSize = "125%"` (the E2 zoom pass), measured in Chrome on globals.css:
    body 16 → 20, h1 26 → 32.5 (390 px wide), h2 20 → 25, `.meta` 14 → 17.5, `.pill` 13 → 16.25, `.btn` 15 → 18.75.
    The same check on the old file: every size stayed put.
  - **Still px (not my files):** the CSS modules set their own px font sizes, so that text still does not grow (see
    the requests below). After this change the E2 zoom pass is no longer vacuous for global text (body, headings,
    buttons, pills, `.meta`, `.small`, tables, forms, notices), but it is only complete once the module requests land.
- **Empty-state actions wrap (QA finding 1, globals half: done).** New rule in the shared composition:
  `.empty-page .empty-page-actions .btn, .empty-page .empty-page-secondary .btn` get `white-space: normal`,
  `text-align: start`, `justify-content: flex-start`, `min-width: 0`, `max-width: 100%` and `overflow-wrap: anywhere`.
  Every page-level empty state (Calls, Campaigns, Handoffs) is covered, not only CallsStart. UI-CALLS's own rule in
  `calls.module.css` (`.start …`) stays as it is, and the two agree. The global `.btn` keeps `nowrap` everywhere else.
  - Measured in Chrome at 390 px with an 80-character "Review 5 eligible in …" primary: scrollWidth was 733 on the old
    file and is 390 now.

### Tests

- `tests/ui-shared.test.ts` (mine) has a new block, "Type follows the rep's text size", with 3 cases:
  - the rem token values, including the ≤720 title;
  - `html, body` uses `font-size: 100%`, globals.css has no `font-size: …px`, and no `--fs-*` token is px;
  - the empty-state action wrap rule.

### Tests/scripts I broke (outside my files; old → new expectation)

- `tests/ui-settings-shell.test.ts:74-89` (UI-CALLS), "sets the type scale…". This is the only red test in the full run.
  Changes needed:
  - `:76` `htmlBody` `toContain("font-size: 16px;")` → `toContain("font-size: 100%;")`;
  - `:78` `.small` `"font-size: 14px"` → `"font-size: var(--fs-meta)"`;
  - `:80` `/--fs-title:\s*28px;/` → `/--fs-title:\s*1\.75rem;/`;
  - `:82` `/--fs-title:\s*26px;/` → `/--fs-title:\s*1\.625rem;/`;
  - `:84` `/--fs-section:\s*20px;/` → `/--fs-section:\s*1\.25rem;/`;
  - `:88` `/--fs-tag:\s*13px;/` → `/--fs-tag:\s*0\.8125rem;/`;
  - the test title may say "rem (16/14/20/28 px at the default root)".

  If UI-CALLS has already finished this round, QA (or the next 2.5 round) applies it.

### Requests for other owners

- **UI-CALLS:** apply the `tests/ui-settings-shell.test.ts` change above.
- **Every module-CSS owner** (QA finding 4, second half): replace px font sizes with the tokens/rem, so text in modules
  also follows the rep's text size and the E2 zoom pass checks real growth. Use 13px → `var(--fs-tag)`,
  14px → `var(--fs-meta)`, 16px → `var(--fs-body)`, 20px → `var(--fs-section)`, 28px → `var(--fs-title)`, and any
  other px → its rem (`n / 16`, e.g. 15px → `0.9375rem`, 18px → `1.125rem`, 22px → `1.375rem`, 24px → `1.5rem`). Keep
  layout widths, gaps and icon sizes in px. Then check that the E1 type-size scan prints nothing, and re-run your
  browser suites (computed sizes are unchanged at the default root). Counts of `font-size: …px` at the time of writing:
  - **UI-CALLS:** `calls/calls.module.css` 46, `calls/metrics.module.css` 8, `campaigns/campaigns.module.css` 16,
    `handoff/handoff.module.css` 6, `settings/settings.module.css` 17.
  - **UI-BRIEF:** `facility/facility.module.css` 40, `facility/callPrep.module.css` 1, `research/brief.module.css` 29,
    `research/Evidence.module.css` 10.
  - **UI-RESEARCH:** `research/research.module.css` 3.
  - **UI-GUIDE:** `workflow/workflow.module.css` 6.
- **QA** (`scripts/acceptance/pilot-capture.mjs`, zoom pass): `meta.zoomEffect` already records body `before`/`after`.
  Make `--zoom` fail its check when `after === before`, so a px regression can't pass vacuously again. Also drop or
  reword the note "px tokens do not grow".
- **lead:** the second option in QA finding 4 (accept page zoom) is not needed. Root font-size zoom now works for every
  globals.css size.

### Checks run (PowerShell)

- `npm run typecheck`: 0 errors.
- `npx vitest run tests/ui-shared.test.ts tests/vocabulary-pilot.test.ts tests/db-migration-4.test.ts`: all green.
  `tests/ui-settings-shell.test.ts` 1 failed, as expected (see above).
- Vitest without the browser suites (E1 exclusion, plus `ui-research-edit`): 108 files, 1959/1960. The one failure is
  `ui-settings-shell` `:76`, as expected.
- Browser suites, one at a time: `ui-facility-layout` 10/10, `ui-research-brief-layout` 12/12, `ui-browser` 17/17
  (including "empty Campaigns…" at 390).
- E1 type-size scan on `src/app/globals.css`: nothing (globals.css has no px font size).
- No `npm run build`, no dev server, and `./data` was never touched. The ad-hoc Chrome measurement (a scratchpad
  script that loads globals.css into a static page) closed its browser.

### Verified only with fixtures

- The zoom growth and the 390 px wrap were measured on a static page built from globals.css, with an invented
  80-character action label. They were not measured on the workspace copy; the gate's E2 zoom pass does that.

## QA (2.5 r1)

Fix round 1. No gate failure was assigned to QA. I landed the open items in QA's files: two requests and findings 4,
5 and 7. Every check ran on temp databases or stubs. `./data` was not touched. No build was run in this round; the
gate rebuilds.

### Done

- **BE-CONTENT → QA (finding 5's follow-up):** `tests/helpers/pilot.ts` no longer has `ALTERNATIVES_IDENTITY_QUESTION`
  or its early return in `presupposes()`. Every brief, search, queue and facility question now goes through
  `unsupportedPresuppositions` unexempted. `acceptance-data-{saved,new,rebuild}` stay green, so BE-CONTENT's
  alternatives rule covers the World Pantry identity question on the saved, generated and rebuilt workspace data.
- **UI-CALLS → QA ("Nick", wave-1 request and UI-CALLS (2.5 r1)):** `tests/ui-browser.test.ts` no longer writes a rep
  name. It reads the greeting from the shared fixture `queueItem().opener` (`tests/ui-fixtures.ts`, UI-CALLS). The
  stubbed `sdrName` and the phone opener check both follow that name. The suite throws a clear error if the opener
  stops starting "Hi, this is <name> with Formic". UI-CALLS can now rename `ui-fixtures.ts:34` to an invented name
  without breaking QA's suite. Leaving it as is still passes (rule 4 covers reusable code and copy, not fixtures).
- **Finding 7 (OpenAI scan), the "silent scan" option:** `git grep -n --untracked -i "openai" -- src scripts
  package.json` now prints nothing. Coverage is kept:
  - `scripts/lib/server.mjs`: new export `isForeignProviderVar(k)`. `serverEnv` removes every `BRAVE_*` variable,
    plus every non-Anthropic, non-Apollo `*_API_KEY`, `*_BASE_URL`, `*_AUTH_TOKEN`, `*_ORG_ID`, `*_ORGANIZATION` and
    `*_PROJECT_ID`. This is a superset of the old named prefix, and the app reads none of these.
  - `scripts/e2e-api.mjs` B: "provider status names only the Anthropic and Apollo keys (no Brave or other vendor)".
    Every `*_API_KEY` named in `providers` must be `ANTHROPIC_API_KEY` or `APOLLO_API_KEY`, and "brave" is absent.
  - `scripts/e2e-api.mjs` B2 sets `BRAVE_API_KEY` plus an invented vendor's `MODEL_VENDOR_API_KEY` and
    `MODEL_VENDOR_BASE_URL` (pointing at the mock). Its checks are unchanged: nothing reaches any model API and no key
    leaks. Named vendors' keys stay covered by unit tests (`tests/research-providers.test.ts:42-43,156`,
    `tests/claude-research.test.ts:314`), which are outside the scan's paths.
  - `scripts/live-batch.mjs:11`: the comment is reworded.
  - The lead may still choose "allowed hits" instead. Then this change just makes the gate quieter.
- **Finding 4 (zoom), QA's part:** `scripts/acceptance/pilot-capture.mjs --zoom` adds a run target, "`<pct>`% root
  font-size: body text grows (before → after)", read from `meta.zoomEffect`. The zoom pass can no longer pass
  vacuously. FOUNDATION-2 (2.5 r1) has now landed rem type tokens in `globals.css` (`--fs-body: 1rem`, `html, body`
  `font-size: 100%`), so body text grows 16 → 20 px and the target should pass at the gate. Module CSS text still
  uses px until each module's owner converts it (FOUNDATION-2's request). The capture's layout checks are only
  complete for that text after the conversion.
- **Findings 1, 3, 5:** landed by their owners (UI-CALLS, UI-BRIEF, BE-CONTENT (2.5 r1)). Finding 1 is confirmed:
  `tests/ui-browser.test.ts` is 17/17, including empty Campaigns at 390.
- **Still open, not QA's files:**
  - Finding 2: UI-RESEARCH, `SavedSearchView.tsx` scroll restore. `interrupted.mjs` (b) needs no change.
  - Finding 4, second half: each module owner converts px font sizes in its CSS modules (FOUNDATION-2's request).
  - `tests/ui-settings-shell.test.ts:74-89`: FOUNDATION-2's rem change turns it red. The test is UI-CALLS's file and
    not in any wave-1 "broke" list, so QA did not edit it (rule 6). See the request below.
  - Finding 6: UI-GUIDE, `sop.mjs`.
  - Finding 8: lead. The bundle-scan pattern is in plan E1. It needs either accepting key NAMES in setup messages or
    narrowing the pattern to values.
  - Finding 9: UI-RESEARCH, `ui-research-layout.test.ts:856-870`.
  - The gate note on the untracked `ui-research-edit.test.ts`: plan E1, lead.
- `## Pilot summary` is still to be written after the gate passes.

### Checks run (PowerShell, one at a time)

| Check | Result |
|---|---|
| `npm run typecheck` | 0 errors |
| `npx vitest run` `acceptance-data-*` (4 files) + `ui-scripts-live-verify` + `questions-presupposition` | 7 files, 115/115 (`acceptance-data-rebuild` not skipped, snapshot present) |
| `tests/ui-browser.test.ts` alone | 17/17 |
| `node --check` on `e2e-api.mjs`, `lib/server.mjs`, `live-batch.mjs`, `pilot-capture.mjs` | ok |
| `isForeignProviderVar` spot check | strips `OPENAI_API_KEY`/`OPENAI_BASE_URL`/`BRAVE_*`/`GEMINI_API_KEY`; keeps `ANTHROPIC_*`, `APOLLO_API_KEY`, `SDR_*`, `GEOCODER`, `PATH` |
| E1 OpenAI scan | prints nothing |

Not run, so the gate needs to run them: `npm run build`, `e2e:api` (the reworded B / B2 checks), and the E2 capture
(the new zoom target and the directory identity sentence).

### Tests/scripts I broke

None outside my files.

### Requests for other owners

- **UI-CALLS (next round):** apply FOUNDATION-2's `tests/ui-settings-shell.test.ts:76-88` expectations: `font-size:
  100%;`, `--fs-title` `1.75rem` / `1.625rem`, `--fs-section` `1.25rem`, `--fs-tag` `0.8125rem`. Also `:78`: `.small`
  `font-size: 14px` → `font-size: var(--fs-meta)` (globals.css:220 now). Until then this suite is red at the gate.
- **UI-CALLS (optional):** rename "Nick" in `tests/ui-fixtures.ts:34` to an invented name. QA's suite follows it now.

### Verified only with fixtures

- `tests/ui-browser.test.ts`: the opener and `sdrName` come from the stubbed queue fixture.
- The OpenAI guard rewording was verified only by syntax and a spot check. The B / B2 server scenarios run at the gate.

## UI-RESEARCH (2.5 r1)

Inputs addressed to UI-RESEARCH: gate failures `tests/ui-research-layout.test.ts:856-870` (QA finding 9) and
`SavedSearchView.tsx:958-972` (QA finding 2), and FOUNDATION-2's module-CSS request (`research/research.module.css` 3).
The older entries addressed to UI-RESEARCH (BE-PLUMBING's fields, UI-CALLS's picker props, UI-GUIDE's notes,
BE-PLUMBING's `generateMetadata` answer) were already done in wave 1; nothing left. Files edited:
`src/components/research/SavedSearchView.tsx`, `src/components/research/research.module.css`,
`tests/ui-research-layout.test.ts`.

### What changed for the rep

- **Back from a facility record returns to the same place on the match list (QA finding 2 / gate: done).** Opening a
  facility from a row (name link, Open facility record, Name this business) stores `window.scrollY` with the filter and
  selection (`sessionStorage`, `sdr:search:<id>`, new optional `scrollY`). On return, once the list data has loaded
  and the restored filters have rendered (two animation frames), the page scrolls back to that position. A hash target
  (`#needs-review` …) wins over it. The position is used once: the next visit to the list starts at the top.
  - Root cause: the list renders a spinner until `/api/searches/<id>` answers, so the browser's own restore landed on
    a short page (y 0). Also, the persist effect re-wrote the stored state on the `setLast` re-render; it now carries
    the leave position from a ref, so the value is not dropped.
- **Text follows the browser's text size (FOUNDATION-2's request: done for my file).** `research.module.css`: the three
  `font-size: 18px` (`.tool h2`, `.emptyTitle`, `.subGroupTitle`) → `1.125rem`. No px font size is left in it; computed
  sizes are unchanged at the default root.

### Tests

- `tests/ui-research-layout.test.ts`:
  - `:856-870` brief case (QA finding 9) re-pointed to UI-BRIEF's hooks: no `a[target="_blank"]` in `#call-prep`;
    ≥ 2 `[data-field="claim-attribution"]`, each `href` `^#ex-` landing on an element on the page, text
    `/ · (\d{4}|undated)$/`, a `title` with "Retrieved Nov 18, 2026"; the `/contact` URL in
    `[data-field="source-row"][data-source$="/contact"]`; no horizontal scroll at 390.
  - New case "back from a facility record: the filter, selection and scroll position come back once the list has
    rendered (QA4b b)": 390×600, a row selected, scrolled (y > 100), the facility link clicked, the list loaded fresh →
    scrollY within 2 px, the selection kept, one `li[data-last]`; a later visit starts at y 0.

### Tests/scripts I broke

None. `scripts/acceptance/interrupted.mjs` (b) needs no change.

### Requests for other owners

None. QA / gate: re-run `npm run acceptance:interrupted` on the next build (the (b) scroll check).

### Checks run (PowerShell, one browser suite at a time)

- `npm run typecheck`: 0 errors.
- `tests/ui-research-layout.test.ts`: 19/19 (was 17/18).
- `tests/ui-research-{rows,rows-render,filters,lists,matches-fixes}.test.ts` + `tests/ui-eligibility.test.ts`: 163/163.
- `tests/ui-research-edit.test.ts` 7/7; `tests/workflow-browser.test.ts` 14/14; `tests/ui-browser.test.ts` (QA's; covers
  back-from-facility filter/selection) 17/17.
- No build, no dev server, `./data` untouched; the browser suites closed their own Chrome and HTTP server.

### Verified only with fixtures

- The scroll restore is verified in the test harness (plain-anchor `next/link` shim, full page loads, fixture search),
  not on a Next build: the real client-side Back is checked by `acceptance:interrupted` (b) at the gate.
- The brief attribution case runs on the layout suite's fixture brief.

## UI-GUIDE (2.5 r1)

Fix round 1. Inputs addressed to UI-GUIDE: the gate failure / QA finding 6 (`sop.mjs` UNREACHABLE), UI-BRIEF (2.5 r1)'s
Guide table row, and FOUNDATION-2's module-CSS request (`workflow/workflow.module.css` 6). All three are landed. Files
edited: `scripts/acceptance/sop.mjs`, `src/components/workflow/guide.ts`, `src/components/workflow/workflow.module.css`,
`tests/workflow-guide.test.ts`.

### Done

- **QA finding 6 / gate (`sop.mjs` 28/29): both states are now produced, not listed as unreachable.**
  - `brief.reviewHeld`: after the walk rejects every eligible row of the protein search (it already did, for Research's
    "Review N held"), the walk now opens the reference briefs again (True Story first). True Story's Local matches
    leads with "Review N held in East Bay protein & chilled processors". New check: "a reference brief whose local
    search holds everything for review leads with “Review N held in <search>”".
  - `handoffs.notRecorded`: on the handoff detail, the walk clears Contact name / title / phone / email in the editor,
    saves, and reloads. The Contact summary row reads "Not recorded"; the owner still reads "Unassigned". New check:
    "a blank handoff field reads “Not recorded” after a reload".
  - UNREACHABLE is unchanged (7 entries, every one with its reason). The header comment names the two new states.
- **UI-BRIEF (2.5 r1) Guide table row:** two new facility controls in `CONTROLS.facility`:
  - `verifyFirst`: heading `VERIFY_FIRST`, source `{VERIFY_FIRST}</H>` (CallPrepBlock), when the site is not verified.
  - `askAbove`: link `ASK_IDENTITY_QUESTION_ABOVE` ("Then ask the identity question above."), source
    `{ASK_IDENTITY_QUESTION_ABOVE}</a>`, when an identity hold's banner asks the question.
  - Chapter 4's held-record step now reads: "A page that names no business reads **Verify facility identity**: the
    missing evidence, then the question to ask, said only there. In the call prep, **Verify first** gives the greeting
    and **Then ask the identity question above.** points back to that question. Choose …"
- **FOUNDATION-2 (finding 4, module half):** `workflow.module.css` has no px font size left. 15px → `0.9375rem` (lines
  28, 443, 572) and 18px → `1.125rem` (lines 79, 490, 568). Computed sizes are unchanged at the default root.

### Guide table

| Page | Old label | New label | Accessible name | Source | When it shows |
|---|---|---|---|---|---|
| Workflow ch4 (`#use-a-facility-record`) | (not named) | **Verify first**, **Then ask the identity question above.** | heading `Verify first` / link `Then ask the identity question above.` | `VERIFY_FIRST`, `ASK_IDENTITY_QUESTION_ABOVE` | held record with an identity hold |

### Tests/scripts I edited (my files)

- `scripts/acceptance/sop.mjs`: the two walk steps and two checks above (29 → 31 checks).
- `tests/workflow-guide.test.ts`: chapter 4 coverage also expects "Verify first" and "Then ask the identity question
  above."; the per-control source suite gains the two facility controls (both found in `/facilities/[id]`'s import graph).

### Checks run

- `npm run typecheck`: 0 errors.
- From PowerShell, `npx vitest run` on `tests/workflow-{guide,state,copy,facts,calls-facts,page-render,nav}.test.ts`:
  7 files, 391/391. `tests/workflow-browser.test.ts` alone: 14/14.
- `node --check scripts/acceptance/sop.mjs`: ok.
- `node scripts/acceptance/sop.mjs` on the existing gate build (`d1lE6xVLMniZJvs8r6iQe`, before my guide.ts change):
  31/31, controls 278/285 found, 7 unreachable with reasons. This run rewrote `test-results/acceptance/sop.json` and
  `sop-controls.json` (screenshots went to my scratchpad).
- To check the two new facility controls against current source without touching `.next`: an isolated copy of
  `src/ public/ scripts/` + configs in my scratchpad (no `.env`, `node_modules` by junction), built there with
  `next build --webpack` (Turbopack refuses a junctioned `node_modules`), and `sop.mjs` run from that copy: 31/31,
  controls 280/287 found. `brief.reviewHeld` was found on "brief 3 · after rep decisions", `handoffs.notRecorded` on
  "handoff · contact cleared and saved", and `facility.verifyFirst` / `facility.askAbove` on "facility · needs_review".
  The copy has been deleted (junction removed first). No server or headless Chrome is left running.
- The gate should still run the real `npm run build` + `npm run acceptance:sop` (Turbopack build).
- E1 type-size scan on `src/components/workflow/**`: nothing. No new "East Bay" / "Nick" literals.

### Tests/scripts I broke

None.

### Requests for other owners

None.

### Verified only with fixtures

- The sop states are produced on the mock-research temp workspaces (fixture data), as before: the held-only search
  is made by rep rejections through `/api/review-decisions`, and the blank field by clearing the contact in the editor.

## GATE (round 2)

Result: **FAIL** (every command and every E2 target passes; four open items remain). Plan E1 + E2 run in order from
PowerShell, 2026-11-20 04:35–05:00 local, builds `cp8Cn8m18NvzKSyom-teS` (E1) and `UmF5PfbndOuo7bl-d7nnn` (E2
rebuild). No source file edited. `./data/sdr.sqlite` SHA-256 `6AA94DFD2B642337…F582` before and after (never
written); snapshot `E807B7F0…4755` unchanged. No server or headless browser left running (no listener on 3000–3999).

| Step | Result |
|---|---|
| `npm run typecheck` | 0 errors |
| Vitest without browser suites (E1 exclusion with `--untracked`) | 108 files, **1961/1962**: `tests/ui-settings-shell.test.ts:76` "sets the type scale…" expects `font-size: 16px;` (globals.css is rem since FOUNDATION-2 2.5 r1) |
| Browser suites, each alone | `ui-browser` 17/17 · `ui-facility-layout` 10/10 · `ui-research-brief-layout` 12/12 · `ui-research-edit` 7/7 · `ui-research-layout` 19/19 · `workflow-browser` 14/14 |
| `npm run build` | succeeds |
| Literal, seed-company, type-size, icon-size, OpenAI scans | print nothing |
| Bundle scan | **prints** 6 chunks: key NAMES only (`"APOLLO_API_KEY"` fallback in `EnrichPanel.tsx:56`, `liveResearch.ts:9,11` "Setup needed — add …", guide `apolloSetup`); 0 Anthropic key prefixes, no value (QA finding 8, lead decision still open) |
| test-results / handoff key-value scans | print nothing |
| `npm run test:mock-anthropic` | 68/68 |
| `npm run e2e:api` · `e2e:ui` | 256/256 · 49/49 |
| `npm run acceptance` | all PASS: visual (0 FAIL), flow 66/66, sop 31/31, data 78/78 (5 files; `acceptance-data-rebuild` 7/7, not skipped), first-use 30/30 (incl. keyboard), interrupted 13/13 (scroll restore fixed) |
| E2 `acceptance:flow` after rebuild | 66/66 (r2c regenerated) |
| E2 capture, 3 pilot sizes, `--populated-from r2c --check` | **160/160** targets; 0 page errors, 0 blocked, 3 allowed `/api/queue/block` |
| E2 zoom 125 % + long names | **18/18** incl. "body text grows (16px → 20px)"; CSS-module text still px (see below) |

Still open (pass criterion "no open Requests for other owners", and E1 bundle scan):
1. **UI-CALLS** `tests/ui-settings-shell.test.ts:74-89`: apply FOUNDATION-2 (2.5 r1)'s expectations (`font-size: 100%;`,
   `.small` `var(--fs-meta)`, `--fs-title 1.75rem / 1.625rem`, `--fs-section 1.25rem`, `--fs-tag 0.8125rem`).
2. **UI-CALLS / UI-BRIEF** FOUNDATION-2's module-CSS request (rem type) not landed: px `font-size` count —
   `calls.module.css` 46, `metrics.module.css` 8, `campaigns.module.css` 16, `handoff.module.css` 6,
   `settings.module.css` 17 (UI-CALLS); `facility.module.css` 40, `callPrep.module.css` 1, `brief.module.css` 29,
   `Evidence.module.css` 10 (UI-BRIEF). UI-RESEARCH and UI-GUIDE modules are done.
3. **FOUNDATION-2** BE-PLUMBING (2.5 r1)'s request: `src/lib/api-types.ts:993` `CallPrepView.route.dates` doc comment
   still reads "Page date unknown · Retrieved …" (should name the basis first).
4. **lead** QA finding 8 (bundle scan pattern vs key names in setup messages); otherwise the owners of the strings
   (UI-BRIEF `EnrichPanel.tsx:56`, UI-RESEARCH `liveResearch.ts`, UI-GUIDE `guide.ts:421`).
5. **QA** `## Pilot summary` below is still an empty heading (written after the gate passes).
Gate note (lead): E1's `git grep -l` without `--untracked` misses `tests/ui-research-edit.test.ts`; the gate added it.

## FOUNDATION-2 (2.5 r2)

Inputs addressed to FOUNDATION-2: gate round 2 item 3 (BE-PLUMBING 2.5 r1's request on `src/lib/api-types.ts`). No
other open "Requests for other owners" entry and no `## QA findings` entry names FOUNDATION-2 or its files (QA findings
1 and 4 were landed in 2.5 r1). Files edited: `src/lib/api-types.ts` (comment only).

### What changed

- **`CallPrepView.route.dates` doc comment (gate r2 item 3: done).** It now names the basis first and points at the
  builder: "Where the number came from, then its dates (Calls' routeDatesLine words; built by routeDatesWithBasis in
  src/lib/calls/prep.ts): 'Published · Page date unknown · Retrieved Nov 18, 2026', 'Rep-confirmed · Confirmed by rep
  Nov 20, 2026'. Renderers must not prepend ROUTE_BASIS_LABEL again." No type change, no rep-visible change.

### Tests

- None added or changed (comment only).

### Tests/scripts I broke

- None.

### Requests for other owners

- None new. FOUNDATION-2 (2.5 r1)'s requests to UI-CALLS (`tests/ui-settings-shell.test.ts:74-89`) and to the
  module-CSS owners (rem font sizes; gate r2 items 1-2) still stand as written there.

### Checks run (PowerShell)

- `npm run typecheck`: 0 errors.
- `npx vitest run tests/ui-shared.test.ts tests/vocabulary-pilot.test.ts tests/db-migration-4.test.ts`: 3 files, 39/39.
- No build, no server or browser started, `./data` not touched.

### Verified only with fixtures

- Nothing (no behavior change).

## UI-RESEARCH (2.5 r2)

Fix round 2. Nothing left for UI-RESEARCH; no file edited this round.

- No gate failure was assigned to UI-RESEARCH.
- QA findings 2 and 9 were landed in 2.5 r1. GATE (round 2) confirms both: `interrupted` 13/13 and
  `ui-research-layout` 19/19.
- No "Requests for other owners" entry addressed to UI-RESEARCH is open. The FOUNDATION-2 module-CSS request is done:
  `research.module.css` has no px font size.
- GATE (round 2) item 4 / QA finding 8 is the lead's decision and is not landed here. If the lead chooses the
  "owners change the strings" option, UI-RESEARCH would change `liveResearch.ts:9-11`:
  - drop the literal `ANTHROPIC_KEY_ENV` / `APOLLO_KEY_ENV` fallbacks;
  - use the server's `ProviderStatus.search.missing` / `apollo.missing` (`api-types.ts:61,65`);
  - and needs BE-PLUMBING to always set `missing` when a key is absent.

  `ANTHROPIC_MODEL_ENV` does not match the scan pattern. UI-BRIEF (`EnrichPanel.tsx:56`) and UI-GUIDE (`guide.ts:421`)
  hold the other hits, so this change alone would not make the scan pass. Plan E1:1509 already allows key names in
  setup messages for test-results and the handoff.

Checks (PowerShell):
- `npm run typecheck`: 0 errors.
- `tests/ui-research-{rows,rows-render,filters,lists,matches-fixes}.test.ts` + `tests/ui-eligibility.test.ts`: 163/163.
- E1 type-size scan on `research.module.css`: nothing.
- No browser suite was re-run, because no file changed. No server or browser was started, and `./data` was not touched.

## BE-PLUMBING (2.5 r2)

Fix round 2. Nothing to do for BE-PLUMBING, and no file was edited.

- No gate failure was assigned to BE-PLUMBING.
- No `## QA findings` entry (1–9) names a BE-PLUMBING file.
- No request addressed to BE-PLUMBING is open. Every earlier request was landed in wave 1 or in 2.5 r1.
- FOUNDATION-2's module-CSS request does not apply, because BE-PLUMBING owns no CSS module.
- My own request (GATE round 2 item 3) is landed by FOUNDATION-2 (2.5 r2). The `api-types.ts:994` comment matches
  `routeDatesWithBasis`, which is used at `prep.ts:450`.
- UI-RESEARCH (2.5 r2) has a conditional note: if the lead picks the "owners change the strings" option for QA
  finding 8, `ProviderStatus.*.missing` must always be set when a key is absent. It already is:
  - `src/lib/research/providers.ts:123,125`: `search.missing = "ANTHROPIC_API_KEY"` for both no key and a malformed
    key;
  - `:133`: `apollo.missing = "APOLLO_API_KEY"` when Apollo is unconfigured;
  - it is unset only when search is on (claude/fixture) or explicitly off with a key present.

  No change is needed.
- Checks (PowerShell):
  - `npm run typecheck`: 0 errors.
  - `npx vitest run` on `tests/{calls-*,campaigns-*,discovery-*,pilot-callprep-paths}.test.ts` (17 files, no browser
    suites): 195/195.
- I started no server or browser, and `./data` was not touched.

## UI-BRIEF (2.5 r2)

Fix round 2. Landed: GATE (round 2) item 2 for UI-BRIEF, which is FOUNDATION-2 (2.5 r1)'s module-CSS request (rem type,
the second half of QA finding 4). No other open request or `## QA findings` entry is addressed to UI-BRIEF. QA finding 3
was landed in 2.5 r1. Files edited: `src/components/facility/facility.module.css`,
`src/components/facility/callPrep.module.css`, `src/components/research/brief.module.css`,
`src/components/research/Evidence.module.css`.

### What changed for the rep

- Text on the facility record, its call prep, the brief and the evidence/source lists now follows the rep's browser
  text size. At the default 16 px root, every computed size is the same as before.
- Every px `font-size` in the four modules is now a token or rem (80 values; the count went 40/1/29/10 → 0/0/0/0):
  - 13px → `var(--fs-tag)`;
  - 14px → `var(--fs-meta)`;
  - 15px → `0.9375rem`;
  - 16px → `var(--fs-body)`;
  - 20px → `var(--fs-section)`;
  - 22px → `1.375rem`.
- Layout widths, gaps and icon sizes stay in px. Line endings are unchanged (CRLF).

### Tests

- No test change was needed. No test reads px font sizes from these modules. `tests/workflow-guide.test.ts:292`
  reads `brief.module.css`, but only the `.jump` media rule.

### Checks run (PowerShell)

- `npm run typecheck`: 0 errors.
- Owned and neighbor files: 12 files, 583/583.
  - `tests/{ui-research-brief-callprep,ui-research-brief,ui-brief-facility-fixes,ui-facility-detail,ui-facility-contact,ui-research-citations,ui-copy-dedupe,ui-copy-repeats,ui-copy-repeats-dates,sources,workflow-guide,ui-shared}.test.ts`.
- Browser suites, run one at a time: `ui-facility-layout` 10/10 and `ui-research-brief-layout` 12/12 (body 16px
  unchanged).
- E1 type-size scan on the four modules: nothing. `font-size: …px` count across `src/components/facility/**`,
  `brief.module.css` and `Evidence.module.css`: 0.
- No build, no dev server, and `./data` was not touched. No server or test browser is left running (no listener on
  3000–3999).

### Not landed (lead decision)

- GATE (round 2) item 4 / QA finding 8: `EnrichPanel.tsx:56` falls back to the literal `"APOLLO_API_KEY"` when the
  provider status has not loaded. If the lead chooses "owners change the strings", UI-BRIEF would:
  - drop the fallback and use only `providers.data.apollo.missing`;
  - show the setup notice without a key name until the status loads.

  BE-PLUMBING (2.5 r2) confirms `apollo.missing` is always set when the key is absent (`providers.ts:133`), so nothing
  else is needed. UI-RESEARCH (`liveResearch.ts`) and
  UI-GUIDE (`guide.ts:421`) hold the other hits.

### Requests for other owners

- **QA / gate:** re-run the E2 zoom 125 % pass. Facility, call prep, brief and evidence text should now grow too.

### Verified only with fixtures

- Sizes at the default root were checked by the two browser suites on their fixtures. Growth at 125 % follows from the
  rem/token values; it was not measured on the workspace copy. The gate's E2 zoom pass does that.

## UI-GUIDE (2.5 r2)

Fix round 2. No gate failure is assigned to UI-GUIDE, and no `## QA findings` entry for my files is open. QA finding 6
was landed in 2.5 r1 (GATE round 2: sop 31/31). One older Guide table row was still open and is now applied. Files
edited: `src/components/workflow/guide.ts` and `tests/workflow-guide.test.ts`.

### Done

- **BE-PLUMBING (2.5 r1) Guide table row (call-prep route dates start with the basis).** Chapter 4
  (`#use-a-facility-record`), the Call prep step, used to read "Caveats follow in amber, then the source dates (Page
  date unknown, Retrieved …)". It now reads "Caveats follow in amber, then one line that names where the number came
  from before its dates (**Published** · **Page date unknown** · **Retrieved …**)". This matches
  `prep.routeDatesWithBasis`. No control was added; it uses the existing `published`, `pageDateUnknown` and `retrieved`
  facility controls.

### Guide table

| Page | Old label | New label | Accessible name | Source | When it shows |
|---|---|---|---|---|---|
| Workflow ch4 (`#use-a-facility-record`), Call prep step | "then the source dates (Page date unknown, Retrieved …)" | "then one line that names where the number came from before its dates (Published · Page date unknown · Retrieved …)" | text | `ROUTE_BASIS_LABEL.published`, "Page date unknown", "Retrieved ${" | always (guide text) |

### Not landed (lead decision)

- GATE (round 2) item 4 / QA finding 8: `guide.ts:421` (`CONTROLS.facility.apolloSetup`, label "Setup needed — add
  APOLLO_API_KEY", quoted in chapter 4's "Without Apollo …" step) is a key NAME in a setup message. `guide.ts` is
  imported by client components, so the label reaches `.next/static`. Plan E1:1509 already allows key names in setup
  messages for test-results and the handoff. If the lead chooses "owners change the strings", UI-GUIDE would:
  - change the label to the placeholder form "Setup needed — add <key>" (same convention as "Back to …" and
    "<zone>"); `name: /^Setup needed — add /` and the source anchor stay as they are, so the sop and source checks
    still match the screen;
  - change `tests/workflow-guide.test.ts:193` from "Setup needed — add APOLLO_API_KEY" to "Setup needed — add <key>".

  UI-BRIEF (`EnrichPanel.tsx:56`) and UI-RESEARCH (`liveResearch.ts`) hold the other hits, so this change alone would
  not make the scan pass.

### Tests/scripts I edited (my files)

- `tests/workflow-guide.test.ts`, chapter 4 case: also expects "where the number came from before its dates (Published
  · Page date unknown · Retrieved …)".

### Checks run (PowerShell)

- `npm run typecheck`: 0 errors.
- `npx vitest run tests/workflow-{guide,state,copy,facts,calls-facts,page-render,nav}.test.ts`: 7 files, 391/391.
- `tests/workflow-browser.test.ts`, run alone: 14/14.
- I did not re-run `sop.mjs`, because no control name or source changed (the new text uses existing controls). No
  build was run (QA/gate only). No new "East Bay" / "Nick" literals.
- No server or browser is left running, and `./data` was not touched.

### Tests/scripts I broke

None.

### Requests for other owners

- **QA / gate:** none beyond the normal re-run. `tests/workflow-guide.test.ts` covers the new chapter 4 wording.

### Verified only with fixtures

- Nothing new. The guide text is static; the dates line itself is BE-PLUMBING's, checked on temp DBs (see BE-PLUMBING
  (2.5 r1)).

## UI-CALLS (2.5 r2)

Fix round 2. Owned files only. Inputs: gate round 2 items 1 and 2 (UI-CALLS half), FOUNDATION-2 (2.5 r1)'s two
requests to UI-CALLS, QA (2.5 r1)'s two requests to UI-CALLS. No `## QA findings` entry is open for my files (finding 1
was landed in r1). Files edited: `src/components/{calls/calls.module.css,calls/metrics.module.css,campaigns/campaigns.module.css,handoff/handoff.module.css,settings/settings.module.css}`,
`tests/ui-settings-shell.test.ts`, `tests/ui-fixtures.ts`, `tests/ui-daily-workflow-fixtures.ts`,
`tests/ui-outcome.test.ts`, `tests/ui-settings-import.test.ts`.

### Done

- **Gate r2 item 1 / FOUNDATION-2 + QA request (`tests/ui-settings-shell.test.ts:74-89`):** the type-scale case now
  expects `html, body` `font-size: 100%;`, `.small` `font-size: var(--fs-meta)`, `--fs-title` `1.75rem` (`1.625rem` at
  <=720), `--fs-section` `1.25rem`, `--fs-tag` `0.8125rem`. Title: "sets the type scale in rem (16/14/20/28 px at the
  default root)…".
- **Gate r2 item 2 / FOUNDATION-2 module-CSS request (QA finding 4, second half), UI-CALLS modules:** every
  `font-size: Npx` is converted (calls 46, metrics 8, campaigns 16, handoff 6, settings 17 → 0 each).
  13px → `var(--fs-tag)`, 14px → `var(--fs-meta)`, 16px → `var(--fs-body)`, 20px → `var(--fs-section)`; others to rem
  (15 → 0.9375rem, 18 → 1.125rem, 19 → 1.1875rem, 24 → 1.5rem, 26 → 1.625rem, 32 → 2rem). 26px (Calls/Metrics phone
  headings) is a literal `1.625rem`, not `--fs-title`, so it does not change with the title token. Widths, gaps and icon
  sizes stay px. Computed sizes are unchanged at the default 16px root; at 125 % this module text now grows too.
- **QA (optional) "Nick" in `tests/ui-fixtures.ts:34`:** renamed to the invented "Sam Rep (Fixture)" (the queue opener),
  and the same in my other fixtures: `ui-daily-workflow-fixtures.ts:48` and `ui-outcome.test.ts:42` follow-up `owner`;
  `ui-settings-import.test.ts:40` test title ("…for the rep"). QA's `ui-browser` reads the name from the opener and
  passes. Other owners' tests that write "Nick" in their own fixtures are not mine and were not touched.

### Tests

- `tests/ui-settings-shell.test.ts`: the type-scale case updated (above); new case "sizes module text in rem/tokens…":
  no `font-size: …px` and no px `font:` shorthand in the five UI-CALLS modules, each uses `var(--fs-meta)`.

### Checks run (PowerShell)

- `npm run typecheck`: 0 errors.
- Owned Vitest files (13): 228/228.
- Dependents of my fixtures `ui-copy-repeats`, `workflow-page-render` plus `ui-shared`: 38/38.
- Full Vitest without the 6 browser suites: 108 files, **1963/1963** (was 1961/1962 at gate r2).
- `tests/ui-browser.test.ts` alone: 17/17 (closes its own Chrome and server).
- E1 type-size scan (`git grep … "src/**/*.css"`): prints nothing; `grep 'font-size: Npx'` in my five modules: 0.
- No build, no dev server, `./data` untouched.

### Requests for other owners

None. Still open elsewhere from gate r2 item 2: UI-BRIEF's modules (see UI-BRIEF (2.5 r2)).

### Verified only with fixtures

- Sizes at the default root: static rule checks and the stubbed `ui-browser` harness. Growth at 125 % follows from the
  rem/token values; the gate's E2 zoom pass measures it on the workspace copy.

## QA (2.5 r2)

Fix round 2. Inputs addressed to QA: gate round 2 item 5 (the empty `## Pilot summary`), FOUNDATION-2 (2.5 r1)'s
request to reword the zoom note in `pilot-capture.mjs`, and UI-BRIEF (2.5 r2)'s request to re-run the E2 zoom pass. No
open `## QA findings` entry names a QA file (QA's parts of findings 4, 5 and 7 were landed in 2.5 r1). Files edited:
`scripts/acceptance/pilot-capture.mjs` (one note string), this file (`## Pilot summary`), and the regenerated
`test-results/pilot-after/**` and `test-results/acceptance/r2c/**`.

### Done

- **Gate r2 item 5:** `## Pilot summary` is written below (QA9). Its AFTER numbers come from a fresh build made after
  every 2.5 r2 edit in this file had landed (build `z9wWTHo1h7SXr62tkZf3t`). If the gate's next round changes a
  result, the gate section is the record.
- **FOUNDATION-2 (2.5 r1) → QA:** `meta.zoomEffect.note` no longer says "px type tokens do not grow". It now reads
  "root font-size scales rem/em type; a px font-size does not grow (the run target fails if body text stays put)".
  The failing target itself landed in 2.5 r1.
- **UI-BRIEF (2.5 r2) → QA, re-run the zoom pass:** done on the fresh build. Zoom 125 % + long names: 18/18. Body text
  grows 16 → 20 px and h1 grows 28 → 35 px. The E1 type-size scan prints nothing. `git grep "font-size: Npx"` over
  `src/**/*.css` finds 0 lines, so UI-CALLS's and UI-BRIEF's module text is rem too. The capture measures body and h1
  only; module growth follows from the rem values.
- **Placement:** every 2.5 r2 owner put its section above `## Pilot summary`. This section does the same, so the file
  still ends with the summary (E1 pass criterion). Later rounds should also insert above `## Pilot summary`.

### Checks run (PowerShell, one at a time)

| Check | Result |
|---|---|
| `npm run typecheck` | 0 errors |
| `node --check scripts/acceptance/pilot-capture.mjs` | ok |
| `npx vitest run` `acceptance-data-*` (4 files) + `questions-presupposition` + `ui-scripts-live-verify` | 7 files, 115/115 (`acceptance-data-rebuild` not skipped) |
| `tests/ui-browser.test.ts` alone | 17/17 |
| `tests/ui-settings-shell.test.ts` + `tests/ui-shared.test.ts` (UI-CALLS's fix of gate r2 item 1) | 55/55 |
| `npm run build` | succeeds, build `z9wWTHo1h7SXr62tkZf3t` |
| `npm run acceptance:flow` (regenerates `r2c` after the build) | 66/66 |
| E2 capture, 3 pilot sizes, `--populated-from r2c --check` | **160/160**; 0 page errors, 0 blocked, 3 allowed `/api/queue/block` |
| E2 zoom 125 % + long names `--check` | **18/18**, including "body text grows (16px → 20px)" |
| E1 type-size scan · OpenAI scan | print nothing |
| Hashes | `./data/sdr.sqlite` `6AA94DFD…F582` before and after; snapshot `E807B7F0…4755` unchanged |

No server or headless browser is left running. The capture and flow scripts close their own processes, and no node
process listens on a port.

### Tests/scripts I broke

None.

### Requests for other owners

None new. The only open gate item is the **lead's** decision on QA finding 8, the bundle-scan pattern versus key
names in setup messages (GATE round 2 item 4). UI-BRIEF, UI-RESEARCH and UI-GUIDE (2.5 r2) each describe the string
change they would make if the lead picks that option.

Heads-up for the **gate** (its own section; QA did not edit it): the E1 handoff key scan now prints one line,
`HANDOFF.md:2512` in GATE (round 2). That row's "Bundle scan" cell quotes the Anthropic key prefix as "0 …" (a count,
not a value), and the scan's first alternative matches the prefix itself. Reword the row (for example "0 Anthropic key
prefixes") or accept the hit.

### Verified only with fixtures

- The populated Calls rows and the returning-rep flow: `test-results/acceptance/r2c/populated.json`,
  `research-to-call.json` and `populated--*.png`, regenerated this round on the mock-research temp workspace.

## GATE (round 3)

Result: **FAIL on one item only** — the E1 bundle scan still prints key names (QA finding 8, lead decision open).
Every other command, scan and E2 target passes. Plan E1 + E2 ran in order from PowerShell, 2026-11-20 05:03–05:45
local, on builds `F53k1QbZyoH2PWWhPWfvX` (E1) and `xKrfyP4p98o3bByXQpJfr` (E2 rebuild). No source file was edited.
`./data/sdr.sqlite` SHA-256 was `6AA94DFD2B642337…F582` before, after E1 and after E2, so it was never written. The
snapshot `E807B7F0…4755` is unchanged. No server or headless browser is left running: nothing listens on 3000–3999,
and no headless Chrome, next or vitest process remains.

| Step | Result |
|---|---|
| `npm run typecheck` | 0 errors |
| Vitest without browser suites (E1 exclusion with `--untracked`) | 108 files, 1963/1963, 0 skipped (`acceptance-data-rebuild` runs; the baseline copy is present) |
| Browser suites, each alone | `ui-browser` 17/17 · `ui-facility-layout` 10/10 · `ui-research-brief-layout` 12/12 · `ui-research-edit` 7/7 · `ui-research-layout` 19/19 · `workflow-browser` 14/14 |
| `npm run build` | succeeds |
| Literal, seed-company, type-size, icon-size, OpenAI scans | print nothing |
| Bundle scan | **prints** 6 chunks. They hold key NAMES only: `liveResearch.ts:9,11` (`ANTHROPIC_KEY_ENV` / `APOLLO_KEY_ENV` fallbacks), `EnrichPanel.tsx:56` (`"APOLLO_API_KEY"` fallback), and `guide.ts:421` (`apolloSetup` "Setup needed — add APOLLO_API_KEY"). There are 0 Anthropic key prefixes and 0 key=value matches in `.next/static`. |
| test-results key-value scan | prints nothing |
| Handoff key-value scan | prints nothing. QA (2.5 r2) reported the gate's own round-2 "Bundle scan" row as a hit. The gate reworded that row to "0 Anthropic key prefixes"; it was the only change to an earlier section. |
| `npm run test:mock-anthropic` | 68/68 |
| `npm run e2e:api` · `e2e:ui` | 256/256 · 49/49 |
| `npm run acceptance` | all PASS: visual (0 FAIL), flow 66/66, sop 31/31, data 78/78 (5 files, rules-v3 rebuild on the baseline copy included), first-use 30/30 (mouse + keyboard at 1366 and 390), interrupted 13/13 |
| Pass criteria | `CREDIBILITY_RULES_VERSION = 3`; migration 4 is the last one. All 14 required test files exist and pass, and `review-revalidate-perf` passes. The handoff ends with `## Pilot summary`. |
| E2 `acceptance:flow` after rebuild | 66/66 (r2c regenerated) |
| E2 capture, 3 pilot sizes, `--populated-from r2c --check` | **160/160** targets in all 14 page groups; 0 page errors, 0 blocked requests, 3 allowed `/api/queue/block` |
| E2 zoom 125 % + long names `--check` | **18/18**; 0 page errors, 0 blocked requests, 1 allowed write |

Still open (failing E1 step, and the pass criterion "no open Requests for other owners / QA findings"):
1. **lead**, QA finding 8: decide whether the E1 bundle scan may match key NAMES in setup messages, as E1:1509
   already allows for test-results and the handoff, or narrow its pattern to values. If the owners must change the
   strings instead, the changes are:
   - **UI-RESEARCH**: `src/components/research/liveResearch.ts:9,11`.
   - **UI-BRIEF**: `src/components/facility/EnrichPanel.tsx:56`.
   - **UI-GUIDE**: `src/components/workflow/guide.ts:421` and `tests/workflow-guide.test.ts:193`.

   Each owner's 2.5 r2 section describes its change. BE-PLUMBING confirms `ProviderStatus.*.missing` is always set
   (`providers.ts:123,125,133`).

Gate note (lead): E1's `git grep -l` without `--untracked` still misses `tests/ui-research-edit.test.ts`, so the gate
added `--untracked`.

## UI-BRIEF (2.5 r3)

Fix round 3. Nothing to do for UI-BRIEF, and no file was edited (only this section, placed above `## Pilot summary`).

- No gate failure is assigned to UI-BRIEF this round.
- QA finding 3, the only `## QA findings` entry for my files, was landed in 2.5 r1.
- Every request addressed to UI-BRIEF is done. FOUNDATION-2's module-CSS request was landed in 2.5 r2, and QA (2.5 r2)
  confirms 0 px font sizes and zoom 18/18.
- GATE (round 3) item 1 / QA finding 8 is still the **lead's** decision. The plan has no ruling on it yet (E1:1508-1509
  unchanged). If the lead picks "owners change the strings", UI-BRIEF's change is the one in UI-BRIEF (2.5 r2): drop
  the `"APOLLO_API_KEY"` fallback at `EnrichPanel.tsx:56` and use only `providers.data.apollo.missing`.
- No checks were re-run, because no file changed. No server or browser was started, and `./data` was not touched.

## FOUNDATION-2 (2.5 r3)

Fix round 3. Nothing to do for FOUNDATION-2. No source file was edited; the only change is this section, placed above
`## Pilot summary`.

- No gate failure is assigned to FOUNDATION-2 this round. GATE (round 3)'s only open item is QA finding 8, which is
  the lead's decision and touches none of my files.
- `## QA findings`: findings 1 (globals half) and 4 were landed in 2.5 r1. `globals.css` still has `--fs-body: 1rem`
  and no px `font-size`.
- "Requests for other owners": none is open for FOUNDATION-2. BE-PLUMBING's `api-types.ts` comment request was
  landed in 2.5 r2. My own earlier requests to UI-CALLS, the module-CSS owners and QA are all done (UI-CALLS 2.5 r2,
  UI-BRIEF 2.5 r2, UI-GUIDE 2.5 r1, UI-RESEARCH 2.5 r1, QA 2.5 r2).
- Checks re-run (PowerShell): `npm run typecheck` 0 errors. `npx vitest run tests/ui-shared.test.ts
  tests/vocabulary-pilot.test.ts tests/db-migration-4.test.ts`: 3 files, 39/39.
- No requests for other owners. Nothing was verified only with fixtures. No build was run and no server or browser was
  started. `./data` was not touched.

## BE-PLUMBING (2.5 r3)

Fix round 3. Nothing to do for BE-PLUMBING. No source file was edited; the only change is this section, placed above
`## Pilot summary`.

- No gate failure is assigned to BE-PLUMBING. GATE (round 3)'s only open item is QA finding 8, which is the lead's
  decision.
- No `## QA findings` entry (1–9) names a BE-PLUMBING file.
- No request addressed to BE-PLUMBING is open. GATE (round 3) cites BE-PLUMBING's confirmation that
  `ProviderStatus.*.missing` is always set (`providers.ts:123,125,133`). That is still true, so it needs no change.
- Checks re-run (PowerShell): `npm run typecheck` 0 errors. `npx vitest run` on
  `tests/{calls-*,campaigns-*,discovery-*,pilot-callprep-paths}.test.ts` (17 files, no browser suites): 195/195.
- No requests for other owners. Nothing was verified only with fixtures. No server or browser was started, and
  `./data` was not touched.

## BE-CONTENT (2.5 r3)

Fix round 3. Nothing to do for BE-CONTENT, and no file was edited (only this section, placed above `## Pilot summary`).

- No gate failure is assigned to BE-CONTENT. GATE (round 3)'s only open item is the lead's QA finding 8, and it names
  no BE-CONTENT file.
- QA finding 5, the only `## QA findings` entry for my files, was landed in 2.5 r1; QA (2.5 r1) removed the helper
  exemption. BE-PLUMBING's `sitePhrase` request was landed in 2.5 r1. FOUNDATION's wave-0 requests (`STEP_EQUIV`,
  `typeVerified`) were landed in wave 1. No other request to BE-CONTENT is open.
- Checks (PowerShell): `npm run typecheck` 0 errors; `npx vitest run tests/questions-presupposition.test.ts
  tests/callprep.test.ts` 58/58. No server or browser was started, and `./data` was not touched.

## UI-RESEARCH (2.5 r3)

Fix round 3. Nothing to do for UI-RESEARCH, and no file was edited (only this section, placed above `## Pilot summary`).

- No gate failure is assigned to UI-RESEARCH this round (the assigned list is empty).
- QA findings 2 and 9, the only `## QA findings` entries for my files, were landed in 2.5 r1 (GATE round 3:
  `interrupted` 13/13, `ui-research-layout` 19/19).
- No "Requests for other owners" entry addressed to UI-RESEARCH is open.
- GATE (round 3) item 1 / QA finding 8 is still the **lead's** decision; the plan has no ruling (E1:1508-1509
  unchanged). If the lead picks "owners change the strings", UI-RESEARCH's change is the one in UI-RESEARCH (2.5 r2):
  drop the literal `ANTHROPIC_KEY_ENV` / `APOLLO_KEY_ENV` fallbacks in `liveResearch.ts:9,11` and use only
  `ProviderStatus.search.missing` / `apollo.missing` (always set, per BE-PLUMBING (2.5 r2)).
- Checks (PowerShell): `npm run typecheck` 0 errors;
  `tests/ui-research-{rows,rows-render,filters,lists,matches-fixes}.test.ts` + `tests/ui-eligibility.test.ts` 163/163.
  No browser suite re-run (no file changed). No requests for other owners; nothing verified only with fixtures. No
  server or browser started, and `./data` was not touched.

## UI-GUIDE (2.5 r3)

Fix round 3. Nothing to do for UI-GUIDE. No file was edited; the only change is this section, placed above
`## Pilot summary`.

- No gate failure is assigned to UI-GUIDE this round (the list is empty).
- `## QA findings`: finding 6, the only entry for my files, was landed in 2.5 r1 (GATE rounds 2 and 3: sop 31/31).
- "Requests for other owners": every entry addressed to UI-GUIDE is done. The wave-1 Guide tables were landed in wave 2,
  UI-BRIEF (2.5 r1)'s row and FOUNDATION-2's `workflow.module.css` request in 2.5 r1, and BE-PLUMBING (2.5 r1)'s
  route-basis row in 2.5 r2.
- GATE (round 3) item 1 / QA finding 8 is still the **lead's** decision. The plan has no ruling yet (E1:1508-1509
  unchanged). If the lead picks "owners change the strings", UI-GUIDE's change is the one in UI-GUIDE (2.5 r2): the
  `guide.ts:421` `apolloSetup` label becomes "Setup needed — add <key>", and `tests/workflow-guide.test.ts:193` changes
  with it.
- Checks re-run (PowerShell): `npm run typecheck` 0 errors. `npx vitest run
  tests/workflow-{guide,state,copy,facts,calls-facts,page-render,nav}.test.ts`: 7 files, 391/391.
- No requests for other owners. Nothing was verified only with fixtures. No build was run and no server or browser was
  started. `./data` was not touched.

## QA (2.5 r3)

Fix round 3. Nothing to land in QA's code or scripts. No source, test or script file was edited. The only changes are
this section, placed above `## Pilot summary`, and one bullet in the summary, which QA owns (QA9).

- No gate failure is assigned to QA this round (the list is empty).
- `## QA findings`: QA's parts of findings 4, 5 and 7 were landed in 2.5 r1. No finding names another QA file.
- "Requests for other owners" addressed to QA: all done (wave-1 "broke" lists in wave 2; BE-CONTENT, UI-CALLS and
  FOUNDATION-2 in 2.5 r1/r2; UI-BRIEF's zoom re-run in 2.5 r2). The UI-CALLS, UI-BRIEF, UI-GUIDE, BE-PLUMBING,
  BE-CONTENT, UI-RESEARCH and FOUNDATION-2 (2.5 r3) sections address nothing to QA.
- `## Pilot summary` → "Tests and scripts actually run": the "Final full run" bullet now cites GATE (round 3) (builds
  `F53k…` / `xKrf…`, Vitest 1963/1963, each browser suite's count) instead of round 2. The earlier QA 2.5 r2 bullet
  is relabelled "AFTER capture run". The AFTER build and the measured numbers are unchanged.
- Still open, not QA's: GATE (round 3) item 1 / QA finding 8 is the **lead's** decision.
- Checks (PowerShell, one at a time): `npm run typecheck` 0 errors. `npx vitest run` `acceptance-data-*` +
  `questions-presupposition` + `ui-scripts-live-verify`: 7 files, 115/115. `tests/ui-browser.test.ts` alone: 17/17.
  `node --check` on `pilot-capture`, `first-use`, `interrupted`, `capture`, `research-to-call` and `e2e-ui`: ok.
- No build was run, because no source changed after the gate's round 3 build. No server or browser is left running.
  `./data` was not touched.
- No requests for other owners. Nothing new was verified only with fixtures.

## GATE (round 4)

Result: **FAIL, on the same single item as round 3.** The E1 bundle scan still prints key NAMES (QA finding 8). The
lead has not ruled on it, and E1:1508-1509 is unchanged. Every other command, scan and E2 target passes. No source
file changed after round 3: the newest `src/` file is from 04:55, and the plan is from 02:05. Plan E1 + E2 ran in
order from PowerShell on 2026-11-20, on builds `A5XYO-qszykyiYTeqlVs_` (E1) and `Wsa3TOeRiZh702Q3HvRZG` (E2 rebuild).
No source file was edited; this section is the gate's only change. `./data/sdr.sqlite` SHA-256 was
`6AA94DFD2B642337…F582` before E1, after E1 and after E2, so it was never written. The snapshot `E807B7F0…4755` is
unchanged. No server or headless browser is left running: no node/next/vitest/headless Chrome process remains.

| Step | Result |
|---|---|
| `npm run typecheck` | 0 errors |
| Vitest without the browser suites (E1 exclusion with `--untracked`) | 108 files, 1963/1963, 0 skipped (`acceptance-data-rebuild` runs because the baseline copy is present) |
| Browser suites, each alone | `ui-browser` 17/17 · `ui-facility-layout` 10/10 · `ui-research-brief-layout` 12/12 · `ui-research-edit` 7/7 · `ui-research-layout` 19/19 · `workflow-browser` 14/14 |
| `npm run build` | succeeds |
| Literal, seed-company, type-size, icon-size and OpenAI scans | print nothing (run both tracked and `--untracked`) |
| Bundle scan | **prints** the same 6 chunks: `liveResearch.ts:9,11` fallbacks (4 chunks), `EnrichPanel.tsx:56` and `guide.ts:421`. `.next/static` has 0 Anthropic key prefixes and 0 key=value matches. |
| test-results key-value scan (rerun after E2) · handoff scan | print nothing |
| `npm run test:mock-anthropic` | 68/68 |
| `npm run e2e:api` · `e2e:ui` | 256/256 · 49/49 |
| `npm run acceptance` | all PASS: visual 178/178 assertions, flow 66/66, sop 31/31, data 78/78 (5 files, rules-v3 rebuild included), first-use 30/30 (mouse and keyboard), interrupted 13/13 |
| Pass criteria | `CREDIBILITY_RULES_VERSION = 3`; migration 4 is the last one. All 14 required test files exist and pass, and `review-revalidate-perf` passes. `localTargetBrief` has `callPrep`. The handoff ends with `## Pilot summary`. **Not met:** QA finding 8 is still open. |
| E2 `acceptance:flow` after the rebuild | 66/66 (r2c regenerated) |
| E2 capture, 3 sizes, `--populated-from r2c --check` | **160/160** targets; 0 page errors, 0 blocked requests, 3 allowed `/api/queue/block` writes |
| E2 zoom 125 % + long names `--check` | **18/18**; 0 page errors, 0 blocked requests, 1 allowed write |

Still open: one item, unchanged from round 3.
1. **Lead**, QA finding 8: either let the E1 bundle scan match key names in setup messages, or have the owners change
   the strings:
   - **UI-RESEARCH**: `src/components/research/liveResearch.ts:9,11`
   - **UI-BRIEF**: `src/components/facility/EnrichPanel.tsx:56`
   - **UI-GUIDE**: `src/components/workflow/guide.ts:421`, plus `tests/workflow-guide.test.ts:193`

   Another fix round without a ruling cannot change the result.

## Pilot summary

The closing deliverable of the usability pass (`docs/pilot/Formic_SDR_Usability_Pass_Prompt.md`, "Summarize the
rep-visible differences, tests actually run and remaining pilot questions").

- **BEFORE:** build `v898bvegfYh89XyniTNiA` (`docs/pilot/analysis/baseline.md`, `test-results/pilot-before/`).
- **AFTER:** build `z9wWTHo1h7SXr62tkZf3t`. It was made after every fix-round-2 edit and captured on a temp copy of the
  same workspace snapshot (`test-results/pilot-baseline/workspace-copy.sqlite`, `E807B7F0…4755`, unchanged).
- **Side by side:** [`test-results/pilot-after/comparison.html`](../../test-results/pilot-after/comparison.html). This
  is a local file; open it in a browser from the repo. The targets are in `test-results/pilot-after/targets.json`
  (160/160) and `test-results/pilot-after/zoom/targets.json` (18/18).
- `./data` was never written. Its SHA-256 is `6AA94DFD…F582` before and after every run of every round.

### What the rep sees differently, by screen

Measured on the workspace copy unless a row says "fixture". "y" is the top of an element in CSS px, for 1366×768 /
390×844.

| Screen | Before | After |
|---|---|---|
| **Calls, empty** | Two panels side by side: "Nothing to call" (offset 124 px from the title) and "No campaigns yet". The only step went to the Research landing page. | One empty state, "Build your first call list", aligned with the title. The primary is "Review 2 eligible in <stored search name>" and opens those saved results (`?from=calls`). Opening them adds and dials no one. The saved public-record list is a secondary, with its provenance. Other mornings get their own step: "Resume N callbacks due", a finished queue, an empty filter, or no research. |
| **Research** | "Live research · Nov 19, 2026" shown 6 times. Rows read "View 2 matches", "Open search" / "0 matches" and "Review 3 matches". At 390 the search forms sit below three long reference rows (Find plants y 1458). | Provenance shown once, as a shared line. Rows read "View 2 eligible" + "2 need review", "0 matches" + "Edit this search", and "Review 3 held". The "Find plants" and "Research a company" shortcuts are at y 113 on a phone. |
| **Saved search (matches)** | Glossary open above the rows. Row control "Details". Fit repeated "baking and mixing on site". Firebrand's hidden question: "How are bagged loaves grouped into wholesale orders?" First name at y 440. 0 complete rows in the first view at 390. Columns misaligned (Δx −26 / −63). | Glossary closed. "Evidence & details". Fit "Baking and mixing documented here in 2022." with "Packing method unconfirmed" beside it. Route "Company line · Ask for the production or packing manager". TCHO "Number dated 2021". First name at y 346. 2 complete rows in the first view at 1366, the first row complete at 390. Δx ≤ 2 px. |
| **Selection → campaign** | Bar 87 / 146 px, repeating the name in a will-add sentence. Dialog: blank "New campaign" name, disabled "Create". | Bar 54 px, one line ("1 selected · Add to campaign"); names, review and clear behind the toggle. Dialog prefilled with the stored search name; commit "Create campaign with 1 facility". One POST with a `requestKey`. "Open call queue" lands on that entry. A repeat add reads "Already in … · Open in queue" and keeps one membership. A held record's add is disabled with the reason. Escape keeps the selection. A failed create shows Retry in the dialog, and the retry makes exactly one campaign. |
| **Zero-result search** | "0 matches" and "See what was removed"; no way to change the request. | "Edit this search" in the first view (y 398 / 699). One action opens the form prefilled with the query, reference, stored name and a read-only territory, with no write. Submitting creates a new search linked to the original, and the original is kept. |
| **Held-only search** | Glossary open above the held rows. A map page and a named processor listed as equal facility rows. | The held list starts in the first view. Named holds come first, each with the missing fact and an "Ask first" question. Directories and maps are grouped under "Sources needing a business name". |
| **Facility record (Firebrand)** | A peach card with the address and long source lines first. The phone at y 371 / 553. A relabel note in call prep. No visible opener; the only question was the bagged one, in a closed disclosure. | White call prep; only the "Say this" callout is peach. Number y 379, routing instruction y 431, question y 619 at 1366; name, fact and number above the fold at 390. The route line names its basis: "Published · Page date unknown · Retrieved Nov 18, 2026". The opener uses the configured rep name (`SDR_NAME`): "…whoever oversees packing at the Alameda Point bakery. Are you the right person?" Once routed, the rep asks "How do finished loaves get packed for wholesale orders today?", the same question as on the match row. The fit sentence appears once. The relabel note is in route details. |
| **Directory record** | A "Needs review" banner, then "Production plant \| Published" in the first view at 1366. | "Verify facility identity" first, with the missing evidence. The question "Is this … at … ?" appears once, in the banner. The call prep's "Verify first" gives the greeting and "Then ask the identity question above." No "Production plant · Published" in the first view. |
| **Reference brief (Mary's)** | Opened with Call prep, the parent-company contact in Eastern time and a Reno script. "View <territory> matches" at y 835. Evidence: 44 excerpts visible, 3 raw Markdown links, a "meta-og" line, 7358 px tall. | The identity line "Reference site · Outside territory" and the local-matches primary are in the first view at every size. The Reno contact and script are under "Contact the reference company". The picker names the Reno site, "Reno, NV" and "Reference site — outside the territory". Evidence: 9 source rows, 0 excerpts visible, 0 Markdown, 0 meta-og, the GOED packet as one row, 828 px tall. Claim → excerpt → back works by keyboard. |
| **Calls, populated (fixture)** | See the BEFORE r2c screenshots in `test-results/pilot-before/populated/` (01–10). No measured targets existed. | The routing instruction sits directly under the number, with the route type and role. At least 32 px (28 on a phone) and a hairline separate the opener from the outcome controls. The due banner reads the time with the Pacific zone, then the person and who referred them. The prior note appears once, above the opener. A double click on Save & next saves once. The last item is reachable at 390. |
| **Handoffs (fixture)** | The draft had no agreed-next-step or research-to-verify field, and the CSV had no columns for them. | The draft leads with the next commitment, contact, meeting and owner. A blank owner reads "Unassigned · add the territory rep", and a blank field reads "Not recorded". The CSV ends with "Agreed next step,Unverified from research". |
| **Campaigns, Handoffs, Metrics, empty** | Empty states offset 250 / 598 px from the title. | One empty state each, aligned with the title. Metrics states the counting definition once, with "How these are counted". Attempts = saved outcomes; dials are counted apart. |
| **Workflow guide** | It used the old screens' labels ("View 2 matches", "Details", "Create"). | The labels match the running UI. The control walk is 31/31 checks, and every control is found or listed with its reason. Chapter 4 describes the identity question asked once and the route-basis line. |
| **Everywhere** | Text sizes were fixed px. | Text follows the browser's text-size setting (125 %: body 16 → 20 px). No sideways scroll at 390. No rep or territory name is written into reusable code. |

### Tests and scripts actually run

- **Final full run, GATE (round 3):** plan E1 + E2, builds `F53k1QbZyoH2PWWhPWfvX` (E1) / `xKrfyP4p98o3bByXQpJfr`
  (E2 rebuild). No source file changed after it (the 2.5 r3 sections edited only this file).
  - `typecheck`: 0 errors.
  - Vitest without the browser suites: 108 files, 1963/1963, 0 skipped.
  - The 6 browser suites, each alone: `ui-browser` 17/17, `ui-facility-layout` 10/10, `ui-research-brief-layout`
    12/12, `ui-research-edit` 7/7, `ui-research-layout` 19/19, `workflow-browser` 14/14.
  - `build`: succeeds.
  - `test:mock-anthropic` 68/68, `e2e:api` 256/256, `e2e:ui` 49/49.
  - `npm run acceptance`: visual PASS, flow 66/66, sop 31/31, data 78/78, first-use 30/30 (mouse 1366 + 390, keyboard),
    interrupted 13/13.
  - E2: 160/160, zoom 18/18.
  - Static scans: all silent except the bundle scan (key names in setup messages; lead decision open).
- **AFTER capture run (QA 2.5 r2), on build `z9wWTHo1h7SXr62tkZf3t`:**
  - `typecheck`: 0 errors.
  - QA's Vitest files 115/115; `ui-browser` 17/17; `ui-settings-shell` + `ui-shared` 55/55.
  - `acceptance:flow` 66/66, E2 160/160, zoom 18/18.
  - The type-size and OpenAI scans print nothing.
- **Earlier rounds** (per-owner tables above): GATE (round 1) found 9 issues, which became QA findings 1–9. All were
  landed in 2.5 r1/r2 except finding 8 (lead).

### Demonstrated on the workspace copy vs verified only with fixtures

**Demonstrated on temp copies of the workspace snapshot (real records, real build):**
- Every E2 target: Research, snack matches, selection and dialog, the zero-result edit form, the held-only list,
  Firebrand, the directory record, Mary's brief with the picker and evidence, and the empty Calls, Campaigns, Handoffs
  and Metrics screens, at 3 sizes and at 125 % with long names.
- First use, mouse and keyboard (`test-results/acceptance/first-use.json`).
- Interrupted work: failed-create retry, back to the list with the filter, selection and scroll, scope switching, and
  the returned search's scope (`interrupted.json`).
- The rules-v3 rebuild (`tests/acceptance-data-rebuild.test.ts`).

**Verified only with fixtures (evidence file):**
- **In-territory (local target) brief:** `localTargetBrief()` in `tests/ui-brief-layout-fixtures.ts`. The workspace
  has no such brief.
- **Populated Calls layouts:** `test-results/acceptance/r2c/populated.json` + `populated--*.png`, regenerated after
  build `z9wW…` on the mock-research temp workspace. E2's "Calls (populated)" rows read that file.
- **The returning-rep flow:** referral, Pacific callback, upcoming row, due banner, prior note, Save & next once,
  attempts = outcomes, handoff fields, the Unassigned owner and scope switching. Evidence: `research-to-call.mjs` →
  `test-results/acceptance/research-to-call.json`, 66/66.
- **Edit this search on submit** (a new search with lineage, the original kept): `tests/ui-research-edit.test.ts` and
  `e2e:api` scenario A. The capture checks only the prefill and that nothing is written.
- **Calls start ranking, the campaign plan and preview, idempotent create, and the call-prep paths:** temp DBs in
  `tests/calls-start.test.ts`, `campaigns-plan.test.ts`, `discover-edit.test.ts` and `pilot-callprep-paths.test.ts`.
- **The guide control walk:** `scripts/acceptance/sop.mjs` on mock-research workspaces (`test-results/acceptance/sop.json`).
- **The stubbed browser cases** (keyboard selection, retry, return to the list): `tests/ui-browser.test.ts`, with
  invented names.
- **The presupposition guard:** unit strings in `tests/questions-presupposition.test.ts`. The saved corpus and the
  snapshot run through `acceptance-data-*`.
- **Module text growth at 125 %:** follows from the rem values. The capture measures body and h1 (16 → 20, 28 → 35 px).

### The review's pilot tasks on the AFTER build

No rep has run these yet. The results below are scripted runs on the AFTER build, so the proposed times are not
measured; action counts stand in for them.

| Task | Proposed signal | Result on the AFTER build |
|---|---|---|
| Start in empty Calls and prepare one local bakery for a call | Within 90 s, an eligible Alameda facility is open in a campaign queue; no reference company or held record enters by accident | **Met in script, not timed.** Five actions from empty Calls: "Review 2 eligible in <search>" → tick Firebrand → Add to campaign → "Create campaign with 1 facility" → "Open call queue". That lands on Firebrand's entry with Call, Log outcome and the call-prep cues. Opening the list wrote nothing. The held directory record's add is disabled with its reason. A repeat add keeps one membership. A reference site can be added only from its brief, where the picker names it outside the territory. Evidence: first-use 30/30 at 1366 and 390 plus the keyboard pass. |
| Explain why you're calling Firebrand, whom you'll ask for, and what you'll say | Within 20 s, tell the 2022 site evidence from the current packing question, and identify the company line | **Met on screen, not timed.** The first view at 1366 holds the number (y 379), the routing instruction "Company line · Ask for the Alameda Point bakery, then the production or packing manager" (y 431) and the question (y 619). The fit line "Baking and mixing documented here in 2022." stands beside "Packing method unconfirmed". The route line names its basis and dates. The opener asks for whoever oversees packing; the routed question asks how loaves are packed and assumes no method. Evidence: E2 Firebrand targets at 3 sizes. |
| Recover from World Pantry's zero results | At most two actions to an editable search with the same reference and territory; explain why the candidate was removed | **Met.** One action, "Edit this search", from either the Research row or the search page. The form is prefilled with the query, reference, stored name and a read-only territory, and nothing is written until submit. "See what was removed" keeps the reason: the evidence did not show the requested work at a named site. Evidence: E2 Fulfillment targets; `interrupted` (d). |
| Log a referral for a 10 a.m. Pacific callback, reopen it when due, then book a meeting | The person, referrer, local time and prior note survive the return; one saved attempt per outcome; one handoff for the meeting | **Met on fixture data.** The referral and Pacific callback save together. After a reload they wait under Upcoming callbacks with the person, referrer, time and zone. When due, the callback is first in the queue. The banner reads the time and zone, then the person and referrer. The prior note shows once, above the opener. Booking the meeting drafts one handoff, with the owner "Unassigned" when there is no territory rep. Attempts = metrics = 3 saved outcomes, and the dial is counted apart. Evidence: `research-to-call.json`, 66/66. |

### "Where would you have opened another tab?"

These are the engineering team's predictions from the AFTER build. No rep was interviewed. Ask the review's question
of the two pilot reps after the first real session.

1. **Empty Calls → queue:** no other tab is needed for the path. The likely point is the source link in "Evidence &
   details" (it opens in a new tab), if the rep wants to read the 2022 record before committing a facility.
2. **Firebrand prep:**
   - The record names a role, not a person. A rep who wants the production manager's name would go to LinkedIn or the
     company site, unless Apollo enrichment is set up.
   - The full 2022 source is one new tab away; its claim and year are already on the page.
3. **World Pantry recovery:** none for the edit. A rep who doubts the validator would open the removed candidate's
   source page. Running the edited search needs live research to be configured; without it the page says
   "Setup needed".
4. **Callback → meeting:** this is where the rep returns to the old process.
   - Dialing goes to the phone or dialer (`tel:`).
   - The meeting invite goes to the calendar.
   - The handoff reaches the CRM only as a CSV for the Salesforce mapping.
   - Fix this point first, before widening the workspace feature: either a calendar/CRM link, or confirmation that a
     CSV per meeting is acceptable.

### Remaining pilot questions

1. Should a facility that is held in **every** search it appears in also be held from campaigns? Today only the
   search's own hold applies, and the add preview names it. (`SETUP.md`)
2. Should **do not contact** be enforced server-side when a facility is added to a campaign? Today the preview and the
   queue report it and the queue never calls it, but the member is added. (`SETUP.md`)
3. Should a **reference site** need an explicit confirmation before it enters a campaign? Today it stays addable, and
   the picker names it outside the territory. (`SETUP.md`)
4. Second-SDR defaults: test `SDR_NAME`, `SDR_CALLBACK_NUMBER`, the follow-up owner default and the saved territory
   scope with a second rep. Settle whether territory settings are shared before showing them as personal preferences.
5. The review's timed targets (90 s, 20 s) and the "another tab" question need the two reps, uncoached, on a disposable
   campaign.
6. Lead, not rep-facing: QA finding 8. The client bundle carries key names (no values) in "Setup needed" messages. The
   lead can accept names in setup messages, as the test-results scan already does, or have the three owners change the
   strings.

## Review fixes (adversarial review of 58fb28d, 2026-11-20)

A read-only review of commit 58fb28d ran six lenses: behaviour, visual system, backend correctness, data preservation, content truth and accessibility. Two independent skeptics checked each finding. 27 findings were raised; 19 were confirmed (both skeptics, or one skeptic on a high-severity finding) and 8 were rejected. All 19 were fixed on branch `pilot-fixes`, and an independent checker re-traced each one.

Rounds:
- Round 1: one owner per area, in parallel.
- Round 2: what the checkers still found.
- Round 3: siblings outside the original owners' files: every `<details>` now uses a shared chevron (`InlineDisclosure` / `DisclosureChevron` in `src/components/ui`); one amber "Unconfirmed" line on the brief, facility, match rows and Calls; publisher naming shared by brief suffixes and attribution; source-text tests made safe on CRLF checkouts.
- Round 4: no grey "?" after a real value. The visible "?" is kept only for blank fact-table values (V10).

| # | Sev | Finding | Resolved in | Tests |
|---|---|---|---|---|
| 1 | medium | Calls start reorders the sources but keeps the server's overlap counts, so shared facilities are counted twice | round 2 | tests/calls-start.test.ts, tests/ui-queue-empty.test.ts |
| 2 | medium | Calls shows only the site clock; the route's own local time from callPrep is ignored | round 1 | tests/ui-calls-pilot-review.test.ts, tests/ui-daily-dates.test.ts |
| 3 | low | Edit this search accepts a 200-character name; POST /api/discover rejects anything over 120 | round 2 | tests/ui-research-input-limits.test.ts, tests/ui-research-input-limits-dom.test.ts |
| 4 | medium | Settings › Providers at phone width: name, value and status run together as one word | round 1 | tests/ui-calls-pilot-review.test.ts, tests/helpers/css-cascade.ts |
| 5 | medium | Pilot metrics at ≤720: the four lead numbers land in four different positions (not aligned) | round 1 | tests/ui-calls-pilot-review.test.ts |
| 6 | medium | Shared call-prep "Scripts" disclosure has no disclosure cue; it reads as an empty labelled section | rounds 3–4 | tests/ui-brief-pilot-review-r2.test.ts |
| 7 | medium | Facility "Why it's on your list" still shows unconfirmed work steps as grey dashed chips ("Bagging?") | rounds 3–4 | tests/ui-brief-pilot-review-r2.test.ts, tests/ui-brief-pilot-review-r1.test.ts |
| 8 | low | Empty states are not one composition: Calls/Campaigns sit 12px under the h1, Handoffs/Metrics sit 32px (28px) under it | round 1 | tests/ui-calls-pilot-review.test.ts |
| 9 | medium | planAdd checks membership by exact facility id, not by site, so the same site can be added to a campaign twice | round 1 | tests/campaigns-site-membership.test.ts |
| 10 | medium | Due-callback counts include do-not-contact sites that the queue always excludes, so a 'Resume' or 'callback due' link can never be cleared | round 1 | tests/calls-start.test.ts |
| 11 | medium | Handoff draft silently cuts the rep's call notes and 'What you learned' at 4,000 characters | round 1 | tests/calls-handoffs-preserve.test.ts |
| 12 | low | Meeting notes moved to 'Agreed next step', which loses its line breaks when edited | round 1 | tests/calls-handoffs-preserve.test.ts |
| 13 | medium | Brief open questions still assume an unconfirmed case-packing step when a carton, sealed-pack or variety-pack format is confirmed | round 2 | tests/review-briefs.test.ts |
| 14 | medium | Stored next action and call prep tell the rep to ask for different people on the same route | round 1 | tests/pilot-askfor-shared.test.ts |
| 15 | medium | "Publisher · year" attribution names the page, not the publisher, for "Page — Site" titles | rounds 3–4 | tests/sources.test.ts |
| 16 | low | Facility type line claims a listing that does not exist ("listing says unconfirmed site · not confirmed") | round 2 | tests/ui-brief-pilot-review-r2.test.ts, tests/ui-brief-pilot-review-r1.test.ts, tests/ui-facility-detail.test.ts |
| 17 | high | "Edit this search" on a Research home row (same-page soft navigation) never enters edit mode, prefills or focuses the form | round 1 | tests/ui-research-edit-soft-nav.test.ts, tests/ui-research-edit-name-limit.test.ts |
| 18 | medium | Route details disclosure snaps shut and drops focus after Cancel or Retire | round 2 | tests/ui-brief-pilot-review-r2-dom.test.ts, tests/ui-brief-pilot-review-r2.test.ts, tests/ui-brief-pilot-review-r1.test.ts |
| 19 | low | Module-level claimFocus leaks across pages, so "Back to <claim>" points at the wrong claim | round 1 | tests/ui-brief-pilot-review-r1.test.ts, tests/ui-brief-pilot-review-r1-dom.test.ts |

Superseded statements elsewhere in this file:
- The research-row unconfirmed group is now labelled "Unconfirmed" on every screen, not "Not confirmed" (guide table and test note in the UI-GUIDE and QA sections).
- The research.why guide source is now `<InlineDisclosure summary="Why"` and no longer a bare `<summary>Why</summary>`.
- Unverified non-blank values now show an amber "Unverified" (or "Operator of this site unconfirmed"), not a grey "? (unverified)".
- `getCallsStart` keeps the B1 source order. The client recounts overlap against the lists actually shown above each one (`shownEligibleSources`).

Lead notes:
- `CREDIBILITY_RULES_VERSION` stays 3. `./data` is still at v2 and has never been opened by a v3 build, so its first start runs the audited v3 rebuild with the new suffix logic. No bump is needed.
- The two trailing-ChevronDown dropdowns (header More, match-toolbar Process) are deliberate exceptions, listed by name in the disclosure scan test.
- `src/lib/http.ts` maps every ZodError to a bare "Invalid request"; input limits are now enforced client-side to match the routes. Surfacing zod field messages is left as a later improvement.
