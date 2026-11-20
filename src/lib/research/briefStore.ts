/**
 * Brief rows and read views (R2b). One brief per run: a retry updates the same row, never a duplicate.
 */
import type { DB } from "../db";
import { parseJson } from "../db";
import type { BriefSummary, BriefView, EvidenceView, RunView } from "../api-types";
import type { BriefContent, CompanyResearchInput, Provenance } from "../types";
import { evidenceForSubjects, facilityCards, searchCounts } from "../read";
import { newId, nowIso } from "../util/ids";
import { getRunView } from "../batch/runs";
import { writeBriefReferences } from "./references";
import { resolveOrgSet } from "./orgset";
import type { BuiltBrief } from "./brief";

export type BriefStatus = BriefSummary["status"];

export interface BriefRow {
  id: string;
  run_id: string | null;
  org_id: string | null;
  facility_id: string | null;
  query: string;
  status: BriefStatus;
  provenance: Provenance;
  as_of: string;
  content_json: string;
  candidates_json: string | null;
  strongest_evidence_id: string | null;
  key_unknown: string | null;
  created_at: string;
  updated_at: string;
}

export function getBriefRow(db: DB, id: string): BriefRow | null {
  return (db.prepare(`SELECT * FROM briefs WHERE id = ?`).get(id) as BriefRow | undefined) ?? null;
}

export function briefRowForRun(db: DB, runId: string): BriefRow | null {
  return (db.prepare(`SELECT * FROM briefs WHERE run_id = ? ORDER BY created_at, id LIMIT 1`).get(runId) as BriefRow | undefined) ?? null;
}

/** Input of the run that produced a brief (for its research hints), if any. */
export function runInputFor(db: DB, runId: string | null): CompanyResearchInput | null {
  if (!runId) return null;
  const r = db.prepare(`SELECT input_json FROM runs WHERE id = ?`).get(runId) as { input_json: string } | undefined;
  return r ? parseJson<CompanyResearchInput | null>(r.input_json, null) : null;
}

export interface SaveBriefArgs {
  /** Update this brief (site selection); otherwise the run's brief is updated or a new one inserted. */
  briefId?: string | null;
  runId: string | null;
  orgId: string;
  facilityId: string | null;
  query: string;
  status: BriefStatus;
  provenance: Provenance;
  asOf: string;
  built: BuiltBrief;
  candidateIds: string[];
  now: Date;
}

/** Insert or update the run's brief (and its Formic reference rows) in one transaction. */
export function saveBriefForRun(db: DB, a: SaveBriefArgs): string {
  return db.transaction(() => {
    const now = nowIso(a.now);
    const existing = a.briefId ? getBriefRow(db, a.briefId) : a.runId ? briefRowForRun(db, a.runId) : null;
    const candidates = a.candidateIds.length ? JSON.stringify([...new Set(a.candidateIds)]) : null;
    let id: string;
    if (existing) {
      id = existing.id;
      db.prepare(
        `UPDATE briefs SET org_id = ?, facility_id = ?, query = ?, status = ?, provenance = ?, as_of = ?, content_json = ?,
           candidates_json = ?, strongest_evidence_id = ?, key_unknown = ?, updated_at = ? WHERE id = ?`,
      ).run(
        a.orgId,
        a.facilityId,
        a.query,
        a.status,
        a.provenance,
        a.asOf,
        JSON.stringify(a.built.content),
        candidates,
        a.built.strongestEvidenceId,
        a.built.keyUnknown,
        now,
        id,
      );
    } else {
      id = newId("brief");
      db.prepare(
        `INSERT INTO briefs (id, run_id, org_id, facility_id, query, status, provenance, as_of, content_json, candidates_json,
           strongest_evidence_id, key_unknown, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        a.runId,
        a.orgId,
        a.facilityId,
        a.query,
        a.status,
        a.provenance,
        a.asOf,
        JSON.stringify(a.built.content),
        candidates,
        a.built.strongestEvidenceId,
        a.built.keyUnknown,
        now,
        now,
      );
    }
    writeBriefReferences(db, id, a.built.links);
    return id;
  })();
}

const SUMMARY_SQL = `SELECT b.*, o.name AS org_name, COALESCE(f.display_name, f.name) AS facility_name, f.city AS f_city, f.state AS f_state,
       f.territory_status AS f_territory
  FROM briefs b
  LEFT JOIN organizations o ON o.id = b.org_id
  LEFT JOIN facilities f ON f.id = b.facility_id`;

type SummaryRow = BriefRow & {
  org_name: string | null;
  facility_name: string | null;
  f_city: string | null;
  f_state: string | null;
  f_territory: BriefSummary["territoryStatus"];
};

function toSummary(r: SummaryRow): BriefSummary {
  const content = parseJson<Partial<BriefContent>>(r.content_json, {});
  return {
    id: r.id,
    runId: r.run_id,
    query: r.query,
    orgName: r.org_name,
    facilityId: r.facility_id,
    facilityName: r.facility_name,
    city: r.f_city,
    state: r.f_state,
    territoryStatus: r.facility_id ? (r.f_territory ?? null) : null,
    status: r.status,
    provenance: r.provenance,
    asOf: r.as_of,
    headline: content.headline ?? r.query,
    updatedAt: r.updated_at,
  };
}

export function listBriefs(db: DB): BriefSummary[] {
  const rows = db.prepare(`${SUMMARY_SQL} ORDER BY b.updated_at DESC, b.id`).all() as SummaryRow[];
  return rows.map(toSummary);
}

/** Briefs whose selected site, or whose site candidates, include the facility. */
export function briefSummariesForFacility(db: DB, facilityId: string): BriefSummary[] {
  const rows = db
    .prepare(`${SUMMARY_SQL} WHERE b.facility_id = ? OR (b.candidates_json IS NOT NULL AND b.candidates_json LIKE ?) ORDER BY b.updated_at DESC, b.id`)
    .all(facilityId, `%"${facilityId.replace(/[%_"]/g, "")}"%`) as SummaryRow[];
  return rows
    .filter((r) => r.facility_id === facilityId || parseJson<string[]>(r.candidates_json, []).includes(facilityId))
    .map(toSummary);
}

function runViewOf(db: DB, runId: string | null): RunView | null {
  return runId ? getRunView(db, runId) : null;
}

/** All claims behind a brief: site (or candidate sites), the org set, contacts, phones and relationships — newest first. */
export function briefEvidence(db: DB, row: BriefRow, orgIds: string[]): EvidenceView[] {
  const facilityIds = row.facility_id ? [row.facility_id] : parseJson<string[]>(row.candidates_json, []);
  const contactIds = facilityIds.length
    ? (db.prepare(`SELECT id FROM contacts WHERE facility_id IN (${facilityIds.map(() => "?").join(",")})`).all(...facilityIds) as { id: string }[]).map(
        (r) => r.id,
      )
    : [];
  const phoneIds = facilityIds.length
    ? (
        db
          .prepare(
            `SELECT DISTINCT phone_id AS id FROM contact_routes WHERE phone_id IS NOT NULL AND facility_id IN (${facilityIds.map(() => "?").join(",")})`,
          )
          .all(...facilityIds) as { id: string }[]
      ).map((r) => r.id)
    : [];
  const relIds = orgIds.length
    ? (
        db
          .prepare(
            `SELECT id FROM org_relationships WHERE from_org_id IN (${orgIds.map(() => "?").join(",")}) OR to_org_id IN (${orgIds.map(() => "?").join(",")})`,
          )
          .all(...orgIds, ...orgIds) as { id: string }[]
      ).map((r) => r.id)
    : [];
  const all = [
    ...evidenceForSubjects(db, "facility", facilityIds),
    ...evidenceForSubjects(db, "organization", orgIds),
    ...evidenceForSubjects(db, "contact", contactIds),
    ...evidenceForSubjects(db, "phone", phoneIds),
    ...evidenceForSubjects(db, "relationship", relIds),
    ...evidenceForSubjects(db, "brief", [row.id]),
  ];
  const seen = new Set<string>();
  const out: EvidenceView[] = [];
  for (const e of all) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    out.push(e);
  }
  out.sort((a, b) => b.observedAt.localeCompare(a.observedAt) || a.id.localeCompare(b.id));
  return out;
}

