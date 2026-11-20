/**
 * Offline behaviour with the real saved corpus (no ANTHROPIC_API_KEY): company runs attach the saved brief with its
 * original date and stay pending; discovery evaluates the saved records with the same matcher and saves a
 * partial, saved-labeled result set.
 */
import { beforeAll, describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { openDb, type DB } from "@/lib/db";
import { ensureWorkspace } from "@/lib/batch/bootstrap";
import { createRun } from "@/lib/batch/runs";
import { FIRST_BATCH } from "@/lib/batch/definitions";
import { getActiveTerritory } from "@/lib/research/territory";
import { executeCompanyResearch, getBriefView, listBriefs } from "@/lib/research/company";
import { executeDiscovery, getSavedSearchView, listSavedSearches, matchReasonsForFacility } from "@/lib/research/discovery";
import type { ResearchContext } from "@/lib/research/context";
import type { CompanyResearchInput, DiscoveryInput } from "@/lib/types";
import type { CompanyResearchResult, DiscoveryResult } from "@/lib/research/context";
import { SAVED_CORPUS } from "@/lib/saved/load";
import { acceptedFacilityTags } from "@/lib/review/content";
import { unsupportedPresuppositions } from "@/lib/questions";

/** Canonical values the site confirms (verified + accepted): the only steps a question may name. */
function confirmedAt(db: DB, facilityId: string): string[] {
  return acceptedFacilityTags(db, facilityId).map((t) => t.value.toLowerCase());
}

const NOW = new Date("2026-11-19T17:00:00.000Z");

function tmpDb(): DB {
  return openDb(path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`));
}

function offlineCtx(db: DB, runId: string): ResearchContext {
  return { runId, research: null, geocoder: null, territory: getActiveTerritory(db), now: NOW, log: () => {} };
}

function facilityIdByName(db: DB, like: string): string {
  const r = db.prepare(`SELECT id FROM facilities WHERE name LIKE ?`).get(`%${like}%`) as { id: string } | undefined;
  if (!r) throw new Error(`no facility like ${like}`);
  return r.id;
}

describe("offline first batch with the saved corpus", () => {
  let db: DB;
  const company: Record<number, { runId: string; res: CompanyResearchResult }> = {};
  const discovery: Record<number, { runId: string; res: DiscoveryResult }> = {};

  beforeAll(async () => {
    db = tmpDb();
    ensureWorkspace(db);
    for (const def of FIRST_BATCH.filter((d) => d.kind === "company_research")) {
      const runId = createRun(db, { kind: "company_research", label: def.label, input: def.input });
      company[def.slot] = { runId, res: await executeCompanyResearch(db, def.input as CompanyResearchInput, offlineCtx(db, runId)) };
    }
    for (const def of FIRST_BATCH.filter((d) => d.kind === "discovery")) {
      const runId = createRun(db, { kind: "discovery", label: def.label, input: def.input });
      const input: DiscoveryInput = { ...(def.input as DiscoveryInput), referenceBriefId: company[def.dependsOnSlot!].res.briefId! };
      discovery[def.slot] = { runId, res: await executeDiscovery(db, input, offlineCtx(db, runId)) };
    }
  });

  it("company runs stay pending and attach the saved brief with its original date", () => {
    for (const slot of [1, 2, 3]) {
      const { res } = company[slot];
      expect(res.status).toBe("pending");
      expect(res.mode).toBe("saved");
      expect(res.briefId).toBeTruthy();
      expect(res.queries).toEqual([]);
      expect(res.statusReason).toContain("ANTHROPIC_API_KEY");
      expect(res.statusReason).toContain("Showing saved research from Nov 18, 2026.");
      expect(res.statusReason).not.toMatch(/brave/i);
      expect(res.sufficientForDiscovery).toBe(true);
      expect(res.sources.length).toBeGreaterThan(0);
      expect(res.sources.every((s) => s.role === "saved")).toBe(true);
      const brief = getBriefView(db, res.briefId!)!;
      expect(brief.provenance).toBe("saved");
      expect(brief.status).toBe("saved_only");
      expect(brief.asOf.slice(0, 10)).toBe("2026-11-18");
    }
  });

  it("Mary's brief: Reno plant, operator/brand/parent kept separate, Dare engineering contact with a direct line", () => {
    const b = getBriefView(db, company[1].res.briefId!)!;
    expect(b.city).toBe("Reno");
    expect(b.content.site.territoryLabel).toBe("Outside East Bay waterfront (Reno, NV) — named lookup");
    expect(b.content.companies.brand.name).toBe("Mary's Gone Crackers");
    expect(b.content.companies.operator.name).toBe("Rosseau Inc.");
    expect(b.content.companies.parent.name).toBe("Dare Foods");
    expect(b.content.whoKnowsTheWork.bestRoute?.summary).toBe("Direct business line (289) 925-8633 · Dan Robinson · dated Aug 7, 2025");
    // The corpus question no longer presupposes case packing (only a hypothesis at the site) — BC3.
    expect(b.content.talkTrack.question).toBe("How do finished crackers get packed for shipping today?");
    expect(b.content.site.whatHappensHere.text).toBe("Production plant — crackers");
    expect(b.evidence.some((e) => e.provenance === "saved" && e.source?.url.includes("goed.nv.gov"))).toBe(true);
  });

  it("World Pantry brief picks the Newark lead site and keeps Mariani as an introduction to investigate", () => {
    const b = getBriefView(db, company[2].res.briefId!)!;
    expect(b.city).toBe("Newark");
    expect(b.content.site.facilityType).toBe("unconfirmed");
    expect(b.content.site.territoryLabel).toBe("Outside East Bay waterfront (Newark, CA) — named lookup");
    const intro = b.content.formic.possibleIntroductions.find((x) => /Mariani/.test(x.title));
    expect(intro?.note).toMatch(/^To investigate — not a confirmed introduction/);
    expect(b.candidates.length).toBe(2); // Newark + Union City returns address
  });

  it("True Story brief resolves Courage Production in Fairfield and the Land O'Frost deployment", () => {
    const b = getBriefView(db, company[3].res.briefId!)!;
    expect(b.city).toBe("Fairfield");
    expect(b.content.companies.brand.name).toBe("True Story Foods");
    expect(b.content.companies.operator.name).toBe("Courage Production");
    expect(b.content.companies.parent.name).toBe("Vero Foods");
    expect(b.content.formic.publicDeployments[0]?.title).toMatch(/Land O.Frost/);
    expect(b.content.formic.publicDeployments[0]?.limits).toMatch(/Palletizing only/);
    // Toll-free main number without a site label: a company line, not a plant switchboard (U1 §2.6; spec §3).
    expect(b.content.whoKnowsTheWork.bestRoute?.summary).toBe("Company line (800) 400-6454 · dated Mar 7, 2019");
  });

  it("Mary's search matches Firebrand and TCHO from saved records — not the coffee roasters or Almanac", () => {
    const { res } = discovery[4];
    expect(res.status).toBe("partial");
    expect(res.mode).toBe("saved");
    expect(res.statusReason).toBe("Saved records searched: 2 matches. Live web search pending — ANTHROPIC_API_KEY not configured.");
    expect(res.criteria?.derivedFrom.briefId).toBe(company[1].res.briefId);
    expect(res.criteria?.derivedFrom.facts).toContain("Produces crackers (published, Nevada GOED board packet)");
    const v = getSavedSearchView(db, res.savedSearchId!)!;
    const names = v.results.map((r) => r.facility.name);
    expect(names.some((n) => /Firebrand/.test(n))).toBe(true);
    expect(names.some((n) => /TCHO/.test(n))).toBe(true);
    expect(names.some((n) => /Peerless|McLaughlin|Almanac/.test(n))).toBe(false);
    expect(v.provenance).toBe("saved");
    expect(v.queryText).toMatch(/ · from brief: crackers/);
    expect(v.territory?.name).toBe("East Bay waterfront");
    const fire = v.results.find((r) => /Firebrand/.test(r.facility.name))!;
    expect(fire.provenance).toBe("saved");
    expect(fire.matchKind).toBe("company_peer");
    // The shared workflow comes only from the overlap with the reference (U1 §2.4), never the site's own steps.
    expect(fire.sharedWorkflow).toMatch(/bak/i);
    expect(fire.sharedWorkflow).not.toBe("Wrapped product into retail cases");
    expect(fire.matchReason).toContain("alameda.legistar.com");
    expect(fire.unconfirmed).toContain("Manual case packing?");
    expect(fire.facility.bestPhone?.display).toBe("(510) 868-0142");
    // The footer number is a company line, and a retrieval date is never called "published" (spec §3, U1 §2.6–2.7).
    expect(fire.nextAction).toMatch(/^Company line · Ask for the Alameda Point bakery, then the production or packing manager · page date unknown, retrieved /);
    expect(fire.nextAction).not.toContain("868-0142");
    expect(fire.evidence.length).toBeGreaterThan(0);
    // Saved research stays readable: the public record that states the address, with its original date.
    expect(fire.addressClaim?.text).toBe("707 W. Tower Avenue, Suite A, Alameda, CA 94501");
    expect(fire.addressClaim?.quote).toContain("707 W. Tower Avenue");
    expect(fire.addressClaim?.source?.domain).toBe("alameda.legistar.com");
    expect(fire.addressClaim?.source?.provenance).toBe("saved");
    expect(fire.whatHappens?.quote).toBeTruthy();
    expect(fire.whatHappens?.source).not.toBeNull();
    expect(fire.askFor).toBe("Production / packing manager");
    // The fixed corpus question (bagging is only a hypothesis there), never the stored presupposing one (C1, C4).
    expect(fire.openingQuestion).toBe("How do finished loaves get packed for wholesale orders today?");
    expect(fire.alsoIn.map((a) => a.searchName)).toContain("Saved East Bay public records");
    const tcho = v.results.find((r) => /TCHO/.test(r.facility.name))!;
    // Comparable product only, no shared work step documented: a product comparison (U1 §2.4), never a workflow peer.
    expect(tcho.matchKind).toBe("product_comparison");
    expect(tcho.unconfirmed).toContain("Case packing?");
  });

  it("every saved-corpus question names only what its site confirms (BC3)", () => {
    for (const f of SAVED_CORPUS.facilities) {
      if (!f.question) continue;
      const id = facilityIdByName(db, f.name);
      expect(unsupportedPresuppositions(f.question, confirmedAt(db, id)), f.name).toEqual([]);
    }
  });

  it("briefs built from saved research presuppose nothing the site does not confirm (BC2)", () => {
    for (const slot of [1, 2, 3]) {
      const b = getBriefView(db, company[slot].res.briefId!)!;
      const t = b.content.talkTrack;
      const confirmed = b.facilityId ? confirmedAt(db, b.facilityId) : [];
      for (const text of [t.question, t.operatorOpener, t.switchboardOpener, ...t.followUps, b.content.nextStep]) {
        expect(unsupportedPresuppositions(text, confirmed), text).toEqual([]);
      }
      expect(t.switchboardOpener).toMatch(/^Hi, this is \S+ with Formic\. /);
    }
  });

  it("World Pantry and True Story searches find no saved match and say what was searched", () => {
    for (const slot of [5, 6]) {
      const { res } = discovery[slot];
      expect(res.status).toBe("partial");
      expect(res.resultCount).toBe(0);
      const v = getSavedSearchView(db, res.savedSearchId!)!;
      expect(v.results).toEqual([]);
      expect(v.status).toBe("partial");
      expect(res.statusReason).toBe("No saved record matched yet. Live web search pending — ANTHROPIC_API_KEY not configured.");
      expect(v.searchedSummary).toMatch(/No saved record matched yet\. Live web search pending — ANTHROPIC_API_KEY not configured\./);
      // "0 matches" is reserved for a finished live search and qualification pass.
      expect(v.searchedSummary).not.toMatch(/0 matches/);
      expect(v.searchedSummary).toMatch(/Checked \d+ stored facilities inside East Bay waterfront/);
      expect(v.criteria.derivedFrom.facts.length).toBeGreaterThan(0);
    }
  });

  it("match reasons and brief views link searches back to their reference brief", () => {
    const fireId = facilityIdByName(db, "Firebrand");
    const reasons = matchReasonsForFacility(db, fireId);
    const marys = reasons.find((r) => r.searchId === discovery[4].res.savedSearchId);
    expect(marys?.referenceBriefId).toBe(company[1].res.briefId);
    expect(marys?.referenceOrgName).toBe("Mary's Gone Crackers");
    const brief = getBriefView(db, company[1].res.briefId!)!;
    expect(brief.derivedSearches.map((d) => d.id)).toContain(discovery[4].res.savedSearchId);
    expect(listSavedSearches(db).some((s) => s.id === discovery[4].res.savedSearchId && s.resultCount === 2)).toBe(true);
    expect(listBriefs(db).length).toBe(3);
  });

  it("a retry reuses the same brief and the same saved search (no duplicates)", async () => {
    const def1 = FIRST_BATCH.find((d) => d.slot === 1)!;
    const again = await executeCompanyResearch(db, def1.input as CompanyResearchInput, offlineCtx(db, company[1].runId));
    expect(again.briefId).toBe(company[1].res.briefId);
    expect((db.prepare(`SELECT COUNT(*) AS n FROM briefs WHERE run_id = ?`).get(company[1].runId) as { n: number }).n).toBe(1);

    const def4 = FIRST_BATCH.find((d) => d.slot === 4)!;
    const facilitiesBefore = (db.prepare(`SELECT COUNT(*) AS n FROM facilities`).get() as { n: number }).n;
    const re = await executeDiscovery(db, { ...(def4.input as DiscoveryInput), referenceBriefId: company[1].res.briefId! }, offlineCtx(db, discovery[4].runId));
    expect(re.savedSearchId).toBe(discovery[4].res.savedSearchId);
    expect((db.prepare(`SELECT COUNT(*) AS n FROM saved_searches WHERE run_id = ?`).get(discovery[4].runId) as { n: number }).n).toBe(1);
    expect((db.prepare(`SELECT COUNT(*) AS n FROM search_results WHERE saved_search_id = ?`).get(re.savedSearchId) as { n: number }).n).toBe(2);
    expect((db.prepare(`SELECT COUNT(*) AS n FROM facilities`).get() as { n: number }).n).toBe(facilitiesBefore);
  });

  it("an unknown company with no saved research stays pending without a brief", async () => {
    const runId = createRun(db, { kind: "company_research", label: "Research: Acme Widgets", input: { query: "Acme Widgets" } });
    const res = await executeCompanyResearch(db, { query: "Acme Widgets" }, offlineCtx(db, runId));
    expect(res.status).toBe("pending");
    expect(res.briefId).toBeNull();
    expect(res.statusReason).toMatch(/No saved research/);
  });

  it("a plain-language request uses the same matcher on saved records", async () => {
    const runId = createRun(db, { kind: "discovery", label: "Discover: chocolate", input: { query: "East Bay chocolate makers wrapping bars", kind: "plain" } });
    const res = await executeDiscovery(db, { query: "East Bay chocolate makers wrapping bars", kind: "plain" }, offlineCtx(db, runId));
    expect(res.status).toBe("partial");
    const v = getSavedSearchView(db, res.savedSearchId!)!;
    expect(v.results.map((r) => r.facility.name).some((n) => /TCHO/.test(n))).toBe(true);
    expect(v.criteria.derivedFrom.briefId).toBeNull();
    expect(v.criteria.derivedFrom.facts.some((f) => f.includes("from the request"))).toBe(true);
  });

  it("an existing Formic customer surfaces as existing_customer with its CRM owner", async () => {
    const tchoOrg = (db.prepare(`SELECT id FROM organizations WHERE name = 'TCHO Chocolate'`).get() as { id: string }).id;
    db.prepare(`UPDATE organizations SET crm_status = 'customer', account_owner = 'Jordan Rep' WHERE id = ?`).run(tchoOrg);
    const def4 = FIRST_BATCH.find((d) => d.slot === 4)!;
    const runId = createRun(db, { kind: "discovery", label: def4.label, input: def4.input });
    const res = await executeDiscovery(db, { ...(def4.input as DiscoveryInput), referenceBriefId: company[1].res.briefId! }, offlineCtx(db, runId));
    const tcho = getSavedSearchView(db, res.savedSearchId!)!.results.find((r) => /TCHO/.test(r.facility.name))!;
    expect(tcho.matchKind).toBe("existing_customer");
    expect(tcho.matchReason).toContain("Existing Formic customer — account owner Jordan Rep");
    db.prepare(`UPDATE organizations SET crm_status = 'unknown', account_owner = NULL WHERE id = ?`).run(tchoOrg);
  });

  it("a discovery whose reference brief has no verified operating facts is blocked", async () => {
    const runId = createRun(db, { kind: "company_research", label: "Research: Acme Widgets 2", input: { query: "Acme Widgets 2" } });
    const orgId = (await executeCompanyResearch(db, { query: "Acme Widgets 2" }, offlineCtx(db, runId))).briefId;
    expect(orgId).toBeNull();
    const org = db.prepare(`SELECT id FROM organizations WHERE name = 'Acme Widgets 2'`).get() as { id: string };
    db.prepare(
      `INSERT INTO briefs (id, run_id, org_id, facility_id, query, status, provenance, as_of, content_json, created_at, updated_at)
       VALUES ('brief_empty', ?, ?, NULL, 'Acme Widgets 2', 'draft', 'saved', ?, '{}', ?, ?)`,
    ).run(runId, org.id, NOW.toISOString(), NOW.toISOString(), NOW.toISOString());
    const dRun = createRun(db, { kind: "discovery", label: "Discover", input: { query: "like Acme", kind: "reference_brief", referenceBriefId: "brief_empty" } });
    const res = await executeDiscovery(db, { query: "like Acme", kind: "reference_brief", referenceBriefId: "brief_empty" }, offlineCtx(db, dRun));
    expect(res.status).toBe("blocked");
    expect(res.savedSearchId).toBeNull();
    expect(res.statusReason).toMatch(/no verified operating evidence/);
  });
});
