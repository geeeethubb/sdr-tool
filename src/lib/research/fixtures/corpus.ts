/**
 * FIXTURE CORPUS — offline TEST DATA used only when SEARCH_PROVIDER=fixture (and in tests).
 * Everything served from here is labeled provider/provenance "fixture" by the orchestrators.
 *
 * Two kinds of pages:
 *  1. Named-company pages that mirror REAL published facts already saved in src/lib/saved/corpus.json
 *     (same addresses, phone numbers, names and verbatim quotes), re-hosted on reserved
 *     `*.fixture.example` domains so a fixture run can never be mistaken for a live one.
 *  2. Synthetic East Bay discovery pages. Every synthetic business name ends with " (Fixture)", uses a
 *     `.fixture.example` domain and a fictional 555-01xx number. They exercise the discovery rules:
 *     matches, overlap (one facility in two searches), out-of-territory, city-only HQ, self-match,
 *     alias self-match, brand-only (no facility) and a no-match control.
 */

export type FixturePageKind = "named_company" | "east_bay_synthetic";

export interface FixturePage {
  url: string;
  title: string;
  /** Organization the page is about, as written on the page. */
  organization: string;
  kind: FixturePageKind;
  /** Extra search terms (the fixture search scores keywords, title and text). */
  keywords: string[];
  /** Publication date shown by the (mirrored) source, if any. */
  publishedAt: string | null;
  /** Visible text, formatted like the HTML fetcher's output (one block per line). */
  text: string;
}

export const FIXTURE_LABEL = "Fixture corpus (offline test data)";
export const FIXTURE_DOMAIN_SUFFIX = ".fixture.example";
const NOTICE = "FIXTURE TEST DATA — fictional business used for offline tests. Not a real company.";

/* ------------------------------------------------------------------ */
/* 1. Named companies — mirrors of real, saved public facts            */
/* ------------------------------------------------------------------ */

