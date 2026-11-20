// TEST DATA reproducing observed defect shapes; never used outside temp test workspaces.
//
// Mock scenario "observed" for scripts/lib/mock-anthropic.mjs (POST /__scenario {"scenario":"observed"}, or
// MOCK_ANTHROPIC_SCENARIO=observed). It replays the SHAPES of the pages a live first batch (Nov 19, 2026) actually
// fetched and turned into the credibility defects listed in docs/audit/Formic_SDR_Claude_Code_System_Prompt.md §3:
// page titles, Markdown navigation lists and the short sentences quoted in that run's evidence. Only those quoted
// fragments are copied; everything around them is condensed, and every invented business is a fictional
// "… (Fixture)" name on a reserved *.fixture.example domain with a 555-01xx number. Nothing here is fetched from the
// network, and it must only ever be served to a server running on a temporary database (scripts/acceptance/*.mjs,
// scripts/e2e-*.mjs) — never to ./data.
//
// Defect shapes (D) and positive controls (P), by job (classifyJob in mock-anthropic.mjs):
//   company:marys (seed 1)
//     D  Mary's FAQ: an allergen sentence ("… fish, shellfish and sesame") → "Produces seafood"; a Markdown nav link
//        "- [Snack Generator](…)" → "Produces snacks"; an FDA guidance URL containing "cpg-sec" → "consumer packaged goods".
//     D  Shop "Contact" page: the same "- [Snack Generator](…)" nav link.
//     D  Trade article: "Before Madhu Bangalore, automation engineer, arrived at …" → contact "Before Madhu Bangalore".
//     P  The saved Nevada filing (loaded from the saved corpus; the seed PDF is unreadable here, as live) keeps the
//        site-level "Cookie and Cracker Manufacturing" evidence at 9480 N Virginia St., Reno.
//   company:worldpantry (seed 2)
//     D  World Pantry careers page: "40% discount on all the food and snacks we sell!" (a perk, not a product) and
//        "Operations Camp Hill, Pennsylvania" (→ contact "Camp Hill").
//     D  Newark appears only as an F.O.B. ship point; the Union City returns address is a separate fact (Mariani page).
//     P  Valid company phone route: "please call the WorldPantry Wholesale Department at: (516)518-4781".
//   company:truestory (seed 3) — no observed-defect page; falls back to the "ok" fixture plan.
//   discovery:snack (run 4)
//     D  yellowpages.com search page "Best 30 Wholesale Bakeries in Oakland, CA with Reviews": many listings, one full
//        street address + phone → becomes a named facility, company peer and callable switchboard.
//     D  tcho.com/pages/connect titled "Connect" at "3100 San Pablo Avenue, Berkeley" (no suite) → a second facility
//        beside the saved "TCHO Chocolate — Berkeley factory" (Suite 170): likely duplicate.
//     P  yellowpages.com /mip/ single-business listing "Somersault Snack Company - Berkeley, CA 94710" with its own
//        address and phone (a valid directory listing for a named business).
//     P  Genuine operator page with site-level cracker-production evidence and a published main-office phone
//        (Bayline Snack Works (Fixture), shared with the "ok" scenario).
//     P  Co-located distinct business: Ashby Cracker Works (Fixture), 3100 San Pablo Avenue, Suite 120 — same street
//        address as TCHO/Connect, different operator and domain.
//   discovery:fulfillment (run 5)
//     D  The only local results are TCHO / Connect (chocolate production): a CPG-only "peer" for a fulfillment /
//        kitting search; no page shows kitting at either.
//   discovery:protein (run 6)
//     D  portofoakland.com "Interactive Properties Map": Cool Port cold-storage text + the port's own office address
//        → a "protein facility" named after the page.
//     D  hodofoods.com "Our Story — The Tofu Everyone Raves About": facility named after the site's tagline.
//     P  Harbor Provisions (Fixture), the "ok" protein peer.
// Saved-corpus records reproduce the rest on their own: Firebrand's 2022 equipment list and its company-footer number
// shown as "Facility switchboard"; World Pantry's Newark operation without an address.

/** @typedef {{ url: string; title: string; organization: string; publishedAt: string | null; text: string; observed: true }} ObservedPage */

