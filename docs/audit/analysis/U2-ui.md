# U2 — UI map and layout plan

Scope: Formic SDR Workbench at `c:/Users/zuyua/Formic/sdr_tool` (Next 16.4.6 App Router, React 19, CSS modules, SQLite).
Inputs: `docs/audit/Formic_SDR_Claude_Code_System_Prompt.md` (spec), `docs/audit/Formic_SDR_Workbench_Audit.md` (observations), `docs/ARCHITECTURE.md`, `SETUP.md`, `DESIGN.md`, every file under `src/app/**/page.tsx`, `src/components/**`, `src/app/globals.css`, `src/lib/api-types.ts`, `src/lib/types.ts`, all `tests/ui-*.test.ts`, `tests/workflow-copy.test.ts`, `tests/brand-logo.test.ts`, `tests/browser-harness.ts`, `scripts/e2e-ui.mjs`, `scripts/screens.mjs`, `scripts/e2e-api.mjs`. The real-workspace snapshot (`scratchpad/realdb/snapshot.sqlite`) was read read-only for grounding. Nothing under `src/` or `data/` was modified; no build/dev/git was run.

This is a plan, not an implementation. Where the plan needs data the API does not return yet, section 6 lists the additive field and a UI fallback.

---

## 0. Findings that shape the whole plan

1. **Reading order ≠ DOM order on the brief.** `BriefView.tsx` puts sections into two `.col` divs and sets `style={{ order }}`; below 960 px `.col { display: contents }` and CSS `order` re-sorts them visually to 1-2-3-…-9 while DOM/tab order stays 1,4,5,7,8 then 2,3,6,9 (`research.module.css` L451–460). This violates the spec's "DOM order = reading order" at 855 and 390. The plan removes `order` and writes sections in reading order.
2. **"Key unknown" is nested inside "Strongest evidence" (order 7)**. That explains the audit's 2,597 px / 4,153 px measurements. It moves into the first-screen call-prep panel.
3. **Matches page puts "From the brief" (13 bullets on the snack search in the real DB) before filters.** It moves inside the existing "Match criteria" `<details>`.
4. **Whole-row click navigates** (`ResultRow` `onRowClick` → `router.push`). The checkbox `<label>` cell and the name link are already separate targets. Once the row has a Details toggle, a row-level click makes "open" ambiguous. The plan removes it.
5. **Sticky selection bar** (`.selectionBar { position: sticky; bottom: 0 }`) reserves no space, so it can cover the last row and a focused checkbox (WCAG 2.2 SC 2.4.11). The plan reserves space and sets `scroll-padding-bottom`.
6. **`fmtShortDate` drops the year** (`src/lib/client/format.ts` L10–15). On a "Saved"/"Published" chip, a 2022 Alameda city record reads "Sep 20", which looks current. The audit's Firebrand date complaint comes from this. Source chips need the year whenever it isn't the current year.
7. **Labels for the same concept differ by screen**, and are defined in eight places (see §3). One example: territory reads "Territory unverified" in research but "Territory ?" in `FacilityBriefPanel.tsx`.
8. **The current tokens fail two checks in the new palette:** input/checkbox borders (`--divider-strong #B9BFBB`, 1.87:1 on white, below the SC 1.4.11 minimum) and disabled states built with `opacity: .5` (2.43:1 for the primary button). See §1.4.
9. **No lint command exists** (§5). `npm run typecheck` is the only static check.

---

## 1. Foundations: shell, tokens, breakpoints, contrast

### 1.1 Shell / navigation — `src/components/shell/AppHeader.tsx`, `src/app/layout.tsx`, `.app-header…` in `globals.css`

**Current structure (DOM order).** Skip link "Skip to content" (`.sr-only.skip-link`, visible on focus) → `<header class="app-header">` sticky 56 px, white → brand link (`Logo` + "SDR Workbench", `aria-label="SDR Workbench home"`, → `/calls`) → `<nav aria-label="Primary">` tabs Calls / Research / Campaigns / Workflow (icon + text, `aria-current="page"`, 3 px charcoal underline; Research is also active on `/facilities/*`) → `<nav aria-label="Utilities">`: Handoffs, Pilot metrics, Settings as **icon-only** ghost buttons (`aria-label` + `title`) → `<details class="header-more">` "More" menu (icon-only summary, `aria-label="More: handoffs, metrics, settings"`, shown ≤720 px; closes on route change and Escape) → `<div id="main">`.
Breakpoint: one, at `max-width: 720px` (brand text hidden, tab icons hidden, utilities → More).

**Spec asks.** Make every utility destination discoverable by text and keyboard. At the audit's original width (≈855) the utilities were icon-only.

**Plan.**
| Width | Brand | Primary tabs | Utilities |
|---|---|---|---|
| ≥1100 (1440 target) | mark + "SDR Workbench" | icon + text | **icon + visible text** links "Handoffs", "Pilot metrics", "Settings" (no `aria-label` override, so the accessible name equals the visible text) |
| 721–1099 (855 target) | mark + text | icon + text | collapse into **"More"** disclosure with the visible word "More" + chevron; menu items icon + text |
| ≤720 (390 target) | mark only; ≤480 hide the brand link (it duplicates the Calls tab) | text only | "More" with visible text (keep `aria-label` starting "More", or no `aria-label`, so `scripts/e2e-ui.mjs` L245 still matches) |

* Header stays a white surface (`--surface`) with a bottom `--divider` on the new `#F8F7F4` page. `viewport.themeColor` stays `#FFFFFF`.
* Keep `<details>`: Chromium exposes its expanded state on `summary`. Keep the Escape/route-change close. Add `aria-current="page"` styling inside the menu (it exists today).
* Active tab underline `#242321` (14.66:1 on page).
* No other change. The skip link remains the first Tab stop (`ui-browser.test.ts` "skip link" test).

### 1.2 Tokens / globals — `src/app/globals.css` (+ CSS modules)