const NAMED: FixturePage[] = [
  {
    url: "https://marys-gone-crackers.fixture.example/reno-plant",
    title: "Mary's Gone Crackers — Reno, Nevada plant and expansion filing (fixture copy of public facts)",
    organization: "Mary's Gone Crackers",
    kind: "named_company",
    keywords: ["Mary's Gone Crackers", "Reno", "Nevada", "plant", "crackers", "Dare Foods", "Rosseau", "expansion", "manufacturing"],
    publishedAt: "2025-08-07T00:00:00.000Z",
    text: [
      "Mary's Gone Crackers, Inc. — Nevada GOED expansion filing (fixture copy of public facts from the saved research corpus)",
      "Established in 2004, Mary's Gone Crackers specializes in producing organic, gluten-free, and non-GMO crackers.",
      "Mary's Gone Crackers is headquartered, and operates its primary manufacturing facility, in Reno.",
      "DESCRIPTION OF COMPANY'S NEVADA OPERATIONS Cookie and Cracker Manufacturing",
      "PROPOSED / ACTUAL NEVADA FACILITY ADDRESS CITY / TOWN COUNTY ZIP 9480 N Virginia St. Reno Washoe County 89506",
      "Facility address: 9480 N Virginia St., Reno, NV 89506",
      "In 2016, the company consolidated its operations by moving into a 420,000-square-foot facility in Reno's North Valleys Commerce Center, bringing together manufacturing, research and development, and administrative functions under one roof.",
      "On June 2nd, 2025, Mary’s Gone Crackers, a subsidiary of Dare Foods, submitted an application",
      "Rosseau Inc., a subsidiary of Dare Foods, has since acquired these operations, and will be investing approximately $5,904,407 in capital equipment and plans to hire 11 new employees at an average wage of $36.15 per hour within the next 2 years.",
      "We plan to assume full operational control of the Reno facility (400,000 square feet) and immediately stabilize production.",
      "These positions will include a plant manager, a maintenance manager, maintenance electricians, a sanitation supervisor and skilled sanitation team among others.",
      "Please do not hesitate to contact me at 289-925-8633 or drobinson@darefoods.com should you need additional information or documentation in support of our request.",
      "Dan Robinson, Director, Engineering and Supply Network Optimization",
      "Dare Foods Limited",
    ].join("\n"),
  },
  {
    url: "https://worldpantry.fixture.example/fulfillment",
    title: "3PL Ecommerce Fulfillment Services for CPG Brands | World Pantry (fixture copy of public facts)",
    organization: "World Pantry",
    kind: "named_company",
    keywords: ["World Pantry", "WorldPantry.com", "fulfillment", "3PL", "kitting", "variety packs", "CPG"],
    publishedAt: null,
    text: [
      "World Pantry — fulfillment services (fixture copy of public facts from the saved research corpus)",
      "Ecommerce Fulfillment Services for CPG Brands",
      "Flexibility - Support kitting for variety packs, custom kits and gifting",
      "Our warehouses are open-case operations where we can easily pick individual items to create custom products",
      "Staffed with our own highly trained employees to ensure quality and efficiency standards",
      "©2026 WorldPantry.com® LLC All Rights Reserved",
    ].join("\n"),
  },
  {
    url: "https://teapigs.fixture.example/wholesale-ordering-and-shipping-faqs",
    title: "Wholesale Ordering and Shipping FAQs – teapigs (fixture copy of public facts)",
    organization: "teapigs",
    kind: "named_company",
    keywords: ["World Pantry", "WorldPantry", "Newark", "California", "wholesale", "shipping", "teapigs"],
    publishedAt: null,
    text: [
      "teapigs wholesale ordering and shipping FAQs (fixture copy of public facts from the saved research corpus)",
      "How to Create a WorldPantry Wholesale Account on the Teapigs Wholesale site",
      "Or if you prefer to sign up by phone, please call the WorldPantry Wholesale Department at: (516)518-4781",
      "Freight and handling are F.O.B. Newark, CA, Kansas City, MO, or Camp Hill, PA.",
      "Mixed or split cases are not allowed.",
    ].join("\n"),
  },
  {
    url: "https://mariani.fixture.example/satisfaction-guarantee",
    title: "Satisfaction Guarantee – Mariani (fixture copy of public facts)",
    organization: "Mariani",
    kind: "named_company",
    keywords: ["World Pantry", "WorldPantry.com", "Mariani", "returns", "Union City"],
    publishedAt: null,
    text: [
      "Mariani satisfaction guarantee (fixture copy of public facts from the saved research corpus)",
      "We've teamed up with WorldPantry.com®, a company dedicated to using the Internet to bring the best foods of the world to your table, and every product purchased from the Mariani website is backed by the WorldPantry.com® Satisfaction Guarantee:",
      "Our returns center cannot process exchanges.",
      "WorldPantry.com®/Mariani Returns",
      "2917 Whipple Road",
      "Union City, CA 94587",
    ].join("\n"),
  },
  {
    url: "https://vero-foods.fixture.example/companies",
    title: "Vero Foods - True Story, Fork in the Road, Courage Production, Heritage Foods (fixture copy of public facts)",
    organization: "Vero Foods",
    kind: "named_company",
    keywords: ["True Story Foods", "True Story", "Vero Foods", "Courage Production", "deli meats", "sausages"],
    publishedAt: null,
    text: [
      "Vero Foods companies (fixture copy of public facts from the saved research corpus)",
      "Vero Foods Companies - True Story Foods, Fork in the Road, Courage Production, Heritage Foods",
      "True Story Foods - A brand of delicious, organic bulk and sliced deli meats, hot dogs, sausages, and fresh pork, available at Costco and grocery retailers nationally. Find us at www.truestoryfoods.com",
      "Courage Production - An artisan facility creating bulk and sliced deli meats, hot dogs, and sausages. Find us at www.courageproduction.com",
    ].join("\n"),
  },
  {
    url: "https://courage-production.fixture.example/production",
    title: "Production Capabilities - Courage Production, LLC (fixture copy of public facts)",
    organization: "Courage Production",
    kind: "named_company",
    keywords: ["Courage Production", "True Story", "Fairfield", "plant", "deli meats", "sausages", "hot dogs", "USDA"],
    publishedAt: "2026-10-05T00:00:00.000Z",
    text: [
      "Courage Production, LLC — production capabilities (fixture copy of public facts from the saved research corpus)",
      "Courage produces fine sausages, hot dogs, and deli meats for some of the most recognized brands in the nation.",
      "Our USDA-inspected facility is 50,000 square feet with organic certification, Level 2 SQF certification, and full HACCP programs in place.",
    ].join("\n"),
  },
  {
    url: "https://courage-production.fixture.example/contact",
    title: "Contact Courage - Courage Production, LLC (fixture copy of public facts)",
    organization: "Courage Production",
    kind: "named_company",
    keywords: ["Courage Production", "True Story", "Fairfield", "California", "contact", "plant"],
    publishedAt: "2019-03-07T00:00:00.000Z",
    text: [
      "Contact Us",
      "Courage Production",
      "2475 Courage Drive",
      "Fairfield, CA 94533",
      "800-400-6454",
      "USDA Establishment 6024 and P6024",
    ].join("\n"),
  },
];

