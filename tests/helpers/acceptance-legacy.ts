/**
 * A workspace as the pre-review build stored it (saved-shaped input for the data acceptance suite, spec §6.2).
 *
 * TEST DATA ONLY, on a temp database. The records reproduce the SHAPES the audit found in the saved workspace
 * (docs/audit/analysis/U1-credibility.md §1): the shipped saved corpus, then what the old live research and discovery
 * write paths stored on top of it — organizations and facilities named after page titles, every taxonomy hit stored
 * as published site or company evidence with its verbatim quote, phone numbers near an address stored as facility
 * switchboards (the old corpus had no company_line type), saved searches with the old match kinds, reasons and next
 * actions, and old brief content. Quotes come from the observed-defect page shapes (scripts/lib/mock-anthropic-observed
 * .mjs) so the saved and the newly generated input quote the same text. Invented controls use "(Fixture)" names on
 * *.fixture.example domains with 555-01xx numbers.
 *
 * Nothing here runs a credibility rule: review columns stay at their migration defaults, no facility_links or
 * review_decisions exist, settings.credibility_rules_version is absent and the saved-corpus hash is stale, exactly
 * like a workspace upgraded from the old build. The bootstrap path (ensureWorkspace) is what the tests then run.
 */
import type { DB } from "@/lib/db";
import { addEvidence, setFacilityTag, setSetting, upsertContact, upsertFacility, upsertOrganization, upsertPhone, upsertRoute, upsertSource } from "@/lib/repo";
import { loadSavedCorpus, SAVED_CORPUS, SAVED_CORPUS_HASH_KEY } from "@/lib/saved/load";
import { FIRST_BATCH } from "@/lib/batch/definitions";
import type { DiscoveryCriteria, DiscoveryInput, EvidenceStatus, FacilityType, RouteType, TagKind } from "@/lib/types";
import type { ObservedPage } from "./acceptance";

const RETRIEVED = "2026-11-19T17:30:00.000Z";
const OBSERVED = "2026-11-19";
const AT = "2026-11-19T17:40:00.000Z";

export interface LegacyIds {
  orgs: Record<"marys" | "worldpantry" | "tcho" | "truestory" | "mariani", string>;
  fac: Record<
    | "marysReno"
    | "wpNewark"
    | "wpUnionCity"
    | "firebrand"
    | "tcho"
    | "peerless"
    | "courage"
    | "mclaughlin"
    | "best30"
    | "portMap"
    | "connect"
    | "somersault"
    | "ashby"
    | "westbrae"
    | "hodo"
    | "estuary"
    | "harbor"
    | "campHill"
    | "kansasCity",
    string
  >;
  briefs: Record<"marys" | "wp" | "ts", string>;
  searches: Record<"snack" | "fulfillment" | "protein", string>;
  runs: Record<"snack" | "fulfillment" | "protein", string>;
  contacts: Record<"beforeMadhu" | "campHill" | "nate", string>;
  evidence: Record<"seafood" | "navSnacksFaq" | "navSnacksShop" | "magazineSnacks" | "bagsOfSnacks" | "fdaCpg" | "bucketPails" | "wpChocolate" | "wpKitting" | "perkSnacks" | "marysSiteCrackers", string>;
  routes: Record<"firebrandFooter" | "best30" | "somersault" | "ashby", string>;
}

function id(db: DB, sql: string, ...args: unknown[]): string {
  const r = db.prepare(sql).get(...args) as { id: string } | undefined;
  if (!r) throw new Error(`legacy fixture lookup failed: ${sql} ${JSON.stringify(args)}`);
  return r.id;
}

/**
 * Build the legacy workspace on `db` (must be a fresh temp database). `pages` are the observed page shapes, used for
 * titles and verbatim quotes.
 */
