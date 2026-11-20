/**
 * Facility record: pure view model (route origin and reclassification, next action, review decisions, where the rep
 * came from, contact name status) and the rendered page (header status in words, review banner with the rep's
 * actions, call prep first, the match context of the search the rep came from first, grouped evidence, no score).
 */
import { describe, expect, it } from "vitest";
import type { FacilityDetail } from "@/lib/api-types";
import {
  DECISION_DONE,
  allEvidence,
  backHref,
  backLabel,
  bannerAsksIdentity,
  contactNameActions,
  contactNameLabel,
  contactRecommendable,
  evidenceUsage,
  facilityNextAction,
  facilityTypeText,
  noEligibleMatch,
  openerWithoutQuestion,
  pickerSuggestedName,
  splitMatchReasons,
  fmtDateTimeWithYear,
  linkSubjectKey,
  orderMatchReasons,
  parseFrom,
  reviewActions,
  reviewState,
  roleToAskFor,
  routeBasis,
  routeDatesText,
  routeReclassifiedText,
} from "@/components/facility/facilityModel";
import { tsxRenderer } from "./workflow-render-tsx";
import { FIT_TEXT, GUARDED_QUESTION, NOW, OPENER, PRESUPPOSING_QUESTION, ROUTING, callPrepView, contact, ev, facilityDetail, matchReason, route, src, verifyCallPrep } from "./ui-brief-render-fixtures";

type Review = NonNullable<FacilityDetail["review"]>;
const review = (over: Partial<Review> = {}): Review => ({
  status: "needs_review",
  reasons: [{ code: "directory_or_map_page", text: "The name comes from a directory page title, not a business." }],
  identityBasis: "unresolved",
  originalName: "Best 30 Wholesale Bakeries (Fixture listing)",
  suggestedName: "Fortune Bakery (Fixture)",
  links: [],
  decisions: [],
  ...over,
});

/* ------------------------------------------------------------------ */
/* Pure model                                                          */
/* ------------------------------------------------------------------ */

describe("routes: origin, reclassification, dates", () => {
  it("origin comes from basis, else from provenance (rep entry = rep-confirmed, call = confirmed on call)", () => {
    expect(routeBasis(route("a", { basis: "published", provenance: "manual" }))).toBe("published");
    expect(routeBasis(route("a", { provenance: "manual" }))).toBe("rep_confirmed");
    expect(routeBasis(route("a", { provenance: "call" }))).toBe("call_confirmed");
    expect(routeBasis(route("a", { provenance: "import" }))).toBe("import");
    expect(routeBasis(route("a", { provenance: "apollo" }))).toBe("apollo");
    expect(routeBasis(route("a", { provenance: "live" }))).toBe("published");
  });

  it("a re-typed route keeps its original type in words; an unchanged route says nothing", () => {
    expect(routeReclassifiedText(route("a", { routeType: "company_line", routeTypeOriginal: "facility_switchboard", routeTypeReason: "The number is a company line." }))).toBe(
      "Was labeled Facility switchboard; the number is a company line",
    );
    expect(routeReclassifiedText(route("a", { routeType: "company_line", routeTypeOriginal: "facility_switchboard" }))).toBe("Was labeled Facility switchboard; now company line");
    expect(routeReclassifiedText(route("a", { routeTypeOriginal: "facility_switchboard" }))).toBeNull();
    expect(routeReclassifiedText(route("a"))).toBeNull();
  });

  it("route dates: the source page's date kind when the page is in the evidence, a rep confirmation, else the stored source date", () => {
    const page = ev("p", { source: src("p", { url: "https://p.fixture.example/contact", publishedAt: null }) });
    expect(routeDatesText(route("a", { sourceUrl: "https://p.fixture.example/contact" }), [page], NOW)).toBe("Page date unknown · Retrieved Nov 18, 2026");
    expect(routeDatesText(route("a", { provenance: "manual", sourceDate: "2026-11-20" }), [], NOW)).toBe("Confirmed by rep Nov 20, 2026");
    expect(routeDatesText(route("a", { basis: "call_confirmed", sourceDate: "2026-11-20" }), [], NOW)).toBe("Confirmed on a call Nov 20, 2026");
    expect(routeDatesText(route("a", { sourceDate: "2025-08-07" }), [], NOW)).toBe("Source date Aug 7, 2025");
    expect(routeDatesText(route("a", { sourceDate: null }), [], NOW)).toBeNull();
  });
});

describe("contacts: name status", () => {
  it("labels malformed, first-name-only and role-only contacts; a good name has no label", () => {
    expect(contactNameLabel(contact("c", { fullName: "Dana Ruiz", nameStatus: "ok" }))).toBeNull();
    expect(contactNameLabel(contact("c", { fullName: "Dana Ruiz" }))).toBeNull();
    expect(contactNameLabel(contact("c", { fullName: "After Dana Ruiz", nameStatus: "needs_review" }))).toBe("Name needs review");
    expect(contactNameLabel(contact("c", { fullName: "Shaun", nameStatus: "first_name_only" }))).toBe("First name only");
    expect(contactNameLabel(contact("c", { targetRole: "Packaging lead" }))).toBe("Role to ask for (no name published)");
    expect(contactNameLabel(contact("c", { fullName: "Camp Hill", nameStatus: "rejected" }))).toBe("Not a person");
  });

  it("never recommends a name under review or a rejected contact; asks for the first usable role", () => {
    expect(contactRecommendable(contact("c", { nameStatus: "needs_review" }))).toBe(false);
    expect(contactRecommendable(contact("c", { nameStatus: "rejected" }))).toBe(false);
    expect(contactRecommendable(contact("c", { status: "left_company" }))).toBe(false);
    expect(contactRecommendable(contact("c", { nameStatus: "first_name_only" }))).toBe(true);
    const contacts = [
      contact("a", { fullName: "Before Lee", title: "Operations", nameStatus: "needs_review", targetRole: "Plant manager" }),
      contact("b", { targetRole: "Packaging lead", nameStatus: "role_only" }),
    ];
    expect(roleToAskFor(contacts)).toBe("Packaging lead");
    expect(roleToAskFor([])).toBeNull();
  });
});