/* ------------------------------------------------------------------ */
/* 2. Synthetic East Bay discovery pages (all fictional)               */
/* ------------------------------------------------------------------ */

const SYNTHETIC: FixturePage[] = [
  {
    url: "https://bayline-snack-works.fixture.example/about",
    title: "Bayline Snack Works (Fixture) — pretzel and cracker bakery in Oakland",
    organization: "Bayline Snack Works (Fixture)",
    kind: "east_bay_synthetic",
    keywords: ["snack", "bakery", "pretzels", "crackers", "bagging", "case packing", "shipping cases", "Oakland"],
    publishedAt: "2026-09-15T00:00:00.000Z",
    text: [
      "Bayline Snack Works (Fixture)",
      NOTICE,
      "Bayline Snack Works (Fixture) is a pretzel and cracker bakery near Jack London Square in Oakland.",
      "Our production bakery bakes pretzels and crackers for grocery and club stores.",
      "Finished crackers are bagged on a vertical bagging line.",
      "The bags are packed into shipping cases by hand at the end of the line.",
      "Wholesale and packaging questions go to the plant manager.",
      "Bakery address:",
      "1200 Embarcadero Fixture Way",
      "Oakland, CA 94607",
      "Main office: (510) 555-0101",
    ].join("\n"),
  },
  {
    url: "https://estuary-kitting.fixture.example/services",
    title: "Estuary Kitting Co. (Fixture) — 3PL fulfillment center in Alameda",
    organization: "Estuary Kitting Co. (Fixture)",
    kind: "east_bay_synthetic",
    keywords: ["fulfillment center", "3PL", "kitting", "variety packs", "bundling", "CPG", "co-packing", "Alameda"],
    publishedAt: "2026-08-01T00:00:00.000Z",
    text: [
      "Estuary Kitting Co. (Fixture)",
      NOTICE,
      "Estuary Kitting Co. (Fixture) is a 3PL fulfillment center for CPG brands on the Alameda waterfront.",
      "Every month our team builds recurring variety packs for subscription programs, with kitting and bundling on dedicated benches.",
      "We provide pick and pack order fulfillment for specialty food brands.",
      "Ask for the fulfillment manager about kitting programs.",
      "Warehouse: 2100 Example Avenue, Alameda, CA 94501",
      "Phone: (510) 555-0102",
    ].join("\n"),
  },
  {
    url: "https://harbor-provisions.fixture.example/",
    title: "Harbor Provisions (Fixture) — sausage and deli meat maker in Emeryville",
    organization: "Harbor Provisions (Fixture)",
    kind: "east_bay_synthetic",
    keywords: ["sausages", "deli meats", "sealed retail packs", "vacuum sealing", "kitting", "variety packs", "gift kits", "Emeryville"],
    publishedAt: "2026-10-20T00:00:00.000Z",
    text: [
      "Harbor Provisions (Fixture)",
      NOTICE,
      "Harbor Provisions (Fixture) makes sausages and deli meats at its USDA-inspected plant in Emeryville.",
      "Sliced deli meats and sausages are vacuum-sealed into retail packs for grocery stores and shipped by refrigerated truck.",
      "Each holiday season our kitting team assembles variety packs and gift kits that pair our sausages with specialty foods.",
      "Ask for the packaging supervisor about retail packs and holiday kits.",
      "Plant: 300 Sample Street, Emeryville, CA 94608",
      "Main line: (510) 555-0103",
    ].join("\n"),
  },
  {
    url: "https://inland-crackers.fixture.example/plant",
    title: "Inland Crackers (Fixture) — cracker plant in Fresno",
    organization: "Inland Crackers (Fixture)",
    kind: "east_bay_synthetic",
    keywords: ["crackers", "plant", "bagging", "case packing", "Fresno"],
    publishedAt: "2026-07-10T00:00:00.000Z",
    text: [
      "Inland Crackers (Fixture)",
      NOTICE,
      "Inland Crackers (Fixture) bakes crackers at its Central Valley plant.",
      "Crackers are bagged and the bags are packed into shipping cases at the end of each line.",
      "Plant address: 55 Test Road, Fresno, CA 93706",
      "Plant office: (559) 555-0104",
    ].join("\n"),
  },
  {
    url: "https://lakeshore-snacks.fixture.example/about",
    title: "Lakeshore Snacks HQ (Fixture) — about us",
    organization: "Lakeshore Snacks HQ (Fixture)",
    kind: "east_bay_synthetic",
    keywords: ["snacks", "chips", "pretzels", "Oakland", "headquarters"],
    publishedAt: "2026-06-01T00:00:00.000Z",
    text: [
      "Lakeshore Snacks HQ (Fixture)",
      NOTICE,
      "Lakeshore Snacks HQ (Fixture) is headquartered in Oakland, California.",
      "We sell kettle chips and pretzels in bags to grocery stores across the West.",
      "Corporate office: (510) 555-0105",
    ].join("\n"),
  },
  {
    url: "https://east-bay-distributor.fixture.example/marys-gone-crackers",
    title: "East Bay distributor for Mary's Gone Crackers (Fixture)",
    organization: "Mary's Gone Crackers",
    kind: "east_bay_synthetic",
    keywords: ["Mary's Gone Crackers", "crackers", "distributor", "sales office", "Oakland", "case packing"],
    publishedAt: "2026-05-05T00:00:00.000Z",
    text: [
      "East Bay distributor for Mary's Gone Crackers (Fixture)",
      "FIXTURE TEST DATA — fictional listing used for offline tests.",
      "Mary's Gone Crackers sales office (Fixture listing)",
      "400 Fixture Blvd, Oakland, CA 94607",
      "Phone: (510) 555-0106",
      "Bagged Mary's Gone Crackers crackers are packed into shipping cases here for East Bay retailers.",
    ].join("\n"),
  },
  {
    url: "https://wp-logistics-crossdock.fixture.example/emeryville",
    title: "WP Logistics cross-dock (Fixture) — Emeryville",
    organization: "WP Logistics",
    kind: "east_bay_synthetic",
    keywords: ["WP Logistics", "kitting", "variety packs", "cross-dock", "Emeryville", "fulfillment"],
    publishedAt: "2026-04-12T00:00:00.000Z",
    text: [
      "WP Logistics cross-dock (Fixture)",
      "FIXTURE TEST DATA — fictional listing used for offline tests.",
      "WP Logistics runs kitting and variety pack assembly for specialty food brands at this Emeryville cross-dock.",
      "Cross-dock: 50 Alias Street, Emeryville, CA 94608",
      "Phone: (510) 555-0107",
    ].join("\n"),
  },
  {
    url: "https://eastshore-granola.fixture.example/shop",
    title: "Eastshore Granola (Fixture) — shop granola variety packs online",
    organization: "Eastshore Granola (Fixture)",
    kind: "east_bay_synthetic",
    keywords: ["granola", "variety packs", "gift sets", "online shop"],
    publishedAt: "2026-03-03T00:00:00.000Z",
    text: [
      "Eastshore Granola (Fixture)",
      "FIXTURE TEST DATA — fictional brand used for offline tests.",
      "Shop Eastshore Granola (Fixture) online: granola variety packs and gift sets ship to your door.",
      "Orders are packed and shipped by our fulfillment partner.",
      "Questions? Email hello@eastshore-granola.fixture.example",
    ].join("\n"),
  },
  {
    url: "https://westside-kombucha.fixture.example/brewery",
    title: "Westside Kombucha (Fixture) — kombucha brewery in West Berkeley",
    organization: "Westside Kombucha (Fixture)",
    kind: "east_bay_synthetic",
    keywords: ["kombucha", "brewery", "bottling", "fermentation", "Berkeley"],
    publishedAt: "2026-02-14T00:00:00.000Z",
    text: [
      "Westside Kombucha (Fixture)",
      NOTICE,
      "Westside Kombucha (Fixture) brews and ferments kombucha in West Berkeley.",
      "Our bottling line fills glass bottles for cafes and grocery stores across the East Bay.",
      "Brewery: 900 Gilman Fixture St, Berkeley, CA 94710",
      "Brewery office: (510) 555-0109",
    ].join("\n"),
  },
];

