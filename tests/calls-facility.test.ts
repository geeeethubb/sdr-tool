import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/research/discovery", () => ({ matchReasonsForFacility: vi.fn(() => []) }));
vi.mock("@/lib/research/company", () => ({ briefSummariesForFacility: vi.fn(() => []) }));

import type { DB } from "@/lib/db";
import { matchReasonsForFacility } from "@/lib/research/discovery";
import { briefSummariesForFacility } from "@/lib/research/company";
import { getFacilityDetail, logDial, setOrganizationDnc, updateRouteStatus, upsertFacilityContact } from "@/lib/calls/facility";
import { saveCall } from "@/lib/calls/save";
import { computeQueue } from "@/lib/calls/queue";
import { routeViews } from "@/lib/read";
import { HttpError } from "@/lib/http";
import { addAlias, linkOrgs, upsertOrganization } from "@/lib/repo";
import type { BriefSummary, MatchReasonView } from "@/lib/api-types";
import { buildCallPrep } from "@/lib/calls/prep";
import { facilityTypeConfirmation } from "@/lib/review/content";
import { NOW, at, call, count, seedCampaign, seedContact, seedContactRoute, seedFacility, tmpDb } from "./calls-fixtures";

let db: DB;
let cleanup: () => void;

beforeEach(() => {
  ({ db, cleanup } = tmpDb());
  vi.mocked(matchReasonsForFacility).mockReturnValue([]);
  vi.mocked(briefSummariesForFacility).mockReturnValue([]);
});
afterEach(() => cleanup());

function httpStatus(fn: () => unknown): number {
  try {
    fn();
  } catch (e) {
    if (e instanceof HttpError) return e.status;
    throw e;
  }
  return 0;
}

