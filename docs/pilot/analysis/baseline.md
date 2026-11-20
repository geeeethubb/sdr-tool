I built the BEFORE state, captured it on the real-workspace copy at all three sizes, and `./data` was never written. The capture script finished cleanly: 0 blocked requests, 0 page errors, 0 problems.

**Files**
- Script: `<repo>/scripts/acceptance/pilot-capture.mjs`. Run it with `node scripts/acceptance/pilot-capture.mjs --db <sqlite> --out <dir> [--sizes …] [--populated-from <dir>] [--keep-db]`. It takes about 75 seconds.
- Baseline copy: `<repo>/test-results/pilot-baseline/workspace-copy.sqlite`, SHA-256 `e807b7f07d26a9ca0ae867c5cd80f06ee8a69665f9c96e7ebb65bce8070c4755`. Use it unchanged for the AFTER run.
- BEFORE output: `<repo>/test-results/pilot-before/`
  - `measurements.json` has `meta`, a per-size `summary` and full per-page detail under `sizes`.
  - Each page has a first-view and a full-page PNG per size, plus `snack-selected`, `snack-selected-bottom`, `snack-dialog` and `brief-evidence` shots.
  - `api/*.json` holds the raw API views.
  - `populated/` holds the 10 copied r2c screenshots (01–10) as the populated BEFORE.
- Build ID: `v898bvegfYh89XyniTNiA`.
- `./data/sdr.sqlite` SHA-256 was `6aa94dfd2b6423379d0d0ce9f517497c73f594f0c498961107b51d0984d2f582` before the copy, after it, and after every run.

**Key measurements (1366x768 / 840x900 / 390x844)**

*Research*
- Page height: 1086 / 1228 / 1722. "Reference companies" heading y: 203 / 199 / 218.
- "Research a company" heading y: 674 / 670 / 1084. "Find similar plants" heading y: 674 / 819 / 1280; its "Find plants" button y: 806 / 952 / 1458.
- "Live research · Nov 19, 2026" appears 6 times on screen, twice per reference row.
- Reference row link labels:
  - Mary's: "Open brief" and "View 2 matches", with "2 eligible · 2 need review".
  - World Pantry: "Open brief" and "Open search", with "0 matches".
  - True Story: "Open brief" and "Review 3 matches", with "0 eligible · 3 need review".
- At 390 the dates wrap into separate lines in both columns.
- History groups ("Saved searches (3)", "Saved public records (1)", "Briefs (3)") are closed by default.

*Snack search (East Bay snack & bakery plants: 5 results, 2 eligible, 2 need review)*
- First facility name y: 440 / 528 / 553.
- Eligible rows with name, fit, route and role all in the first view: 2 / 2 / 0. At 390, Firebrand's "Ask for" falls below the fold, and TCHO's name starts at y 907.
- Filters y: 232 / 256 / 306. Glossary "What the match types mean" y: 282 / 350 / 440; it is open by default at 1366 and 840 and closed at 390. "Match criteria" y: 175 / 199 / 249, closed.
- Header vs row alignment on desktop: Facility Δx 0, "Why it fits" Δx -26, "Route and next step" Δx -63 (the misalignment the review describes).
- Firebrand row:
  - Fit: "Baking and mixing on site — Firebrand Artisan Breads makes bread and baked goods, with baking and mixing on site.", tagged "Company peer" and "Historical (2022)".
  - Route: "Company line (510) 868-0142", "Published · Page date unknown · Retrieved Nov 18, 2026".
  - "Ask for: Production / packing manager". The row control is labelled "Details".
  - Opening question, hidden behind Details: "How are bagged loaves grouped into wholesale orders?" Unconfirmed: Bagging?, Case packing?, Manual case packing?
- TCHO row:
  - Fit: "TCHO Chocolate makes chocolate and confectionery.", tagged "Product comparison".
  - Route: "Company line (844) 877-8246", "Published · Dated Sep 30, 2021".
  - "Ask for: Brad Kintzer — Chief Chocolate Maker". Hidden question: "Who handles the step from wrapped bars to retail cases?"
- Selection bar after ticking Firebrand: 87 / 87 / 146 px.
  - Text: "1 selected · Review selection · Add to campaign · Clear selection", then "Add to campaign adds 1 facility: Firebrand Artisan Breads — Alameda Point bakery." It repeats the name.
  - It does not cover the last row at the page bottom, nor the last eligible row when scrolled to or focused.
- Campaign dialog: heading "Add 1 facility", an empty "New campaign" field (placeholder "Campaign name"), and one "Create" button, disabled. Escape closed it and the selection was kept.

