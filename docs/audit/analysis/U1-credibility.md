# U1 — Credibility root causes and a validation design

Scope: the credibility table in `docs/audit/Formic_SDR_Workbench_Audit.md`, spec §3 of `docs/audit/Formic_SDR_Claude_Code_System_Prompt.md`, and the lead's extra defects (a)–(g). All findings come from the read-only snapshot taken after the live batch (as of 2026-11-19). `./data` and `src/` were not touched.

| Artifact | Path |
|---|---|
| Snapshot (read-only input) | `C:/Users/zuyua/AppData/Local/Temp/claude/91e09904c3adc9b2/c0e04ebc-b505-4cd1-b585-974cc8245d4b/scratchpad/realdb/snapshot.sqlite` |
| Simulation script (read-only, `readonly:true` + `PRAGMA query_only`) | `C:/Users/zuyua/AppData/Local/Temp/claude/91e09904c3adc9b2/c0e04ebc-b505-4cd1-b585-974cc8245d4b/scratchpad/audit/U1-simulate.mts` |
| Simulation output, strict policy (text / JSON) | `C:/Users/zuyua/AppData/Local/Temp/claude/91e09904c3adc9b2/c0e04ebc-b505-4cd1-b585-974cc8245d4b/scratchpad/audit/U1-simulation.txt`, `C:/Users/zuyua/AppData/Local/Temp/claude/91e09904c3adc9b2/c0e04ebc-b505-4cd1-b585-974cc8245d4b/scratchpad/audit/U1-simulation.json` |
| Simulation output, lenient policy (see §4.4) | `C:/Users/zuyua/AppData/Local/Temp/claude/91e09904c3adc9b2/c0e04ebc-b505-4cd1-b585-974cc8245d4b/scratchpad/audit/U1-simulation-lenient.txt`, `C:/Users/zuyua/AppData/Local/Temp/claude/91e09904c3adc9b2/c0e04ebc-b505-4cd1-b585-974cc8245d4b/scratchpad/audit/U1-simulation-lenient.json` |

Re-run: `cd c:/Users/zuyua/Formic/sdr_tool && node_modules/.bin/tsx C:/Users/zuyua/AppData/Local/Temp/claude/91e09904c3adc9b2/c0e04ebc-b505-4cd1-b585-974cc8245d4b/scratchpad/audit/U1-simulate.mts` (add `U1_POLICY=lenient` for the alternative). The script imports the app's own pure modules: `taxonomy`, `matching` (`prepareCriteria`, `evaluateProfile`, `storedProfile`, `matchKindFor`, `sharedWorkflowFor`), `brief.collectOperatingFacts`, `orgset`, `researchUtil`, `read.facilityCards` and `batch/definitions`. The new rules sit on top of that pipeline, and no rule names a company. **Sanity check:** run unchanged on the unchanged profiles, the matcher reproduces all 15 stored discovery `match_kind`s.

---

## 0. Summary

1. **There is no identity step.** Any page with an in-territory street address becomes a facility named after its `<title>`. `businessNameFromTitle` (`researchUtil.ts:197-209`) returns the first non-generic title segment, or else the bare domain label. The only listing guard is an address count (`discovery.ts:1151-1154`, more than 3). It cannot see a directory page that arrives as Claude's cited passages (`claude.ts:450-463`), which here carried one address.
2. **There are no duplicate outcomes, only an exact-key merge.** `findFacility` (`repo.ts:307-341`) matches the full normalized street with the suite included, then operator plus city. It either merges silently or creates a new row. Domain is never a signal, and there is no "possible duplicate" state.
3. **Every taxonomy hit counts as a claim.** `extractFacts` runs `matchTaxonomy` on raw Markdown (`extract.ts:1059`). That includes nav link lists, URLs, image alt text and file names. `quoteAround` returns the nav line as the "verbatim sentence". Single-address pages attribute every hit to the site (`persistResearch.ts:92`). The only filter is a phrase-level exclude list (`taxonomy.ts:470-485`). The simulation classifies the 151 operating evidence rows as **87 accepted, 44 weak and 20 rejected**.
4. **Matching has three bugs on top of the bad evidence:**
   - `universal = criteriaFamilies.some(cpg_fulfillment)` (`matching.ts:220`) switches off family scoping as soon as "specialty foods" appears. That lets coffee *roasting* and bakery *slicing* match deli meat.
   - `matchKindFor` (`matching.ts:236-239`) labels any product-only overlap from a different family as `workflow_comparison`. It never requires a work step, even for a fulfillment search.
   - The reason text lists the reference's first two products, not the actual overlap (`matching.ts:349`). `sharedWorkflowFor` reports the site's own steps as "shared" (`matching.ts:286`).
5. **Route types, dates and openers carry no provenance meaning:**
   - Any phone near an address becomes `facility_switchboard` (`persistResearch.ts:224-231`, toll-free numbers included).
   - The saved corpus hard-codes Firebrand's footer number as a switchboard (`corpus.json:265`).
   - `source_date` merges publication and retrieval dates (`saved/load.ts:202`), and the summary calls either one "published" (`brief.ts:345-357`).
   - The UI chip prefers the retrieval date (`matchFields.ts:99-101`).
   - The opener never consults the brief's own "site unconfirmed" key unknown (`talktrack.ts:50`, `brief.ts:679-690`).
6. **Effect on the real data (strict policy):**
   - Facilities: 20 → **13 eligible, 6 needs review, 1 linked** (Connect → TCHO). Callable goes from 12 to 10.
   - Research row counts change from 5 / 2 / 8 matches to **snack 2 eligible + 2 to review**, **fulfillment 0 eligible** (2 removed by validation), and **protein 0 eligible + 3 to review** (5 removed).
   - Lenient policy (own-domain product menus and business-name-only products count as product evidence): snack 3 + 1, protein 2 + 1. Section 4.4 shows the rows.

---

## 1. Records and root causes

The record IDs are from the snapshot. The code paths are `file:line` against the current `src/`.

### (a) Directory, map, tagline and domain-label page titles become facility names