export const FIXTURE_PAGES: FixturePage[] = [...NAMED, ...SYNTHETIC];

/* ------------------------------------------------------------------ */
/* Expectations for other tests (discovery, batch, e2e)                */
/* ------------------------------------------------------------------ */

/** First-batch discovery slots: 4 = Mary's (snack & bakery), 5 = World Pantry (fulfillment), 6 = True Story (protein). */
export type DiscoverySlot = 4 | 5 | 6;

export interface FixtureBusinessExpectation {
  key: string;
  /** Business / listing name as printed on the page. */
  name: string;
  url: string;
  /** Street address the page publishes (null when it publishes none). */
  address: { line: string; city: string; state: string; zip: string } | null;
  /** City the page names when it has no street address. */
  cityOnly: { city: string; state: string } | null;
  phone: string | null; // display format
  /** Expected territory check against the default East Bay waterfront territory (null: no facility). */
  territory: "inside" | "outside" | "unverified" | null;
  /** false for a brand page with no operating site: it must not become a facility in a discovery list. */
  isFacility: boolean;
  /** Discovery slots whose result list must include this facility. */
  mustMatch: DiscoverySlot[];
  /** Discovery slots whose result list must NOT include it (and why). */
  mustNotMatch: DiscoverySlot[];
  why: string;
}

