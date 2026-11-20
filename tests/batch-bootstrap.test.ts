/**
 * Workspace bootstrap + saved corpus loading (R2a). Uses temp database files only.
 * The territory module is wrapped so these tests run before and after the retrieval owner's implementation lands:
 * real functions are used when implemented; a stub that throws "not implemented" falls back to "unverified".
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import fs from "node:fs";

vi.mock("../src/lib/research/territory", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/lib/research/territory")>();
  const notImplemented = (e: unknown) => /not implemented/i.test(String(e instanceof Error ? e.message : e));
  return {
    ...real,
    getActiveTerritory: (db: import("../src/lib/db").DB) => {
      try {
        return real.getActiveTerritory(db);
      } catch (e) {
        if (!notImplemented(e)) throw e;
        const row = db.prepare(`SELECT config_json FROM territories WHERE is_default = 1 LIMIT 1`).get() as { config_json: string } | undefined;
        return row ? JSON.parse(row.config_json) : real.DEFAULT_TERRITORY;
      }
    },
    checkTerritory: (addr: Parameters<typeof real.checkTerritory>[0], cfg: Parameters<typeof real.checkTerritory>[1]) => {
      try {
        return real.checkTerritory(addr, cfg);
      } catch (e) {
        if (!notImplemented(e)) throw e;
        return { status: "unverified", method: "none", zoneId: null, zoneName: null, evidence: "Territory check not available (test fallback)" };
      }
    },
  };
});

import { openDb, type DB } from "../src/lib/db";
import { ensureWorkspace, FIRST_BATCH_ID, firstBatchRunId } from "../src/lib/batch/bootstrap";
import { FIRST_BATCH, FIRST_BATCH_NAME } from "../src/lib/batch/definitions";
import {
  getSavedCorpusIndex,
  loadSavedCorpus,
  SAVED_CORPUS,
  SAVED_CORPUS_HASH_KEY,
  SAVED_RECORDS_SEARCH_ID,
  SAVED_RECORDS_SEARCH_NAME,
  SAVED_RECORDS_SUMMARY,
  savedDateIso,
} from "../src/lib/saved/load";
import { checkTerritory, DEFAULT_TERRITORY } from "../src/lib/research/territory";
import { getSetting } from "../src/lib/repo";
import { bestRoutes, contactStatus, facilityCard, routeViews } from "../src/lib/read";
import type { SavedCorpus } from "../src/lib/saved/schema";

const dbs: { db: DB; file: string }[] = [];
function tempDb(): DB {
  const file = path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`);
  const db = openDb(file);
  dbs.push({ db, file });
  return db;
}
afterEach(() => {
  for (const { db, file } of dbs.splice(0)) {
    db.close();
    for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
  }
});

const TABLES = [
  "territories",
  "batches",
  "runs",
  "sources",
  "organizations",
  "org_aliases",
  "org_relationships",
  "facilities",
  "facility_tags",
  "contacts",
  "phone_numbers",
  "contact_routes",
  "evidence",
  "formic_references",
  "formic_reference_targets",
  "saved_searches",
  "search_results",
] as const;

function counts(db: DB): Record<string, number> {
  const out: Record<string, number> = {};
  for (const t of TABLES) out[t] = (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
  return out;
}

function facilityIdByKey(db: DB, key: string): string {
  const idx = getSavedCorpusIndex(db);
  const id = idx?.facilities[key];
  if (!id) throw new Error(`no facility for ${key}`);
  return id;
}

/** Real territory check available (retrieval owner's module landed with zones)? */
function territoryImplemented(): boolean {
  if (!DEFAULT_TERRITORY.zones.length) return false;
  try {
    checkTerritory({ line: "260 Oak Street", city: "Oakland", state: "CA", zip: "94607" }, DEFAULT_TERRITORY);
    return true;
  } catch {
    return false;
  }
}