describe("review decisions", () => {
  it("needs review: Confirm, Use this name, Not the same site (per link), Reject — with the contract's subject keys", () => {
    const rs = reviewState({ facility: facilityDetail().facility, review: review({ links: [{ facilityId: "fac_main", name: "Main Bakery (Fixture)", relation: "possible_duplicate", origin: "auto", isCanonical: true }] }) });
    const acts = reviewActions("fac_x", rs);
    expect(acts.map((a) => a.label)).toEqual(["Confirm", "Use this name", "Not the same site", "Reject"]);
    expect(acts[0].request).toEqual({ subjectType: "facility", subjectKey: "fac_x", decision: "confirm" });
    expect(acts[1].request).toEqual({ subjectType: "facility", subjectKey: "fac_x", decision: "rename", value: { name: "Fortune Bakery (Fixture)" } });
    expect(acts[2].request).toEqual({ subjectType: "facility_link", subjectKey: "fac_x|fac_main", decision: "unlink" });
    expect(acts[3].request).toEqual({ subjectType: "facility", subjectKey: "fac_x", decision: "reject" });
    expect(acts[3].confirm).toMatch(/sources, notes and history are kept/);
    expect(acts.slice(0, 3).every((a) => a.confirm === null)).toBe(true);
  });

  it("no suggested name → no Use this name; linked → only Not the same site; eligible without links → nothing", () => {
    const fac = facilityDetail().facility;
    expect(reviewActions("fac_x", reviewState({ facility: fac, review: review({ suggestedName: null }) })).map((a) => a.label)).toEqual(["Confirm", "Reject"]);
    const linked = reviewState({ facility: fac, review: review({ status: "linked", suggestedName: null, links: [{ facilityId: "fac_main", name: "Main", relation: "same_site", origin: "auto", isCanonical: true }] }) });
    expect(reviewActions("fac_x", linked).map((a) => a.label)).toEqual(["Not the same site"]);
    expect(reviewActions("fac_x", reviewState({ facility: fac }))).toEqual([]);
  });

  it("a link's subject key always puts the canonical facility second", () => {
    expect(linkSubjectKey("fac_x", { facilityId: "fac_main", isCanonical: true })).toBe("fac_x|fac_main");
    expect(linkSubjectKey("fac_main", { facilityId: "fac_x", isCanonical: false })).toBe("fac_x|fac_main");
  });

  it("review state falls back to the card's fields; absent means eligible", () => {
    const fac = facilityDetail().facility;
    expect(reviewState({ facility: fac }).status).toBe("eligible");
    const held = reviewState({ facility: { ...fac, reviewStatus: "needs_review", reviewReasons: [{ code: "x", text: "Why" }], linkedTo: { facilityId: "fac_main", name: "Main" } } });
    expect(held.status).toBe("needs_review");
    expect(held.reasons[0].text).toBe("Why");
    expect(held.links[0]).toMatchObject({ facilityId: "fac_main", relation: "same_site", isCanonical: true });
  });
});

describe("next action", () => {
  const d = facilityDetail();

  it("company line: ask to be routed to the site, then for the role", () => {
    expect(facilityNextAction(d).text).toBe("Call the company line and ask to be routed to the Alameda site, then ask for the production / packing manager.");
  });

  it("do not contact, review and linked records come before any call", () => {
    expect(facilityNextAction({ ...d, facility: { ...d.facility, dnc: true, dncReason: "Asked not to be called" } })).toEqual({ text: "Do not contact: suppressed in every campaign (Asked not to be called).", tone: "bad" });
    expect(facilityNextAction({ ...d, review: review() }).text).toMatch(/^Review this record before calling/);
    expect(facilityNextAction({ ...d, review: review({ status: "linked", links: [{ facilityId: "fac_main", name: "Main Bakery", relation: "same_site", origin: "auto", isCanonical: true }] }) }).text).toBe(
      "Same site as Main Bakery: work from that record.",
    );
  });

  it("a due callback leads; then meeting booked; a facility without a callable route needs a number", () => {
    const due = { ...d, followUps: [{ id: "fu", facilityId: "fac_x", facilityName: "x", contactId: null, contactLabel: null, kind: "callback" as const, dueAt: "2026-11-19T18:00:00.000Z", dueTimezone: "America/Los_Angeles", dueLocal: "2026-11-19T10:00", windowNote: null, owner: "Nick", action: "Call back Dana", status: "open" as const, attempts: 0, isDue: true, priorNotes: null, referrer: null, createdAt: "2026-11-18T00:00:00Z" }] };
    expect(facilityNextAction(due).text).toMatch(/^Callback due .*10:00 AM PST: Call back Dana$/);
    expect(facilityNextAction({ ...d, facility: { ...d.facility, leadStatus: "meeting_booked" } }).text).toBe("Meeting booked: open the handoff.");
    expect(facilityNextAction({ ...d, facility: { ...d.facility, bestPhone: null, callable: false } }).text).toMatch(/^Find a number/);
    const direct = { ...d, contacts: [contact("ct_d", { fullName: "Dana Ruiz", nameStatus: "ok" })], routes: [route("rt_footer", { routeType: "direct_line", contactId: "ct_d" })] };
    expect(facilityNextAction(direct).text).toBe("Call Dana Ruiz on the direct line.");
    const malformed = { ...direct, contacts: [contact("ct_d", { fullName: "Before Dana Ruiz", nameStatus: "needs_review" })] };
    expect(facilityNextAction(malformed).text).toBe("Call the direct line.");
  });
});