export const FIXTURE_EXPECTATIONS: FixtureBusinessExpectation[] = [
  {
    key: "bayline",
    name: "Bayline Snack Works (Fixture)",
    url: "https://bayline-snack-works.fixture.example/about",
    address: { line: "1200 Embarcadero Fixture Way", city: "Oakland", state: "CA", zip: "94607" },
    cityOnly: null,
    phone: "(510) 555-0101",
    territory: "inside",
    isFacility: true,
    mustMatch: [4],
    mustNotMatch: [5, 6],
    why: "Pretzel and cracker bakery: bags packed into shipping cases by hand (bagging + case packing). Dry-snack family only — no protein, kitting or fulfillment evidence.",
  },
  {
    key: "estuary_kitting",
    name: "Estuary Kitting Co. (Fixture)",
    url: "https://estuary-kitting.fixture.example/services",
    address: { line: "2100 Example Avenue", city: "Alameda", state: "CA", zip: "94501" },
    cityOnly: null,
    phone: "(510) 555-0102",
    territory: "inside",
    isFacility: true,
    mustMatch: [5],
    mustNotMatch: [4, 6],
    why: "3PL fulfillment center for CPG brands with recurring variety packs, kitting and bundling.",
  },
  {
    key: "harbor_provisions",
    name: "Harbor Provisions (Fixture)",
    url: "https://harbor-provisions.fixture.example/",
    address: { line: "300 Sample Street", city: "Emeryville", state: "CA", zip: "94608" },
    cityOnly: null,
    phone: "(510) 555-0103",
    territory: "inside",
    isFacility: true,
    mustMatch: [5, 6],
    mustNotMatch: [4],
    why: "Overlap case: vacuum-sealed retail packs of sausages and deli meats (True Story search) AND holiday variety packs / gift kits assembled by a kitting team (World Pantry search). One facility record, two search results with separate reasons.",
  },
  {
    key: "inland_crackers",
    name: "Inland Crackers (Fixture)",
    url: "https://inland-crackers.fixture.example/plant",
    address: { line: "55 Test Road", city: "Fresno", state: "CA", zip: "93706" },
    cityOnly: null,
    phone: "(559) 555-0104",
    territory: "outside",
    isFacility: true,
    mustMatch: [],
    mustNotMatch: [4, 5, 6],
    why: "Comparable cracker plant, but in Fresno — outside the East Bay waterfront territory.",
  },
  {
    key: "lakeshore_hq",
    name: "Lakeshore Snacks HQ (Fixture)",
    url: "https://lakeshore-snacks.fixture.example/about",
    address: null,
    cityOnly: { city: "Oakland", state: "CA" },
    phone: "(510) 555-0105",
    territory: "unverified",
    isFacility: true,
    mustMatch: [],
    mustNotMatch: [4, 5, 6],
    why: "Only a headquarters city (Oakland) is published — no street address, so the territory stays unverified and it is excluded.",
  },
  {
    key: "marys_distributor",
    name: "East Bay distributor for Mary's Gone Crackers (Fixture)",
    url: "https://east-bay-distributor.fixture.example/marys-gone-crackers",
    address: { line: "400 Fixture Blvd", city: "Oakland", state: "CA", zip: "94607" },
    cityOnly: null,
    phone: "(510) 555-0106",
    territory: "inside",
    isFacility: true,
    mustMatch: [],
    mustNotMatch: [4, 5, 6],
    why: "Self-match: the listed site is a Mary's Gone Crackers sales office, so it must be excluded from the Mary's search even though it mentions crackers and cases.",
  },
  {
    key: "wp_logistics_alias",
    name: "WP Logistics cross-dock (Fixture)",
    url: "https://wp-logistics-crossdock.fixture.example/emeryville",
    address: { line: "50 Alias Street", city: "Emeryville", state: "CA", zip: "94608" },
    cityOnly: null,
    phone: "(510) 555-0107",
    territory: "inside",
    isFacility: true,
    mustMatch: [],
    mustNotMatch: [4, 5, 6],
    why: "Alias self-match: operated by WP Logistics (an alias of World Pantry), so it must be excluded from the World Pantry search.",
  },
  {
    key: "eastshore_granola",
    name: "Eastshore Granola (Fixture)",
    url: "https://eastshore-granola.fixture.example/shop",
    address: null,
    cityOnly: null,
    phone: null,
    territory: null,
    isFacility: false,
    mustMatch: [],
    mustNotMatch: [4, 5, 6],
    why: "Brand-only online shop (variety packs, no facility address): a brand selling online establishes nothing about who runs its warehouse.",
  },
  {
    key: "westside_kombucha",
    name: "Westside Kombucha (Fixture)",
    url: "https://westside-kombucha.fixture.example/brewery",
    address: { line: "900 Gilman Fixture St", city: "Berkeley", state: "CA", zip: "94710" },
    cityOnly: null,
    phone: "(510) 555-0109",
    territory: "inside",
    isFacility: true,
    mustMatch: [],
    mustNotMatch: [4, 5, 6],
    why: "No-match control: a kombucha bottler inside the territory with no snack, kitting/fulfillment or protein evidence.",
  },
];

