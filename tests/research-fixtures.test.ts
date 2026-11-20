import { describe, expect, it } from "vitest";
import corpus from "@/lib/saved/corpus.json";
import { FIRST_BATCH } from "@/lib/batch/definitions";
import type { DiscoveryInput } from "@/lib/types";
import {
  FIXTURE_DOMAIN_SUFFIX,
  FIXTURE_EXPECTATIONS,
  FIXTURE_LABEL,
  FIXTURE_MIN_MATCHES,
  FIXTURE_NAMED_COMPANY_EXPECTATIONS,
  FIXTURE_PAGES,
  type DiscoverySlot,
} from "@/lib/research/fixtures/corpus";
import { FixtureFetcher, FixtureGeocoder, FixtureSearchProvider, getFixturePage, scoreFixturePages } from "@/lib/research/fixtureProvider";
import { extractFacts } from "@/lib/research/extract";
import { familiesOf } from "@/lib/research/taxonomy";
import { DEFAULT_TERRITORY, checkTerritory, pointInPolygon } from "@/lib/research/territory";
import { ProviderError } from "@/lib/research/types";

const search = new FixtureSearchProvider();
const fetcher = new FixtureFetcher(() => new Date("2026-11-18T12:00:00Z"));

function quotesOf(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) v.forEach((x) => quotesOf(x, out));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) k === "quote" && typeof x === "string" ? out.push(x) : quotesOf(x, out);
  return out;
}

describe("fixture corpus labeling", () => {
  it("serves only reserved *.fixture.example domains", () => {
    for (const p of FIXTURE_PAGES) expect(new URL(p.url).hostname.endsWith(FIXTURE_DOMAIN_SUFFIX), p.url).toBe(true);
    expect(FIXTURE_LABEL).toBe("Fixture corpus (offline test data)");
  });

  it("names every synthetic business with a ' (Fixture)' suffix and uses fictional 555-01xx numbers", () => {
    const synthetic = FIXTURE_PAGES.filter((p) => p.kind === "east_bay_synthetic");
    expect(synthetic).toHaveLength(9);
    for (const p of synthetic) {
      const business = p.title.split(" — ")[0];
      expect(business.endsWith(" (Fixture)"), p.title).toBe(true);
      expect(p.text).toMatch(/FIXTURE TEST DATA/);
      for (const ph of extractFacts(p).phones) expect(ph.display, p.title).toMatch(/^\(\d{3}\) 555-01\d\d$/);
    }
    for (const e of FIXTURE_EXPECTATIONS) {
      expect(e.name.endsWith("(Fixture)"), e.name).toBe(true);
      if (e.phone) expect(e.phone).toMatch(/555-01\d\d$/);
    }
  });

  it("named-company pages mirror real saved facts verbatim and are marked as fixture copies", () => {
    const named = FIXTURE_PAGES.filter((p) => p.kind === "named_company");
    for (const p of named) expect(p.title).toMatch(/fixture copy/);
    const allText = named.map((p) => p.text).join("\n");
    const saved = quotesOf(corpus);
    const mustMirror = [
      "Dan Robinson, Director, Engineering and Supply Network Optimization",
      "Please do not hesitate to contact me at 289-925-8633",
      "Rosseau Inc., a subsidiary of Dare Foods, has since acquired these operations",
      "Flexibility - Support kitting for variety packs, custom kits and gifting",
      "Freight and handling are F.O.B. Newark, CA, Kansas City, MO, or Camp Hill, PA.",
      "(516)518-4781",
      "Courage produces fine sausages, hot dogs, and deli meats",
      "Vero Foods Companies - True Story Foods, Fork in the Road, Courage Production, Heritage Foods",
    ];
    for (const fragment of mustMirror) {
      expect(saved.some((q) => q.includes(fragment)), `saved corpus has: ${fragment}`).toBe(true);
      expect(allText.includes(fragment), `fixture mirrors: ${fragment}`).toBe(true);
    }
  });
});

