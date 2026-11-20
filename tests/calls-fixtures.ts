/**
 * Test data builders for the calls-area tests. Every database is a fresh temp file (never ./data).
 * Data is built with the shared repo helpers, exactly as research/import would create it.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb, type DB } from "@/lib/db";
import {
  addEvidence,
  setFacilityTag,
  upsertContact,
  upsertFacility,
  upsertOrganization,
  upsertPhone,
  upsertRoute,
  upsertSource,
} from "@/lib/repo";
import type { FacilityType, PhoneKind, RoleCategory, RouteType, TagKind } from "@/lib/types";
import type { SaveCallRequest } from "@/lib/api-types";

export function tmpDb(): { db: DB; file: string; cleanup: () => void } {
  const file = path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`);
  const db = openDb(file);
  return {
    db,
    file,
    cleanup: () => {
      try {
        db.close();
      } catch {
        /* already closed */
      }
      for (const f of [file, `${file}-wal`, `${file}-shm`]) {
        try {
          fs.unlinkSync(f);
        } catch {
          /* ignore */
        }
      }
    },
  };
}

export interface SeedFacility {
  name: string;
  org?: string;
  city?: string;
  state?: string;
  addressLine?: string;
  zip?: string;
  website?: string | null;
  type?: FacilityType;
  phone?: string | null;
  phoneKind?: PhoneKind;
  routeType?: RouteType;
  routeLabel?: string;
  tags?: [TagKind, string][];
  question?: string;
  crm?: { status: "customer" | "prospect"; owner?: string };
  territory?: "inside" | "outside" | "unverified";
  researchedAt?: string;
  timezone?: string;
}

export interface Seeded {
  facilityId: string;
  orgId: string;
  phoneId: string | null;
  routeId: string | null;
}

let addrSeq = 0;
export function seedFacility(db: DB, s: SeedFacility): Seeded {
  const src = upsertSource(db, {
    url: `https://example.test/${encodeURIComponent(s.name)}`,
    title: `${s.name} — contact`,
    provider: "fixture",
    provenance: "fixture",
    retrievedAt: "2026-11-01T00:00:00.000Z",
    publishedAt: "2026-10-15",
  });
  const orgId = upsertOrganization(db, { name: s.org ?? s.name, website: s.website ?? null, provenance: "fixture" });
  const facilityId = upsertFacility(db, {
    name: s.name,
    operatorOrgId: orgId,
    addressLine: s.addressLine ?? `${100 + ++addrSeq} Test St`,
    city: s.city ?? "Alameda",
    state: s.state ?? "CA",
    zip: s.zip ?? "94501",
    facilityType: s.type ?? "production_plant",
    facilityTypeStatus: "published",
    website: s.website ?? null,
    provenance: "fixture",
    researchedAt: s.researchedAt ?? "2026-11-17T16:00:00.000Z",
    timezone: s.timezone,
  });
  db.prepare(`UPDATE facilities SET territory_status = ? WHERE id = ?`).run(s.territory ?? "inside", facilityId);
  addEvidence(db, {
    subjectType: "facility",
    subjectId: facilityId,
    field: "facility_type",
    claim: `${s.name} is a production site`,
    status: "published",
    sourceId: src,
    observedAt: "2026-10-15",
    provenance: "fixture",
  });
  for (const [kind, value] of s.tags ?? []) setFacilityTag(db, facilityId, kind, value, "published");
  if (s.question)
    addEvidence(db, {
      subjectType: "facility",
      subjectId: facilityId,
      field: "question",
      claim: s.question,
      value: s.question,
      status: "hypothesis",
      observedAt: "2026-10-15",
      provenance: "saved",
    });
  if (s.crm) {
    db.prepare(`UPDATE organizations SET crm_status = ?, account_owner = ? WHERE id = ?`).run(s.crm.status, s.crm.owner ?? null, orgId);
  }
  let phoneId: string | null = null;
  let routeId: string | null = null;
  if (s.phone) {
    const evId = addEvidence(db, {
      subjectType: "facility",
      subjectId: facilityId,
      field: "phone",
      claim: `Company number ${s.phone}`,
      value: s.phone,
      status: "published",
      sourceId: src,
      observedAt: "2026-10-15",
      provenance: "fixture",
    });
    phoneId = upsertPhone(db, { raw: s.phone, kind: s.phoneKind ?? "switchboard", facilityId, orgId, provenance: "fixture", sourceDate: "2026-10-15" });
    routeId = upsertRoute(db, {
      facilityId,
      phoneId,
      routeType: s.routeType ?? "facility_switchboard",
      label: s.routeLabel ?? "Company number (site footer)",
      provenance: "fixture",
      evidenceId: evId,
      sourceDate: "2026-10-15",
    });
  }
  return { facilityId, orgId, phoneId, routeId };
}

