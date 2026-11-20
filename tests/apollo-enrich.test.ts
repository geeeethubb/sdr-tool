import { afterEach, beforeEach, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb, type DB } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { bestRoutes, contactStatus, facilityCard, routeViews } from "@/lib/read";
import { addEvidence, upsertFacility, upsertOrganization, upsertPhone, upsertRoute, upsertSource } from "@/lib/repo";
import { ApolloClient, apolloConfigured, defaultTitles, enrichPersonForFacility, searchPeopleForFacility } from "@/lib/enrich";

let db: DB;
let file: string;

beforeEach(() => {
  file = path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`);
  db = openDb(file);
});

afterEach(() => {
  db.close();
  for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
});

const NOW = new Date("2026-11-18T18:00:00.000Z");
const PRIVATE_NOTE = "PRIVATE renewal pricing discussed with procurement";

type Reply = { status: number; body: unknown; text?: boolean };

function mockFetch(replies: Reply[]) {
  const urls: string[] = [];
  const queue = [...replies];
  const impl = (async (input: RequestInfo | URL) => {
    urls.push(String(input));
    const r = queue.shift();
    if (!r) throw new Error("unexpected request " + String(input));
    const isText = r.text || typeof r.body === "string";
    return new Response(isText ? String(r.body) : JSON.stringify(r.body), {
      status: r.status,
      headers: { "content-type": isText ? "text/plain" : "application/json" },
    });
  }) as typeof fetch;
  return { impl, urls };
}

function seedFacility(): { facilityId: string; orgId: string; switchboardRouteId: string } {
  const orgId = upsertOrganization(db, { name: "Harbor Snacks", domain: "harborsnacks.example", provenance: "fixture" });
  const facilityId = upsertFacility(db, {
    name: "Harbor Snacks — Oakland plant",
    operatorOrgId: orgId,
    addressLine: "100 Example Ave",
    city: "Oakland",
    state: "CA",
    zip: "94607",
    facilityType: "production_plant",
    provenance: "fixture",
    isDemo: true,
  });
  const src = upsertSource(db, { url: "https://harborsnacks.example/contact", provider: "fixture", provenance: "fixture", retrievedAt: NOW.toISOString() });
  const ev = addEvidence(db, { subjectType: "facility", subjectId: facilityId, field: "phone", claim: "Main line", value: "+15105550101", status: "published", sourceId: src, observedAt: NOW.toISOString(), provenance: "fixture" });
  const phoneId = upsertPhone(db, { raw: "(510) 555-0101", kind: "switchboard", facilityId, orgId, provenance: "fixture", evidenceId: ev });
  const switchboardRouteId = upsertRoute(db, { facilityId, phoneId, routeType: "facility_switchboard", provenance: "fixture", evidenceId: ev });
  // A private CRM note on the facility: it must never be sent to Apollo.
  addEvidence(db, { subjectType: "facility", subjectId: facilityId, field: "crm", claim: `CRM note: ${PRIVATE_NOTE}`, value: "note", status: "hypothesis", observedAt: NOW.toISOString(), provenance: "import" });
  return { facilityId, orgId, switchboardRouteId };
}

const SEARCH = {
  total_entries: 2,
  people: [
    { id: "p_match", first_name: "Avery", last_name_obfuscated: "Ex***le", title: "Packaging Manager", has_email: true, has_direct_phone: "Yes", organization: { name: "Harbor Snacks" } },
    { id: "p_other", first_name: "Sam", last_name_obfuscated: "Sa***le", title: "VP Sales", has_email: false, has_direct_phone: "Maybe: request", organization: { name: "Other Co" } },
  ],
};

describe("configuration", () => {
  it("is not configured without a real key", async () => {
    expect(apolloConfigured({})).toBe(false);
    expect(apolloConfigured({ APOLLO_API_KEY: "your-apollo-api-key" })).toBe(false);
    expect(apolloConfigured({ APOLLO_API_KEY: "real-looking-key" })).toBe(true);
    const { facilityId } = seedFacility();
    const r = await searchPeopleForFacility(db, { facilityId }, { env: {} });
    expect(r).toEqual({ configured: false, candidates: [], query: {} });
    const err = await enrichPersonForFacility(db, { facilityId, apolloId: "p_match" }, { env: {} }).catch((e) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err).toMatchObject({ status: 400, code: "provider_missing" });
  });

  it("picks default titles by facility type", () => {
    expect(defaultTitles("production_plant")).toContain("packaging manager");
    expect(defaultTitles("production_plant")).toContain("plant manager");
    expect(defaultTitles("fulfillment_center")).toContain("fulfillment manager");
    expect(defaultTitles("distribution_center")).toContain("warehouse manager");
  });
});

describe("people search", () => {
  it("searches by the operator's domain, default titles and the site city; explains each match", async () => {
    const { facilityId } = seedFacility();
    const f = mockFetch([{ status: 200, body: SEARCH }]);
    const client = new ApolloClient({ apiKey: "k", fetchImpl: f.impl });
    const r = await searchPeopleForFacility(db, { facilityId }, { client });
    expect(r.configured).toBe(true);
    expect(f.urls).toHaveLength(1);
    const url = f.urls[0];
    expect(url).toContain("q_organization_domains_list[]=harborsnacks.example");
    expect(url).toContain("person_titles[]=packaging%20manager");
    expect(url).toContain("person_locations[]=Oakland%2C%20California");
    expect(url).toContain("include_similar_titles=true");
    expect(url).not.toContain("q_keywords");
    expect(url).not.toMatch(/PRIVATE|renewal|pricing/i);
    expect(r.query).toMatchObject({ organizationDomain: "harborsnacks.example", personLocations: ["Oakland, California"], locationFilterDropped: false, totalEntries: 2 });

    const [a, b] = r.candidates;
    expect(a).toMatchObject({ apolloId: "p_match", name: "Avery Ex***le", title: "Packaging Manager", organizationName: "Harbor Snacks", hasEmail: true, hasDirectPhone: true });
    expect(a.matchNote).toMatch(/Works at Harbor Snacks, this site's operator/);
    expect(a.matchNote).toMatch(/packaging manager/);
    expect(a.matchNote).toMatch(/where they live, not proof/);
    expect(b).toMatchObject({ hasEmail: false, hasDirectPhone: null });
    expect(b.matchNote).toMatch(/Works at Other Co, not Harbor Snacks — confirm the employer/);
  });

  it("retries company-wide when the person-location filter finds no one; honors custom titles", async () => {
    const { facilityId } = seedFacility();
    const f = mockFetch([
      { status: 200, body: { total_entries: 0, people: [] } },
      { status: 200, body: SEARCH },
    ]);
    const r = await searchPeopleForFacility(db, { facilityId, titles: ["Plant Manager", "plant manager", "Fulfillment Lead"] }, { client: new ApolloClient({ apiKey: "k", fetchImpl: f.impl }) });
    expect(f.urls).toHaveLength(2);
    expect(f.urls[0]).toContain("person_locations[]=");
    expect(f.urls[1]).not.toContain("person_locations[]=");
    expect(f.urls[1].match(/person_titles\[\]=/g)).toHaveLength(2);
    expect(r.query).toMatchObject({ titles: ["Plant Manager", "Fulfillment Lead"], personLocations: [], locationFilterDropped: true });
    expect(r.candidates[0].matchNote).toMatch(/cannot confirm which site/);
  });

  it("maps Apollo errors to API errors and 404s unknown facilities", async () => {
    const { facilityId } = seedFacility();
    const f = mockFetch([{ status: 401, body: "Invalid API key.", text: true }]);
    const err = await searchPeopleForFacility(db, { facilityId }, { client: new ApolloClient({ apiKey: "k", fetchImpl: f.impl }) }).catch((e) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err).toMatchObject({ status: 502, code: "provider_auth" });
    const missing = await searchPeopleForFacility(db, { facilityId: "fac_nope" }, { client: new ApolloClient({ apiKey: "k", fetchImpl: mockFetch([]).impl }) }).catch((e) => e);
    expect(missing).toMatchObject({ status: 404 });
  });
});

describe("enrich one person", () => {
  const MATCH = {
    person: {
      id: "p_match",
      first_name: "Avery",
      last_name: "Example",
      name: "Avery Example",
      title: "Packaging Manager",
      email: "avery@harborsnacks.example",
      email_status: "verified",
      organization: { name: "Harbor Snacks", primary_domain: "harborsnacks.example" },
    },
    phone_enrichment: { status: "pending", request_id: "1", message: "created" },
    request_id_str: "-9045486258674686251",
  };
  const POLL = {
    webhook_status: "skipped",
    webhook_result: {
      status: "success",
      people: [
        {
          id: "p_match",
          phone_numbers: [
            { raw_number: "+1 510-555-0116", sanitized_number: "+15105550116", type_cd: "work_direct", status_cd: "valid_number", dnc_status_cd: "not_found", position: 0 },
            { raw_number: "+1 510-555-0117", sanitized_number: "+15105550117", type_cd: "mobile", status_cd: "valid_number", dnc_status_cd: "not_found", position: 1 },
          ],
        },
      ],
    },
  };

  it("saves an Apollo contact; direct dials stay unverified and rank below the published switchboard", async () => {
    const { facilityId, switchboardRouteId } = seedFacility();
    const f = mockFetch([
      { status: 200, body: MATCH },
      { status: 404, body: { error_code: "result_pending", retry_after_seconds: 2 } },
      { status: 200, body: POLL },
    ]);
    const waits: number[] = [];
    const client = new ApolloClient({ apiKey: "k", fetchImpl: f.impl, sleep: async (ms) => void waits.push(ms) });
    const r = await enrichPersonForFacility(db, { facilityId, apolloId: "p_match" }, { client, env: { APOLLO_REVEAL_PHONE: "1" }, now: NOW });

    expect(f.urls[0]).toBe("https://api.apollo.io/api/v1/people/match?id=p_match&reveal_personal_emails=false&reveal_phone_number=true&poll_only=true");
    expect(f.urls.slice(1)).toEqual([
      "https://api.apollo.io/api/v1/webhook_result/-9045486258674686251",
      "https://api.apollo.io/api/v1/webhook_result/-9045486258674686251",
    ]);
    expect(waits).toEqual([2000]);
    expect(f.urls.join(" ")).not.toMatch(/PRIVATE|renewal/i);

    expect(r.contact).toMatchObject({ fullName: "Avery Example", title: "Packaging Manager", provenance: "apollo", email: "avery@harborsnacks.example", roleCategory: "packaging" });
    expect(r.revealed).toEqual({ email: "avery@harborsnacks.example", phones: ["(510) 555-0116", "(510) 555-0117"] });
    expect(r.note).toMatch(/Email verified by Apollo/);
    expect(r.note).toMatch(/unverified/);
    const row = db.prepare(`SELECT apollo_person_id, email_status, facility_id FROM contacts WHERE id = ?`).get(r.contact.id);
    expect(row).toEqual({ apollo_person_id: "p_match", email_status: "apollo_verified", facility_id: facilityId });

    const phones = db.prepare(`SELECT e164, kind, provenance FROM phone_numbers WHERE provenance = 'apollo' ORDER BY e164`).all();
    expect(phones).toEqual([
      { e164: "+15105550116", kind: "direct", provenance: "apollo" },
      { e164: "+15105550117", kind: "mobile", provenance: "apollo" },
    ]);
    const routes = routeViews(db, facilityId);
    const directs = routes.filter((x) => x.routeType === "direct_line");
    expect(directs).toHaveLength(2);
    expect(directs.every((x) => x.provenance === "apollo" && x.contactId === r.contact.id && x.callable)).toBe(true);
    expect(r.contact.routes.some((x) => x.routeType === "email")).toBe(true);
    // Deterministic ranking: the published switchboard outranks an unverified Apollo direct dial.
    const { best, fallback } = bestRoutes(routes, (cid) => contactStatus(db, cid));
    expect(best?.id).toBe(switchboardRouteId);
    expect(fallback?.provenance).toBe("apollo");
    expect(facilityCard(db, facilityId)?.bestPhone?.display).toBe("(510) 555-0101");

    // Enriching the same person again keeps one contact and one route per number.
    const g = mockFetch([
      { status: 200, body: MATCH },
      { status: 200, body: POLL },
    ]);
    const again = await enrichPersonForFacility(db, { facilityId, apolloId: "p_match" }, { client: new ApolloClient({ apiKey: "k", fetchImpl: g.impl, sleep: async () => {} }), env: { APOLLO_REVEAL_PHONE: "1" }, now: NOW });
    expect(again.contact.id).toBe(r.contact.id);
    expect(routeViews(db, facilityId).filter((x) => x.routeType === "direct_line")).toHaveLength(2);
  });

  it("does not request or poll for phones unless APOLLO_REVEAL_PHONE=1", async () => {
    const { facilityId } = seedFacility();
    const f = mockFetch([{ status: 200, body: { ...MATCH, phone_enrichment: undefined, request_id_str: undefined, person: { ...MATCH.person, email_status: "guessed" } } }]);
    const r = await enrichPersonForFacility(db, { facilityId, apolloId: "p_match" }, { client: new ApolloClient({ apiKey: "k", fetchImpl: f.impl }), env: {}, now: NOW });
    expect(f.urls).toEqual(["https://api.apollo.io/api/v1/people/match?id=p_match&reveal_personal_emails=false"]);
    expect(r.revealed.phones).toEqual([]);
    expect(r.note).toMatch(/Email saved as unverified/);
    expect(r.note).toMatch(/APOLLO_REVEAL_PHONE=1/);
    expect((db.prepare(`SELECT email_status FROM contacts WHERE id = ?`).get(r.contact.id) as { email_status: string }).email_status).toBe("unverified");
  });

  it("does not poll when Apollo skipped the phone job, and 404s when Apollo has no match", async () => {
    const { facilityId } = seedFacility();
    const f = mockFetch([{ status: 200, body: { ...MATCH, phone_enrichment: { status: "skipped" } } }]);
    const r = await enrichPersonForFacility(db, { facilityId, apolloId: "p_match" }, { client: new ApolloClient({ apiKey: "k", fetchImpl: f.impl }), env: { APOLLO_REVEAL_PHONE: "1" }, now: NOW });
    expect(f.urls).toHaveLength(1);
    expect(r.note).toMatch(/No direct dial available/);

    const g = mockFetch([{ status: 200, body: { person: null } }]);
    const err = await enrichPersonForFacility(db, { facilityId, apolloId: "p_none" }, { client: new ApolloClient({ apiKey: "k", fetchImpl: g.impl }), env: {}, now: NOW }).catch((e) => e);
    expect(err).toMatchObject({ status: 404 });
  });

  it("applies the credibility review right away, scoped to the site: a malformed Apollo name is held and route types are rechecked", async () => {
    const { facilityId, switchboardRouteId } = seedFacility();
    // A second site with the same shape of route: outside the scope, so it keeps its stored type.
    const otherOrg = upsertOrganization(db, { name: "Other Snacks", domain: "othersnacks.example", provenance: "fixture" });
    const otherId = upsertFacility(db, { name: "Other Snacks — Emeryville plant", operatorOrgId: otherOrg, addressLine: "9 Example Rd", city: "Emeryville", state: "CA", zip: "94608", facilityType: "production_plant", provenance: "fixture", isDemo: true });
    const otherSrc = upsertSource(db, { url: "https://othersnacks.example/contact", provider: "fixture", provenance: "fixture", retrievedAt: NOW.toISOString() });
    const otherEv = addEvidence(db, { subjectType: "facility", subjectId: otherId, field: "phone", claim: "Main line", value: "+15105550109", status: "published", sourceId: otherSrc, observedAt: NOW.toISOString(), provenance: "fixture" });
    const otherPhone = upsertPhone(db, { raw: "(510) 555-0109", kind: "switchboard", facilityId: otherId, orgId: otherOrg, provenance: "fixture", evidenceId: otherEv });
    const otherRoute = upsertRoute(db, { facilityId: otherId, phoneId: otherPhone, routeType: "facility_switchboard", provenance: "fixture", evidenceId: otherEv });
    // Nothing has reviewed this test database yet: both routes carry the type they were stored with.
    expect(routeViews(db, facilityId).find((x) => x.id === switchboardRouteId)?.routeType).toBe("facility_switchboard");

    const person = { ...MATCH.person, name: "Before Avery Example", first_name: "Before", last_name: "Avery Example" };
    const f = mockFetch([{ status: 200, body: { ...MATCH, phone_enrichment: undefined, request_id_str: undefined, person } }]);
    const r = await enrichPersonForFacility(db, { facilityId, apolloId: "p_match" }, { client: new ApolloClient({ apiKey: "k", fetchImpl: f.impl }), env: {}, now: NOW });

    // The contact name review ran on the new contact: held for review with a suggestion, never rewritten.
    expect(r.contact).toMatchObject({ fullName: "Before Avery Example", nameStatus: "needs_review", suggestedName: "Avery Example" });
    expect(db.prepare(`SELECT full_name, name_status, suggested_name FROM contacts WHERE id = ?`).get(r.contact.id)).toEqual({
      full_name: "Before Avery Example",
      name_status: "needs_review",
      suggested_name: "Avery Example",
    });
    // Route types for this site were rechecked: no source ties the number to the street address, so it reads as a
    // company line, with the original type kept.
    expect(routeViews(db, facilityId).find((x) => x.id === switchboardRouteId)).toMatchObject({ routeType: "company_line", routeTypeOriginal: "facility_switchboard" });
    // Scoped: the other site was not reviewed by this write.
    expect(routeViews(db, otherId).find((x) => x.id === otherRoute)).toMatchObject({ routeType: "facility_switchboard", routeTypeOriginal: null });

    // A label that is a business, not a person, is set aside the same way.
    const g = mockFetch([{ status: 200, body: { ...MATCH, phone_enrichment: undefined, request_id_str: undefined, person: { ...person, id: "p_label", name: "Harbor Snacks Inc" } } }]);
    const label = await enrichPersonForFacility(db, { facilityId, apolloId: "p_label" }, { client: new ApolloClient({ apiKey: "k", fetchImpl: g.impl }), env: {}, now: NOW });
    expect(label.contact.nameStatus).toBe("rejected");
  });
});