describe("FixtureSearchProvider", () => {
  it("is deterministic with 1-based ranks and echoed queries", async () => {
    const q = "crackers bagging case packing Oakland, CA";
    const a = await search.search(q);
    const b = await search.search(q);
    expect(a).toEqual(b);
    expect(a.map((h) => h.rank)).toEqual(a.map((_, i) => i + 1));
    for (const h of a) {
      expect(h.query).toBe(q);
      expect(h.url.endsWith(".fixture.example/") || new URL(h.url).hostname.endsWith(FIXTURE_DOMAIN_SUFFIX)).toBe(true);
      expect(h.snippet.length).toBeGreaterThan(0);
      expect(h.age).toBeNull();
    }
    expect(a[0].url).toBe("https://bayline-snack-works.fixture.example/about");
    expect(a[0].snippet).toMatch(/bag/i);
  });

  it("place names or generic words alone never produce hits", async () => {
    expect(await search.search("Oakland, CA")).toEqual([]);
    expect(await search.search("East Bay Oakland Alameda Emeryville Berkeley waterfront")).toEqual([]);
    expect(await search.search("food plant facility Oakland")).toEqual([]);
    expect(scoreFixturePages("the and of")).toEqual([]);
  });

  it("honors count, site: and -term operators", async () => {
    expect(await search.search("kitting variety packs", { count: 2 })).toHaveLength(2);
    const site = await search.search("kitting site:harbor-provisions.fixture.example");
    expect(site.map((h) => h.url)).toEqual(["https://harbor-provisions.fixture.example/"]);
    const minus = await search.search("kitting variety packs -sausage");
    expect(minus.map((h) => h.url)).not.toContain("https://harbor-provisions.fixture.example/");
    await expect(search.search("   ")).rejects.toBeInstanceOf(ProviderError);
  });

  it("finds the named-company pages for the first-batch company queries", async () => {
    const top = async (q: string) => (await search.search(q))[0]?.url;
    expect(await top("Mary's Gone Crackers Reno Nevada plant")).toBe("https://marys-gone-crackers.fixture.example/reno-plant");
    expect(await top("World Pantry")).toBe("https://worldpantry.fixture.example/fulfillment");
    expect(await top("Courage Production Fairfield California plant")).toBe("https://courage-production.fixture.example/contact");
    const ts = (await search.search("True Story Foods")).map((h) => h.url);
    expect(ts).toEqual(expect.arrayContaining(["https://vero-foods.fixture.example/companies", "https://courage-production.fixture.example/production"]));
    const wp = (await search.search("World Pantry Newark California")).map((h) => h.url);
    expect(wp).toContain("https://teapigs.fixture.example/wholesale-ordering-and-shipping-faqs");
  });

  it("returns every must-match facility for slot-style discovery queries", async () => {
    const slotQueries: Record<DiscoverySlot, string[]> = {
      4: ["snack bakery crackers pretzels bagging case packing Oakland, CA"],
      5: ["fulfillment center co-packer kitting variety packs bundling Alameda, CA"],
      6: ["deli meats sausages sealed retail packs vacuum sealing Emeryville, CA"],
    };
    for (const slot of [4, 5, 6] as DiscoverySlot[]) {
      const urls = new Set<string>();
      for (const q of slotQueries[slot]) for (const h of await search.search(q, { count: 20 })) urls.add(h.url);
      const must = FIXTURE_EXPECTATIONS.filter((e) => e.mustMatch.includes(slot));
      expect(must.length).toBeGreaterThanOrEqual(FIXTURE_MIN_MATCHES[slot]);
      for (const e of must) expect(urls.has(e.url), `slot ${slot}: ${e.name}`).toBe(true);
    }
  });
});