describe("where the rep came from", () => {
  const d = facilityDetail({ briefs: [{ id: "brf_ref", runId: null, query: "Ridge", orgName: "Ridge Crackers (Fixture)", facilityId: null, facilityName: null, city: null, state: null, territoryStatus: null, status: "ready", provenance: "live", asOf: "2026-11-19", headline: "", updatedAt: "2026-11-19" }] });

  it("parses only search:/brief: ids", () => {
    expect(parseFrom("search:ss_snack")).toEqual({ kind: "search", id: "ss_snack" });
    expect(parseFrom("brief:brf_ref")).toEqual({ kind: "brief", id: "brf_ref" });
    expect(parseFrom("https://evil.example")).toBeNull();
    expect(parseFrom("search:../x")).toBeNull();
    expect(parseFrom(null)).toBeNull();
  });

  it("Back names the search or brief; falls back to plain Back and /research", () => {
    expect(backLabel(d, "search:ss_snack")).toBe("Back to East Bay snack & bakery plants");
    expect(backLabel(d, "brief:brf_ref")).toBe("Back to Ridge Crackers (Fixture) brief");
    expect(backLabel(d, "search:ss_unknown")).toBe("Back");
    expect(backLabel(d, null)).toBe("Back");
    expect(backHref("search:ss_snack")).toBe("/research/searches/ss_snack");
    expect(backHref("brief:brf_ref")).toBe("/research/briefs/brf_ref");
    expect(backHref(null)).toBe("/research");
  });

  it("the search the rep came from leads the match contexts", () => {
    expect(orderMatchReasons(d.matchReasons, "search:ss_snack").primary?.searchId).toBe("ss_snack");
    expect(orderMatchReasons(d.matchReasons, "search:ss_snack").others.map((m) => m.searchId)).toEqual(["ss_records"]);
    expect(orderMatchReasons(d.matchReasons, null).primary?.searchId).toBe("ss_records");
    expect(orderMatchReasons([], null)).toEqual({ primary: null, others: [] });
  });

  it("evidence keeps its relationship to each search; match evidence not on the facility list is still grouped", () => {
    const usage = evidenceUsage(d.matchReasons);
    expect(usage.get("e_eq1")).toEqual(["Saved East Bay public records", "East Bay snack & bakery plants"]);
    expect(usage.get("e_eq2")).toEqual(["East Bay snack & bakery plants"]);
    expect(allEvidence(d).map((e) => e.id)).toEqual(["e_phone", "e_addr", "e_eq1", "e_eq2"]);
  });
});

/* ------------------------------------------------------------------ */
/* Rendered page                                                       */
/* ------------------------------------------------------------------ */

const render = (detail: FacilityDetail, from: string | null = null) =>
  tsxRenderer("src/components/facility/FacilityDetail.tsx")("FacilityBody", { detail, from, onReload: () => {}, onReplace: () => {}, now: NOW });

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

function slice(html: string, from: string, to?: string): string {
  const a = html.indexOf(from);
  expect(a, from).toBeGreaterThan(-1);
  const b = to ? html.indexOf(to, a + from.length) : -1;
  return html.slice(a, b < 0 ? undefined : b);
}

