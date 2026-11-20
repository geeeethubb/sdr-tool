# U3: "observed" fixture and BEFORE captures (current build)

**Result:** On a temp database, the mock scenario `observed` reproduces all 12 observed defect probes on the current build (`.next/BUILD_ID` `6jJacgIsr8aqZxMbgKU3f`). All 6 positive controls are present too. BEFORE captures are in `c:/Users/zuyua/Formic/sdr_tool/test-results/before`: 18 above-the-fold PNGs and 18 full-page PNGs, plus `measurements.json`, `observations.json` and `api/*.json`.

Nothing under `src/` or `data/` was touched, and nothing was built. The user's server on port 3000 was left alone: every server ran on a free port against a new database in `os.tmpdir()`.

## Files

| File | Change |
|---|---|
| `c:/Users/zuyua/Formic/sdr_tool/scripts/lib/mock-anthropic-observed.mjs` | **New.** Header: "TEST DATA reproducing observed defect shapes; never used outside temp test workspaces." Exports `OBSERVED_URLS`, `OBSERVED_PAGES` (14 pages, Markdown like web_fetch), `OBSERVED_PAGE_BY_URL`, `OBSERVED_PLANS` (5 job plans). |
| `c:/Users/zuyua/Formic/sdr_tool/scripts/lib/mock-anthropic.mjs` | `"observed"` added to `SCENARIOS`. The header comment documents it as `[OBSERVED-DEFECT TEST DATA]`. `pageFor` falls back to `OBSERVED_PAGE_BY_URL`. `planFor` uses `OBSERVED_PLANS[job.key]` only when the scenario is `observed`, otherwise the `ok` plan. Other scenarios are unchanged. |
| `c:/Users/zuyua/Formic/sdr_tool/scripts/selftest-mock-anthropic.mjs` | 7 new checks. Each observed job is routed, ends with `end_turn`, reads its observed pages and cites verbatim. True Story falls back to the `ok` plan. Observed pages are kept out of `MOCK_PAGES`, so the existing corpus-sync check (Part 3) still compares exactly. |
| `c:/Users/zuyua/Formic/sdr_tool/scripts/acceptance/capture.mjs` | **New.** Reusable BEFORE/AFTER capture tool (see below). |

## Scenario `observed`: page shapes and routing

Jobs are routed by `classifyJob`. Company jobs match `Research “X”`; discovery jobs match `… do work similar to X:`, which maps to `discovery:snack`, `discovery:fulfillment` or `discovery:protein`. Each search step lists its result URLs before any fetch of them, because web fetch only reads URLs already in the conversation.

The page texts copy only the short sentences quoted in the snapshot's evidence, plus its titles and URLs. Everything around those sentences is condensed. Invented businesses are `… (Fixture)` names on `*.fixture.example` with 555-01xx numbers.

