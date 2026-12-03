/**
 * The brief's site picker ("Pick a site") when several candidates share a name — research names every site of one
 * company in one city "<Operator> — <City> site", so the report's three Elk Grove Village candidates read alike. Each
 * title now carries the street, every "Use this site" button has its own accessible name with the address (still
 * starting "Use", as the workflow guide's control says), the buttons stay secondary, and "Not one of these?" opens
 * Research a company for the same company, focused on the plant location field. Server-rendered markup and pure
 * label helpers; invented TEST DATA only.
 */
import { describe, expect, it } from "vitest";
import type { FacilityCard } from "@/lib/api-types";
import { NOT_ONE_OF_THESE, RESEARCH_THE_PLANT } from "@/lib/client/vocabulary";
import { candidateTitles, researchPlantHref, siteButtonLabel } from "@/components/research/siteChoice";
import { tsxRenderer } from "./workflow-render-tsx";

function card(over: Partial<FacilityCard> & Pick<FacilityCard, "id">): FacilityCard {
  return {
    name: "Harbor Packers (Fixture) — Elk Grove Village site",
    operatorName: "Harbor Packers (Fixture)",
    brandName: null,
    addressLine: null,
    city: "Elk Grove Village",
    state: "IL",
    zip: "60007",
    facilityType: "unconfirmed",
    territoryStatus: "outside",
    provenance: "live",
    isDemo: false,
    crmStatus: "unknown",
    accountOwner: null,
    dnc: false,
    leadStatus: "new",
    bestPhone: null,
    callable: false,
    ...over,
  } as FacilityCard;
}

const SAME_CITY: FacilityCard[] = [
  card({ id: "fac_a", addressLine: "1470 Brummel Avenue", facilityType: "production_plant" }),
  card({ id: "fac_b", addressLine: "1460 Brummel Ave" }),
  card({ id: "fac_c", addressLine: "901 Wellington Avenue", facilityType: "co_packer" }),
];

describe("site picker labels", () => {
  it("a name shared by several candidates takes the street into the title; a unique name stays as it is", () => {
    const titles = candidateTitles([...SAME_CITY, card({ id: "fac_d", name: "Harbor Packers (Fixture) — Bartlett site", city: "Bartlett", addressLine: "1350 Munger Rd" })]);
    expect(titles.get("fac_a")).toBe("Harbor Packers (Fixture) — Elk Grove Village site · 1470 Brummel Avenue");
    expect(titles.get("fac_b")).toBe("Harbor Packers (Fixture) — Elk Grove Village site · 1460 Brummel Ave");
    expect(titles.get("fac_d")).toBe("Harbor Packers (Fixture) — Bartlett site");
    expect(new Set(titles.values()).size).toBe(4);
  });

  it("a shared name without a street says so, and a title still shared gets a number", () => {
    const titles = candidateTitles([card({ id: "x1" }), card({ id: "x2", addressLine: "10 Main St" }), card({ id: "x3", addressLine: "10 Main St" })]);
    expect(titles.get("x1")).toBe("Harbor Packers (Fixture) — Elk Grove Village site · street address unknown");
    expect(titles.get("x2")).toBe("Harbor Packers (Fixture) — Elk Grove Village site · 10 Main St (1)");
    expect(titles.get("x3")).toBe("Harbor Packers (Fixture) — Elk Grove Village site · 10 Main St (2)");
  });

  it("the button's accessible name starts with its visible words and carries the address once", () => {
    const titles = candidateTitles(SAME_CITY);
    expect(siteButtonLabel(titles.get("fac_a")!, SAME_CITY[0])).toBe(
      "Use this site: Harbor Packers (Fixture) — Elk Grove Village site · 1470 Brummel Avenue, Elk Grove Village, IL",
    );
    const solo = card({ id: "solo", name: "Harbor Packers (Fixture) — Bartlett site", city: "Bartlett", addressLine: "1350 Munger Rd" });
    expect(siteButtonLabel(solo.name, solo)).toBe("Use this site: Harbor Packers (Fixture) — Bartlett site, 1350 Munger Rd, Bartlett, IL");
  });

  it("Not one of these? links to Research a company for the same company, landing on the location field", () => {
    expect(researchPlantHref("Harbor Packers & Co (Fixture)")).toBe("/research?company=Harbor%20Packers%20%26%20Co%20(Fixture)#research-company");
    expect(researchPlantHref("  ")).toBe("/research#research-company");
    expect(researchPlantHref(null)).toBe("/research#research-company");
  });
});

describe("SitePicker (BriefView.tsx)", () => {
  const render = (props: Record<string, unknown>) =>
    tsxRenderer("src/components/research/BriefView.tsx")("SitePicker", { onPick: () => {}, picking: null, ...props });

  it("renders distinguishable titles, unique accessible names with the address, secondary buttons and the way out", () => {
    const html = render({ candidates: SAME_CITY, company: "Harbor Packers (Fixture)" });
    for (const street of ["1470 Brummel Avenue", "1460 Brummel Ave", "901 Wellington Avenue"]) {
      expect(html).toContain(`<div class="strong">Harbor Packers (Fixture) — Elk Grove Village site · ${street}</div>`);
    }
    const labels = [...html.matchAll(/<button[^>]*aria-label="([^"]+)"/g)].map((m) => m[1]);
    expect(labels).toHaveLength(3);
    expect(new Set(labels).size).toBe(3);
    for (const l of labels) expect(l).toMatch(/^Use this site: .*, Elk Grove Village, IL$/);
    expect(labels[2]).toContain("901 Wellington Avenue");
    // "Use this site" stays secondary: a plain .btn, never the filled primary button.
    const buttons = [...html.matchAll(/<button[^>]*class="([^"]+)"/g)].map((m) => m[1]);
    expect(buttons.every((c) => c === "btn")).toBe(true);
    expect((html.match(/>Use this site</g) ?? []).length).toBe(3);
    expect(html).toContain(NOT_ONE_OF_THESE);
    expect(html).toContain(`<a href="/research?company=Harbor%20Packers%20(Fixture)#research-company">${RESEARCH_THE_PLANT}</a>`);
  });

  it("prints each street once: a title that carries the street leaves it off the line under it", () => {
    const solo = card({ id: "fac_d", name: "Harbor Packers (Fixture) — Bartlett site", city: "Bartlett", addressLine: "1350 Munger Rd" });
    const html = render({ candidates: [...SAME_CITY, solo], company: "Harbor Packers (Fixture)" });
    const visible = html.replace(/aria-label="[^"]*"/g, "");
    for (const street of ["1470 Brummel Avenue", "1460 Brummel Ave", "901 Wellington Avenue"]) {
      expect(visible.split(street).length - 1, street).toBe(1);
    }
    expect(html.split(`<div class="small muted">Harbor Packers (Fixture) · Elk Grove Village, IL</div>`).length - 1).toBe(3);
    // A unique title has no street, so the line under it carries it.
    expect(html).toContain(`<div class="small muted">Harbor Packers (Fixture) · 1350 Munger Rd · Bartlett, IL</div>`);
  });

  it("falls back to the candidates' operator for the link when the brief names no company", () => {
    const html = render({ candidates: SAME_CITY });
    expect(html).toContain(`href="/research?company=Harbor%20Packers%20(Fixture)#research-company"`);
  });
});
