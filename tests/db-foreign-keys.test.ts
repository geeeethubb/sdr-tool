/**
 * Foreign keys without PRAGMA foreign_keys (docs/vercel/DESIGN.md §1). In Turso remote mode each statement outside a
 * transaction may run on a fresh server connection, so the app cannot rely on `PRAGMA foreign_keys = ON` and its 17
 * ON DELETE CASCADE relationships. The schema is kept; correctness must not depend on the cascades firing.
 *
 * Audit (this file is its executable record):
 * - The schema has exactly 17 ON DELETE CASCADE relationships and no SET NULL / SET DEFAULT actions.
 * - Every row-removing statement in src (DELETE FROM, REPLACE INTO, INSERT OR REPLACE) targets a table that no
 *   foreign key references at all (search_results, brief_references, review_decisions, facility_links), and no UPDATE
 *   changes a primary key: no delete leaves a child behind, so no explicit child deletes are needed today. A new
 *   delete from a referenced table fails this test until it removes its children explicitly in the same transaction
 *   and is added to EXPLICIT_CHILD_DELETES below.
 * - Every delete path runs here with foreign_keys OFF, and PRAGMA foreign_key_check then finds no orphan rows.
 *
 * Temp databases only (never ./data); runs on whichever driver SDR_DB_DRIVER selects.
 */
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import type { DB } from "@/lib/db";
import { ensureWorkspace } from "@/lib/batch/bootstrap";
import { createRun } from "@/lib/batch/runs";
import { FIRST_BATCH } from "@/lib/batch/definitions";
import { executeCompanyResearch } from "@/lib/research/company";
import { executeDiscovery } from "@/lib/research/discovery";
import { writeBriefReferences } from "@/lib/research/references";
import { recordReviewDecision, storeRouteRetype } from "@/lib/review/decisions";
import { revalidateWorkspace } from "@/lib/review/revalidate";
import { loadSavedCorpus, SAVED_CORPUS, SAVED_RECORDS_SEARCH_ID } from "@/lib/saved/load";
import { DEFAULT_TERRITORY } from "@/lib/research/territory";
import { FixtureFetcher, FixtureSearchProvider } from "@/lib/research/fixtureProvider";
import { FIXTURE_LABEL } from "@/lib/research/fixtures/corpus";
import { SearchFetchResearch } from "@/lib/research/searchFetchResearch";
import type { CompanyResearchInput, DiscoveryInput } from "@/lib/types";
import type { ResearchContext } from "@/lib/research/context";
import { seedFacility, tmpDb } from "./calls-fixtures";
import { repoPath, scan, sourceFiles } from "./helpers/sourceScan";

/**
 * Row removals from a referenced table that delete their children explicitly in the same transaction, keyed
 * "<file> <kind> <table>" (e.g. "src/lib/x.ts DELETE campaigns") with the child tables they clear. None today.
 */
const EXPLICIT_CHILD_DELETES: Record<string, string[]> = {};

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});
function freshDb(): DB {
  const t = tmpDb();
  cleanups.push(t.cleanup);
  return t.db;
}

interface Fk {
  child: string;
  column: string;
  parent: string;
  onDelete: string;
}

