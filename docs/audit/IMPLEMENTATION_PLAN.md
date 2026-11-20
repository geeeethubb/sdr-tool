# Audit implementation plan

Spec: `docs/audit/Formic_SDR_Claude_Code_System_Prompt.md`. Observations: `docs/audit/Formic_SDR_Workbench_Audit.md`.
Analysis:
- `analysis/U1-credibility.md`: root causes, rules, migration and a simulation on the real workspace snapshot.
- `analysis/U2-ui.md`: UI map, layout plan, contrast table, shared vocabulary and the tests each change affects.
- `analysis/U3-fixture.md`: the `observed` test fixture and the BEFORE captures in `test-results/before`.

## Decisions (lead)

1. **Credibility policy: strict, plus rep decisions.**
   - Navigation and menu links, and a product word that appears only in the business name, are *weak* evidence. Weak evidence never decides a match.
   - Records that rest on weak evidence go to **Needs review**, where a rep can **Confirm**, **Reject**, **Use this name**, or mark **Not the same site**.
   - Rep decisions are stored in `review_decisions` and always win over the rules.
2. **Rules: U1 §2**, applied as written:
   - identity I0–I9; duplicates: same site, ambiguous, or distinct;
   - evidence: rejected, weak or accepted;
   - match kinds, with the new `product_comparison` and the service-search rule;
   - contact names; the route type `company_line`;
   - dates with their kind; site-verification openers.
   No rule names a company. Every rule has a positive control.
3. **Migration 3 `credibility_review`** is in `src/lib/db/migrations.ts` and is additive only. **Revalidation**: `revalidateWorkspace(db, now, scope?)` runs in this order:
   - evidence → identity → duplicates → contacts & routes → search results & counts → briefs, then it writes the version.
   - It runs at bootstrap when `settings.credibility_rules_version` is older than `CREDIBILITY_RULES_VERSION`, after every research or discovery persistence (scoped to what changed), and after every review decision.
   - It is repeatable: a second run is a no-op.
   - It never changes ids, quotes, sources, evidence `status`, facility `name`, contact names, route status, DNC, CRM status, lead status, campaign members, calls, callbacks, notes, handoffs or imports.
   - It never downgrades rep- or call-confirmed data.
4. **Counts are distinct canonical facilities.**
   - *eligible*: facility and result both eligible, inside the territory, not DNC.
   - *callable*: eligible with a callable route.
   - *review*: needs review.
   - *removed*: unsupported rows, shown only under "Removed by validation (N)".
   - "0 matches" appears only when eligible and review are both 0 after a successful run.
5. **Campaigns and queue.**
   - Add to campaign holds needs-review facilities and reports them (`AddMembersResponse.held`). Linked duplicates map to their canonical facility.
   - Queue bucket 3 (new research-backed prospects) skips needs-review facilities. Due callbacks and referrals always surface.
6. **Visual system.** `:root` tokens are already applied in `globals.css` (U2 §1.2), and contrast is per U2 §1.4.
   - Links are always underlined in text.
   - Disabled states use `--disabled-*`, not opacity.
   - Focus is a 2 px outline with a 2 px offset; on filled controls use `--focus-on-fill`.
   - Type: 16 px body, 1.5 line height, 14 px metadata, 20 px section titles, 24 px page titles. Prose max-width is 70ch.
   - Type sizes and measure superseded by docs/pilot/IMPLEMENTATION_PLAN.md decision 10 (28/26 px titles, 35em measure, 13 px tags).
   - Tiers: wide ≥1100, side panel 721–1099 (QA at 855×643), phone ≤720.
7. **Vocabulary.** Use `src/lib/client/vocabulary.ts` for every label of provenance, evidence scope, route type and basis, review status, match kind, territory, CRM, DNC and dates. Remove the duplicated local maps as you touch each file.
8. **Lint.** No lint tool exists (U2 §5). `npm run typecheck` is the static check. Don't add a linter.

## Contract already in place (lead)

- **Types** (`src/lib/types.ts`):
  - `RouteType += company_line`, labeled "Company line".
  - `MatchKind += product_comparison`, labeled "Product comparison".
  - New: `FacilityReviewStatus`, `ResultReviewStatus`, `EvidenceAcceptance`, `EvidenceScope`, `ContactNameStatus`, `IdentityBasis`, `ReviewReason`.
  - `BriefContent.talkTrack.siteVerified` and `verifyQuestion`.
- **API** (`src/lib/api-types.ts`): new fields are optional, and absent means eligible or accepted. The backend always fills them.
  - `EvidenceView.acceptance`, `acceptanceReason`, `scope`
  - `RunView.eligibleCount`, `reviewCount`
  - `RouteView.routeTypeOriginal`, `routeTypeReason`, `basis`
  - `ContactView.nameStatus`, `suggestedName`, `nameReviewReason`
  - `FacilityCard.reviewStatus`, `reviewReasons`, `originalName`, `linkedTo`, `identityBasis`, `territoryZone`
  - `MatchReasonView.reviewStatus`, `reviewReasons`
  - `FacilityDetail.review`
  - `SavedSearchSummary.eligibleCount`, `reviewCount`, `removedCount`, `callableCount`
  - `SearchResultView.reviewStatus`, `reviewReasons`, `shortReason`, `bestRoute`
  - `CitedClaim.scope`
  - `AddMembersResponse.held`, `mapped`
  - `QueueView.excluded.needsReview`
  - `ReviewDecisionRequest` / `ReviewDecisionResponse` for `POST /api/review-decisions`
- **Content passes stub** (`src/lib/review/content.ts`): `revalidateEvidence`, `revalidateContactsAndRoutes`, `revalidateSearchResults`, `rebuildBriefs` with `PassScope`.
- **Vocabulary** (`src/lib/client/vocabulary.ts`).