describe("ensureWorkspace", () => {
  it("creates one batch and exactly six defined runs with stable ids, and is idempotent", () => {
    const db = tempDb();
    ensureWorkspace(db);
    const first = counts(db);
    ensureWorkspace(db);
    ensureWorkspace(db);
    expect(counts(db)).toEqual(first);

    const batches = db.prepare(`SELECT * FROM batches`).all() as { id: string; kind: string; name: string; status: string; launched_at: string | null }[];
    expect(batches).toHaveLength(1);
    expect(batches[0]).toMatchObject({ id: FIRST_BATCH_ID, kind: "first_batch", name: FIRST_BATCH_NAME, status: "defined", launched_at: null });

    const runs = db.prepare(`SELECT * FROM runs ORDER BY slot`).all() as {
      id: string;
      slot: number;
      kind: string;
      label: string;
      status: string;
      batch_id: string;
      depends_on_run_id: string | null;
      input_json: string;
      attempt_count: number;
    }[];
    expect(runs).toHaveLength(6);
    for (const def of FIRST_BATCH) {
      const r = runs.find((x) => x.slot === def.slot)!;
      expect(r.id).toBe(firstBatchRunId(def.slot));
      expect(r).toMatchObject({ kind: def.kind, label: def.label, status: "defined", batch_id: FIRST_BATCH_ID, attempt_count: 0 });
      expect(JSON.parse(r.input_json)).toEqual(def.input);
      expect(r.depends_on_run_id).toBe(def.dependsOnSlot ? firstBatchRunId(def.dependsOnSlot) : null);
    }
    expect(runs.slice(0, 3).map((r) => JSON.parse(r.input_json).query)).toEqual(["Mary's Gone Crackers", "World Pantry", "True Story Foods"]);
  });

  it("creates the default territory once and never overwrites an edited territory", () => {
    const db = tempDb();
    ensureWorkspace(db);
    const rows = db.prepare(`SELECT * FROM territories`).all() as { id: string; is_default: number; config_json: string }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: DEFAULT_TERRITORY.id, is_default: 1 });
    expect(JSON.parse(rows[0].config_json)).toEqual(DEFAULT_TERRITORY);

    const edited = { ...DEFAULT_TERRITORY, name: "Edited territory" };
    db.prepare(`UPDATE territories SET config_json = ?, name = ? WHERE id = ?`).run(JSON.stringify(edited), edited.name, DEFAULT_TERRITORY.id);
    ensureWorkspace(db);
    const after = db.prepare(`SELECT name, config_json FROM territories`).all() as { name: string; config_json: string }[];
    expect(after).toHaveLength(1);
    expect(after[0].name).toBe("Edited territory");
  });

  it("keeps launched runs as they are when bootstrapping again", () => {
    const db = tempDb();
    ensureWorkspace(db);
    db.prepare(`UPDATE runs SET status = 'succeeded', label = 'custom' WHERE slot = 1`).run();
    ensureWorkspace(db);
    const r = db.prepare(`SELECT status, label FROM runs WHERE slot = 1`).get() as { status: string; label: string };
    expect(r).toEqual({ status: "succeeded", label: "custom" });
  });
});