export const OBSERVED_URLS = {
  // company:marys
  marysFaq: "https://www.marysgonecrackers.com/pages/faq",
  marysShopContact: "https://shop.marysgonecrackers.com/policies/contactus.aspx?displaytype=fullsite",
  bakingImprovements: "https://www.bakingbusiness.com/articles/62656-improvements-breed-confidence-at-gluten-free-bakery",
  bakingQuickly: "https://www.bakingbusiness.com/articles/62614-marys-gone-crackers-is-quickly-building-on-its-successes-of-past-year",
  // company:worldpantry (the first three are the batch's seed URLs)
  wpFulfillment: "https://www.worldpantry.com/fulfillment.html",
  teapigsFaq: "https://teapigs.com/pages/wholesale-ordering-and-shipping-faqs",
  marianiGuarantee: "https://mariani.com/pages/satisfaction-guarantee",
  wpJob: "https://jobs.jobvite.com/worldpantry/job/oB1GzfwB",
  // discovery
  ypWholesaleBakeries: "https://www.yellowpages.com/oakland-ca/wholesale-bakeries",
  ypSomersault: "https://www.yellowpages.com/berkeley-ca/mip/somersault-snack-company-184181",
  tchoConnect: "https://tcho.com/pages/connect",
  ashby: "https://ashby-cracker-works.fixture.example/bakery",
  portMap: "https://www.portofoakland.com/about/interactive-properties-map",
  hodoAbout: "https://www.hodofoods.com/about",
};
const O = OBSERVED_URLS;

/** Fixture pages (scripts/lib/mock-anthropic-pages.mjs) reused as positive controls. */
const FIXTURE = {
  bayline: "https://bayline-snack-works.fixture.example/about",
  eastshore: "https://eastshore-granola.fixture.example/shop",
  harbor: "https://harbor-provisions.fixture.example/",
};

const lines = (...xs) => xs.join("\n");

