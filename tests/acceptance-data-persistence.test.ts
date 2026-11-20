/**
 * Data acceptance (spec §6.2, row 7): rep decisions and manual corrections survive, and nothing the rep built is
 * touched by the credibility review.
 *
 * On a workspace produced by the real pipeline (the observed first batch through the Claude provider and the local
 * mock, plus one scripted discovery for an ambiguous record and one old-shaped malformed contact), a rep records every
 * kind of decision — Use this name (rename), Confirm, Reject, Not the same site (unlink), Link — and a manual
 * contact/route correction, builds a campaign and logs calls with notes, a referral, a callback and a meeting
 * (handoff). Then the workspace goes through, in turn:
 *   (i)   a second revalidateWorkspace          → a no-op (0 changes);
 *   (ii)  closing and reopening the database file;
 *   (iii) the bootstrap path with an older rules version;
 *   (iv)  a saved-corpus reload (changed corpus hash → reload → forced review);
 * and after each step every decision still holds, ids are stable, campaign membership, notes, callbacks, referrals,
 * handoffs and decisions are byte-for-byte unchanged, and a further run changes nothing.
 *
 * TEST DATA ONLY: a temp database file (never ./data), a placeholder key, a local mock, no real calls.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  facilityIdLike,
  protectedSnapshot,
  row,
  rows,
  runFirstBatch,
  scriptedDiscovery,
  startMock,
  tempWorkspace,
  useMockProvider,
  type MockAnthropic,
  type TempWorkspace,
} from "./helpers/acceptance";
import type { DB } from "@/lib/db";
import { ensureWorkspace } from "@/lib/batch/bootstrap";
import { addEvidence, getSetting, setSetting, upsertContact, upsertSource } from "@/lib/repo";
import { facilityCard, routeViews, searchCounts } from "@/lib/read";
import { getSavedSearchView } from "@/lib/research/discovery";
import { getBriefView } from "@/lib/research/briefStore";
import { getFacilityDetail, upsertFacilityContact } from "@/lib/calls/facility";
import { addMembers, createCampaign } from "@/lib/campaigns";
import { getQueue } from "@/lib/calls/queue";
import { saveCall } from "@/lib/calls/save";
import { recordReviewDecision } from "@/lib/review/decisions";
import { CREDIBILITY_RULES_VERSION, RULES_VERSION_SETTING, revalidateWorkspace } from "@/lib/review/revalidate";
import { SAVED_CORPUS_HASH_KEY } from "@/lib/saved/load";
import { groupResults } from "@/components/research/searchFilters";

const NOW = new Date("2026-11-19T18:00:00.000Z");
const LATER = new Date("2026-11-19T19:00:00.000Z");

let mock: MockAnthropic;
let restoreEnv: () => void;
let ws: TempWorkspace;
const ids = {} as Record<
  "best30" | "port" | "connect" | "tcho" | "somersault" | "westbrae" | "campHill" | "bayline" | "ashby" | "firebrand" | "snack" | "protein" | "marysOrg" | "avery" | "dana" | "cmp",
  string
>;

const db = (): DB => ws.db;

/** The review state a decision or correction controls, plus everything the review must never touch. */
function state(d: DB) {
  return {
    protected: protectedSnapshot(d),
    facilities: rows(d, `SELECT id, review_status, review_reasons_json, identity_basis, display_name, suggested_name FROM facilities ORDER BY id`),
    links: rows(d, `SELECT facility_id, canonical_facility_id, relation, origin, signals_json FROM facility_links ORDER BY facility_id, canonical_facility_id`),
    contacts: rows(d, `SELECT id, name_status, suggested_name, name_review_reason FROM contacts ORDER BY id`),
    routes: rows(d, `SELECT id, route_type, route_type_original, route_type_reason FROM contact_routes ORDER BY id`),
    evidence: rows(d, `SELECT id, acceptance, acceptance_reason, scope_override FROM evidence ORDER BY id`),
    results: rows(d, `SELECT id, match_kind, match_reason, shared_workflow, next_action, review_status, review_reasons_json, original_json FROM search_results ORDER BY id`),
    searches: rows(d, `SELECT id, eligible_count, review_count, removed_count, callable_count, criteria_json FROM saved_searches ORDER BY id`),
    briefs: rows(d, `SELECT id, content_json, key_unknown, strongest_evidence_id FROM briefs ORDER BY id`),
  };
}

