/**
 * Presupposition guard (docs/pilot/IMPLEMENTATION_PLAN.md decision 6, B4; assessment C1): a question may name a work
 * step, pack format, process or product only when it is confirmed for the site; otherwise it asks openly. The table
 * mirrors the eight saved-corpus questions with each site's confirmed (published) tags, under invented names.
 */
import { describe, expect, it } from "vitest";
import {
  GENERIC_QUESTION_WORDS,
  STEP_EQUIV,
  chooseQuestion,
  firstUsableQuestion,
  generatedQuestion,
  packingChannel,
  packingQuestion,
  unsupportedPresuppositions,
  usableQuestion,
} from "@/lib/questions";

/** [invented site, stored question, confirmed tags, expected unsupported terms]. */
const CORPUS: [string, string, string[], string[]][] = [
  ["Crackerworks plant", "Who owns the handoff from packaged crackers to shipping cases?", ["crackers", "baking"], ["shipping cases"]],
  ["Pantry Co kitting site", "Who oversees packing when the same assortment runs for several customers?", [], ["variety packs"]],
  [
    "Valley Deli plant",
    "Which sealed deli products are packed in Fairfield, and who owns getting them into cases?",
    ["deli meats", "sausages", "hot dogs", "slicing"],
    ["sealing", "case packing"],
  ],
  ["Harbor Roasters", "Who runs packing for wholesale coffee orders?", ["coffee", "roasting"], []],
  [
    "Harborline Bakery",
    "How are bagged loaves grouped into wholesale orders?",
    ["bread", "baked goods", "baking", "flow wrapping", "slicing", "mixing"],
    ["bagging"],
  ],
  ["Dockside Brewing", "Who owns case handling after a canning run?", ["beer", "brewing", "canning", "cans"], ["shipping cases"]],
  ["Hillcrest Coffee", "Which bag sizes repeat most often across wholesale orders?", ["coffee", "roasting"], ["bags"]],
  ["Cacao Works", "Who handles the step from wrapped bars to retail cases?", ["chocolate", "confectionery", "wrapping", "molding"], ["shipping cases"]],
];

describe("unsupportedPresuppositions: the corpus questions", () => {
  it.each(CORPUS)("%s: %s", (_site, question, confirmed, expected) => {
    expect(unsupportedPresuppositions(question, confirmed)).toEqual(expected);
  });

  it("rejects 7 of the 8 stored questions; only the one naming nothing unconfirmed passes", () => {
    const passing = CORPUS.filter(([, q, c]) => usableQuestion(q, c) !== null).map(([site]) => site);
    expect(passing).toEqual(["Harbor Roasters"]);
  });
});

describe("unsupportedPresuppositions: rules", () => {
  it("accepts the open bakery question with bread confirmed (only the product is named)", () => {
    expect(unsupportedPresuppositions("How do finished loaves get packed for wholesale orders today?", ["bread"])).toEqual([]);
  });

  it("an unconfirmed product is a presupposition too", () => {
    expect(unsupportedPresuppositions("How do finished loaves get packed for wholesale orders today?", [])).toEqual(["bread"]);
  });

  it("a yes/no question may name the one unconfirmed step it asks about", () => {
    expect(unsupportedPresuppositions("Is bagging done at this site?", [])).toEqual([]);
    expect(unsupportedPresuppositions("Do you bag and case pack here?", []).length).toBeGreaterThan(1);
  });

  it("a question that offers alternatives (A, B or C?) asks; it presupposes none of them", () => {
    const q = "What happens at the Harborview location — production, co-packing or fulfillment?";
    expect(unsupportedPresuppositions(q, [])).toEqual([]);
    expect(unsupportedPresuppositions("What happens at this address — production, co-packing or fulfillment?", [])).toEqual([]);
    expect(unsupportedPresuppositions("How do finished goods leave the site: bags, cases or kits?", [])).toEqual([]);
    expect(usableQuestion(q, [])).toBe(q);
  });

  it("a term before the alternatives clause is still a presupposition", () => {
    expect(unsupportedPresuppositions("Who runs bagging and case packing — day or night shift?", []).sort()).toEqual(["bagging", "case packing"]);
    expect(unsupportedPresuppositions("How are bagged loaves grouped into cases — by hand or on a machine?", []).length).toBeGreaterThan(0);
    // A long clause is not a short list of alternatives.
    expect(unsupportedPresuppositions("What happens next — do the bagged loaves go into cases or onto pallets?", []).length).toBeGreaterThan(0);
  });

  it("a site with bagging and case packing confirmed may ask about bagged loaves and cases (positive control)", () => {
    expect(unsupportedPresuppositions("How are bagged loaves packed into cases?", ["bagging", "case packing", "bread"])).toEqual([]);
  });

  it("a step is supported by its format partner and vice versa", () => {
    expect(unsupportedPresuppositions("Who handles the bags after filling?", ["bagging", "filling"])).toEqual([]);
    expect(unsupportedPresuppositions("How does bagging work after filling?", ["bags", "filling"])).toEqual([]);
    expect(unsupportedPresuppositions("Who builds the shipping cases?", ["case packing"])).toEqual([]);
  });

  it('ignores "in case", "use case" and "case study"', () => {
    expect(unsupportedPresuppositions("Just in case, what is your use case?", [])).toEqual([]);
    expect(unsupportedPresuppositions("Could your line be a case study for us?", [])).toEqual([]);
  });

  it("never checks the generic words", () => {
    for (const w of ["pack", "packed", "packing", "packaging", "shipping", "ship", "orders", "wholesale", "line", "finished", "product", "products"]) {
      expect(GENERIC_QUESTION_WORDS.has(w), w).toBe(true);
    }
    expect(unsupportedPresuppositions("How does finished product get packed for shipping today?", [])).toEqual([]);
  });

  it("STEP_EQUIV keeps the pairs the guard relies on", () => {
    expect(STEP_EQUIV.bags).toBe("bagging");
    expect(STEP_EQUIV["shipping cases"]).toBe("case packing");
    expect(STEP_EQUIV.cans).toBe("canning");
    expect(STEP_EQUIV.cartons).toBe("cartoning");
    expect(STEP_EQUIV.kits).toBe("kitting");
    expect(STEP_EQUIV["variety packs"]).toBe("kitting");
    expect(STEP_EQUIV.pallets).toBe("palletizing");
    expect(STEP_EQUIV["sealed retail packs"]).toBe("sealing");
  });
});

