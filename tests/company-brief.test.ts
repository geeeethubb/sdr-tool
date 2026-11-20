/**
 * Brief content (R2b) built only from stored records: the saved corpus, Formic references, routes and talk track.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { openDb, type DB } from "@/lib/db";
import { ensureWorkspace } from "@/lib/batch/bootstrap";
import { createRun } from "@/lib/batch/runs";
import { FIRST_BATCH } from "@/lib/batch/definitions";
import { getActiveTerritory } from "@/lib/research/territory";
import { buildBrief, buildBriefContent } from "@/lib/research/brief";
import { executeCompanyResearch, getBriefView } from "@/lib/research/company";
import { resetProviderCache } from "@/lib/research/providers";
import type { CompanyResearchInput } from "@/lib/types";

const NOW = new Date("2026-11-19T17:00:00.000Z");

function tmpDb(): DB {
  return openDb(path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`));
}

function id(db: DB, sql: string, ...p: unknown[]): string {
  const r = db.prepare(sql).get(...p) as { id: string } | undefined;
  if (!r) throw new Error(`not found: ${sql}`);
  return r.id;
}

const marysInput = FIRST_BATCH.find((d) => d.slot === 1)!.input as CompanyResearchInput;

describe("buildBriefContent from saved research", () => {
  let db: DB;
  let marysOrg: string;
  let reno: string;

  beforeAll(() => {
    db = tmpDb();
    ensureWorkspace(db);
    marysOrg = id(db, `SELECT id FROM organizations WHERE name = 'Mary''s Gone Crackers'`);
    reno = id(db, `SELECT id FROM facilities WHERE city = 'Reno'`);
  });

  afterEach(() => {
    delete process.env.SDR_CALLBACK_NUMBER;
    resetProviderCache();
  });

  it("Mary's: what happens at the address, separate companies, quoted relationships and territory", () => {
    const c = buildBriefContent(db, { orgId: marysOrg, facilityId: reno, input: marysInput, provenance: "saved" });
    expect(c.headline).toBe("Reno, NV cracker plant operated by Rosseau Inc. for Mary's Gone Crackers · parent: Dare Foods");
    expect(c.site.address).toBe("9480 N Virginia St., Reno, NV 89506");
    expect(c.site.facilityType).toBe("production_plant");
    expect(c.site.whatHappensHere.status).toBe("published");
    expect(c.site.whatHappensHere.evidenceIds.length).toBeGreaterThan(0);
    expect(c.site.territoryLabel).toBe("Outside East Bay waterfront (Reno, NV) — named lookup");
    expect(c.companies.brand.name).toBe("Mary's Gone Crackers");
    expect(c.companies.operator.name).toBe("Rosseau Inc.");
    expect(c.companies.parent.name).toBe("Dare Foods");
    const rel = c.companies.relationshipNotes.find((n) => n.text.startsWith("Rosseau Inc., a subsidiary of Dare Foods, has acquired"));
    expect(rel?.text).toContain("“Rosseau Inc., a subsidiary of Dare Foods, has since acquired these operations");
    expect(rel?.status).toBe("published");
    expect(rel?.evidenceIds.length).toBe(1);
  });

  it("Mary's: worth discussing keeps unconfirmed work as questions", () => {
    const c = buildBriefContent(db, { orgId: marysOrg, facilityId: reno, input: marysInput, provenance: "saved" });
    expect(c.worthDiscussing.tags).toContainEqual({ kind: "product", value: "crackers", status: "published" });
    expect(c.worthDiscussing.tags).toContainEqual({ kind: "work_step", value: "case packing", status: "hypothesis" });
    expect(c.worthDiscussing.workSteps[0]).toMatchObject({ text: "Crackers → shipping cases?", status: "hypothesis" });
    expect(c.worthDiscussing.workSteps.some((w) => w.text === "Case packing?")).toBe(true);
    // Case packing is only a hypothesis at Reno: it is asked about once, whether it happens and how (never "Is case
    // packing done by hand today?", which presupposes it), and the volume question does not assume cases (C3).
    expect(c.worthDiscussing.openQuestions).toEqual([
      "Is case packing done at this site — and if so, by hand or on a machine?",
      "How much finished product goes out on a typical production day?",
      "How many people work that step per shift?",
    ]);
  });

  it("Mary's: who knows the work, the best route, email fallback and the talk track", () => {
    const c = buildBriefContent(db, { orgId: marysOrg, facilityId: reno, input: marysInput, provenance: "saved" });
    expect(c.whoKnowsTheWork.targetRoles).toEqual([
      "Engineering contact named in the Nevada expansion filing (Dare Foods)",
      "Packaging manager",
      "Plant manager",
      "Operations/engineering lead",
    ]);
    expect(c.whoKnowsTheWork.contacts[0]).toMatchObject({ label: "Dan Robinson — Director, Engineering and Supply Network Optimization, Dare Foods Limited", status: "published" });
    const planned = c.whoKnowsTheWork.contacts.find((x) => /Plant manager/.test(x.label));
    expect(planned?.status).toBe("hypothesis");
    expect(c.whoKnowsTheWork.bestRoute).toMatchObject({
      summary: "Direct business line (289) 925-8633 · Dan Robinson · dated Aug 7, 2025",
      routeType: "direct_line",
    });
    expect(c.whoKnowsTheWork.emailFallback).toBe("drobinson@darefoods.com");
    // The corpus question names only the confirmed product; the reception opener is the Calls wording (callprep).
    expect(c.talkTrack.question).toBe("How do finished crackers get packed for shipping today?");
    expect(c.talkTrack.switchboardOpener).toBe("Hi, this is Nick with Formic. I'm trying to reach whoever oversees packing at the Reno plant. Are you the right person?");
    expect(c.talkTrack.unconfirmedNote).toBe("Packing method unconfirmed");
    expect(c.talkTrack.followUps.length).toBeLessThanOrEqual(2);
    expect(c.nextStep).toBe("Call Dan Robinson on the direct business line (289) 925-8633 and ask: “How do finished crackers get packed for shipping today?”");
  });

  it("Mary's: strongest evidence, key unknown and peers come from stored records", () => {
    const built = buildBrief(db, { orgId: marysOrg, facilityId: reno, input: marysInput, provenance: "saved" });
    const c = built.content;
    expect(c.strongestEvidence?.text).toBe(
      "Reno facility address in the Nevada expansion filing: 9480 N Virginia St., Reno, NV 89506. (Nevada GOED board packet, dated Aug 7, 2025)",
    );
    expect(built.strongestEvidenceId).toBe(c.strongestEvidence?.evidenceIds[0]);
    expect(c.keyUnknown).toBe("Packaging step unconfirmed: no source says how crackers are packed for shipping at Reno, NV.");
    expect(built.keyUnknown).toBe(c.keyUnknown);
    const fire = c.peers.find((p) => /Firebrand/.test(p.name));
    expect(fire).toMatchObject({ kind: "company_peer" });
    // The only support for Firebrand's baking is a 2022 city record: the peer line keeps its date (spec §2 historical qualifiers).
    expect(fire?.reason).toBe("Same product family in Alameda: makes bread and baked goods; also baking (documented in 2022)");
    expect(c.peers.some((p) => /Peerless|McLaughlin|Almanac/.test(p.name))).toBe(false);
  });

  it("voicemail uses the configured callback number", () => {
    process.env.SDR_CALLBACK_NUMBER = "510-555-0199";
    resetProviderCache();
    const c = buildBriefContent(db, { orgId: marysOrg, facilityId: reno, input: marysInput, provenance: "saved" });
    expect(c.talkTrack.voicemail).toContain("You can reach me at (510) 555-0199.");
  });

  it("Peerless (named lookup in the territory): published switchboard and territory zone", async () => {
    const runId = createRun(db, { kind: "company_research", label: "Research: Peerless Coffee & Tea", input: { query: "Peerless Coffee & Tea" } });
    const res = await executeCompanyResearch(db, { query: "Peerless Coffee & Tea" }, {
      runId,
      research: null,
      geocoder: null,
      territory: getActiveTerritory(db),
      now: NOW,
      log: () => {},
    });
    const b = getBriefView(db, res.briefId!)!;
    expect(b.content.whoKnowsTheWork.bestRoute?.summary).toBe("Facility switchboard (510) 763-1763 · dated Feb 27, 2024");
    expect(b.content.site.territoryLabel).toBe("Inside East Bay waterfront · Oakland–Alameda estuary");
    expect(b.territoryStatus).toBe("inside");
    expect(b.content.talkTrack.question).toBe("Who runs packing for wholesale coffee orders?");
    expect(b.content.whoKnowsTheWork.emailFallback).toBe("cs@peerlesscoffee.com");
    // Bagging is a hypothesis at Peerless: one question asks whether it happens there and how.
    expect(b.content.worthDiscussing.openQuestions[0]).toBe("Is bagging done at this site — and if so, by hand or on a machine?");
    expect(b.content.nextStep).toBe("Call the facility switchboard (510) 763-1763 and ask for the packaging manager.");
  });

  it("True Story: public deployment with task and limits, stored as a brief reference", async () => {
    const def = FIRST_BATCH.find((d) => d.slot === 3)!;
    const runId = createRun(db, { kind: "company_research", label: def.label, input: def.input });
    const res = await executeCompanyResearch(db, def.input as CompanyResearchInput, {
      runId,
      research: null,
      geocoder: null,
      territory: getActiveTerritory(db),
      now: NOW,
      log: () => {},
    });
    const b = getBriefView(db, res.briefId!)!;
    const dep = b.content.formic.publicDeployments[0];
    expect(dep.title).toMatch(/Land O.Frost/);
    expect(dep.url).toMatch(/formic\.co/);
    expect(dep.task).toMatch(/palletizing/i);
    expect(dep.limits).toMatch(/workers still pack cases by hand/);
    expect(b.content.formic.internalCustomers).toEqual([]);
    expect(b.content.formic.possibleIntroductions).toEqual([]);
    const refs = db.prepare(`SELECT reference_id FROM brief_references WHERE brief_id = ?`).all(res.briefId) as { reference_id: string }[];
    expect(refs.map((r) => r.reference_id)).toContain(dep.referenceId);
  });

  it("internal customers are labeled for rep use; only documented / rep-confirmed links are suggested as introductions", () => {
    const rosseau = id(db, `SELECT id FROM organizations WHERE name = 'Rosseau Inc.'`);
    const now = NOW.toISOString();
    db.prepare(
      `INSERT INTO formic_references (id, dedupe_key, kind, title, org_id, url, task, limits, basis, internal_only, created_at)
       VALUES ('fref_int', 'test:int', 'internal_customer', 'Rosseau Inc. — palletizing cell', ?, NULL, 'Palletizing cracker cases', 'One line only', 'crm_import', 1, ?)`,
    ).run(rosseau, now);
    db.prepare(
      `INSERT INTO formic_references (id, dedupe_key, kind, title, org_id, url, task, limits, basis, internal_only, created_at)
       VALUES ('fref_doc', 'test:doc', 'possible_introduction', 'Dare Foods engineering — documented contact', NULL, NULL, 'Engineering lead named in the filing', NULL, 'documented', 0, ?)`,
    ).run(now);
    db.prepare(
      `INSERT INTO formic_references (id, dedupe_key, kind, title, org_id, url, task, limits, basis, internal_only, created_at)
       VALUES ('fref_inv', 'test:inv', 'possible_introduction', 'Snack distributor — rumored link', NULL, NULL, NULL, 'Unverified', 'to_investigate', 0, ?)`,
    ).run(now);
    db.prepare(`INSERT INTO formic_reference_targets (reference_id, org_id, relevance) VALUES ('fref_doc', ?, 'Named in the filing')`).run(marysOrg);
    db.prepare(`INSERT INTO formic_reference_targets (reference_id, org_id, relevance) VALUES ('fref_inv', ?, NULL)`).run(marysOrg);

    const c = buildBriefContent(db, { orgId: marysOrg, facilityId: reno, input: marysInput, provenance: "saved" });
    expect(c.formic.internalCustomers).toEqual([
      { referenceId: "fref_int", title: "Rosseau Inc. — palletizing cell", note: "For rep use · This account is a Formic customer · Palletizing cracker cases · Limits: One line only" },
    ]);
    const doc = c.formic.possibleIntroductions.find((x) => x.referenceId === "fref_doc")!;
    expect(doc.basis).toBe("Documented connection");
    expect(doc.note).toMatch(/^Documented connection — confirm with the territory rep before mentioning it\./);
    const inv = c.formic.possibleIntroductions.find((x) => x.referenceId === "fref_inv")!;
    expect(inv.basis).toBe("To investigate");
    expect(inv.note).toBe("To investigate — not a confirmed introduction. Unverified");
  });

  it("a brief without a site says so and points to the next research step", () => {
    const c = buildBriefContent(db, { orgId: marysOrg, facilityId: null, input: marysInput, provenance: "saved" });
    expect(c.site.facilityId).toBeNull();
    expect(c.site.territoryLabel).toBe("Territory unverified");
    expect(c.headline).toBe("Mary's Gone Crackers: no operating facility address found yet");
    expect(c.whoKnowsTheWork.bestRoute).toBeNull();
    expect(c.nextStep).toBe("Research the operating facility address (plant or co-packer).");
    expect(c.keyUnknown).toMatch(/^Site unconfirmed/);
  });
});