/** Rows that differ between two state snapshots (for readable failures). */
function diffState(a: ReturnType<typeof state>, b: ReturnType<typeof state>): string[] {
  const out: string[] = [];
  const walk = (x: Record<string, unknown>, y: Record<string, unknown>, path: string) => {
    for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
      const xa = x[k] as unknown;
      const ya = y[k] as unknown;
      if (Array.isArray(xa) && Array.isArray(ya)) {
        const n = Math.max(xa.length, ya.length);
        for (let i = 0; i < n; i++) if (JSON.stringify(xa[i]) !== JSON.stringify(ya[i])) out.push(`${path}${k}[${i}]: ${JSON.stringify(xa[i])?.slice(0, 400)} → ${JSON.stringify(ya[i])?.slice(0, 400)}`);
      } else if (xa && ya && typeof xa === "object") walk(xa as Record<string, unknown>, ya as Record<string, unknown>, `${path}${k}.`);
      else if (JSON.stringify(xa) !== JSON.stringify(ya)) out.push(`${path}${k}`);
    }
  };
  walk(a as unknown as Record<string, unknown>, b as unknown as Record<string, unknown>, "");
  return out;
}

/** Every decision and correction, as the rep sees it in the read models. */
function expectDecisionsApplied(d: DB): void {
  // Use this name: the display name is the rep's; the stored page-derived name is kept.
  expect(facilityCard(d, ids.best30)).toMatchObject({ name: "Fortune Cookie Factory — Oakland site", originalName: "Best 30 Wholesale Bakeries in Oakland, CA with Reviews — Oakland site", reviewStatus: "eligible" });
  expect(row(d, `SELECT name, identity_basis FROM facilities WHERE id = ?`, ids.best30)).toEqual({ name: "Best 30 Wholesale Bakeries in Oakland, CA with Reviews — Oakland site", identity_basis: "rep_confirmed" });
  // Reject: the map page leaves Needs review for Removed by validation everywhere it appears.
  expect(row(d, `SELECT review_status FROM facilities WHERE id = ?`, ids.port)).toEqual({ review_status: "needs_review" });
  expect(getSavedSearchView(d, ids.protein)!.results.find((r) => r.facility.id === ids.port)?.reviewStatus).toBe("unsupported");
  // Confirm (a match held on weak evidence) and Confirm (a site held for its job-posting address).
  expect(getSavedSearchView(d, ids.snack)!.results.find((r) => r.facility.id === ids.somersault)?.reviewStatus).toBe("eligible");
  expect(row(d, `SELECT review_status, identity_basis FROM facilities WHERE id = ?`, ids.campHill)).toEqual({ review_status: "eligible", identity_basis: "rep_confirmed" });
  // Not the same site: no same-site link, a rep "distinct" link, both records stand on their own.
  expect(rows(d, `SELECT relation, origin FROM facility_links WHERE (facility_id = ? AND canonical_facility_id = ?) OR (facility_id = ? AND canonical_facility_id = ?)`, ids.connect, ids.tcho, ids.tcho, ids.connect)).toEqual([
    { relation: "distinct", origin: "rep" },
  ]);
  expect(row(d, `SELECT review_status FROM facilities WHERE id = ?`, ids.connect)).toEqual({ review_status: "eligible" });
  // Link: the rep's same-site link wins over the rules' "possible duplicate".
  expect(rows(d, `SELECT canonical_facility_id, relation, origin FROM facility_links WHERE facility_id = ? AND relation = 'same_site'`, ids.westbrae)).toEqual([
    { canonical_facility_id: ids.tcho, relation: "same_site", origin: "rep" },
  ]);
  expect(facilityCard(d, ids.westbrae)?.linkedTo?.facilityId).toBe(ids.tcho);
  // Contact rename: the rep's name is shown; the stored full name never changes.
  expect(row(d, `SELECT full_name, name_status, suggested_name FROM contacts WHERE id = ?`, ids.avery)).toEqual({
    full_name: "Before Avery Test (Fixture)",
    name_status: "ok",
    suggested_name: "Avery Test (Fixture)",
  });
  // Manual correction: a rep-confirmed direct line, never re-typed or downgraded.
  const dana = routeViews(d, ids.firebrand).find((r) => r.contactId === ids.dana)!;
  expect(dana).toMatchObject({ routeType: "direct_line", basis: "rep_confirmed", callable: true, provenance: "manual" });
  expect(row(d, `SELECT full_name, name_status FROM contacts WHERE id = ?`, ids.dana)).toEqual({ full_name: "Dana Ruiz (Fixture)", name_status: "ok" });
  // Its date is a rep-confirmation date, never a page or retrieval date; the footer number keeps its own dates.
  const fbRow = getSavedSearchView(d, ids.snack)!.results.find((r) => r.facility.id === ids.firebrand)!;
  expect(fbRow.bestRoute).toMatchObject({ routeType: "direct_line", basis: "rep_confirmed" });
  expect(fbRow.nextAction).toMatch(/^Direct line · Dana Ruiz \(Fixture\), Production manager · confirmed by rep Nov 19, 2026/);
  expect(fbRow.nextAction).not.toMatch(/published|retrieved/);
  expect(routeViews(d, ids.firebrand).find((r) => r.label === "Company number (site footer)")).toMatchObject({ routeType: "company_line", basis: "published", callable: true });
  // Counts follow the decisions (distinct canonical facilities).
  const counts = searchCounts(d, [ids.snack]).get(ids.snack)!;
  const eligible = groupResults(getSavedSearchView(d, ids.snack)!.results).eligible.map((r) => r.facility.id);
  expect(eligible.sort()).toEqual([ids.bayline, ids.ashby, ids.firebrand, ids.somersault, ids.tcho, ids.connect].sort());
  expect(counts.eligible).toBe(eligible.length);
  // The renamed listing's identity is settled; its match still rests on headings only, so the MATCH waits for a rep.
  const best = getSavedSearchView(d, ids.snack)!.results.find((r) => r.facility.id === ids.best30)!;
  expect(best.reviewStatus).toBe("needs_review");
  expect(best.reviewReasons?.map((x) => x.code)).toEqual(["weak_evidence_only"]);
  // The co-located business is not held because the rep linked another record to the curated site.
  expect(row(d, `SELECT review_status FROM facilities WHERE id = ?`, ids.ashby)).toEqual({ review_status: "eligible" });
  // Campaign, calls, referral, callback, handoff: still there and the due callback still leads the queue.
  expect(rows(d, `SELECT facility_id FROM campaign_members WHERE campaign_id = ? AND status = 'active'`, ids.cmp).length).toBe(6);
  expect(rows(d, `SELECT 1 FROM referrals`)).toHaveLength(1);
  expect(rows(d, `SELECT 1 FROM handoffs`)).toHaveLength(1);
  expect(rows(d, `SELECT notes FROM call_activities WHERE facility_id = ? ORDER BY occurred_at`, ids.firebrand)).toEqual([{ notes: "Test note: asked for a callback after the shift change (test data)." }]);
  const q = getQueue(d, ids.cmp, LATER);
  expect(q.items[0]).toMatchObject({ facilityId: ids.firebrand });
}