describe("usableQuestion / firstUsableQuestion", () => {
  it("trims, and returns null for empty input or a presupposing question", () => {
    expect(usableQuestion("  Who runs packing for wholesale coffee orders?  ", ["coffee"])).toBe("Who runs packing for wholesale coffee orders?");
    expect(usableQuestion("", [])).toBeNull();
    expect(usableQuestion(null, [])).toBeNull();
    expect(usableQuestion("How are bagged loaves grouped into wholesale orders?", ["bread"])).toBeNull();
  });

  it("returns the first usable candidate in order", () => {
    expect(firstUsableQuestion([null, "How are bagged loaves grouped into wholesale orders?", "How do finished loaves get packed for wholesale orders today?"], ["bread"])).toBe(
      "How do finished loaves get packed for wholesale orders today?",
    );
    expect(firstUsableQuestion(["How are bagged loaves grouped?"], ["bread"])).toBeNull();
  });
});

describe("packingQuestion / packingChannel", () => {
  it("words the open question with verb agreement and the channel", () => {
    expect(packingQuestion({ product: "loaves", channel: "wholesale orders" })).toBe("How do finished loaves get packed for wholesale orders today?");
    expect(packingQuestion({ product: "bread", plural: false, channel: "shipping" })).toBe("How does finished bread get packed for shipping today?");
    expect(packingQuestion({ product: null })).toBe("How does finished product get packed for shipping today?");
  });

  it("uses wholesale orders only when a text mentions wholesale or retail partners", () => {
    expect(packingChannel(["Wholesale inquiries: call the bakery"])).toBe("wholesale orders");
    expect(packingChannel([null, "We ship to retail partners nationwide"])).toBe("wholesale orders");
    expect(packingChannel(["Fresh bread daily", undefined])).toBe("shipping");
    expect(packingChannel([])).toBe("shipping");
  });
});

describe("chooseQuestion: the one fixed order", () => {
  const confirmed = ["bread", "baking", "mixing"];

  it("a usable stored question beats the hint", () => {
    expect(
      chooseQuestion({ stored: ["How do finished loaves get packed for wholesale orders today?"], hint: "What happens to finished product at the end of the line?", confirmed }),
    ).toBe("How do finished loaves get packed for wholesale orders today?");
  });

  it("an unusable stored question falls through to a usable hint", () => {
    expect(chooseQuestion({ stored: ["How are bagged loaves grouped into wholesale orders?"], hint: "What happens to finished bread at the end of the line?", confirmed })).toBe(
      "What happens to finished bread at the end of the line?",
    );
  });

  it("both unusable → packingQuestion with the confirmed product, its plural and the channel from the quotes", () => {
    expect(
      chooseQuestion({
        stored: ["How are bagged loaves grouped into wholesale orders?"],
        hint: "Who owns getting the bags into cases?",
        confirmed: [...confirmed, "loaves"],
        product: "loaves",
        channelTexts: ["Our wholesale team delivers every morning."],
      }),
    ).toBe("How do finished loaves get packed for wholesale orders today?");
  });

  it("no product → finished product, shipping by default", () => {
    expect(chooseQuestion({ stored: [], hint: null, confirmed: [] })).toBe("How does finished product get packed for shipping today?");
  });
});

describe("generatedQuestion / chooseQuestion step 3 (BC6: step questions only for confirmed steps)", () => {
  it("a confirmed case step with a product asks about cases (positive control)", () => {
    expect(generatedQuestion({ confirmed: ["crackers", "bagging", "case packing"], product: "crackers" })).toBe(
      "Once the crackers are packed, how do they get into shipping cases?",
    );
    expect(chooseQuestion({ stored: [], confirmed: ["coffee", "case packing"], product: "coffee" })).toBe("Once the coffee is packed, how does it get into shipping cases?");
  });

  it("kit and pallet questions only for confirmed kitting / palletizing", () => {
    expect(generatedQuestion({ confirmed: ["kitting"] })).toBe("Who oversees packing when the same assortment runs for several customers?");
    expect(generatedQuestion({ confirmed: ["palletizing"] })).toBe("How does finished product get onto pallets at the end of the line today?");
    expect(unsupportedPresuppositions("How does finished product get onto pallets at the end of the line today?", ["palletizing"])).toEqual([]);
  });

  it("a step named only in the trigger list but not confirmed never survives the guard", () => {
    // Cartons confirmed, case packing not: the shipping-cases question is not offered.
    expect(generatedQuestion({ confirmed: ["crackers", "cartoning"], product: "crackers" })).toBe("How do finished crackers get packed for shipping today?");
    expect(generatedQuestion({ confirmed: ["bread"], steps: ["case packing"], product: "bread", channel: "wholesale orders" })).toBe(
      "How does finished bread get packed for wholesale orders today?",
    );
  });
});
