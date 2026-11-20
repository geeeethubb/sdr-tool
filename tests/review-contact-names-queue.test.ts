/**
 * The contact-name review reaches every screen that recommends a person (spec §3: "Review malformed contact names before
 * recommending a person, keep role-only suggestions labeled"): the call queue (contact, reason, opener) and the Matches
 * "Ask for" never name a contact whose name is held for review or rejected, and a rep's "Use this name" is what they say.
 * TEST DATA ONLY: invented businesses on example.test, temp databases (never ./data).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DB } from "@/lib/db";

vi.mock("server-only", () => ({}));

import { addEvidence, upsertPhone, upsertRoute } from "@/lib/repo";
import { computeQueue } from "@/lib/calls/queue";
import { getSavedSearchView } from "@/lib/research/discovery";
import { recordReviewDecision } from "@/lib/review/decisions";
import { revalidateWorkspace } from "@/lib/review/revalidate";
import { contactDisplayName } from "@/lib/read";
import { NOW, seedCampaign, seedContact, seedFacility, tmpDb } from "./calls-fixtures";

let db: DB;
let cleanup: () => void;
beforeEach(() => {
  ({ db, cleanup } = tmpDb());
});
afterEach(() => cleanup());

function seed() {
  const s = seedFacility(db, { name: "Almanac Test Bakery", phone: "510-555-0700", tags: [["product", "bread"]] });
  const contactId = seedContact(db, s.facilityId, { fullName: "Before Dana Ruiz", title: "Packaging manager", roleCategory: "packaging" });
  const evId = addEvidence(db, {
    subjectType: "contact",
    subjectId: contactId,
    field: "contact_name",
    claim: "Before Dana Ruiz, packaging manager",
    value: "Before Dana Ruiz",
    status: "published",
    quote: "Before Dana Ruiz joined us she ran packaging at a cannery. Dana Ruiz, packaging manager, 510-555-0701.",
    observedAt: "2026-10-15",
    provenance: "live",
  });
  db.prepare(`UPDATE contacts SET evidence_id = ?, provenance = 'live' WHERE id = ?`).run(evId, contactId);
  const phoneId = upsertPhone(db, { raw: "510-555-0701", kind: "direct", facilityId: s.facilityId, orgId: s.orgId, provenance: "live", sourceDate: "2026-10-15" });
  upsertRoute(db, { facilityId: s.facilityId, contactId, phoneId, routeType: "direct_line", label: "Direct line", provenance: "live", evidenceId: evId, sourceDate: "2026-10-15" });
  const ts = NOW.toISOString();
  db.prepare(
    `INSERT INTO saved_searches (id, name, query_text, input_kind, criteria_json, status, provenance, result_count, executed_at, created_at, updated_at)
     VALUES ('ss_names', 'Test list', 'Test list', 'saved_records', '{}', 'succeeded', 'fixture', 1, ?, ?, ?)`,
  ).run(ts, ts, ts);
  db.prepare(
    `INSERT INTO search_results (id, saved_search_id, facility_id, rank, match_kind, match_reason, provenance, created_at)
     VALUES ('ss_names_r1', 'ss_names', ?, 1, 'workflow_comparison', 'Listed in the test list.', 'fixture', ?)`,
  ).run(s.facilityId, ts);
  seedCampaign(db, "Names", [s.facilityId]);
  return { ...s, contactId };
}

const queueItem = (facilityId: string) => computeQueue(db, { campaignId: null, now: NOW }).items.find((i) => i.facilityId === facilityId)!;
const askFor = (facilityId: string) => getSavedSearchView(db, "ss_names")!.results.find((r) => r.facility.id === facilityId)!.askFor;

describe("contactDisplayName (the brief's rule, shared)", () => {
  it("holds needs_review and rejected names, prefers a rep-chosen name, else the stored one", () => {
    expect(contactDisplayName({ full_name: "Before Dana Ruiz", name_status: "needs_review", suggested_name: "Dana Ruiz" })).toBeNull();
    expect(contactDisplayName({ full_name: "Camp Hill", name_status: "rejected", suggested_name: null })).toBeNull();
    expect(contactDisplayName({ full_name: "Before Dana Ruiz", name_status: "ok", suggested_name: "Dana Ruiz" })).toBe("Dana Ruiz");
    expect(contactDisplayName({ full_name: "Shaun", name_status: "first_name_only", suggested_name: null })).toBe("Shaun");
    expect(contactDisplayName({ full_name: "Jo Park", name_status: null })).toBe("Jo Park");
  });
});

describe("queue and Matches follow the name review", () => {
  it("a held name is never recommended (the role is used); the rep's 'Use this name' is what both screens say", () => {
    const s = seed();
    revalidateWorkspace(db, NOW);
    const c = db.prepare(`SELECT full_name, name_status, suggested_name FROM contacts WHERE id = ?`).get(s.contactId) as Record<string, string | null>;
    expect(c).toMatchObject({ full_name: "Before Dana Ruiz", name_status: "needs_review", suggested_name: "Dana Ruiz" });

    let item = queueItem(s.facilityId);
    expect(item.contact).toMatchObject({ id: s.contactId, name: null, title: "Packaging manager" });
    expect(JSON.stringify(item)).not.toContain("Before Dana Ruiz");
    expect(askFor(s.facilityId)).not.toContain("Before Dana Ruiz");
    expect(askFor(s.facilityId)).toMatch(/packaging manager/i);

    recordReviewDecision(db, { subjectType: "contact", subjectKey: s.contactId, decision: "rename", value: { name: "Dana Ruiz" } }, NOW);
    item = queueItem(s.facilityId);
    expect(item.contact).toMatchObject({ id: s.contactId, name: "Dana Ruiz" });
    expect(item.reason).toContain("Dana Ruiz");
    expect(JSON.stringify(item)).not.toContain("Before Dana Ruiz");
    expect(askFor(s.facilityId)).toBe("Dana Ruiz — Packaging manager");
    // The stored name is never rewritten.
    expect((db.prepare(`SELECT full_name FROM contacts WHERE id = ?`).get(s.contactId) as { full_name: string }).full_name).toBe("Before Dana Ruiz");
  });

  it("a rejected 'name' (not a person) is never offered; positive control: a reviewed name stays recommended", () => {
    const s = seed();
    recordReviewDecision(db, { subjectType: "contact", subjectKey: s.contactId, decision: "reject" }, NOW);
    expect(queueItem(s.facilityId).contact.name).toBeNull();
    expect(askFor(s.facilityId)).not.toContain("Dana");
    recordReviewDecision(db, { subjectType: "contact", subjectKey: s.contactId, decision: "rename", value: { name: "Dana Ruiz" } }, NOW);
    expect(queueItem(s.facilityId).contact.name).toBe("Dana Ruiz");
  });
});