describe("FixtureFetcher", () => {
  it("returns pages by URL (normalized) and labels nothing as live", async () => {
    const page = await fetcher.fetch("https://Harbor-Provisions.fixture.example/#top");
    expect(page).toMatchObject({
      finalUrl: "https://harbor-provisions.fixture.example/",
      title: "Harbor Provisions (Fixture) — sausage and deli meat maker in Emeryville",
      contentType: "text/html",
      fetchedAt: "2026-11-18T12:00:00.000Z",
      publishedAt: "2026-10-20T00:00:00.000Z",
    });
    expect((await fetcher.fetch("https://courage-production.fixture.example/contact/")).finalUrl).toBe("https://courage-production.fixture.example/contact");
    expect(getFixturePage("https://bayline-snack-works.fixture.example/about")?.organization).toBe("Bayline Snack Works (Fixture)");
  });

  it("throws bad_response for unknown or real (non-fixture) URLs", async () => {
    for (const url of ["https://nope.fixture.example/", "https://courageproduction.com/contact-us/", "not a url"]) {
      try {
        await fetcher.fetch(url);
        throw new Error("expected failure");
      } catch (e) {
        expect(e).toBeInstanceOf(ProviderError);
        expect((e as ProviderError).kind).toBe("bad_response");
        expect((e as ProviderError).status).toBe(404);
      }
    }
    const ac = new AbortController();
    ac.abort();
    await expect(fetcher.fetch("https://harbor-provisions.fixture.example/", { signal: ac.signal })).rejects.toMatchObject({ kind: "timeout" });
  });
});