describe("loadSavedCorpus", () => {
  it("is idempotent even when forced to reload (stable facility / phone / route / evidence counts)", () => {
    const db = tempDb();
    ensureWorkspace(db);
    const before = counts(db);
    const forced = loadSavedCorpus(db, SAVED_CORPUS, { force: true });
    expect(forced.skipped).toBe(false);
    expect(counts(db)).toEqual(before);
    const again = loadSavedCorpus(db, SAVED_CORPUS);
    expect(again.skipped).toBe(true);
    expect(counts(db)).toEqual(before);

    expect(before.facilities).toBe(SAVED_CORPUS.facilities.length);
    expect(before.sources).toBe(SAVED_CORPUS.sources.length);
    expect(before.organizations).toBe(SAVED_CORPUS.organizations.length);
    expect(before.formic_references).toBe(SAVED_CORPUS.formicReferences.length);
    expect(before.saved_searches).toBe(1);
    expect(before.search_results).toBe(5);
  });

  it("stores the corpus hash and reloads only when the corpus changes", () => {
    const db = tempDb();
    ensureWorkspace(db);
    const hash = getSetting<string | null>(db, SAVED_CORPUS_HASH_KEY, null);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(loadSavedCorpus(db).skipped).toBe(true);

    const changed: SavedCorpus = JSON.parse(JSON.stringify(SAVED_CORPUS));
    changed.label = changed.label + " (edited)";
    const res = loadSavedCorpus(db, changed);
    expect(res.skipped).toBe(false);
    expect(getSetting<string | null>(db, SAVED_CORPUS_HASH_KEY, null)).toBe(res.hash);
    expect(res.hash).not.toBe(hash);
  });

  it("stores sources with saved provenance and their original dates", () => {
    const db = tempDb();
    ensureWorkspace(db);
    const s = db.prepare(`SELECT * FROM sources WHERE url = ?`).get(
      "https://goed.nv.gov/wp-content/uploads/2025/08/6-B.-Marys-Gone-Crackers-Inc.-Board-Packet.pdf",
    ) as { provider: string; provenance: string; published_at: string; retrieved_at: string; domain: string };
    expect(s).toMatchObject({ provider: "saved", provenance: "saved", domain: "goed.nv.gov" });
    expect(s.published_at).toBe("2025-08-07T12:00:00.000Z");
    expect(s.retrieved_at).toBe("2026-11-18T12:00:00.000Z");
    // Noon UTC keeps the calendar day in every US zone.
    expect(new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", day: "numeric" }).format(new Date(s.published_at))).toBe("7");
    expect(savedDateIso("2026-11-18")).toBe("2026-11-18T12:00:00.000Z");
    expect(savedDateIso(null)).toBeNull();
  });

  it("puts every corpus fact on its facility with its source, status and quote", () => {
    const db = tempDb();
    ensureWorkspace(db);
    for (const f of SAVED_CORPUS.facilities) {
      const facilityId = facilityIdByKey(db, f.key);
      for (const fact of f.facts) {
        const ev = db
          .prepare(
            `SELECT e.*, s.url FROM evidence e JOIN sources s ON s.id = e.source_id
             WHERE e.subject_type = 'facility' AND e.subject_id = ? AND e.field = ? AND e.claim = ?`,
          )
          .get(facilityId, fact.field, fact.claim) as { status: string; quote: string | null; url: string; provenance: string; observed_at: string } | undefined;
        expect(ev, `${f.key}: ${fact.claim}`).toBeTruthy();
        const src = SAVED_CORPUS.sources.find((x) => x.key === fact.sourceKey)!;
        expect(ev!.url).toBe(src.url);
        expect(ev!.status).toBe(fact.status);
        expect(ev!.provenance).toBe("saved");
        expect(ev!.observed_at).toBe(savedDateIso(src.publishedAt ?? src.retrievedAt));
        if (fact.quote) expect(ev!.quote).toBeTruthy();
      }
    }
    // Reno plant address, published in the Nevada filing.
    const reno = db.prepare(`SELECT * FROM facilities WHERE id = ?`).get(facilityIdByKey(db, "marys_reno")) as Record<string, unknown>;
    expect(reno).toMatchObject({ address_line: "9480 N Virginia St.", city: "Reno", state: "NV", zip: "89506", facility_type: "production_plant", provenance: "saved", is_demo: 0 });
  });

  it("keeps the README question as a hypothesis the queue can read", () => {
    const db = tempDb();
    ensureWorkspace(db);
    const q = db
      .prepare(`SELECT * FROM evidence WHERE subject_type = 'facility' AND subject_id = ? AND field = 'question'`)
      .all(facilityIdByKey(db, "peerless_oakland")) as { claim: string; status: string; source_id: string | null }[];
    expect(q).toHaveLength(1);
    expect(q[0]).toMatchObject({ claim: "Who runs packing for wholesale coffee orders?", status: "hypothesis" });
    // README text is a research note, not a claim from a source (docs/pilot/IMPLEMENTATION_PLAN.md decision 7, BC3).
    expect(q[0].source_id).toBeNull();
  });

  it("a changed README question adds a new research note and keeps the old row; an unchanged one is not duplicated", () => {
    const db = tempDb();
    ensureWorkspace(db);
    const fire = facilityIdByKey(db, "firebrand_alameda");
    const peerless = facilityIdByKey(db, "peerless_oakland");
    // An older corpus stored a presupposing question cited to a source (stored rows are never edited or deleted).
    const src = (db.prepare(`SELECT source_id FROM evidence WHERE subject_type = 'facility' AND subject_id = ? AND source_id IS NOT NULL LIMIT 1`).get(fire) as { source_id: string }).source_id;
    db.prepare(
      `INSERT INTO evidence (id, dedupe_key, subject_type, subject_id, field, claim, value, status, quote, source_id, observed_at, provenance, created_at)
       VALUES ('ev_old_q', 'old-q', 'facility', ?, 'question', 'How are bagged loaves grouped into wholesale orders?', 'How are bagged loaves grouped into wholesale orders?', 'hypothesis', NULL, ?, '2022-09-20', 'saved', '2026-11-01T00:00:00.000Z')`,
    ).run(fire, src);
    db.prepare(
      `INSERT INTO evidence (id, dedupe_key, subject_type, subject_id, field, claim, value, status, quote, source_id, observed_at, provenance, created_at)
       VALUES ('ev_old_pq', 'old-pq', 'facility', ?, 'question', 'Who runs packing for wholesale coffee orders?', 'Who runs packing for wholesale coffee orders?', 'hypothesis', NULL, ?, '2022-09-20', 'saved', '2026-11-01T00:00:00.000Z')`,
    ).run(peerless, src);
    loadSavedCorpus(db, SAVED_CORPUS, { force: true });
    const qs = (id: string) =>
      (db.prepare(`SELECT id, value FROM evidence WHERE subject_type = 'facility' AND subject_id = ? AND field = 'question' ORDER BY observed_at DESC, created_at DESC`).all(id) as { id: string; value: string }[]).map((r) => r.value);
    expect(qs(fire)).toEqual(["How do finished loaves get packed for wholesale orders today?", "How are bagged loaves grouped into wholesale orders?"]);
    expect(qs(peerless).filter((q) => q === "Who runs packing for wholesale coffee orders?")).toHaveLength(2); // the seeded old row + the first load's; no third
  });

  it("flags East Bay records as demo and named-company sites as not demo", () => {
    const db = tempDb();
    ensureWorkspace(db);
    for (const f of SAVED_CORPUS.facilities) {
      const row = db.prepare(`SELECT is_demo, provenance FROM facilities WHERE id = ?`).get(facilityIdByKey(db, f.key)) as { is_demo: number; provenance: string };
      expect(row.is_demo).toBe(f.isDemo ? 1 : 0);
      expect(row.provenance).toBe("saved");
    }
  });

  it("parses Courage and Peerless phones into callable routes with sources", () => {
    const db = tempDb();
    ensureWorkspace(db);
    const phone = (e164: string) =>
      db.prepare(`SELECT * FROM phone_numbers WHERE e164 = ?`).get(e164) as { display: string; kind: string; status: string; provenance: string; source_date: string } | undefined;
    expect(phone("+18004006454")).toMatchObject({ display: "(800) 400-6454", kind: "toll_free", status: "active", provenance: "saved", source_date: "2019-03-07" });
    expect(phone("+15107631763")).toMatchObject({ display: "(510) 763-1763", kind: "switchboard", source_date: "2024-02-27" });
    expect(phone("+18002353237")).toMatchObject({ display: "(800) 235-3237", kind: "toll_free" });
    expect(phone("+15165184781")).toMatchObject({ kind: "corporate" }); // "(516)518-4781"
    expect(phone("+12899258633")).toMatchObject({ kind: "direct" });

    const peerlessId = facilityIdByKey(db, "peerless_oakland");
    const routes = routeViews(db, peerlessId);
    const office = routes.find((r) => r.phone?.e164 === "+15107631763")!;
    expect(office).toMatchObject({ routeType: "facility_switchboard", label: "Office phone", callable: true, provenance: "saved", contactId: null });
    expect(office.sourceUrl).toBe("https://www.peerlesscoffee.com/contact/");
    const email = routes.find((r) => r.routeType === "email")!;
    expect(email.email).toBe("cs@peerlesscoffee.com");
    const { best, fallback } = bestRoutes(routes, (cid) => contactStatus(db, cid));
    expect(best?.id).toBe(office.id); // a published switchboard beats the toll-free wholesale line
    expect(fallback?.phone?.e164).toBe("+18002353237");
    expect(facilityCard(db, peerlessId)?.callable).toBe(true);

    const courageRoutes = routeViews(db, facilityIdByKey(db, "courage_fairfield"));
    expect(courageRoutes).toHaveLength(1);
    // Credibility review (U1 §2.6): a toll-free main number with no site label is a company line, still callable.
    expect(courageRoutes[0]).toMatchObject({ routeType: "company_line", callable: true });
    expect(courageRoutes[0].phone?.e164).toBe("+18004006454");
  });

  it("attaches a person's published number and email to that contact only", () => {
    const db = tempDb();
    ensureWorkspace(db);
    const renoId = facilityIdByKey(db, "marys_reno");
    const dan = db.prepare(`SELECT * FROM contacts WHERE facility_id = ? AND full_name = 'Dan Robinson'`).get(renoId) as {
      id: string;
      email: string;
      email_status: string;
      evidence_id: string;
      role_category: string;
    };
    expect(dan).toMatchObject({ email: "drobinson@darefoods.com", email_status: "published", role_category: "engineering" });
    expect(dan.evidence_id).toBeTruthy();
    const routes = routeViews(db, renoId);
    const direct = routes.find((r) => r.phone?.e164 === "+12899258633")!;
    expect(direct).toMatchObject({ contactId: dan.id, routeType: "direct_line", callable: true });
    expect(routes.find((r) => r.routeType === "email")?.contactId).toBe(dan.id);
    // The planned plant manager stays a role-only hypothesis (no invented name).
    const role = db.prepare(`SELECT * FROM contacts WHERE facility_id = ? AND full_name IS NULL`).all(renoId) as { target_role: string }[];
    expect(role.map((r) => r.target_role)).toEqual(["Plant manager (planned hire per filing)"]);
    const roleEv = db.prepare(`SELECT status FROM evidence WHERE subject_type = 'contact' AND field = 'target_role' AND claim LIKE '%Plant manager%'`).get() as { status: string };
    expect(roleEv.status).toBe("hypothesis");
  });

  it("stores tags with their evidence status (manual work steps stay hypotheses)", () => {
    const db = tempDb();
    ensureWorkspace(db);
    const tags = db.prepare(`SELECT kind, value, status, evidence_id FROM facility_tags WHERE facility_id = ? ORDER BY kind, value`).all(
      facilityIdByKey(db, "firebrand_alameda"),
    ) as { kind: string; value: string; status: string; evidence_id: string | null }[];
    expect(tags).toContainEqual(expect.objectContaining({ kind: "work_step", value: "flow wrapping", status: "published" }));
    expect(tags.find((t) => t.value === "flow wrapping")?.evidence_id).toBeTruthy();
    expect(tags).toContainEqual({ kind: "work_step", value: "case packing", status: "hypothesis", evidence_id: null });
  });

  it("links organizations, relationships and aliases from the corpus", () => {
    const db = tempDb();
    ensureWorkspace(db);
    const idx = getSavedCorpusIndex(db)!;
    const rel = db.prepare(`SELECT * FROM org_relationships WHERE from_org_id = ? AND to_org_id = ?`).get(idx.organizations.marys, idx.organizations.rosseau) as {
      relation: string;
      status: string;
      evidence_id: string;
    };
    expect(rel).toMatchObject({ relation: "operated_by", status: "published" });
    const ev = db.prepare(`SELECT * FROM evidence WHERE id = ?`).get(rel.evidence_id) as { field: string; subject_id: string; quote: string };
    expect(ev).toMatchObject({ field: "relationship", subject_id: idx.organizations.marys });
    expect(ev.quote).toContain("Rosseau Inc.");
    expect(db.prepare(`SELECT COUNT(*) AS n FROM org_relationships`).get()).toEqual({ n: SAVED_CORPUS.relationships.length });
    const alias = db.prepare(`SELECT org_id FROM org_aliases WHERE normalized_alias = 'wp logistics'`).get() as { org_id: string };
    expect(alias.org_id).toBe(idx.organizations.worldpantry);
    const courage = db.prepare(`SELECT * FROM facilities WHERE id = ?`).get(idx.facilities.courage_fairfield) as Record<string, string>;
    expect(courage).toMatchObject({
      operator_org_id: idx.organizations.courage,
      brand_org_id: idx.organizations.truestory,
      parent_org_id: idx.organizations.vero,
    });
  });

  it("loads Formic references and their target organizations", () => {
    const db = tempDb();
    ensureWorkspace(db);
    const idx = getSavedCorpusIndex(db)!;
    const lof = db.prepare(`SELECT * FROM formic_references WHERE dedupe_key = 'saved:landofrost_palletizing'`).get() as Record<string, unknown>;
    expect(lof).toMatchObject({ kind: "public_deployment", basis: "public_story", internal_only: 0, org_id: idx.organizations.landofrost });
    expect(lof.source_id).toBe(idx.sources.formic_landofrost);
    const targets = db.prepare(`SELECT org_id, relevance FROM formic_reference_targets WHERE reference_id = ? ORDER BY org_id`).all(lof.id) as { org_id: string; relevance: string }[];
    expect(targets.map((t) => t.org_id).sort()).toEqual([idx.organizations.truestory, idx.organizations.courage].sort());
    const intro = db.prepare(`SELECT * FROM formic_references WHERE dedupe_key = 'saved:mariani_intro'`).get() as Record<string, unknown>;
    expect(intro).toMatchObject({ kind: "possible_introduction", basis: "to_investigate" });
  });

  it("creates the saved East Bay public-records search with five labeled results", () => {
    const db = tempDb();
    ensureWorkspace(db);
    const s = db.prepare(`SELECT * FROM saved_searches WHERE id = ?`).get(SAVED_RECORDS_SEARCH_ID) as Record<string, unknown>;
    expect(s).toMatchObject({
      name: SAVED_RECORDS_SEARCH_NAME,
      input_kind: "saved_records",
      is_demo: 1,
      provenance: "saved",
      status: "succeeded",
      result_count: 5,
      searched_summary: SAVED_RECORDS_SUMMARY,
      run_id: null,
      reference_brief_id: null,
      territory_id: DEFAULT_TERRITORY.id,
    });
    expect(SAVED_RECORDS_SUMMARY).toBe(
      "Five public records listed in the README for offline calling demos and territory tests, checked against their cited pages on 2026-11-18. This is not a discovery result.",
    );
    const criteria = JSON.parse(s.criteria_json as string);
    expect(criteria).toMatchObject({ productTerms: [], workSteps: [], facilityTypes: [], derivedFrom: { briefId: null, facts: [] } });

    const results = db.prepare(`SELECT * FROM search_results WHERE saved_search_id = ? ORDER BY rank`).all(SAVED_RECORDS_SEARCH_ID) as {
      facility_id: string;
      rank: number;
      match_kind: string;
      match_reason: string;
      shared_workflow: string | null;
      unconfirmed_json: string;
      next_action: string;
      provenance: string;
      evidence_ids_json: string;
    }[];
    expect(results).toHaveLength(5);
    const eastBay = SAVED_CORPUS.facilities.filter((f) => f.group === "east_bay_record");
    expect(results.map((r) => r.facility_id)).toEqual(eastBay.map((f) => facilityIdByKey(db, f.key)));
    results.forEach((r, i) => {
      expect(r.rank).toBe(i + 1);
      expect(r.match_kind).toBe("workflow_comparison");
      expect(r.shared_workflow).toBeNull();
      expect(r.provenance).toBe("saved");
      expect(r.match_reason).toBe(`Saved public record: ${eastBay[i].strongestEvidence}`);
      const unconfirmed = JSON.parse(r.unconfirmed_json) as string[];
      for (const u of unconfirmed) expect(u).toMatch(/^Manual .+\?$/);
      expect(JSON.parse(r.evidence_ids_json).length).toBeGreaterThan(0);
      expect(r.next_action).toBeTruthy();
    });
    const peerless = results.find((r) => r.facility_id === facilityIdByKey(db, "peerless_oakland"))!;
    // One stored next-action format (callprep.nextActionLine): routing instruction, then the kind of date; the number is
    // shown beside it from the structured route, never inside the text.
    expect(peerless.next_action).toBe("Site switchboard · Ask for the wholesale packing or production lead · dated Feb 27, 2024");
    expect(JSON.parse(peerless.unconfirmed_json)).toEqual(["Manual bagging?"]);
    const almanac = results.find((r) => r.facility_id === facilityIdByKey(db, "almanac_alameda"))!;
    expect(almanac.next_action).toMatch(/^Site switchboard · Ask for the brewery operations or packaging lead · /);
    for (const r of results) expect(r.next_action).not.toMatch(/\(\d{3}\)|\d{3}-\d{4}/);
  });

  it("never re-activates a route Nick retired when the corpus reloads", () => {
    const db = tempDb();
    ensureWorkspace(db);
    const facilityId = facilityIdByKey(db, "mclaughlin_emeryville");
    const route = routeViews(db, facilityId).find((r) => r.phone)!;
    db.prepare(`UPDATE contact_routes SET status = 'retired', retired_reason = 'wrong_person' WHERE id = ?`).run(route.id);
    loadSavedCorpus(db, SAVED_CORPUS, { force: true });
    expect(routeViews(db, facilityId).find((r) => r.id === route.id)?.status).toBe("retired");
  });

  it("rejects a corpus with a dangling source key without writing anything", () => {
    const db = tempDb();
    const bad: SavedCorpus = JSON.parse(JSON.stringify(SAVED_CORPUS));
    bad.facilities[0].facts[0].sourceKey = "does_not_exist";
    expect(() => loadSavedCorpus(db, bad)).toThrow(/unknown source key "does_not_exist"/);
    expect((db.prepare(`SELECT COUNT(*) AS n FROM facilities`).get() as { n: number }).n).toBe(0);
    expect((db.prepare(`SELECT COUNT(*) AS n FROM sources`).get() as { n: number }).n).toBe(0);
  });

  it.skipIf(!territoryImplemented())("places the East Bay records inside the territory and keeps other sites out", () => {
    const db = tempDb();
    ensureWorkspace(db);
    const status = (key: string) =>
      db.prepare(`SELECT territory_status, territory_method, territory_evidence, territory_checked_at FROM facilities WHERE id = ?`).get(facilityIdByKey(db, key)) as {
        territory_status: string;
        territory_method: string;
        territory_evidence: string;
        territory_checked_at: string;
      };
    for (const f of SAVED_CORPUS.facilities.filter((x) => x.group === "east_bay_record")) {
      expect(status(f.key).territory_status, f.key).toBe("inside");
      expect(status(f.key).territory_evidence).toBeTruthy();
    }
    expect(status("marys_reno").territory_status).not.toBe("inside");
    expect(status("courage_fairfield").territory_status).not.toBe("inside");
    // City only (no street address): never inside; checked and explained.
    expect(status("worldpantry_newark").territory_status).not.toBe("inside");
    expect(status("worldpantry_newark").territory_method).toBe("none");
    expect(status("worldpantry_newark").territory_checked_at).toBeTruthy();
    expect(status("worldpantry_newark").territory_evidence).toBeTruthy();
    // East Bay records were checked from their street addresses.
    expect(status("peerless_oakland").territory_method).toBe("address");
  });
});
