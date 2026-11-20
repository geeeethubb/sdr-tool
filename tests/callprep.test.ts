/**
 * Call-prep wording (docs/pilot/IMPLEMENTATION_PLAN.md decision 6, B5): the fit line uses the document year only,
 * routing instructions per route type in row and call form, the reception opener, and the stored next-action line
 * (never a phone number). Invented names only.
 */
import { describe, expect, it } from "vitest";
import {
  PACKING_STEPS,
  askForPhrase,
  fitLine,
  nextActionLine,
  packingCaveat,
  packingNote,
  receptionOpener,
  roleText,
  routingInstruction,
  siteNoun,
  sitePhrase,
  verifyOpener,
  type FitEvidence,
} from "@/lib/callprep";
import { PACKING_UNCONFIRMED } from "@/lib/client/vocabulary";
import type { AskFor } from "@/lib/api-types";
import type { RouteType } from "@/lib/types";

const ev = (id: string, field: string, value: string, publishedAt: string | null, over: Partial<FitEvidence> = {}): FitEvidence => ({
  id,
  field,
  value,
  acceptance: "accepted",
  status: "published",
  scope: "site",
  publishedAt,
  ...over,
});

describe("fitLine", () => {
  it("bakery-like site: steps with the document year and the packing caveat", () => {
    const fit = fitLine({
      matchKind: "workflow_comparison",
      evidence: [ev("e1", "process", "baking", "2022-09-20"), ev("e2", "process", "mixing", "2022-09-20"), ev("e3", "product", "bread", "2022-09-20")],
      unconfirmed: ["Bagging?", "Case packing?", "Manual case packing?"],
    });
    expect(fit).toEqual({
      text: "Baking and mixing documented here in 2022.",
      year: 2022,
      yearRange: null,
      scope: "site",
      evidenceIds: ["e1", "e2"],
      caveat: PACKING_UNCONFIRMED,
    });
  });

  it("never takes the year from a retrieval date: an undated source reads 'at this site'", () => {
    const fit = fitLine({ matchKind: "company_peer", evidence: [ev("e1", "process", "baking", null)] });
    expect(fit?.text).toBe("Baking documented at this site.");
    expect(fit?.year).toBeNull();
  });

  it("several document years read as a range", () => {
    const fit = fitLine({ matchKind: "company_peer", evidence: [ev("e1", "process", "roasting", "2021-03-01"), ev("e2", "work_step", "bagging", "2024-06-01")] });
    expect(fit?.text).toBe("Roasting and bagging documented here (2021–2024).");
    expect(fit?.yearRange).toEqual([2021, 2024]);
    expect(fit?.year).toBeNull();
  });

  it("product comparison says no shared work step is documented", () => {
    const fit = fitLine({ matchKind: "product_comparison", evidence: [ev("e1", "product", "crackers", "2025-01-10"), ev("e2", "process", "baking", "2025-01-10")] });
    expect(fit?.text).toBe("Crackers documented here in 2025; no shared work step documented.");
  });

  it("company-wide evidence only: stated company-wide", () => {
    const fit = fitLine({ matchKind: "company_peer", evidence: [ev("e1", "work_step", "kitting", "2023-05-01", { scope: "company" })] });
    expect(fit?.text).toBe("Kitting stated company-wide (2023).");
    expect(fit?.scope).toBe("company");
  });

  it("lists up to three terms: 'A, b and c'", () => {
    const fit = fitLine({
      matchKind: "workflow_comparison",
      evidence: ["baking", "mixing", "slicing", "flow wrapping"].map((v, i) => ev(`e${i}`, i < 2 ? "process" : "work_step", v, "2022-01-01")),
    });
    expect(fit?.text).toBe("Baking, mixing and slicing documented here in 2022.");
  });

  it("falls back to products when no step is accepted; null when nothing is accepted", () => {
    expect(fitLine({ matchKind: "company_peer", evidence: [ev("e1", "product", "coffee", "2024-01-01")] })?.text).toBe("Coffee documented here in 2024.");
    expect(fitLine({ matchKind: "company_peer", evidence: [ev("e1", "process", "baking", "2022-01-01", { acceptance: "weak" })] })).toBeNull();
    expect(fitLine({ matchKind: "company_peer", evidence: [ev("e1", "process", "baking", "2022-01-01", { acceptance: "rejected" })] })).toBeNull();
    expect(fitLine({ matchKind: "company_peer", evidence: [] })).toBeNull();
  });
});