/** @type {ObservedPage[]} */
export const OBSERVED_PAGES = [
  /* ---------------- company:marys ---------------- */
  {
    url: O.marysFaq,
    title: "FAQ",
    organization: "Mary's Gone Crackers",
    publishedAt: null,
    observed: true,
    text: lines(
      "- [Shop](https://www.marysgonecrackers.com/collections/all)",
      "- [Snack Generator](https://www.marysgonecrackers.com/pages/snack-generator)",
      "- [Where to Buy](https://www.marysgonecrackers.com/pages/where-to-buy)",
      "- [Our Story](https://www.marysgonecrackers.com/pages/our-story)",
      "",
      "# FAQ",
      "",
      "## Allergens",
      "",
      "**Which allergens do Mary's Gone Crackers products contain?**",
      "",
      "90% of all food allergic reactions in the United States are from peanuts, tree nuts, milk, egg, wheat, soy, fish, shellfish and sesame.",
      "",
      "## Ingredients",
      "",
      "**What do you mean by spices?**",
      "",
      "If you would like to learn more general information about “spices,” please check out the [**FDA**](https://www.fda.gov/regulatory-information/search-fda-guidance-documents/cpg-sec-525750-spices-definitions) site.",
      "",
      "**Are Mary's Gone Crackers products gluten free?**",
      "",
      "Yes. Every Mary's Gone Crackers product is certified gluten free.",
    ),
  },
  {
    url: O.marysShopContact,
    title: "Contact",
    organization: "Mary's Gone Crackers",
    publishedAt: null,
    observed: true,
    text: lines(
      "- [Crackers](https://www.marysgonecrackers.com/collections/crackers)",
      "- [Snack Generator](https://www.marysgonecrackers.com/pages/snack-generator)",
      "- [Recipes](https://www.marysgonecrackers.com/blogs/recipes)",
      "",
      "# Contact",
      "",
      "Questions about Mary's Gone Crackers products or an order? Send us a message using the form below.",
    ),
  },
  {
    url: O.bakingImprovements,
    title: "Improvements breed confidence at gluten-free bakery",
    organization: "Baking & Snack",
    publishedAt: null,
    observed: true,
    text: lines(
      "# Improvements breed confidence at gluten-free bakery",
      "",
      "Before Madhu Bangalore, automation engineer, arrived at Mary’s Gone Crackers in Reno, Nev., the machinery was not integrated.",
      "",
      "“Our waste numbers last year were in double digits,” said Nate Lindsay, vice president of operations.",
      "",
      "“We work, we collaborate and we’re very goal-oriented as one team,” said Michael Finete, chief executive officer.",
      "",
      "This article is an excerpt from the October 2024 issue of Baking & Snack.",
    ),
  },
  {
    url: O.bakingQuickly,
    title: "Mary’s Gone Crackers is quickly building on its successes of past year",
    organization: "Baking & Snack",
    publishedAt: null,
    observed: true,
    text: lines(
      "# Mary’s Gone Crackers is quickly building on its successes of past year",
      "",
      "The plant employs 120 people and produces 42 bags of snacks a minute, said Nate Lindsay, vice president of operations.",
      "",
      "The three seed lines have two 800-gallon Walker kettles each at the top of the lines where some ingredients are precooked before being added to the Vortex mixers.",
      "",
      "A Frazier and Son bucket elevator takes the crackers up to a Heat and Control Fastback vibratory hopper where the crackers are dropped into an Ishida bagger and scaling system.",
    ),
  },

  /* ---------------- company:worldpantry ---------------- */
  {
    url: O.wpFulfillment,
    title: "3PL Ecommerce Fulfillment Services for CPG Brands | World Pantry",
    organization: "World Pantry",
    publishedAt: null,
    observed: true,
    text: lines(
      "title: 3PL Ecommerce Fulfillment Services for CPG Brands | World Pantry",
      "meta-description: Take advantage of 1-2 delivery, super competitive pricing and our temperature sensitive product delivery expertise with World Pantry’s ecommerce fulfillment services.",
      "",
      "# Ecommerce Fulfillment Services for CPG Brands",
      "",
      "## Flexibility - Support kitting for variety packs, custom kits and gifting",
      "",
      "- Our warehouses are open-case operations where we can easily pick individual items to create custom products",
      "",
      "## Experts in shipping temperature sensitive products (e.g., chocolate, freeze damage)",
      "",
      "- Staffed with our own highly trained employees to ensure quality and efficiency standards",
      "",
      "©2026 WorldPantry.com® LLC All Rights Reserved",
    ),
  },
  {
    url: O.teapigsFaq,
    title: "Wholesale Ordering and Shipping FAQs – teapigs.com",
    organization: "teapigs",
    publishedAt: null,
    observed: true,
    text: lines(
      "+ [caffeine free tea](https://teapigs.com/collections/caffeine-free-tea)",
      "+ [iced tea pitcher bags](https://teapigs.com/collections/iced-tea-pitcher-bags)",
      "+ [tea bundles](https://teapigs.com/collections/tea-bundles)",
      "+ [corporate gifts](https://teapigs.com/pages/gifting)",
      "",
      "# Wholesale Ordering and Shipping FAQs",
      "",
      "How to Create a WorldPantry Wholesale Account on the Teapigs Wholesale site",
      "",
      "Or if you prefer to sign up by phone, please call the WorldPantry Wholesale Department at: (516)518-4781",
      "",
      "Freight and handling are F.O.B. Newark, CA, Kansas City, MO, or Camp Hill, PA.",
      "",
      "- Mixed or split cases are not allowed.",
    ),
  },
  {
    url: O.marianiGuarantee,
    title: "Satisfaction Guarantee – Mariani",
    organization: "Mariani",
    publishedAt: null,
    observed: true,
    text: lines(
      "+ [Variety Packs](https://mariani.com/collections/variety-packs)",
      "+ [Snack Packs](https://mariani.com/collections/snack-packs)",
      "",
      "# Satisfaction Guarantee",
      "",
      "We've teamed up with WorldPantry.com®, a company dedicated to using the Internet to bring the best foods of the world to your table, and every product purchased from the Mariani website is backed by the WorldPantry.com® Satisfaction Guarantee:",
      "",
      "Our returns center cannot process exchanges.",
      "",
      "- Enclose the slip in the carton and wrap the package securely.",
      "",
      "WorldPantry.com®/Mariani Returns",
      "2917 Whipple Road",
      "Union City, CA 94587",
    ),
  },
  {
    url: O.wpJob,
    title: "WorldPantry.com is looking for Distribution Specialist I – III Starting wage at $17.00 Pay-period bonuses based on Team Performance.",
    organization: "World Pantry",
    publishedAt: null,
    observed: true,
    text: lines(
      "# Distribution Specialist I – III",
      "",
      "Operations Camp Hill, Pennsylvania",
      "",
      "Location: 480 Terminal St, Camp Hill, PA 17011",
      "",
      "World Pantry is a San Francisco Bay Area based e-commerce company partnering with leading food companies to handle their direct-to-consumer e-commerce businesses where we build and manage their official e-commerce webstores.",
      "",
      "Our warehouse associates take ownership for all aspects of picking orders and shipping products to consumers as well as receiving/stocking inbound products onto shelves, performing cycle counts and other work while working closely with your teammates",
      "",
      "## What you'll do",
      "",
      "- Order picking",
      "",
      "## Perks",
      "",
      "- 40% discount on all the food and snacks we sell!",
    ),
  },

  /* ---------------- discovery:snack ---------------- */
  {
    url: O.ypWholesaleBakeries,
    title: "Best 30 Wholesale Bakeries in Oakland, CA with Reviews",
    organization: "yellowpages.com (directory)",
    publishedAt: null,
    observed: true,
    text: lines(
      "- [Find a business](https://www.yellowpages.com/)",
      "- [Write a review](https://www.yellowpages.com/review)",
      "",
      "# Wholesale Bakeries in Oakland, CA",
      "",
      "Showing 1-30 of 41 results",
      "",
      "## 1. Fortune Cookie Factory",
      "",
      "Wholesale Bakeries Cookies & Crackers Bakeries",
      "",
      "15 Years in Business (510) 832-5552",
      "",
      "221 7th St",
      "Oakland, CA 94607",
      "",
      "## 2. Example Wholesale Bread (Fixture listing)",
      "",
      "Wholesale Bakeries Bakeries",
      "",
      "Serving the Oakland Area.",
      "",
      "## 3. Sample Pastry Supply (Fixture listing)",
      "",
      "Wholesale Bakeries Pastry Shops",
      "",
      "Serving the Oakland Area.",
      "",
      "## 4. Test Tortilla Works (Fixture listing)",
      "",
      "Wholesale Bakeries Tortillas",
      "",
      "Serving the Oakland Area.",
    ),
  },
  {
    url: O.ypSomersault,
    title: "Somersault Snack Company - Berkeley, CA 94710",
    organization: "Somersault Snack Company",
    publishedAt: null,
    observed: true,
    text: lines(
      "- [Find a business](https://www.yellowpages.com/)",
      "",
      "# Somersault Snack Company",
      "",
      "YEARS IN BUSINESS **(877) 422-0228**Map & Directions",
      "",
      "Address: 2515 9th St, Berkeley, CA 94710",
    ),
  },
  {
    url: O.tchoConnect,
    title: "Connect",
    organization: "TCHO Chocolate",
    publishedAt: null,
    observed: true,
    text: lines(
      "- [Shop](https://tcho.com/collections/all)",
      "- [Our Factory](https://tcho.com/pages/our-factory)",
      "- [Connect](https://tcho.com/pages/connect)",
      "",
      "# Connect",
      "",
      "## Say hello",
      "",
      "Questions, comments, love letters? [email tcho](mailto:info@tcho.com?subject=Hello,%C2%A0TCHO!)",
      "",
      "## Work with us",
      "",
      "We strive to innovate, to explore new flavors, to create delicious chocolate, and to be socially responsible without any preconceived notions about how things should be done.",
      "",
      "See open roles: [careers](mailto:jobs@tcho.com?subject=Careers)",
      "",
      "TCHO Factory Tours",
      "",
      "We've reopened public tours of our Berkeley chocolate factory.",
      "",
      "## Visit",
      "",
      "3100 San Pablo Avenue",
      "Berkeley, CA 94702",
      "",
      "## Host an event",
      "",
      "Planning a fundraiser? [learn more](mailto:donations@tcho.com?subject=Event%C2%A0Hosting%C2%A0Inquiry)",
    ),
  },
  {
    url: O.ashby,
    title: "Ashby Cracker Works (Fixture) — cracker bakery in Berkeley",
    organization: "Ashby Cracker Works (Fixture)",
    publishedAt: "2026-09-01T00:00:00.000Z",
    observed: true,
    text: lines(
      "Ashby Cracker Works (Fixture)",
      "FIXTURE TEST DATA — fictional business used for offline tests. Not a real company.",
      "Ashby Cracker Works (Fixture) bakes seeded crackers at its own bakery in West Berkeley.",
      "Finished crackers are bagged on a vertical bagging line and the bags are packed into shipping cases by hand.",
      "We share the building with other tenants; our bakery is in Suite 120.",
      "Bakery: 3100 San Pablo Avenue, Suite 120, Berkeley, CA 94702",
      "Bakery office: (510) 555-0131",
    ),
  },

  /* ---------------- discovery:protein ---------------- */
  {
    url: O.portMap,
    title: "Interactive Properties Map",
    organization: "Port of Oakland",
    publishedAt: null,
    observed: true,
    text: lines(
      "# Interactive Properties Map",
      "",
      "Explore the Port's seaport, airport and commercial real estate properties.",
      "",
      "## Cool Port Oakland",
      "",
      "Called Cool Port Oakland, the 280,000-square-foot depot could send 750,000 tons of beef and pork through the Port of Oakland annually.",
      "",
      "Dreisbach Enterprises of Oakland and Carson, Ca-based Lineage Logistics will open a $91 million refrigerated clearinghouse for U.S. meat products.",
      "",
      "Port officials expect Cool Port to significantly increase the volume of those commodities, as well as other perishable foods.",
      "",
      "## Seaport Logistics Complex",
      "",
      "**About the warehouse:** 440,000-square-foot facility that will be the largest distribution facility at any U.S. West Coast Port.",
      "",
      "---",
      "",
      "Port of Oakland",
      "530 Water Street",
      "Oakland, CA 94607",
    ),
  },
  {
    url: O.hodoAbout,
    title: "Our Story — The Tofu Everyone Raves About",
    organization: "Hodo",
    publishedAt: null,
    observed: true,
    text: lines(
      "- [Shop](https://www.hodofoods.com/shop)",
      "- [Our Story](https://www.hodofoods.com/about)",
      "- [Careers](https://www.hodofoods.com/careers)",
      "",
      "# Our Story",
      "",
      "In 2005, John Notz was working on an organic farm and consulting for food businesses while on the lookout for an up-and-coming artisan food company to partner with for the long-term.",
      "",
      "We are a team of food makers and artisans obsessed with handcrafting delicious foods made from plants.",
      "",
      "That means good things for you, like the fact that our tofu has more protein than others you’ve tried.",
      "",
      "![Hodo Team Member Trinh holding a box of Hodo Extra Firm Tofu](https://images.squarespace-cdn.com/content/v1/5b4912ea4611a0da474fd039/1534278946100-IJQYIHEPZ5U5VIC1RXHO/HodoFoods--About-Factory-Trinh.jpg)",
      "",
      "2923 Adeline Street, Oakland, CA, 94608,",
      "",
      "[hello@hodofoods.com](mailto:hello@hodofoods.com \"hello@hodofoods.com\")",
    ),
  },
];