describe("FacilityBody: header, call prep and match context", () => {
  const html = render(facilityDetail(), "search:ss_snack");

  it("header: the identity line (place, territory, zone) and only consequential status — no unknown CRM status or New lead", () => {
    const head = slice(html, "<header", "</header>");
    expect(text(head)).toContain("Harbor Bakery (Fixture) — Alameda Point bakery");
    expect(head).toMatch(/data-field="identity-line"[^>]*>.*Alameda, CA · In territory · Alameda Point/s);
    expect(text(head)).not.toContain("CRM status unknown");
    expect(text(head)).not.toContain("New lead");
    expect(text(head)).not.toContain("Do not contact");
    expect(text(head)).not.toContain("Needs review");
    // A Formic customer or a booked meeting still shows.
    const customer = text(slice(render(facilityDetail({ crm: { status: "customer", owner: "Test Owner (Fixture)", rows: [] } }, { leadStatus: "meeting_booked" })), "<header", "</header>"));
    expect(customer).toContain("Formic customer · Test Owner (Fixture)");
    expect(customer).toContain("Meeting booked");
  });

  it("call prep comes right after the header (no banner for an eligible record), in reading order", () => {
    expect(html).not.toContain('aria-labelledby="review-h"');
    const prep = html.indexOf('id="call-prep"');
    expect(prep).toBeGreaterThan(html.indexOf("</header>"));
    const rows = ["site", "route", "next"].map((n) => html.indexOf(`data-prep="${n}"`));
    expect([...rows].sort((a, b) => a - b)).toEqual(rows);
    expect(rows[0]).toBeGreaterThan(prep);
    expect(prep).toBeLessThan(html.indexOf('aria-labelledby="match-h"'));
    expect(html.indexOf('aria-labelledby="match-h"')).toBeLessThan(html.indexOf('aria-labelledby="contacts-h"'));
    expect(html.indexOf('aria-labelledby="contacts-h"')).toBeLessThan(html.indexOf('<summary id="territory-h"'));
  });

  it("route: number, type and origin, what the route is for, its dates; a re-typed route's history is under Route details", () => {
    const r = text(slice(html, 'data-prep="route"', 'data-prep="next"'));
    expect(r).toContain("(510) 555-0142");
    expect(r).toContain("Company line Published Company number (site footer)");
    expect(r).not.toContain("Was labeled");
    const contacts = text(slice(html, 'aria-labelledby="contacts-h"', '<summary id="territory-h"'));
    expect(contacts).toContain("Route details");
    expect(contacts).toContain("Was labeled Facility switchboard; the number is printed in the site footer with no site address");
    // Deliberate change (wave 2 P5): what a company line is for is not repeated as a line when the next action right
    // below already says it ("ask to be routed to the Alameda site"); it stays on the type label as a tooltip.
    expect(r).not.toContain("A general company number; the site is not stated. Ask to be routed to the site.");
    expect(slice(html, 'data-prep="route"', 'data-prep="next"')).toContain('title="A general company number; the site is not stated. Ask to be routed to the site."');
    expect(text(slice(html, 'data-prep="next"', "</section>"))).toContain("ask to be routed to the Alameda site");
    expect(r).toContain("Page date unknown · Retrieved Nov 18, 2026");
    expect(r).not.toContain("Facility switchboard ·");
  });

  it("site: address with its dated source (the page date with its year), type; the zone is stated once, in the header", () => {
    const site = text(slice(html, 'data-prep="site"', 'data-prep="route"'));
    expect(site).toContain("707 W. Tower Avenue, Suite A, Alameda, CA 94501");
    // A short attribution: the publisher and the document year, linked to the exact excerpt (UB6).
    expect(site).toContain("707 W. Tower Avenue, Suite A, Alameda, CA 94501 city.fixture.example · 2022");
    expect(slice(html, 'data-prep="site"', 'data-prep="route"')).toMatch(
      /<a id="claim-2" href="#ex-e_addr"[^>]*data-field="claim-attribution"[^>]*title="City business assistance agreement \(Fixture\) · Published Sep 20, 2022 · Retrieved Nov 18, 2026"/,
    );
    expect(site).toContain("Production plant");
    expect(site).not.toContain("In territory");
    expect(text(html).match(/In territory · Alameda Point/g)).toHaveLength(2); // identity line + Territory basis disclosure
  });

  it("call prep carries the match reason for the search the rep came from, after the next action, linked to the full reason", () => {
    const rows = ["site", "route", "next", "why"].map((n) => html.indexOf(`data-prep="${n}"`));
    expect([...rows].sort((a, b) => a - b)).toEqual(rows);
    const why = slice(html, 'data-prep="why"', "</section>");
    const t = text(why);
    expect(t).toContain("Match reason Wrapped product into retail cases — Makes bread and baked goods; a 2022 city record documents flow wrapping on site.");
    expect(t).toContain("Company peer From East Bay snack & bakery plants");
    expect(why).toContain('href="/research/searches/ss_snack"');
    expect(why).toMatch(/<a href="#match-h">Full reason and evidence, other searches<\/a>/);
    // Without ?from the first saved match is shown, labeled "In", not "From".
    const plain = text(slice(render(facilityDetail()), 'data-prep="why"', "</section>"));
    expect(plain).toContain("In Saved East Bay public records");
    // A labeled shortcut to the next action and match reason (shown on phone and side panel).
    expect(slice(html, "<header", "</header>")).toMatch(/<a href="#prep-next"[^>]*>(?:(?!<\/a>).)*Jump to next action and match reason<\/a>/s);
    expect(html).toContain('id="prep-next"');
  });

  it("next action is one sentence; Add to campaign is the primary action", () => {
    expect(text(slice(html, 'data-prep="next"', "</section>"))).toContain("Call the company line and ask to be routed to the Alameda site");
    expect(slice(html, 'id="call-prep"', "</section>")).toMatch(/class="btn btn-primary[^"]*"[^>]*>(?:(?!<\/button>).)*Add to campaign/s);
  });

  it("the search the rep came from leads; the other is folded under Also matched in", () => {
    const match = slice(html, 'aria-labelledby="match-h"', 'aria-labelledby="contacts-h"');
    const t = text(match);
    expect(t.indexOf("Wrapped product into retail cases")).toBeLessThan(t.indexOf("Also matched in 1 other search"));
    expect(t).toContain("Company peer In East Bay snack & bakery plants Reference: Ridge Crackers (Fixture) brief");
    expect(t.indexOf("Saved East Bay public records")).toBeGreaterThan(t.indexOf("Also matched in 1 other search"));
    // Unconfirmed work steps: one amber line with its words (decision 10, V10), never grey "Case packing ?" chips.
    expect(match).toMatch(/data-field="unconfirmed"><span class="uncertain">/);
    expect(t).toContain("Not confirmed: Case packing");
    expect(t).not.toMatch(/Case packing \?/);
    expect(t).toContain("Evidence for this match (2)");
    // Without ?from the saved order holds.
    const plain = text(slice(render(facilityDetail()), 'aria-labelledby="match-h"', 'aria-labelledby="contacts-h"'));
    expect(plain.indexOf("Saved East Bay public records")).toBeLessThan(plain.indexOf("Also matched in 1 other search"));
  });

  it("historical equipment carries its year and kind; evidence is a source index, each excerpt once, with the searches that use it", () => {
    const evidence = slice(html, 'aria-labelledby="evidence-h"');
    const grouped = evidence.slice(0, evidence.indexOf("Every evidence row"));
    const t = text(grouped);
    // Two pages: the bakery's contact page and the city record (address, equipment list).
    expect(text(html)).toContain("Evidence (2 sources)");
    expect(grouped.match(/data-field="source-row"/g)).toHaveLength(2);
    expect(grouped).not.toMatch(/<details[^>]*\bopen\b/);
    // Each document is one closed row: title, publisher, document date, excerpt count, provenance, what it supports.
    expect(t).toContain("City business assistance agreement (Fixture) · city.fixture.example · Dated Sep 20, 2022 · 2 excerpts · Saved public record · Supports: Address, Equipment, Work step");
    expect(t).toContain("Contact page · harbor-bakery.fixture.example · Page date unknown · 1 excerpt · Saved public record · Supports: Phone");
    expect(t.match(/City business assistance agreement/g)).toHaveLength(1);
    expect(t.match(/Equipment: flow wrapper, bread slicer/g)).toHaveLength(1);
    // Inside a source: what the excerpt supports, the quotation, then its scope in words; document vs retrieval date.
    expect(t).toContain("Supports Equipment: flow wrapper Published Work step: slicing Published Equipment: flow wrapper, bread slicer Historical (2022)");
    expect(t).toContain("Document date: Sep 20, 2022 · Retrieved: Nov 18, 2026 (saved public record)");
    expect(t).toContain("2 saved rows · Used in: Saved East Bay public records, East Bay snack & bakery plants");
    expect(text(evidence)).toContain("Every evidence row (4)");
  });

  it("history and follow-up times always carry their year", () => {
    const due = {
      id: "fu",
      facilityId: "fac_x",
      facilityName: "x",
      contactId: null,
      contactLabel: null,
      kind: "callback" as const,
      dueAt: "2026-11-19T18:00:00.000Z",
      dueTimezone: "America/Los_Angeles",
      dueLocal: "2026-11-19T10:00",
      windowNote: null,
      owner: "Nick",
      action: "Call back Dana",
      status: "open" as const,
      attempts: 0,
      isDue: true,
      priorNotes: null,
      referrer: null,
      createdAt: "2026-11-18T00:00:00Z",
    };
    const activity = {
      id: "act_1",
      occurredAt: "2025-03-04T17:30:00.000Z",
      facilityId: "fac_x",
      facilityName: "x",
      campaignId: null,
      campaignName: null,
      contactLabel: "Front desk",
      dialedNumber: "(510) 555-0142",
      outcome: "gatekeeper" as const,
      answeredBy: null,
      notes: "Asked to call back",
      learned: null,
      wrongPerson: false,
      numberDisconnected: false,
      referral: null,
      followUp: null,
      handoffId: null,
    };
    const t = text(render(facilityDetail({ followUps: [due], history: [activity] })));
    expect(t).toContain("Thu, Nov 19, 2026, 10:00 AM PST");
    expect(t).toContain("Tue, Mar 4, 2025, 9:30 AM PST");
    expect(fmtDateTimeWithYear(null)).toBe("Date unknown");
  });

  it("disclosures are closed by default and keep territory basis, ownership, CRM, Apollo and do-not-contact reachable", () => {
    for (const id of ["territory-h", "orgs-h", "tags-h", "crm-h", "apollo-h", "dnc-h", "evidence-h"]) expect(html).toContain(`<summary id="${id}"`);
    expect(html).not.toMatch(/<details[^>]*\bopen\b/);
    expect(text(slice(html, 'aria-labelledby="territory-h"', "</section>"))).toContain("Street address in ZIP 94501 (Alameda Point)");
    expect(text(slice(html, 'aria-labelledby="orgs-h"', "</section>"))).toContain("Also known as Harbor Bread");
  });

  it("contacts show name status labels", () => {
    const c = text(slice(html, 'aria-labelledby="contacts-h"', '<summary id="territory-h"'));
    expect(c).toContain("Production / packing manager");
    expect(c).toContain("Role to ask for (no name published)");
    expect(c).toContain("Matt Example · CEO (as of the 2022 agreement)");
  });

  it("never shows a numeric lead score", () => {
    const t = text(html);
    expect(t).not.toMatch(/\bscore\b/i);
    expect(t).not.toMatch(/\b\d{1,3}\s*\/\s*(10|100)\b/);
    expect(t).not.toMatch(/\b\d{1,3}\s*%/);
  });
});