export function seedContact(
  db: DB,
  facilityId: string,
  c: { fullName?: string; title?: string; targetRole?: string; roleCategory?: RoleCategory },
): string {
  return upsertContact(db, {
    facilityId,
    fullName: c.fullName ?? null,
    title: c.title ?? null,
    targetRole: c.targetRole ?? c.title ?? null,
    roleCategory: c.roleCategory ?? "other",
    provenance: "fixture",
  });
}

export function seedContactRoute(db: DB, facilityId: string, contactId: string, phoneId: string, routeType: RouteType = "facility_switchboard"): string {
  return upsertRoute(db, { facilityId, contactId, phoneId, routeType, provenance: "fixture", sourceDate: "2026-10-15" });
}

let campaignSeq = 0;
export function seedCampaign(db: DB, name: string, facilityIds: string[], createdAt?: string): string {
  const id = `cmp_${++campaignSeq}_${crypto.randomUUID().slice(0, 8)}`;
  const ts = createdAt ?? `2026-11-0${Math.min(9, campaignSeq)}T00:00:00.000Z`;
  db.prepare(`INSERT INTO campaigns (id, name, status, created_at, updated_at) VALUES (?, ?, 'active', ?, ?)`).run(id, name, ts, ts);
  facilityIds.forEach((fid, i) => addMember(db, id, fid, i + 1));
  return id;
}

export function addMember(db: DB, campaignId: string, facilityId: string, position: number): void {
  db.prepare(
    `INSERT INTO campaign_members (id, campaign_id, facility_id, position, status, added_at) VALUES (?, ?, ?, ?, 'active', ?)
     ON CONFLICT(campaign_id, facility_id) DO NOTHING`,
  ).run(`cm_${crypto.randomUUID().slice(0, 12)}`, campaignId, facilityId, position, "2026-11-10T00:00:00.000Z");
}

export function key(): string {
  return crypto.randomUUID();
}

/** Minimal valid save request. */
export function call(facilityId: string, outcome: SaveCallRequest["outcome"], extra: Partial<SaveCallRequest> = {}): SaveCallRequest {
  return { idempotencyKey: key(), facilityId, outcome, ...extra };
}

export const count = (db: DB, table: string, where = "1=1", ...params: unknown[]): number =>
  (db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get(...params) as { n: number }).n;

/** Wed Nov 18 2026, 10:30 AM PST. */
export const NOW = new Date("2026-11-18T18:30:00.000Z");
export const at = (iso: string) => new Date(iso);

/* ------------------------------------------------------------------ */
/* Pilot pass seeds (docs/pilot/IMPLEMENTATION_PLAN.md BP1/BP12). Append-only; invented names.             */
/* ------------------------------------------------------------------ */

export interface SeededBakeryMatch {
  facilityId: string;
  orgId: string;
  routeId: string;
  phoneId: string;
  searchId: string;
  resultId: string;
  /** The stored research question that presupposes bagging (never asked as is). */
  questionEvidenceId: string;
  evidence: { baking: string; mixing: string; bread: string };
}

let bakerySeq = 0;

/**
 * A wholesale bakery like the pilot's reference case, with invented names: a 2022 city record documents baking and
 * mixing (and bread) at the site; bagging and case packing are hypothesis tags only; a stored research question asks
 * "How are bagged loaves grouped into wholesale orders?"; the only phone route is a company line whose page has no
 * date; a role-only contact "Production / packing manager". One eligible result in a saved discovery search, with
 * bagging and case packing unconfirmed.
 */