| Job (slot) | Page (URL shape · title) | Shape | Reproduces |
|---|---|---|---|
| company:marys (1) | `marysgonecrackers.com/pages/faq` · "FAQ" | Nav list `- [Snack Generator](…)`; "…soy, fish, shellfish and sesame."; FDA `cpg-sec-525750` link | Defect: "Produces seafood", "Produces snacks", "consumer packaged goods" (all company-wide), which feed the snack-search criteria |
| | `shop.marysgonecrackers.com/…contactus.aspx` · "Contact" | Same nav link | Defect: "Produces snacks (published, company-wide, Contact)" |
| | bakingbusiness.com 62656 · "Improvements breed confidence…" | "Before Madhu Bangalore, automation engineer, arrived at…" | Defect: contact "Before Madhu Bangalore — automation engineer" (Published) |
| | bakingbusiness.com 62614 | "42 bags of snacks a minute", "bucket elevator…Ishida bagger" | Company-wide snacks and pails tags |
| | GOED seed PDF | Unreadable, as in the live run | Control: the saved filing keeps "Cookie and Cracker Manufacturing" at 9480 N Virginia St. |
| company:worldpantry (2) | `worldpantry.com/fulfillment.html` · "3PL … for CPG Brands \| World Pantry" | "Support kitting…", "(e.g., chocolate, freeze damage)" | Company-wide kitting; chocolate and CPG later drive the CPG-only peers |
| | `teapigs.com/…faqs` | "F.O.B. Newark, CA…"; "WorldPantry Wholesale Department at: (516)518-4781" | Newark exists only as a ship point. Control: a valid company phone route (corporate office) |
| | `mariani.com/…satisfaction-guarantee` | "2917 Whipple Road / Union City, CA 94587" | Separate Union City returns address |
| | `jobs.jobvite.com/worldpantry/job/oB1GzfwB` | "Operations Camp Hill, Pennsylvania"; "- 40% discount on all the food and snacks we sell!" | Defects: contact "Camp Hill — Operations"; "Product: snacks" at the Camp Hill site |
| company:truestory (3) | (no observed plan) | Falls back to the `ok` fixture plan | Reference brief for the protein search |
| discovery:snack (4) | `yellowpages.com/oakland-ca/wholesale-bakeries` · "Best 30 Wholesale Bakeries in Oakland, CA with Reviews" | 4 listings; only one has a full street address and phone (Fortune Cookie Factory, 221 7th St, (510) 832-5552). The rest say "Serving the Oakland Area." | Defect: directory page becomes a named facility, a company peer and a callable "Facility switchboard" |
| | `tcho.com/pages/connect` · "Connect" | 3100 San Pablo Avenue, Berkeley 94702 (no suite); "…create delicious chocolate…"; nav `- [Our Factory]` | Defect: "Connect — Berkeley site" beside the saved "TCHO Chocolate" (Suite 170): a likely duplicate |
| | `yellowpages.com/berkeley-ca/mip/somersault-snack-company-184181` · "Somersault Snack Company - Berkeley, CA 94710" | Its own address and phone | Control: valid directory listing for a named business |
| | `bayline-snack-works.fixture.example/about` (existing fixture) | Its own site-level cracker production, bagging and hand case packing; "Main office" phone | Control: genuine operator page with site-level evidence and a company phone |
| | `ashby-cracker-works.fixture.example/bakery` | 3100 San Pablo Avenue, **Suite 120**; different operator and domain | Control: co-located distinct business |
| discovery:fulfillment (5) | tcho Connect + `eastshore-granola` (brand only) | No kitting evidence anywhere | Defect: TCHO and Connect as fulfillment "company peers" via CPG or gift-set overlap |
| discovery:protein (6) | `portofoakland.com/about/interactive-properties-map` · "Interactive Properties Map" | Cool Port and "meat products" text; the port's own 530 Water Street address | Defect: "Interactive Properties Map — Oakland site" as a protein facility |
| | `hodofoods.com/about` · "Our Story — The Tofu Everyone Raves About" | Tagline title; "…more protein…" | Defect: facility named after a tagline; a "protein" peer for deli meats |
| | `harbor-provisions.fixture.example` (existing) | Genuine sausage and deli plant | Control: genuine protein peer |

The saved corpus loads on its own into every temp workspace. It supplies the Firebrand 2022 equipment record, the Firebrand footer number with `route_type facility_switchboard` ("Company number (site footer)"), TCHO Chocolate (Suite 170), and World Pantry's Newark operation, which has no address.

## capture.mjs (reusable BEFORE/AFTER)

```
node scripts/acceptance/capture.mjs --out test-results/before        # scenario observed (default)
node scripts/acceptance/capture.mjs --out test-results/after
  options: --scenario <any mock scenario> · --sizes 390x844,855x643,1440x900 · --timeout-min 10 · --no-browser · --keep-db · --help
```

1. Refuses to run without `.next/BUILD_ID` and never builds.
2. Starts the mock, then `next start` through `scripts/lib/server.mjs` on a free port. The DB lives in `os.tmpdir()`, and the tool asserts that. It sets `ANTHROPIC_API_KEY=test-key` and `ANTHROPIC_BASE_URL=<mock>`.
3. Launches the batch with `POST /api/batch/launch` and polls `/api/batch` until no run is defined, queued or running.
4. Saves the API views it reads to `api/*.json`. It also does a read-only query of the **temp** DB for evidence that no captured view exposes (the job-perk claim and stored contacts). The DB is deleted afterwards unless `--keep-db` is passed.
5. Opens each page in playwright-core with installed Chrome, at DPR 1, `isMobile` below 500 px wide: `research`, `brief-marys`, `brief-worldpantry`, `matches-snack`, `matches-fulfillment`, `facility-firebrand`. Saves `<page>--<W>x<H>.png` and `--full.png`.
6. Writes `measurements.json` with a `pages` section (raw) and a `summary` section (compact table). Writes `observations.json` with run statuses, per-search counts, and the defect probes and controls.