/** Minimum result counts the fixture corpus supports for each first-batch discovery slot. */
export const FIXTURE_MIN_MATCHES: Record<DiscoverySlot, number> = { 4: 1, 5: 2, 6: 1 };

/** What the fixture named-company pages publish (mirrors of saved real facts) — for company-research tests. */
export const FIXTURE_NAMED_COMPANY_EXPECTATIONS = {
  1: {
    query: "Mary's Gone Crackers",
    site: { line: "9480 N Virginia St.", city: "Reno", state: "NV", zip: "89506" },
    territory: "outside" as const,
    operator: "Rosseau Inc.",
    parent: "Dare Foods",
    person: { fullName: "Dan Robinson", title: "Director, Engineering and Supply Network Optimization" },
    phone: "(289) 925-8633",
    email: "drobinson@darefoods.com",
  },
  2: {
    query: "World Pantry",
    site: { line: null, city: "Newark", state: "CA", zip: null },
    territory: "outside" as const,
    operator: "WorldPantry.com LLC",
    phone: "(516) 518-4781",
    returnsAddress: { line: "2917 Whipple Road", city: "Union City", state: "CA", zip: "94587" },
  },
  3: {
    query: "True Story Foods",
    site: { line: "2475 Courage Drive", city: "Fairfield", state: "CA", zip: "94533" },
    territory: "outside" as const,
    operator: "Courage Production",
    parent: "Vero Foods",
    phone: "(800) 400-6454",
  },
} as const;
