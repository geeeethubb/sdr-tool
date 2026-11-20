/**
 * Brief source suffixes name the publisher the way the claim attribution beside them does (pilot review finding 15,
 * round 3; docs/pilot/IMPLEMENTATION_PLAN.md decision 9, B6). A work step reads "Wrapping (<publisher>, documented in
 * 2021)" next to "<publisher> · 2021": both come from publisherOf, so a "Page — Site" title gives the site in both
 * places, never the page label in one and the site in the other.
 *
 * Stored briefs carry the suffix in their text: the rules-v3 rebuild at the next start (ensureWorkspace →
 * revalidateIfOutdated → rebuildBriefs) regenerates it, keeps ids, evidence and as_of, audits the previous content,
 * and a second pass changes nothing.
 *
 * Invented businesses only (*.test domains), temp databases (never ./data).
 */
import { afterEach, describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { openDb, type DB } from "@/lib/db";
import { addEvidence, getSetting, setFacilityTag, setSetting, upsertFacility, upsertOrganization, upsertSource } from "@/lib/repo";
import { buildBrief } from "@/lib/research/brief";
import { sourceShortName } from "@/lib/research/researchUtil";
import { evidenceForSubjects } from "@/lib/read";
import { revalidateEvidence } from "@/lib/review/content";
import { CREDIBILITY_RULES_VERSION, RULES_VERSION_SETTING, revalidateWorkspace } from "@/lib/review/revalidate";
import { ensureWorkspace } from "@/lib/batch/bootstrap";
import { resetProviderCache } from "@/lib/research/providers";
import { claimAttribution, publisherOf, sourceIndex } from "@/lib/client/sources";
import type { BriefContent, CitedText } from "@/lib/types";

const NOW = "2026-11-18T18:00:00.000Z";

function tmpDb(): DB {
  return openDb(path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`));
}

afterEach(() => {
  delete process.env.SDR_NAME;
  resetProviderCache();
});

/* ------------------------------------------------------------------ */
/* sourceShortName is publisherOf                                      */
/* ------------------------------------------------------------------ */

describe("sourceShortName names the publisher exactly as publisherOf does", () => {
  const cases: [string | null, string | null, string][] = [
    ["Our Factory — Acme Chocolate", "acmechocolate.test", "https://acmechocolate.test/pages/our-factory"],
    ["Acme Chocolate Factory Tours — Acme Chocolate & Cocoa", "acmechocolate.test", "https://acmechocolate.test/tours"],
    ["Acme Factory Tours — Acme Chocolate", "acme.com", "https://acme.com/tours"],
    ["Taproom Tours — Harbor Beer Co.", null, "https://www.harborbeer.test/taproom"],
    ["Business Development Financial Assistance Agreement — City of Springfield / Harbor Breads (Exhibit 1)", "springfield.legistar.com", "https://springfield.legistar.com/x"],
    ["City of Springfield — File #2022-0001 (Harbor Breads loan)", "springfield.legistar.com", "https://springfield.legistar.com/y"],
    ["Example State board packet — Example Crackers Inc (tax abatement)", "goed.example.gov", "https://goed.example.gov/p.pdf"],
    ["Our Story - Harbor Coffee", "harborcoffee.test", "https://harborcoffee.test/our-story"],
    ["3PL Fulfillment Services for Consumer Brands Everywhere | Acme Pantry", "acmepantry.test", "https://acmepantry.test/"],
    ["Contact", "acmefoods.test", "https://acmefoods.test/contact"],
    [null, "acmefoods.test", "https://acmefoods.test/"],
    [null, null, "https://www.acmefoods.test/about"],
  ];

  it.each(cases)("%s on %s", (title, domain, url) => {
    expect(sourceShortName(title, domain, url)).toBe(publisherOf({ title, domain, url }));
  });

  it("a page label before the dash is never the short name (the old first-segment rule named the page)", () => {
    expect(sourceShortName("Our Factory — Acme Chocolate", "acmechocolate.test")).toBe("Acme Chocolate");
    expect(sourceShortName("Acme Factory Tours — Acme Chocolate", "acme.com")).toBe("Acme Chocolate");
    // A long document title before the dash: the party the host names, not the domain.
    expect(sourceShortName("Business Development Financial Assistance Agreement — City of Springfield / Harbor Breads (Exhibit 1)", "springfield.legistar.com")).toBe(
      "City of Springfield",
    );
    // B6: a board packet stays the packet.
    expect(sourceShortName("Example State board packet — Example Crackers Inc", "goed.example.gov")).toBe("Example State board packet");
  });

  it("falls back to the domain, then the url's host, then \"source\"", () => {
    expect(sourceShortName(null, "acmefoods.test")).toBe("acmefoods.test");
    expect(sourceShortName("Contact", null, "https://www.acmefoods.test/contact")).toBe("acmefoods.test");
    expect(sourceShortName(null, null)).toBe("source");
  });
});

/* ------------------------------------------------------------------ */
/* Brief text and the attribution beside it                            */
/* ------------------------------------------------------------------ */

interface World {
  org: string;
  fac: string;
  /** The tag's own source: "<Page> — <Site>" where both sides start with the host's name (a score tie). */
  tourId: string;
}

/** A chocolate plant whose wrapping step is stated by its own "Factory Tours" page (2021) and a newer trade article. */
function chocolateWorld(db: DB): World {
  const org = upsertOrganization(db, { name: "Acme Chocolate & Cocoa", domain: "acmechocolate.test", website: "https://acmechocolate.test/", provenance: "live" });
  const fac = upsertFacility(db, {
    name: "Acme Chocolate & Cocoa — Springfield factory",
    operatorOrgId: org,
    addressLine: "100 Example Way",
    city: "Springfield",
    state: "IL",
    zip: "62701",
    facilityType: "production_plant",
    facilityTypeStatus: "published",
    website: "https://acmechocolate.test/",
    provenance: "live",
  });
  db.prepare(`UPDATE facilities SET territory_status = 'inside' WHERE id = ?`).run(fac);
  const factory = upsertSource(db, {
    url: "https://acmechocolate.test/pages/our-factory",
    title: "Our Factory — Acme Chocolate & Cocoa",
    provider: "claude",
    provenance: "live",
    publishedAt: "2021-09-30",
    retrievedAt: NOW,
  });
  const tours = upsertSource(db, {
    url: "https://acmechocolate.test/pages/factory-tours",
    title: "Acme Chocolate Factory Tours — Acme Chocolate & Cocoa",
    provider: "claude",
    provenance: "live",
    publishedAt: "2021-06-15",
    retrievedAt: NOW,
  });
  const trade = upsertSource(db, {
    url: "https://news.tradejournal.test/2024/acme-chocolate-expands",
    title: "Springfield Trade Journal — Acme Chocolate & Cocoa expands its factory",
    provider: "claude",
    provenance: "live",
    publishedAt: "2024-03-01",
    retrievedAt: NOW,
  });
  const ev = (field: string, value: string, quote: string, sourceId: string, observedAt: string) =>
    addEvidence(db, { subjectType: "facility", subjectId: fac, field, claim: `${field}: ${value}`, value, status: "published", quote, sourceId, observedAt, provenance: "live", runId: "run_x", retrievedAt: NOW });
  const product = ev("product", "chocolate", "We make chocolate bars at our Springfield factory every day.", factory, "2021-09-30T00:00:00.000Z");
  setFacilityTag(db, fac, "product", "chocolate", "published", product);
  // The tag's own evidence is the older tours page; the newer trade article states the same step.
  const tourId = ev("work_step", "wrapping", "On the tour you see every bar wrapped by hand on our wrapping line.", tours, "2021-06-15T00:00:00.000Z");
  setFacilityTag(db, fac, "work_step", "wrapping", "published", tourId);
  ev("work_step", "wrapping", "The Springfield factory wraps every chocolate bar by hand on its wrapping line.", trade, "2024-03-01T00:00:00.000Z");
  return { org, fac, tourId };
}

const SUFFIX = /\(([^,()]+), (?:documented in \d{4}|dated [A-Z][a-z]{2} \d{1,2}, \d{4}|page date unknown)\)/;

/** Every cited line with a source suffix names the same publisher as its "Publisher · year" attribution. */
function expectSuffixesAgree(db: DB, w: World, c: BriefContent): number {
  const evidence = [...evidenceForSubjects(db, "facility", [w.fac]), ...evidenceForSubjects(db, "organization", [w.org])];
  const idx = sourceIndex(evidence);
  const lines: CitedText[] = [...c.worthDiscussing.workSteps, ...(c.strongestEvidence ? [c.strongestEvidence] : [])];
  let checked = 0;
  for (const line of lines) {
    const m = SUFFIX.exec(line.text);
    if (!m) continue;
    const at = claimAttribution(line.evidenceIds, idx);
    expect(at, line.text).not.toBeNull();
    expect(at!.text.startsWith(`${m[1]} · `), `${line.text} | ${at!.text}`).toBe(true);
    checked++;
  }
  return checked;
}

describe("brief suffixes and attributions agree", () => {
  it("a work step and the strongest evidence name the site of a \"Page — Site\" title, as the attribution does", () => {
    const db = tmpDb();
    const w = chocolateWorld(db);
    revalidateEvidence(db, { now: new Date(NOW) });
    const c = buildBrief(db, { orgId: w.org, facilityId: w.fac, input: { query: "Acme Chocolate & Cocoa" }, provenance: "live" }).content;

    const wrapping = c.worthDiscussing.workSteps.find((s) => s.text.startsWith("Wrapping"));
    expect(wrapping?.text).toBe("Wrapping (Acme Chocolate & Cocoa, documented in 2021)");
    // The row the suffix names leads the ids: the tag's own evidence, not the newer article (also accepted, and listed
    // first by date, which the suffix used to cite while the attribution cited the tag's row).
    expect(wrapping?.evidenceIds).toHaveLength(2);
    expect(wrapping?.evidenceIds[0]).toBe(w.tourId);
    expect(evidenceForSubjects(db, "facility", [w.fac]).find((e) => e.field === "work_step")?.id).toBe(wrapping?.evidenceIds[1]);
    expect(c.strongestEvidence?.text).toMatch(/\(Acme Chocolate & Cocoa, (?:documented in|dated [A-Z][a-z]{2} \d{1,2},) 2021\)$/);
    expect(JSON.stringify(c)).not.toMatch(/\((?:Our Factory|Acme Chocolate Factory Tours),/);

    const evidence = evidenceForSubjects(db, "facility", [w.fac]);
    expect(claimAttribution(wrapping!.evidenceIds, sourceIndex(evidence))?.text).toBe("Acme Chocolate & Cocoa · 2021");
    expect(expectSuffixesAgree(db, w, c)).toBeGreaterThanOrEqual(2);
  });
});

/* ------------------------------------------------------------------ */
/* Stored briefs: the rules-v3 rebuild at the next start               */
/* ------------------------------------------------------------------ */

/** The previous build's stored text: the page label in the suffix, beside an attribution that names the site. */
function legacyContent(w: World): BriefContent {
  return {
    headline: "Springfield chocolate factory",
    site: { facilityId: w.fac, whatHappensHere: { text: "Production plant — chocolate", status: "published", evidenceIds: [] }, facilityType: "production_plant", address: null, territoryLabel: "Inside the territory" },
    companies: { brand: { orgId: null, name: null }, operator: { orgId: w.org, name: "Acme Chocolate & Cocoa" }, parent: { orgId: null, name: null }, relationshipNotes: [] },
    worthDiscussing: {
      tags: [],
      workSteps: [{ text: "Wrapping (Acme Chocolate Factory Tours, documented in 2021)", status: "published", evidenceIds: [w.tourId] }],
      openQuestions: [],
    },
    whoKnowsTheWork: { targetRoles: [], contacts: [], bestRoute: null, emailFallback: null },
    talkTrack: { switchboardOpener: "", operatorOpener: "", followUps: [], voicemail: "", question: "", siteVerified: true, verifyQuestion: null },
    formic: { customerReferences: [], publicDeployments: [], possibleIntroductions: [] },
    peers: [],
    strongestEvidence: { text: "Makes chocolate (Our Factory, dated Sep 30, 2021)", status: "published", evidenceIds: [] },
    keyUnknown: "Packing step unconfirmed.",
    nextStep: "",
  } as unknown as BriefContent;
}

describe("stored briefs get the new suffix through the rules-v3 rebuild at the next start", () => {
  it("ensureWorkspace on a rules-v2 workspace rewrites the stored suffixes; ids, evidence and as_of are kept; a second pass is a no-op", () => {
    const db = tmpDb();
    ensureWorkspace(db); // first start: the workspace exists, rules are current
    const w = chocolateWorld(db);
    db.prepare(
      `INSERT INTO briefs (id, run_id, org_id, facility_id, query, status, provenance, as_of, content_json, created_at, updated_at)
       VALUES ('brief_legacy_suffix', NULL, ?, ?, 'Acme Chocolate & Cocoa', 'ready', 'live', '2026-11-01T00:00:00.000Z', ?, ?, ?)`,
    ).run(w.org, w.fac, JSON.stringify(legacyContent(w)), NOW, NOW);
    // As the previous build left it.
    setSetting(db, RULES_VERSION_SETTING, 2);
    const evidenceBefore = db.prepare(`SELECT id, value, quote, status, source_id FROM evidence ORDER BY id`).all();
    const sourcesBefore = db.prepare(`SELECT id, url, title, domain, published_at FROM sources ORDER BY id`).all();

    ensureWorkspace(db); // the next start

    expect(getSetting(db, RULES_VERSION_SETTING, null)).toBe(CREDIBILITY_RULES_VERSION);
    const row = db.prepare(`SELECT id, as_of, content_json FROM briefs WHERE id = 'brief_legacy_suffix'`).get() as { id: string; as_of: string; content_json: string };
    expect(row.as_of).toBe("2026-11-01T00:00:00.000Z");
    const c = JSON.parse(row.content_json) as BriefContent;
    expect(c.worthDiscussing.workSteps.find((s) => s.text.startsWith("Wrapping"))?.text).toBe("Wrapping (Acme Chocolate & Cocoa, documented in 2021)");
    expect(row.content_json).not.toMatch(/\((?:Our Factory|Acme Chocolate Factory Tours),/);
    expect(expectSuffixesAgree(db, w, c)).toBeGreaterThanOrEqual(2);

    // Audited with the previous text; evidence and sources untouched.
    const audit = db.prepare(`SELECT detail_json FROM audit_log WHERE entity_type = 'brief' AND entity_id = 'brief_legacy_suffix' AND action = 'credibility_rebuild'`).all() as { detail_json: string }[];
    expect(audit).toHaveLength(1);
    expect((JSON.parse(audit[0].detail_json).previous as BriefContent).worthDiscussing.workSteps[0].text).toBe("Wrapping (Acme Chocolate Factory Tours, documented in 2021)");
    expect(db.prepare(`SELECT id, value, quote, status, source_id FROM evidence ORDER BY id`).all()).toEqual(evidenceBefore);
    expect(db.prepare(`SELECT id, url, title, domain, published_at FROM sources ORDER BY id`).all()).toEqual(sourcesBefore);

    // Repeatable: another start and another full pass change nothing.
    ensureWorkspace(db);
    expect(db.prepare(`SELECT content_json FROM briefs WHERE id = 'brief_legacy_suffix'`).get()).toEqual({ content_json: row.content_json });
    expect(revalidateWorkspace(db, new Date()).total).toBe(0);
  });
});