**Selectors are text and role based.** Facility names are `a[href*="/facilities/"]` links whose text matches a result name from the API. Each brief section is located by its own content text from the same build's API (territory label, the first words of the key unknown, the route's phone number, the opener). If that text isn't visible, the section falls back to a label regex such as "Key unknown|Confirm on the call", "What to say|Say this" or "Best route|Contact route". Filters are any rendered input, select, `[aria-label*=filter]` or `[role=search]`. Counts come from on-screen text such as "N matches", "View N matches", "N eligible", "N need review" or "N selected outside…", and from count chips such as "Company peer 5". Each item is recorded as `visible` (with y), `hidden` (in the DOM but not rendered, e.g. a closed disclosure) or `absent`; a missing element never fails the run. A full run takes about 50 s.

## BEFORE measurements (current build, observed fixture)

y is CSS px from the top of the page; `*` means it is inside the first viewport.

| Metric | 390×844 | 855×643 | 1440×900 | Audit (live data) |
|---|---|---|---|---|
| Snack matches: first facility name y | 1058 (not in view) | 717 (not in view) | 679* | 1176 / 766 / 728 |
| Snack matches: "From the brief" list y · filters y | 284* · 836* | 243* · 571* | 243* · 571* | 13 bullets before filters |
| Snack matches: page height | 4915 | 2901 | 2009 | |
| Fulfillment matches: first facility y | 921 | 647 (just below the 643 fold) | 609* | |
| Mary's brief: height | 4164 | 2847 | 1837 | — / 3043 / — |
| Mary's: site/territory line | 209* | 171* | 171* | |
| Mary's: contact route (phone (289) 925-8633) | 982 | 603* | 507* | |
| Mary's: opener text ("What to say" label) | 1363 (1315) | 881 (833) | 808* (761*) | 1382 / ~858 / — |
| Mary's: key unknown text (label) | 3684 (3662) | 2421 (2399) | 1488 (1467) | 4153 / 2597 / ~1618 |
| World Pantry brief: height · key unknown · opener | 4210 · 3730 · 1097 | 2818 · 2413 · 762 | 1924 · 1575 · 617* | |
| Research: reference rows y (Mary's / WP / True Story) | 124* / 266* / 408* | 167* / 240* / 313* | same as 855 | |
| Research: counts shown | 7, 2 and 3 matches; "5 saved matches" | same | same | 5 / 2 / 8 |
| Firebrand facility: height · route labels | 4435 · "Facility switchboard", "Company number (site footer)" | 3217 · same | 2395 · same | ~3728 at 855 |

**What this shows:**
- The snack fixture fails the spec target ("first eligible facility name visible without scrolling at each size") at 390 and 855, and passes only at 1440.
- Mary's key unknown is never in the first viewport. The opener is in the first viewport only on desktop.
- The page proportions track the audit's live-data numbers, which were somewhat larger because the live run produced more evidence.
- Snack-page count chips: "Company peer 5", "Workflow comparison 2", "Callable 6", "Needs a number 1". No eligible or review split exists yet.

## Defects confirmed in BEFORE data (`observations.json`)

| Observed defect (spec §3 / audit) | Present | BEFORE evidence |
|---|---|---|
| Directory page as facility | yes | "Best 30 Wholesale Bakeries in Oakland, CA with Reviews — Oakland site" is a snack **company_peer**, **callable** at (510) 832-5552, next action "Facility switchboard · … ask for the packaging manager". "What happens there: Production plant: baking on site" |
| Port map page as facility | yes | "Interactive Properties Map — Oakland site" is a protein company_peer (530 Water Street) |
| Tagline-named facility | yes | "The Tofu Everyone Raves About — Oakland site" is a protein company_peer, "makes protein and specialty foods" |
| Duplicate (TCHO / Connect) | yes | Both appear in the snack and fulfillment searches: TCHO (saved, Suite 170, (844) 877-8246) and Connect (live, no suite, "Research the packaging lead") |
| CPG-only peer | yes | Fulfillment shows 2 rows, both **company_peer**: "…Like World Pantry, it makes a product in the same family (consumer packaged goods and gift sets)". No kitting evidence |
| Seafood claim | yes | Mary's tag "seafood?". Evidence quote "…fish, shellfish and sesame." Snack criteria include "seafood" and "Produces seafood (published, company-wide, FAQ)" |
| Snacks claim from nav link | yes | Evidence quote `- [Snack Generator](https://www.marysgonecrackers.com/pages/snack-generator)` (FAQ and Contact). Also `- [Crackers](…)` and TCHO `- [Our Factory](…)` give facility_type production_plant |
| Snacks claim from job perk | yes (DB only) | "Product: snacks (stated with this site's address on jobs.jobvite.com)" on "World Pantry — Camp Hill site" |
| Malformed contact | yes | "Before Madhu Bangalore — automation engineer" is shown Published in Mary's brief. Stored contact "Camp Hill" (title Operations) |
| Footer number as switchboard | yes | Firebrand route `facility_switchboard`, label "Company number (site footer)". The UI shows "Facility switchboard · Company number (site footer)", and the match next action reads "Facility switchboard · published Nov 18, 2026" |
| Historical equipment unlabeled | yes | Firebrand reason "…baking, mixing and flow wrapping on site (alameda.legistar.com, Sep 20, 2022)" with no historical qualifier. The facility page shows "2022" 11 times |
| World Pantry opener | yes | "Who oversees packaging at the Newark site?" and "Who oversees packing when the same assortment runs for several customers?", while the site is a hypothesis and the key unknown reads "Site unconfirmed: what happens at Newark, CA and who operates it…" |

**Positive controls (should stay present AFTER):**
- Somersault: a named /mip/ listing at 2515 9th St with (877) 422-0228, in the snack results.
- Bayline (Fixture): site-level cracker production and a company phone.
- Ashby (Fixture): a separate facility from TCHO and Connect at the same street address.
- World Pantry's corporate route: "Corporate office (516) 518-4781".
- Mary's site evidence: "Production plant — crackers" at 9480 N Virginia St., from the filing quote.
- Harbor Provisions (Fixture): a protein peer.

**Compared with the snapshot:** the same records and wording appear, apart from the controls I added:
- Snack results: Bayline, Best 30, Ashby, Firebrand, Somersault, TCHO and Connect. The snapshot had Firebrand, Best 30, Somersault, TCHO and Connect.
- Fulfillment results: TCHO and Connect, as in the snapshot.
- Protein results: 3 rows against the snapshot's 8, because True Story uses the `ok` plan.

## Checks run

- `node scripts/selftest-mock-anthropic.mjs`: **68/68** (61 existing plus 7 new for `observed`). Run after every mock change, and as the last step.
- `node scripts/e2e-api.mjs C` (existing `ok` mock path through the real app, with temp DBs): **128/128**.
- `node scripts/acceptance/capture.mjs --out c:/Users/zuyua/Formic/sdr_tool/test-results/before`: all six runs succeeded live in 3 s. The full capture finished in about 50 s.

## Notes for AFTER

- **Expected AFTER:**
  - All `defect` probes are false.
  - All `control` probes stay true.
  - `summary.<size>.matchesSnack.firstFacility` carries `*` at all three sizes.
  - Mary's `keyUnknown`, `contactRoute` and `opener` are in view, or a labeled shortcut to them is.
  - The "From the brief" list (`criteriaList`) becomes `hidden` once it is folded into Match criteria.
- **Probes are name-based heuristics.** Examples: `^Best \d+ …with Reviews`, `Interactive Properties Map`, `Before …`, packaging openers that never say "operate". A fix that keeps a held record but renames it still counts as a pass. A fix that hides it only in the UI does not, because the probes read the API. Read `detail` when a result looks wrong.
- **"Historical-equipment" probe.** It only looks for a historical qualifier ("historic…", "as of 2022", "2022 record", and similar) in the match reason or the what-happens text.
- **Somersault is an identity control, not an evidence control.** Its only product evidence is the `# Somersault Snack Company` heading. A correct fix may keep the identity but hold the match as unverified work.
- **Real domains and quotes.** The fixture uses real domains, titles and short quotes (yellowpages.com, tcho.com, hodofoods.com, portofoakland.com, marysgonecrackers.com, jobvite) and two real public numbers ((510) 832-5552, (877) 422-0228). These come from the user's snapshot so that domain- and URL-shaped rules (directory hosts, `/mip/`, a shared domain) get exercised. The mock never fetches them, and they reach only temp DBs. Directory entries 2–4 are fictional "(Fixture listing)" names.
