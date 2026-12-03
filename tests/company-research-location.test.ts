/**
 * Research the plant the rep means (the "Creative Werks — Bartlett" report): the location the rep enters steers the
 * searches, the prompt and site selection ("Matched the location you entered: …", never "batch lead"); a street the
 * rep names is matched before the city, and a page that prints that street in running text adds it as a lead site;
 * a third-party page's letterhead (a village agenda's own address) is not a company site; a page listing two plants
 * types each one. Inline pages run through the fixture search/fetch flow, reported as live Claude research, with the
 * real extraction / persistence / selection modules and temp databases. TEST DATA ONLY: no network, never ./data.
 */
import { describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { openDb, type DB } from "@/lib/db";
import { createRun } from "@/lib/batch/runs";
import { DEFAULT_TERRITORY } from "@/lib/research/territory";
import { companyQueries, executeCompanyResearch, getBriefView } from "@/lib/research/company";
import { companyTask } from "@/lib/research/prompts";
import { researchRequestInput } from "@/lib/research/queryLocation";
import { extractFacts } from "@/lib/research/extract";
import { addressNamedWithCompany, distinctAddresses, facilityTypeFor, type PageDoc } from "@/lib/research/persistResearch";
import { SearchFetchResearch } from "@/lib/research/searchFetchResearch";
import {
  ProviderError,
  type FetchedPage,
  type PageFetcher,
  type SearchHit,
  type SearchProvider,
  type WebResearchJob,
  type WebResearchOutcome,
  type WebResearchProvider,
} from "@/lib/research/types";
import type { ResearchContext } from "@/lib/research/context";
import type { CompanyResearchInput } from "@/lib/types";

const NOW = new Date("2026-12-03T18:00:00.000Z");

function tmpDb(): DB {
  return openDb(path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`));
}

interface InlinePage {
  url: string;
  title: string;
  text: string;
}

class InlineProvider implements SearchProvider {
  readonly name = "fixture" as const;
  readonly queries: string[] = [];
  constructor(private pages: InlinePage[]) {}
  async search(query: string): Promise<SearchHit[]> {
    this.queries.push(query);
    return this.pages.map((p, i) => ({ url: p.url, title: p.title, snippet: "", extraSnippets: [], pageAge: null, age: null, rank: i + 1, query }));
  }
}

class InlineFetcher implements PageFetcher {
  readonly name = "fixture" as const;
  constructor(private pages: InlinePage[]) {}
  async fetch(url: string): Promise<FetchedPage> {
    const p = this.pages.find((x) => x.url === url);
    if (!p) throw new ProviderError(`HTTP 404 for ${url}`, "bad_response", 404);
    return { url, finalUrl: url, title: p.title, text: p.text, contentType: "text/html", fetchedAt: NOW.toISOString(), publishedAt: null };
  }
}

/** The fixture search/fetch flow over inline pages, reported as live Claude research; keeps the job it was given. */
class LiveResearch implements WebResearchProvider {
  readonly name = "claude" as const;
  readonly label = "Claude web search · test";
  job: WebResearchJob | null = null;
  private inner: SearchFetchResearch;
  constructor(pages: InlinePage[]) {
    this.inner = new SearchFetchResearch(new InlineProvider(pages), new InlineFetcher(pages), "Inline test pages");
  }
  async research(job: WebResearchJob, opts?: { signal?: AbortSignal; log?: (m: string) => void }): Promise<WebResearchOutcome> {
    this.job = job;
    return { ...(await this.inner.research(job, opts)), provider: "claude", model: "test-model" };
  }
}

/* Synthetic pages shaped like the public ones in the report (invented wording; reserved .example domains). */
const HOME: InlinePage = {
  url: "https://www.creative-werks.example/",
  title: "Creative Werks | Co-packing and packaging",
  text: ["Creative Werks", "Co-packing and packaging for candy and snack brands.", "HEADQUARTERS", "1470 Brummel Avenue", "Elk Grove Village, IL 60007"].join("\n"),
};
const VISIT: InlinePage = {
  url: "https://www.creative-werks.example/visit-us",
  title: "Visit us | Creative Werks",
  text: [
    "Visit us",
    "We have two bustling plants in Illinois with our central hub in the Chicago suburbs.",
    "HEADQUARTERS",
    "1470 Brummel Avenue",
    "Elk Grove Village, IL 60007",
    "BARTLETT",
    "1350 Munger Road",
    "Bartlett, IL 60103",
  ].join("\n"),
};
/** A village board agenda: the village's own letterhead address, then an item about the company's plant. */
const AGENDA: InlinePage = {
  url: "https://village.elk-grove.example/agenda-2017-04.pdf",
  title: "Village Board Agenda",
  text: [
    "VILLAGE OF ELK GROVE VILLAGE",
    "901 Wellington Avenue, Elk Grove Village, IL 60007",
    "Village Board Agenda",
    "Consideration of a Class 6B request for Creative Werks LLC, a co-packer, at 1460 Brummel Avenue, Elk Grove Village, IL 60007.",
  ].join("\n"),
};
const JOB: InlinePage = {
  url: "https://jobs.example/postings/production-process-lead",
  title: "Production Process Lead",
  text: ["Production Process Lead", "CREATIVE WERKS LLC", "Bartlett, IL Full Time"].join("\n"),
};
const NEWS: InlinePage = {
  url: "https://news.example/business/candy-packager-expands",
  title: "Candy packager expands",
  text: ["Candy packager expands", "Creative Werks leased the building at 1350 Munger Road in Bartlett for candy packaging."].join("\n"),
};
/** The agenda again, with the Village Hall's own switchboard printed under its letterhead. */
const AGENDA_WITH_PHONE: InlinePage = {
  ...AGENDA,
  text: [
    "VILLAGE OF ELK GROVE VILLAGE",
    "901 Wellington Avenue, Elk Grove Village, IL 60007",
    "Village Hall: (847) 555-0100",
    "Village Board Agenda",
    "Consideration of a Class 6B request for Creative Werks LLC, a co-packer, at 1460 Brummel Avenue, Elk Grove Village, IL 60007.",
  ].join("\n"),
};
/**
 * The agenda with a named petitioner printed a few lines below the Village Hall's number: the person is the plant's
 * (nearest 1460 Brummel), the switchboard is the letterhead's, and it is within a person's reach (220 characters).
 */
const AGENDA_WITH_CONTACT: InlinePage = {
  ...AGENDA,
  text: [
    "VILLAGE OF ELK GROVE VILLAGE",
    "901 Wellington Avenue, Elk Grove Village, IL 60007",
    "Village Hall: (847) 555-0100",
    "Village Board Agenda",
    "Consideration of a Class 6B request for Creative Werks LLC, a co-packer, at 1460 Brummel Avenue, Elk Grove Village, IL 60007.",
    "Petitioner: Dana Ruiz, Plant Manager",
    "Direct: (630) 555-0142",
  ].join("\n"),
};
const AGENDA_FILLER =
  "The board will also review the annual budget, the parks plan and the snow removal contract for the coming season, and it will hear comments from residents. ";
/**
 * The agenda with a contact printed too far from any address to be a site's (company-level), yet within a person's
 * reach of the Village Hall's number, which is printed (in the letterhead's paragraph) within an address's reach of
 * the letterhead.
 */
const AGENDA_WITH_FAR_CONTACT: InlinePage = {
  ...AGENDA,
  text: [
    "VILLAGE OF ELK GROVE VILLAGE",
    "901 Wellington Avenue, Elk Grove Village, IL 60007",
    AGENDA_FILLER + AGENDA_FILLER.slice(0, 200),
    "Village Hall: (847) 555-0100",
    AGENDA_FILLER.trim(),
    "Questions about item 4: Dana Ruiz, Plant Manager",
    AGENDA_FILLER.repeat(4).trim(),
    "Item 4. Consideration of a Class 6B request for Creative Werks LLC, a co-packer, at 1460 Brummel Avenue, Elk Grove Village, IL 60007.",
  ].join("\n"),
};
/** The agenda with the village's letterhead as a footer below the company's item (the item states the plant's address). */
const AGENDA_WITH_FOOTER: InlinePage = {
  ...AGENDA,
  text: [
    "Village Board Agenda",
    "Consideration of a Class 6B request for Creative Werks LLC, a co-packer, at 1460 Brummel Avenue, Elk Grove Village, IL 60007.",
    "Village of Elk Grove Village · 901 Wellington Avenue, Elk Grove Village, IL 60007 · (847) 555-0100",
  ].join("\n"),
};
/** A co-packer directory: Creative Werks is the first entry, two other companies follow with their own addresses. */
const DIRECTORY: InlinePage = {
  url: "https://directory.example/co-packers/illinois",
  title: "Co-packers in Illinois",
  text: [
    "Co-packers in Illinois",
    "Creative Werks LLC",
    "1350 Munger Rd",
    "Bartlett, IL 60103",
    "Sweet Pack Co",
    "200 Stearns Rd",
    "Bartlett, IL 60103",
    "Midwest Fillers Inc",
    "45 Lake St",
    "Elgin, IL 60120",
  ].join("\n"),
};
/** The agenda with a company statement in its own paragraph below the letterhead (a blank line between them). */
const AGENDA_WITH_COMPANY_PARAGRAPH: InlinePage = {
  ...AGENDA,
  text: [
    "VILLAGE OF ELK GROVE VILLAGE",
    "901 Wellington Avenue, Elk Grove Village, IL 60007",
    "",
    "Creative Werks LLC answers questions about its request at (630) 555-0177.",
    AGENDA_FILLER.trim(),
    "Consideration of a Class 6B request for Creative Werks LLC, a co-packer, at 1460 Brummel Avenue, Elk Grove Village, IL 60007.",
  ].join("\n"),
};
/** A news story: the paper's masthead, then a paragraph that names the company in the sentence before the address. */
const NEWS_STORY: InlinePage = {
  url: "https://news.example/business/candy-packager-adds-plant",
  title: "Candy packager adds a plant",
  text: [
    "Daily Example",
    "100 Press Plaza, Springfield, IL 62701",
    "",
    "Creative Werks is adding a second plant. The new facility at 1350 Munger Road, Bartlett, IL 60103 will package candy and snacks.",
  ].join("\n"),
};
/** The company's plants listed on its parent's site (a domain unlike its name), under a title that names it. */
const PARENT_PAGE: InlinePage = {
  url: "https://www.sweet-holdings.example/brands/cw",
  title: "Creative Werks | Sweet Holdings",
  text: [
    "Sweet Holdings Inc.",
    "200 Corporate Drive, Chicago, IL 60601",
    "",
    "Creative Werks",
    "Our co-packing plants",
    "Elk Grove Village",
    "1470 Brummel Avenue",
    "Elk Grove Village, IL 60007",
    "",
    "",
    "Bartlett",
    "1350 Munger Road",
    "Bartlett, IL 60103",
  ].join("\n"),
};

function ctx(runId: string, research: WebResearchProvider): ResearchContext {
  return { runId, research, geocoder: null, territory: DEFAULT_TERRITORY, now: NOW, log: () => {} };
}

async function research(db: DB, input: CompanyResearchInput, pages: InlinePage[]) {
  const runId = createRun(db, { kind: "company_research", label: `Research: ${input.query}`, input });
  const provider = new LiveResearch(pages);
  const res = await executeCompanyResearch(db, input, ctx(runId, provider));
  return { runId, res, job: provider.job! };
}

/** The input POST /api/research builds for the name and location fields. */
const repInput = (query: string, location?: string) => researchRequestInput(query, location)!.input;

const facilities = (db: DB) =>
  db.prepare(`SELECT id, name, address_line, city, facility_type FROM facilities ORDER BY address_line`).all() as {
    id: string;
    name: string;
    address_line: string | null;
    city: string | null;
    facility_type: string;
  }[];

describe("a third-party page's letterhead is not a company site", () => {
  it("the village agenda's own address (901 Wellington) is no candidate; the plant the agenda names (1460 Brummel) is, as a co-packer", async () => {
    const db = tmpDb();
    const { res } = await research(db, repInput("Creative Werks"), [HOME, AGENDA]);
    const rows = facilities(db);
    expect(rows.map((r) => r.address_line)).not.toContain("901 Wellington Avenue");
    const brummel = rows.find((r) => r.address_line === "1460 Brummel Avenue");
    expect(brummel?.facility_type).toBe("co_packer");
    const brief = getBriefView(db, res.briefId!)!;
    expect(brief.candidates.map((c) => c.addressLine).sort()).toEqual(["1460 Brummel Avenue", "1470 Brummel Avenue"]);
  });

  it("addressNamedWithCompany: the address's own sentence, or a listing whose heading names the company — never a letterhead", () => {
    const check = (text: string, line: string, title: string | null = null) => {
      const facts = extractFacts({ url: "https://directory.example/x", title, text });
      const a = facts.addresses.find((x) => x.line === line)!;
      expect(a, line).toBeTruthy();
      return addressNamedWithCompany({ text, title }, a, ["Creative Werks"]);
    };
    expect(check(AGENDA.text, "901 Wellington Avenue")).toBe(false);
    expect(check(AGENDA.text, "1460 Brummel Avenue")).toBe(true);
    expect(check(AGENDA.text, "901 Wellington Avenue", AGENDA.title)).toBe(false);
    expect(check("Co-packers in Illinois\nCreative Werks LLC\n1350 Munger Rd\nBartlett, IL 60103", "1350 Munger Rd")).toBe(true);
    expect(check("Creative Werks LLC\nAddress: 1350 Munger Rd, Bartlett, IL 60103", "1350 Munger Rd")).toBe(true);
    expect(check("Other Foods Inc\n200 Main St, Bartlett, IL 60103\nAlso in town: Creative Werks.", "200 Main St")).toBe(false);
  });

  it("addressNamedWithCompany keeps a third party's statement of the company's plant: the sentence before, a long label, a profile heading lines above", () => {
    const check = (text: string, line: string, title: string | null = null) => {
      const facts = extractFacts({ url: "https://directory.example/x", title, text });
      const a = facts.addresses.find((x) => x.line === line)!;
      expect(a, line).toBeTruthy();
      return addressNamedWithCompany({ text, title }, a, ["Creative Werks"]);
    };
    // A news paragraph names the company in the sentence before the address; the paper's masthead stays out.
    expect(check(NEWS_STORY.text, "1350 Munger Road", NEWS_STORY.title)).toBe(true);
    expect(check(NEWS_STORY.text, "100 Press Plaza", NEWS_STORY.title)).toBe(false);
    // A label longer than a field name on the address's own line.
    expect(check("Creative Werks LLC\nOur Bartlett facility is located at 1350 Munger Rd, Bartlett, IL 60103", "1350 Munger Rd")).toBe(true);
    // A directory profile: the name heads the entry, fields and blank lines between it and the address.
    const profile = ["Co-packer directory", "", "Creative Werks LLC", "", "Contract packaging", "", "Candy, snacks and confectionery", "", "Address:", "1350 Munger Rd", "Bartlett, IL 60103"].join("\n");
    expect(check(profile, "1350 Munger Rd")).toBe(true);
    // A page titled for the company on another domain: every plant after the company is first named; not the masthead.
    expect(check(PARENT_PAGE.text, "1350 Munger Road", PARENT_PAGE.title)).toBe(true);
    expect(check(PARENT_PAGE.text, "1470 Brummel Avenue", PARENT_PAGE.title)).toBe(true);
    expect(check(PARENT_PAGE.text, "200 Corporate Drive", PARENT_PAGE.title)).toBe(false);
    // Without the title naming the company, the Bartlett plant far below the name is not tied to it.
    expect(check(PARENT_PAGE.text, "1350 Munger Road", "Brands | Sweet Holdings")).toBe(false);
    // A job posting titled for the company states the site under "Location:" before the text names the company.
    const job = ["# Production Lead", "", "Operations Bartlett, Illinois", "", "Location: 1350 Munger Rd, Bartlett, IL 60103", "", "Creative Werks packs candy for brands."].join("\n");
    expect(check(job, "1350 Munger Rd", "Creative Werks is hiring a Production Lead")).toBe(true);
    expect(check(job, "1350 Munger Rd", "Production Lead | Job board")).toBe(false);
  });

  it("facts printed with the letterhead stay with it: the Village Hall's switchboard is no route of the plant, nor a company line", async () => {
    const db = tmpDb();
    await research(db, repInput("Creative Werks"), [HOME, AGENDA_WITH_PHONE]);
    const rows = facilities(db);
    expect(rows.map((r) => r.address_line)).not.toContain("901 Wellington Avenue");
    const brummel = rows.find((r) => r.address_line === "1460 Brummel Avenue")!;
    expect(brummel.facility_type).toBe("co_packer");
    const routes = db
      .prepare(`SELECT p.e164 FROM contact_routes r JOIN phone_numbers p ON p.id = r.phone_id WHERE r.facility_id = ?`)
      .all(brummel.id) as { e164: string }[];
    expect(routes.map((r) => r.e164)).not.toContain("+18475550100");
    expect(db.prepare(`SELECT COUNT(*) AS n FROM phone_numbers WHERE e164 = ?`).get("+18475550100")).toEqual({ n: 0 });
  });

  it("a person's route is only a number whose own address agrees: the letterhead's switchboard near the plant's contact is not theirs", async () => {
    const db = tmpDb();
    await research(db, repInput("Creative Werks"), [HOME, AGENDA_WITH_CONTACT]);
    const brummel = facilities(db).find((r) => r.address_line === "1460 Brummel Avenue")!;
    expect(brummel).toBeTruthy();
    const routes = db
      .prepare(
        `SELECT p.e164, c.full_name FROM contact_routes r JOIN phone_numbers p ON p.id = r.phone_id LEFT JOIN contacts c ON c.id = r.contact_id
         WHERE r.facility_id = ?`,
      )
      .all(brummel.id) as { e164: string; full_name: string | null }[];
    expect(routes.map((r) => r.e164)).not.toContain("+18475550100");
    expect(db.prepare(`SELECT COUNT(*) AS n FROM phone_numbers WHERE e164 = ?`).get("+18475550100")).toEqual({ n: 0 });
    // The number printed with the contact next to the plant's address is still the contact's route at the plant.
    expect(routes).toContainEqual({ e164: "+16305550142", full_name: "Dana Ruiz" });
  });

  it("on the company's own page listing two plants, a contact keeps the number printed with them even when it sits nearer the next plant", async () => {
    const db = tmpDb();
    const visitWithContact: InlinePage = {
      ...VISIT,
      text: [
        "Visit us",
        "HEADQUARTERS",
        "1470 Brummel Avenue",
        "Elk Grove Village, IL 60007",
        "Plant contact: Pat Roe, Operations Manager",
        "Direct: (847) 555-0111",
        "BARTLETT",
        "1350 Munger Road",
        "Bartlett, IL 60103",
      ].join("\n"),
    };
    await research(db, repInput("Creative Werks"), [HOME, visitWithContact]);
    const byLine = new Map(facilities(db).map((r) => [r.address_line, r]));
    const routesAt = (id: string) =>
      db
        .prepare(
          `SELECT p.e164, c.full_name FROM contact_routes r JOIN phone_numbers p ON p.id = r.phone_id LEFT JOIN contacts c ON c.id = r.contact_id
           WHERE r.facility_id = ?`,
        )
        .all(id) as { e164: string; full_name: string | null }[];
    expect(routesAt(byLine.get("1470 Brummel Avenue")!.id)).toContainEqual({ e164: "+18475550111", full_name: "Pat Roe" });
    expect(routesAt(byLine.get("1350 Munger Road")!.id).map((r) => r.e164)).not.toContain("+18475550111");
  });

  it("a letterhead printed with blank lines between its lines still keeps its switchboard out of the company's numbers", async () => {
    const db = tmpDb();
    const doubleSpaced: InlinePage = {
      ...AGENDA,
      text: [
        "VILLAGE OF ELK GROVE VILLAGE",
        "",
        "901 Wellington Avenue, Elk Grove Village, IL 60007",
        "",
        "Village Hall: (847) 555-0100",
        "",
        "Village Board Agenda",
        "",
        "Consideration of a Class 6B request for Creative Werks LLC, a co-packer, at 1460 Brummel Avenue, Elk Grove Village, IL 60007.",
      ].join("\n"),
    };
    await research(db, repInput("Creative Werks"), [HOME, doubleSpaced]);
    expect(facilities(db).map((r) => r.address_line)).not.toContain("901 Wellington Avenue");
    expect(db.prepare(`SELECT COUNT(*) AS n FROM phone_numbers WHERE e164 = ?`).get("+18475550100")).toEqual({ n: 0 });
  });

  it("a letterhead email printed within reach of the plant's contact is not the contact's", async () => {
    const db = tmpDb();
    const withEmail: InlinePage = {
      ...AGENDA,
      text: [
        "VILLAGE OF ELK GROVE VILLAGE",
        "901 Wellington Avenue, Elk Grove Village, IL 60007",
        "clerk@village.elk-grove.example",
        "Village Board Agenda",
        "Consideration of a Class 6B request for Creative Werks LLC, a co-packer, at 1460 Brummel Avenue, Elk Grove Village, IL 60007.",
        "Petitioner: Dana Ruiz, Plant Manager",
        "Direct: (630) 555-0142",
      ].join("\n"),
    };
    await research(db, repInput("Creative Werks"), [HOME, withEmail]);
    expect(db.prepare(`SELECT COUNT(*) AS n FROM contact_routes WHERE email = ?`).get("clerk@village.elk-grove.example")).toEqual({ n: 0 });
    expect(db.prepare(`SELECT COUNT(*) AS n FROM contacts WHERE full_name = 'Dana Ruiz'`).get()).toEqual({ n: 1 });
  });

  it("a company-level contact never takes a number printed with the letterhead", async () => {
    const db = tmpDb();
    await research(db, repInput("Creative Werks"), [HOME, AGENDA_WITH_FAR_CONTACT]);
    // The contact is company-level (no site), so the company-level pairing is what is exercised.
    expect(db.prepare(`SELECT facility_id FROM contacts WHERE full_name = 'Dana Ruiz'`).get()).toEqual({ facility_id: null });
    expect(db.prepare(`SELECT COUNT(*) AS n FROM phone_numbers WHERE e164 = ?`).get("+18475550100")).toEqual({ n: 0 });
  });

  it("a footer letterhead below the company's item is not a site, and its number is no route", async () => {
    const db = tmpDb();
    await research(db, repInput("Creative Werks"), [HOME, AGENDA_WITH_FOOTER]);
    const rows = facilities(db);
    expect(rows.map((r) => r.address_line)).toContain("1460 Brummel Avenue");
    expect(rows.map((r) => r.address_line)).not.toContain("901 Wellington Avenue");
    expect(db.prepare(`SELECT COUNT(*) AS n FROM phone_numbers WHERE e164 = ?`).get("+18475550100")).toEqual({ n: 0 });
  });

  it("a directory listing: the entries after the company's are other companies' addresses, never its sites", async () => {
    const db = tmpDb();
    await research(db, repInput("Creative Werks"), [HOME, DIRECTORY]);
    const lines = facilities(db).map((r) => r.address_line);
    expect(lines).toContain("1350 Munger Rd");
    expect(lines).not.toContain("200 Stearns Rd");
    expect(lines).not.toContain("45 Lake St");
  });

  it("addressNamedWithCompany: the company must be the nearest thing named before the address (no other address between)", () => {
    const check = (page: InlinePage, line: string) => {
      const facts = extractFacts({ url: page.url, title: page.title, text: page.text });
      const a = facts.addresses.find((x) => x.line === line)!;
      expect(a, line).toBeTruthy();
      return addressNamedWithCompany({ text: page.text, title: page.title }, a, ["Creative Werks"]);
    };
    expect(check(DIRECTORY, "1350 Munger Rd")).toBe(true);
    expect(check(DIRECTORY, "200 Stearns Rd")).toBe(false);
    expect(check(DIRECTORY, "45 Lake St")).toBe(false);
    expect(check(AGENDA_WITH_FOOTER, "1460 Brummel Avenue")).toBe(true);
    expect(check(AGENDA_WITH_FOOTER, "901 Wellington Avenue")).toBe(false);
    // Entries as sentences on one line: the previous entry's address is printed on this address's own line.
    const oneLine: InlinePage = {
      url: "https://directory.example/one-line",
      title: "Co-packers",
      text: "Co-packers: Creative Werks LLC, 1350 Munger Rd, Bartlett, IL 60103. Sweet Pack Co, 200 Stearns Rd, Bartlett, IL 60103.",
    };
    expect(check(oneLine, "1350 Munger Rd")).toBe(true);
    expect(check(oneLine, "200 Stearns Rd")).toBe(false);
  });

  it("a fact in another paragraph than the letterhead is a company statement, not dropped with the letterhead", async () => {
    const db = tmpDb();
    await research(db, repInput("Creative Werks"), [HOME, AGENDA_WITH_COMPANY_PARAGRAPH]);
    expect(facilities(db).map((r) => r.address_line)).not.toContain("901 Wellington Avenue");
    const org = db.prepare(`SELECT id FROM organizations WHERE name = 'Creative Werks'`).get() as { id: string };
    expect(db.prepare(`SELECT facility_id, org_id FROM phone_numbers WHERE e164 = ?`).get("+16305550177")).toEqual({ facility_id: null, org_id: org.id });
  });

  it("a news story that names the company in the sentence before the address adds that plant; its masthead does not", async () => {
    const db = tmpDb();
    const { res } = await research(db, repInput("Creative Werks"), [HOME, NEWS_STORY]);
    const brief = getBriefView(db, res.briefId!)!;
    expect(brief.candidates.map((c) => c.addressLine).sort()).toEqual(["1350 Munger Road", "1470 Brummel Avenue"]);
    expect(facilities(db).map((r) => r.address_line)).not.toContain("100 Press Plaza");
  });

  it("a page about the company on its parent's domain lists both plants; the parent's own address is no plant", async () => {
    const db = tmpDb();
    const { res } = await research(db, repInput("Creative Werks"), [PARENT_PAGE]);
    const brief = getBriefView(db, res.briefId!)!;
    expect(brief.candidates.map((c) => c.addressLine).sort()).toEqual(["1350 Munger Road", "1470 Brummel Avenue"]);
    expect(facilities(db).map((r) => r.address_line)).not.toContain("200 Corporate Drive");
  });
});

describe("the location the rep enters picks the plant", () => {
  it("a street address selects that plant, says so, and adds place- and street-qualified searches", async () => {
    const db = tmpDb();
    const { res, job } = await research(db, repInput("Creative Werks", "1350 Munger Rd, Bartlett, IL"), [HOME, VISIT]);
    expect(job.queries).toEqual([...companyQueries("Creative Werks"), "Creative Werks Bartlett IL", "Creative Werks 1350 Munger Rd Bartlett"]);
    expect(job.task).toContain("Leads to verify, not assume: the facility at 1350 Munger Rd, Bartlett, IL.");
    expect(res.status).toBe("succeeded");
    expect(res.statusReason).toContain("Matched the location you entered: 1350 Munger Rd, Bartlett, IL.");
    expect(res.statusReason).not.toMatch(/batch lead/);
    const brief = getBriefView(db, res.briefId!)!;
    expect(brief.status).toBe("ready");
    const chosen = facilities(db).find((f) => f.id === brief.facilityId)!;
    expect(chosen.address_line).toBe("1350 Munger Road");
    expect(chosen.city).toBe("Bartlett");
  });

  it("the street wins over the city when two sites share the city", async () => {
    const db = tmpDb();
    const twoInTown: InlinePage = {
      ...VISIT,
      text: [VISIT.text, "BARTLETT WAREHOUSE", "200 Stearns Road", "Bartlett, IL 60103"].join("\n"),
    };
    const { res } = await research(db, repInput("Creative Werks", "1350 Munger Road, Bartlett, IL 60103"), [twoInTown]);
    const brief = getBriefView(db, res.briefId!)!;
    expect(facilities(db).find((f) => f.id === brief.facilityId)?.address_line).toBe("1350 Munger Road");
  });

  it("a city the rep enters selects the site there", async () => {
    const db = tmpDb();
    const { res } = await research(db, repInput("Creative Werks, Bartlett, IL"), [HOME, VISIT]);
    expect(res.status).toBe("succeeded");
    expect(res.statusReason).toContain("Matched the location you entered: Bartlett, IL.");
    // The split name field researched the company, not an organization named after the place.
    const orgs = (db.prepare(`SELECT name FROM organizations`).all() as { name: string }[]).map((o) => o.name);
    expect(orgs).toContain("Creative Werks");
    expect(orgs.some((n) => /Bartlett/.test(n))).toBe(false);
  });

  it("a city-only mention (a job posting) becomes the lead site for the rep's city", async () => {
    const db = tmpDb();
    const { res } = await research(db, repInput("Creative Werks", "Bartlett, IL"), [HOME, JOB]);
    expect(res.status).toBe("succeeded");
    expect(res.statusReason).toContain("Matched the location you entered: Bartlett, IL.");
    const chosen = facilities(db).find((f) => f.id === getBriefView(db, res.briefId!)!.facilityId)!;
    expect(chosen).toMatchObject({ city: "Bartlett", address_line: null, facility_type: "unconfirmed" });
  });

  it("a page that prints the rep's street in running text adds it as a lead site with the street it prints", async () => {
    const db = tmpDb();
    const { res } = await research(db, repInput("Creative Werks", "1350 Munger Rd, Bartlett, IL"), [HOME, NEWS]);
    expect(res.status).toBe("succeeded");
    expect(res.statusReason).toContain("Matched the location you entered: 1350 Munger Rd, Bartlett, IL.");
    const brief = getBriefView(db, res.briefId!)!;
    const chosen = facilities(db).find((f) => f.id === brief.facilityId)!;
    expect(chosen).toMatchObject({ address_line: "1350 Munger Road", city: "Bartlett", facility_type: "unconfirmed" });
    const ev = db.prepare(`SELECT quote, status FROM evidence WHERE subject_id = ? AND field = 'address'`).get(chosen.id) as { quote: string; status: string };
    expect(ev.quote).toContain("1350 Munger Road in Bartlett");
  });

  it("a location that matches no site found says so, and the rep still picks", async () => {
    const db = tmpDb();
    const { res } = await research(db, repInput("Creative Werks", "Springfield, IL"), [HOME, VISIT]);
    expect(res.status).toBe("needs_selection");
    expect(res.statusReason).toContain("No site found at the location you entered (Springfield, IL). 2 sites match — select the plant to brief.");
  });

  it("without a location the research runs exactly as before (name-only queries, the rep picks)", async () => {
    const db = tmpDb();
    const { res, job } = await research(db, repInput("Creative Werks"), [HOME, VISIT]);
    expect(job.queries).toEqual(companyQueries("Creative Werks"));
    expect(job.task).not.toContain("Leads to verify");
    expect(res.status).toBe("needs_selection");
    expect(res.statusReason).toContain("2 sites match");
    expect(res.statusReason).not.toContain("location you entered");
  });
});

describe("coverage: the prompt and the planned searches ask for every location", () => {
  it("companyTask asks for every operating site and the company's own locations pages", () => {
    const task = companyTask({ name: "Creative Werks" });
    expect(task).toContain("List every operating site the company publishes");
    expect(task).toMatch(/locations, visit-us, contact and about pages/);
    // A batch lead keeps its city wording; the rep's street is named when given.
    expect(companyTask({ name: "Mary's Gone Crackers", expectedCity: "Reno", expectedState: "NV" })).toContain("Leads to verify, not assume: a facility in Reno, NV.");
    expect(companyTask({ name: "Creative Werks", expectedCity: "Bartlett", expectedState: "IL", expectedStreet: "1350 Munger Rd", expectedZip: "60103" })).toContain(
      "the facility at 1350 Munger Rd, Bartlett, IL 60103",
    );
  });

  it("companyQueries includes a locations query and stays within the 8-search budget with three extra queries", () => {
    const q = companyQueries("Creative Werks");
    expect(q).toContain("Creative Werks locations plants address");
    expect(companyQueries("Acme", ["a", "b", "c"])).toHaveLength(8);
  });
});

describe("a page that lists two plants types each one", () => {
  it("each address takes the facility type printed next to it", () => {
    const text = ["Elk Grove Village plant", "1470 Brummel Avenue", "Elk Grove Village, IL 60007", "", "", "Bartlett warehouse", "1350 Munger Rd", "Bartlett, IL 60103"].join("\n");
    const facts = extractFacts({ url: "https://www.creative-werks.example/locations", title: "Locations", text });
    const doc = { url: "u", sourceId: "s", title: "Locations", text, domain: "creative-werks.example", observedAt: "", retrievedAt: null, kind: "page", facts } as PageDoc;
    const addrs = distinctAddresses(facts);
    const typeOf = (line: string) => facilityTypeFor(doc, addrs.find((a) => a.line === line)!, addrs)?.type ?? null;
    expect(typeOf("1470 Brummel Avenue")).toBe("production_plant");
    expect(typeOf("1350 Munger Rd")).toBe("distribution_center");

    const twoPlants = text.replace("Bartlett warehouse", "Bartlett plant");
    const f2 = extractFacts({ url: "u", title: null, text: twoPlants });
    const d2 = { ...doc, text: twoPlants, facts: f2 } as PageDoc;
    const a2 = distinctAddresses(f2);
    expect(a2.map((a) => facilityTypeFor(d2, a, a2)?.type)).toEqual(["production_plant", "production_plant"]);
  });
});