beforeAll(async () => {
  mock = await startMock("observed");
  restoreEnv = useMockProvider(mock.url);
  ws = tempWorkspace("sdr-acceptance-persist");
  const runs = await runFirstBatch(db(), NOW);
  ids.snack = runs[4].savedSearchId!;
  ids.protein = runs[6].savedSearchId!;
  const must = (like: string) => facilityIdLike(db(), like) ?? (() => { throw new Error(like); })();
  Object.assign(ids, {
    best30: must("Best 30 Wholesale Bakeries%"),
    port: must("Interactive Properties Map%"),
    connect: must("Connect — %"),
    tcho: must("TCHO Chocolate%"),
    somersault: must("Somersault Snack Company%"),
    campHill: must("World Pantry — Camp Hill%"),
    bayline: must("Bayline Snack Works%"),
    ashby: must("Ashby Cracker Works%"),
    firebrand: must("Firebrand%"),
    marysOrg: row<{ id: string }>(db(), `SELECT id FROM organizations WHERE name = 'Mary''s Gone Crackers'`).id,
  });
  // An ambiguous co-located record (rules: possible duplicate) for the rep's "link".
  await scriptedDiscovery(
    db(),
    { query: "Berkeley chocolate makers on San Pablo Avenue", kind: "plain", name: "Berkeley chocolate (persistence)" },
    [
      {
        url: "https://east-bay-news.fixture.example/2026/westbrae-test-kitchen",
        title: "Westbrae Test Kitchen (Fixture)",
        text: "Westbrae Test Kitchen (Fixture) makes chocolate truffles in small batches at 3100 San Pablo Avenue, Unit 3, Berkeley, CA 94702.",
      },
    ],
    NOW,
  );
  ids.westbrae = must("Westbrae Test Kitchen%");
  // An old-shaped malformed contact (as the pre-review extractor stored it) for the rep's contact rename.
  const src = upsertSource(db(), { url: "https://trade-news.fixture.example/article", title: "Plant upgrade (Fixture)", provider: "claude", provenance: "live", retrievedAt: NOW.toISOString() });
  const ev = addEvidence(db(), {
    subjectType: "organization",
    subjectId: ids.marysOrg,
    field: "contact",
    claim: "Before Avery Test (Fixture)",
    value: "Before Avery Test (Fixture)",
    status: "published",
    quote: "Before Avery Test (Fixture), controls engineer, joined the plant, the line was manual.",
    sourceId: src,
    observedAt: "2026-11-19",
    provenance: "live",
    runId: "run_legacy",
  });
  ids.avery = upsertContact(db(), { facilityId: null, orgId: ids.marysOrg, fullName: "Before Avery Test (Fixture)", title: "controls engineer", roleCategory: "engineering", provenance: "live", evidenceId: ev });
  revalidateWorkspace(db(), NOW);
  // The rules' verdicts before the rep acts.
  expect(row(db(), `SELECT review_status FROM facilities WHERE id = ?`, ids.westbrae)).toEqual({ review_status: "needs_review" });
  expect(row(db(), `SELECT name_status FROM contacts WHERE id = ?`, ids.avery)).toEqual({ name_status: "needs_review" });
  expect(row(db(), `SELECT review_status FROM facilities WHERE id = ?`, ids.campHill)).toEqual({ review_status: "needs_review" });

  /* The rep's decisions (the functions POST /api/review-decisions calls). */
  const decide = (body: Parameters<typeof recordReviewDecision>[1], at: Date) => recordReviewDecision(db(), body, at);
  decide({ subjectType: "facility", subjectKey: ids.best30, decision: "rename", value: { name: "Fortune Cookie Factory" }, note: "Confirmed on the listing (test)" }, NOW);
  decide({ subjectType: "facility", subjectKey: ids.port, decision: "reject", note: "Port map, not a plant (test)" }, NOW);
  decide({ subjectType: "facility", subjectKey: ids.campHill, decision: "confirm" }, NOW);
  decide({ subjectType: "search_result", subjectKey: `${ids.snack}|${ids.somersault}`, decision: "confirm" }, NOW);
  decide({ subjectType: "facility_link", subjectKey: `${ids.connect}|${ids.tcho}`, decision: "unlink", note: "Not the same site (test)" }, NOW);
  decide({ subjectType: "facility_link", subjectKey: `${ids.westbrae}|${ids.tcho}`, decision: "link" }, NOW);
  decide({ subjectType: "contact", subjectKey: ids.avery, decision: "rename", value: { name: "Avery Test (Fixture)" } }, NOW);
  // A manual contact correction (rep-confirmed direct line).
  const detail = upsertFacilityContact(db(), ids.firebrand, { fullName: "Dana Ruiz (Fixture)", title: "Production manager", phone: "(510) 555-0188", routeType: "direct_line", source: "rep_confirmed", note: "Test data" }, NOW);
  ids.dana = detail.contacts.find((c) => c.fullName === "Dana Ruiz (Fixture)")!.id;

  /* A campaign with calls, a referral, a callback and a meeting (handoff). No real numbers are dialed. */
  const cmp = createCampaign(db(), { name: "Acceptance — persistence" }, NOW);
  ids.cmp = cmp.id;
  const sel = groupResults(getSavedSearchView(db(), ids.snack)!.results).eligible.map((r) => r.facility.id);
  const added = addMembers(db(), cmp.id, { facilityIds: sel, fromSearchId: ids.snack }, NOW);
  expect(added.held).toEqual([]);
  expect(added.added, JSON.stringify(getSavedSearchView(db(), ids.snack)!.results.map((r) => [r.facility.name, r.reviewStatus, r.matchKind, r.reviewReasons]))).toBe(6);
  expect(added.campaign.members.map((m) => m.facility.id).sort()).toEqual([ids.bayline, ids.ashby, ids.firebrand, ids.somersault, ids.tcho, ids.connect].sort());
  const route = (fid: string) => routeViews(db(), fid).find((r) => r.callable)!.id;
  saveCall(
    db(),
    {
      idempotencyKey: "acc-persist-referral",
      facilityId: ids.bayline,
      campaignId: cmp.id,
      routeId: route(ids.bayline),
      outcome: "gatekeeper",
      notes: "Test note: front desk referred us (test data).",
      referral: { referrerRole: "Receptionist", askForName: "Sam Test (Fixture)", askForTitle: "Packaging lead", askForPhone: "(510) 555-0199" },
      followUp: { kind: "callback", dueLocal: "2026-11-20T09:00", timezone: "America/Los_Angeles", action: "Call Sam back", contact: "referred" },
    },
    NOW,
  );
  saveCall(
    db(),
    {
      idempotencyKey: "acc-persist-callback",
      facilityId: ids.firebrand,
      campaignId: cmp.id,
      contactId: ids.dana,
      routeId: routeViews(db(), ids.firebrand).find((r) => r.contactId === ids.dana)!.id,
      outcome: "callback_agreed",
      notes: "Test note: asked for a callback after the shift change (test data).",
      followUp: { kind: "callback", dueLocal: "2026-11-19T10:30", timezone: "America/Los_Angeles", action: "Call Dana back", contact: "current" },
    },
    NOW,
  );
  saveCall(
    db(),
    {
      idempotencyKey: "acc-persist-meeting",
      facilityId: ids.ashby,
      campaignId: cmp.id,
      routeId: route(ids.ashby),
      outcome: "meeting_booked",
      notes: "Test note: meeting booked (test data).",
      meeting: { startLocal: "2026-11-24T10:00", timezone: "America/Los_Angeles", territoryRep: "Test Rep (Fixture)", automationInterest: "Case packing" },
    },
    NOW,
  );
});