describe("fixture expectations", () => {
  const slotFamilies = Object.fromEntries(
    FIRST_BATCH.filter((d) => d.kind === "discovery").map((d) => [d.slot, familiesOf((d.input as DiscoveryInput).criteriaHint?.productTerms ?? [])]),
  ) as Record<DiscoverySlot, string[]>;
  const FULFILLMENT_STEPS = new Set(["kitting", "bundling", "order fulfillment", "co-packing", "variety packs"]);

  /** Reference rule the fixture corpus is designed for: product family for snack/protein, kitting/fulfillment work for World Pantry. */
  function evidenceMatches(slot: DiscoverySlot, tags: { kind: string; value: string }[]): boolean {
    const families = familiesOf(tags.filter((t) => t.kind === "product").map((t) => t.value));
    if (slot === 5) return tags.some((t) => FULFILLMENT_STEPS.has(t.value));
    return families.some((f) => slotFamilies[slot].includes(f));
  }

  it("covers every documented case", () => {
    expect(FIXTURE_EXPECTATIONS.map((e) => e.key)).toEqual([
      "bayline",
      "estuary_kitting",
      "harbor_provisions",
      "inland_crackers",
      "lakeshore_hq",
      "marys_distributor",
      "wp_logistics_alias",
      "eastshore_granola",
      "westside_kombucha",
    ]);
    expect(FIXTURE_MIN_MATCHES).toEqual({ 4: 1, 5: 2, 6: 1 });
    const harbor = FIXTURE_EXPECTATIONS.find((e) => e.key === "harbor_provisions")!;
    expect(harbor.mustMatch).toEqual([5, 6]);
  });

  it.each(FIXTURE_EXPECTATIONS)("$name: page publishes the expected address, phone and territory", async (e) => {
    const page = await fetcher.fetch(e.url);
    const facts = extractFacts(page, { orgNames: [] });
    if (e.address) {
      expect(facts.addresses[0]).toMatchObject(e.address);
      const chk = checkTerritory(e.address, DEFAULT_TERRITORY);
      expect(chk.status).toBe(e.territory);
    } else {
      expect(facts.addresses).toEqual([]);
    }
    if (e.cityOnly) expect(checkTerritory(e.cityOnly, DEFAULT_TERRITORY).status).toBe(e.territory);
    if (e.phone) expect(facts.phones.map((p) => p.display)).toContain(e.phone);
    else expect(facts.phones).toEqual([]);
    if (!e.isFacility) {
      expect(e.address).toBeNull();
      expect(e.cityOnly).toBeNull();
    }
  });

  it.each(FIXTURE_EXPECTATIONS.filter((e) => ["bayline", "estuary_kitting", "harbor_provisions", "westside_kombucha"].includes(e.key)))(
    "$name: site evidence supports exactly its must-match slots",
    async (e) => {
      const facts = extractFacts(await fetcher.fetch(e.url));
      for (const slot of e.mustMatch) expect(evidenceMatches(slot, facts.tags), `slot ${slot}`).toBe(true);
      for (const slot of e.mustNotMatch) expect(evidenceMatches(slot, facts.tags), `slot ${slot}`).toBe(false);
    },
  );

  it("exclusion cases carry the evidence that would otherwise match", async () => {
    const tagsOf = async (key: string) => extractFacts(await fetcher.fetch(FIXTURE_EXPECTATIONS.find((e) => e.key === key)!.url)).tags;
    expect(evidenceMatches(4, await tagsOf("inland_crackers"))).toBe(true); // excluded only by territory
    expect(evidenceMatches(4, await tagsOf("lakeshore_hq"))).toBe(true); // excluded only by a city-only HQ
    expect(evidenceMatches(4, await tagsOf("marys_distributor"))).toBe(true); // excluded only as a self-match
    expect(evidenceMatches(5, await tagsOf("wp_logistics_alias"))).toBe(true); // excluded only as an alias self-match
    expect(evidenceMatches(5, await tagsOf("eastshore_granola"))).toBe(true); // excluded only as brand-only (no site)
    const distributor = extractFacts(await fetcher.fetch(FIXTURE_EXPECTATIONS.find((e) => e.key === "marys_distributor")!.url), {
      orgNames: ["Mary's Gone Crackers", "Mary's Gone Crackers, Inc."],
    });
    expect(distributor.mentionedOrgs).toContain("Mary's Gone Crackers");
    const alias = extractFacts(await fetcher.fetch(FIXTURE_EXPECTATIONS.find((e) => e.key === "wp_logistics_alias")!.url), {
      orgNames: ["World Pantry", "WP Logistics"],
    });
    expect(alias.mentionedOrgs).toEqual(["WP Logistics"]);
  });

  it("named-company fixture pages yield the briefs' key facts", async () => {
    const marys = extractFacts(await fetcher.fetch("https://marys-gone-crackers.fixture.example/reno-plant"), { orgNames: ["Mary's Gone Crackers"] });
    const m = FIXTURE_NAMED_COMPANY_EXPECTATIONS[1];
    expect(marys.addresses[0]).toMatchObject(m.site);
    expect(checkTerritory(marys.addresses[0], DEFAULT_TERRITORY).status).toBe(m.territory);
    expect(marys.people[0]).toMatchObject(m.person);
    expect(marys.phones.map((p) => p.display)).toContain(m.phone);
    expect(marys.emails.map((e) => e.email)).toContain(m.email);
    expect(marys.relationships).toEqual(expect.arrayContaining([expect.objectContaining({ subject: m.operator, relation: "subsidiary_of", object: m.parent })]));

    const courage = extractFacts(await fetcher.fetch("https://courage-production.fixture.example/contact"), { orgNames: ["Courage Production"] });
    const c = FIXTURE_NAMED_COMPANY_EXPECTATIONS[3];
    expect(courage.addresses[0]).toMatchObject(c.site);
    expect(courage.phones[0]).toMatchObject({ display: c.phone, kind: "toll_free" });

    const wp = extractFacts(await fetcher.fetch("https://teapigs.fixture.example/wholesale-ordering-and-shipping-faqs"));
    expect(wp.phones[0].display).toBe(FIXTURE_NAMED_COMPANY_EXPECTATIONS[2].phone);
    const returns = extractFacts(await fetcher.fetch("https://mariani.fixture.example/satisfaction-guarantee"));
    expect(returns.addresses[0]).toMatchObject(FIXTURE_NAMED_COMPANY_EXPECTATIONS[2].returnsAddress);
  });
});

describe("FixtureGeocoder", () => {
  it("places fixture and sample addresses consistently with the territory polygons", async () => {
    const g = new FixtureGeocoder();
    for (const e of FIXTURE_EXPECTATIONS.filter((x) => x.address)) {
      const r = await g.geocode(e.address!);
      expect(r, e.name).not.toBeNull();
      const inside = DEFAULT_TERRITORY.zones.some((z) => pointInPolygon(r!.lat, r!.lng, z.polygon!));
      expect(inside, e.name).toBe(e.territory === "inside");
      expect(r!.provider).toBe("fixture");
    }
    expect(await g.geocode({ line: "1 Unknown Way", city: "Oakland", state: "CA", zip: "94607" })).toBeNull();
    expect(await g.geocode({ line: "", city: "Oakland" })).toBeNull();
  });
});