describe("FacilityBody: review banner and restrictions", () => {
  it("a held record says why in words and offers Confirm / Use this name / Not the same site / Reject", () => {
    const d = facilityDetail({ review: review({ links: [{ facilityId: "fac_main", name: "Main Bakery (Fixture)", relation: "possible_duplicate", origin: "auto", isCanonical: true }] }) });
    const html = render(d);
    const banner = slice(html, 'aria-labelledby="review-h"', "</section>");
    const t = text(banner);
    expect(html.indexOf('aria-labelledby="review-h"')).toBeLessThan(html.indexOf('id="call-prep"'));
    // An identity hold (a directory page) is titled Verify facility identity and leads with what is missing (B22).
    expect(t).toMatch(/> Verify facility identity The name comes from a directory page title, not a business./);
    expect(t).toContain("The name comes from a directory page title, not a business.");
    expect(t).toContain("Name on the source page: “Best 30 Wholesale Bakeries (Fixture listing)”");
    expect(t).toContain("Suggested name: Fortune Bakery (Fixture)");
    expect(t).toContain("Possible duplicate of Main Bakery (Fixture) (main record)");
    expect([...banner.matchAll(/data-decision="([^"]+)"/g)].map((m) => m[1])).toEqual(["confirm", "rename", "unlink:fac_main", "reject"]);
    expect(t).toMatch(/Confirm this site .*Use this name : Fortune Bakery \(Fixture\) .*Not the same site as Main Bakery \(Fixture\) .*Reject this record/);
    // Held: status in the header, the review next action, and Add to campaign is no longer the primary action.
    expect(text(slice(html, "<header", "</header>"))).toContain("Needs review");
    expect(text(slice(html, 'data-prep="next"', "</section>"))).toMatch(/^.*Review this record before calling/);
    expect(slice(html, 'id="call-prep"', "</section>")).not.toMatch(/class="btn btn-primary[^"]*"[^>]*>(?:(?!<\/button>).)*Add to campaign/s);
    // Wave 2 P8: a held site cannot be added from its record; the disabled button says why, in words.
    const actions = slice(html, 'id="call-prep"', "</section>");
    expect(actions).toMatch(/<button[^>]*disabled=""[^>]*aria-describedby="[^"]+-blocked"[^>]*>(?:(?!<\/button>).)*Add to campaign/s);
    expect(text(actions)).toContain("Held for review: confirm this site above before adding it to a campaign.");
  });

  it("a held match leads its call-prep match reason with the identity problem, not the product claim", () => {
    const d = facilityDetail({
      matchReasons: [
        matchReason("ss_snack", {
          searchName: "East Bay snack & bakery plants",
          sharedWorkflow: "Case packing",
          reason: "Bakes crackers and packs cases (directory.fixture.example, dated Nov 18, 2026).",
          reviewStatus: "needs_review",
          reviewReasons: [
            { code: "weak_evidence_only", text: "Only a menu link mentions crackers." },
            { code: "directory_or_map_page", text: "Identity unresolved: a directory page, not one business." },
          ],
        }),
      ],
    });
    const why = text(slice(render(d, "search:ss_snack"), 'data-prep="why"', "</section>"));
    expect(why).toContain("Needs review: Identity unresolved: a directory page, not one business.");
    expect(why).not.toContain("Bakes crackers");
    expect(why).not.toContain("Case packing —");
  });

  it("a linked record names the main record and offers only Not the same site", () => {
    const d = facilityDetail({ review: review({ status: "linked", suggestedName: null, originalName: null, reasons: [{ code: "same_site", text: "Same street address and website as the main record." }], links: [{ facilityId: "fac_main", name: "Main Bakery (Fixture)", relation: "same_site", origin: "auto", isCanonical: true }] }) });
    const banner = slice(render(d), 'aria-labelledby="review-h"', "</section>");
    expect(text(banner)).toContain("Same site as another record");
    expect(text(banner)).toContain("Same site as Main Bakery (Fixture) (main record)");
    expect(banner).toContain('href="/facilities/fac_main"');
    expect([...banner.matchAll(/data-decision="([^"]+)"/g)].map((m) => m[1])).toEqual(["unlink:fac_main"]);
    // Wave 2 P8: a linked record is worked from its main record, so it is not added from here.
    const prep = slice(render(d), 'id="call-prep"', "</section>");
    expect(prep).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Add to campaign/s);
    expect(text(prep)).toContain("Same site as Main Bakery (Fixture): add that record to a campaign instead.");
  });

  it("an eligible record with a possible duplicate gets a quiet note, not a hold", () => {
    const d = facilityDetail({ review: review({ status: "eligible", reasons: [], suggestedName: null, originalName: null, links: [{ facilityId: "fac_tenant", name: "Ashby Crackers (Fixture)", relation: "possible_duplicate", origin: "auto", isCanonical: false }] }) });
    const html = render(d);
    const banner = text(slice(html, 'aria-labelledby="review-h"', "</section>"));
    expect(banner).toContain("Possible duplicate");
    expect(banner).not.toContain("Held out of eligible counts");
    expect(text(slice(html, "<header", "</header>"))).not.toContain("Needs review");
    // A distinct co-located tenant (positive control) shows no banner at all.
    const distinct = facilityDetail({ review: review({ status: "eligible", reasons: [], suggestedName: null, originalName: null, links: [{ facilityId: "fac_tenant", name: "Ashby", relation: "distinct", origin: "rep", isCanonical: false }] }) });
    expect(render(distinct)).not.toContain('aria-labelledby="review-h"');
  });

  it("do not contact: in the header and the next action, the control is open, Add to campaign is secondary", () => {
    const d = facilityDetail({}, { dnc: true, dncReason: "Asked not to be called" });
    const html = render(d);
    expect(text(slice(html, "<header", "</header>"))).toContain("Do not contact");
    expect(text(slice(html, 'data-prep="next"', "</section>"))).toContain("Do not contact: suppressed in every campaign (Asked not to be called).");
    expect(html).toMatch(/<details[^>]*open=""[^>]*><summary id="dnc-h"/);
    expect(slice(html, 'id="call-prep"', "</section>")).not.toMatch(/class="btn btn-primary[^"]*"[^>]*>(?:(?!<\/button>).)*Add to campaign/s);
  });

  it("no phone route: Needs a number in words", () => {
    const html = render(facilityDetail({ routes: [] }, { bestPhone: null, callable: false }));
    expect(text(slice(html, 'data-prep="route"', 'data-prep="next"'))).toContain("Needs a number");
    expect(text(slice(html, 'data-prep="next"', "</section>"))).toMatch(/Find a number/);
  });
});

describe("ContactsRoutes: name review and contacts that are not people", () => {
  const d = facilityDetail({
    contacts: [
      contact("ct_bad", { fullName: "Before Lee Park", title: "automation engineer", nameStatus: "needs_review", suggestedName: "Lee Park", nameReviewReason: "Starts with a sentence word, not a name." }),
      contact("ct_place", { fullName: "Camp Hill", title: "Operations", nameStatus: "rejected", nameReviewReason: "Place name" }),
      contact("ct_first", { fullName: "Shaun", nameStatus: "first_name_only" }),
    ],
  });
  const html = tsxRenderer("src/components/facility/ContactsRoutes.tsx")("ContactsRoutes", { detail: d, onReplace: () => {}, onChanged: () => {} });

  it("labels a malformed name and offers Use this name / Name is correct / Not a person", () => {
    const t = text(html);
    expect(t).toContain("Before Lee Park · automation engineer");
    expect(t).toContain("Name needs review");
    expect(t).toContain("Starts with a sentence word, not a name. Suggested name: Lee Park");
    const main = html.slice(0, html.indexOf("Not shown as contacts"));
    expect([...main.matchAll(/data-decision="([^"]+)"/g)].map((m) => m[1])).toEqual(["rename", "confirm", "reject"]);
    expect(t).toMatch(/Use this name : Lee Park/);
    expect(t).toMatch(/Not a person : Before Lee Park/);
    expect(t).toContain("First name only");
  });

  it("keeps a contact that is not a person on record, out of the main list, correctable, with an undo", () => {
    const main = html.slice(0, html.indexOf("Not shown as contacts"));
    expect(main).not.toContain("Camp Hill");
    expect(text(html)).toContain("Not shown as contacts (1)");
    expect(html).toContain('data-correct-contact="ct_place"');
    const notShown = html.slice(html.indexOf("Not shown as contacts"));
    expect(text(notShown)).toContain("Not a person");
    expect(text(notShown)).toContain("Place name");
    expect([...notShown.matchAll(/data-decision="([^"]+)"/g)].map((m) => m[1])).toEqual(["confirm"]);
    expect(text(notShown)).toMatch(/This is a person : Camp Hill/);
  });

  it("contact name decisions use the contract's subject (contact id) and ask before marking not a person", () => {
    const acts = contactNameActions(contact("ct_bad", { fullName: "Before Lee Park", nameStatus: "needs_review", suggestedName: "Lee Park" }));
    expect(acts.map((a) => a.request)).toEqual([
      { subjectType: "contact", subjectKey: "ct_bad", decision: "rename", value: { name: "Lee Park" } },
      { subjectType: "contact", subjectKey: "ct_bad", decision: "confirm" },
      { subjectType: "contact", subjectKey: "ct_bad", decision: "reject" },
    ]);
    expect(acts.map((a) => a.confirm === null)).toEqual([true, true, false]);
    expect(contactNameActions(contact("c", { fullName: "Dana Ruiz", nameStatus: "ok" }))).toEqual([]);
    expect(contactNameActions(contact("c", { fullName: "Shaun", nameStatus: "first_name_only" }))).toEqual([]);
    expect(contactNameActions(contact("c", { fullName: "Camp Hill", nameStatus: "rejected" })).map((a) => a.label)).toEqual(["This is a person"]);
    expect(contactNameActions(contact("c", { fullName: "Before X", nameStatus: "needs_review" })).map((a) => a.label)).toEqual(["Name is correct", "Not a person"]);
  });
});

/* ------------------------------------------------------------------ */
/* Pilot pass: call prep from the server (docs/pilot/IMPLEMENTATION_PLAN.md UB7) */
/* ------------------------------------------------------------------ */

describe("FacilityBody with call prep: plant, city, one fact first; the shared call-prep block", () => {
  const withPrep = (over: Partial<FacilityDetail> = {}, fac: Partial<FacilityDetail["facility"]> = {}) => facilityDetail({ callPrep: callPrepView(), ...over }, fac);
  const html = render(withPrep(), "search:ss_snack");

  it("header: name, identity line, the fit sentence with its attribution and packing caveat; the fit appears once on the page", () => {
    const head = slice(html, "<header", "</header>");
    const t = text(head);
    expect(t).toMatch(/^Harbor Bakery \(Fixture\) — Alameda Point bakery Alameda, CA · In territory · Alameda Point Baking and mixing documented here in 2022\. city\.fixture\.example · 2022 Packing method unconfirmed/);
    expect(head).toMatch(/<span data-field="fit">Baking and mixing documented here in 2022\.<\/span>/);
    expect(head).toMatch(/<a id="claim-1" href="#ex-e_eq1"[^>]*data-field="claim-attribution"/);
    expect(head).toMatch(/data-field="packing-caveat"><span class="uncertain"/);
    expect(text(html).split(FIT_TEXT)).toHaveLength(2);
    // The shortcut names the number and opener (shown below 1100 px only, by CSS).
    expect(head).toMatch(/<a href="#call-prep"[^>]*>.*Jump to number and opener<\/a>/s);
  });

  it("call prep: number, route type and site clock, the routing instruction right under them, the opener callout with the routed question", () => {
    const prep = slice(html, 'id="call-prep"', 'aria-labelledby="match-h"');
    const t = text(prep);
    expect(prep).toContain('data-field="call-prep"');
    expect(t).toMatch(/\(510\) 555-0142 Company line Site time \d{1,2}:\d{2} [AP]M PT/);
    expect(prep).toMatch(/data-prep="number"[\s\S]*?<\/div><p [^>]*data-prep="route-line"[^>]*>Company line · Ask for the Alameda Point bakery, then the production or packing manager<\/p>/);
    expect(t).toContain(`Say this ${OPENER} Once routed, ask: ${GUARDED_QUESTION} Packing method unconfirmed`);
    expect(t).toContain(ROUTING);
    // The fit leads the page, so call prep has no Match reason row and no relabel note.
    expect(prep).not.toContain('data-prep="why"');
    expect(t).not.toContain("Match reason");
    expect(t).not.toContain("Was labeled");
    // The Site line follows the opener: address with its attribution, then the type.
    const order = ['data-prep="number"', 'data-prep="route-line"', 'data-prep="say"', 'data-prep="site"'].map((x) => prep.indexOf(x));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(text(slice(prep, 'data-prep="site"', "</section>"))).toMatch(/^.*Site 707 W\. Tower Avenue, Suite A, Alameda, CA 94501 city\.fixture\.example · 2022 Production plant Published/);
    // Follow-ups and voicemail in a closed Scripts disclosure.
    expect(t).toContain("Scripts Follow-ups Is any of that step done by hand today?");
  });

  it("the stored question that presupposes bagging never reaches the Say callout (B27)", () => {
    const stored = ev("e_q", { field: "question", claim: "Research question", quote: null, value: PRESUPPOSING_QUESTION, source: null });
    const out = render(withPrep({ evidence: [...facilityDetail().evidence, stored] }), "search:ss_snack");
    const say = text(slice(out, 'data-prep="say"', 'data-prep="site"'));
    expect(say).toContain(GUARDED_QUESTION);
    expect(say).not.toMatch(/bagg/i);
    // It is kept as a research note, never as a source excerpt.
    const evidence = slice(out, 'aria-labelledby="evidence-h"');
    expect(text(evidence.slice(0, evidence.indexOf('data-field="research-notes"')))).not.toMatch(/bagg/i);
    expect(text(evidence)).toContain(`Research notes (not quoted from a source) ${PRESUPPOSING_QUESTION}`);
  });

  it("why it's on your list does not repeat the fit: the leading match shows only what adds information", () => {
    const match = text(slice(html, 'aria-labelledby="match-h"', 'aria-labelledby="contacts-h"'));
    expect(match).not.toContain("Wrapped product into retail cases");
    expect(match).not.toContain("Makes bread and baked goods");
    expect(match).toContain("Company peer In East Bay snack & bakery plants Reference: Ridge Crackers (Fixture) brief");
    expect(match).toContain("Evidence for this match (2)");
    // The other search keeps its full reason under Also matched in.
    expect(match).toContain("A 2022 city record lists a flow wrapper and bread slicer.");
  });

  it("Add to campaign is the one filled button and carries the search the rep came from; In <campaign> opens the queue entry", () => {
    const d = withPrep({ campaigns: [{ id: "cmp_1", name: "Harbor calls (Fixture)" }] as FacilityDetail["campaigns"] });
    const out = render(d, "search:ss_snack");
    expect(out.match(/class="btn btn-primary/g)).toHaveLength(1);
    expect(slice(out, 'id="call-prep"', "</section>")).toMatch(/class="btn btn-primary[^"]*"[^>]*>(?:(?!<\/button>).)*Add to campaign/s);
    expect(out).toContain('href="/campaigns/cmp_1?f=fac_x"');
    expect(pickerSuggestedName(d, "search:ss_snack")).toBe("East Bay snack & bakery plants");
    expect(pickerSuggestedName(d, null)).toBe("Harbor Bakery (Fixture) — Alameda Point bakery");
  });

  it("an identity hold: Verify facility identity with the missing evidence, then the question; Verify first in call prep; no plant headline", () => {
    const d = withPrep(
      {
        callPrep: verifyCallPrep(),
        review: review(),
        matchReasons: [matchReason("ss_snack", { searchName: "Snack plants (Fixture)", reviewStatus: "needs_review", reviewReasons: [{ code: "directory_or_map_page", text: "A directory page." }] })],
      },
      { typeConfirmed: false, typeBasis: "identity_unresolved" },
    );
    const out = render(d);
    const banner = text(slice(out, 'aria-labelledby="review-h"', "</section>"));
    expect(banner).toMatch(/> Verify facility identity The name comes from a directory page title, not a business\. Ask: Does your team operate a bakery at 221 7th St, and what work happens there\?/);
    const prep = slice(out, 'id="call-prep"', 'aria-labelledby="match-h"');
    expect(text(prep)).toMatch(/> Call prep Held for review: verify the identity before calling\./);
    expect(prep).toContain('data-field="verify-identity"');
    // The banner asks the identity question; "Verify first" keeps the greeting and points back to it (QA finding 3).
    expect(text(slice(prep, 'data-prep="say"', 'data-prep="site"'))).toMatch(/^.*Verify first Hi, this is Sam Rep \(Fixture\) with Formic\. Then ask the identity question above\./);
    expect(prep).toContain('href="#verify-question"');
    expect(slice(out, 'aria-labelledby="review-h"', "</section>")).toContain('id="verify-question"');
    const q = verifyCallPrep().verifyQuestion!;
    expect(text(out).split(q).length - 1).toBe(1);
    expect(text(prep)).not.toContain(GUARDED_QUESTION);
    // The type is never an unqualified "Production plant · Published" under an unresolved identity.
    expect(text(prep)).toContain("Type unconfirmed (listing says production plant · identity unresolved)");
    expect(text(prep)).not.toMatch(/Production plant Published/);
    expect(out).not.toMatch(/class="btn btn-primary[^"]*"[^>]*>(?:(?!<\/button>).)*Add to campaign/s);
  });

  it("the identity sentence once: the opener drops the question only where the identity banner asks it", () => {
    const q = "Is this Example Works (Fixture) at 1 Main St?";
    expect(openerWithoutQuestion(`Hi, this is Sam Rep (Fixture) with Formic. ${q}`, q)).toBe("Hi, this is Sam Rep (Fixture) with Formic.");
    expect(openerWithoutQuestion(q, q)).toBeNull();
    expect(openerWithoutQuestion(null, q)).toBeNull();
    expect(openerWithoutQuestion("Hi there.", null)).toBe("Hi there.");
    const identity = { status: "needs_review" as const, reasons: [{ code: "directory_or_map_page", text: "A directory page." }] };
    expect(bannerAsksIdentity(identity, q)).toBe(true);
    expect(bannerAsksIdentity(identity, " ")).toBe(false);
    expect(bannerAsksIdentity({ ...identity, status: "eligible" as const }, q)).toBe(false);
    expect(bannerAsksIdentity({ status: "needs_review" as const, reasons: [{ code: "weak_evidence_only", text: "Only weak evidence." }] }, q)).toBe(false);
    // A record held for another reason keeps the full verification opener in call prep.
    const out = render(withPrep({ callPrep: verifyCallPrep(), review: review({ reasons: [{ code: "weak_evidence_only", text: "Only weak evidence." }] }) }));
    expect(text(slice(out, 'data-prep="say"', 'data-prep="site"'))).toContain(`Formic. ${verifyCallPrep().verifyQuestion}`);
    expect(out).not.toContain('href="#verify-question"');
  });

  it("only weak type evidence: Type unconfirmed (listing says … · weak evidence)", () => {
    expect(facilityTypeText({ facilityType: "production_plant", facilityTypeStatus: "published", typeConfirmed: false, typeBasis: "weak_only" })).toEqual({ text: "Type unconfirmed (listing says production plant · weak evidence)", unconfirmed: true });
    expect(facilityTypeText({ facilityType: "production_plant" })).toEqual({ text: "Production plant", unconfirmed: false });
    expect(facilityTypeText({ facilityType: "production_plant", typeConfirmed: true, typeBasis: "accepted" }).unconfirmed).toBe(false);
  });

  it("no eligible match yet: Add to campaign is not primary and says why; a rename is not proof of the work", () => {
    const d = withPrep({ matchReasons: [matchReason("ss_a", { reviewStatus: "needs_review", reviewReasons: [{ code: "weak_evidence_only", text: "Only weak evidence." }] })] });
    expect(noEligibleMatch(d.matchReasons)).toBe(true);
    expect(noEligibleMatch([])).toBe(false);
    expect(noEligibleMatch([matchReason("ss_b")])).toBe(false);
    const out = render(d);
    expect(out).not.toMatch(/class="btn btn-primary[^"]*"[^>]*>(?:(?!<\/button>).)*Add to campaign/s);
    expect(text(slice(out, 'id="call-prep"', 'aria-labelledby="match-h"'))).toContain("No eligible match yet: a source still has to show the work at this site.");
    expect(DECISION_DONE.rename).toBe("Name saved. The work at this site still needs a source before it counts as a match.");
  });

  it("overlaps: without ?from the eligible match leads; searches whose validation removed it are named apart, not counted", () => {
    const reasons = [
      matchReason("ss_removed", { searchName: "Removed in (Fixture)", reviewStatus: "unsupported" }),
      matchReason("ss_held", { searchName: "Held in (Fixture)", reviewStatus: "needs_review" }),
      matchReason("ss_ok", { searchName: "Eligible in (Fixture)", reviewStatus: "eligible" }),
    ];
    const split = splitMatchReasons(reasons, null);
    expect(split.primary?.searchId).toBe("ss_ok");
    expect(split.others.map((m) => m.searchId)).toEqual(["ss_held"]);
    expect(split.removed.map((m) => m.searchId)).toEqual(["ss_removed"]);
    expect(splitMatchReasons(reasons, "search:ss_held").primary?.searchId).toBe("ss_held");
    const match = slice(render(withPrep({ matchReasons: reasons })), 'aria-labelledby="match-h"', 'aria-labelledby="contacts-h"');
    expect(text(match)).toContain("Also matched in 1 other search");
    expect(text(match)).toContain("Removed from 1 search by validation: Removed in (Fixture)");
    expect(match).toContain('href="/research/searches/ss_removed#removed-by-validation"');
  });

  it("a do-not-contact site: the restriction leads call prep, no opener, Add to campaign secondary", () => {
    const out = render(withPrep({ callPrep: callPrepView({ opener: null, question: null, questionCaveat: null, restriction: { kind: "dnc", text: "Do not contact · Asked not to be called (Fixture)" } }) }, { dnc: true }));
    const prep = slice(out, 'id="call-prep"', 'aria-labelledby="match-h"');
    expect(text(prep)).toMatch(/> Call prep Do not contact · Asked not to be called \(Fixture\)/);
    expect(prep).not.toContain('data-prep="say"');
    expect(prep).not.toMatch(/class="btn btn-primary[^"]*"[^>]*>(?:(?!<\/button>).)*Add to campaign/s);
  });

  it("no number: Needs a number with whom to ask for", () => {
    const out = render(withPrep({ callPrep: callPrepView({ route: null, routingInstruction: null, restriction: { kind: "needs_number", text: "Needs a number" } }) }));
    expect(text(slice(out, 'data-prep="number"', 'data-prep="say"'))).toMatch(/^.*Needs a number · Ask for the production or packing manager/);
  });
});