*World Pantry fulfillment search*
- "0 matches", then "1 result was removed by validation: the evidence did not show the requested work at a named site.", then "See what was removed" and a closed "Removed by validation (1)". There is no edit-search action.

*True Story protein search*
- "0 eligible · 3 need review", then "No eligible matches yet — 3 need review" with a "Review them" link.
- The glossary is open and above the held rows.
- Held rows have no checkbox: Fra' Mani (y 558, weak "sausages" menu-link evidence), Interactive Properties Map (y 675, identity unresolved, map page), Meatco. Five rows sit in the closed "Removed by validation" group.

*Firebrand facility record*
- y positions: phone 371 / 405 / 553; route type 403 / 437 / 609; relabel note visible in call prep at 428 / 462 / 657; next action, which carries the routing instruction, 520 / 554 / 783; "Why it's on your list" 790 / 847 / 1197.
- Call prep, top to bottom: address, then "alameda.legistar.com · Dated Sep 20, 2022", then "Production plant | Published", then phone with "Site time", then "Company line Published Company number (site footer)", then "Was labeled Facility switchboard; the source labels it a company or general number; it does not say it rings at this site", then the next action "Call the company line and ask to be routed to the Alameda site, then ask for the production / packing manager.", then the match reason, then "Add to campaign".
- There is no visible opener. The only question is "How are bagged loaves grouped into wholesale orders?", inside a closed disclosure.

*Directory record "Best 30 Wholesale Bakeries in Oakland, CA with Reviews — Oakland site"*
- The "Needs review" banner comes first: "Identity unresolved: … is a directory or list page, not one business.", then "Suggested name: Fortune Cookie Factory" with Confirm / Use this name / Reject.
- "Production plant | Published" is still in the first view at y 587 / 699; at 390 it is below the fold.

*Mary's brief*
- First view: "Call prep", the Reno site, "Outside territory | Reference company" (y 372, inside the Site row), Dan Robinson of Dare Foods at (289) 925-8633 with an Eastern local time, and "Say this: Hi, this is Nick with Formic — quick question about the Reno plant. Who owns the handoff from packaged crackers to shipping cases?"
- "View East Bay matches" y: 835 / 862 / 1227.
- The goed.nv.gov packet is cited 3 times in the desktop first view (2 at 390).
- Evidence disclosure "Evidence (9 sources)" opened:
  - 9 source rows; 44 excerpts visible without further clicks.
  - The GOED packet row says "21 excerpts" but 20 quotes render.
  - 3 literal Markdown links show, e.g. "- [Snack Generator](https://www.marysgonecrackers.com/pages/snack-generator)" and "[**FDA**](…)".
  - 1 "meta-og:site_name: Mary's Gone Crackers".
  - No adjacent repeated sources in the grouped index. Expanded section height: 7358 / 7444 / 11042 px.
  - Titles: Contact; Nevada GOED board packet — Mary's Gone Crackers, Inc. (tax abatement, expansion); Dare Foods Limited acquires…; Turning things around…; …doubles capacity; Kameda Seika sells…; FAQ; Improvements breed confidence…; …quickly building on its successes…

*Empty pages (empty-state x offset from the page title)*
- Calls: two panels, "Nothing to call" (Δx 124 / 94) and "No campaigns yet", plus "Find facilities in Research". At 390 only "No campaigns yet" shows (Δx 109).
- Campaigns: "No campaigns yet", Δx 250 / 250 / 109.
- Handoffs: "No handoffs yet", Δx 598 / 339 / 118.
- Metrics: "No completed attempts in this range.", Δx 21 / 17 / 17.
- Settings and Workflow have no empty state; their headings sit at Δx 0.

**Problems and caveats**
1. The Calls page sends its own POST /api/queue/block on load to open its call block. The script lets that one request through, against the temp copy only, and logs it under `meta.allowedWrites` (3 entries). Every other non-GET request is aborted; none occurred.
2. Chrome still lays out the content of a closed `<details>`, so it looks visible to normal checks. The script counts closed-disclosure content as hidden. The first run did not, which had inflated the counts (e.g. 95 instead of 44 excerpts, 12 instead of 6 dates).
3. Opening the WAL-mode baseline copy read-only creates `-shm`/`-wal` files next to it. The read-only backup from `./data` likewise touches `data/sdr.sqlite-shm`. Neither `.sqlite` file's hash changed.
4. "Site time" and "Local time" show the live clock, so those values will differ between BEFORE and AFTER runs.
5. Every server and browser the script started is stopped; no node/chrome/next processes or `sdr-pilot-*` temp folders remain.