describe("getFacilityDetail", () => {
  it("assembles one record with contacts, routes, evidence, history across campaigns, follow-ups, CRM rows and Formic references", () => {
    const s = seedFacility(db, { name: "Courage-like Plant — Fairfield", org: "Courage Production", city: "Fairfield", zip: "94534", phone: "707-555-0100", territory: "outside", website: "https://courage.example.com" });
    addAlias(db, s.orgId, "Courage Co-Manufacturing", "fixture");
    const brand = upsertOrganization(db, { name: "True Story Foods", provenance: "fixture", aliases: ["True Story"] });
    const parent = upsertOrganization(db, { name: "Vero Foods", provenance: "fixture" });
    db.prepare(`UPDATE facilities SET brand_org_id = ?, parent_org_id = ? WHERE id = ?`).run(brand, parent, s.facilityId);
    linkOrgs(db, brand, s.orgId, "manufactured_by", "published");

    const pm = seedContact(db, s.facilityId, { fullName: "Robin Diaz", title: "Plant manager", roleCategory: "plant_ops" });
    seedContactRoute(db, s.facilityId, pm, s.phoneId!);
    const a = seedCampaign(db, "Protein", [s.facilityId]);
    const b = seedCampaign(db, "Named accounts", [s.facilityId]);

    saveCall(db, call(s.facilityId, "no_answer", { campaignId: a, routeId: s.routeId }), at("2026-11-16T17:00:00Z"));
    saveCall(
      db,
      call(s.facilityId, "referral", {
        campaignId: b,
        routeId: s.routeId,
        referral: { referrerRole: "Receptionist", askForName: "Dana", askForTitle: "Packaging lead" },
        followUp: { kind: "callback", dueLocal: "2026-11-19T10:00", timezone: "America/Los_Angeles", action: "Call Dana", contact: "referred" },
      }),
      NOW,
    );

    // Imported CRM row tied to the operator org; a Formic reference targeting the brand; an internal customer reference.
    db.prepare(`INSERT INTO imports (id, file_name, file_hash, status, created_at) VALUES ('imp1', 'map.xlsx', 'h', 'committed', ?)`).run(NOW.toISOString());
    db.prepare(
      `INSERT INTO import_rows (id, row_hash, import_id, tab, row_number, raw_json, match_status, org_id, created_at)
       VALUES ('row1', 'rh1', 'imp1', 'salesforce_rows', 2, ?, 'matched', ?, ?)`,
    ).run(JSON.stringify({ Account: "Courage Production", Owner: "Alex Rep" }), s.orgId, NOW.toISOString());
    db.prepare(
      `INSERT INTO formic_references (id, dedupe_key, kind, title, url, task, limits, basis, internal_only, created_at)
       VALUES ('fr1', 'k1', 'public_deployment', 'Land O''Frost palletizing', 'https://formic.co/x', 'palletizing sealed deli cases', 'Different plant', 'public_story', 0, ?)`,
    ).run(NOW.toISOString());
    db.prepare(`INSERT INTO formic_reference_targets (reference_id, org_id, relevance) VALUES ('fr1', ?, 'deli packs')`).run(brand);
    db.prepare(
      `INSERT INTO formic_references (id, dedupe_key, kind, title, basis, internal_only, created_at) VALUES ('fr2', 'k2', 'internal_customer', 'Unrelated customer', 'crm_import', 1, ?)`,
    ).run(NOW.toISOString());

    const match: MatchReasonView = {
      searchId: "ss1",
      searchName: "East Bay protein",
      referenceOrgName: "True Story Foods",
      referenceBriefId: null,
      matchKind: "company_peer",
      reason: "Sealed deli packs",
      sharedWorkflow: "Sealed packs into cases",
      unconfirmed: [],
      evidence: [],
      provenance: "fixture",
      createdAt: NOW.toISOString(),
    };
    vi.mocked(matchReasonsForFacility).mockReturnValue([match]);
    const brief = { id: "br1", facilityId: s.facilityId } as BriefSummary;
    vi.mocked(briefSummariesForFacility).mockReturnValue([brief]);

    const d = getFacilityDetail(db, s.facilityId, NOW);
    expect(d.facility.name).toBe("Courage-like Plant — Fairfield");
    expect(d.facility.operatorName).toBe("Courage Production");
    expect(d.facility.brandName).toBe("True Story Foods");
    expect(d.facility.parentName).toBe("Vero Foods");
    expect(d.facility.aliases.sort()).toEqual(["Courage Co-Manufacturing", "True Story"]);
    expect(d.facility.timezone).toBe("America/Los_Angeles");
    expect(d.facility.territory.status).toBe("outside");
    expect(d.facility.website).toBe("https://courage.example.com");
    expect(d.facility.dncReason).toBeNull();

    const dana = d.contacts.find((c) => c.fullName === "Dana")!;
    expect(dana.referredBy).toBe("Receptionist");
    expect(dana.evidenceStatus).toBe("call_confirmed");
    expect(dana.provenance).toBe("call");
    expect(dana.routes.map((r) => r.routeType)).toEqual(["referral"]);
    expect(d.contacts.find((c) => c.id === pm)!.routes).toHaveLength(1);
    expect(d.routes).toHaveLength(3);

    expect(d.history.map((h) => [h.outcome, h.campaignName])).toEqual([
      ["referral", "Named accounts"],
      ["no_answer", "Protein"],
    ]);
    expect(d.history[0].referral?.askFor).toBe("Dana (Packaging lead)");
    expect(d.history[0].followUp?.dueAt).toBe("2026-11-19T18:00:00.000Z");
    expect(d.followUps).toHaveLength(1);
    expect(d.campaigns.map((c) => c.name)).toEqual(["Protein", "Named accounts"]);
    expect(d.evidence.length).toBeGreaterThanOrEqual(3);
    expect(d.evidence.some((e) => e.status === "call_confirmed")).toBe(true);
    // newest first
    const obs = d.evidence.map((e) => e.observedAt);
    expect([...obs].sort().reverse()).toEqual(obs);

    expect(d.crm.rows).toEqual([{ importRowId: "row1", tab: "salesforce_rows", raw: { Account: "Courage Production", Owner: "Alex Rep" } }]);
    expect(d.formicReferences.map((r) => r.id)).toEqual(["fr1"]);
    expect(d.formicReferences[0]).toMatchObject({ kind: "public_deployment", task: "palletizing sealed deli cases", internalOnly: false });
    expect(d.matchReasons).toEqual([match]);
    expect(d.briefs).toEqual([brief]);
    expect(vi.mocked(matchReasonsForFacility)).toHaveBeenCalledWith(db, s.facilityId);

    // Pilot pass BP3: the shared call prep (the same object Calls shows), the derived type confirmation, and each tag's
    // evidence verdict.
    expect(d.callPrep).toEqual(buildCallPrep(db, s.facilityId, { now: NOW }));
    // The best route is the referral to Dana (the queue's route rule), so she is who to ask for.
    expect(d.callPrep?.askFor).toEqual({ text: "Dana, Packaging lead", kind: "contact" });
    expect(d.callPrep?.routeLine).toBe("Referral · Ask for Dana, Packaging lead");
    expect(d.callPrep?.opener).toMatch(/^Hi, this is .+ with Formic\. I'm trying to reach whoever oversees packing at the .+\. Are you the right person\?$/);
    const type = facilityTypeConfirmation(db, s.facilityId);
    expect(d.facility.typeConfirmed).toBe(type.typeConfirmed);
    expect(d.facility.typeBasis).toBe(type.typeBasis);
    expect(d.tags.every((t) => t.acceptance === "accepted" || t.acceptance === "weak" || t.acceptance === "rejected")).toBe(true);
  });

  it("a directory-like record is not a confirmed type: identity unresolved, and its call prep verifies the site first (BP3)", () => {
    const s = seedFacility(db, { name: "Best 30 Test Bakeries — Oakland site", city: "Oakland", zip: "94607", phone: "510-555-0130", routeType: "company_line" });
    db.prepare(`UPDATE facilities SET review_status = 'needs_review', identity_basis = 'unresolved', suggested_name = 'Fortune Test Factory', review_reasons_json = ? WHERE id = ?`).run(
      JSON.stringify([{ code: "directory_or_map_page", text: "Identity unresolved: a directory page lists several businesses." }]),
      s.facilityId,
    );
    const d = getFacilityDetail(db, s.facilityId, NOW);
    expect(d.facility.typeConfirmed).toBe(false);
    expect(d.facility.typeBasis).toBe("identity_unresolved");
    expect(d.callPrep?.siteVerified).toBe(false);
    expect(d.callPrep?.question).toBeNull();
    expect(d.callPrep?.verifyQuestion).toMatch(/^Is this Fortune Test Factory at .+ in Oakland\?$/);
    expect(d.callPrep?.caveats).toContain("Identity unresolved");
  });

  it("404s for an unknown facility and shows the DNC reason", () => {
    expect(httpStatus(() => getFacilityDetail(db, "fac_nope", NOW))).toBe(404);
    const s = seedFacility(db, { name: "DNC Plant", phone: "510-555-0010" });
    setOrganizationDnc(db, s.orgId, { dnc: true, reason: "Asked not to call" }, NOW);
    const d = getFacilityDetail(db, s.facilityId, NOW);
    expect(d.facility.dnc).toBe(true);
    expect(d.facility.dncReason).toBe("Asked not to call");
    expect(d.routes.every((r) => !r.callable)).toBe(true);
  });
});

describe("upsertFacilityContact", () => {
  it("adds a rep-confirmed contact with a direct line", () => {
    const s = seedFacility(db, { name: "Add Contact Plant", phone: "510-555-0020" });
    const d = upsertFacilityContact(db, s.facilityId, { fullName: "Lee Chen", title: "Packaging manager", phone: "510.555.0029", phoneKind: "direct", source: "rep_confirmed", note: "From Alex" }, NOW);
    const lee = d.contacts.find((c) => c.fullName === "Lee Chen")!;
    expect(lee.roleCategory).toBe("packaging");
    expect(lee.provenance).toBe("manual");
    expect(lee.evidenceStatus).toBe("rep_confirmed");
    expect(lee.routes).toHaveLength(1);
    expect(lee.routes[0]).toMatchObject({ routeType: "direct_line", provenance: "manual", callable: true, label: "Direct business line (rep-confirmed)" });
    expect(lee.routes[0].phone).toMatchObject({ e164: "+15105550029", kind: "direct" });
    const ev = d.evidence.find((e) => e.field === "phone" && e.value === "+15105550029")!;
    expect(ev.status).toBe("rep_confirmed");
    expect(ev.claim).toContain("From Alex");
    // The direct line now wins in the queue.
    seedCampaign(db, "C", [s.facilityId]);
    const item = computeQueue(db, { campaignId: null, now: NOW }).items[0];
    expect(item.contact.name).toBe("Lee Chen");
    expect(item.route?.routeType).toBe("direct_line");
  });

  it("entered-by-me data stays a hypothesis; a facility-level phone has no contact", () => {
    const s = seedFacility(db, { name: "No Phone Plant" });
    const d = upsertFacilityContact(db, s.facilityId, { phone: "(510) 555-0030" }, NOW);
    expect(d.routes).toHaveLength(1);
    expect(d.routes[0]).toMatchObject({ contactId: null, routeType: "facility_switchboard", provenance: "manual", callable: true });
    expect(d.evidence.find((e) => e.field === "phone")!.status).toBe("hypothesis");
  });

  it("corrects a contact's name and title, and refuses a correction that collides with another contact", () => {
    const s = seedFacility(db, { name: "Correct Plant", phone: "510-555-0040" });
    const role = seedContact(db, s.facilityId, { targetRole: "Packaging lead", roleCategory: "packaging" });
    const other = seedContact(db, s.facilityId, { fullName: "Sam Fox", title: "Engineer", roleCategory: "engineering" });
    const d = upsertFacilityContact(db, s.facilityId, { contactId: role, fullName: "Jordan Kay", title: "Packaging supervisor", source: "call" }, NOW);
    const c = d.contacts.find((x) => x.id === role)!;
    expect(c.fullName).toBe("Jordan Kay");
    expect(c.title).toBe("Packaging supervisor");
    expect(c.targetRole).toBe("Packaging lead");
    expect(c.evidenceStatus).toBe("call_confirmed");
    expect(httpStatus(() => upsertFacilityContact(db, s.facilityId, { contactId: role, fullName: "Sam Fox" }, NOW))).toBe(409);
    expect(d.contacts.find((x) => x.id === other)!.fullName).toBe("Sam Fox");
  });

  it("validates input and facility ownership", () => {
    const s = seedFacility(db, { name: "Valid Plant", phone: "510-555-0050" });
    const t = seedFacility(db, { name: "Other Plant", phone: "510-555-0051", city: "Oakland", zip: "94607" });
    const foreign = seedContact(db, t.facilityId, { fullName: "Not Here" });
    expect(httpStatus(() => upsertFacilityContact(db, s.facilityId, {}, NOW))).toBe(400);
    expect(httpStatus(() => upsertFacilityContact(db, s.facilityId, { phone: "555-1234" }, NOW))).toBe(400);
    expect(httpStatus(() => upsertFacilityContact(db, s.facilityId, { fullName: "X", email: "not-an-email" }, NOW))).toBe(400);
    expect(httpStatus(() => upsertFacilityContact(db, s.facilityId, { contactId: foreign, title: "Boss" }, NOW))).toBe(400);
    expect(httpStatus(() => upsertFacilityContact(db, "fac_nope", { fullName: "X" }, NOW))).toBe(404);
  });

  it("re-adding an exactly matching retired pairing reactivates it; research-style upserts never do", () => {
    const s = seedFacility(db, { name: "Readd Plant", phone: "510-555-0060" });
    const pat = seedContact(db, s.facilityId, { fullName: "Pat", title: "Ops", roleCategory: "plant_ops" });
    const r = seedContactRoute(db, s.facilityId, pat, s.phoneId!);
    saveCall(db, call(s.facilityId, "live_conversation", { routeId: r, contactId: pat, wrongPerson: true }), NOW);
    // Research re-saving the same pairing keeps it retired.
    seedContactRoute(db, s.facilityId, pat, s.phoneId!);
    expect(routeViews(db, s.facilityId).find((x) => x.id === r)!.status).toBe("retired");
    // Nick explicitly re-adds it.
    const d = upsertFacilityContact(db, s.facilityId, { contactId: pat, phone: "510-555-0060", source: "manual" }, NOW);
    const route = d.routes.find((x) => x.id === r)!;
    expect(route.status).toBe("active");
    expect(route.retiredReason).toBeNull();
    // The correction re-runs the credibility review for this facility: the seeded label says "Company number (site
    // footer)", so the published route is a company line (U1 §2.6); its original type stays on record.
    expect(route.routeType).toBe("company_line");
    expect(route.routeTypeOriginal).toBe("facility_switchboard");
  });

  it("a new pairing on a disconnected number does not silently revive the number; re-adding the exact pairing does", () => {
    const s = seedFacility(db, { name: "Dead Line Plant", phone: "510-555-0070" });
    const c = seedContact(db, s.facilityId, { fullName: "Ali", title: "Ops", roleCategory: "plant_ops" });
    const r = seedContactRoute(db, s.facilityId, c, s.phoneId!);
    saveCall(db, call(s.facilityId, "wrong_number", { routeId: s.routeId, numberDisconnected: true }), NOW);
    let d = upsertFacilityContact(db, s.facilityId, { fullName: "New Person", title: "Ops lead", phone: "510-555-0070" }, NOW);
    expect(d.routes.find((x) => x.contactId === d.contacts.find((y) => y.fullName === "New Person")!.id)!.callable).toBe(false);
    d = upsertFacilityContact(db, s.facilityId, { contactId: c, phone: "510-555-0070" }, NOW);
    expect(d.routes.find((x) => x.id === r)!.callable).toBe(true);
    expect(d.routes.find((x) => x.id === s.routeId)!.callable).toBe(true); // sibling retired by the disconnect comes back
  });
});

describe("updateRouteStatus", () => {
  it("retires one pairing manually and restores it", () => {
    const s = seedFacility(db, { name: "Route Plant", phone: "510-555-0080" });
    const c = seedContact(db, s.facilityId, { fullName: "Kai", title: "Ops", roleCategory: "plant_ops" });
    const r = seedContactRoute(db, s.facilityId, c, s.phoneId!);
    let v = updateRouteStatus(db, r, { status: "retired" }, NOW);
    expect(v).toMatchObject({ status: "retired", retiredReason: "manual", callable: false });
    expect(routeViews(db, s.facilityId).find((x) => x.id === s.routeId)!.callable).toBe(true);
    v = updateRouteStatus(db, r, { status: "active" }, NOW);
    expect(v).toMatchObject({ status: "active", retiredReason: null, callable: true });
  });

  it("disconnected retires the number everywhere; restoring brings back the number and routes it retired, not wrong-person pairings", () => {
    const s = seedFacility(db, { name: "Disc Plant", phone: "510-555-0090" });
    const a = seedContact(db, s.facilityId, { fullName: "A", title: "Ops", roleCategory: "plant_ops" });
    const b = seedContact(db, s.facilityId, { fullName: "B", title: "Eng", roleCategory: "engineering" });
    const ra = seedContactRoute(db, s.facilityId, a, s.phoneId!);
    const rb = seedContactRoute(db, s.facilityId, b, s.phoneId!);
    updateRouteStatus(db, rb, { status: "retired", reason: "wrong_person" }, NOW);
    updateRouteStatus(db, ra, { status: "retired", reason: "disconnected" }, NOW);
    expect((db.prepare(`SELECT status FROM phone_numbers WHERE id = ?`).get(s.phoneId) as { status: string }).status).toBe("disconnected");
    expect(routeViews(db, s.facilityId).every((r) => !r.callable)).toBe(true);
    updateRouteStatus(db, s.routeId!, { status: "active" }, NOW);
    expect((db.prepare(`SELECT status FROM phone_numbers WHERE id = ?`).get(s.phoneId) as { status: string }).status).toBe("active");
    const views = routeViews(db, s.facilityId);
    expect(views.find((x) => x.id === s.routeId)!.callable).toBe(true);
    expect(views.find((x) => x.id === ra)!.callable).toBe(true);
    expect(views.find((x) => x.id === rb)!).toMatchObject({ status: "retired", retiredReason: "wrong_person" });
  });

  it("validates", () => {
    const s = seedFacility(db, { name: "V Plant", phone: "510-555-0091" });
    expect(httpStatus(() => updateRouteStatus(db, "rt_nope", { status: "retired" }, NOW))).toBe(404);
    expect(httpStatus(() => updateRouteStatus(db, s.routeId!, { status: "gone" }, NOW))).toBe(400);
  });
});

describe("account DNC and dial log", () => {
  it("toggles DNC on an organization; the queue suppresses and restores it", () => {
    const s = seedFacility(db, { name: "Toggle Plant", phone: "510-555-0100" });
    seedCampaign(db, "T", [s.facilityId]);
    expect(setOrganizationDnc(db, s.orgId, { dnc: true }, NOW)).toEqual({ ok: true, orgId: s.orgId, dnc: true });
    expect(computeQueue(db, { campaignId: null, now: NOW }).excluded.dnc).toBe(1);
    setOrganizationDnc(db, s.orgId, { dnc: false }, NOW);
    expect(computeQueue(db, { campaignId: null, now: NOW }).items).toHaveLength(1);
    expect(httpStatus(() => setOrganizationDnc(db, "org_nope", { dnc: true }, NOW))).toBe(404);
    expect(httpStatus(() => setOrganizationDnc(db, s.orgId, { dnc: "yes" }, NOW))).toBe(400);
  });

  it("logs dialer opens without counting an attempt and returns the tel: URI", () => {
    const s = seedFacility(db, { name: "Dial Plant", phone: "(510) 555-0110 ext. 7" });
    const res = logDial(db, { facilityId: s.facilityId, routeId: s.routeId, method: "tel_link" }, NOW);
    expect(res.telUri).toBe("tel:+15105550110;ext=7");
    expect(count(db, "dial_events")).toBe(1);
    expect(count(db, "call_activities")).toBe(0);
    const ev = db.prepare(`SELECT * FROM dial_events`).get() as Record<string, unknown>;
    expect(ev).toMatchObject({ facility_id: s.facilityId, route_id: s.routeId, phone_id: s.phoneId, method: "tel_link" });
    expect(logDial(db, { facilityId: s.facilityId, phoneId: s.phoneId, method: "copy" }, NOW).telUri).toBe("tel:+15105550110;ext=7");

    const other = seedFacility(db, { name: "Other Dial Plant", phone: "510-555-0111", city: "Oakland", zip: "94607" });
    expect(httpStatus(() => logDial(db, { facilityId: s.facilityId, routeId: other.routeId, method: "tel_link" }, NOW))).toBe(400);
    expect(httpStatus(() => logDial(db, { facilityId: s.facilityId, method: "fax" }, NOW))).toBe(400);
    setOrganizationDnc(db, other.orgId, { dnc: true }, NOW);
    expect(httpStatus(() => logDial(db, { facilityId: other.facilityId, routeId: other.routeId, method: "tel_link" }, NOW))).toBe(409);
    saveCall(db, call(s.facilityId, "wrong_number", { routeId: s.routeId, numberDisconnected: true }), NOW);
    expect(httpStatus(() => logDial(db, { facilityId: s.facilityId, routeId: s.routeId, method: "tel_link" }, NOW))).toBe(409);
  });
});
