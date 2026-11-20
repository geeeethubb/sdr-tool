/**
 * Credibility review — contact names and route types (docs/audit/analysis/U1-credibility.md §2.5, §2.6, §4.6, §4.7).
 * Pure rules with a positive control for every exclusion, then the stored pass on a temp database (repeatable,
 * scope-aware, rep decisions win, never touches names / numbers / route status), and the saved-corpus fix.
 * Synthetic businesses only (*.test domains); the saved corpus is loaded into a temp database.
 */
import { describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { openDb, type DB } from "@/lib/db";
import { addEvidence, upsertContact, upsertFacility, upsertOrganization, upsertPhone, upsertRoute, upsertSource } from "@/lib/repo";
import type { Provenance, RouteType } from "@/lib/types";
import { checkContactName, contactDisplayLabel } from "@/lib/review/contacts";
import { classifyRouteType, quoteHasStreet, type RouteFacts } from "@/lib/review/routes";
import { revalidateContactsAndRoutes } from "@/lib/review/content";
import { SAVED_CORPUS, loadSavedCorpus } from "@/lib/saved/load";

const NOW = "2026-11-18T18:00:00.000Z";

function tmpDb(): DB {
  return openDb(path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`));
}

/* ------------------------------------------------------------------ */
/* Contact names (pure)                                                */
/* ------------------------------------------------------------------ */

describe("checkContactName (U1 §2.5)", () => {
  const live = (fullName: string | null, over: Partial<Parameters<typeof checkContactName>[0]> = {}) =>
    checkContactName({ fullName, title: "Plant Manager", provenance: "live", ...over });

  it("a closed-class opener → needs review with the remaining words suggested; positive control: the plain name", () => {
    expect(live("After Dana Ruiz")).toEqual({
      status: "needs_review",
      suggestedName: "Dana Ruiz",
      reason: "The name looks malformed: it starts with “After”, which is not part of a name",
    });
    expect(live("Before Dana")).toMatchObject({ status: "needs_review", suggestedName: null }); // one word would remain: no suggestion
    expect(live("Dana Ruiz")).toEqual({ status: "ok", suggestedName: null, reason: null });
  });

  it("a place name → rejected; positive control: a surname that is not followed by a state", () => {
    expect(live("Camp Hill", { title: "Operations", quote: "Operations Camp Hill, Pennsylvania" })).toMatchObject({ status: "rejected" });
    expect(live("Hayward", { facilityCity: "Hayward" })).toMatchObject({ status: "rejected", reason: "“Hayward” is a place name, not a person" });
    expect(live("Dana Hill", { quote: "Dana Hill, Plant Manager, runs the second shift." })).toMatchObject({ status: "ok" });
    expect(live("Dana Hill", { facilityCity: "Hayward" })).toMatchObject({ status: "ok" });
  });

  it("a site or company label → rejected; positive control: a surname that is also a word ('Plant')", () => {
    expect(live("Example — Camp Hill site")).toMatchObject({ status: "rejected" });
    expect(live("Example Foods")).toMatchObject({ status: "rejected" });
    expect(live("Acme Bakery Inc")).toMatchObject({ status: "rejected" });
    expect(live("Robert Plant")).toMatchObject({ status: "ok" });
  });

  it("one token → first name only; no name → role only, with the role in words", () => {
    expect(live("Shaun")).toEqual({ status: "first_name_only", suggestedName: null, reason: null });
    expect(checkContactName({ fullName: null, targetRole: "Packaging lead", provenance: "live" })).toEqual({
      status: "role_only",
      suggestedName: null,
      reason: "Role to ask for: Packaging lead (no name published)",
    });
  });

  it("names a rep entered or a call confirmed are never downgraded", () => {
    expect(live("Before Dana Ruiz", { provenance: "manual" }).status).toBe("ok");
    expect(live("Camp Hill", { provenance: "call", quote: "Camp Hill, Pennsylvania" }).status).toBe("ok");
    expect(live("After Dana Ruiz", { evidenceStatus: "rep_confirmed" }).status).toBe("ok");
  });

  it("display labels say the status in words", () => {
    const c = { full_name: "Before Dana Ruiz", title: "automation engineer", target_role: null };
    expect(contactDisplayLabel(c, live("Before Dana Ruiz"))).toBe("Name needs review: Before Dana Ruiz (suggested: Dana Ruiz) — automation engineer");
    expect(contactDisplayLabel({ full_name: "Shaun", title: null, target_role: null }, live("Shaun"))).toBe("Shaun (first name only)");
    expect(contactDisplayLabel({ full_name: null, title: null, target_role: "Packaging lead" }, live(null))).toBe("Packaging lead (role to ask for; no name published)");
    // A rep's "Use this name" decision shows the rep's name; the stored name is unchanged.
    expect(contactDisplayLabel(c, { status: "ok", suggestedName: "Dana Ruiz", reason: "Name set by a rep" })).toBe("Dana Ruiz — automation engineer");
  });
});

/* ------------------------------------------------------------------ */
/* Route types (pure)                                                  */
/* ------------------------------------------------------------------ */

function facts(over: Partial<RouteFacts>): RouteFacts {
  return {
    routeType: "facility_switchboard",
    label: null,
    provenance: "live",
    phoneE164: "+15105550142",
    phoneKind: "switchboard",
    hasEvidence: true,
    evidenceStatus: "published",
    quote: "(510) 555-0142",
    sourceDomain: "example-bread.test",
    sourceUrl: "https://example-bread.test/contact",
    ownPage: true,
    sameSourceAsAddress: false,
    singleAddressSource: false,
    facilityStreet: "707 W Tower Ave",
    ...over,
  };
}

describe("classifyRouteType (U1 §2.6)", () => {
  it("a number printed with this site's street on the operator's own page stays a facility switchboard (positive control)", () => {
    expect(classifyRouteType(facts({ quote: "707 W. Tower Ave, Alameda, CA 94501 · (510) 555-0142" }))).toEqual({
      routeType: "facility_switchboard",
      reason: "Printed with this site's street address on the operator's own page",
    });
    // Same source as the address on a contact page also ties it to the site.
    expect(classifyRouteType(facts({ sameSourceAsAddress: true, label: "Office phone" }))?.routeType).toBe("facility_switchboard");
    expect(quoteHasStreet("707 West Tower Avenue · (510) 555-0142", "707 W Tower Ave")).toBe(true);
    expect(quoteHasStreet("651 W Tower Ave · (510) 555-0142", "707 W Tower Ave")).toBe(false);
  });

  it("a footer / company-number label → company line even on the operator's own page", () => {
    expect(classifyRouteType(facts({ label: "Company number (site footer)" }))).toEqual({
      routeType: "company_line",
      reason: "The source labels it a company or general number; it does not say it rings at this site",
    });
    expect(classifyRouteType(facts({ label: "Wholesale customer service", routeType: "corporate_office" }))?.routeType).toBe("company_line");
  });

  it("toll-free without a site label → company line; positive control: a toll-free plant line printed with the address", () => {
    expect(classifyRouteType(facts({ phoneE164: "+18775550100", phoneKind: "toll_free" }))?.routeType).toBe("company_line");
    expect(
      classifyRouteType(facts({ phoneE164: "+18775550100", phoneKind: "toll_free", label: "Plant front desk", quote: "707 W Tower Ave · Plant front desk (877) 555-0100" }))
        ?.routeType,
    ).toBe("facility_switchboard");
  });

  it("a number listed on a directory or platform → company line", () => {
    expect(classifyRouteType(facts({ sourceDomain: "yellowpages.com", ownPage: false, quote: "707 W Tower Ave (510) 555-0142" }))).toMatchObject({
      routeType: "company_line",
      reason: "Listed on yellowpages.com; the listing does not say it rings at this site",
    });
  });

  it("a corporate label → corporate office; no source tying it to the site → company line", () => {
    expect(classifyRouteType(facts({ label: "Corporate headquarters" }))?.routeType).toBe("corporate_office");
    expect(classifyRouteType(facts({ ownPage: false, sourceDomain: "news.test" }))?.routeType).toBe("company_line");
  });

  it("rep / call routes, named-person lines, Apollo / import routes and routes without evidence are never re-judged", () => {
    for (const provenance of ["manual", "call", "apollo", "import"] as Provenance[]) expect(classifyRouteType(facts({ provenance, label: "site footer" }))).toBeNull();
    expect(classifyRouteType(facts({ evidenceStatus: "rep_confirmed", label: "site footer" }))).toBeNull();
    for (const routeType of ["direct_line", "referral", "email", "web_form"] as RouteType[]) expect(classifyRouteType(facts({ routeType, label: "site footer" }))).toBeNull();
    expect(classifyRouteType(facts({ hasEvidence: false, label: "site footer" }))).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* The stored pass                                                     */
/* ------------------------------------------------------------------ */

interface Seed {
  db: DB;
  fac: string;
  other: string;
  routes: Record<string, string>;
  contacts: Record<string, string>;
}

function seed(): Seed {
  const db = tmpDb();
  const org = upsertOrganization(db, { name: "Example Bread", domain: "example-bread.test", website: "https://example-bread.test/", provenance: "live" });
  const fac = upsertFacility(db, {
    name: "Example Bread — Alameda bakery",
    operatorOrgId: org,
    addressLine: "707 W Tower Ave",
    city: "Alameda",
    state: "CA",
    zip: "94501",
    facilityType: "production_plant",
    facilityTypeStatus: "published",
    website: "https://example-bread.test/",
    provenance: "live",
  });
  const other = upsertFacility(db, { name: "Other Co — Oakland site", addressLine: "1 Other St", city: "Oakland", state: "CA", zip: "94607", provenance: "live" });
  const contactSrc = upsertSource(db, { url: "https://example-bread.test/contact", title: "Contact", provider: "claude", provenance: "live", retrievedAt: NOW });
  const ev = (subjectId: string, field: string, value: string, quote: string) =>
    addEvidence(db, { subjectType: "facility", subjectId, field, claim: `${field}: ${value}`, value, status: "published", quote, sourceId: contactSrc, observedAt: NOW, provenance: "live", runId: "run_x", retrievedAt: NOW });
  ev(fac, "address", "707 W Tower Ave, Alameda, CA 94501", "707 W Tower Ave, Alameda, CA 94501");
  const route = (facilityId: string, raw: string, routeType: RouteType, label: string, quote: string, provenance: Provenance = "live") => {
    const evId = ev(facilityId, "phone", raw, quote);
    const phone = upsertPhone(db, { raw, kind: "switchboard", facilityId, provenance, evidenceId: evId, sourceDate: NOW })!;
    return upsertRoute(db, { facilityId, phoneId: phone, routeType, label, provenance, evidenceId: evId, sourceDate: NOW });
  };
  const routes = {
    footer: route(fac, "(510) 555-0142", "facility_switchboard", "Company number (site footer)", "(510) 555-0142"),
    site: route(fac, "(510) 555-0143", "facility_switchboard", "Bakery front desk", "707 W Tower Ave · Bakery front desk (510) 555-0143"),
    manual: route(fac, "(510) 555-0144", "facility_switchboard", "Company number (site footer)", "(510) 555-0144", "manual"),
    tollFree: route(other, "(877) 555-0100", "facility_switchboard", "Main line", "(877) 555-0100"),
  };
  const contactEv = addEvidence(db, {
    subjectType: "facility",
    subjectId: fac,
    field: "contact",
    claim: "Before Dana Ruiz, automation engineer",
    status: "published",
    quote: "Before Dana Ruiz, automation engineer, arrived at the bakery…",
    sourceId: contactSrc,
    observedAt: NOW,
    provenance: "live",
    runId: "run_x",
  });
  const contacts = {
    malformed: upsertContact(db, { facilityId: fac, orgId: org, fullName: "Before Dana Ruiz", title: "automation engineer", provenance: "live", evidenceId: contactEv }),
    good: upsertContact(db, { facilityId: fac, orgId: org, fullName: "Nate Example", title: "Plant Manager", provenance: "live" }),
    role: upsertContact(db, { facilityId: fac, orgId: org, targetRole: "Packaging lead", provenance: "live" }),
    place: upsertContact(db, { facilityId: other, fullName: "Oakland", title: "Operations", provenance: "live" }),
  };
  return { db, fac, other, routes, contacts };
}

type RouteRow = { route_type: RouteType; route_type_original: string | null; route_type_reason: string | null; label: string; status: string; phone_id: string };
const routeRow = (db: DB, id: string) => db.prepare(`SELECT route_type, route_type_original, route_type_reason, label, status, phone_id FROM contact_routes WHERE id = ?`).get(id) as RouteRow;
type ContactRow = { full_name: string | null; name_status: string | null; suggested_name: string | null; name_review_reason: string | null };
const contactRow = (db: DB, id: string) => db.prepare(`SELECT full_name, name_status, suggested_name, name_review_reason FROM contacts WHERE id = ?`).get(id) as ContactRow;

describe("revalidateContactsAndRoutes", () => {
  it("retypes a footer number to company line (original kept once), keeps the site line, never touches manual routes", () => {
    const { db, routes } = seed();
    const phonesBefore = db.prepare(`SELECT id, e164, status FROM phone_numbers ORDER BY id`).all();
    expect(revalidateContactsAndRoutes(db, { now: new Date(NOW) })).toBeGreaterThan(0);
    expect(routeRow(db, routes.footer)).toMatchObject({
      route_type: "company_line",
      route_type_original: "facility_switchboard",
      route_type_reason: "The source labels it a company or general number; it does not say it rings at this site",
      label: "Company number (site footer)",
      status: "active",
    });
    expect(routeRow(db, routes.site)).toMatchObject({ route_type: "facility_switchboard", route_type_original: null });
    expect(routeRow(db, routes.site).route_type_reason).toBe("Printed with this site's street address on the operator's own page");
    expect(routeRow(db, routes.manual)).toMatchObject({ route_type: "facility_switchboard", route_type_original: null, route_type_reason: null });
    expect(routeRow(db, routes.tollFree)).toMatchObject({ route_type: "company_line", route_type_original: "facility_switchboard" });
    // Numbers are never changed.
    expect(db.prepare(`SELECT id, e164, status FROM phone_numbers ORDER BY id`).all()).toEqual(phonesBefore);
  });

  it("writes name review columns, never the stored name", () => {
    const { db, contacts } = seed();
    revalidateContactsAndRoutes(db, { now: new Date(NOW) });
    expect(contactRow(db, contacts.malformed)).toEqual({
      full_name: "Before Dana Ruiz",
      name_status: "needs_review",
      suggested_name: "Dana Ruiz",
      name_review_reason: "The name looks malformed: it starts with “Before”, which is not part of a name",
    });
    expect(contactRow(db, contacts.good)).toMatchObject({ full_name: "Nate Example", name_status: "ok" });
    expect(contactRow(db, contacts.role)).toMatchObject({ full_name: null, name_status: "role_only", name_review_reason: "Role to ask for: Packaging lead (no name published)" });
    expect(contactRow(db, contacts.place)).toMatchObject({ full_name: "Oakland", name_status: "rejected" });
  });

  it("is repeatable: the second run changes nothing and route_type_original is set only once", () => {
    const { db, routes } = seed();
    revalidateContactsAndRoutes(db, { now: new Date(NOW) });
    expect(revalidateContactsAndRoutes(db, { now: new Date(NOW) })).toBe(0);
    // A rep retypes the route later: the original stays the first-seen type.
    db.prepare(`INSERT INTO review_decisions (id, subject_type, subject_key, decision, value_json, decided_at) VALUES ('rd_rt', 'route', ?, 'retype', ?, ?)`).run(
      routes.footer,
      JSON.stringify({ routeType: "facility_switchboard" }),
      NOW,
    );
    expect(revalidateContactsAndRoutes(db, { now: new Date(NOW) })).toBe(1);
    expect(routeRow(db, routes.footer)).toMatchObject({ route_type: "facility_switchboard", route_type_original: "facility_switchboard", route_type_reason: "Set by a rep" });
    expect(revalidateContactsAndRoutes(db, { now: new Date(NOW) })).toBe(0);
  });

  it("rep decisions win: a confirmed route keeps its type; confirm / rename / reject decide a contact name", () => {
    const { db, routes, contacts } = seed();
    const ins = db.prepare(`INSERT INTO review_decisions (id, subject_type, subject_key, decision, value_json, decided_at) VALUES (?, ?, ?, ?, ?, ?)`);
    ins.run("rd_1", "route", routes.footer, "confirm", null, NOW);
    ins.run("rd_2", "contact", contacts.malformed, "rename", JSON.stringify({ name: "Dana Ruiz" }), NOW);
    ins.run("rd_3", "contact", contacts.good, "reject", null, NOW);
    ins.run("rd_4", "contact", contacts.place, "confirm", null, NOW);
    revalidateContactsAndRoutes(db, { now: new Date(NOW) });
    expect(routeRow(db, routes.footer)).toMatchObject({ route_type: "facility_switchboard", route_type_original: null });
    expect(contactRow(db, contacts.malformed)).toMatchObject({ full_name: "Before Dana Ruiz", name_status: "ok", suggested_name: "Dana Ruiz", name_review_reason: "Name set by a rep" });
    expect(contactRow(db, contacts.good)).toMatchObject({ name_status: "rejected", name_review_reason: "Rejected by a rep" });
    expect(contactRow(db, contacts.place)).toMatchObject({ name_status: "first_name_only", name_review_reason: "Confirmed by a rep" });
    expect(revalidateContactsAndRoutes(db, { now: new Date(NOW) })).toBe(0);
  });

  it("is scope-aware: only the scoped facility's routes and contacts change", () => {
    const { db, fac, other, routes, contacts } = seed();
    revalidateContactsAndRoutes(db, { facilityIds: [other], now: new Date(NOW) });
    expect(routeRow(db, routes.tollFree).route_type).toBe("company_line");
    expect(contactRow(db, contacts.place).name_status).toBe("rejected");
    expect(routeRow(db, routes.footer)).toMatchObject({ route_type: "facility_switchboard", route_type_original: null });
    expect(contactRow(db, contacts.malformed).name_status).toBeNull();
    revalidateContactsAndRoutes(db, { facilityIds: [fac], now: new Date(NOW) });
    expect(routeRow(db, routes.footer).route_type).toBe("company_line");
    expect(contactRow(db, contacts.malformed).name_status).toBe("needs_review");
  });
});

/* ------------------------------------------------------------------ */
/* Saved corpus                                                        */
/* ------------------------------------------------------------------ */

describe("saved corpus route types", () => {
  it("no footer, company, customer-service or toll-free number in the corpus is labeled a facility switchboard", () => {
    const phones = SAVED_CORPUS.facilities.flatMap((f) => f.phones.map((p) => ({ facility: f.name, ...p })));
    const footer = phones.find((p) => /site footer/i.test(p.label ?? ""));
    expect(footer?.routeType).toBe("company_line");
    for (const p of phones) {
      if (/footer|company (?:number|line)|customer service|toll-free|main number/i.test(p.label ?? "")) expect(p.routeType, `${p.facility}: ${p.label}`).not.toBe("facility_switchboard");
    }
  });

  it("a loaded corpus keeps documented site lines as switchboards and the footer number as a company line; the pass agrees", () => {
    const db = tmpDb();
    loadSavedCorpus(db, SAVED_CORPUS, { force: true });
    const byLabel = (re: RegExp) =>
      (db.prepare(`SELECT id, route_type, label FROM contact_routes WHERE label IS NOT NULL`).all() as { id: string; route_type: RouteType; label: string }[]).find((r) => re.test(r.label))!;
    expect(byLabel(/site footer/).route_type).toBe("company_line");
    expect(byLabel(/^Office phone$/).route_type).toBe("facility_switchboard"); // positive control
    expect(byLabel(/^Taproom line/).route_type).toBe("facility_switchboard"); // positive control
    revalidateContactsAndRoutes(db, { now: new Date(NOW) });
    expect(byLabel(/site footer/).route_type).toBe("company_line");
    expect(byLabel(/^Office phone$/).route_type).toBe("facility_switchboard");
    expect(byLabel(/^Taproom line/).route_type).toBe("facility_switchboard");
    expect(db.prepare(`SELECT COUNT(*) AS n FROM contact_routes WHERE route_type_original IS NOT NULL`).get()).toEqual({ n: 0 });
    expect(revalidateContactsAndRoutes(db, { now: new Date(NOW) })).toBe(0);
  });
});