function foreignKeys(db: DB): Fk[] {
  const tables = (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`).all() as { name: string }[]).map((t) => t.name);
  return tables.flatMap((child) =>
    (db.prepare(`SELECT * FROM pragma_foreign_key_list(?)`).all(child) as { table: string; from: string; on_delete: string }[]).map((r) => ({
      child,
      column: r.from,
      parent: r.table,
      onDelete: r.on_delete.toUpperCase(),
    })),
  );
}

const orphans = (db: DB) => db.prepare(`SELECT * FROM pragma_foreign_key_check`).all() as { table: string; rowid: number; parent: string; fkid: number }[];
const n = (db: DB, sql: string, ...args: unknown[]) => (db.prepare(sql).get(...args) as { n: number }).n;

describe("schema audit", () => {
  it("has exactly the 17 ON DELETE CASCADE relationships and no SET NULL / SET DEFAULT", () => {
    const db = freshDb();
    const fks = foreignKeys(db);
    const cascade = fks.filter((f) => f.onDelete === "CASCADE").map((f) => `${f.child}.${f.column} -> ${f.parent}`).sort();
    expect(cascade).toEqual(
      [
        "brief_references.brief_id -> briefs",
        "call_block_items.block_id -> call_blocks",
        "campaign_members.campaign_id -> campaigns",
        "contact_routes.contact_id -> contacts",
        "contact_routes.facility_id -> facilities",
        "contacts.facility_id -> facilities",
        "facility_tags.facility_id -> facilities",
        "follow_ups.activity_id -> call_activities",
        "formic_reference_targets.org_id -> organizations",
        "formic_reference_targets.reference_id -> formic_references",
        "org_aliases.org_id -> organizations",
        "org_relationships.from_org_id -> organizations",
        "org_relationships.to_org_id -> organizations",
        "referrals.activity_id -> call_activities",
        "run_attempts.run_id -> runs",
        "run_sources.run_id -> runs",
        "search_results.saved_search_id -> saved_searches",
      ].sort(),
    );
    expect(fks.filter((f) => f.onDelete === "SET NULL" || f.onDelete === "SET DEFAULT")).toEqual([]);
  });
});

describe("static audit of row-removing statements in src", () => {
  const ROW_REMOVERS: [RegExp, string][] = [
    [/\bDELETE\s+FROM\s+([A-Za-z_][A-Za-z0-9_]*)/gi, "DELETE"],
    [/\bINSERT\s+OR\s+REPLACE\s+INTO\s+([A-Za-z_][A-Za-z0-9_]*)/gi, "INSERT OR REPLACE"],
    [/(?<!OR\s)\bREPLACE\s+INTO\s+([A-Za-z_][A-Za-z0-9_]*)/gi, "REPLACE"],
  ];

  function statements(): { file: string; line: number; kind: string; table: string }[] {
    const out: { file: string; line: number; kind: string; table: string }[] = [];
    for (const f of sourceFiles()) {
      const file = repoPath(f);
      const { literals } = scan(file, fs.readFileSync(f, "utf8"));
      for (const l of literals) {
        for (const [re, kind] of ROW_REMOVERS) for (const m of l.text.matchAll(re)) out.push({ file, line: l.line, kind, table: m[1].toLowerCase() });
        // An UPDATE that rewrites a primary key would strand the children too.
        for (const m of l.text.matchAll(/\bUPDATE\s+([A-Za-z_][A-Za-z0-9_]*)\s+SET\s+([\s\S]*?)(?:\bWHERE\b|$)/gi)) {
          if (/(^|,)\s*id\s*=/i.test(m[2])) out.push({ file, line: l.line, kind: "UPDATE id", table: m[1].toLowerCase() });
        }
      }
    }
    return out;
  }

  it("finds the deletes this audit covers (scanner self-check)", () => {
    const found = statements().map((s) => `${s.file} ${s.kind} ${s.table}`);
    expect(found).toEqual(
      expect.arrayContaining([
        "src/lib/research/discovery.ts DELETE search_results",
        "src/lib/saved/load.ts DELETE search_results",
        "src/lib/research/references.ts DELETE brief_references",
        "src/lib/review/decisions.ts DELETE review_decisions",
        "src/lib/review/duplicates.ts DELETE facility_links",
      ]),
    );
  });

  it("no statement removes rows from a table that a foreign key references (unless it deletes the children explicitly)", () => {
    const db = freshDb();
    const referenced = new Set(foreignKeys(db).map((f) => f.parent));
    const offending = statements()
      .filter((s) => referenced.has(s.table) && !EXPLICIT_CHILD_DELETES[`${s.file} ${s.kind} ${s.table}`])
      .map((s) => `${s.file}:${s.line} ${s.kind} ${s.table}`);
    expect(offending).toEqual([]);
  });
});

const NOW = new Date("2026-11-18T18:00:00.000Z");
function fixtureCtx(runId: string): ResearchContext {
  return {
    runId,
    research: new SearchFetchResearch(new FixtureSearchProvider(), new FixtureFetcher(() => NOW), FIXTURE_LABEL),
    geocoder: null,
    territory: DEFAULT_TERRITORY,
    now: NOW,
    log: () => {},
  };
}

describe("every delete path with foreign_keys OFF leaves no orphan rows", () => {
  it("the orphan check itself catches a parent deleted without its children (self-check)", () => {
    const db = freshDb();
    ensureWorkspace(db);
    db.pragma("foreign_keys = OFF");
    expect(n(db, `SELECT COUNT(*) AS n FROM search_results WHERE saved_search_id = ?`, SAVED_RECORDS_SEARCH_ID)).toBeGreaterThan(0);
    db.prepare(`DELETE FROM saved_searches WHERE id = ?`).run(SAVED_RECORDS_SEARCH_ID);
    expect(orphans(db).some((o) => o.table === "search_results" && o.parent === "saved_searches")).toBe(true);
  });

  it("brief references, review decisions, facility links, saved-corpus results and a discovery retry", async () => {
    const db = freshDb();
    ensureWorkspace(db);
    db.pragma("foreign_keys = OFF");
    expect(db.pragma("foreign_keys", { simple: true })).toBe(0);
    expect(orphans(db)).toEqual([]);

    // research/references.ts writeBriefReferences: replaces a brief's rows (DELETE FROM brief_references).
    const refs = (db.prepare(`SELECT id FROM formic_references ORDER BY id`).all() as { id: string }[]).map((r) => r.id);
    expect(refs.length).toBeGreaterThanOrEqual(2);
    db.prepare(
      `INSERT INTO briefs (id, run_id, org_id, facility_id, query, status, provenance, as_of, content_json, created_at, updated_at)
       VALUES ('brief_fk', NULL, NULL, NULL, 'q', 'ready', 'live', ?, '{}', ?, ?)`,
    ).run(NOW.toISOString(), NOW.toISOString(), NOW.toISOString());
    writeBriefReferences(db, "brief_fk", [
      { referenceId: refs[0], relevance: "a" },
      { referenceId: refs[1], relevance: "b" },
    ]);
    writeBriefReferences(db, "brief_fk", [{ referenceId: refs[1], relevance: "b2" }]);
    expect(db.prepare(`SELECT reference_id, relevance FROM brief_references WHERE brief_id = 'brief_fk'`).all()).toEqual([{ reference_id: refs[1], relevance: "b2" }]);

    // review/decisions.ts: storeRouteRetype (DELETE the route's confirm) and recordReviewDecision (DELETE conflicts).
    const a = seedFacility(db, { name: "Orphan Check Foods", phone: "(510) 555-0101" });
    const b = seedFacility(db, { name: "Unrelated Bakery", city: "Hayward", zip: "94544", phone: "(510) 555-0199" });
    recordReviewDecision(db, { subjectType: "route", subjectKey: a.routeId!, decision: "confirm" }, NOW);
    storeRouteRetype(db, a.routeId!, "direct_line", null, NOW.toISOString());
    expect(db.prepare(`SELECT decision FROM review_decisions WHERE subject_type = 'route' AND subject_key = ?`).all(a.routeId!)).toEqual([{ decision: "retype" }]);
    recordReviewDecision(db, { subjectType: "facility", subjectKey: a.facilityId, decision: "confirm" }, NOW);
    recordReviewDecision(db, { subjectType: "facility", subjectKey: a.facilityId, decision: "reject" }, NOW);
    expect(db.prepare(`SELECT decision FROM review_decisions WHERE subject_type = 'facility' AND subject_key = ?`).all(a.facilityId)).toEqual([{ decision: "reject" }]);

    // review/duplicates.ts: a link the rules no longer produce is removed (DELETE FROM facility_links).
    db.prepare(
      `INSERT INTO facility_links (id, facility_id, canonical_facility_id, relation, origin, signals_json, rules_version, created_at, updated_at)
       VALUES ('fl_stale', ?, ?, 'possible_duplicate', 'auto', '{"signals":[]}', NULL, ?, ?)`,
    ).run(b.facilityId, a.facilityId, NOW.toISOString(), NOW.toISOString());
    revalidateWorkspace(db, NOW);
    expect(n(db, `SELECT COUNT(*) AS n FROM facility_links WHERE id = 'fl_stale'`)).toBe(0);

    // saved/load.ts: a record dropped from the corpus leaves the saved-records search (DELETE FROM search_results).
    const before = n(db, `SELECT COUNT(*) AS n FROM search_results WHERE saved_search_id = ?`, SAVED_RECORDS_SEARCH_ID);
    const dropped = { ...SAVED_CORPUS, facilities: SAVED_CORPUS.facilities.filter((f) => f.key !== "tcho_berkeley") };
    loadSavedCorpus(db, dropped, { force: true });
    expect(n(db, `SELECT COUNT(*) AS n FROM search_results WHERE saved_search_id = ?`, SAVED_RECORDS_SEARCH_ID)).toBe(before - 1);

    // research/discovery.ts persistSavedSearch: a retry replaces the search's rows (DELETE FROM search_results).
    const company = FIRST_BATCH.find((d) => d.kind === "company_research")!;
    const disc = FIRST_BATCH.find((d) => d.kind === "discovery" && d.dependsOnSlot === company.slot)!;
    const companyRun = createRun(db, { kind: "company_research", label: company.label, input: company.input });
    const brief = await executeCompanyResearch(db, company.input as CompanyResearchInput, fixtureCtx(companyRun));
    const runId = createRun(db, { kind: "discovery", label: disc.label, input: disc.input });
    const input: DiscoveryInput = { ...(disc.input as DiscoveryInput), referenceBriefId: brief.briefId! };
    const first = await executeDiscovery(db, input, fixtureCtx(runId));
    const firstIds = (db.prepare(`SELECT id FROM search_results WHERE saved_search_id = ?`).all(first.savedSearchId!) as { id: string }[]).map((r) => r.id);
    expect(firstIds.length).toBeGreaterThan(0);
    const second = await executeDiscovery(db, input, fixtureCtx(runId));
    expect(second.savedSearchId).toBe(first.savedSearchId);
    expect(n(db, `SELECT COUNT(*) AS n FROM search_results WHERE id IN (${firstIds.map(() => "?").join(",")})`, ...firstIds)).toBe(0);

    expect(db.pragma("foreign_keys", { simple: true })).toBe(0);
    expect(orphans(db)).toEqual([]);
  });
});