describe("packingCaveat", () => {
  it("flags an unconfirmed packing step (or its pack format)", () => {
    expect(packingCaveat(["Bagging?"])).toBe(PACKING_UNCONFIRMED);
    expect(packingCaveat(["shipping cases"])).toBe(PACKING_UNCONFIRMED);
    expect(packingCaveat(["Manual case packing?"])).toBe(PACKING_UNCONFIRMED);
    expect(packingCaveat(["baking"])).toBeNull();
    expect(packingCaveat([])).toBeNull();
    for (const s of ["bagging", "case packing", "cartoning", "wrapping", "flow wrapping", "sealing", "kitting", "palletizing", "filling", "canning", "bottling", "labeling"]) {
      expect(PACKING_STEPS.has(s), s).toBe(true);
    }
  });
});

describe("who to ask for, and the site", () => {
  it("normalizes a role for display", () => {
    expect(roleText("Production / packing manager")).toBe("production or packing manager");
    expect(roleText("QA Manager")).toBe("QA manager");
    expect(roleText(null)).toBe("whoever oversees packing");
    // A research note in parentheses is not part of what the rep asks for (BC6).
    expect(roleText("Packaging lead (name not published)")).toBe("packaging lead");
    expect(askForPhrase({ role: "Brewery operations / packaging lead (ask for brewery operations)" })).toEqual({ text: "the brewery operations or packaging lead", kind: "role" });
  });

  it("asks for a named contact, else the role", () => {
    expect(askForPhrase({ contactName: "Dana Reyes", contactTitle: "Plant Manager" })).toEqual({ text: "Dana Reyes, Plant Manager", kind: "contact" });
    // A contact's title drops a research note too (pilot review finding 14); the stored name is kept as is.
    expect(askForPhrase({ contactName: "Shaun", contactTitle: "Wholesale tours and cuppings contact (first name only on site)" })).toEqual({
      text: "Shaun, Wholesale tours and cuppings contact",
      kind: "contact",
    });
    expect(askForPhrase({ contactName: "Dana Ruiz (Fixture)", contactTitle: "Production manager" })).toEqual({ text: "Dana Ruiz (Fixture), Production manager", kind: "contact" });
    expect(askForPhrase({ role: "Production / packing manager" })).toEqual({ text: "the production or packing manager", kind: "role" });
    expect(askForPhrase({})).toEqual({ text: "whoever oversees packing", kind: "role" });
  });

  it("names the site from type and confirmed tags", () => {
    expect(siteNoun({ facilityType: "production_plant", confirmedTags: ["baking", "bread"] })).toBe("bakery");
    expect(siteNoun({ facilityType: "production_plant", confirmedTags: ["roasting"] })).toBe("roastery");
    expect(siteNoun({ facilityType: "production_plant", confirmedTags: ["brewing"] })).toBe("brewery");
    expect(siteNoun({ facilityType: "production_plant", confirmedTags: ["chocolate"] })).toBe("chocolate factory");
    expect(siteNoun({ facilityType: "production_plant", confirmedTags: [] })).toBe("plant");
    expect(siteNoun({ facilityType: "fulfillment_center", confirmedTags: ["chocolate"] })).toBe("site");
    expect(siteNoun({})).toBe("site");
  });

  it("uses the facility-name suffix, else city + noun, else the noun — never an article", () => {
    expect(sitePhrase({ facilityName: "Harborline Bakery — Point Marina bakery", city: "Alameda", noun: "bakery" })).toBe("Point Marina bakery");
    expect(sitePhrase({ facilityName: "Harborline Bakery", city: "Alameda", noun: "bakery" })).toBe("Alameda bakery");
    expect(sitePhrase({ facilityName: null, city: null, noun: "plant" })).toBe("plant");
  });

  it("appends the noun when the suffix is only a place name; keeps a suffix that already names the site", () => {
    expect(sitePhrase({ facilityName: "Harborline Deli — Lakeport", city: "Lakeport", noun: "plant" })).toBe("Lakeport plant");
    expect(sitePhrase({ facilityName: "Harborline Deli — Lakeport, CA", city: "Lakeport", noun: "site" })).toBe("Lakeport, CA site");
    expect(sitePhrase({ facilityName: "Harborline Deli — Lakeport Plant", city: "Lakeport", noun: "bakery" })).toBe("Lakeport Plant");
    expect(sitePhrase({ facilityName: "Harborline Deli — Lakeport operation", city: "Lakeport", noun: "plant" })).toBe("Lakeport operation");
    expect(sitePhrase({ facilityName: "Harborline Roasters — Lakeport roasting plant", city: "Lakeport", noun: "roastery" })).toBe("Lakeport roasting plant");
    expect(receptionOpener("Rep", sitePhrase({ facilityName: "Harborline Deli — Lakeport", noun: "plant" }))).toContain(
      "oversees packing at the Lakeport plant.",
    );
  });
});