| Record | IDs |
|---|---|
| **Best 30 Wholesale Bakeries in Oakland, CA with Reviews** | Facility `fac_94bc51e00f4b431889a5`; org `org_05774eb771a8c39bd41d`; source `src_07088275d75173ad8b50` (yellowpages.com `/oakland-ca/wholesale-bakeries`, cited passages only). Evidence: `ev_eff7f5a5f2a047e7b0ea` (address "221 7th St Oakland, CA 94607"), `ev_1bfa501463c24b8f8dc6` (phone "in Business (510) 832-5552"), `ev_8f6632c346064bd5b7b7` (type from "Fortune Cookie Factory"), `ev_95308262c6d040e2b7ca` / `ev_cb3c7bf7cc4e4ce3985c` (cookies / crackers from the category heading "Wholesale Bakeries Cookies & Crackers Bakeries"), `ev_bf761adcc74e4ce18503` (baking from the same heading). Route `rt_dbac248bd7034614817e` (`facility_switchboard`). Results `sr_aa79dadb346b4d0e9ee1` (snack #2, company_peer) and `sr_816e12419f134655b863` (protein #6, workflow_comparison). |
| **Interactive Properties Map** | Facility `fac_dfef62eb8ff64a9c942a`; org `org_c83fb50f3b80ce08e42a`; source `src_38b49703fea2a6331a21` (portofoakland.com). Evidence: `ev_fbd8a95ce2f04afb8daa` (530 Water Street), `ev_3d9e42783d5b4cbf98fc` (distribution_center, "About the warehouse"), `ev_3c40c3c3028643539b23` (protein: "Dreisbach Enterprises … Lineage Logistics will open …"), `ev_d19e687d0f914b7eaf80` (fresh pork, "Cool Port Oakland"), `ev_29afca26415646f69832` (chilled foods). Result `sr_ab9652cc8fd34029a15c` (protein #2, company_peer). The page names three other operators. |
| **The Tofu Everyone Raves About** (tagline; the operator is Hodo) | Facility `fac_deda80223dae4a3baafb`; org `org_bda3a8fd442abce2c042`; source `src_b334acf9586bc44d7d3c` ("Our Story — The Tofu Everyone Raves About"). Evidence: `ev_7dc58b1dddfb449da7bc` (address), `ev_e9266d540b7e4078b2e1` (email), `ev_bec553fa4cf94a43ba9b` (production_plant from "foods made from **plants**"), `ev_7b1dafd0fe93433da0e5` (protein from "our tofu has **more protein** than others"), `ev_bfd0bf84483c4f66a433` (boxes from image alt text), `ev_3e6f529223cc4b16a8d1`. Route `rt_588e8b8dee7041a7a065` (email). Result `sr_6c778095d5544331b908` (protein #5, company_peer). |
| **framani** (lowercase domain label) | Facility `fac_8e0f37444ebe44dd82c5`; org `org_4f67a7c72107354197b4`; source `src_d7e597d98f4dfbfe8a72` (title "CONTACT US"). Evidence: `ev_391c294395d54b4e846a` (address); `ev_74fc3fbd00754dd89aca` (phone, quote "**Fra' Mani** 1311 Eighth StreetBerkeley, CA 94710 510.526.7000", so the real name is on the page); `ev_9571b501c3f84e47847f` (sausages from nav "* [Dry-Aged Salami](…)"); `ev_21403013ae774a2dbab4` (cooking from the URL slug `cooked-salumi`); `ev_3b1e75afa5f340bf80a8` (kits from nav). Route `rt_b01d745e94a54066b87f`. Result `sr_d184987bf887405a9f11` (protein #1, company_peer). |
| Positive control **Somersault Snack Company** | Facility `fac_5ebb0ca202d748e7a13c`; source `src_aed5a7e48b09a7ace9f8` (yellowpages `/mip/…-184181`, title "Somersault Snack Company - Berkeley, CA 94710"). Evidence: `ev_c8befe37c84a425cabce`, `ev_b3d803ecd6e348a7b4b0`, `ev_769ca061b21745ca8802` (snacks from the H1 "# Somersault Snack Company"). Route `rt_fbfdb56b9a1b49359fb5`. Result `sr_b9d12d7ca1a541c1a122`. |
| Positive control **Meatco Inc.** | Facility `fac_97e912de2bfb439a966a`; source `src_9a59d62a237d6365dd2f` ("About Us – Meatco Inc. 致正肉品", own domain). Evidence: `ev_aa35b141e49741bea793`, `ev_bd35d547756541f2a882`, `ev_2280e234851241afafbc` / `ev_bf2e3d2ff3df46a988f2` (nav "- [Chicken]", "- [Pork]"), `ev_7fc7a487c4224e63be5e` ("[Built with WooCommerce]"). Routes `rt_c2a2c7102eca42fd97d5`, `rt_7c634a7a2b8646e48234`. Result `sr_66050950d66f4806a392`. |

**Code path**
1. `claude.ts:431-463`. A search result Claude only cited becomes a document with `text: c.passages.join("\n\n")` and origin `"cited"` (`:445`, `:456`). The yellowpages list page reached discovery as four short passages with one address.
2. `discovery.ts:1140` calls `business = businessNameFromTitle(doc.title, doc.domain)`. Inside it (`researchUtil.ts:197-209`): own-domain segment (`:200`), else the first segment that is not a generic page label (`:202`), else the domain label (`:204-207`, giving "framani").
3. `discovery.ts:1151-1154`. The only list guard is `addrs.length > MAX_SITE_ADDRESSES` (3, `:1126`).
4. `discovery.ts:1162` calls `siteTagsFor`. On a one-address page every hit belongs to the site (`persistResearch.ts:92`, `:111-113`).
5. `discovery.ts:1204-1235`:
   - `upsertOrganization(name = title)`
   - `upsertFacility(name: \`${business} — ${a.city} site\`)` (`:1212`)
   - `recordAddress` / `recordFacilityType` / `recordSiteTag` (`:1232-1234`)
   - `persistSiteRoutes` (`:1235` → `:1264-1305`), then `recordPhoneRoute` → `routeTypeForPhone` (`persistResearch.ts:224-231`), which gives `facility_switchboard` because the number is near the address.
6. Results come from the stored profile (`discovery.ts:959`, `:986-991`).

**Why the guards missed**
- `GENERIC_PAGE_TITLE` (`researchUtil.ts:185-186`) knows only page labels such as "Contact Us" and "Our Story". It has no notion of list titles ("Best 30 … with Reviews"), maps, taglines, or "Connect".
- `PLATFORM_DOMAIN_LABEL` (`:189-190`) only drops the platform's own name segment ("- Yelp"). It never asks whether the platform URL lists one business or many.
- Nothing requires the business name to appear in the page body near the address.
- The address-count heuristic cannot see cited-passage documents.
- Facilities have no identity status, so anything with an inside address is callable. The Best 30 directory phone shows as a "Facility switchboard".

### (b) TCHO Chocolate (saved) and "Connect" (live) at 3100 San Pablo Avenue

| Record | IDs |
|---|---|
| TCHO (saved) | Facility `fac_04723d92959b41f9bf05` "3100 San Pablo Avenue, **Suite 170**"; org `org_b21edeb348e265b09111` (domain `tcho.com`). Sources: `src_5551d46fb32f1060383e` (Our Factory, 2021-09-30). Evidence: `ev_0a4ac41a64d0467ea7fa` (JSON-LD streetAddress), `ev_2ec742fbc15840eca150`, `ev_2266baff18e64c33b6c1`, `ev_0c57a11f509844eea06c`, `ev_00219497924b47cea0c7`, `ev_4bef6ea5a34b4be7b227`, `ev_24ce0282c4d744338951`. Routes: `rt_bb987c97627645388e7b` (844), `rt_8a8aab2e219b4688b97c`. |
| Connect (live) | Facility `fac_e689d079857c48fcb25d` "3100 San Pablo Avenue" (no suite); org `org_5a638a128ca67348f107` "Connect" (domain NULL); source `src_92faf62c6429cffb43b4` (`tcho.com/pages/connect`, title "Connect"). Evidence: `ev_81fe4d5d3c264241b6b4` (address), `ev_e834c7153df344dba502` (chocolate), `ev_72a6e7ce697140079696` (type from the nav fragment "careers TCHO Factory Tours We've pr"), and emails `ev_6883298d1c8544f09115`, `ev_4155a526aa1e4830b261`, `ev_cd0ff5f13e7540e4aaad`. Routes: `rt_38eafd2c12144ccd874c`, `rt_4abf85c68f984148bf2c`, `rt_be0c67fddc95466890c1`. |
| Search results | Fulfillment: `sr_92f8f3ebcfdf4573a8e9` (TCHO), `sr_d0df624f85a340cda382` (Connect). Snack: `sr_65f5bf70eb1f4cbebeb1` (TCHO), `sr_9df0f8b80c0d4b9c8598` (Connect). Saved records: `sr_9c1364a9c916e22ed439` (TCHO). |

**Code path**
1. `businessNameFromTitle("Connect","tcho.com")` returns "Connect", because "connect" is not in `GENERIC_PAGE_TITLE` (`researchUtil.ts:185-186`, `:202`).
2. `discovery.ts:1178` calls `findFacility` (`repo.ts:307-341`):
   - The address key `addr:3100 san pablo ave|94702` does not equal the stored `addr:3100 san pablo ave ste 170|94702`. `facilityKeys` (`repo.ts:288-301`) uses `normalizeStreet`, which keeps the suite (`util/text.ts:49-57`, "suite" → "ste").
   - The row scan (`repo.ts:312-321`) compares the full street.
   - The org-city key and r3 (`:326-339`) need the same `operator_org_id`. Connect got a new org at `discovery.ts:1204-1210`, with `ownDomain = domainMatchesName("tcho.com","Connect")` = false, so no domain was attached and the existing `tcho.com` org was never consulted.

**Why the guards missed:** keys are exact and suite-sensitive; there is no domain or name-similarity signal; and there are only two outcomes, silent merge or a new row.

### (c) The fulfillment search returns TCHO / Connect as company peers; the protein search returns roasters and bakeries

**Fulfillment** (`ss_2cd64428839847f08ee4`, reference brief `brief_c55518e17fdf45f2ae79`). Both rows read: "Like World Pantry, it makes a product in the same family (**consumer packaged goods and gift sets**)". Neither site has kitting or fulfillment evidence; the only overlap is "chocolate".
- The root fact is `ev_e2a41606574b4b0aa58f` (World Pantry org): "## Experts in shipping temperature sensitive products (**e.g., chocolate**, freeze damage)". It is a handled-goods example, stored as "Produces chocolate (published, company-wide, worldpantry.com)" in `criteria_json.derivedFrom`.
- Path:
  1. `extract.ts:1059` (`matchTaxonomy`, `taxonomy.ts:99`, no sentence context)
  2. `company.ts:744` (`recordCompanyTag`, published org evidence)
  3. `brief.ts:167-173` (`collectOperatingFacts` accepts every verified org-evidence row as a fact)
  4. `discovery.ts:199-271` (`deriveCriteria`: `productTerms` and `refProducts` gain "chocolate")
  5. `matching.ts:144-169` (`refProductKeys` ∋ chocolate)
  6. `matching.ts:212-218` (`familyHit`, so `sameFamily`)
  7. `matching.ts:236-239` (`company_peer` with **zero** step overlap; TCHO's "wrapping" is not a criteria step)
  8. `matching.ts:349` prints `pc.refProducts.slice(0, 2)`, which is hint-ordered (`discovery.ts:277-281`), so it says "consumer packaged goods and gift sets" rather than the actual overlap.
  9. `matching.ts:282-294`: `sharedWorkflowFor` falls back to the site's own steps ("Wrapped product into retail cases") or `FAMILY_FALLBACK` ("Packaged confections into cases"). The label says "shared", but nothing is shared.
- **Why missed:**
  - `universalOnly` (`matching.ts:203-206`) only blocks CPG-family terms, not client examples.
  - No rule says a service reference (3PL / co-packer) needs a work-step overlap.
  - The reason and shared-workflow text are not derived from the overlap.

**Protein** (`ss_7101473279534ccaa518`, reference brief `brief_a7264a4124744d5f8136`). Four rows are workflow comparisons on weak overlaps:
- `sr_9b8aead4a700493ebc7f` McLaughlin (roasting)
- `sr_d76a2b4340134e93b72e` Peerless (roasting)
- `sr_c29fb09b615649339618` Firebrand (baking, slicing)
- `sr_816e12419f134655b863` Best 30 (baking)

The reference evidence: `ev_f631bf123c6549be8854` (roasting), `ev_fed3c06946ef4e3ab141` (baking) and `ev_a267de4003054b6ab72a` / `ev_7f9493a54b634eaea4c8` (slicing) all quote the **product name** "Sliced Oven Roasted Turkey Breast" in the heyzine PDF catalog. "Specialty foods" comes from `ev_a3fd806d5b844f99874a` ("originally Engelhart Gourmet Foods, Inc.") and `ev_cdf51f6ca8c643e68599` ("the Specialty Food Association Hall of Fame").

- Path:
  1. `taxonomy.ts:351` ("roasted" is a roasting synonym) and `:353-364` ("oven" is a baking synonym)
  2. `company.ts:672` (`recordSiteTag`: the PDF printed the Fairfield address, so every tag became site-level)
  3. `deriveCriteria` adds baking and roasting to `workSteps` and "specialty foods" (family `cpg_fulfillment`) to `productTerms`
  4. `matching.ts:220`: `universal = … || [...pc.criteriaFamilies].some(f => UNIVERSAL_FAMILIES.has(f))`. One customer-descriptor family makes the whole search family-agnostic, so `familyCompatible` (`:221`) is always true.
  5. `matching.ts:238` labels the row `workflow_comparison`.
- The intent comment at `matching.ts:119-126` ("slicing loaves is not slicing deli meat") is defeated by `some`.
- The same weakness is in `brief.ts:374-428` (`findPeers`), which has no universal-family guard. True Story's brief lists "Mariani — Camp Hill site: Same product family … makes **ecommerce orders**" as a company peer, and both coffee roasters plus Mary's as workflow comparisons.

### (d) Evidence that should never have promoted a claim

| Claim | Evidence | Where it surfaced | Path |
|---|---|---|---|
| "Produces seafood" | `ev_0a89effde395401880bf` (Mary's org; FAQ: "…from peanuts, tree nuts, milk, egg, wheat, soy, **fish, shellfish** and sesame.") | Snack criteria `derivedFrom` "Produces seafood (published, company-wide, FAQ)" and `productTerms` ∋ seafood; hypothesis tag on `fac_1c2aca6987dd4ebbb4b5`; brief tag list | `taxonomy.ts:140` (fish / shellfish synonyms), `extract.ts:1059`, `company.ts:744-745`, `brief.ts:167-173`, `discovery.ts:199-271`, `brief.ts:179-198` (`describeFact`) |
| "snacks" from Markdown nav | `ev_f780927e3df34d09aa34` (FAQ page) and `ev_54b4bda3039a4096ba6f` (shop contact page): "- [Snack Generator](…)"; Mariani `ev_95ce58e571514bef98bd`: "+ [Snack Packs](…)" | Snack criteria "Produces snacks (published, company-wide, Contact)"; the Sources panel cites the nav link | `extract.ts:1048-1063` runs on raw Markdown (link text and URLs); `taxonomy.ts:565` `quoteAround` returns the nav line as the "sentence"; `company.ts:744` |
| "snacks" from a jobs perk | `ev_9a9c5b5f077f4355b693` ("- 40% discount on all the food and snacks we sell!"), stored at **facility** scope with tag `product=snacks` published. **In this snapshot the row is on `fac_6dde0ad001ac4eeb85ee` "Mariani — Camp Hill site"** (the WorldPantry jobvite posting `src_9cd114cfd72a29eb2afc`, location 480 Terminal St). The Newark facility `fac_ee3a6fbdfbe442fab992` has no snacks tag. The same page also yields `ev_af21d8765e16446c97e6` (tea from "webstores including … Celestial Seasonings **Tea**") and `ev_e2c9b3bbf5854ad78263` (ecommerce from company boilerplate). | Camp Hill site profile; True Story brief peer | `company.ts:646-648` (`establishesSite` because the job text says "warehouse"), one address so `company.ts:672` `recordSiteTag` for every hit (`persistResearch.ts:92`, `:111-113`) |
| "snacks" from a magazine name | `ev_80a1e1d20bfc46f09c53` ("This article is an excerpt from the October 2024 issue of **Baking & Snack**.") | Mary's org facts | as above |

**Why missed:**
- Taxonomy hits are filtered only by phrase-level `exclude` regexes (`taxonomy.ts:470-485`). There is no sentence-role check (allergen list, perk, title, client example, negation, instruction).
- Quotes are not markdown-stripped.
- There is no scope downgrade for job-posting or company boilerplate on single-address pages.

The simulation found further rejects of the same kind (§4.5): "pails" from "bucket elevator", "consumer packaged goods" from an FDA URL `cpg-sec-…`, "sausages" from an image file name, "cooking" from a URL slug, "pallets" from a job requirement ("forklift, pallet jack"), "cartons" from a returns instruction ("Enclose the slip in the carton"), "production_plant" from "made from plants", and "protein" from a nutrient claim.

### (e) Contacts and the "Mariani — Camp Hill site" facility

| Record | IDs | Path / why missed |
|---|---|---|
| "**Before Madhu Bangalore**" (automation engineer) | Contact `ct_83918935484843bb81f5` (org Mary's, facility NULL); evidence `ev_982046a1d2f6443f95ad` ("Before Madhu Bangalore, automation engineer, arrived at Mary's Gone Crackers…"). Shown in Mary's brief `whoKnowsTheWork.contacts` as **published**. | `extract.ts:596-604` (`PERSON_NAME` takes up to three capitalized words; `NAME_THEN_TITLE_RE`); `validName` (`:641-658`) checks `NAME_STOPWORDS` (`:455-594`), and "before" is not in it (it appears only in `NOT_ORG_START` at `:856`, used for organizations). Then `company.ts:750` (`recordPerson`) and `brief.ts:301-331` (`contactRows` includes org-level contacts; status "published"). |
| "**Camp Hill**" as a person ("Operations") | Contact `ct_2c4e37dfe0994c1e8517` on `fac_6dde0ad001ac4eeb85ee` (org World Pantry); evidence `ev_8915903cf8c148ba988e` ("Operations Camp Hill, Pennsylvania") | `extract.ts:606-609` (`TITLE_THEN_NAME_RE`); `cleanTitleBefore` (`:690-710`) accepts a lone "Operations" (the one-word guard at `:708` lists manager / lead / head / … but not operations). `validName` has no place-name check: the facility's own city, and a following ", Pennsylvania". |
| "**Mariani — Camp Hill site**" and "Mariani — Kansas City site" | `fac_6dde0ad001ac4eeb85ee`, `fac_7aad9c6729b34f3b8d30`. Addresses `ev_62acf13b6f934d219587` and `ev_4758f786449e4086af08` come from `mariani.com/pages/satisfaction-guarantee` (returns addresses printed as "WorldPantry.com®/Mariani Returns …"). Camp Hill also has `ev_ac9934fba62047798c58` from the WorldPantry jobvite posting. | `company.ts:409-442` (`pageOrg` by domain: Mariani is a loose "related" partner in World Pantry's org set), `:646-648` (`establishesSite` via domain), `:652-662` (`upsertFacility`, name `${opName} — ${a.city} site` at `:655`, with the page owner as operator). It assumes the domain owner operates any printed address. Nothing checks for a policy or returns page or for conflicting employer sources. |

### (f) Firebrand: footer number labeled "Facility switchboard"; 2022 equipment shown with November dates

| Record | IDs |
|---|---|
| Footer number | Route `rt_ed5eb421ddd64319b171` (`facility_switchboard`, label "Company number (site footer)", `source_date` 2026-11-18); phone evidence `ev_a7043cda6f8843fc8cd9` (quote "(510) 868-0142" only); source `src_d779e7159c79d108c469` (`firebrandbread.com/contact`, `published_at` NULL, retrieved 2026-11-18). The `next_action` of `sr_c11ed3c7d4a649229564` (snack) and `sr_c29fb09b615649339618` (protein) reads "**Facility switchboard** (510) 868-0142 · **published Nov 18, 2026**". The saved-records row `sr_eda1be863093cb81d518` reads "Company number (site footer)". The same number carries two labels. |
| 2022 equipment | `ev_88697a114f3546cbbd39` (flow wrapping), `ev_4d956c3f8c3f45a1b0fc` (slicing), `ev_f4d2bdc4f64a467da848` (mixing), plus `ev_1fdc3098daea4bfea402`, `ev_5c36555f2dfd443082ee` and `ev_963cc0b22e254894a98d`; source `src_bae20776b2d557f8e275` / `src_2e69bd14ba4c13430dcb` (published 2022-09-20, retrieved 2026-11-18); `evidence.retrieved_at` NULL |

**Code path**
- Route type: `src/lib/saved/corpus.json:265` hard-codes `routeType: "facility_switchboard"` next to the label "Company number (site footer)". `repo.ts:618-626` (`upsertRoute`) never updates `route_type` on an existing row, so editing the corpus alone will not repair saved workspaces.
- For live research, `persistResearch.ts:224-231` (`routeTypeForPhone`) returns `facility_switchboard` for any non-direct, non-corporate number near an address. That covers toll-free numbers (Somersault `rt_fbfdb56b9a1b49359fb5`, Courage `rt_479f93d74b014e7ca5da` via the corpus) and directory numbers (`rt_dbac248bd7034614817e`).
- Date wording:
  1. `saved/load.ts:202` sets `date = dateOnly(publishedAt) ?? dateOnly(retrievedAt)`, losing which kind of date it is.
  2. `brief.ts:345-357` (`routeSummary`) prints `PROVENANCE_WORD[provenance]` + date. `PROVENANCE_WORD` (`researchUtil.ts:220-228`) maps saved and live to "published", so a **retrieval** date is called "published".
  3. `discovery.ts:560-573` (`nextActionFor`) stores that string.
- Chips:
  - `components/research/matchFields.ts:99-101` (`claimDate = retrievedAt || source.retrievedAt || source.publishedAt`) shows "Nov 18, 2026" for a 2022 document.
  - `SavedSearchView.tsx:71-79` (`resultDate`) shows the newest retrieval date.
  - The publication date appears only in the tooltip (`matchFields.ts:107-117`).
  - The reason (`matching.ts:324-345`) is present tense with no "as documented in 2022".
  - The simulation found **23** match-evidence rows whose chip shows a Nov 2026 retrieval date for a 2021–2026-03 source: Firebrand 10, TCHO 6, Peerless 4, Almanac 3.
- `evidence.observed_at` itself is "published ?? retrieved" (`migrations.ts:225`).
- Live `web_fetch` can return a cached `retrieved_at`. bakingbusiness `ev_982046…` is dated 2026-05-10 for a 2026-11-19 run and is shown as if it were a fresh retrieval.

### (g) World Pantry Newark opener asks "who oversees packaging" at an unverified site

Brief `brief_c55518e17fdf45f2ae79`, facility `fac_ee3a6fbdfbe442fab992` (no street address, type unconfirmed, location evidence `ev_d86b7fb0c3314b5288e8` "F.O.B. Newark, CA"). The brief's own key unknown says "Site unconfirmed: what happens at Newark, CA and who operates it is not verified".
- `switchboardOpener` is "Who oversees packaging at the Newark site?"
- The operator question is the batch hint "Who oversees packing when the same assortment runs for several customers?"
- `nextStep` is "…ask for the fulfillment or kitting operations lead at the Newark operation."

**Path**
- `brief.ts:679-690` calls `buildTalkTrack` with the city and facility type only, and with `hints.operatingQuestion` used verbatim (`batch/definitions.ts:66`).
- `talktrack.ts:43-50` always produces "Who oversees {area} at {where}?".
- `keyUnknown` (`brief.ts:719-720`) is computed but never consulted.
- `nextStep` uses `targetRoles[0]` = `hints.targetRoleHint` (`brief.ts:661`, `:731-746`; `definitions.ts:67`).

**Grammar:**
- `brief.ts:644` produces "`Is ${handling} done by hand today?`" even when `handling` is a pack format: "Is sealed retail packs done by hand today?" (True Story).
- `brief.ts:657` produces "`${cap(t.value)} at this site?`": "Bags at this site?", "Pails at this site?", "Variety packs at this site?".
- Match openers go through the same talk track (`discovery.ts:1462-1493` `openingQuestionFor`).

### Additional defects found while tracing (not in the brief)

1. `matchKindFor` maps cross-family product-only overlap to `workflow_comparison` (`matching.ts:238`). TCHO and Connect in the snack search have no shared step.
2. `brief.ts:374-428` `findPeers` has no universal-family guard and no identity guard (Mariani Camp Hill as a True Story "company peer").
3. A second ambiguous duplicate: `fac_3df9779fcdf141c48a22` "True Story Foods — Fairfield site" at **2575** Courage Drive, from a LinkedIn event post (`ev_6d55c332e4fe42aab7b5`: "🌭 2575 Courage Drive … 11am-2pm Free hot dogs"), 100 numbers from Courage's **2475** Courage Drive, in the same org set.
4. A silent-merge risk: `repo.ts:330-339` (r3) treats the same operator and city with a missing street on one side as the same site. That needs a review outcome, not a merge.
5. `persistSavedSearch` (`discovery.ts:681-756`) deletes and re-inserts `search_results` on every retry with new ids. Rep review decisions keyed on `search_results.id` would be lost.
6. A Courage job-posting requirement ("forklift, pallet jack", `ev_f441130bf46045bf8d8b`) shows in the True Story brief as a *published* work step: "Pallets (courageproduction.com, Nov 19, 2026)".

---

## 2. Rules (general; no company names)

Each rule is pure and deterministic. It takes stored fields (and, for new runs, the page document) and returns `{status, reasonCodes[], details}`. Rules are versioned (`CREDIBILITY_RULES_VERSION = 1`). Proposed home: `src/lib/research/validate/{identity,duplicates,evidence,classify,contacts,routes,dates,openers}.ts`, called from the write paths and from the revalidation pass (§3).

### 2.1 Facility identity

The page title, the address and the phone are never enough on their own. An identity resolves to an operator or site name through one of these bases, checked in order:

| # | Basis | Rule | Outcome |
|---|---|---|---|
| I0 | Rep / call confirmed | A rep-confirmed name, a manual record, or a reached-person call on the facility | Eligible; never re-evaluated |
| I1 | Curated saved record | Corpus facility with hand-checked quotes. **No street address** gives `site_unverified` | Eligible / needs review |
| I2 | **List, directory or map page** | Title matches `^(best\|top) \d+`, "with reviews", "near me", "directory", "listings", "(interactive\|properties\|site) map", "companies in", **or** the domain is an aggregator / platform (yellowpages, yelp, buzzfile, manta, linkedin, …) and the path is **not** a single-profile path (`/mip/`, `/biz/`, `/business/`, `/company-profile`, `-\d{5,}`) | **Needs review** `directory_or_map_page`. Keep the source; offer a suggested name if a Title-Case name is printed next to the address ("Fortune Cookie Factory"), but never auto-apply it |
| I3 | Policy / returns / shipping page | URL path such as `/satisfaction-guarantee`, `/returns`, `/shipping`, `/policies` | Needs review `returns_or_policy_address`. The domain owner is not shown to operate it |
| I4 | Social post / event | Social domain plus event signals (times, "free", "first come", "join us") | Needs review `event_or_post_address` |
| I5 | Operator conflict | Another source for the same address names a different employer or org (a job-posting title naming another org), and the operator is not named | Needs review `operator_conflict` |
| I6 | Valid single-business listing | Platform plus single-profile path. Name = first title segment, which must also be printed in the passage with the address when text is available | Eligible `single_business_listing` |
| I7 | Own site | `domainMatchesName(domain, name)` where the name is **not** the bare domain label | Eligible `own_site_title` |
| I8 | Generic label, domain label or tagline | Generic label (extended: connect, contact, about, our story, careers, shop, team, news, wholesale, …), a name equal to the lowercase domain label, or a tagline (≥4 words, starts with The/A/Our/We/Your or uses praise words, no domain match). Resolve: **(i)** an existing org with the same domain gives that operator (`domain_org`); **(ii)** a name printed on the page whose compact form equals the domain label, or prefixes it and appears ≥2 times (`page_text`). Otherwise needs review | Eligible (with a display rename) / needs review |
| I9 | Third-party article | The title names a business that is printed in the page body within ~300 characters of the address | Eligible `named_with_address`; otherwise needs review `unresolved` |

The resolved name goes in `display_name`. The original `name` and the page title are kept, and the title is stored as an alias with its source.

**Positive controls:**
- Data: Somersault `/mip/` (I6), Meatco's own-site title (I7), TCHO / Peerless / Firebrand curated (I1).
- `tests/discovery-review-fixes.test.ts:83-97` must keep passing: "Contact Us – McLaughlin…", "Peerless Coffee - Yelp" (single listing), "About Us – Acme Snacks" on a news site (I9).
- Synthetic control: the Somersault URL classifies as a single listing; the Best 30 and map URLs as list / map.

**Negative fixtures:** Best 30 (I2), Interactive Properties Map (I2), Camp Hill / Kansas City (I3 + I5), True Story 2575 (I4). Name resolution: Connect → TCHO Chocolate (I8-i), framani → Fra' Mani and the tagline → Hodo (I8-ii).

New runs: `evaluatePage` computes identity **before** `upsertOrganization`. A needs-review site is still stored (source and reason kept) with `review_status = needs_review`. It is listed under **Needs review** and never counted as eligible or callable. The cited-passage case is handled because I2 looks at the title and URL, not the address count.

### 2.2 Duplicates across live and saved

Signals for each pair in the same ZIP (or city + state):
- **Base address:** strip units (Suite / Ste / Unit / # / Bldg / Fl / Pillar / " - …"), drop the letter suffix on the house number ("651B" → 651), and normalize ordinals ("Eighth" → "8th").
- **Domains:** facility website, operator / brand domains (after identity resolution), and non-platform source domains of the address evidence.
- **Resolved operator** and org-set relation.
- **Name similarity** (token Jaccard on display names).

| Outcome | Condition | Action |
|---|---|---|
| **Same site** | Same base address **and** (same resolved operator **or** shared domain) | Write a `facility_links` row (`same_site`, auto). Canonical = rep-confirmed > curated > more evidence > older. The other record becomes `review_status = linked`: shown on the canonical facility, with both evidence trails and the search memberships of both. **No row is merged or deleted.** |
| **Ambiguous** | Same base address with an unknown or missing operator and no distinct domains; **or** the same street with house numbers within 100 and a related operator or shared domain; **or** the same operator and city where one side lacks a street | `possible_duplicate` link. The newer or uncurated record goes to needs review; a curated record keeps its status with a note |
| **Distinct** | Same base or same block, but different resolved operators with their own distinct domains | No link; both stay. A rep "not the same site" decision is stored and wins on every pass |

**Positive controls:**
- Data: Firebrand (707 W Tower) and Almanac (651 W Tower) are neighbors with distinct domains, so both stay. Union City (returns center) and Newark stay distinct (different cities, different roles).
- Synthetic: "100 Main Street, Suite 5" + "Suite 9" with different domains → **distinct**.

**Negative fixtures:** TCHO ↔ Connect → **same_site** (canonical TCHO). Courage 2475 ↔ True Story 2575 → **ambiguous** (True Story goes to review). Also, new runs must stop the r3 silent merge (`repo.ts:330-339`) and route it to "ambiguous".

### 2.3 Evidence acceptance

Applies to operating fields (`product`, `work_step`, `pack_format`, `process`, `facility_type`). The excerpt is first **markdown-stripped**: link targets, image targets, URLs, list and heading markers and `title:` / `meta-*:` prefixes are removed, and link text is kept. The claimed term must then be found in the stripped text.

| Verdict | Rules (first match wins) |
|---|---|
| **Rejected** (never promotes) | site boilerplate / footer ("Built with", ©, cookie or privacy text); term only inside a URL or image file name; navigation link on a third-party domain; **negation** within 25 characters before the term, "no-" prefix, or "X are not allowed"; **allergen / ingredient list** (≥3 allergen nouns, or after "contains / may contain / ingredients"); **nutrient claim** ("more / grams of / high in protein"); **job perk or requirement** (discount, benefits, skills, certifications, forklift, pallet jack); **publication / magazine / award / association title** after "issue of / excerpt from" or before "Association / Hall of Fame"; **instruction to the reader** (imperative opening: enclose, wrap, ship, return…); **client / handled-goods example** (product after "e.g. / such as / including" in a service sentence: ship, store, handle, fulfill, manage, webstores); equipment compound noun ("bucket elevator"); botanical or power "plants" |
| **Weak** (kept and shown, but cannot by itself make a supported match; rep can confirm) | own-domain site-menu link (catalog hint); own-domain image caption; term only inside a business or brand name (after removing org names, aliases and Title-Case spans with corporate suffixes); heading, title or product-name-only text; product-name descriptor for a process ("Sliced Oven Roasted…"); question without an answer; event / promotion post; company-description sentence stored at site scope; navigation fragment |
| **Accepted** | everything else: an affirmative excerpt. Explicitly accepted: equipment-inventory lines with prices (dated records), filing form fields ("DESCRIPTION OF … OPERATIONS Cookie and Cracker Manufacturing"), curated saved paraphrases, and rep- or call-confirmed evidence (always accepted, never re-evaluated) |

Scope rule: a company-description or job-boilerplate sentence on a single-address page is stored at **company** scope, not as a site fact.

Effects on the fixtures:
- Rejected: seafood (allergen), "Baking & Snack" (magazine), the jobs perk, WP chocolate (client example), Courage pallets (job requirement), cartons (instruction), Hodo protein (nutrient) and "plants" (botanical), framani cooking (URL slug), Courage sausage image (file name), Mary's CPG (FDA URL), pails (bucket elevator).
- Weak: the "Snack Generator" / "Snack Packs" menus, Somersault's H1, and the product-name roasting / baking / slicing.

**Positive controls:**
- Data, kept accepted: Mary's site-level "specializes in producing … crackers", "gluten-free cracker maker operates a 435,000-square-foot facility in Reno", "produces 42 bags of snacks a minute" (keeps **snacks**), case packing / cartoning / bagging, and Firebrand's 2022 equipment lines.
- Synthetic: a valid site excerpt and an equipment line are accepted; an own-domain menu link is weak; a third-party menu link, allergen list, negation, perk, magazine and client example are rejected.

### 2.4 Match classification

Inputs: accepted site evidence (strong profile), accepted + weak (weak profile), and criteria rebuilt from the reference's **accepted** facts plus the rep's request (batch hints and query-text terms always stay). Family scoping is fixed: a customer-descriptor family (`cpg_fulfillment`) makes a search family-agnostic only when it is the **only** family (`every`, not `some`). A search is a **service search** when its facility types are all fulfillment / co-packer / distribution, or when the reference's own products are only customer descriptors.

| Kind | Requirement |
|---|---|
| `company_peer` | Same product family (accepted). For a service search it **also** needs a shared work step (work_step / pack_format, not process) |
| `workflow_comparison` | A shared **work step** (not a process such as baking or roasting) at the site, family-compatible |
| `product_comparison` (new) | Comparable product only, no shared step (TCHO in the snack search). Never used for service searches |
| not a match | Process-only overlap across families; product-only overlap in a service search; overlap only through rejected evidence |

Result review status: `eligible` (basis on accepted evidence and facility eligible), `needs_review` (basis only weak, or facility identity / duplicate under review), `linked` (shown on the canonical facility), `unsupported` (basis only rejected, or no longer a criterion; the row is kept but hidden behind "Removed by validation (N)").

The reason text comes **only** from the overlap ("makes chocolate; no shared work step documented"). `shared_workflow` comes only from overlapping steps and is null for product comparisons. Counts, filter chips and row labels read the same `kind` / `review_status`. The same rule replaces `findPeers` in briefs.

**Positive controls:** Firebrand remains a company peer for the snack search (bread / baked goods + baking / mixing, all accepted, documented 2022). TCHO remains a **product comparison** for the snack search.

### 2.5 Contact names

| Check | Outcome |
|---|---|
| First token is a closed-class word (before, after, when, while, since, as, during, according, per, by, with, for, from, the, …) | Needs review `malformed_name`, with a suggestion (drop the token when ≥2 tokens remain): "Madhu Bangalore". Never recommended until confirmed |
| The name equals the facility's city, or the excerpt prints "<name>, <State>" | Rejected `place_name` (kept for audit, not shown as a contact) |
| One token | Eligible, labeled "(first name only)" |
| `full_name` NULL | `role_only`: "Role to ask for: Packaging lead (no name published)" |
| Rep / call / manual provenance | Never downgraded |

Controls: Dan Robinson, Nate Lindsay and Phil Gatto stay eligible; Shaun is labeled first-name only.

### 2.6 Route types

New `route_type` value **`company_line`** ("Company line": a general or company number, site not stated). The order of checks:
1. `manual` / `call` provenance or a rep-confirmed route: unchanged, never downgraded.
2. `direct_line` / `referral`: unchanged.
3. A label saying corporate / headquarters gives `corporate_office`.
4. A label saying footer / company number / general / customer service / wholesale / sales / orders / main number / "no site stated" gives `company_line`.
5. A toll-free number without a site label (plant, factory, facility, warehouse, bakery, roastery, brewery, taproom, office phone, front desk) gives `company_line`.
6. A number listed on a platform / directory gives `company_line`.
7. A number printed **with this site's street address on the operator's own page** (same source as the address evidence, address in the quote or on the contact / about page) gives `facility_switchboard`.
8. Otherwise `company_line`.

Ranking: `company_line` = 70, between switchboard (80) and corporate (60). It stays callable; only the label changes.

Origin is separate from type:
- **Published:** saved / live provenance with a source.
- **Rep-confirmed:** manual provenance or evidence status `rep_confirmed`.
- **Call-confirmed.**
- **Apollo:** unverified until confirmed.

The summary reads, for example, "Company line (510) 868-0142 · listed on firebrandbread.com · page date unknown, retrieved Nov 18, 2026".

Controls: Peerless "Office phone", Almanac "Taproom line", Meatco and Fra' Mani stay `facility_switchboard`. Mary's direct line stays. Firebrand, McLaughlin, Courage (800), TCHO (844), Somersault (877) and WP (866) become `company_line`.

### 2.7 Dates

Every displayed date carries its kind:
- **Source date:** `sources.published_at`, from the page, filing or `page_age`. Shown as "dated Sep 20, 2022"; when older than 12 months **and** about equipment, work steps, capability, facility type or a person's title, shown as "**documented in 2022**".
- **Retrieval date:** `evidence.retrieved_at ?? sources.retrieved_at`. Shown as "retrieved Nov 18, 2026", with "(cached copy)" when web_fetch returned a `retrieved_at` older than the run.
- **Rep confirmation:** "confirmed by rep Nov 20, 2026" (manual or call provenance, from `updated_at` / activity).
- **Unknown:** "page date unknown".

Chips show the source date first and the retrieval date second (replacing `claimDate` retrieval-first, `matchFields.ts:99-101`, and `resultDate`, `SavedSearchView.tsx:71-79`). Route summaries stop calling `source_date` "published". The kind is derived at read time from the route's evidence → source (`routeViews` already joins it, `read.ts:212-224`), so no stored text needs rewriting. Match reasons for old documents use the past-tense qualifier: "A 2022 City of Alameda record lists a flow wrapper and bread slicer."

### 2.8 Openers and questions

- The **site is verified** only when the facility has a street address, a verified type, and identity status eligible. If not, the switchboard opener and next step become a site question built from the location evidence: "Hi, this is Nick with Formic. I saw **Newark listed as a shipping point for World Pantry**. Does your team operate a site there, and who could confirm what work happens there?" The `operatingQuestion` hint moves to the follow-ups, and the next step becomes "Call the corporate line (516) 518-4781 and ask who operates the Newark shipping point."
- For an identity-under-review match row, the opener asks the identity question ("Is this {suggested name} at 221 7th St?"), never a packing question.
- Grammatical templates:
  - A work step: "Is {step} done by hand today?"
  - A pack format: "How do {format} get filled and into cases today — by hand or on a machine?" / "Are products packed in {format} at this site?"
  - Questions are never generated from rejected or weak facts (no "Once the seafood come off the line…").

---

## 3. Data model and repeatable revalidation

### 3.1 Migration 3 `credibility_review` (additive; nothing dropped or rewritten)

```sql
ALTER TABLE facilities ADD COLUMN review_status TEXT NOT NULL DEFAULT 'eligible';   -- eligible | needs_review | linked
ALTER TABLE facilities ADD COLUMN review_reasons_json TEXT NOT NULL DEFAULT '[]';   -- [{code, text, ruleVersion}]
ALTER TABLE facilities ADD COLUMN identity_basis TEXT;                              -- rep_confirmed|curated|single_listing|own_site|domain_org|page_text|named_with_address|unresolved
ALTER TABLE facilities ADD COLUMN display_name TEXT;                                -- resolved name; NULL = name (original kept)
ALTER TABLE facilities ADD COLUMN reviewed_at TEXT;
ALTER TABLE facilities ADD COLUMN review_rules_version INTEGER;

CREATE TABLE IF NOT EXISTS facility_links (
  id TEXT PRIMARY KEY,
  facility_id TEXT NOT NULL REFERENCES facilities(id),
  canonical_facility_id TEXT NOT NULL REFERENCES facilities(id),
  relation TEXT NOT NULL,          -- same_site | possible_duplicate | distinct
  origin TEXT NOT NULL,            -- auto | rep
  signals_json TEXT NOT NULL,
  rules_version INTEGER,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE (facility_id, canonical_facility_id)
);

ALTER TABLE evidence ADD COLUMN acceptance TEXT;          -- accepted | weak | rejected (NULL = not yet validated)
ALTER TABLE evidence ADD COLUMN acceptance_reason TEXT;
ALTER TABLE evidence ADD COLUMN scope_override TEXT;      -- 'company' when a site-tagged row is company boilerplate

ALTER TABLE search_results ADD COLUMN review_status TEXT NOT NULL DEFAULT 'eligible'; -- eligible | needs_review | linked | unsupported
ALTER TABLE search_results ADD COLUMN review_reasons_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE search_results ADD COLUMN original_json TEXT; -- first-seen {match_kind, match_reason, shared_workflow, next_action}
ALTER TABLE saved_searches ADD COLUMN eligible_count INTEGER;
ALTER TABLE saved_searches ADD COLUMN review_count INTEGER;

ALTER TABLE contacts ADD COLUMN name_status TEXT;         -- ok | first_name_only | role_only | needs_review | rejected
ALTER TABLE contacts ADD COLUMN name_review_reason TEXT;
ALTER TABLE contacts ADD COLUMN suggested_name TEXT;

ALTER TABLE contact_routes ADD COLUMN route_type_original TEXT;  -- set once, when the pass first changes route_type
ALTER TABLE contact_routes ADD COLUMN route_type_reason TEXT;

CREATE TABLE IF NOT EXISTS review_decisions (          -- rep decisions always win over rules
  id TEXT PRIMARY KEY,
  subject_type TEXT NOT NULL,   -- facility | search_result | evidence | contact | route | facility_link
  subject_key TEXT NOT NULL,    -- facility id; '<saved_search_id>|<facility_id>' for results (ids change on retry)
  decision TEXT NOT NULL,       -- confirm | reject | rename | link | unlink | retype
  value_json TEXT, note TEXT, decided_at TEXT NOT NULL,
  UNIQUE (subject_type, subject_key, decision)
);
```

Type changes (TypeScript only): `RouteType += "company_line"` (label "Company line"), `MatchKind += "product_comparison"`. `match_kind` and `route_type` are TEXT, so no SQL change is needed.

### 3.2 Revalidation pass (`revalidateWorkspace(db, now)`)

- **When:**
  - In `ensureWorkspace` after `loadSavedCorpus` (`batch/bootstrap.ts:29-36`), when `settings.credibility_rules_version` < the code version.
  - After each company-research or discovery persistence, for the touched facilities and searches.
  - After any `review_decisions` write, for that subject.
- **Order:**
  1. Evidence acceptance.
  2. Identity.
  3. Duplicates.
  4. Contacts and routes.
  5. Search results: recompute kind, reason, shared workflow and next action from the current evidence and criteria. Write `original_json` the first time anything changes.
  6. Saved-search counts.
  7. Rebuild brief content with `buildBrief` (deterministic, same `as_of`; the previous `content_json` goes to `audit_log`).
  8. Write the version.
- **Repeatable:** a pure function of (records, rules version, decisions). It writes only the review columns and tables, and updates a row only when a value differs, so a second run is a no-op.
- **Never touched:**
  - IDs, quotes, sources, or evidence `status` (only `acceptance`).
  - Facility `name` (only `display_name`).
  - Contact names, route `status` / retired fields, phone status.
  - DNC, CRM status, `lead_status`.
  - Campaign members, call blocks, call activities, referrals, follow-ups, handoffs, notes, imports.
- **Never downgrade:**
  - Evidence with status `rep_confirmed` / `call_confirmed` or provenance `manual` / `call` / `import` is always accepted.
  - A facility with a reached-person call, a rep-confirmed route or contact, or a rep `confirm` decision has identity `rep_confirmed` and stays eligible.
  - Routes with manual or call provenance keep their type.
  - A facility already in a campaign or with an open follow-up may be flagged needs review, but stays in the campaign. Due callbacks and referrals (queue buckets 1–2) always surface; only queue bucket 3 (research-backed new prospects) skips needs-review facilities.

### 3.3 Counts (distinct facilities) and where they surface

- **Key:** `facility_key = canonical_facility_id` for `same_site` links, else the facility id.
- **Eligible (search):** distinct keys with facility `eligible` **and** result `eligible`, inside the territory, not DNC. Existing customers are counted separately.
- **Callable:** eligible keys whose best route after the route-type correction is a callable phone (`read.ts:262-296`; `company_line` scores 70).
- **Review:** distinct keys with facility or result `needs_review`. Unsupported rows are not counted and appear only under "Removed by validation (N)".
- **Selected:** distinct keys in the UI selection. Review rows have no checkbox until the rep confirms. Selecting a linked row selects its canonical facility. The bar reads "N selected · M outside these filters" with **Review selection**.

| Surface | Change |
|---|---|
| Research reference rows (`components/research/batchRows.ts:205-209`, `resultCountText` `matchFields.ts:165-180`) | "{eligible} eligible · {review} to review" from `saved_searches.eligible_count` / `review_count`. "0 matches" appears only when eligible = 0 and review = 0 after a successful run |
| Matches header and filters (`SavedSearchView.tsx:354`) | Eligible count; kind chips (Company peer / Shared workflow / Product comparison) whose counts equal the rows; a **Needs review** tab; "Removed by validation (N)" disclosure |
| Add to campaign (`campaigns/campaigns.ts:265-327`) | `AddMembersResponse` gains `held: {facilityId, reason}[]`. Needs-review facilities are held (not added) unless the rep adds one deliberately as a verify-site task. Linked ids map to the canonical facility, so adding TCHO and Connect adds one member |
| Queue (`calls/queue.ts:241-312`) | New `excluded.needsReview` list; bucket 3 skips needs-review facilities |
| Facility detail / brief | Review banner with reasons and **Confirm identity**, **Not the same site** and **Use this name** actions (write `review_decisions`); brief site line "Site unverified" with the opener from §2.8 |

---

## 4. Simulation against the snapshot (strict policy)

### 4.1 Facilities (20): before → after

"Callable" is `read.facilityCards` before, and eligible ∧ callable route after.

| # | Facility (id) | Prov · territory | Before | After | Basis / reasons |
|---|---|---|---|---|---|
| 1 | Mary's Gone Crackers — Reno plant `fac_1c2aca69…` | saved · outside | callable | **eligible**, callable | curated |
| 2 | World Pantry — Newark, CA operation `fac_ee3a6fbd…` | saved · outside | callable | **needs review**, not callable | site unverified: no street address; operator at this site not stated (brief keeps the corporate route for the site question) |
| 3 | WorldPantry.com returns center — Union City `fac_760b33c4…` | live · outside | not callable | **eligible** | curated (distinct from Newark) |
| 4 | Courage Production — Fairfield plant `fac_b6077c1c…` | live · outside | callable | **eligible**, callable | curated; note: possible duplicate True Story 2575 |
| 5 | Peerless Coffee & Tea — Oakland `fac_d4bac5d3…` | saved · inside | callable | **eligible**, callable | curated |
| 6 | Firebrand Artisan Breads — Alameda Point `fac_d9cf56aa…` | saved · inside | callable | **eligible**, callable | curated; route retyped to company line |
| 7 | Almanac Beer Co. — Alameda `fac_a45a11ab…` | saved · inside | callable | **eligible**, callable | curated |
| 8 | McLaughlin Coffee — Emeryville `fac_94e328cb…` | saved · inside | callable | **eligible**, callable | curated; route retyped to company line |
| 9 | TCHO Chocolate — Berkeley `fac_04723d92…` | saved · inside | callable | **eligible**, callable | curated; canonical for Connect |
| 10 | Mariani — Camp Hill site `fac_6dde0ad0…` | live · unverified | not callable | **needs review** | address on a returns / policy page (mariani.com); jobvite source names World Pantry, not Mariani |
| 11 | Mariani — Kansas City site `fac_7aad9c67…` | live · unverified | not callable | **needs review** | address on a returns / policy page |
| 12 | World Pantry — San Francisco site `fac_661f0a4f…` | live · outside | not callable | **eligible** | single-business listing (buzzfile `/business/`) |
| 13 | True Story Foods — Fairfield site `fac_3df9779f…` | live · outside | not callable | **needs review** | address from a social / event post; possible duplicate of Courage (same street, 2475 / 2575, related operators) |
| 14 | Connect — Berkeley site `fac_e689d079…` | live · inside | not callable | **linked** → TCHO | generic page title, operator resolved by domain tcho.com; same base address "3100 san pablo ave", shared domain |
| 15 | Best 30 Wholesale Bakeries in Oakland… `fac_94bc51e0…` | live · inside | **callable** | **needs review**, not callable | directory / list page; suggested name "Fortune Cookie Factory" (not applied) |
| 16 | Somersault Snack Company — Berkeley `fac_5ebb0ca2…` | live · inside | callable | **eligible**, callable | single-business listing (positive control); route retyped to company line (toll-free) |
| 17 | The Tofu Everyone Raves About — Oakland `fac_deda8022…` | live · inside | not callable | **eligible**, display "**Hodo — Oakland site**" | tagline; name printed on the page ("Hodo" ×2) matching hodofoods.com |
| 18 | Meatco Inc. 致正肉品 — Oakland `fac_97e912de…` | live · inside | callable | **eligible**, callable | own-site title (positive control) |
| 19 | framani — Berkeley `fac_8e0f3744…` | live · inside | callable | **eligible**, callable, display "**Fra' Mani — Berkeley site**" | domain label; name printed with the address and phone, matching framani.com |
| 20 | Interactive Properties Map — Oakland `fac_dfef62eb…` | live · inside | not callable | **needs review** | map page; the content names other operators (Dreisbach / Lineage / Cool Port) |

Totals: 20 facilities → **13 eligible, 6 needs review, 1 linked**; callable 12 → 10. Inside the territory: 12 → 9 eligible, 2 review, 1 linked.

### 4.2 Search results (20): before → after

| Search | # | Result id | Facility | Before | After | Why |
|---|---|---|---|---|---|---|
| Saved public records | 1 | `sr_6e0735751afa1e762bde` | Peerless | workflow_comparison | **eligible** (saved record) | curated list, not a discovery match |
| Saved public records | 2 | `sr_eda1be863093cb81d518` | Firebrand | workflow_comparison | **eligible** | same; route shown as company line |
| Saved public records | 3 | `sr_85f5197852c0f474d6d9` | Almanac | workflow_comparison | **eligible** | |
| Saved public records | 4 | `sr_fd21ad670a67c5e48ab9` | McLaughlin | workflow_comparison | **eligible** | |
| Saved public records | 5 | `sr_9c1364a9c916e22ed439` | TCHO | workflow_comparison | **eligible** | |
| Snack & bakery | 1 | `sr_c11ed3c7d4a649229564` | Firebrand | company_peer | **eligible · company_peer** | bread, baked goods; baking, mixing (documented 2022) |
| Snack & bakery | 2 | `sr_aa79dadb346b4d0e9ee1` | Best 30 … | company_peer | **needs review** | directory page; cookies / crackers / baking only from a category heading (weak) |
| Snack & bakery | 3 | `sr_b9d12d7ca1a541c1a122` | Somersault | company_peer | **needs review** (identity OK) | "snacks" only in the business name (H1) |
| Snack & bakery | 4 | `sr_65f5bf70eb1f4cbebeb1` | TCHO | workflow_comparison | **eligible · product_comparison** | chocolate / confectionery; no shared work step documented |
| Snack & bakery | 5 | `sr_9df0f8b80c0d4b9c8598` | Connect | workflow_comparison | **linked** → TCHO | same site; shown on TCHO's row |
| Fulfillment | 1 | `sr_92f8f3ebcfdf4573a8e9` | TCHO | company_peer | **unsupported** | "chocolate" is no longer a criterion (World Pantry's only support was a client example); product-only overlap in a service search |
| Fulfillment | 2 | `sr_d0df624f85a340cda382` | Connect | company_peer | **linked + unsupported** | same, and same site as TCHO |
| Protein | 1 | `sr_d184987bf887405a9f11` | framani → Fra' Mani | company_peer | **needs review** | sausages only from an own-domain menu link; "cooking" was a URL slug (rejected) |
| Protein | 2 | `sr_ab9652cc8fd34029a15c` | Interactive Properties Map | company_peer | **needs review** | identity unresolved (map page) |
| Protein | 3 | `sr_66050950d66f4806a392` | Meatco | company_peer | **needs review** | poultry / pork only from own-domain menu links; "ecommerce" was "Built with WooCommerce" (rejected) |
| Protein | 4 | `sr_c29fb09b615649339618` | Firebrand | workflow_comparison | **unsupported** | "baking" is no longer a criterion (the reference's only support was "Oven" in a product name); "slicing" at a bakery is a dry_snack_bakery step, not comparable for a protein search |
| Protein | 5 | `sr_6c778095d5544331b908` | Tofu tagline → Hodo | company_peer | **unsupported** | "protein" was a nutrient claim (rejected) |
| Protein | 6 | `sr_816e12419f134655b863` | Best 30 … | workflow_comparison | **unsupported** (facility also under review) | "baking" only from a category heading |
| Protein | 7 | `sr_9b8aead4a700493ebc7f` | McLaughlin | workflow_comparison | **unsupported** | "roasting" is no longer a criterion ("Oven Roasted Turkey" product name) |
| Protein | 8 | `sr_d76a2b4340134e93b72e` | Peerless | workflow_comparison | **unsupported** | same |

### 4.3 Search-level counts (distinct facilities)

| Search | Before (shown / rows / callable / kinds) | After: eligible · callable · review · linked rows · removed rows · kinds | Criteria terms dropped |
|---|---|---|---|
| Saved East Bay public records | 5 matches / 5 / 5 / 5 workflow | **5 · 5 · 0 · 0 · 0** · 5 saved record | none |
| East Bay snack & bakery plants | 5 matches / 5 / 4 / 3 peer, 2 workflow | **2 · 2 · 2 · 1 · 0** · 1 peer, 1 product comparison | consumer packaged goods (FDA URL), seafood (allergen list), pails (bucket elevator) |
| East Bay fulfillment & co-packing | 2 matches / 2 / 1 / 2 peer | **0 · 0 · 0 · 1 · 1**: "0 confirmed fulfillment peers" with 2 under "Removed by validation" | chocolate (client example) |
| East Bay protein & chilled processors | 8 matches / 8 / 6 / 4 peer, 4 workflow | **0 · 0 · 3 · 0 · 5** | specialty foods (former company name; award name), poultry, baking, roasting (product name) |

Research row labels: Mary's "5 matches" → "**2 eligible · 2 to review**"; World Pantry "2 matches" → "**0 eligible**" (the removed disclosure lists 2); True Story "8 matches" → "**0 eligible · 3 to review**".

### 4.4 Policy decision for the lead: weak product evidence

The strict default treats own-domain **product-menu links** and a **product word that only appears in the business's own name** as weak, so they go to review. The lenient alternative (`U1_POLICY=lenient`) accepts both for *products only* (never for work steps). Its result:

| Search | Strict (eligible · review) | Lenient (eligible · review) | Rows that move |
|---|---|---|---|
| Snack & bakery | 2 · 2 | **3 · 1** | Somersault becomes an eligible company peer |
| Protein | 0 · 3 | **2 · 1** | Fra' Mani (sausages) and Meatco (poultry, pork) become eligible company peers |

Recommendation: keep strict, with a one-click **Confirm** on the review row (a rep sees the menu or name in seconds). If the lead prefers lenient, label those rows "products from the company's site menu / name; work at this address not described". Either way, the spec's nav-link fixture must stay rejected when the link is on a third-party page or when it is the only support for a *work step*.

### 4.5 Evidence verdicts (151 operating rows: 87 accepted, 44 weak, 20 rejected)

**Rejected (20):**
- `ev_0a89effde395401880bf` seafood (allergen list)
- `ev_80a1e1d20bfc46f09c53` snacks (magazine title)
- `ev_9a9c5b5f077f4355b693` snacks (job perk)
- `ev_e2a41606574b4b0aa58f` chocolate (client example)
- `ev_af21d8765e16446c97e6` tea (client example)
- `ev_6227595bdf894e78a6c3` consumer packaged goods (FDA URL)
- `ev_66676d78d0244e4d931e` pails (bucket elevator)
- `ev_bfbe49d11c404e2ea578` crackers (allergen FAQ)
- `ev_8dc63523a2d74b95b3ae` and `ev_149f30d484624e68bbbc` shipping cases ("not allowed")
- `ev_d52c3a511c994d639d89` cartons (reader instruction)
- `ev_e2dccedc8c0740c7b063` chips and `ev_6ff567a2f6604380b890` bags (URL-only)
- `ev_3dca9299f7f444a59746` sausages (image file name)
- `ev_cdf51f6ca8c643e68599` specialty foods (association name)
- `ev_f441130bf46045bf8d8b` pallets (job requirement)
- `ev_bec553fa4cf94a43ba9b` production_plant ("made from plants")
- `ev_7b1dafd0fe93433da0e5` protein (nutrient)
- `ev_7fc7a487c4224e63be5e` ecommerce (boilerplate)
- `ev_21403013ae774a2dbab4` cooking (URL slug)

**Weak (44):**
- 16 own-domain site-menu links: Mary's "Snack Generator" ×2, teapigs ×6, Mariani ×4, Meatco ×2, framani ×2
- 9 business-name-only: Mary's crackers ×7, Somersault snacks, Courage "Engelhart Gourmet Foods"
- 4 "Sliced Oven Roasted Turkey Breast" process descriptors
- 8 headings or titles: Best 30 ×4, Courage poultry, "Cookie and Cracker Manufacturing" (org copy), the World Pantry heading and page title
- 2 questions
- 2 image captions
- 1 event post
- 1 company description at site scope
- 1 navigation fragment ("careers TCHO Factory Tours")

The full per-row list is in `U1-simulation.txt`.

Residual misses the simulation shows the rules do *not* catch (accepted but questionable):
- `ev_fe0fb30c1af0467e98b1` pallets: ingredient storage (generic, ignored by the matcher).
- `ev_3e6f529223cc4b16a8d1` specialty foods: the founder's biography (customer descriptor, cannot create a match).
- Interactive Map product rows: statements about other operators. Identity review covers them.

### 4.6 Contacts, routes, dates, openers, brief peers

- **Contacts (21):**
  - `ct_83918935484843bb81f5` "Before Madhu Bangalore" → **needs review** (suggest "Madhu Bangalore"); removed from Mary's recommended contacts.
  - `ct_2c4e37dfe0994c1e8517` "Camp Hill" → **rejected** (place name).
  - 10 role-only contacts are labeled "Role to ask for … (no name published)".
  - 9 named contacts stay eligible; Shaun is labeled "first name only".
- **Routes (25), 8 retyped to `company_line`:**
  - Firebrand `rt_ed5eb421…` (label "site footer")
  - McLaughlin `rt_e8de6bc7…` ("Company line")
  - Courage `rt_479f93d7…` (toll-free "main number")
  - Peerless wholesale `rt_a9126d65…` (customer service)
  - TCHO `rt_bb987c97…` (toll-free company number)
  - WP `rt_ccf764fc…` ("no site stated")
  - Somersault `rt_fbfdb56b…` (toll-free)
  - Best 30 `rt_dbac248b…` (directory listing). It is also held because its facility is under review.

  Unchanged: 4 site lines (Peerless office, Almanac taproom, Meatco, Fra' Mani), 1 direct line, 1 corporate office (WP 516), and the email routes. Route summary dates change from "published Nov 18, 2026" to "page date unknown · retrieved Nov 18, 2026" for every corpus route without a page date (Firebrand, Almanac, McLaughlin, WP).
- **Dates:** the 23 match-evidence chips listed in §1(f) change to "dated / documented in YYYY · retrieved Nov 18, 2026". Firebrand's flow wrapper reads "documented in 2022 · retrieved Nov 18, 2026".
- **Openers:**
  - World Pantry, before: "Who oversees packaging at the Newark site?" After: "Hi, this is Nick with Formic. I saw Newark listed as a shipping point for World Pantry. Does your team operate a site there, and who could confirm what work happens there?"
  - Mary's and True Story are unchanged (sites verified).
  - Question fixes: "Is sealed retail packs done by hand today?" → "How do sealed retail packs get filled and into cases today — by hand or on a machine?"; "Bags / Pails / Variety packs at this site?" → "Are products packed in … at this site?" (pails disappears once its evidence is rejected).
- **Brief peers:**
  - Mary's: Firebrand is kept as a company peer.
  - World Pantry: TCHO is dropped (no accepted shared family or step).
  - True Story: all 5 are dropped (Mariani Camp Hill under review; Firebrand slicing / baking from a different family; roasters and Mary's had no accepted shared step).

### 4.7 Synthetic controls (labeled test inputs, not workspace data)

- **Evidence:** valid site excerpt → accepted; equipment line → accepted; own-domain menu link → weak; product-name descriptor → weak; third-party menu link, allergen list, negation, job perk, magazine title, client example → rejected.
- **Contacts:** "Dana Ruiz, Plant Manager" → eligible; "After Dana Ruiz" → needs review (suggest "Dana Ruiz"); "Operations Camp Hill, Pennsylvania" → rejected; role-only → labeled.
- **Duplicates:** same base address with a different suite and the same domain → same_site; co-located tenants with different domains → distinct; same base with unknown operator / no domain → ambiguous.
- **Identity:** the yellowpages list URL and the port map → list / map; the yellowpages `/mip/` URL → single listing.

---

## 5. Risks and open points

1. **Heuristic text rules will misfire.** The regex rules are general but brittle: industry-code lines, PDF fragments and non-English pages. Each rule needs fixture tests with both directions. Keep `acceptance_reason` visible in the evidence list so a rep or the lead can see why a row was excluded.
2. **The strict policy empties the protein list** (0 eligible, 3 to review). Reps may read this as a regression. The review tab and the "Removed by validation" disclosure must make the change legible. See §4.4 for the alternative.
3. **Name resolution from page text** (Hodo, Fra' Mani) is heuristic. Show "name from page text" with the original title kept as an alias. A rep **Use this name** / **Reject** decision must win.
4. **Duplicate links could over-link** a brand and its co-packer that share a corporate domain and address. `same_site` needs the same base address plus the same operator or domain, *and* no conflicting own domains. Rep **Not the same site** is stored and permanent.
5. **Retries re-insert `search_results`** with new ids (`discovery.ts:681-756`). Decisions must be keyed `(saved_search_id, facility_id)` in `review_decisions`, and `original_json` re-attached on re-insert.
6. **`upsertRoute` never updates `route_type`** (`repo.ts:618-626`), and the corpus loader runs only on a hash change. The fix for existing workspaces has to be the pass (with `route_type_original`), not a corpus edit alone. Fix `corpus.json:265` too.
7. **Silent merges in `findFacility` r3** (`repo.ts:330-339`) remain for new runs until they are routed through the duplicate rule.
8. **Existing tests encode current behavior** and must be updated deliberately:
   - `tests/discovery-review-fixes.test.ts:83-97` (`businessNameFromTitle`; these are good positive controls and should still pass)
   - `tests/discovery-matching.test.ts:327-343` (the directory test still applies)
   - taxonomy and fixture tests that rely on nav-link or product-name tags
9. **Rebuilding briefs** changes the displayed talk track and peers of saved briefs. Keep `as_of` and log the previous `content_json`.
10. **A discrepancy with the lead's item (d):** the jobs-perk "snacks" row is on "Mariani — Camp Hill site" (`fac_6dde0ad001ac4eeb85ee`), not on World Pantry Newark, in this snapshot. The fix is the same.
11. **The cited-passage case needs the title / URL rule.** The address-count guard cannot see it. The cited text alone (one address, one phone) looks like a one-business page.
