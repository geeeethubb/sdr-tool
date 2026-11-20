/**
 * Facility record: pure view model (route origin and reclassification, next action, review decisions, where the rep
 * came from, contact name status) and the rendered page (header status in words, review banner with the rep's
 * actions, call prep first, the match context of the search the rep came from first, grouped evidence, no score).
 */
import { describe, expect, it } from "vitest";
import type { FacilityDetail } from "@/lib/api-types";
import {
  allEvidence,
  backHref,
  backLabel,
  contactNameActions,
  contactNameLabel,
  contactRecommendable,
  evidenceUsage,
  facilityNextAction,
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
import { NOW, contact, ev, facilityDetail, matchReason, route, src } from "./ui-brief-render-fixtures";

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

  it("header states territory zone, CRM status and lead status in words", () => {
    const head = text(slice(html, "<header", "</header>"));
    expect(head).toContain("Harbor Bakery (Fixture) — Alameda Point bakery");
    expect(head).toContain("In territory · Alameda Point");
    expect(head).toContain("CRM status unknown");
    expect(head).toContain("New lead");
    expect(head).not.toContain("Do not contact");
    expect(head).not.toContain("Needs review");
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

  it("route: number, type and origin, the original type when re-typed, what the route is for, its dates", () => {
    const r = text(slice(html, 'data-prep="route"', 'data-prep="next"'));
    expect(r).toContain("(510) 555-0142");
    expect(r).toContain("Company line Published Company number (site footer)");
    expect(r).toContain("Was labeled Facility switchboard; the number is printed in the site footer with no site address");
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
    expect(site).toContain("city.fixture.example · Dated Sep 20, 2022 · Retrieved Nov 18, 2026");
    expect(site).toContain("Production plant");
    expect(site).not.toContain("In territory");
    expect(text(html).match(/In territory · Alameda Point/g)).toHaveLength(2); // header + Territory basis disclosure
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
    expect(match).toContain('role="group" aria-label="Unconfirmed"');
    expect(t).toContain("Evidence for this match (2)");
    // Without ?from the saved order holds.
    const plain = text(slice(render(facilityDetail()), 'aria-labelledby="match-h"', 'aria-labelledby="contacts-h"'));
    expect(plain.indexOf("Saved East Bay public records")).toBeLessThan(plain.indexOf("Also matched in 1 other search"));
  });

  it("historical equipment carries its year and kind; evidence is grouped by source, each excerpt once, with the searches that use it", () => {
    const evidence = slice(html, 'aria-labelledby="evidence-h"');
    const grouped = evidence.slice(0, evidence.indexOf("Every evidence row"));
    const t = text(grouped);
    // Two pages: the bakery's contact page and the city record (address, equipment list).
    expect(text(html)).toContain("Evidence (2 sources)");
    expect(grouped.match(/<h3 /g)).toHaveLength(2);
    // The city record is one source group: its title, domain and dates once, then its two excerpts.
    expect(t).toContain("City business assistance agreement (Fixture) (opens in new tab) · city.fixture.example · Documented in 2022 · Retrieved Nov 18, 2026 · 2 excerpts");
    expect(t.match(/City business assistance agreement/g)).toHaveLength(1);
    expect(t.match(/Equipment: flow wrapper, bread slicer/g)).toHaveLength(1);
    expect(t).toMatch(/Equipment: flow wrapper Published Historical \(2022\)/);
    expect(t).toMatch(/Work step: slicing Published Historical \(2022\)/);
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
    const c = text(slice(html, 'aria-labelledby="contacts-h"', "<details"));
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
    expect(t).toContain("Needs review");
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