export function seedBakeryMatch(
  db: DB,
  o: { name?: string; searchName?: string; searchId?: string; createdAt?: string; territory?: "inside" | "outside" | "unverified" } = {},
): SeededBakeryMatch {
  const n = ++bakerySeq;
  const brand = o.name ?? `Hearthstone Test Breads ${n}`;
  const orgId = upsertOrganization(db, { name: brand, website: `https://hearthstone-${n}.example/`, provenance: "fixture" });
  const facilityId = upsertFacility(db, {
    name: `${brand} — Alameda Point bakery`,
    operatorOrgId: orgId,
    addressLine: `${700 + n} W Test Tower Ave`,
    city: "Alameda",
    state: "CA",
    zip: "94501",
    facilityType: "production_plant",
    facilityTypeStatus: "published",
    website: `https://hearthstone-${n}.example/`,
    provenance: "fixture",
    researchedAt: "2026-11-18T16:00:00.000Z",
  });
  db.prepare(`UPDATE facilities SET territory_status = ? WHERE id = ?`).run(o.territory ?? "inside", facilityId);
  const record = upsertSource(db, {
    url: `https://testcity.legistar.example/record-${n}.pdf`,
    title: `Loan agreement — ${brand}`,
    provider: "fixture",
    provenance: "fixture",
    retrievedAt: "2026-11-18T16:00:00.000Z",
    publishedAt: "2022-09-20",
  });
  const quote = `${brand} uses the Alameda building for baking and mixing bread for its wholesale accounts.`;
  const ev = (field: string, value: string, claim: string) =>
    addEvidence(db, { subjectType: "facility", subjectId: facilityId, field, claim, value, status: "published", quote, sourceId: record, observedAt: "2022-09-20", provenance: "fixture" });
  const baking = ev("process", "baking", `${brand} bakes at the Alameda site`);
  const mixing = ev("process", "mixing", `${brand} mixes dough at the Alameda site`);
  const bread = ev("product", "bread", `${brand} makes bread at the Alameda site`);
  addEvidence(db, {
    subjectType: "facility",
    subjectId: facilityId,
    field: "facility_type",
    claim: `${brand} runs a production bakery in Alameda`,
    value: "production_plant",
    status: "published",
    quote: `${brand} operates its production plant (a commercial bakery) at the Alameda site.`,
    sourceId: record,
    observedAt: "2022-09-20",
    provenance: "fixture",
  });
  setFacilityTag(db, facilityId, "process", "baking", "published", baking);
  setFacilityTag(db, facilityId, "process", "mixing", "published", mixing);
  setFacilityTag(db, facilityId, "product", "bread", "published", bread);
  setFacilityTag(db, facilityId, "work_step", "bagging", "hypothesis");
  setFacilityTag(db, facilityId, "work_step", "case packing", "hypothesis");
  const questionEvidenceId = addEvidence(db, {
    subjectType: "facility",
    subjectId: facilityId,
    field: "question",
    claim: "How are bagged loaves grouped into wholesale orders?",
    value: "How are bagged loaves grouped into wholesale orders?",
    status: "hypothesis",
    observedAt: "2022-09-20",
    provenance: "saved",
  });
  const contactPage = upsertSource(db, {
    url: `https://hearthstone-${n}.example/contact`,
    title: `Contact — ${brand}`,
    provider: "fixture",
    provenance: "fixture",
    retrievedAt: "2026-11-18T16:00:00.000Z",
    publishedAt: null,
  });
  const phoneEv = addEvidence(db, {
    subjectType: "facility",
    subjectId: facilityId,
    field: "phone",
    claim: `Company number (510) 555-07${String(10 + n).slice(-2)}`,
    value: `510-555-07${String(10 + n).slice(-2)}`,
    status: "published",
    quote: `Call us: (510) 555-07${String(10 + n).slice(-2)}`,
    sourceId: contactPage,
    observedAt: "2026-11-18",
    provenance: "fixture",
  });
  const phoneId = upsertPhone(db, { raw: `510-555-07${String(10 + n).slice(-2)}`, kind: "switchboard", facilityId, orgId, provenance: "fixture", sourceDate: "2026-11-18" });
  const routeId = upsertRoute(db, {
    facilityId,
    phoneId,
    routeType: "company_line",
    label: "Company number (site footer)",
    provenance: "fixture",
    evidenceId: phoneEv,
    sourceDate: "2026-11-18",
  });
  upsertContact(db, { facilityId, fullName: null, title: null, targetRole: "Production / packing manager", roleCategory: "plant_ops", provenance: "fixture" });

  const searchId = o.searchId ?? `ss_bakery_${n}_${crypto.randomUUID().slice(0, 6)}`;
  const ts = o.createdAt ?? "2026-11-18T18:00:00.000Z";
  if (!db.prepare(`SELECT 1 FROM saved_searches WHERE id = ?`).get(searchId)) {
    db.prepare(
      `INSERT INTO saved_searches (id, name, query_text, input_kind, criteria_json, status, provenance, result_count, executed_at, created_at, updated_at)
       VALUES (?, ?, 'snack and bakery plants', 'plain', '{}', 'succeeded', 'fixture', 0, ?, ?, ?)`,
    ).run(searchId, o.searchName ?? "Test territory snack & bakery plants", ts, ts, ts);
  }
  const resultId = `sr_bakery_${n}_${crypto.randomUUID().slice(0, 6)}`;
  const rank = (db.prepare(`SELECT COUNT(*) AS n FROM search_results WHERE saved_search_id = ?`).get(searchId) as { n: number }).n + 1;
  db.prepare(
    `INSERT INTO search_results (id, saved_search_id, facility_id, rank, match_kind, match_reason, shared_workflow, evidence_ids_json, unconfirmed_json,
       next_action, review_status, review_reasons_json, provenance, created_at)
     VALUES (?, ?, ?, ?, 'company_peer', ?, 'Baking and mixing', ?, ?, NULL, 'eligible', '[]', 'fixture', ?)`,
  ).run(resultId, searchId, facilityId, rank, `${brand} bakes and mixes bread at this site.`, JSON.stringify([baking, mixing]), JSON.stringify(["Bagging?", "Case packing?"]), ts);
  db.prepare(`UPDATE saved_searches SET result_count = result_count + 1 WHERE id = ?`).run(searchId);
  return { facilityId, orgId, routeId: routeId!, phoneId: phoneId!, searchId, resultId, questionEvidenceId, evidence: { baking, mixing, bread } };
}