export function getBriefView(db: DB, briefId: string): BriefView | null {
  const row = db.prepare(`${SUMMARY_SQL} WHERE b.id = ?`).get(briefId) as SummaryRow | undefined;
  if (!row) return null;
  const summary = toSummary(row);
  const content = parseJson<BriefContent | null>(row.content_json, null);
  const input = runInputFor(db, row.run_id);
  const orgIds = row.org_id ? resolveOrgSet(db, row.org_id, input?.hints?.relatedNames ?? []).ids : [];
  const candidateIds = parseJson<string[]>(row.candidates_json, []);
  const cards = facilityCards(db, candidateIds);
  const derived = db
    .prepare(`SELECT id, name, result_count, status FROM saved_searches WHERE reference_brief_id = ? ORDER BY created_at, id`)
    .all(briefId) as { id: string; name: string; result_count: number; status: string }[];
  // The same distinct-canonical-facility counts the Research rows and the Matches header read (read.searchCounts).
  const counts = searchCounts(
    db,
    derived.map((d) => d.id),
  );
  return {
    ...summary,
    content: content ?? emptyContent(summary.headline),
    candidates: candidateIds.map((id) => cards.get(id)).filter((c): c is NonNullable<typeof c> => !!c),
    evidence: briefEvidence(db, row, orgIds),
    run: runViewOf(db, row.run_id),
    derivedSearches: derived.map((d) => ({
      id: d.id,
      name: d.name,
      resultCount: Number(d.result_count),
      status: d.status,
      // Distinct canonical facilities after the credibility review.
      eligibleCount: counts.get(d.id)?.eligible ?? null,
      reviewCount: counts.get(d.id)?.review ?? null,
    })),
  };
}

function emptyContent(headline: string): BriefContent {
  return {
    headline,
    site: {
      facilityId: null,
      whatHappensHere: { text: "No operating facility selected", status: "hypothesis", evidenceIds: [] },
      facilityType: "unconfirmed",
      address: null,
      territoryLabel: "Territory unverified",
    },
    companies: {
      brand: { orgId: null, name: null },
      operator: { orgId: null, name: null },
      parent: { orgId: null, name: null },
      relationshipNotes: [],
    },
    worthDiscussing: { tags: [], workSteps: [], openQuestions: [] },
    whoKnowsTheWork: { targetRoles: [], contacts: [], bestRoute: null, emailFallback: null },
    talkTrack: { switchboardOpener: "", operatorOpener: "", followUps: [], voicemail: "", question: "" },
    formic: { internalCustomers: [], publicDeployments: [], possibleIntroductions: [] },
    peers: [],
    strongestEvidence: null,
    keyUnknown: "",
    nextStep: "",
  };
}