## Wave 1 ownership (parallel, disjoint files)

| Owner | Scope | Files |
|---|---|---|
| **BE-1 content rules** | Evidence acceptance, match classification (product_comparison, the service-search rule, `every()` family scoping, reasons only from the overlap), contact names, route types, dates, openers and questions, brief rebuild. Implements the `content.ts` passes. Fixes `corpus.json` (Firebrand footer number → `company_line`). | `src/lib/review/{content,evidence,classify,contacts,routes,dates}.ts`, `src/lib/research/{matching,brief,persistResearch,extract,taxonomy}.ts`, `src/lib/talktrack.ts`, `src/lib/saved/corpus.json`, `tests/review-{evidence,classify,contacts-routes,briefs}.test.ts`, `tests/discovery-matching.test.ts`, `tests/company-brief.test.ts`, `tests/research-{extract,taxonomy}.test.ts` |
| **BE-2 identity, duplicates, review state, plumbing** | Identity I0–I9 and duplicates; the `revalidate.ts` orchestrator and the version setting; bootstrap, run and decision hooks; write paths (identity before upsert; the `findFacility` r3 silent merge becomes "ambiguous"); read models (facility cards and detail, evidence, routes, contacts, saved searches and run counts); campaigns held/mapped; queue needsReview; the review-decisions route. | `src/lib/review/{identity,duplicates,decisions,revalidate}.ts`, `src/app/api/review-decisions/**`, `src/lib/research/{discovery,company,orgset}.ts`, `src/lib/repo.ts`, `src/lib/read.ts`, `src/lib/batch/**`, `src/lib/campaigns/**`, `src/lib/calls/**`, `src/app/api/**` (except new UI-only routes), `tests/review-{identity,duplicates,revalidate,decisions}.test.ts`, the other `tests/{discovery,company,batch,calls,campaigns}-*.test.ts` |
| **UI-1 Research + Matches** | Spec §2 Research and East Bay Matches (U2 §2.1, §2.3): reference section, counts, history, match rows (facility → reason → route), the criteria disclosure, the kind help line, review group and "Removed by validation", hidden-selection handling, sticky bar spacing, no row-level click. | `src/components/research/{ResearchHome,BatchTable,batchRows,ResearchTools,ResearchLists,SavedSearchView,searchFilters,matchFields,labels,StateIcon,useRunPoll}.*`, `src/components/research/research.module.css`, `src/app/research/page.tsx`, `src/app/research/searches/**`, `tests/ui-research-{rows,filters,citations,lists}*.test.ts` |
| **UI-2 Brief + Facility** | Spec §2 Company Brief and Facility detail (U2 §2.2, §2.4): the call-prep panel first (site and territory, one sourced fact, key unknown, route and type, one opener, primary action), disclosures for the rest, DOM order equal to reading order, grouped excerpts, the review banner with rep actions. | `src/components/research/{BriefView,briefContent,Evidence}.*`, `src/components/research/brief.module.css` (new: move brief styles here and stop using the brief rules in `research.module.css`), `src/components/facility/**`, `src/app/research/briefs/**`, `src/app/facilities/**`, `tests/ui-research-brief*.test.ts`, `tests/ui-facility*.test.ts` |
| **UI-3 Visual system + daily workflow** | Globals (type scale, components, disabled, links, focus; `:root` is done), shell and nav text labels (U2 §1.1); spec §5: Campaigns, Calls, Handoffs, Pilot metrics, Settings (zone summary, edits and polygons on demand). | `src/app/globals.css` (not `:root`), `src/components/{ui,shell,calls,campaigns,handoff,settings}/**`, `src/app/{calls,campaigns,handoffs,metrics,settings}/**`, `tests/ui-{outcome,queue,handoff,campaigns,settings}*.test.ts` |

Shared-file rules:
- **Evidence.tsx** (UI-2) keeps its exported API backward-compatible; add optional props only.
- **`tests/ui-browser.test.ts`, `scripts/**` and the e2e scripts** belong to wave 2 (QA). Wave-1 owners list in their report every assertion they broke there.
- **`docs/ARCHITECTURE.md` and `SETUP.md`** are updated in wave 2.

## Wave 2 (after wave 1)

- **UI-4 Workflow operating guide**:
  - Spec §4. Keep a compact **Quick start**, then the **SDR operating guide** with the 8 chapters. Each chapter has a stable deep link (`/workflow#read-a-brief` and so on), an accessible disclosure, *When to use it*, numbered steps naming the exact controls, a worked decision, and *What success looks like*.
  - The first step adapts to a fresh or completed batch.
  - Add contextual help links on Briefs ("How to read this brief"), Matches and Calls that return the rep to the same place (`?from=` plus `history.back` fallback).
  - Use the real labels from wave 1.
- **QA**:
  - Update `ui-browser.test.ts`, `scripts/e2e-ui.mjs`, `scripts/e2e-api.mjs` and `scripts/screens.mjs` for the new UI.
  - Add acceptance scripts:
    - visual: `scripts/acceptance/capture.mjs` AFTER at 3 sizes, compared with BEFORE, with assertions;
    - data: every credibility fixture, saved and new-shaped input, counts against distinct facilities, decisions surviving reloads;
    - research-to-call;
    - SOP: brief → chapter → back; fresh and completed workspaces.

## Acceptance

Spec §6 points 1–4 are the bar:
- **Snack fixture:** the first eligible facility is visible without scrolling at 390×844, 855×643 and 1440×900.
- **Mary's brief:** the first view shows the site, the main unknown, the route and the opener, or a labeled shortcut to them.
- **Matches with nothing eligible:** a useful first-screen message.
- **Everything verified** at real browser entry points on disposable databases. The real workspace is never mutated by tests.