afterAll(async () => {
  restoreEnv?.();
  ws?.cleanup();
  await mock?.close();
});

describe("7 · rep decisions and manual corrections persist", () => {
  let baseline: ReturnType<typeof state>;
  let factIds: string[];

  it("every decision and the manual correction are applied by the revalidation pass", () => {
    expectDecisionsApplied(db());
    expect(rows(db(), `SELECT subject_type, decision FROM review_decisions ORDER BY subject_type, decision`)).toEqual([
      { subject_type: "contact", decision: "rename" },
      { subject_type: "facility", decision: "confirm" },
      { subject_type: "facility", decision: "reject" },
      { subject_type: "facility", decision: "rename" },
      { subject_type: "facility_link", decision: "link" },
      { subject_type: "facility_link", decision: "unlink" },
      { subject_type: "search_result", decision: "confirm" },
    ]);
    expect(getFacilityDetail(db(), ids.best30, NOW).review?.decisions).toEqual([{ decision: "rename", decidedAt: expect.any(String), note: "Confirmed on the listing (test)" }]);
    factIds = rows<{ id: string }>(db(), `SELECT id FROM facilities ORDER BY id`).map((r) => r.id);
    beforeFirstFull = state(db());
  });

  let beforeFirstFull: ReturnType<typeof state>;
  let firstFull: ReturnType<typeof revalidateWorkspace>;

  it("a full revalidation after the decisions, corrections and calls keeps every decision", () => {
    firstFull = revalidateWorkspace(db(), LATER);
    expectDecisionsApplied(db());
    expect(state(db()).protected).toEqual(beforeFirstFull.protected);
    // What the full pass did change is limited to records touched by the calls (see the .fails test below).
    expect(new Set(firstFull.changedFacilityIds)).toEqual(new Set(firstFull.changedFacilityIds.filter((id) => [ids.bayline, ids.ashby, ids.firebrand].includes(id))));
  });

  // saveCall runs the scoped review hook for every new call, so a reached-person call (identity becomes
  // call-confirmed), a contact learned on the call (its name review) and the new referral route (the row's next
  // action) are applied at once; the next full pass finds nothing to do.
  it("saving calls leaves nothing for the next full pass to do (scoped hooks converge)", () => {
    expect(firstFull.total, `${JSON.stringify(firstFull)}\n${diffState(beforeFirstFull, state(db())).join("\n")}`).toBe(0);
  });

  it("(i) a second full revalidation changes nothing", () => {
    baseline = state(db());
    const r = revalidateWorkspace(db(), LATER);
    expect(r.total, `${JSON.stringify(r)}\n${diffState(baseline, state(db())).join("\n")}`).toBe(0);
    expect(state(db())).toEqual(baseline);
    expectDecisionsApplied(db());
  });

  it("(ii) closing and reopening the database file keeps everything", () => {
    ws.reopen();
    expect(state(db())).toEqual(baseline);
    ensureWorkspace(db()); // a normal start: nothing to do
    expect(state(db())).toEqual(baseline);
    expectDecisionsApplied(db());
  });

  it("(iii) the bootstrap path with an older rules version re-reviews everything and keeps every decision", () => {
    setSetting(db(), RULES_VERSION_SETTING, CREDIBILITY_RULES_VERSION - 1);
    ensureWorkspace(db());
    expect(getSetting(db(), RULES_VERSION_SETTING, null)).toBe(CREDIBILITY_RULES_VERSION);
    expect(state(db())).toEqual(baseline);
    expectDecisionsApplied(db());
  });

  it("(iv) a saved-corpus reload keeps every decision, correction and campaign record", () => {
    setSetting(db(), SAVED_CORPUS_HASH_KEY, "older-corpus-hash");
    ensureWorkspace(db());
    expect(getSetting(db(), SAVED_CORPUS_HASH_KEY, null)).not.toBe("older-corpus-hash");
    const after = state(db());
    expect(after.protected, diffState(baseline, after).join("\n")).toEqual(baseline.protected);
    // The corpus loader rewrites the saved public-records list's next-action text from the current best route, so the
    // rep's corrected direct line now shows there too. Everything else is unchanged.
    const firebrandSaved = rows<{ id: string; next_action: string }>(db(), `SELECT r.id, r.next_action FROM search_results r JOIN saved_searches s ON s.id = r.saved_search_id WHERE s.input_kind = 'saved_records' AND r.facility_id = ?`, ids.firebrand)[0];
    expect(firebrandSaved.next_action).toMatch(/^Direct line · Dana Ruiz \(Fixture\), Production manager · confirmed by rep Nov 19, 2026/);
    const withoutSavedNext = (s: ReturnType<typeof state>) => ({
      ...s,
      results: (s.results as { id: string; next_action: string | null }[]).map((r) => (r.id === firebrandSaved.id ? { ...r, next_action: null } : r)),
    });
    expect(withoutSavedNext(after), diffState(baseline, after).join("\n")).toEqual(withoutSavedNext(baseline));
    expectDecisionsApplied(db());
    baseline = after;
  });

  it("ids are stable and a further run is a no-op", () => {
    expect(rows<{ id: string }>(db(), `SELECT id FROM facilities ORDER BY id`).map((r) => r.id)).toEqual(factIds);
    expect(revalidateWorkspace(db(), LATER).total).toBe(0);
    expect(state(db())).toEqual(baseline);
    // The briefs a rep reads still carry the decisions (rename shown, held contact name replaced by the rep's).
    const marys = rows<{ id: string }>(db(), `SELECT id FROM briefs WHERE org_id = ?`, ids.marysOrg)[0].id;
    const labels = getBriefView(db(), marys)!.content.whoKnowsTheWork.contacts.map((c) => c.label).join(" | ");
    expect(labels).toMatch(/Avery Test \(Fixture\) — controls engineer/);
    expect(labels).not.toMatch(/Before Avery/);
  });
});