describe("routingInstruction", () => {
  const role: AskFor = { text: "the production or packing manager", kind: "role" };
  const person: AskFor = { text: "Dana Reyes, Plant Manager", kind: "contact" };
  const site = "Point Marina bakery";

  it.each<[RouteType, AskFor, string, string]>([
    ["company_line", role, "Company line · Ask for the production or packing manager", "Company line · Ask for the Point Marina bakery, then the production or packing manager"],
    ["corporate_office", role, "Corporate office · Ask for the production or packing manager", "Corporate office · Ask who runs the Point Marina bakery, then for the production or packing manager"],
    ["facility_switchboard", role, "Site switchboard · Ask for the production or packing manager", "Site switchboard · Ask for the production or packing manager"],
    ["direct_line", person, "Direct line · Dana Reyes, Plant Manager", "Direct line · Dana Reyes, Plant Manager"],
    ["referral", person, "Referral · Ask for Dana Reyes, Plant Manager, referred by Sam", "Referral · Ask for Dana Reyes, Plant Manager, referred by Sam"],
    ["email", role, "Email only", "Email only"],
    ["web_form", role, "Web contact form only", "Web contact form only"],
  ])("%s", (routeType, askFor, row, call) => {
    const a = { routeType, askFor, site, referrer: routeType === "referral" ? "Sam" : null };
    expect(routingInstruction(a, "row")).toBe(row);
    expect(routingInstruction(a, "call")).toBe(call);
  });

  it("without a role asks for whoever oversees packing", () => {
    expect(routingInstruction({ routeType: "company_line", askFor: null }, "row")).toBe("Company line · Ask for whoever oversees packing");
  });
});

describe("nextActionLine", () => {
  const phone = /\(\d{3}\)|\d{3}-\d{4}/;

  it("routing instruction, then the date clause", () => {
    const line = nextActionLine({
      routeType: "company_line",
      askFor: { text: "the production or packing manager", kind: "role" },
      site: "Point Marina bakery",
      dateClause: "page date unknown, retrieved Nov 18, 2026",
    });
    expect(line).toBe("Company line · Ask for the Point Marina bakery, then the production or packing manager · page date unknown, retrieved Nov 18, 2026");
    expect(line).not.toMatch(phone);
  });

  it("no date clause → no tail", () => {
    const line = nextActionLine({ routeType: "facility_switchboard", askFor: { text: "the packaging manager", kind: "role" }, dateClause: null });
    expect(line).toBe("Site switchboard · Ask for the packaging manager");
    expect(line).not.toMatch(phone);
    expect(nextActionLine({ routeType: "facility_switchboard", askFor: { text: "the packaging manager", kind: "role" }, dateClause: "dated Feb 27, 2024" })).toBe(
      "Site switchboard · Ask for the packaging manager · dated Feb 27, 2024",
    );
  });
});

describe("openers", () => {
  it("reception opener with the configured rep name", () => {
    expect(receptionOpener("Dana", "Point Marina bakery")).toBe(
      "Hi, this is Dana with Formic. I'm trying to reach whoever oversees packing at the Point Marina bakery. Are you the right person?",
    );
  });
  it("verify opener", () => {
    expect(verifyOpener("Dana", "Who operates the site at 12 Pier Rd in Alameda, and what work happens there?")).toBe(
      "Hi, this is Dana with Formic. Who operates the site at 12 Pier Rd in Alameda, and what work happens there?",
    );
  });
});

describe("packingNote (BC6: the talk track and brief caveat)", () => {
  it("an unconfirmed packing step on record keeps the caveat even when another packing step is confirmed", () => {
    // A bakery with a confirmed flow wrapper but bagging and case packing only hypotheses.
    expect(packingNote({ confirmed: ["bread", "flow wrapping"], unconfirmed: ["bagging", "case packing"] })).toBe(PACKING_UNCONFIRMED);
    expect(packingNote({ confirmed: ["bread"], unconfirmed: ["Manual case packing?"] })).toBe(PACKING_UNCONFIRMED);
  });

  it("no packing step confirmed at all → the caveat; every step on record confirmed → none", () => {
    expect(packingNote({ confirmed: ["crackers", "baking"] })).toBe(PACKING_UNCONFIRMED);
    expect(packingNote({ confirmed: ["crackers", "case packing"], unconfirmed: [] })).toBeNull();
    // A step confirmed through its pack-format partner is not "unconfirmed".
    expect(packingNote({ confirmed: ["bags", "crackers"], unconfirmed: ["bagging"] })).toBeNull();
    expect(packingNote({ confirmed: ["case packing"], unconfirmed: ["shipping cases"] })).toBeNull();
  });

  it("non-packing unconfirmed values do not raise it", () => {
    expect(packingNote({ confirmed: ["bagging"], unconfirmed: ["roasting", "slicing"] })).toBeNull();
  });
});
