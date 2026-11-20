/**
 * Pilot-pass invariants shared by the data acceptance suites (docs/pilot/IMPLEMENTATION_PLAN.md QA7):
 *  - no rep-facing question presupposes a work step the site has not confirmed (C5 item 4), on every surface that shows
 *    one: brief talk track, brief call prep, match-row opening question, queue opener and follow-ups, facility call prep;
 *  - the Calls start counts are the union of the per-search eligible sets, never a sum (C12, R27).
 * TEST DATA ONLY: callers pass temp databases (never ./data).
 */
import { expect } from "vitest";
import type { DB } from "@/lib/db";
import { unsupportedPresuppositions } from "@/lib/questions";
import { acceptedFacilityTags } from "@/lib/review/content";
import { getBriefView, listBriefs } from "@/lib/research/briefStore";
import { getSavedSearchView, listSavedSearches } from "@/lib/research/discovery";
import { getFacilityDetail } from "@/lib/calls/facility";
import { getQueue } from "@/lib/calls/queue";
import { getCallsStart } from "@/lib/calls/start";

const confirmedCache = new WeakMap<DB, Map<string, string[]>>();

/** Values of the site's verified tags whose evidence the review accepts (the guard's "confirmed" set). */
export function confirmedValues(db: DB, facilityId: string): string[] {
  let m = confirmedCache.get(db);
  if (!m) confirmedCache.set(db, (m = new Map()));
  let v = m.get(facilityId);
  if (!v) m.set(facilityId, (v = acceptedFacilityTags(db, facilityId).map((t) => t.value)));
  return v;
}

/**
 * Names the rep says aloud are not claims about the work: the facility's stored, display, suggested and rep-set names
 * and its operator's names. They are removed before the guard runs ("Is this Harbor Cookie Works at 12 Main St?" names
 * a business, not a cookie line).
 */
export function namesOf(db: DB, facilityId: string): string[] {
  const f = db.prepare(`SELECT name, display_name, suggested_name, operator_org_id FROM facilities WHERE id = ?`).get(facilityId) as
    | { name: string; display_name: string | null; suggested_name: string | null; operator_org_id: string | null }
    | undefined;
  if (!f) return [];
  const out = [f.name, f.display_name, f.suggested_name];
  for (const n of f.name.split(" — ")) out.push(n);
  if (f.operator_org_id) {
    const o = db.prepare(`SELECT * FROM organizations WHERE id = ?`).get(f.operator_org_id) as Record<string, string | null> | undefined;
    out.push(o?.name ?? null, o?.display_name ?? null);
  }
  for (const r of db.prepare(`SELECT value_json FROM review_decisions WHERE subject_type = 'facility' AND subject_key = ? AND decision = 'rename'`).all(facilityId) as { value_json: string | null }[]) {
    try {
      out.push((JSON.parse(r.value_json ?? "null") as { name?: string } | null)?.name ?? null);
    } catch {
      /* not JSON */
    }
  }
  return [...new Set(out.filter((x): x is string => !!x && x.trim().length > 2))].sort((a, b) => b.length - a.length);
}

/** The text with the facility's names blanked out. */
export function withoutNames(db: DB, facilityId: string, text: string): string {
  let t = text;
  for (const n of namesOf(db, facilityId)) t = t.split(n).join("the site");
  return t;
}

/**
 * Unconfirmed steps the text presupposes, after removing names. An identity question that offers alternatives ("What
 * happens at the Newark location — production, co-packing or fulfillment?") is handled by the guard itself
 * (`unsupportedPresuppositions` treats a trailing "A, B or C?" clause as asked, not presupposed), so no exemption here.
 */
export function presupposes(db: DB, facilityId: string, text: string): string[] {
  return unsupportedPresuppositions(withoutNames(db, facilityId, text), confirmedValues(db, facilityId));
}

export interface PresuppositionHit {
  surface: string;
  facilityId: string;
  text: string;
  unsupported: string[];
}