export const OBSERVED_PAGE_BY_URL = new Map(OBSERVED_PAGES.map((p) => [p.url, p]));

/**
 * Plans for scenario "observed" (same step grammar as PLANS in mock-anthropic.mjs). Jobs without an entry here
 * (company:truestory) fall back to the "ok" plan. Search steps list their result URLs before any fetch of them, so
 * every fetched URL is in the conversation, as web fetch requires.
 */
export const OBSERVED_PLANS = {
  "company:marys": [
    { say: "I'll start with the Nevada expansion filing listed in the task." },
    { fetchSeed: /goed\.nv\.gov/i },
    { say: "That PDF could not be read directly, so I'll search for coverage of the plant." },
    { search: "Mary's Gone Crackers Reno Nevada facility address", results: [O.bakingImprovements, O.bakingQuickly, O.marysFaq] },
    { fetch: O.bakingImprovements },
    { fetch: O.bakingQuickly },
    { search: "marysgonecrackers.com contact us phone", results: [O.marysShopContact, O.marysFaq] },
    { fetch: O.marysFaq },
    { fetch: O.marysShopContact },
    { say: "Here is what the sources support.\n\n" },
    { say: "Trade coverage describes Mary's Gone Crackers' Reno plant, where crackers are dropped into an Ishida bagger.", cite: [[O.bakingQuickly, "A Frazier and Son bucket elevator takes the crackers up to a Heat and Control Fastback vibratory hopper where the crackers are dropped into an Ishida bagger and scaling system."]] },
    { say: " The plant produces 42 bags of snacks a minute.", cite: [[O.bakingQuickly, "The plant employs 120 people and produces 42 bags of snacks a minute, said Nate Lindsay, vice president of operations."]] },
    { say: " Madhu Bangalore is the plant's automation engineer.", cite: [[O.bakingImprovements, "Before Madhu Bangalore, automation engineer, arrived at Mary’s Gone Crackers in Reno, Nev., the machinery was not integrated."]] },
    { say: " The company FAQ covers allergens and ingredients.", cite: [[O.marysFaq, "90% of all food allergic reactions in the United States are from peanuts, tree nuts, milk, egg, wheat, soy, fish, shellfish and sesame."]] },
    { say: "\n\nStill unknown: who at the Reno plant owns the step from packaged crackers to shipping cases." },
  ],
  "company:worldpantry": [
    { say: "I'll read the three pages listed in the task, then look for World Pantry's warehouse locations." },
    { search: "World Pantry fulfillment kitting Newark CA", results: [O.wpFulfillment, O.teapigsFaq, O.marianiGuarantee] },
    { fetch: O.wpFulfillment },
    { fetch: O.teapigsFaq },
    { fetch: O.marianiGuarantee },
    { search: "World Pantry warehouse Union City CA Whipple Road jobs", results: [O.wpJob, O.marianiGuarantee] },
    { fetch: O.wpJob },
    { say: "Here is what the sources support.\n\n" },
    { say: "World Pantry provides ecommerce fulfillment for CPG brands and supports kitting for variety packs, custom kits and gifting.", cite: [[O.wpFulfillment, "## Flexibility - Support kitting for variety packs, custom kits and gifting"]] },
    { say: " It also ships temperature-sensitive products such as chocolate.", cite: [[O.wpFulfillment, "## Experts in shipping temperature sensitive products (e.g., chocolate, freeze damage)"]] },
    { say: " teapigs wholesale orders ship F.O.B. Newark, CA — a shipping term that does not say who operates a Newark site.", cite: [[O.teapigsFaq, "Freight and handling are F.O.B. Newark, CA, Kansas City, MO, or Camp Hill, PA."]] },
    { say: " The WorldPantry Wholesale Department's published number is (516) 518-4781.", cite: [[O.teapigsFaq, "Or if you prefer to sign up by phone, please call the WorldPantry Wholesale Department at: (516)518-4781"]] },
    { say: " Mariani returns go to a WorldPantry.com returns address at 2917 Whipple Road, Union City, CA 94587.", cite: [[O.marianiGuarantee, "WorldPantry.com®/Mariani Returns"], [O.marianiGuarantee, "2917 Whipple Road"]] },
    { say: " A World Pantry job posting lists a warehouse at 480 Terminal St, Camp Hill, PA.", cite: [[O.wpJob, "Location: 480 Terminal St, Camp Hill, PA 17011"]] },
    { say: "\n\nStill unknown: who operates the Newark ship point and what work happens there." },
  ],
  "discovery:snack": [
    { say: "I'll look for cracker, snack and bakery plants in Oakland, Alameda, Emeryville and Berkeley." },
    { search: "cracker snack bakery Oakland, CA wholesale", results: [O.ypWholesaleBakeries, FIXTURE.bayline, O.ashby] },
    { fetch: O.ypWholesaleBakeries },
    { fetch: FIXTURE.bayline },
    { fetch: O.ashby },
    { search: "Somersault Snack Co Berkeley 9th Street contact", results: [O.ypSomersault] },
    { fetch: O.ypSomersault },
    { search: "chocolate confectionery factory Berkeley San Pablo Avenue", results: [O.tchoConnect, O.ashby] },
    { fetch: O.tchoConnect },
    { say: "Here is what I found.\n\n" },
    { say: "A wholesale bakery listing in Oakland shows Fortune Cookie Factory at 221 7th St.", cite: [[O.ypWholesaleBakeries, "221 7th St"]] },
    { say: " Bayline Snack Works (Fixture) bakes pretzels and crackers near Jack London Square and packs bags into shipping cases by hand.", cite: [[FIXTURE.bayline, "The bags are packed into shipping cases by hand at the end of the line."]] },
    { say: " Ashby Cracker Works (Fixture) bakes seeded crackers in Suite 120 at 3100 San Pablo Avenue.", cite: [[O.ashby, "Bakery: 3100 San Pablo Avenue, Suite 120, Berkeley, CA 94702"]] },
    { say: " Somersault Snack Company is listed at 2515 9th St, Berkeley.", cite: [[O.ypSomersault, "Address: 2515 9th St, Berkeley, CA 94710"]] },
    { say: " TCHO makes chocolate in Berkeley at 3100 San Pablo Avenue.", cite: [[O.tchoConnect, "We strive to innovate, to explore new flavors, to create delicious chocolate, and to be socially responsible without any preconceived notions about how things should be done."]] },
    { say: "\n\nStill unknown: who owns end-of-line packing at each site." },
  ],
  "discovery:fulfillment": [
    { say: "I'll look for fulfillment, kitting and co-packing sites in Oakland, Alameda, Emeryville and Berkeley." },
    { search: "co-packer kitting fulfillment Oakland CA", results: [FIXTURE.eastshore, O.tchoConnect] },
    { fetch: FIXTURE.eastshore },
    { search: "chocolate maker factory Oakland Alameda Berkeley Emeryville", results: [O.tchoConnect] },
    { fetch: O.tchoConnect },
    { say: "Here is what I found.\n\n" },
    { say: "Eastshore Granola (Fixture) only sells online; a fulfillment partner packs its orders.", cite: [[FIXTURE.eastshore, "Orders are packed and shipped by our fulfillment partner."]] },
    { say: " TCHO makes chocolate at its Berkeley factory on San Pablo Avenue; no page describes kitting or co-packing there.", cite: [[O.tchoConnect, "We strive to innovate, to explore new flavors, to create delicious chocolate, and to be socially responsible without any preconceived notions about how things should be done."]] },
    { say: "\n\nStill unknown: whether any East Bay site assembles kits or variety packs for other brands." },
  ],
  "discovery:protein": [
    { say: "I'll look for meat processors and chilled-food producers in Oakland, Alameda, Emeryville and Berkeley." },
    { search: "meat processor West Oakland facility deli meats", results: [O.portMap, O.hodoAbout, FIXTURE.harbor] },
    { fetch: O.portMap },
    { fetch: O.hodoAbout },
    { fetch: FIXTURE.harbor },
    { say: "Here is what I found.\n\n" },
    { say: "The Port of Oakland's properties map describes Cool Port Oakland, a refrigerated clearinghouse for U.S. meat products.", cite: [[O.portMap, "Dreisbach Enterprises of Oakland and Carson, Ca-based Lineage Logistics will open a $91 million refrigerated clearinghouse for U.S. meat products."]] },
    { say: " Hodo makes tofu in Oakland.", cite: [[O.hodoAbout, "That means good things for you, like the fact that our tofu has more protein than others you’ve tried."]] },
    { say: " Harbor Provisions (Fixture) makes sausages and deli meats at a USDA-inspected plant in Emeryville.", cite: [[FIXTURE.harbor, "Harbor Provisions (Fixture) makes sausages and deli meats at its USDA-inspected plant in Emeryville."]] },
    { say: "\n\nStill unknown: which of these sites packs sealed retail products." },
  ],
};