export function buildLegacyWorkspace(db: DB, pages: { urls: Record<string, string>; byUrl: Map<string, ObservedPage> }): LegacyIds {
  const U = pages.urls;
  const page = (url: string) => {
    const p = pages.byUrl.get(url);
    if (!p) throw new Error(`no observed page ${url}`);
    return p;
  };
  /** A verbatim line of an observed page (fails loudly if the fixture text changed). */
  const line = (url: string, startsWith: string) => {
    const l = page(url)
      .text.split("\n")
      .find((x) => x.startsWith(startsWith));
    if (!l) throw new Error(`observed page ${url} has no line starting "${startsWith}"`);
    return l;
  };

  /* 1. The shipped saved corpus, loaded as the old build loaded it. */
  loadSavedCorpus(db, SAVED_CORPUS);
  const orgId = (name: string) => id(db, `SELECT id FROM organizations WHERE name = ?`, name);
  const facId = (like: string) => id(db, `SELECT id FROM facilities WHERE name LIKE ? ORDER BY created_at LIMIT 1`, like);
  const orgs = {
    marys: orgId("Mary's Gone Crackers"),
    worldpantry: orgId("World Pantry"),
    tcho: orgId("TCHO Chocolate"),
    truestory: orgId("True Story Foods"),
    mariani: orgId("Mariani"),
  };
  // Old live company research attached the company's own domain to its organization.
  db.prepare(`UPDATE organizations SET domain = 'marysgonecrackers.com', website = 'https://www.marysgonecrackers.com/' WHERE id = ? AND domain IS NULL`).run(orgs.marys);
  // The old corpus had no company_line route type: every published company number was stored as a facility switchboard.
  db.prepare(`UPDATE contact_routes SET route_type = 'facility_switchboard' WHERE route_type = 'company_line'`).run();
  // An upgrade ships a changed corpus: the stored hash is stale, so the next start reloads it.
  setSetting(db, SAVED_CORPUS_HASH_KEY, "legacy-build-corpus-hash");

  const corpus = {
    marysReno: facId("Mary's Gone Crackers%"),
    wpNewark: facId("World Pantry — Newark%"),
    wpUnionCity: facId("WorldPantry.com returns center%"),
    firebrand: facId("Firebrand%"),
    tcho: facId("TCHO Chocolate%"),
    peerless: facId("Peerless%"),
    courage: facId("Courage Production%"),
    mclaughlin: facId("McLaughlin%"),
  };

  /* 2. Helpers in the old write paths' shape. */
  const sources = new Map<string, string>();
  const src = (url: string, title?: string, publishedAt: string | null = null) => {
    const hit = sources.get(url);
    if (hit) return hit;
    const p = pages.byUrl.get(url);
    const sid = upsertSource(db, { url, title: title ?? p?.title ?? url, provider: "claude", provenance: "live", publishedAt: publishedAt ?? p?.publishedAt ?? null, retrievedAt: RETRIEVED });
    sources.set(url, sid);
    return sid;
  };
  const ev = (
    subjectType: "facility" | "organization" | "contact",
    subjectId: string,
    field: string,
    value: string | null,
    quote: string,
    sourceId: string,
    runId: string,
    status: EvidenceStatus = "published",
  ) =>
    addEvidence(db, {
      subjectType,
      subjectId,
      field,
      claim: `${field}: ${value ?? ""}`.trim(),
      value,
      status,
      quote,
      sourceId,
      observedAt: OBSERVED,
      retrievedAt: RETRIEVED,
      provenance: "live",
      runId,
    });
  /** Site evidence plus its facility tag, as recordSiteTag stored every hit on a one-address page. */
  const siteTag = (fid: string, kind: TagKind, value: string, quote: string, sourceId: string, runId: string) => {
    const e = ev("facility", fid, kind, value, quote, sourceId, runId);
    setFacilityTag(db, fid, kind, value, "published", e);
    return e;
  };
  const site = (s: {
    name: string;
    org: { name: string; domain?: string | null } | null;
    address: string;
    city: string;
    state?: string;
    zip: string;
    type?: FacilityType;
    website?: string | null;
    sourceUrl: string;
    addressQuote: string;
    runId: string;
    inside?: boolean;
  }) => {
    const org = s.org ? upsertOrganization(db, { name: s.org.name, domain: s.org.domain ?? null, website: s.org.domain ? `https://${s.org.domain}/` : null, provenance: "live" }) : null;
    const fid = upsertFacility(db, {
      name: s.name,
      operatorOrgId: org,
      addressLine: s.address,
      city: s.city,
      state: s.state ?? "CA",
      zip: s.zip,
      facilityType: s.type ?? "unconfirmed",
      facilityTypeStatus: s.type ? "published" : "hypothesis",
      website: s.website ?? null,
      provenance: "live",
      researchedAt: AT,
    });
    db.prepare(`UPDATE facilities SET territory_status = ?, territory_checked_at = ? WHERE id = ?`).run(s.inside === false ? "outside" : "inside", AT, fid);
    const sid = src(s.sourceUrl);
    ev("facility", fid, "address", `${s.address}, ${s.city}, ${s.state ?? "CA"} ${s.zip}`, s.addressQuote, sid, s.runId);
    return { fid, org, sid };
  };
  const phoneRoute = (fid: string, org: string | null, raw: string, quote: string, sourceId: string, runId: string, label: string | null, routeType: RouteType = "facility_switchboard") => {
    const e = ev("facility", fid, "phone", raw, quote, sourceId, runId);
    const phoneId = upsertPhone(db, { raw, kind: "switchboard", facilityId: fid, orgId: org, provenance: "live", evidenceId: e, sourceDate: OBSERVED });
    return upsertRoute(db, { facilityId: fid, phoneId, routeType, label, provenance: "live", evidenceId: e, sourceDate: OBSERVED });
  };

  /* 3. Old runs, briefs and their company evidence. */
  const def = (slot: number) => FIRST_BATCH.find((d) => d.slot === slot)!;
  const hint = (slot: number) => (def(slot).input as DiscoveryInput).criteriaHint!;
  const run = (rid: string, slot: number, extra: Record<string, unknown> = {}) => {
    const d = def(slot);
    db.prepare(
      `INSERT INTO runs (id, kind, label, input_json, status, mode, provider, attempt_count, created_at, updated_at, finished_at)
       VALUES (?, ?, ?, ?, 'succeeded', 'live', 'claude', 1, ?, ?, ?)`,
    ).run(rid, d.kind, d.label, JSON.stringify({ ...d.input, ...extra }), AT, AT, AT);
    return rid;
  };
  const runs = { c1: run("run_legacy_marys", 1), c2: run("run_legacy_wp", 2), c3: run("run_legacy_ts", 3) };
  const brief = (bid: string, runId: string, org: string, facility: string, query: string, content: unknown) => {
    db.prepare(
      `INSERT INTO briefs (id, run_id, org_id, facility_id, query, status, provenance, as_of, content_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'ready', 'live', ?, ?, ?, ?)`,
    ).run(bid, runId, org, facility, query, AT, JSON.stringify(content), AT, AT);
    db.prepare(`UPDATE runs SET output_brief_id = ? WHERE id = ?`).run(bid, runId);
    return bid;
  };

  // Mary's (company-wide evidence the old extractor promoted from FAQ, nav menus, a magazine credit, a URL).
  const faq = src(U.marysFaq);
  const shop = src(U.marysShopContact);
  const improve = src(U.bakingImprovements);
  const quickly = src(U.bakingQuickly);
  const evidence = {
    seafood: ev("organization", orgs.marys, "product", "seafood", line(U.marysFaq, "90% of all food allergic"), faq, runs.c1),
    navSnacksFaq: ev("organization", orgs.marys, "product", "snacks", line(U.marysFaq, "- [Snack Generator]"), faq, runs.c1),
    navSnacksShop: ev("organization", orgs.marys, "product", "snacks", line(U.marysShopContact, "- [Snack Generator]"), shop, runs.c1),
    magazineSnacks: ev("organization", orgs.marys, "product", "snacks", line(U.bakingImprovements, "This article is an excerpt"), improve, runs.c1),
    bagsOfSnacks: ev("organization", orgs.marys, "product", "snacks", line(U.bakingQuickly, "The plant employs 120 people"), quickly, runs.c1),
    fdaCpg: ev("organization", orgs.marys, "product", "consumer packaged goods", line(U.marysFaq, "If you would like to learn more"), faq, runs.c1),
    bucketPails: ev("organization", orgs.marys, "pack_format", "pails", line(U.bakingQuickly, "A Frazier and Son bucket elevator"), quickly, runs.c1),
    wpChocolate: "",
    wpKitting: "",
    perkSnacks: "",
    marysSiteCrackers: id(db, `SELECT id FROM evidence WHERE subject_type = 'facility' AND subject_id = ? AND field = 'product' AND value = 'crackers' ORDER BY created_at LIMIT 1`, corpus.marysReno),
  };
  const beforeMadhuEv = ev("organization", orgs.marys, "contact", "Before Madhu Bangalore", line(U.bakingImprovements, "Before Madhu Bangalore"), improve, runs.c1);
  const beforeMadhu = upsertContact(db, {
    facilityId: null,
    orgId: orgs.marys,
    fullName: "Before Madhu Bangalore",
    title: "automation engineer",
    roleCategory: "engineering",
    provenance: "live",
    evidenceId: beforeMadhuEv,
  });
  const nateEv = ev("organization", orgs.marys, "contact", "Nate Lindsay", line(U.bakingImprovements, "“Our waste numbers"), improve, runs.c1);
  const nate = upsertContact(db, { facilityId: null, orgId: orgs.marys, fullName: "Nate Lindsay", title: "vice president of operations", roleCategory: "plant_ops", provenance: "live", evidenceId: nateEv });
  const marysBrief = brief("brief_legacy_marys", runs.c1, orgs.marys, corpus.marysReno, "Mary's Gone Crackers", {
    headline: "Reno, NV cracker plant",
    worthDiscussing: {
      tags: [
        { kind: "product", value: "crackers", status: "published" },
        { kind: "product", value: "seafood", status: "published" },
        { kind: "product", value: "snacks", status: "published" },
        { kind: "pack_format", value: "pails", status: "published" },
      ],
      workSteps: [{ text: "Pails at this site?", status: "hypothesis", evidenceIds: [] }],
      openQuestions: ["Once the seafood come off the line, how do they get into shipping cases?", "Pails at this site?"],
    },
    whoKnowsTheWork: { targetRoles: ["Engineering contact"], contacts: [{ contactId: beforeMadhu, label: "Before Madhu Bangalore — automation engineer", status: "published" }] },
  });

  // World Pantry: a client example ("e.g., chocolate") stored as a company product, plus genuine kitting.
  const wpf = src(U.wpFulfillment);
  evidence.wpChocolate = ev("organization", orgs.worldpantry, "product", "chocolate", line(U.wpFulfillment, "## Experts in shipping"), wpf, runs.c2);
  evidence.wpKitting = ev("organization", orgs.worldpantry, "work_step", "kitting", line(U.wpFulfillment, "## Flexibility - Support kitting"), wpf, runs.c2);
  // The old build named a site after the page owner for every address it printed: a returns page and a job posting.
  const kc = site({
    name: "Mariani — Kansas City site",
    org: { name: "Mariani", domain: "mariani.com" },
    address: "1200 Test Returns Way",
    city: "Kansas City",
    state: "MO",
    zip: "64120",
    sourceUrl: U.marianiGuarantee,
    addressQuote: "WorldPantry.com®/Mariani Returns 1200 Test Returns Way Kansas City, MO 64120",
    runId: runs.c2,
    inside: false,
  });
  const job = src(U.wpJob);
  const ch = site({
    name: "Mariani — Camp Hill site",
    org: { name: "Mariani", domain: "mariani.com" },
    address: "480 Terminal St",
    city: "Camp Hill",
    state: "PA",
    zip: "17011",
    type: "distribution_center",
    sourceUrl: U.wpJob,
    addressQuote: line(U.wpJob, "Location: 480 Terminal St"),
    runId: runs.c2,
    inside: false,
  });
  evidence.perkSnacks = siteTag(ch.fid, "product", "snacks", line(U.wpJob, "- 40% discount"), job, runs.c2);
  const campHillEv = ev("facility", ch.fid, "contact", "Camp Hill", line(U.wpJob, "Operations Camp Hill"), job, runs.c2);
  const campHill = upsertContact(db, { facilityId: ch.fid, orgId: orgs.mariani, fullName: "Camp Hill", title: "Operations", roleCategory: "plant_ops", provenance: "live", evidenceId: campHillEv });
  const wpBrief = brief("brief_legacy_wp", runs.c2, orgs.worldpantry, corpus.wpNewark, "World Pantry", {
    headline: "Newark, CA site linked to World Pantry",
    worthDiscussing: { tags: [{ kind: "product", value: "chocolate", status: "published" }], workSteps: [], openQuestions: ["Is sealed retail packs done by hand today?"] },
    talkTrack: {
      switchboardOpener: "Hi, this is Nick with Formic. Who oversees packaging at the Newark site?",
      operatorOpener: "Who oversees packing when the same assortment runs for several customers?",
      followUps: [],
      voicemail: "",
      question: "Who oversees packing when the same assortment runs for several customers?",
    },
    peers: [{ facilityId: corpus.tcho, name: "TCHO Chocolate — Berkeley factory", kind: "company_peer", reason: "Same product family: chocolate" }],
    nextStep: "Call the corporate line and ask for the fulfillment or kitting operations lead at the Newark operation.",
  });
  const tsBrief = brief("brief_legacy_ts", runs.c3, orgs.truestory, corpus.courage, "True Story Foods", { headline: "Fairfield, CA deli meat plant" });
  // A product name in a catalog ("Sliced Oven Roasted Turkey Breast") stored as company processes.
  const catalog = src("https://heyzine.com/flip-book/true-story-catalog.html", "True Story Foods product catalog");
  const catalogLine = "Sliced Oven Roasted Turkey Breast";
  ev("organization", orgs.truestory, "process", "roasting", catalogLine, catalog, runs.c3);
  ev("organization", orgs.truestory, "process", "baking", catalogLine, catalog, runs.c3);

  /* 4. Old discovery sites. */
  const runIds = { snack: "run_legacy_snack", fulfillment: "run_legacy_fulfillment", protein: "run_legacy_protein" };
  run(runIds.snack, 4, { referenceBriefId: marysBrief });
  run(runIds.fulfillment, 5, { referenceBriefId: wpBrief });
  run(runIds.protein, 6, { referenceBriefId: tsBrief });

  // Directory page named as a business (the old build created an organization from its title).
  const yp = U.ypWholesaleBakeries;
  const best30 = site({
    name: "Best 30 Wholesale Bakeries in Oakland, CA with Reviews — Oakland site",
    org: { name: "Best 30 Wholesale Bakeries in Oakland, CA with Reviews" },
    address: "221 7th St",
    city: "Oakland",
    zip: "94607",
    type: "production_plant",
    sourceUrl: yp,
    addressQuote: "221 7th St Oakland, CA 94607",
    runId: runIds.snack,
  });
  ev("facility", best30.fid, "facility_type", "production_plant", "Fortune Cookie Factory", best30.sid, runIds.snack);
  siteTag(best30.fid, "product", "cookies", "Fortune Cookie Factory", best30.sid, runIds.snack);
  siteTag(best30.fid, "product", "crackers", line(yp, "Wholesale Bakeries Cookies & Crackers"), best30.sid, runIds.snack);
  siteTag(best30.fid, "process", "baking", line(yp, "Wholesale Bakeries Cookies & Crackers"), best30.sid, runIds.snack);
  const best30Route = phoneRoute(best30.fid, best30.org, "(510) 832-5552", "in Business (510) 832-5552", best30.sid, runIds.snack, null);

  // Port map page named as a facility.
  const port = site({
    name: "Interactive Properties Map — Oakland site",
    org: { name: "Interactive Properties Map" },
    address: "530 Water Street",
    city: "Oakland",
    zip: "94607",
    type: "distribution_center",
    sourceUrl: U.portMap,
    addressQuote: "530 Water Street Oakland, CA 94607",
    runId: runIds.protein,
  });
  ev("facility", port.fid, "facility_type", "distribution_center", line(U.portMap, "**About the warehouse:**"), port.sid, runIds.protein);
  siteTag(port.fid, "product", "protein", line(U.portMap, "Dreisbach Enterprises"), port.sid, runIds.protein);
  siteTag(port.fid, "product", "fresh pork", line(U.portMap, "Called Cool Port Oakland"), port.sid, runIds.protein);

  // "Connect" — a page label on tcho.com, stored as its own organization (no domain) at the same street address.
  const connect = site({
    name: "Connect — Berkeley site",
    org: { name: "Connect" },
    address: "3100 San Pablo Avenue",
    city: "Berkeley",
    zip: "94702",
    type: "production_plant",
    sourceUrl: U.tchoConnect,
    addressQuote: "3100 San Pablo Avenue Berkeley, CA 94702",
    runId: runIds.snack,
  });
  siteTag(connect.fid, "product", "chocolate", line(U.tchoConnect, "We strive to innovate"), connect.sid, runIds.snack);
  ev("facility", connect.fid, "facility_type", "production_plant", "careers TCHO Factory Tours We've pr", connect.sid, runIds.snack);
  for (const email of ["info@tcho.com", "jobs@tcho.com"]) {
    const e = ev("facility", connect.fid, "email", email, `[email tcho](mailto:${email})`, connect.sid, runIds.snack);
    upsertRoute(db, { facilityId: connect.fid, email, routeType: "email", label: "Email (published)", provenance: "live", evidenceId: e, sourceDate: OBSERVED });
  }

  // Positive control: a single-business directory listing (identity) whose only product word is in its name.
  const somersault = site({
    name: "Somersault Snack Company — Berkeley site",
    org: { name: "Somersault Snack Company" },
    address: "2515 9th St",
    city: "Berkeley",
    zip: "94710",
    sourceUrl: U.ypSomersault,
    addressQuote: line(U.ypSomersault, "Address: 2515 9th St"),
    runId: runIds.snack,
  });
  siteTag(somersault.fid, "product", "snacks", "# Somersault Snack Company", somersault.sid, runIds.snack);
  const somersaultRoute = phoneRoute(somersault.fid, somersault.org, "(877) 422-0228", "YEARS IN BUSINESS **(877) 422-0228**Map & Directions", somersault.sid, runIds.snack, null);

  // Positive control: a co-located distinct business (own operator and domain) at the same street address, other suite.
  const ashbyUrl = U.ashby;
  const ashby = site({
    name: "Ashby Cracker Works (Fixture) — Berkeley site",
    org: { name: "Ashby Cracker Works (Fixture)", domain: "ashby-cracker-works.fixture.example" },
    address: "3100 San Pablo Avenue, Suite 120",
    city: "Berkeley",
    zip: "94702",
    type: "production_plant",
    website: "https://ashby-cracker-works.fixture.example/",
    sourceUrl: ashbyUrl,
    addressQuote: line(ashbyUrl, "Bakery: 3100 San Pablo Avenue, Suite 120"),
    runId: runIds.snack,
  });
  const ashbyBake = line(ashbyUrl, "Ashby Cracker Works (Fixture) bakes");
  const ashbyBag = line(ashbyUrl, "Finished crackers are bagged");
  ev("facility", ashby.fid, "facility_type", "production_plant", ashbyBake, ashby.sid, runIds.snack);
  siteTag(ashby.fid, "product", "crackers", ashbyBake, ashby.sid, runIds.snack);
  siteTag(ashby.fid, "process", "baking", ashbyBake, ashby.sid, runIds.snack);
  siteTag(ashby.fid, "work_step", "bagging", ashbyBag, ashby.sid, runIds.snack);
  siteTag(ashby.fid, "work_step", "case packing", ashbyBag, ashby.sid, runIds.snack);
  siteTag(ashby.fid, "pack_format", "bags", ashbyBag, ashby.sid, runIds.snack);
  const ashbyRoute = phoneRoute(ashby.fid, ashby.org, "(510) 555-0131", line(ashbyUrl, "Bakery office"), ashby.sid, runIds.snack, "Bakery office");

  // Ambiguous control: an unknown operator (no domain of its own) printed at the same base address by a news page.
  const westbraeUrl = "https://east-bay-news.fixture.example/2026/westbrae-test-kitchen";
  src(westbraeUrl, "Westbrae Test Kitchen (Fixture) opens on San Pablo Avenue", "2026-10-02T00:00:00.000Z");
  const westbrae = site({
    name: "Westbrae Test Kitchen (Fixture) — Berkeley site",
    org: { name: "Westbrae Test Kitchen (Fixture)" },
    address: "3100 San Pablo Avenue, Unit 3",
    city: "Berkeley",
    zip: "94702",
    type: "production_plant",
    sourceUrl: westbraeUrl,
    addressQuote: "Westbrae Test Kitchen (Fixture) opened at 3100 San Pablo Avenue, Unit 3, in Berkeley.",
    runId: runIds.snack,
  });
  siteTag(westbrae.fid, "product", "chocolate", "Westbrae Test Kitchen (Fixture) makes chocolate truffles in small batches at its Berkeley kitchen.", westbrae.sid, runIds.snack);

  // Tagline title (protein), resolved by the name the page prints; its "protein" is a nutrient claim.
  const hodo = site({
    name: "The Tofu Everyone Raves About — Oakland site",
    org: { name: "The Tofu Everyone Raves About" },
    address: "2923 Adeline Street",
    city: "Oakland",
    zip: "94608",
    type: "production_plant",
    sourceUrl: U.hodoAbout,
    addressQuote: "2923 Adeline Street, Oakland, CA, 94608,",
    runId: runIds.protein,
  });
  siteTag(hodo.fid, "product", "protein", line(U.hodoAbout, "That means good things"), hodo.sid, runIds.protein);
  ev("facility", hodo.fid, "facility_type", "production_plant", line(U.hodoAbout, "We are a team of food makers"), hodo.sid, runIds.protein);
  ev("facility", hodo.fid, "contact", "Hodo", line(U.hodoAbout, "![Hodo Team Member"), hodo.sid, runIds.protein);

  // Positive controls for the service (fulfillment) and protein searches.
  const estuaryUrl = "https://estuary-kitting.fixture.example/about";
  src(estuaryUrl, "About — Estuary Kitting (Fixture)", "2026-09-10T00:00:00.000Z");
  const estuary = site({
    name: "Estuary Kitting (Fixture) — Alameda site",
    org: { name: "Estuary Kitting (Fixture)", domain: "estuary-kitting.fixture.example" },
    address: "1250 Test Clement Ave",
    city: "Alameda",
    zip: "94501",
    type: "fulfillment_center",
    website: "https://estuary-kitting.fixture.example/",
    sourceUrl: estuaryUrl,
    addressQuote: "Fulfillment center: 1250 Test Clement Ave, Alameda, CA 94501",
    runId: runIds.fulfillment,
  });
  const kitLine = "Every week our Alameda team assembles variety packs and gift kits for consumer brands on dedicated kitting benches.";
  ev("facility", estuary.fid, "facility_type", "fulfillment_center", "Estuary Kitting (Fixture) runs a fulfillment center in Alameda for consumer brands.", estuary.sid, runIds.fulfillment);
  siteTag(estuary.fid, "work_step", "kitting", kitLine, estuary.sid, runIds.fulfillment);
  siteTag(estuary.fid, "pack_format", "variety packs", kitLine, estuary.sid, runIds.fulfillment);
  siteTag(estuary.fid, "product", "gift sets", kitLine, estuary.sid, runIds.fulfillment);
  phoneRoute(estuary.fid, estuary.org, "(510) 555-0170", "Fulfillment center: 1250 Test Clement Ave, Alameda, CA 94501 · Main line: (510) 555-0170", estuary.sid, runIds.fulfillment, "Main line");

  const harborUrl = "https://harbor-provisions.fixture.example/";
  src(harborUrl, "Harbor Provisions (Fixture)", "2026-10-20T00:00:00.000Z");
  const harbor = site({
    name: "Harbor Provisions (Fixture) — Emeryville site",
    org: { name: "Harbor Provisions (Fixture)", domain: "harbor-provisions.fixture.example" },
    address: "300 Sample Street",
    city: "Emeryville",
    zip: "94608",
    type: "production_plant",
    website: harborUrl,
    sourceUrl: harborUrl,
    addressQuote: "Plant: 300 Sample Street, Emeryville, CA 94608",
    runId: runIds.protein,
  });
  const harborMake = "Harbor Provisions (Fixture) makes sausages and deli meats at its USDA-inspected plant in Emeryville.";
  const harborPack = "Sliced deli meats and sausages are vacuum-sealed into retail packs for grocery stores.";
  ev("facility", harbor.fid, "facility_type", "production_plant", harborMake, harbor.sid, runIds.protein);
  siteTag(harbor.fid, "product", "sausages", harborMake, harbor.sid, runIds.protein);
  siteTag(harbor.fid, "product", "deli meats", harborMake, harbor.sid, runIds.protein);
  siteTag(harbor.fid, "work_step", "slicing", harborPack, harbor.sid, runIds.protein);
  siteTag(harbor.fid, "pack_format", "sealed retail packs", harborPack, harbor.sid, runIds.protein);
  phoneRoute(harbor.fid, harbor.org, "(510) 555-0103", "Plant: 300 Sample Street, Emeryville, CA 94608 · Main line: (510) 555-0103", harbor.sid, runIds.protein, "Main line");

  /* 5. Old saved searches: old criteria (built from every company fact), old kinds, reasons and next actions. */
  const crit = (c: Partial<DiscoveryCriteria> & Pick<DiscoveryCriteria, "productTerms" | "workSteps" | "facilityTypes">): DiscoveryCriteria => ({
    description: "",
    excludeOrgIds: [],
    excludeNames: [],
    excludeDomains: [],
    derivedFrom: { briefId: null, facts: [] },
    ...c,
  });
  const search = (
    sid: string,
    runId: string,
    name: string,
    briefId: string,
    refOrg: string,
    criteria: DiscoveryCriteria,
    rows: { fid: string; kind: string; reason: string; shared?: string | null; next?: string | null }[],
  ) => {
    db.prepare(
      `INSERT INTO saved_searches (id, run_id, name, query_text, input_kind, reference_brief_id, reference_org_id, criteria_json, status, provenance, result_count, searched_summary, executed_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'reference_brief', ?, ?, ?, 'succeeded', 'live', ?, ?, ?, ?, ?)`,
    ).run(sid, runId, name, `${name} · from brief`, briefId, refOrg, JSON.stringify(criteria), rows.length, `${rows.length} matches.`, AT, AT, AT);
    rows.forEach((r, i) =>
      db
        .prepare(
          `INSERT INTO search_results (id, saved_search_id, facility_id, rank, match_kind, match_reason, shared_workflow, reference_org_id, reference_brief_id, evidence_ids_json, unconfirmed_json, next_action, provenance, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', '[]', ?, 'live', ?)`,
        )
        .run(`${sid}_r${i + 1}`, sid, r.fid, i + 1, r.kind, r.reason, r.shared ?? null, refOrg, briefId, r.next ?? null, AT),
    );
    db.prepare(`UPDATE runs SET saved_search_id = ?, reference_brief_id = ?, criteria_json = ? WHERE id = ?`).run(sid, briefId, JSON.stringify(criteria), runId);
    return sid;
  };
  const searches = {
    snack: search(
      "ss_legacy_snack",
      runIds.snack,
      "East Bay snack & bakery plants",
      marysBrief,
      orgs.marys,
      crit({
        // The old deriveCriteria: the batch hint terms plus every company fact the reference evidence produced.
        productTerms: [...hint(4).productTerms!, "seafood", "consumer packaged goods"],
        workSteps: [...hint(4).workSteps!, "baking", "bags", "pails", "mixing"],
        facilityTypes: hint(4).facilityTypes!,
        derivedFrom: { briefId: marysBrief, facts: ["Produces crackers (published, Nevada GOED board packet)", "Produces seafood (published, company-wide, FAQ)", "Produces snacks (published, company-wide, Contact)"] },
      }),
      [
        { fid: corpus.firebrand, kind: "company_peer", reason: "Firebrand makes bread. Like Mary's Gone Crackers, it makes a product in the same family.", next: "Facility switchboard (510) 868-0142 · published Nov 18, 2026" },
        { fid: best30.fid, kind: "company_peer", reason: "Best 30 Wholesale Bakeries in Oakland, CA with Reviews makes cookies and crackers.", next: "Facility switchboard (510) 832-5552 · published Nov 19, 2026 — ask for the packaging manager" },
        { fid: somersault.fid, kind: "company_peer", reason: "Somersault Snack Company makes snacks.", next: "Facility switchboard (877) 422-0228 · published Nov 19, 2026" },
        { fid: corpus.tcho, kind: "workflow_comparison", reason: "TCHO makes chocolate.", shared: "Wrapped product into retail cases" },
        { fid: connect.fid, kind: "workflow_comparison", reason: "Connect makes chocolate.", shared: "Packaged confections into cases", next: "Research the packaging lead" },
        { fid: ashby.fid, kind: "company_peer", reason: "Ashby Cracker Works (Fixture) makes crackers." },
        { fid: westbrae.fid, kind: "workflow_comparison", reason: "Westbrae Test Kitchen (Fixture) makes chocolate." },
      ],
    ),
    fulfillment: search(
      "ss_legacy_fulfillment",
      runIds.fulfillment,
      "East Bay fulfillment & co-packing",
      wpBrief,
      orgs.worldpantry,
      crit({
        productTerms: [...hint(5).productTerms!, "chocolate", "ecommerce orders"],
        workSteps: hint(5).workSteps!,
        facilityTypes: hint(5).facilityTypes!,
        derivedFrom: { briefId: wpBrief, facts: ["Produces chocolate (published, company-wide, worldpantry.com)", "Work step: kitting (published, company-wide, worldpantry.com)"] },
      }),
      [
        { fid: corpus.tcho, kind: "company_peer", reason: "Like World Pantry, it makes a product in the same family (consumer packaged goods and gift sets).", shared: "Wrapped product into retail cases" },
        { fid: connect.fid, kind: "company_peer", reason: "Like World Pantry, it makes a product in the same family (consumer packaged goods and gift sets).", shared: "Packaged confections into cases" },
        { fid: estuary.fid, kind: "company_peer", reason: "Estuary Kitting (Fixture) runs kitting." },
      ],
    ),
    protein: search(
      "ss_legacy_protein",
      runIds.protein,
      "East Bay protein & chilled processors",
      tsBrief,
      orgs.truestory,
      crit({
        productTerms: [...hint(6).productTerms!, "hot dogs", "fresh pork", "specialty foods"],
        workSteps: [...hint(6).workSteps!, "baking", "roasting"],
        facilityTypes: hint(6).facilityTypes!,
        derivedFrom: { briefId: tsBrief, facts: ["Process: roasting (published, company-wide, heyzine.com)", "Process: baking (published, company-wide, heyzine.com)"] },
      }),
      [
        { fid: port.fid, kind: "company_peer", reason: "Interactive Properties Map handles protein and fresh pork." },
        { fid: hodo.fid, kind: "company_peer", reason: "The Tofu Everyone Raves About makes protein." },
        { fid: harbor.fid, kind: "company_peer", reason: "Harbor Provisions (Fixture) makes sausages and deli meats." },
        { fid: corpus.mclaughlin, kind: "workflow_comparison", reason: "McLaughlin Coffee runs roasting.", shared: "Roasting on site" },
        { fid: corpus.firebrand, kind: "workflow_comparison", reason: "Firebrand Artisan Breads runs baking and slicing.", shared: "Baking and slicing on site" },
      ],
    ),
  };

  const firebrandFooter = id(db, `SELECT id FROM contact_routes WHERE facility_id = ? AND label LIKE '%footer%'`, corpus.firebrand);
  return {
    orgs,
    fac: {
      ...corpus,
      best30: best30.fid,
      portMap: port.fid,
      connect: connect.fid,
      somersault: somersault.fid,
      ashby: ashby.fid,
      westbrae: westbrae.fid,
      hodo: hodo.fid,
      estuary: estuary.fid,
      harbor: harbor.fid,
      campHill: ch.fid,
      kansasCity: kc.fid,
    },
    briefs: { marys: marysBrief, wp: wpBrief, ts: tsBrief },
    searches,
    runs: runIds,
    contacts: { beforeMadhu, campHill, nate },
    evidence,
    routes: { firebrandFooter, best30: best30Route, somersault: somersaultRoute, ashby: ashbyRoute },
  };
}