Current `:root`: `--bg #fff`, `--surface #fff`, `--surface-2 #f6f5f2`, `--surface-3 #eeece7`, `--text #202623`, `--text-2 #4d5551`, `--text-3 #5f6763`, `--divider #d9ddda`, `--divider-strong #b9bfbb`, `--accent #ff681d` (charcoal lettering), `--accent-hover #ff7d3a`, `--accent-press #f0570c`, `--accent-ink #202623`, `--accent-soft #fff1e8`, `--focus #202623`; status tones `--ok/--warn/--bad/--info` + `-bg`; body 15 px / 1.45; h1 22, h2 18, h3 15; `.small` 13 px, `.xsmall` 12 px; `.section-title` 12 px uppercase `--text-3`; `.btn:disabled { opacity: .5 }`. Hard-coded colors live in `calls.module.css` (#fff, #343c38), `campaigns.module.css` (#fff, rgba white) and `globals.css` (#343c38, #ffc6a8). `--accent` is referenced only in `globals.css` and twice in `research.module.css` (`.tone_accent` → `--accent-press`, `.resultRow[data-selected]` → `--accent-soft`).

**Proposed token set** (edit `:root` only; components keep the variable names, which is why most modules need no change):

| Token | Current | Proposed | Role |
|---|---|---|---|
| `--bg` | #FFFFFF | **#F8F7F4** | page |
| `--surface` | #FFFFFF | #FFFFFF | work surfaces (panels, rows, inputs, header) |
| `--surface-2` | #F6F5F2 | **#F1EEE9** | hover / quiet fill on white (old value is indistinguishable from the new page) |
| `--surface-3` | #EEECE7 | **#E9E5DF** | pressed quiet fill |
| `--ref-bg` (new) | — | **#FFF3E8** | Reference companies section, brief call-prep panel |
| `--ref-border` (new) | — | **#E8D5C5** | border of tinted sections (decorative) |
| `--ref-hover` (new) | — | **#FBE8D8** | row hover inside the tint |
| `--select-bg` (new) | (`--accent-soft`) | **#F3ECE4** + 3 px `--accent` left bar | selected result row (keeps the reference tint unambiguous) |
| `--text` | #202623 | **#242321** | primary text, focus ring, pressed chips |
| `--text-2` | #4D5551 | **#58534F** | secondary/metadata |
| `--text-3` | #5F6763 | **#6E6862** (restricted) | placeholder, disabled text, "?" marks only; never on fills darker than #ECE8E3 |
| `--divider` | #D9DDDA | **#E4DFD8** | row separators (decorative) |
| `--divider-strong` → `--border-control` | #B9BFBB | **#8A827B** | input, select, checkbox, chip and secondary-button boundaries (≥3:1) |
| `--accent` | #FF681D | **#963C0D** | primary button fill, actionable links |
| `--accent-hover` | #FF7D3A | **#7C310A** | primary hover, link hover |
| `--accent-press` | #F0570C | **#652808** | primary pressed |
| `--accent-ink` | #202623 | **#FFFFFF** | lettering on primary |
| `--accent-soft` | #FFF1E8 | alias of `--ref-bg` | `pill-accent` ("Pick a site"); its `#ffc6a8` border → `--ref-border` |
| `--link` / `--link-hover` (new) | inherit | #963C0D / #7C310A, **always underlined** inside text (§1.4 row L1) | |
| `--focus` | #202623 | #242321; `--focus-on-fill` (new) #FFFFFF | 2 px outline, 2 px offset; inset rings on filled controls use white |
| `--disabled-bg/-text/-border` (new) | opacity .5 | #ECE8E3 / #6E6862 / #B5ADA5 | replace `opacity:.5` on `.btn:disabled` |
| status tones | unchanged | unchanged (all pass on new surfaces, §1.4) | |

`.tone_accent` → `var(--accent)`. `.btn-dark` hover `#343c38` → `#3A3835`. Keep `.btn-dark` for secondary dark actions, but the plan below moves research-tool submit buttons to plain `.btn`, so each view has a single orange action.

**Type and space** (Inter Variable stays):
* `html, body { font-size: 16px; line-height: 1.5 }` (from 15 / 1.45). `.small` → **14 px** (metadata), `.xsmall` 12 px only inside pills.
* `h1` 24 px (page title), `h2` **20 px** (section title), `h3` 18 px (sub-section), `h4` 16 px semibold.
* Replace `.section-title` and `.sec > h2` (12 px uppercase) with sentence-case `h2`/`h3`. Table column headers stay small caps at 13 px `--text-2`.
* New `--space-task: 32px` (24 px at ≤720) between tasks/sections, `--space-panel: 16px` (20 px at ≥1100) inside panels, `--space-row: 12px`. `.prose { max-width: 70ch }` on every paragraph of narrative text (brief facts, unknowns, openers, SOP steps).
* Many modules hard-code 13 / 13.5 / 14.5 px. Normalize them to 14 / 16 during the edit; `ui-research-layout.test.ts` checks only positions and scroll, not sizes.

### 1.3 Breakpoints

Current: header 720; research rows 720; tools 860; brief grid 960; results 900; facility head 860, grid 960; calls `MOBILE_QUERY (max-width: 767px)` + grid widen at 1024, `briefCol` already a container (`container-type: inline-size`). There are too many cutoffs and none was chosen for 855.

Plan: three named tiers plus **container queries** for list rows, so a row lays out by the width it actually gets:

| Tier | Viewport | Use |
|---|---|---|
| Wide | ≥1100 (QA at 1440×900) | `app-main` max 1440 px; side-by-side where it separates decisions (facility identity + Reach panel; research tools 2-up; calls 360 px queue + brief) |
| Side panel | 721–1099 (QA at **855×643**: content ≈ 823 px, first screen ≈ 587 px under the header) | single reading column for brief/facility; results as aligned columns only if the results container is ≥ 760 px (`@container results (min-width: 760px)`); calls keep 300 px queue + brief (existing) |
| Phone | ≤720 (QA at 390×844) | everything stacks; result row = 3 short lines; selection bar compact |

Calls keep `MOBILE_QUERY 767px`; it is JS-coupled (`useMediaQuery`) and covered by `ui-browser.test.ts`. Don't move it.

### 1.4 Contrast (WCAG 2.2, computed with the relative-luminance formula)

Text needs ≥4.5:1 (all body/meta text is <18.66 px bold or <24 px). Non-text UI and focus indicators need ≥3:1.

| # | Pair | FG | BG | Ratio | Need | Result |
|---|---|---|---|---|---|---|
| T1 | Primary text on white / page / tint | #242321 | #FFFFFF / #F8F7F4 / #FFF3E8 | 15.70 / 14.66 / 14.38 | 4.5 | PASS |
| T2 | Primary text on row hover / tint hover / selected row / pressed quiet | #242321 | #F1EEE9 / #FBE8D8 / #F3ECE4 / #E9E5DF | 13.57 / 13.19 / 13.41 / 12.52 | 4.5 | PASS |
| T3 | Secondary on white / page / tint | #58534F | … | 7.59 / 7.09 / 6.96 | 4.5 | PASS |
| T4 | Secondary on row hover / tint hover / selected / disabled bg | #58534F | #F1EEE9 / #FBE8D8 / #F3ECE4 / #ECE8E3 | 6.56 / 6.38 / 6.48 / 6.23 | 4.5 | PASS |
| T5 | Tertiary (restricted) on white / page / tint / hover / selected / tint hover / disabled bg | #6E6862 | … | 5.50 / 5.13 / 5.04 / 4.75 / 4.69 / 4.62 / **4.51** | 4.5 | PASS (no headroom on #ECE8E3; never on darker fills or under opacity) |
| A1 | White on primary / hover / pressed | #FFFFFF | #963C0D / #7C310A / #652808 | 7.12 / 9.13 / 11.29 | 4.5 | PASS |
| A2 | Primary fill boundary vs white / page / tint | #963C0D | … | 7.12 / 6.65 / 6.52 | 3 | PASS |
| L0 | Link (#963C0D) as text on white / page / tint / hover / tint hover / selected / disabled bg | #963C0D | … | 7.12 / 6.65 / 6.52 / 6.15 / 5.98 / 6.08 / 5.84 | 4.5 | PASS |
| L0h | Link hover on same | #7C310A | … | 9.13 / 8.52 / 8.36 / 7.89 / 7.67 / 7.79 | 4.5 | PASS |
| **L1** | **Link vs adjacent body text** (SC 1.4.1 if color is the only cue) | #963C0D | #242321 | **2.21** | 3 | **FAIL** → *passing alternative:* inline links are always underlined (1 px, 2 px offset; 2 px on hover). No hue meets both 3:1 vs #242321 and 4.5:1 vs the backgrounds, so the underline is required. |
| **L2** | **Link vs secondary meta text** | #963C0D | #58534F | **1.07** | 3 | **FAIL** → same fix: links in meta lines (source chips, "Ref:", "Also in:") stay underlined, which `a.claimSource` does today. |
| F1 | Focus ring (outside, 2 px offset) vs white / page / tint / hover / tint hover / selected | #242321 | … | 15.70 / 14.66 / 14.38 / 13.57 / 13.19 / 13.41 | 3 | PASS |
| **F2** | **Charcoal ring drawn inset on a primary fill** | #242321 | #963C0D | **2.21** | 3 | **FAIL** → *passing alternative:* keep `outline-offset: 2px` (ring sits on page: 14.66) or use `--focus-on-fill` white inset (7.12). The campaign view toggle already uses a white inset ring on its charcoal pressed state (15.70; pinned by `ui-browser.test.ts`). |
| F3 | White inset ring on charcoal pressed chip/toggle | #FFFFFF | #242321 | 15.70 | 3 | PASS |
| C1 | Pressed chip / seg text | #FFFFFF | #242321 | 15.70 | 4.5 | PASS |
| **D1** | **Current disabled primary (`opacity:.5` on page)** | ≈#FCFBFA | ≈#C79A81 | **2.43** | 4.5* | **FAIL** → *passing alternative:* D3 |
| **D2** | **Current disabled secondary (`opacity:.5`)** | ≈#8E8D8B | ≈#FCFBFA | **3.21** | 4.5* | **FAIL** → *passing alternative:* D3 |
| D3 | Proposed disabled: text on disabled bg / on white / page / tint | #6E6862 | #ECE8E3 / #FFF / #F8F7F4 / #FFF3E8 | 4.51 / 5.50 / 5.13 / 5.04 | 4.5 | PASS |
| D4 | Disabled border / disabled bg vs page | #B5ADA5 / #ECE8E3 | #F8F7F4 | 2.07 / 1.14 | (exempt) | Inactive components are exempt (SC 1.4.3/1.4.11). The label stays readable (D3), and each disabled action gets a visible reason line, e.g. "Select facilities to add". |
| **B1** | **Current control border** (inputs, checkbox, chips) | #B9BFBB | #FFFFFF | **1.87** | 3 | **FAIL** → *passing alternative:* `--border-control #8A827B`: 3.78 white / 3.53 page / 3.46 tint / 3.26 hover / 3.22 selected. Checkboxes keep `accent-color: var(--text)`. |
| B2 | Tint border vs tint / page / white | #E8D5C5 | … | 1.30 / 1.33 / 1.42 | (decorative) | OK only as decoration. The heading and background identify the section, so the border carries no meaning. Controls inside the tint keep their own B1/A2 boundaries. |
| B3 | Row separators | #E4DFD8 | #FFFFFF | 1.33 | (decorative) | OK |
| S1 | Selected row fill vs white | #F3ECE4 | #FFFFFF | 1.17 | — | Color alone. *Must pair with* the checked checkbox (announced) and a 3 px `#963C0D` left bar (6.08 vs #F3ECE4). |
| S2 | Hover fill vs white | #F1EEE9 | #FFFFFF | 1.16 | — | Hover only; not information |
| S3 | Primary vs primary-hover | #963C0D | #7C310A | 1.28 | — | Hover only; add underline on link-buttons |
| P1 | Status text on its own pill bg: ok / warn / bad / info / neutral | #17663F / #7A4F00 / #A3231A / #22507A / #58534F | #E8F4ED / #FFF4D6 / #FDECEA / #E9F0F7 / #F0EFEB | 6.18 / 6.51 / 6.53 / 7.32 / 6.60 | 4.5 | PASS |
| P2 | Status tone text/icon on white / page / tint | ok, warn, bad, info, neutral | … | ok 6.98/6.51/6.39 · warn 7.13/6.65/6.53 · bad 7.47/6.97/6.84 · info 8.41/7.85/7.71 · neutral 7.59/7.09/6.96 | 4.5 | PASS |
| P3 | Status text on hover / selected | warn #7A4F00 on #F1EEE9 · bad #A3231A on #F1EEE9 · ok #17663F on #F3ECE4 | | 6.16 · 6.45 · 5.96 | 4.5 | PASS |
| P4 | `pill-accent` ("Pick a site") | #242321 | #FFF3E8 | 14.38 | 4.5 | PASS |
| P5 | Proposed "Historical (YYYY)" pill (alternative: outline pill using T3/B1) | #5C4A1E | #F4EEDF | 7.39 | 4.5 | PASS |
| P6 | Toast / white on charcoal | #FFFFFF | #242321 | 15.70 | 4.5 | PASS |
| X1 | (for reference) old primary boundary #FF681D vs white | | | 2.90 | 3 | was FAIL; fixed by A2 |

\* WCAG exempts inactive controls from 1.4.3. The spec asks for "actual contrast in every … disabled state", so D1/D2 are reported and replaced.

---

## 2. Screen-by-screen map and plan

Notation: **Data** lists `api-types.ts` types and routes. **Plan** is component-level. "Fold" means move into a `<details>`/disclosure whose summary carries the full label and a count.

### 2.1 Research — `/research`

**Files.** `src/app/research/page.tsx` → `ResearchHome.tsx`; `BatchTable.tsx` (`StateCell`), `batchRows.ts` (pure view model), `labels.ts`, `liveResearch.ts`, `ResearchTools.tsx` (`ResearchCompanyTool`, `DiscoverTool`, `RunOutcome`), `ResearchLists.tsx` (`SavedSearchLists`, `BriefList`), `StateIcon.tsx`, `useRunPoll.ts`, `research.module.css`.

**Current section order (DOM = visual).**
1. `h1` Research
2. Action bar: one orange action from `primaryAction()` ("Run first research batch" / "Pick a site · X" / "Retry X brief|matches" / "Run pending research"), "Running · n of 6", the setup link "Live research: Setup needed — …" (→ `/settings`), and a "Fixture search" pill. When there is nothing to do it collapses to a spacer.
3. sr-only live region with progress.
4. Error notices.
5. `BatchTable`: `<table>` with an sr-only caption "First research batch"; columns Reference company | Company brief | East Bay matches. Each row: a `.slot` number box, company name and place, and a `StateCell` per cell (icon + label + detail, link with `aria-label` override, "Why" `<details>` for reasons, Retry button, saved/partial link). Stacked ≤720.
6. `.secondary` grid: "Research a company" (name/domain → POST `/api/research`, polls the run, routes to the brief) and "Find similar plants" (text + reference brief select → POST `/api/discover`, routes to the saved search). `btn-dark` submits.
7. "Saved searches" list (count, status pill, provenance badge).
8. "Saved East Bay public records" list (demo) with an outline "Saved demo records" pill.
9. "Briefs" list.

**Data.** GET `/api/workspace` → `WorkspaceView` {providers, batch: `BatchView`, counts, freshWorkspace}; GET `/api/batch` (2 s poll while active); POST `/api/batch/launch`; POST `/api/runs/[id]/retry` → `RunView`; GET `/api/briefs` → `BriefSummary[]`; GET `/api/searches` → `SavedSearchSummary[]`; GET `/api/settings/providers` → `ProviderStatus` (re-read when a run settles); POST `/api/research` / `/api/discover` → `StartedRun`; GET `/api/runs/[id]` → `RunDetail` (useRunPoll).

**Spec asks.** Make "Reference companies" the first, lightly orange section. Keep one row per company with city, **Open brief**, and **View N matches**. Add one line explaining how an out-of-territory reference seeds local searches. Once eligibility is computed, show eligible and review counts separately. Put named research and similar-plant search below, then compact, expandable history. Preserve pending/completed/failed/empty/saved states and links. Keep the territory configurable.

**Plan (new DOM order).**
1. `h1` Research + action bar: unchanged logic. The orange button now uses `#963C0D` with white text. The setup link keeps its exact text (pinned).
2. **`<section class="refSection" aria-labelledby="ref-h">`** (`--ref-bg`, 1 px `--ref-border`, radius 6, padding 20/16):
   * `h2#ref-h` "Reference companies" (20 px).
   * `p.prose` (14 px `--text-2`): "Each reference company's brief seeds a search for similar plants in **{territory name}**. A reference can sit outside the territory." Territory name comes from `SavedSearchSummary.territoryName` of the batch searches, falling back to "the configured territory". It is never hard-coded, so editing it in Settings stays meaningful.
   * `BatchTable` stays a `<table>` (correct semantics for a three-way comparison); the caption stays sr-only. **Drop the `.slot` number boxes** (decorative). Row header cell: company name (16 px / 650, the strongest text) with the city on the next line (14 px `--text-2`).
   * `StateCell`: when `cell.href` exists, the **visible link text becomes an action** and the state becomes the detail. Add `actionLabel` to `CellState` (in `batchRows.ts`) and leave `label` meaning the *state*, so the pure tests keep passing:
     * brief succeeded → link "**Open brief**", detail "Live research · Nov 19" / "Saved public record · Nov 18" / "Gaps".
     * matches succeeded → link "**View 5 matches**". When `eligibleCount`/`reviewCount` exist: "**View 3 matches**" + a second line "2 need review". A zero count stays the text "0 matches" with a link "Open search" (the empty state explains what was searched).
     * Pending / Setup needed / Retry / Blocked / Waiting / Saved / "N matches so far": unchanged labels and links.
   * Replace the `aria-label` override on the cell link with visible text plus an sr-only suffix ("Open brief<span class=sr-only> for Mary's Gone Crackers</span>"). This satisfies SC 2.5.3 (label in name).
   * Row hover inside the tint: `--ref-hover`.
3. **White tools** (`.secondary`, 2-up ≥1100, stacked below): "Research a company" and "Find similar plants" (gets `id="find-similar"` so the matches page's zero-result link can deep-link to it). Both submit buttons become `.btn` (secondary) so the batch/row action stays the only orange one. All behaviors (polling, Retry, "Open saved result", setup line) are unchanged. Gap above: `--space-task`.
4. **Research history** (`<section aria-labelledby="history-h">`, `h2` "Research history", quiet): three `<details>` disclosures, collapsed by default once the batch has launched and open in a fresh workspace with no batch:
   * "Saved searches (N)", "Briefs (N)", "Saved public records (N)". Rows keep `.listRow`. The "Saved demo records" pill becomes the provenance label "Saved public record" (vocabulary §3).
   * Lists still render inside the closed `<details>`, so every `href` stays in the DOM.
5. States preserved: Running/Queued spinners, Retry per run, Setup needed → `/settings`, saved and partial links, "0 matches" only for a succeeded run (`matchesCell` logic untouched).

**Breakpoints.**
* 1440: table at 34% / 33% / 33%, tools 2-up.
* 855: table rows unchanged (fits at 823 px), tools stacked.
* 390: existing stacked-row CSS kept inside the tint. The name and city span both columns, then the two cells side by side, each with its uppercase cell label (11.5 → 13 px).

### 2.2 Company Brief — `/research/briefs/[id]`

**Files.** `src/app/research/briefs/[id]/page.tsx` → `BriefView` (fetch) → `BriefBody` (presentational; rendered by tests); `SitePicker`, `BestRoute`, `RunInfo` (same file); `Evidence.tsx` (`CitedLine`, `ClaimSource`, `EvidenceList`); `briefContent.ts` (`normalizeBriefContent`, `showAskLine`, `showSiteTypeRow`); `matchFields.ts` (`addressEvidence`, `resultCountText`); `labels.ts`; `AddToCampaign` (UI-A).

**Current section order.** Back link "Research" → header (`h1` org name, headline, meta row: site link / "Site ?", `territoryLabel`, `ProvenanceBadge`, status pill, setup pill or run status, Retry) → error → `SitePicker` (needs_site_selection) → grid. DOM col 1: At this address (1), Companies (4), Worth discussing (5: tags, work steps, open questions), Strongest evidence + Key unknown (7), Peers (8). DOM col 2: Who knows the work (2: roles, contacts + evidence badges, `BestRoute`, email fallback, next step, `AddToCampaign`, campaigns), What to say (3: switchboard, operator, follow-ups, Ask, voicemail), Formic knowledge (6), East Bay matches (9: derived searches). Then `<details>` "Sources (N)" (`EvidenceList`) → `<details>` "Run" (mode, provider, attempts, queries; lazy GET `/api/runs/[id]`). Every section is a bordered `.sec` with a 12 px uppercase `h2`; call sections get a charcoal top bar.

**Data.** GET `/api/briefs/[id]` → `BriefView` (= `BriefSummary` + `content: BriefContent` + `candidates: FacilityCard[]` + `evidence: EvidenceView[]` + `run: RunView` + `derivedSearches[]`); GET `/api/settings/providers`; GET `/api/facilities/[facilityId]` → `FacilityDetail` (best-route phone, campaigns); POST `/api/briefs/[id]/select-site`; POST `/api/runs/[id]/retry`; GET `/api/runs/[id]`; AddToCampaign (GET/POST `/api/campaigns`, POST `/api/campaigns/[id]/members`).

Real-data check (snapshot): Mary's brief has a direct line "(289) 925-8633 · Dan Robinson", `keyUnknown` "Packaging step unconfirmed…", and 16 tags of which 14 are hypotheses. World Pantry has `facilityType` unconfirmed, a corporate office route, and a Union City returns address in `strongestEvidence`. True Story uses a facility switchboard from 2019.

**Spec asks.** The first screen leads with site and territory, one sourced fact about physical operations, the most important unknown, the best role/route and route type, and a single usable opener. For an out-of-territory reference with results, make **View East Bay matches** obvious and keep **Add to campaign** available. For an unresolved site, the next step is qualification or verification. Everything else (scripts, alternate contacts, ownership, work steps, Formic comparisons, evidence, run details) goes into expandable sections. Preserve claim-to-source links, historical qualifiers and the distinct brand/operator/parent identities. Group repeated excerpts while keeping the original evidence. Add a "How to read this brief" link.

**Plan (single reading column, DOM = visual; remove the `.col` / `order` / `display: contents` mechanism).**
1. Back link "Research" (unchanged).
2. **Header**: `h1` org name. Meta line: "{city, state} · {territory label} · Reference company" + provenance ("Live research · Nov 19") + status/setup/Retry (unchanged logic, setup link text unchanged). Right side (wraps under on ≤720): link "**How to read this brief**" → `/workflow?from=/research/briefs/{id}#read-brief`. At ≤720 only, an in-page link "Go to opener" → `#say-this`; this is the spec's "clearly labeled shortcut".
3. `SitePicker` (unchanged) when `needs_site_selection`. Its "Use this site" buttons stay secondary.
4. **Call prep** — `<section id="call-prep" aria-labelledby="call-prep-h">` tinted `--ref-bg`/`--ref-border` (the spec allows this tint for the call-prep panel). `h2` "Call prep". A `<dl>` with five rows; the label column is 160 px at ≥721 and stacks above the value at ≤720:
   | Row (dt) | Value (dd) | Source |
   |---|---|---|
   | **Site** | facility link (→ `/facilities/{id}?from=brief:{briefId}`) or "Site unverified" · address · territory label, plus scope chip ("This site" / "Unverified") | address `ClaimSource` (existing `addressEvidence`) |
   | **What we know** | **one** sourced physical-operations fact: `site.whatHappensHere` when it is published and site-scoped, otherwise `strongestEvidence` (World Pantry: the Union City sentence, labeled "Company-wide"/"Unverified" as its scope says) | `CitedLine` sources (max 1 shown here), source chip with year when ≠ current year |
   | **Confirm on the call** | `keyUnknown` (fallback: first `openQuestions` item) | — |
   | **Contact route** | best route: route-type label (vocabulary §3), number (`BestRoute` existing lookup in `FacilityDetail.routes`), person or role, basis "Published Aug 2025" / "Rep-confirmed", local time ("Eastern time") from `facility.timezone`. Retired/not-callable states kept | route `sourceUrl` link |
   | **Say this** (`id="say-this"`) | **one** opener: `operatorOpener` when the best route is `direct_line` with a named contact, else `switchboardOpener`. For an unresolved site (`facilityType === "unconfirmed"` or `whatHappensHere.status === "hypothesis"`) the row label becomes "**Verify first**" and shows the verification question when the data provides one (§6 D5), else `nextStep` | — |
   Actions row (inside the panel, bottom): when `territoryStatus !== "inside"` and a derived search exists, show the **primary** link-button "**View East Bay matches**" (+ " · N" when counted) → first derived search, plus `AddToCampaign variant="secondary"` (restrictions unchanged). In-territory briefs: AddToCampaign stays primary. Unresolved site: the primary becomes "Verify the site" (→ facility contacts/route), and View matches turns secondary.
5. **Disclosures** (flat `<details>` rows separated by `--divider`, summary 16 px semibold with a count; in this order):
   1. "Scripts" — switchboard / operator openers (whichever wasn't shown), follow-ups (2), Ask line (`showAskLine` rule kept), voicemail.
   2. "Other contacts and roles (N)" — `targetRoles`, `contacts` with evidence badges. Malformed names (e.g. "Before Madhu Bangalore" in the real DB) are labeled "Needs review" once the data layer flags them (§6 D4).
   3. "Ownership: brand, operator, parent" — the existing `dl` (Brand / Operator / Parent, distinct) + `relationshipNotes` (`CitedLine`).
   4. "Work steps and open questions (N)" — tags (kind + value, "?" for unverified), `workSteps` with scope chips, `openQuestions`.
   5. "Formic comparisons (N)" — existing Formic knowledge block (Rep use only / Public deployment / To investigate pills unchanged).
   6. "Similar facilities (N)" — `peers` (keep `MATCH_KIND_LABEL` via vocabulary) + all `derivedSearches` links with counts (`resultCountText`; never "0 matches" for failed).
   7. "Evidence (N sources)" — **grouped** `EvidenceList`: one group per (source URL + normalized quote) showing the quote once with "Supports:" + the claims it backs (each claim keeps its status and scope chip) + the source/date. A "Show every evidence row (N)" toggle renders the original ungrouped list, so the original evidence stays available.
   8. "Run details" — existing `RunInfo`.
6. Width: the main column is max 880 px (≈70ch prose at 16 px) at ≥1100, left-aligned in `app-main`, with no second column.

**First-screen budget check.** At 855×643: header 56 + 20 + back 28 + h1 32 + meta 22 + gap 24 ≈ 182; panel ≈ 28 heading + 5 rows of 48–72 + 44 actions + 40 padding ≈ 380. The opener's last line lands at about 560 px, inside 587. At 390×844 the five stacked rows end around 750–800 px. Long Mary's data may push "Say this" just past 844, which is why the "Go to opener" shortcut exists.

### 2.3 East Bay Matches — `/research/searches/[id]`

**Files.** `src/app/research/searches/[id]/page.tsx` → `SavedSearchView.tsx` (`SavedSearchView`, exported `ResultRow`), `searchFilters.ts`, `matchFields.ts`, `labels.ts`, `Evidence.tsx` (`ClaimLine`), `AddToCampaign`. State in `sessionStorage['sdr:search:{id}'] = {filters, selected, last}`.

**Current section order.** Back "Research" → header (`h1` name, quoted query minus the "· from brief" tail, meta row: big count, territory, "Brief: X" link, status pill, provenance, spinner, Retry) → **"From the brief" bullet list** → `<details>` "Match criteria" (Looking for, Products, Work steps, Site types, Excluded, Zones, Queries) → setup/failed/blocked notices → empty block, *or* filter bar (search input; chip groups Match kind / Phone route / Process; Clear) → results head (5 visual columns: ☐ | Facility · n | What happens there · why it matches | Call | Match · source) → `div[role=list]` of `ResultRow` (`div[role=listitem]`, row click opens the facility) → "No matches for these filters" + Clear → sticky `.selectionBar` region "Selection" ("N selected", AddToCampaign, Clear).
`ResultRow` cells: label checkbox; facility link + operator + address `ClaimLine` + type; what-happens `ClaimLine` + "sharedWorkflow — matchReason" + unconfirmed chips; "Ask for:", opening question, phone / "Needs a number" / "Do not contact", nextAction; match-kind pill, "Ref:" link, owner, provenance, "Also in:" links, campaign membership.

**Data.** GET `/api/searches/[id]` → `SavedSearchView` (= `SavedSearchSummary` + `criteria: DiscoveryCriteria` + `territory: TerritoryConfig` + `run: RunView` + `results: SearchResultView[]`). Each `SearchResultView` carries `facility: FacilityCard`, `matchKind`, `matchReason`, `sharedWorkflow`, `evidence[]`, `unconfirmed[]`, `nextAction`, `provenance`, `alsoIn[]`, `campaignIds[]`, `addressClaim`, `whatHappens`, `askFor`, `openingQuestion`. Also GET `/api/settings/providers`, POST `/api/runs/[id]/retry`, and AddToCampaign.

**Spec asks.** Title, territory, reference, counts, filters and results come first. "From the brief" folds into **Match criteria**. A collapsed row shows facility and city, one specific reason, and the route type or next action. Distinguish company peer from shared workflow and explain the terms once near the filter. The rep can expand evidence, exact address, opener and other saved-search memberships, or open the facility. Keep URL/back behavior and filters. Hidden selections are counted and reviewable before adding. Give a useful state when everything needs review or no verified peers match.

**Plan (DOM order).**
1. Back "Research".
2. **Header**: `h1` search name. One meta line: "📍 {territory}" · "Reference: {org} ({city})" → brief link · provenance/date · status/Retry (unchanged logic). **Counts line**: "3 eligible · 2 need review", or "5 matches" until eligibility exists (§6 D1). The `resultCountText` rules are kept for pending, partial and failed ("N saved matches", "N matches so far", no "0" unless succeeded).
3. **Match criteria** `<details>` placed right after the meta line, summary "Match criteria". Its body holds the quoted query (moved out of the header), the **"From the brief" facts** (each fact keeps its "(published, company-wide, source)" qualifier rendered as a scope chip when available), then the existing kv list.
4. Notices (setup/failed/blocked), unchanged.
5. **Filters** (`role="group" aria-label="Filters"`):
   * Search input, full width at ≤720.
   * **Match type** chips (Company peer N · Workflow comparison N · Product comparison N · Existing Formic customer N). Directly under it, the definitions shown once (`id="match-type-help"`, referenced by `aria-describedby` from the group): "**Company peer** — similar product and the requested work step. **Workflow comparison** — same work step, different product or customer. **Product comparison** — similar product; the work step isn't documented." Visible at ≥721; at ≤720 it sits in a `<details>` "What these mean". A link "How to evaluate matches" → `/workflow?from=…#evaluate-matches` sits beside it.
   * **Phone route** chips (Callable N · Needs a number N), unchanged.
   * **Review** chip "Needs review N" (only when > 0).
   * **Process** chips stay inline at ≥1100; at ≤1099 they fold into `<details>` "Process (N)" so twelve chips can't push the first result below the fold.
   * "Clear filters" ghost button (renamed from "Clear" to disambiguate it from the selection bar's Clear).
6. **Results**: a real `<ul aria-label="Matches">` of `<li>` rows; the container is `container-type: inline-size; container-name: results`.
   * **Collapsed row**, three content cells plus controls:
     1. **Facility** — `<label class=checkCell>` checkbox ("Select {name}", unchanged) + facility link (**the only open target**; `href=/facilities/{id}?from=search:{searchId}`), then city / zone on the next line (14 px).
     2. **Why it fits** — `sharedWorkflow` (bold) + one short clause (`shortReason`, §6 D2; fallback: the first sentence of `matchReason`, trimmed at the source-parenthetical) + match-type text label + scope chip when the supporting evidence is historical/company-wide ("Historical (2022)").
     3. **Route and next step** — route-type label + number, or "Needs a number" / "Do not contact" / "**Needs review** · reason", + "Ask for {role}" (short).
     4. **Details** button (`aria-expanded`, `aria-controls="row-{id}-details"`, visible text "Details", sr-only "for {name}").
   * **Details panel** (inside the same `<li>`, after the row line, `hidden` until expanded): exact address `ClaimLine` + source; what happens there `ClaimLine` + source; grouped evidence for this match (same grouping as the brief); unconfirmed chips (`role="group" aria-label="Unconfirmed"` kept); "Ask for" + opening question; operator (if distinct); provenance + reference brief link; "Also in" links; campaign membership; link "Open facility record".
   * **Remove the row-level `onClick` navigation.** Targets become the checkbox label cell (≥44×44 px at ≤720, ≥32 px wide at desktop), the facility name link, and the Details button. Each is independent.
   * Layout: `@container results (min-width: 760px)` → grid `40px minmax(0,1.1fr) minmax(0,1.6fr) minmax(0,1.1fr) auto` with a visual column header ("Facility · Why it fits · Route and next step"), whose labels are repeated as sr-only prefixes in each cell. Below 760 px each row is three short lines (name+city / why / route+Details).
   * `data-last` row marker kept (it marks the row the rep returned from).
   * **Needs review group**: rows whose review status is `needs_review` render after the eligible rows in `<details>` "Needs review (N)". Each shows the facility link, the review reason, and the source, with **no checkbox** (they are excluded from bulk add). The group is open by default when **all** results need review.
7. **Empty states** (one next action each):
   * Succeeded with 0: "0 matches" + `searchedSummary` + territory + link "Find similar plants" (→ `/research#find-similar`).
   * All results need review: "No verified peers yet — N results need review" + the group open below.
   * Filters hide all: "No matches for these filters" + "Clear filters". If selections are hidden, add "· K selected outside these filters".
   * Pending or failed: the existing "No results yet" + setup/Retry.
8. **Selection bar** (sticky bottom; rendered after the list so Tab flows list → bar):
   * "N selected"; when `hidden = selected − visibleSelected > 0`, "· **K outside these filters**".
   * "**Review selection**" button (`aria-expanded`) opens a region above the bar listing every selected facility (name, match type, "Remove") plus a "Show selected only" toggle.
   * `AddToCampaign` (dialog title "Add N facilities", N = total selected), "Clear selection".
   * After adding, a persistent inline status replaces the 6 s toast: "Added 3 to {campaign} · 1 already there · 1 held for review — **Open call queue**" (→ `/campaigns/{id}`).
   * No covering: a `ResizeObserver` sets `--selbar-h`; `main` gets `padding-bottom: var(--selbar-h)`, `html` gets `scroll-padding-bottom: calc(var(--selbar-h) + 16px)` while the bar is shown, and rows get `scroll-margin-bottom`. This satisfies SC 2.4.11.
   * Compact at ≤720: one line "N selected · Add to campaign · More (Review/Clear)".
9. URL/back: unchanged. The `sessionStorage` restore runs on mount, the facility link records `last`, and the facility Back button uses `router.back()`. Selections dropped because they left the result set keep the existing pruning effect.

**First-screen budget check.** 855×643: header 56 + 20 + back 28 + h1 32 + meta 22 + counts 22 + criteria 32 + filters ≈ 120 (two chip rows + one help line) ≈ 332, plus the column header 32, so the first facility name sits at ≈ 380 px (audit: 766). 390×844: ≈ 240 header block + search 44 + match type 40 + "What these mean" 32 + route 40 + criteria 32 ≈ 430, so the first name sits at ≈ 450 px (audit: 1,176).

### 2.4 Facility detail — `/facilities/[id]`

**Files.** `src/app/facilities/[id]/page.tsx` → `FacilityDetail.tsx`; `FacilityParts.tsx` (`DncControl`, `MatchReasons`, `HistoryTimeline`, `FollowUps`, `CrmBlock`, `FormicRefs`); `ContactsRoutes.tsx` (`RouteRow`, `ContactBlock`, form focus return); `ContactForm.tsx`; `EnrichPanel.tsx` (Apollo); `contactModel.ts`; `facility.module.css`.

**Current section order.** Back button (`router.back()` or `/research`) → header grid. Identity: `h1`, Operator / Brand / Parent `dl`, aliases, address + type + `EvidenceBadge`, territory pill, lead pill, Formic customer pill, provenance, website, tags. Aside "Reach": DNC pill, big phone, route type, label, source date, local time, AddToCampaign, campaigns. Then the main column (Contacts & routes, Match reasons with full `EvidenceList` per search, History, Follow-ups) and the side column (Territory dl: status/method/zone/evidence/point/checked; CRM + imported rows; Formic references; Briefs; Find people · Apollo; Do not contact control) → `<details>` "Evidence (N)".

**Data.** GET `/api/facilities/[id]` → `FacilityDetail` {`facility` (FacilityCard + website, timezone, lat/lng, `territory{status,method,zone,evidence,checkedAt}`, `facilityTypeStatus`, org ids, `parentName`, aliases, `dncReason`), `tags`, `contacts: ContactView[]`, `routes: RouteView[]`, `evidence`, `matchReasons: MatchReasonView[]`, `briefs`, `campaigns`, `history: ActivityView[]`, `followUps`, `crm`, `formicReferences`}; POST `/api/facilities/[id]/contacts`; PATCH `/api/routes/[id]`; POST `/api/organizations/[id]/dnc`; POST `/api/enrich/people-search`; `/api/enrich/person`; AddToCampaign.

Real data: Firebrand has 13 evidence rows (10 distinct quotes, one quote repeated 3×), 3 match contexts, and a footer number stored as `facility_switchboard` labeled "Company number (site footer)".

**Spec asks.** Surface territory zone, current route, CRM/DNC status, next action, and the match reason for the search the rep came from. Keep other match contexts, alternative contacts, corrections and evidence accessible. Group repeated evidence while keeping its relationship to each claim and search. Use the same labels as the brief and match row.

**Plan (DOM order).**
1. Back button: label "Back to {search name}" when `?from=search:{id}` resolves to a `matchReasons` entry (or "Back to {brief}" for `from=brief:`), else "Back". Still `router.back()`, so the filters and selection come back from `sessionStorage`. FacilityDetail gains `useSearchParams` and must be wrapped in `<Suspense>` (as `CampaignDetail` does).
2. **Header (identity + status where the rep acts)**: `h1` name. Line: "{city} · **In territory · Alameda Point**" (zone) · CRM ("Formic customer · {owner}" / "Prospect" / "CRM status unknown") · "**Do not contact**" pill when DNC · "**Needs review** · reason" when held (§6 D1).
3. **Reach panel** (white, right column ≥1100, below the header otherwise):
   * Current route (route type + number + basis "Published Nov 2026" / "Rep-confirmed Nov 19" + local time).
   * **Next action**, derived deterministically: DNC → "Do not contact — suppressed in every campaign"; needs review → "Review identity before calling"; open due follow-up → "Callback due {time zone}"; meeting booked → "Open handoff"; callable route → "Call the {route type} · ask for {role}"; otherwise "Find a number" + (Apollo configured ? "Find people below" : "Add one under Contacts & routes").
   * AddToCampaign (primary unless DNC or needs review) and campaigns membership.
4. **"Why it's on your list"**: the match context for `?from=search:` first (shared workflow, one-line reason, match type, scope chips, reference brief link, grouped evidence collapsed under "Evidence for this match (N)"). The other contexts go in `<details>` "Also matched in N other searches". Without `from`, the first context is shown and the rest are folded.
5. Contacts & routes (unchanged behavior: Add or correct contact, Retire/Restore, focus return). Route rows use the vocabulary route label + basis. Malformed names show "Needs review".
6. Follow-ups (if any), History (if any): unchanged.
7. `<details>` disclosures: "Territory basis" (method, evidence, point, checked date; the zone itself is already in the header), "Ownership and aliases", "Tags", "CRM record (rep use only)", "Formic references", "Briefs", "Find people · Apollo" (with the existing fallback copy when unconfigured), "Do not contact" control (also reachable from the header pill), "**Evidence (N sources)**" grouped by source+quote, each group listing "Supports: {claims}" and "Used in: {search names}", with a "Show every evidence row" toggle.
8. Breakpoints: 1440 identity + Reach 2-up; 855 and 390 stacked (Reach directly under the header).

### 2.5 Campaigns — `/campaigns`, `/campaigns/[id]`, `AddToCampaign`

**Files.** `CampaignList.tsx`, `CampaignDetail.tsx` (`?view=members`), `CampaignMembers.tsx`, `AddToCampaign.tsx`, `messages.ts` (`addedMessage`, `sortCampaigns`, `cleanCampaignName`, `lastActivityLabel`), `campaigns.module.css`.

**Current.** List: `h1` + inline create form ("Campaign name" + orange "New campaign") → empty state "No campaigns yet" + "Find facilities in Research" → `table` (Campaign | Members | Callable | Attempts | Last activity). Detail (calls view): `CallWorkbench` titled with the campaign, a back kicker, and a Calls/Members toggle (`role=group aria-label="Campaign view"`). Members view: back, title + toggle, "Add from Research", ordered member rows (move up/down, two-step remove). AddToCampaign: a trigger plus a non-modal `role=dialog` popover (existing campaigns with member counts, "New campaign" form "Create"), then a toast "Added N to X · M already in campaign · Open" (6 s).

**Data.** GET/POST `/api/campaigns` → `CampaignSummary[]` / `CampaignView`; GET `/api/campaigns/[id]` → `CampaignView` (members: `CampaignMemberView[]`); POST `/api/campaigns/[id]/members` → `AddMembersResponse {added, alreadyPresent, campaign}`; PATCH members.

**Spec asks.** Empty states offer one next action. After adding, show the actual added / already-present / held counts and a link to that campaign's call queue. Keep duplicate protection and restrictions.

**Plan.**
* List, empty: one primary action "Find facilities in Research". The create form moves into `<details>` "Create an empty campaign" (campaigns are normally created from Add to campaign).
* List, populated: the create form stays inline but secondary (`.btn`). Add a per-row link "Open call queue" (→ `/campaigns/{id}`).
* AddToCampaign result: `addedMessage` keeps its exact strings (pinned) and appends " · K held for review" only when `heldForReview > 0` (§6 D3). It renders as a persistent inline `role="status"` next to the trigger (brief/facility) or inside the selection bar (matches), with the link "**Open call queue**" → `/campaigns/{id}`, dismissible. This removes the 6 s timeout (SC 2.2.1). Calls keeps its own toasts.
* Members view and the Calls/Members toggle are unchanged (focus ring test pinned).

### 2.6 Calls — `/calls` (and campaign calls view)

**Files.** `src/app/calls/page.tsx` → `CallWorkbench.tsx` (URL state `?campaign=`, `?f=`; phone list → brief), `QueuePanel.tsx` (`BUCKET`, rows, Skipped/Done groups, `Excluded` "Not in the queue"), `FacilityBriefPanel.tsx` (call context, `OutcomeForm`, Sources/History disclosures), `OutcomeForm.tsx`, `outcome.ts`, `queue.ts` (`QUEUE_CHIPS` "All/Callbacks due/Referrals/New" with empty texts), `RowMenu.tsx`, `browser.ts`, `calls.module.css`.

**Current (populated) context order.** Back bar (phone) → name `h2` + pills (Demo/Fixture, Logged, Skipped, Formic customer) → meta (operator, place, local time, "Territory ?" / "In territory") → callback banner (due) → "Ask for"/"Contact" → number + **Call** (tel link, logs `/api/dial`, opens the form) + **Copy number**, route meta (route-type pill, label, "Source {date}", host link, provenance), fallback route → "Why" (`item.reason`) → "Say" (Opener / Follow-ups / Voicemail toggle) → "Last" (outcome · date (age) · campaign — note) → actions (Next call, **Log outcome**, Skip, Return to queue, Open brief, Facility) → OutcomeForm column → `<details>` Sources / History.
**Empty.** The queue column shows `EmptyState` with the chip's empty text ("Queue clear"…), and the brief column shows a second `EmptyState` "Queue clear" (or `emptyAction` + "Research"). The audit flags this duplication.

**Data.** POST `/api/queue/block` / GET `/api/queue?campaignId=` → `QueueView` {block, scope, items: `QueueItem[]`, current, excluded{futureCallbacks, needsContactRoute, closed, dnc, customers}, emptyAction}; skip/reorder/end routes; POST `/api/calls` → `SaveCallResponse`; POST `/api/dial`; GET `/api/campaigns`; GET `/api/facilities/[id]` (lazy, for Sources/History).

**Spec asks.** Empty states give one next action suited to the current filter. Distinguish an empty campaign from a cleared list. On a populated screen, keep route, opener, prior note and outcome action within easy reach. Preserve callback priority, time zones, referrals and corrections.

**Plan.**
* Context order: name/meta (+ the "Why" sentence as a meta line under the name) → callback banner → Ask for → number + Call/Copy + route meta → **Say** → **Last** (prior note) → actions (**Log outcome** primary when no form is open) → help link "How to log a call" (→ `/workflow?from=…#call-and-log`) in the links group. The Why sentence moves up and Say/Last sit directly before the action. At 1280×800 the opener's position is unchanged or higher (e2e "opener above the fold").
* Vocabulary: local "Territory ?" → "Territory unverified"; route-type pill and basis from §3 ("Source {date}" → "Published {date}" / "Rep-confirmed {date}"; `ProvenanceBadge` label per §3).
* Empty states (one action each), decided from `QueueView` + `CampaignSummary`:
  * No campaigns at all → "No campaigns yet" + **Find facilities in Research**.
  * Campaign in scope has 0 members → "This campaign has no facilities" + **Add from Research**.
  * Everything done or skipped in the block → "Queue clear for this block" + the next callback time from `excluded.futureCallbacks[0]` ("Next callback Thu 10:00 AM PT").
  * `emptyAction` (needs contact routes) → that text + **Open members** (`/campaigns/{id}?view=members`), or Research when unscoped.
  * Chip filter empty ("No callbacks due", etc.) → **Show all**.
  * Desktop renders the empty state **once**, in the brief column. The queue column shows only "Nothing to call" plus the "Not in the queue" details. Phone keeps it in the list (existing `showEmptyAction`).

### 2.7 Handoffs — `/handoffs`, `/handoffs/[id]`

**Files.** `HandoffList.tsx`, `HandoffEditor.tsx`, `HandoffStatus.tsx`, `fields.ts` (`HANDOFF_GROUPS`, `meetingLabel`, `accountSubline`), `handoff.module.css`.

**Current.** List: `h1` + "Export CSV" (a download link, or a **disabled button** when empty) → "No handoffs yet" → table (Facility + account line | Contact | Meeting | Rep | Status). Editor: back, `h1` + "Unsaved" status, toolbar (Save primary, Mark reviewed, Copy, Download CSV, Facility), five fieldset groups, an updated line, `<details>` "Copy text".

**Data.** GET `/api/handoffs` → `HandoffView[]`; GET/PATCH `/api/handoffs/[id]`; GET `/api/handoffs/csv`, `/api/handoffs/[id]/csv`.

**Spec asks.** Explain what creates the first handoff and offer a route to Calls. A populated handoff leads with the next commitment, contact, time and owner, with missing fields honestly labeled. Keep CSV.

**Plan.**
* Empty: "No handoffs yet. A handoff is drafted when you save **Meeting booked** on a call." + **Open Calls**. Hide "Export CSV" when there are none rather than showing a disabled button; if it is kept, add a visible reason "No handoffs to export".
* List: keep **facility as the first column** (pinned by `ui-browser.test.ts`) and add a "Next commitment" column (first line of `automationInterest`/`notes`). Blank fields read "Not recorded" (`--text-2`, not "—").
* Editor: a new **summary block** above the form, in a `<dl>`: Meeting (time + zone, via `meetingLabel`) · Contact (name, title, phone) · Owner (territory rep) · Next commitment. Missing → "Not recorded". The form groups follow unchanged; Copy and CSV behavior are unchanged.

### 2.8 Pilot metrics — `/metrics`

**Files.** `PilotMetrics.tsx`, `metricsFormat.ts` (`METRICS_RANGES`, `pct`, `fmtMinutes`, `metricsPath`), `metrics.module.css`.

**Current.** `h1` + range chips → "Calls" table (Completed attempts; Reached a person, Opened a next step, Named referrals, Agreed follow-ups, Meetings booked with count / of / rate; Dials opened "Dialer or copy; not attempts"; Research to first dial + samples) → "Outcomes" table. A fresh workspace shows two tables of zeros and dashes.

**Data.** GET `/api/metrics?from=&to=` → `MetricsView` (`Ratio {count, denominator, label}`).

**Plan.**
* Lead with three figures in a `<dl>`: **Completed attempts N**, **Reached a person N of M completed attempts (x%)**, **Opened a next step N of M (x%)**. Denominators are in words (from `Ratio.label`).
* A separate line: "Dials opened N — dialer or copy actions, not attempts".
* Empty range (`completedAttempts === 0`): "No completed attempts in this range. Numbers appear after you save an outcome in Calls." + **Open Calls**. The detailed tables move into `<details>` "Detailed tables" (open by default when data exists).
* Range chips are unchanged.

### 2.9 Settings — `/settings`

**Files.** `SettingsScreen.tsx` (anchor nav Providers / Territory / CRM import), `ProvidersPanel.tsx` (`ProvidersList`, rows `[data-provider]`), `TerritoryEditor.tsx` (`ZoneEditor`: name, id, ZIPs, Cities, Neighborhoods, **Polygon textarea always visible**, Notes; Add zone / Save territory (`btn-dark`) / status), `territoryForm.ts`, `CrmImport.tsx`, `importResolutions.ts`, `settings.module.css`.

**Data.** GET `/api/settings/providers` → `ProviderStatus`; GET/PUT `/api/settings/territory` → `TerritorySettings` / `TerritorySaveResult`; POST `/api/import/preview` → `ImportPreview`; POST `/api/import/[id]/commit`.

**Spec asks.** Concise provider status plus a summary of the four configured zones. Detailed edits and advanced polygon fields expand on demand. Keep optional-provider, territory-save and CRM-preview behavior.

**Plan.**
* Providers: one row per provider (name · value · state pill · one action line). Keep the error line and **keep the model note visible** ("Model in use: … ANTHROPIC_MODEL in .env.local overrides it."), because `ui-research-layout.test.ts` reads it via `innerText`. "Caller: Nick · callback …" is unchanged. `data-provider` attributes are kept.
* Territory: a summary table first: "{name}, {state}" · search places · zones (Zone | ZIPs (count + first three) | Neighborhoods | Polygon yes/no | **Edit {zone}** button `aria-expanded`). Editing expands that zone's `ZoneEditor` inline. Inside it, **"Advanced: polygon coordinates"** is a nested `<details>`, auto-opened when it has a value error. On a failed save, zones with errors auto-expand and focus moves to the first invalid field. "Edit territory details" expands name/state/places. The save bar shows while dirty; "Save territory" becomes `.btn-primary` as the one orange action here. Re-check count reporting is unchanged.
* CRM import: unchanged, under a sub-heading "Admin: CRM import" to match the SOP's admin subsection.

### 2.10 Workflow — `/workflow`

**Files.** `src/app/workflow/page.tsx` (static, `h1` "Workflow") → `WorkflowSteps.tsx` (`ol` of six `li#step-N`: `h2#step-N-title`, instruction with `<strong>` control names, "Open …" `btn btn-sm` links with `aria-describedby`, `StepPreview` `role="img"` inert illustration), `steps.ts` (`WORKFLOW_STEPS`, verbatim DESIGN.md copy), `Previews.tsx`, `samples.ts` (fictional data; opener from `buildTalkTrack`), `workflow.module.css`.

**Spec asks.** Keep the illustrated **Quick start** as a compact overview. Add a linked, task-based **SDR operating guide** with eight chapters, each with a stable deep link and an accessible disclosure, written after the UI so labels match. Add contextual links from Briefs, Matches and Calls that preserve the rep's place, and make step 1 state-aware.

**Plan.**
* Page (`page.tsx`): `h1` "Workflow" → `h2` "Quick start" → `WorkflowSteps` (unchanged component, so its tests stay valid) → `h2` "SDR operating guide" → a new `OperatingGuide.tsx`. The page becomes `dynamic = "force-dynamic"` and reads `batches.launched_at` server-side (like `src/app/page.tsx`). It passes an optional `batchLaunched` prop so step 1 can show an alternate instruction once briefs exist ("Open **Research** and choose **View N matches** beside a reference company"). Default render (no prop) = current DESIGN.md copy, which keeps `workflow-copy.test.ts` green.
* Guide chapters (stable ids = deep links). Each chapter is a `<section id aria-labelledby>` with `h3` > `<button aria-expanded aria-controls>` and a body using `hidden="until-found"` (find-in-page can open it). On load, if `location.hash` matches, expand, scroll (`scroll-margin-top: header + 12px`) and focus the heading button. Body = "When to use it", numbered steps with `<strong>` control labels, a decision/example, and "What success looks like":
  `#run-research` · `#read-brief` (World Pantry Newark worked example) · `#evaluate-matches` · `#facility-record` · `#build-campaign` · `#call-and-log` · `#referrals-callbacks` · `#metrics-setup` (with `#admin-setup` subsection).
* TOC under the guide heading: eight plain links (not `btn btn-sm`, to keep the Quick-start link count assertion valid).
* Return: `?from=` accepted only as a same-origin path (starts with `/`, not `//`, prefix whitelist `/research/`, `/facilities/`, `/calls`, `/campaigns/`). The opened chapter shows "Back to {page}" linking there. The matches page restores filters and selection from `sessionStorage`; the brief has no client state to lose.
* Shared labels: put control labels in one module (`src/components/research/vocabulary.ts` or `src/lib/ui-labels.ts`: "Open brief", "View N matches", "Add to campaign", "Open call queue", "Review selection", "Log outcome", "Save & next", "Call", "Copy number"). Both the UI and `OperatingGuide` import them, and a test asserts every bold label in the guide exists in the module.
* Illustrations in the guide (if any) must use `role="img"` **outside** `WorkflowSteps`, so the "six `role="img"`" assertion keeps counting only Quick-start previews.

---

## 3. Shared vocabulary (identical on brief, match row, facility and calls)

Rule: three **separate** dimensions. Never collapse them into one badge.
(a) **Provenance**: where the record came from.
(b) **Evidence scope**: what the evidence supports.
(c) **Readiness**: what the rep can do.
Each label sits beside the fact or action it qualifies. Statuses always pair an icon with the words.

| Dimension | Internal value | Label (exact) | Shown on | Today (label · defined in) | Change / note |
|---|---|---|---|---|---|
| Route type | `direct_line` | Direct business line | brief call prep, match row, facility Reach/contacts, calls | same · `ROUTE_TYPE_LABEL` (`src/lib/types.ts`) | keep (also used server-side in `brief.ts`, `facility.ts`, `read.ts`, pinned by server tests) |
| | `facility_switchboard` | Facility switchboard | same | same | keep. Use only when evidence ties the number to the site. Firebrand's footer number must be re-typed `corporate_office` by the data layer, not relabeled in the UI |
| | `corporate_office` | Corporate office | same | same | keep. Add scope chip "Company-wide" beside it in the UI |
| | `referral` | Referral | same | same | keep |
| | `email` | Email (fallback) | same | same | keep |
| | `web_form` | Web contact form | same | same | keep |
| Route basis | published / rep_confirmed / call_confirmed / import / apollo | Published {date} · Rep-confirmed {date} · Confirmed on call {date} · From CRM import · Apollo | beside every route | "Source · Nov 18" (facility, brief), "Source {date}" (calls) | unify to these; date per the date rule below |
| Evidence scope | site | This site | claim chips on brief, match row Details, facility | — (only in fact strings "(published, company-wide, …)") | new; needs `scope` (§6 D2) |
| | company | Company-wide | same | "stated company-wide … not confirmed at this site" text | new chip |
| | historical | Historical ({YYYY}) | same | none (2022 shown as "Sep 20") | new; year from `source.publishedAt` |
| | unverified | Unverified | same | "Unconfirmed ?" (`EvidenceBadge`, `ui/index.tsx`), "?" marks, sr "(unconfirmed)/(unverified)/unknown" | rename "Unconfirmed ?" → "Unverified"; keep the visible "?" for unknown values; sr text "(unverified)" everywhere |
| Evidence status | published / rep_confirmed / call_confirmed | Published · Rep-confirmed · Confirmed on call | evidence lists, source chip text | same · `EVIDENCE` in `ui/index.tsx` | keep, but render it inside the source chip ("Published · bakingbusiness.com · Aug 2025") instead of a separate badge beside every line |
| Provenance | live | Live research · {date} | brief header, match row, facility, history lists | "Live" · `PROVENANCE` (`ui/index.tsx`) | rename |
| | saved | Saved public record · {original date} | same | "Saved" / "Saved demo record" | rename (one label; `isDemo` no longer changes it) |
| | manual | Entered by rep | contacts/routes | "Entered" | rename |
| | call | Learned on a call | contacts/routes | "From call" | rename |
| | import | CRM import | facility CRM, routes | "Imported" | rename |
| | apollo | Apollo | contacts | same | keep |
| | fixture | Fixture (test data) | everywhere | "Fixture" | keep the word "Fixture" (tests use `toContain("Fixture")`) |
| Review status | needs_review | Needs review · {reason} | Research row second line ("2 need review"), match row (review group), facility header, campaign add result ("held for review") | — | new (§6 D1). No badge for eligible; absence = eligible |
| Match kind | company_peer | Company peer | filter chip, row, brief "Similar facilities", facility context | same · `MATCH_KIND_LABEL` (types.ts), `MATCH_KIND_SHORT` (labels.ts), `MATCH_KIND_CHIP` (searchFilters.ts) | one map |
| | workflow_comparison | Workflow comparison | same | same | keep |
| | product_comparison | Product comparison | same | — | **new MatchKind value** (no DB CHECK on `search_results.match_kind`; TS union + labels) |
| | existing_customer | Existing Formic customer | same | "Existing Formic customer" (types.ts) vs "Existing customer" (labels.ts, searchFilters.ts) | unify to "Existing Formic customer" (breaks `ui-research-filters.test.ts` L113) |
| | possible_introduction | Possible introduction | same | same | keep |
| Territory | inside | In territory · {zone} | brief call prep (for in-territory), match row city line, facility header, calls meta | "In territory" (labels.ts); facility shows zone separately | add zone when known |
| | outside | Outside territory | same | same | keep |
| | unverified | Territory unverified | same | "Territory unverified" (labels.ts) vs **"Territory ?"** (`FacilityBriefPanel.tsx` local map) | unify |
| Site type | `FACILITY_TYPE_LABEL` | Production plant · Co-packer · Distribution center · Fulfillment center · Brand office · Unconfirmed site | all | same (types.ts; also baked into stored brief sentences by `brief.ts`) | keep (stored text depends on it); pair "Unconfirmed site" with the Unverified scope chip |
| CRM | customer / prospect / unknown | Formic customer · {owner} / Prospect / CRM status unknown | facility header, calls pill, match row (customer only) | `CRM_LABEL` (FacilityParts.tsx), calls pill "Formic customer" | one map |
| Restriction | dnc | Do not contact | match row, facility header, calls | same (several files) | one constant |
| Phone readiness | no callable route | Needs a number | match row, facility Reach, calls excluded | same (`ROUTE_CHIP`) | keep |
| Run/result states | — | Ready · Queued · Running · Setup needed · Retry · Blocked · Pick a site · Waiting on brief · N matches · 0 matches (succeeded only) · N saved matches · N matches so far | Research rows, search header, brief header | `batchRows.ts`, `labels.ts`, `matchFields.ts` | keep; link texts "Open brief" / "View N matches" are actions, not states |
| Dates | — | "Published Sep 2022" (publishedAt; month + year when ≠ current year) · "Retrieved Nov 19" · "Rep-confirmed Nov 19" · "Date unknown" | every source chip and route | `fmtShortDate` drops the year | add `fmtSourceDate` (year when not current year). Same-year fixtures keep "· Nov 18" (pinned) |

Single home: move all UI maps into one module (e.g. `src/components/research/vocabulary.ts`). Re-export the `types.ts` constants from it, since `types.ts` is foundation and server code imports it. Delete the local copies in `FacilityBriefPanel.tsx` (`TERRITORY`), `FacilityParts.tsx` (`CRM_LABEL`, `REF_KIND_LABEL`), `FacilityDetail.tsx` (`LEAD_LABEL`, `METHOD_LABEL`), `searchFilters.ts` (`MATCH_KIND_CHIP`, `ROUTE_CHIP`), `labels.ts` (`MATCH_KIND_SHORT`, `TERRITORY_LABEL`), and `ui/index.tsx` (`PROVENANCE`, `EVIDENCE`).

---

## 4. Tests that pin UI text/selectors, and what each planned change breaks

Commands: `npm test` (vitest: all `tests/**/*.test.ts`; browser tests auto-skip without Chrome/Edge), `npm run e2e:ui`, `npm run screens`, `npm run e2e:api` (need `npm run build`, which this task did not run).

| File | Kind | What it pins | Breaks under the plan? | Planned change that breaks it → fix |
|---|---|---|---|---|
| `tests/ui-research-layout.test.ts` | headless Chrome; bundles `SavedSearchView`, `BriefView`, `ResearchHome`, `ProvidersPanel` + `globals.css` with canned JSON | listitem filtered by checkbox name `/^Select Estuary…/`; `[data-field="facility"|"what-happens"|"ask"]` boxes left→right at 1280 and top→bottom at 390; `[data-field="address"] a[target=_blank]` href/"· Nov 18"/title quote; `[data-field="ask-for"]` text `^Ask for:`; `[data-field="opening-question"]` ends `mostly by hand?”`; **every** `a[target=_blank]` in row 1 within 0–390 px (calls `boundingBox()!`); "Add to campaign" visible after check; "No results yet"; setup link exact text + href `/settings`; no "Brave"; Settings `[data-provider="research"]` innerText incl. "ANTHROPIC_MODEL in .env.local overrides it", Apollo "Contact lookup (optional)", "Apollo — add APOLLO_API_KEY"; brief `section[aria-labelledby="sec-site"]` has **exactly 2** external links | **Yes** | (1) Address, Ask for and opener move into the closed row Details → hidden elements: `boundingBox()` returns null (TypeError at L312), `innerText` of non-rendered nodes is "". (2) Column `data-field` names change (what-happens → why, ask → route). (3) Brief: `sec-site` replaced by `call-prep`; link count changes. → Update: assert collapsed-row fields (`facility`/`why`/`route`), then click Details and assert address/opener/sources; skip hidden links; retarget the brief to `#call-prep`. Keep `data-provider`, setup text, and the visible model note. **Add 855×643 and 1440×900 cases plus a "first eligible facility name above the fold" assertion.** |
| `tests/ui-research-citations.test.ts` | SSR (`tsxRenderer`) of `ResultRow`, `BriefBody`, `ProvidersList`; pure helpers | ResultRow **text order**: name → operator → address → "estuarykitting.example · Nov 18" → what happens → source → "sharedWorkflow — matchReason" → "Ask for: Operations manager" → quoted opener; exact `href…target…rel` strings; `aria-label="Select …"`; escaped quote in `title`; "2100 Clement Ave, Alameda, CA ? (unverified)", "What happens there ?", "Ask for: ?"; BriefBody `sec-site` text "Production plant — crackers **Published** marysgonecrackers.example · Jul 31"; "Brand of the operator Published No source link saved"; `sec-matches` contains "East Bay plants like Mary’s" and no "0 match"; setup `<a href="/settings">` with exact text; provider row text sequences; `resultCountText`/`emptyResultsText` strings | **Yes** | (1) The collapsed row reorders to facility → city → why → route, with Details after, so the order assertion fails. (2) Moving "Published" into the source chip changes "… crackers Published marysgonecrackers…" adjacency. (3) `sec-matches` is folded into "Similar facilities", so `indexOf` returns −1. → Update the expected order; keep the `?`/"(unverified)" strings in Details; keep a `sec-*` id on the call-prep site row or retarget. Count helpers are unchanged. |
| `tests/ui-copy-dedupe.test.ts` | SSR + CSS file text | `sec-say` contains the question once and **no `\bAsk\b`**; `sec-site` has no "Type"; `sec-formic` "To investigate Not a confirmed introduction. Unverified" + `pill pill-warn`; `<span aria-hidden="true">?</span><span class="sr-only"> (unconfirmed)</span>`; `<span class="sr-only">unknown</span>`; ResultRow `>Estuary Kitting Co. (Fixture) — Alameda site</a>`, operator `>Bayline Foods</div>`, `<label class="…checkCell…"><input type="checkbox" aria-label="Select …"`, `role="group" aria-label="Unconfirmed"`; ContactsRoutes "Referral Switchboard — ask for Dana Example", `data-correct-contact`; **CSS**: last `@media (max-width: 900px)` must contain `.selectionBar :global(.toast){bottom: calc(≥64px…` and `.checkCell{…align-self: stretch;…cursor: pointer;}` | **Yes** | (1) Call-prep panel ids: if "Say this" stays `sec-say`, its contact row must not contain "Ask for" (the audit copy "Ask for the production manager" would trip `\bAsk\b`). (2) sr text "(unconfirmed)" → "(unverified)". (3) The operator `div` moves into Details (a `<dd>`). (4) The **900 px media query is replaced** by container/720 queries and the toast by an inline status, so `lastIndexOf` returns −1 and the rule is null. → Update the assertions together with the vocabulary change; keep `.checkCell` rules. |
| `tests/ui-copy-repeats.test.ts` | SSR `FacilityBriefPanel` + pure | "Bayline Snack Works (Fixture) — Oakland site", operator shown once, last-touch "· {date}" not "({date})", "(3d ago)" | Low | Moving Why/Say/Last keeps the strings. Breaks only if the operator or Last formatting changes. |
| `tests/ui-research-rows.test.ts` | pure `batchRows.ts` | `CellState.label` exact: "Ready", "Pick a site", "Setup needed", "Pending", "Retry", "Blocked", "Waiting on brief", "Queued", "3 matches", "1 match", "0 matches", "2 saved matches", "Saved records searched", "N matches so far", "Partial brief", "Saved brief · Nov 18", details "Fixture", "Saved · Nov 18", "Gaps", "Live pending"; `primaryAction` labels "Run first research batch", "Pick a site · World Pantry", "Retry True Story Foods matches" | **No, if** the plan adds `actionLabel` and leaves `label` as the state | If implementers instead overwrite `label` with "Open brief"/"View 3 matches", ~15 assertions fail. Changing `modeDetail` to "Saved public record · Nov 18" breaks L128 ("Saved · Nov 18"); keep `detail` or update. |
| `tests/ui-research-filters.test.ts` | pure | `MATCH_KIND_CHIP.existing_customer` = "Existing customer"; route chips "Callable"/"Needs a number"; kinds order; process detection; status labels "Setup needed/Live pending/Pending/Done/Retry/Pick a site/Saved only/Blocked"; `briefTitle`/`placeOf` | **Yes (1 line)** | Unifying to "Existing Formic customer" breaks L113. Adding `product_comparison` breaks nothing (only present kinds become chips). |
| `tests/ui-research-brief.test.ts` | pure `normalizeBriefContent` | `toEqual` on the whole `c.site`, `c.worthDiscussing`, `c.whoKnowsTheWork`, `c.formic` | Only if the normalizer gains keys | Adding e.g. `site.resolved` or `scope` to the normalized shape requires updating these `toEqual`s. |
| `tests/ui-browser.test.ts` | headless Chrome via `browser-harness.ts` (mounts `RootLayout` → `AppHeader`; Calls, Campaigns, Handoffs) | list "To call", `[data-row] a[data-qrow]`, region "Selected facility" `h2`, buttons "Queue", "Copy number", "Log outcome", "Save & next"; toast text "Copied (510) 763-1763 ext. 4410", one line, `pointer-events:none`; skip link "Skip to content" first Tab; `td[data-label="Last activity"]`; handoff `tbody tr` **first td exact** "Harbor Provisions (Fixture) — Emeryville site"; toggle group "Campaign view" focus ring `-4px` and white on the pressed "Members"; remove-member focus return | Low | Breaks if the handoff list's first column stops being the facility (plan keeps it), if header utilities change the first Tab stop (they come after the skip link, so fine), or if pressed-toggle colors change (white ring still required). |
| `tests/ui-campaigns.test.ts` | pure | `addedMessage` exact strings; `sortCampaigns`; `cleanCampaignName`; `pct`, `fmtMinutes`, `metricsPath` | No (if "held" is appended only when > 0) | Any rewording of `addedMessage` breaks 4 assertions. |
| `tests/ui-handoff.test.ts` | pure `fields.ts` | `meetingLabel` formats, `changedFields`, `inputTypeFor`, every field shown once in `HANDOFF_GROUPS` | No | The summary block reads from the same helpers. |
| `tests/ui-queue.test.ts`, `tests/ui-outcome.test.ts` | pure | `QUEUE_CHIPS` counts, `contactLine` "?" , toasts "Saved · referral + callback Thu 10:00 AM PT" etc. | No | Breaks only if chip ids or empty texts change ("Queue clear" stays as the chip-level text). |
| `tests/ui-facility-contact.test.ts` | pure `contactModel.ts` | `contactLabel` "Unnamed contact", retire labels, `routeTypeForPhoneKind` | No | — |
| `tests/ui-settings-territory.test.ts`, `ui-settings-import.test.ts` | pure | form parsing / validation messages | No | Collapsing the zone editors is markup only. |
| `tests/ui-scripts-live-verify.test.ts` | env handling for `verify:live` | — | No | — |
| `tests/workflow-copy.test.ts` | DESIGN.md verbatim + SSR `WorkflowSteps` | six titles and instructions **verbatim with DESIGN.md**; bold list; links `[/research],[/research],[/research,/campaigns],[/calls],[/calls],[/calls,/handoffs]` labeled `^Open [A-Z][a-z]+$`; exactly 6 `<li … id="step-N">`; `<a class="btn btn-sm">` count = 9 with `aria-describedby`; exactly 6 `role="img"` frames, inert, no `<a>`, `tabindex=-1`; frame texts "Ready", "2 matches", "Reference company…Company brief…East Bay matches", `<strong>Recurring variety-pack assembly</strong>`, "Ask for: <strong>Fulfillment lead</strong>", "(510) 555-0100", "Facility switchboard", `btn btn-primary…Call`, "Copy number", pressed "Referral", "Add callback", Date/Time/Zone, "Save &amp; next", "Callback · 10:00 AM PT", "Referred by Receptionist", "Handoff"; `SAMPLE_OPENER` exact | **Partly** | (1) If the Quick-start preview is updated to the new Research labels ("Open brief", "View 2 matches"), then `toContain("Ready")` fails ("2 matches" still matches). (2) The state-aware step 1 must leave the **default** render verbatim, or DESIGN.md's table must change in the same commit. (3) Guide TOC/links must not use `class="btn btn-sm"`, and guide illustrations must not render inside `WorkflowSteps`. (4) Changing `buildTalkTrack` openers (the data task) changes `SAMPLE_OPENER`, which breaks L113. |
| `tests/brand-logo.test.ts` | logo SVGs | `src/app/icon.svg` `fill="#202623"` and dark-mode `#FF681D` | Only if the favicon is recolored | Leave the logo/favicon colors as brand assets. |
| `scripts/e2e-ui.mjs` | browser vs production build, fixture corpus, 1280×800 + 390×844 | "/" → `/research`; button "Run first research batch"; body text order Mary's → World Pantry → True Story; ≥3 matches of `/\d+ match(es)?/`; `a[href="/research/searches/{id}"]` **first** (reference row must precede history); `input[type=checkbox][aria-label^="Select "]`; text `/variety-pack|kitting|assembly/`; checkboxes "Select Estuary Kitting", "Select Harbor Provisions", "Select Bayline"; "Add to campaign"; placeholder "Campaign name"; "Create"; dialog text; Calls link `/^Call\b/`; panel text phone/route/opener; "Save & next"; "Upcoming callbacks"; "Callback · 10:00 AM PT"; phone `More` (button name /More/ or `summary[aria-label^='More']`) then link "Settings"; no horizontal scroll on `/research /campaigns /workflow /settings`; Workflow `main a[href^='/']` return <400; text `1. Run the research`, "Pick up the conversation", "Save & next" | **Risky, not breaking by design** | It breaks if (a) fixture matches land in **Needs review** (no checkbox), (b) the history list renders before the reference rows, (c) "More" loses its name, or (d) AddToCampaign's dialog/placeholder/"Create" change. "View 3 matches" still satisfies the count regex. **Add 855×643 / 1440×900 passes, hidden-selection, add-twice and Review-selection checks** (spec §6.3). |
| `scripts/screens.mjs` | screenshots only (1280, 390) | page list | No | Add 1440×900 and 855×643 sizes for the before/after captures the spec requires. |
| `scripts/e2e-api.mjs` | API only | `resultCount === results.length` (L109, L503, L719); fixture names present/absent; campaign add twice `added 0 / alreadyPresent 1`; Setup needed wording; "0 matches" only for succeeded | **Conditionally** | If review-held results are dropped from `results` while `resultCount` still counts them, or the reverse, L109/L503/L719 fail. Keep `resultCount === results.length` (total) and add `eligibleCount`/`reviewCount`. A held Harbor/Estuary would change L148. |

---

## 5. Lint

**No lint command exists.**
* `package.json` scripts: `dev, build, start, typecheck (tsc --noEmit), test, test:watch, e2e:api, e2e:ui, e2e, screens, test:mock-anthropic, mock:anthropic, verify:live`. There is no `lint`.
* No ESLint/Biome/oxlint/Prettier in `dependencies`/`devDependencies` or `node_modules`.
* No `.eslintrc*`, `eslint.config.*` or `biome.json` in the repo root.
* Next **16.4.6** ships no `next lint` (`node_modules/next/dist/cli/` has build, dev, start, export, info, telemetry, analyze, test, post-build, request-insights, but no lint).

The only static check is `npm run typecheck` (strict TS, `noFallthroughCasesInSwitch`). The completion report should say "lint: no lint configured; typecheck run instead". Adding ESLint would be a new dependency and needs the user's approval.

---

## 6. Data/API dependencies (additive) and UI fallbacks

`src/lib/api-types.ts` and `types.ts` are "foundation (do not change signatures)" per ARCHITECTURE.md. Each item below is an **optional, additive** field that needs the lead's sign-off; the UI degrades without it.

| # | Field | Used by | Fallback until present |
|---|---|---|---|
| D1 | `SavedSearchSummary.eligibleCount?: number \| null`, `reviewCount?: number \| null`; `SearchResultView.review?: { status: "eligible" \| "needs_review"; reason: string \| null }`; `FacilityDetail.review?` | Research row counts, matches counts/review group, facility header | "View N matches" with `resultCount`; no review group |
| D2 | `EvidenceView.scope?` / `CitedClaim.scope?: "site" \| "company" \| "historical" \| "unverified"`; `SearchResultView.shortReason?: string` | scope chips; one-clause row reason | Infer "Historical (YYYY)" from `source.publishedAt` year ≠ current; no scope chip otherwise; first sentence of `matchReason` |
| D3 | `AddMembersResponse.heldForReview?: number` (+ `heldIds?`) | add result line | omit the "held" clause |
| D4 | contact `review` flag for malformed names | brief contacts, facility contacts | none (show as today) |
| D5 | site-verification opener/question in `talkTrack` (e.g. `verifyQuestion`) for unresolved sites | brief "Verify first" row | show `nextStep` text under "Verify first" |
| D6 | `MatchKind` + `"product_comparison"` | chips, row, brief | n/a (no DB CHECK on `search_results.match_kind`) |
| D7 | `SearchResultView.bestRoute?: { routeType; display; basis; sourceDate }` | row "Route and next step" | `facility.bestPhone` + `PHONE_KIND_LABEL` + `nextAction` text |

---

## 7. Risks / open points

* **Brief section ids are test anchors** (`sec-site`, `sec-say`, `sec-formic`, `sec-matches`). Renaming them in the call-prep rebuild touches 3 test files. Prefer keeping `sec-site`/`sec-say` ids on the matching call-prep rows.
* **`ROUTE_TYPE_LABEL` and `FACILITY_TYPE_LABEL` are baked into stored brief strings** (`bestRoute.summary`, `whatHappensHere.text`) and pinned by about ten server tests. The UI must render the route type from `routeType`, not from `summary`. Renaming these labels is out of scope for a UI pass.
* **Moving content into closed disclosures changes `innerText`** (non-rendered text is excluded) and `boundingBox` (null) in browser tests. Every browser assertion on moved content must first open the disclosure.
* **The state-aware Workflow page needs `force-dynamic` and a DB read.** Today the page is static; this is a small server change in UI-C's file.
* **Container queries** (`@container results`) are fine in the target Chrome/Edge; the calls brief already uses `container-type`.
* **855 px first-screen budgets** are estimates from the current line heights. They must be verified with the new 855×643 runs in `ui-research-layout.test.ts`/`e2e-ui.mjs`.
* **Real data needs the credibility fixes to look right.** The snapshot shows "Best 30 Wholesale Bakeries…" and "Interactive Properties Map" as eligible company peers; without D1 they render as normal rows.
