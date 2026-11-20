/**
 * The statements converted from named (@name + object) to positional `?` parameters (docs/vercel/DESIGN.md §1) still
 * write every column from the right value. Each test gives every column a distinct value and reads the row back, so a
 * swapped argument shows up as a wrong column. Runs on whichever driver SDR_DB_DRIVER selects (better-sqlite3 by
 * default; libsql under `npm run test:libsql`). Temp databases only (never ./data).
 *
 * Converted sites: batch/runs.ts finishRun; repo.ts upsertSource, upsertFacility (update + insert), upsertContact
 * (update + insert); research/discovery.ts persistSavedSearch (insert + update); saved/load.ts Formic references, the
 * saved-records search and its results.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { DB } from "@/lib/db";
import { facilityKeys, contactKey, upsertContact, upsertFacility, upsertOrganization, upsertSource } from "@/lib/repo";
import { normalizeDomain } from "@/lib/util/text";
import { stableId } from "@/lib/util/ids";
import { ensureWorkspace, firstBatchRunId } from "@/lib/batch/bootstrap";
import { createRun, executeRun, getRunRow } from "@/lib/batch/runs";
import { FIRST_BATCH } from "@/lib/batch/definitions";
import { executeCompanyResearch } from "@/lib/research/company";
import { executeDiscovery } from "@/lib/research/discovery";
import { DEFAULT_TERRITORY } from "@/lib/research/territory";
import { FixtureFetcher, FixtureSearchProvider } from "@/lib/research/fixtureProvider";
import { FIXTURE_LABEL } from "@/lib/research/fixtures/corpus";
import { SearchFetchResearch } from "@/lib/research/searchFetchResearch";
import { SAVED_CORPUS, SAVED_RECORDS_SEARCH_ID, SAVED_RECORDS_SEARCH_NAME, SAVED_RECORDS_SUMMARY, getSavedCorpusIndex } from "@/lib/saved/load";
import type { CompanyResearchInput, DiscoveryInput } from "@/lib/types";
import type { ResearchContext } from "@/lib/research/context";
import { tmpDb } from "./calls-fixtures";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});
function freshDb(): DB {
  const t = tmpDb();
  cleanups.push(t.cleanup);
  return t.db;
}

const row = (db: DB, table: string, id: string) => db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as Record<string, unknown>;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

describe("repo.ts upsertSource", () => {
  it("inserts every column from its own value; a second upsert only fills NULL title / snippet / published_at", () => {
    const db = freshDb();
    const url = "https://www.acme-foods.test/about?x=1";
    const id = upsertSource(db, {
      url,
      title: "  About   Acme  ",
      provider: "claude",
      provenance: "live",
      publishedAt: "2025-03-04T12:00:00.000Z",
      retrievedAt: "2026-11-01T10:00:00.000Z",
      snippet: null,
    });
    expect(id).toBe(stableId("src", url));
    const r = row(db, "sources", id);
    expect(r).toMatchObject({
      id,
      url,
      title: "About Acme",
      domain: normalizeDomain("www.acme-foods.test"),
      provider: "claude",
      provenance: "live",
      published_at: "2025-03-04T12:00:00.000Z",
      retrieved_at: "2026-11-01T10:00:00.000Z",
      snippet: null,
    });
    expect(r.created_at).toMatch(ISO);

    upsertSource(db, { url, title: "Other title", provider: "fetch", provenance: "saved", retrievedAt: "2026-11-02T00:00:00.000Z", snippet: "A snippet", publishedAt: "2020-01-01T00:00:00.000Z" });
    expect(row(db, "sources", id)).toMatchObject({
      title: "About Acme", // kept
      snippet: "A snippet", // filled
      published_at: "2025-03-04T12:00:00.000Z", // kept
      provider: "claude", // never updated
      retrieved_at: "2026-11-01T10:00:00.000Z",
      created_at: r.created_at,
    });
  });
});

describe("repo.ts upsertFacility", () => {
  it("insert: every column comes from its own field", () => {
    const db = freshDb();
    const op = upsertOrganization(db, { name: "Acme Operator", provenance: "live" });
    const brand = upsertOrganization(db, { name: "Acme Brand", provenance: "live" });
    const parent = upsertOrganization(db, { name: "Acme Parent", provenance: "live" });
    const input = {
      name: "  Acme   Foods — Oakland plant ",
      operatorOrgId: op,
      brandOrgId: brand,
      parentOrgId: parent,
      addressLine: "100 Main St",
      city: "Oakland",
      state: "CA",
      zip: "94607-1234",
      lat: 37.8,
      lng: -122.27,
      facilityType: "co_packer" as const,
      facilityTypeStatus: "published" as const,
      timezone: "America/Denver",
      website: "https://acme-foods.test",
      provenance: "live" as const,
      isDemo: true,
      researchedAt: "2026-10-01T00:00:00.000Z",
    };
    const id = upsertFacility(db, input);
    const r = row(db, "facilities", id);
    expect(r).toMatchObject({
      id,
      dedupe_key: facilityKeys(input).addressKey,
      name: "Acme Foods — Oakland plant",
      operator_org_id: op,
      brand_org_id: brand,
      parent_org_id: parent,
      address_line: "100 Main St",
      city: "Oakland",
      state: "CA",
      zip: "94607-1234",
      lat: 37.8,
      lng: -122.27,
      facility_type: "co_packer",
      facility_type_status: "published",
      timezone: "America/Denver",
      website: "https://acme-foods.test",
      provenance: "live",
      is_demo: 1,
      first_researched_at: "2026-10-01T00:00:00.000Z",
    });
    expect(r.created_at).toMatch(ISO);
    expect(r.updated_at).toBe(r.created_at);
  });

  it("insert defaults: unconfirmed / hypothesis / Pacific time / not demo", () => {
    const db = freshDb();
    const id = upsertFacility(db, { name: "Bare Site", city: "Hayward", state: "CA", provenance: "manual" });
    expect(row(db, "facilities", id)).toMatchObject({
      facility_type: "unconfirmed",
      facility_type_status: "hypothesis",
      timezone: "America/Los_Angeles",
      is_demo: 0,
      operator_org_id: null,
      first_researched_at: null,
      website: null,
    });
  });

  it("update: fills only NULL columns, upgrades the type by evidence, keeps the stronger provenance", () => {
    const db = freshDb();
    const op = upsertOrganization(db, { name: "Fill Operator", provenance: "live" });
    const brand = upsertOrganization(db, { name: "Fill Brand", provenance: "live" });
    const parent = upsertOrganization(db, { name: "Fill Parent", provenance: "live" });
    const id = upsertFacility(db, {
      name: "Fill Foods",
      addressLine: "5 Dock Rd",
      zip: "94501",
      city: "Alameda",
      facilityType: "production_plant",
      facilityTypeStatus: "hypothesis",
      provenance: "saved",
      isDemo: true,
    });
    const before = row(db, "facilities", id);
    const again = upsertFacility(db, {
      name: "Fill Foods (renamed — never applied)",
      operatorOrgId: op,
      brandOrgId: brand,
      parentOrgId: parent,
      addressLine: "5 Dock Rd",
      zip: "94501",
      city: "Oakland", // existing city kept
      state: "CA",
      lat: 37.77,
      lng: -122.28,
      website: "https://fill.test",
      facilityType: "co_packer",
      facilityTypeStatus: "published",
      provenance: "live",
      isDemo: false,
      researchedAt: "2026-11-05T00:00:00.000Z",
    });
    expect(again).toBe(id);
    const r = row(db, "facilities", id);
    expect(r).toMatchObject({
      name: "Fill Foods",
      operator_org_id: op,
      brand_org_id: brand,
      parent_org_id: parent,
      address_line: "5 Dock Rd",
      city: "Alameda",
      state: "CA",
      zip: "94501",
      lat: 37.77,
      lng: -122.28,
      website: "https://fill.test",
      facility_type: "co_packer",
      facility_type_status: "published",
      provenance: "live",
      is_demo: 0,
      first_researched_at: "2026-11-05T00:00:00.000Z",
      created_at: before.created_at,
      dedupe_key: before.dedupe_key,
    });
    expect(String(r.updated_at) >= String(before.updated_at)).toBe(true);

    // A weaker type claim and weaker provenance never downgrade; a demo flag stays off once off.
    upsertFacility(db, { name: "Fill Foods", addressLine: "5 Dock Rd", zip: "94501", facilityType: "distribution_center", facilityTypeStatus: "hypothesis", provenance: "fixture", isDemo: true, researchedAt: "2027-01-01T00:00:00.000Z" });
    expect(row(db, "facilities", id)).toMatchObject({ facility_type: "co_packer", facility_type_status: "published", provenance: "live", is_demo: 0, first_researched_at: "2026-11-05T00:00:00.000Z" });
  });
});

describe("repo.ts upsertContact", () => {
  it("insert: every column comes from its own field; update fills only NULLs and an 'other' role category", () => {
    const db = freshDb();
    const fac = upsertFacility(db, { name: "Contact Plant", city: "Fremont", state: "CA", provenance: "live" });
    const org = upsertOrganization(db, { name: "Contact Org", provenance: "live" });
    const referrer = upsertContact(db, { facilityId: fac, fullName: "Rita Referrer", provenance: "call" });
    const input = {
      facilityId: fac,
      orgId: org,
      fullName: "  Dana   Smith ",
      title: " Plant  Manager ",
      targetRole: " Packaging  lead ",
      roleCategory: "packaging" as const,
      provenance: "live" as const,
      evidenceId: "ev_test_1",
      email: "dana@example.test",
      emailStatus: "published",
      apolloPersonId: "apollo_123",
      referredByContactId: referrer,
      referredByText: "Rita at the front desk",
      referralActivityId: "act_test_1",
      notes: "Prefers mornings",
    };
    const id = upsertContact(db, input);
    const r = row(db, "contacts", id);
    expect(r).toMatchObject({
      id,
      dedupe_key: contactKey(input),
      facility_id: fac,
      org_id: org,
      full_name: "Dana Smith",
      title: "Plant Manager",
      target_role: "Packaging lead",
      role_category: "packaging",
      status: "active",
      provenance: "live",
      evidence_id: "ev_test_1",
      referred_by_contact_id: referrer,
      referred_by_text: "Rita at the front desk",
      referral_activity_id: "act_test_1",
      email: "dana@example.test",
      email_status: "published",
      apollo_person_id: "apollo_123",
      notes: "Prefers mornings",
    });
    expect(r.created_at).toMatch(ISO);
    expect(r.updated_at).toBe(r.created_at);

    // Update: a role-only contact (all optional columns NULL, category 'other') gets every column filled.
    const roleOnly = upsertContact(db, { facilityId: fac, targetRole: "Receptionist", provenance: "saved" });
    const before = row(db, "contacts", roleOnly);
    expect(before).toMatchObject({ title: null, email: null, role_category: "other", referred_by_contact_id: null });
    const same = upsertContact(db, {
      facilityId: fac,
      targetRole: "Receptionist",
      title: "Front desk",
      roleCategory: "receptionist",
      email: "desk@example.test",
      emailStatus: "unverified",
      apolloPersonId: "apollo_456",
      evidenceId: "ev_test_2",
      referredByContactId: referrer,
      referredByText: "Rita",
      referralActivityId: "act_test_2",
      provenance: "live",
      notes: "not written on update",
    });
    expect(same).toBe(roleOnly);
    const after = row(db, "contacts", roleOnly);
    expect(after).toMatchObject({
      title: "Front desk",
      target_role: "Receptionist",
      role_category: "receptionist",
      email: "desk@example.test",
      email_status: "unverified",
      apollo_person_id: "apollo_456",
      evidence_id: "ev_test_2",
      referred_by_contact_id: referrer,
      referred_by_text: "Rita",
      referral_activity_id: "act_test_2",
      provenance: "saved", // not part of the update
      notes: null, // not part of the update
      created_at: before.created_at,
    });
    expect(String(after.updated_at) >= String(before.updated_at)).toBe(true);

    // Existing values are kept; a categorized role is not overwritten.
    upsertContact(db, { facilityId: fac, targetRole: "Receptionist", title: "Changed", roleCategory: "executive", email: "x@example.test", provenance: "live" });
    expect(row(db, "contacts", roleOnly)).toMatchObject({ title: "Front desk", role_category: "receptionist", email: "desk@example.test" });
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

describe("research/discovery.ts persistSavedSearch", () => {
  it("insert, then a retry of the same run updates the same row column by column", async () => {
    const db = freshDb();
    const company = FIRST_BATCH.find((d) => d.kind === "company_research")!;
    const disc = FIRST_BATCH.find((d) => d.kind === "discovery" && d.dependsOnSlot === company.slot)!;
    const companyRun = createRun(db, { kind: "company_research", label: company.label, input: company.input });
    const brief = await executeCompanyResearch(db, company.input as CompanyResearchInput, fixtureCtx(companyRun));
    const runId = createRun(db, { kind: "discovery", label: disc.label, input: disc.input });
    const input: DiscoveryInput = { ...(disc.input as DiscoveryInput), referenceBriefId: brief.briefId! };

    const first = await executeDiscovery(db, input, fixtureCtx(runId));
    const id = first.savedSearchId!;
    const r1 = row(db, "saved_searches", id);
    const refOrg = (db.prepare(`SELECT org_id FROM briefs WHERE id = ?`).get(brief.briefId!) as { org_id: string | null }).org_id;
    const results = (db.prepare(`SELECT COUNT(*) AS n FROM search_results WHERE saved_search_id = ?`).get(id) as { n: number }).n;
    expect(r1).toMatchObject({
      id,
      run_id: runId,
      input_kind: input.kind,
      reference_brief_id: brief.briefId,
      reference_org_id: refOrg,
      territory_id: DEFAULT_TERRITORY.id,
      status: first.status,
      provenance: "fixture",
      is_demo: 1,
      result_count: results,
      executed_at: NOW.toISOString(),
      created_at: NOW.toISOString(),
      updated_at: NOW.toISOString(),
    });
    expect(typeof r1.name).toBe("string");
    expect(String(r1.name).length).toBeGreaterThan(0);
    expect(typeof r1.query_text).toBe("string");
    expect(JSON.parse(String(r1.criteria_json))).toEqual(first.criteria);
    expect(JSON.parse(String(r1.territory_snapshot_json))).toEqual(DEFAULT_TERRITORY);
    expect(String(r1.searched_summary)).toMatch(/Searched/);

    // Retry of the same run (a later clock): the UPDATE branch, same id, run_id and created_at.
    const LATER = new Date("2026-11-18T19:30:00.000Z");
    const second = await executeDiscovery(db, input, { ...fixtureCtx(runId), now: LATER });
    expect(second.savedSearchId).toBe(id);
    expect((db.prepare(`SELECT COUNT(*) AS n FROM saved_searches WHERE run_id = ?`).get(runId) as { n: number }).n).toBe(1);
    const r2 = row(db, "saved_searches", id);
    expect(r2).toMatchObject({
      ...r1,
      result_count: (db.prepare(`SELECT COUNT(*) AS n FROM search_results WHERE saved_search_id = ?`).get(id) as { n: number }).n,
      executed_at: LATER.toISOString(),
      updated_at: LATER.toISOString(),
      created_at: NOW.toISOString(),
      searched_summary: r2.searched_summary,
    });
    expect(String(r2.searched_summary)).toMatch(/Searched/);
  });
});

describe("batch/runs.ts finishRun", () => {
  it("writes status, reason, mode, provider, outputs and times to the right columns; a later attempt keeps outputs it did not produce", async () => {
    const db = freshDb();
    ensureWorkspace(db);
    const companyId = firstBatchRunId(FIRST_BATCH.find((d) => d.kind === "company_research")!.slot);
    db.prepare(`UPDATE runs SET status = 'queued' WHERE id = ?`).run(companyId);
    const at1 = new Date("2026-11-19T17:00:00.000Z");
    const v1 = await executeRun(db, companyId, { now: at1 });
    const r1 = getRunRow(db, companyId)!;
    const attempt = db.prepare(`SELECT * FROM run_attempts WHERE run_id = ? ORDER BY attempt_no DESC LIMIT 1`).get(companyId) as Record<string, unknown>;
    const briefOfRun = db.prepare(`SELECT id FROM briefs WHERE run_id = ? ORDER BY created_at DESC LIMIT 1`).get(companyId) as { id: string } | undefined;
    expect(r1).toMatchObject({
      status: v1.status,
      status_reason: v1.statusReason,
      mode: v1.mode,
      provider: "none",
      last_error: null,
      finished_at: at1.toISOString(),
      updated_at: at1.toISOString(),
      lease_until: null,
      output_brief_id: briefOfRun?.id ?? null,
    });
    expect(["pending", "partial", "succeeded"]).toContain(r1.status);
    expect(r1.status_reason).not.toBe(r1.status);
    expect(attempt).toMatchObject({ status: r1.status, provider: "none", error: null, finished_at: at1.toISOString() });

    // Discovery (offline: the saved records): criteria, queries, saved search and reference brief land in their columns.
    const discDef = FIRST_BATCH.find((d) => d.kind === "discovery")!;
    const discId = firstBatchRunId(discDef.slot);
    db.prepare(`UPDATE runs SET status = 'queued', depends_on_run_id = NULL WHERE id = ?`).run(discId);
    db.prepare(`UPDATE runs SET input_json = json_set(input_json, '$.referenceBriefId', ?) WHERE id = ?`).run(r1.output_brief_id, discId);
    const at2 = new Date("2026-11-19T17:05:00.000Z");
    const v2 = await executeRun(db, discId, { now: at2 });
    const r2 = getRunRow(db, discId)!;
    const search = db.prepare(`SELECT id FROM saved_searches WHERE run_id = ?`).get(discId) as { id: string } | undefined;
    expect(r2).toMatchObject({
      status: v2.status,
      mode: v2.mode,
      provider: "none",
      finished_at: at2.toISOString(),
      updated_at: at2.toISOString(),
      lease_until: null,
      saved_search_id: search?.id ?? null,
      output_brief_id: null,
      reference_brief_id: r1.output_brief_id,
    });
    expect(r1.output_brief_id).toBeTruthy();
    expect(search?.id).toBeTruthy();
    if (r2.criteria_json != null) expect(() => JSON.parse(String(r2.criteria_json))).not.toThrow();
    if (r2.queries_json != null) expect(Array.isArray(JSON.parse(String(r2.queries_json)))).toBe(true);
  });
});

describe("saved/load.ts (bootstrap corpus load)", () => {
  it("Formic references, the saved-records search and its results land column by column", () => {
    const db = freshDb();
    ensureWorkspace(db);
    const index = getSavedCorpusIndex(db)!;
    expect(SAVED_CORPUS.formicReferences.length).toBeGreaterThan(0);
    for (const ref of SAVED_CORPUS.formicReferences) {
      const dedupeKey = `saved:${ref.key}`;
      const r = db.prepare(`SELECT * FROM formic_references WHERE dedupe_key = ?`).get(dedupeKey) as Record<string, unknown>;
      expect(r, ref.key).toMatchObject({
        id: stableId("fref", dedupeKey),
        dedupe_key: dedupeKey,
        kind: ref.kind,
        title: ref.title,
        org_id: ref.orgKey ? index.organizations[ref.orgKey] : null,
        url: ref.url ?? null,
        task: ref.task ?? null,
        limits: ref.limits ?? null,
        basis: ref.basis,
        internal_only: ref.internalOnly ? 1 : 0,
        source_id: ref.sourceKey ? index.sources[ref.sourceKey] : null,
      });
      expect(r.created_at).toMatch(ISO);
    }

    const s = row(db, "saved_searches", SAVED_RECORDS_SEARCH_ID);
    expect(s).toMatchObject({
      id: SAVED_RECORDS_SEARCH_ID,
      run_id: null,
      name: SAVED_RECORDS_SEARCH_NAME,
      input_kind: "saved_records",
      reference_brief_id: null,
      reference_org_id: null,
      territory_id: DEFAULT_TERRITORY.id,
      status: "succeeded",
      provenance: "saved",
      is_demo: 1,
      searched_summary: SAVED_RECORDS_SUMMARY,
    });
    expect(String(s.query_text)).toMatch(/^Public records listed in the README: /);
    expect(JSON.parse(String(s.criteria_json))).toMatchObject({ derivedFrom: { briefId: null, facts: [] } });
    expect(JSON.parse(String(s.territory_snapshot_json))).toMatchObject({ id: DEFAULT_TERRITORY.id });
    expect(s.executed_at).toMatch(ISO);
    expect(s.created_at).toMatch(ISO);
    expect(s.updated_at).toBe(s.created_at);

    const results = db
      .prepare(`SELECT * FROM search_results WHERE saved_search_id = ? ORDER BY rank`)
      .all(SAVED_RECORDS_SEARCH_ID) as Record<string, unknown>[];
    expect(results.length).toBe(s.result_count);
    expect(results.length).toBeGreaterThan(0);
    results.forEach((r, i) => {
      expect(r).toMatchObject({
        id: stableId("sr", SAVED_RECORDS_SEARCH_ID, String(r.facility_id)),
        saved_search_id: SAVED_RECORDS_SEARCH_ID,
        rank: i + 1,
        match_kind: "workflow_comparison",
        shared_workflow: null,
        reference_org_id: null,
        reference_brief_id: null,
        provenance: "saved",
        created_at: s.created_at,
      });
      expect(String(r.match_reason)).toMatch(/^Saved public record: /);
      expect(Array.isArray(JSON.parse(String(r.evidence_ids_json)))).toBe(true);
      expect(Array.isArray(JSON.parse(String(r.unconfirmed_json)))).toBe(true);
      expect(typeof r.next_action).toBe("string");
      expect(row(db, "facilities", String(r.facility_id))).toBeTruthy();
    });
  });
});
