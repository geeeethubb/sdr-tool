/**
 * The first research batch, defined in the app (no workbook import needed). Runs 1–3 research the named
 * companies nationwide; runs 4–6 use those briefs to discover comparable East Bay waterfront facilities.
 * Hints are README starting leads to VERIFY — they steer queries and site selection but are never stored
 * as facts on their own.
 */
import type { CompanyResearchInput, DiscoveryInput } from "../types";

export interface BatchRunDefinition {
  slot: number;
  kind: "company_research" | "discovery";
  label: string;
  /** Short label used in the Research tab rows. */
  referenceName: string;
  input: CompanyResearchInput | DiscoveryInput;
  /** Slot whose brief this discovery run depends on. */
  dependsOnSlot?: number;
}

export const FIRST_BATCH_NAME = "First research batch";

export const FIRST_BATCH: BatchRunDefinition[] = [
  {
    slot: 1,
    kind: "company_research",
    label: "Mary’s Gone Crackers — company brief",
    referenceName: "Mary’s Gone Crackers",
    input: {
      query: "Mary's Gone Crackers",
      hints: {
        expectedCity: "Reno",
        expectedState: "NV",
        relatedNames: ["Mary's Gone Crackers, Inc.", "Dare Foods"],
        seedUrls: ["https://goed.nv.gov/wp-content/uploads/2025/08/6-B.-Marys-Gone-Crackers-Inc.-Board-Packet.pdf"],
        extraQueries: [
          "Mary's Gone Crackers Reno Nevada plant",
          "Mary's Gone Crackers Dare Foods expansion Reno",
          "Mary's Gone Crackers manufacturing facility address",
        ],
        operatingQuestion: "Who owns the handoff from packaged crackers to shipping cases?",
        targetRoleHint: "Engineering contact named in the Nevada expansion filing (Dare Foods)",
      },
    } satisfies CompanyResearchInput,
  },
  {
    slot: 2,
    kind: "company_research",
    label: "World Pantry — company brief",
    referenceName: "World Pantry",
    input: {
      query: "World Pantry",
      hints: {
        expectedCity: "Newark",
        expectedState: "CA",
        relatedNames: ["WP Logistics", "WorldPantry.com"],
        seedUrls: [
          "https://www.worldpantry.com/fulfillment.html",
          "https://teapigs.com/pages/wholesale-ordering-and-shipping-faqs",
          "https://mariani.com/pages/satisfaction-guarantee",
        ],
        extraQueries: [
          "WP Logistics Newark California",
          "World Pantry fulfillment kitting Newark CA",
          "World Pantry custom kitting variety packs",
        ],
        operatingQuestion: "Who oversees packing when the same assortment runs for several customers?",
        targetRoleHint: "Fulfillment or kitting operations lead at the Newark operation",
        introductionLeads: ["Mariani"],
      },
    } satisfies CompanyResearchInput,
  },
  {
    slot: 3,
    kind: "company_research",
    label: "True Story Foods — company brief",
    referenceName: "True Story Foods",
    input: {
      query: "True Story Foods",
      hints: {
        expectedCity: "Fairfield",
        expectedState: "CA",
        relatedNames: ["Vero Foods", "Courage Production"],
        seedUrls: [
          "https://www.linkedin.com/company/verofoods",
          "https://courageproduction.com/production/",
          "https://courageproduction.com/contact-us/",
        ],
        extraQueries: [
          "True Story Foods Vero Foods Courage Production",
          "Courage Production Fairfield California plant",
          "Courage Production deli meats sausages co-manufacturing",
        ],
        operatingQuestion: "Which sealed deli products are packed in Fairfield, and who owns getting them into cases?",
        targetRoleHint: "Plant contact at Courage Production (Fairfield)",
      },
    } satisfies CompanyResearchInput,
  },
  {
    slot: 4,
    kind: "discovery",
    label: "East Bay snack & bakery plants like Mary’s Gone Crackers",
    referenceName: "Mary’s Gone Crackers",
    dependsOnSlot: 1,
    input: {
      query: "East Bay snack and commercial bakery plants packing crackers, cookies or comparable dry products into bags, cartons or cases",
      kind: "reference_brief",
      name: "East Bay snack & bakery plants",
      criteriaHint: {
        productTerms: ["crackers", "cookies", "snacks", "baked goods", "bread", "chips", "pretzels", "granola", "chocolate", "confectionery"],
        workSteps: ["bagging", "cartoning", "case packing"],
        facilityTypes: ["production_plant", "co_packer"],
        description:
          "Snack or commercial bakery plants with packaged crackers, cookies or comparable dry products. Look for evidence of bagging, cartoning or secondary case packing.",
      },
    } satisfies DiscoveryInput,
  },
  {
    slot: 5,
    kind: "discovery",
    label: "East Bay fulfillment centers & co-packers like World Pantry",
    referenceName: "World Pantry",
    dependsOnSlot: 2,
    input: {
      query: "East Bay fulfillment centers and co-packers handling physical CPG orders with kitting, variety packs or bundling",
      kind: "reference_brief",
      name: "East Bay fulfillment & co-packing",
      criteriaHint: {
        productTerms: ["consumer packaged goods", "specialty foods", "gift sets"],
        workSteps: ["kitting", "variety packs", "bundling", "order fulfillment", "co-packing"],
        facilityTypes: ["fulfillment_center", "co_packer", "distribution_center"],
        description:
          "Fulfillment centers and co-packers handling physical CPG orders, recurring variety packs, kitting or bundling. A brand selling goods online establishes little about who runs its warehouse.",
      },
    } satisfies DiscoveryInput,
  },
  {
    slot: 6,
    kind: "discovery",
    label: "East Bay protein & chilled-food processors like True Story Foods",
    referenceName: "True Story Foods",
    dependsOnSlot: 3,
    input: {
      query: "East Bay protein or chilled-food processors handling sealed retail packs such as deli meats or sausages",
      kind: "reference_brief",
      name: "East Bay protein & chilled processors",
      criteriaHint: {
        productTerms: ["deli meats", "sausages", "cooked meats", "protein", "chilled foods", "prepared foods"],
        workSteps: ["sealed retail packs", "vacuum sealing", "slicing", "case packing", "refrigerated dispatch"],
        facilityTypes: ["production_plant", "co_packer"],
        description:
          "Protein or chilled-food processors handling sealed retail packs, especially deli meats or sausages. Look for comparable secondary packaging or refrigerated dispatch.",
      },
    } satisfies DiscoveryInput,
  },
];