/** Every rep-facing question in the workspace that names an unconfirmed step. Empty = the invariant holds. */
export function presuppositionHits(db: DB, now: Date): { hits: PresuppositionHit[]; checked: number } {
  const hits: PresuppositionHit[] = [];
  let checked = 0;
  const check = (surface: string, facilityId: string | null | undefined, text: string | null | undefined) => {
    if (!facilityId || !text) return;
    checked++;
    const unsupported = presupposes(db, facilityId, text);
    if (unsupported.length) hits.push({ surface, facilityId, text, unsupported });
  };

  const facilities = new Set<string>();
  for (const s of listBriefs(db)) {
    const b = getBriefView(db, s.id, now);
    if (!b) continue;
    const fid = b.content.site.facilityId;
    if (!fid) continue;
    facilities.add(fid);
    const t = b.content.talkTrack;
    check(`brief ${s.id} talkTrack.question`, fid, t.question);
    for (const q of t.followUps) check(`brief ${s.id} talkTrack.followUps`, fid, q);
    check(`brief ${s.id} talkTrack.switchboardOpener`, fid, t.switchboardOpener);
    check(`brief ${s.id} talkTrack.operatorOpener`, fid, t.operatorOpener);
    for (const q of b.content.worthDiscussing?.openQuestions ?? []) check(`brief ${s.id} openQuestions`, fid, q);
    check(`brief ${s.id} callPrep.opener`, fid, b.callPrep?.opener);
    check(`brief ${s.id} callPrep.question`, fid, b.callPrep?.question);
  }

  for (const s of listSavedSearches(db)) {
    const v = getSavedSearchView(db, s.id);
    for (const r of v?.results ?? []) {
      facilities.add(r.facility.id);
      check(`search ${s.id} openingQuestion`, r.facility.id, r.openingQuestion);
    }
  }

  const q = getQueue(db, null, now);
  for (const it of q.items) {
    facilities.add(it.facilityId);
    check(`queue opener`, it.facilityId, it.opener);
    for (const f of it.followUpQuestions ?? []) check(`queue followUpQuestions`, it.facilityId, f);
  }

  for (const id of facilities) {
    const d = getFacilityDetail(db, id, now);
    check(`facility ${id} callPrep.question`, id, d.callPrep?.question);
  }
  return { hits, checked };
}

export function expectNoPresuppositions(db: DB, now: Date): void {
  const { hits, checked } = presuppositionHits(db, now);
  expect(checked, "questions checked").toBeGreaterThan(0);
  expect(hits, JSON.stringify(hits, null, 2)).toEqual([]);
}

/** Canonical id of a facility (a same-site linked record folds into its canonical one). */
function canonicalOf(db: DB, id: string): string {
  const r = db.prepare(`SELECT canonical_facility_id FROM facility_links WHERE facility_id = ? AND relation = 'same_site'`).get(id) as
    | { canonical_facility_id: string }
    | undefined;
  return r?.canonical_facility_id ?? id;
}

/**
 * getCallsStart().distinctEligible is the size of the union of every listed search's eligible set (computed here
 * independently from the Matches rows, canonical-mapped), and is never the sum when searches overlap.
 */
export function expectCallsStartUnion(db: DB, now: Date): void {
  const start = getCallsStart(db, now);
  const union = new Set<string>();
  let sum = 0;
  for (const src of start.sources) {
    const v = getSavedSearchView(db, src.searchId)!;
    const eligible = new Set(v.results.filter((r) => (r.reviewStatus ?? "eligible") === "eligible").map((r) => canonicalOf(db, r.facility.id)));
    expect([...eligible].sort(), `eligible set of ${src.name}`).toEqual([...src.facilityIds].sort());
    expect(src.eligibleCount, `eligibleCount of ${src.name}`).toBe(eligible.size);
    sum += eligible.size;
    for (const id of eligible) union.add(id);
  }
  expect(start.distinctEligible, "distinctEligible = |union|").toBe(union.size);
  expect(start.distinctEligible).toBeLessThanOrEqual(sum);
}
