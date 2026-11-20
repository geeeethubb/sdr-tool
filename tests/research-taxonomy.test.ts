import { describe, expect, it } from "vitest";
import corpus from "@/lib/saved/corpus.json";
import { FIRST_BATCH } from "@/lib/batch/definitions";
import type { DiscoveryInput } from "@/lib/types";
import { PROCESS_FILTERS } from "@/lib/types";
import {
  TAXONOMY,
  canonicalValues,
  expandTerms,
  familiesOf,
  findTaxonomyHits,
  kindsOf,
  lookupTerm,
  matchTaxonomy,
  phraseVariants,
  quoteAround,
} from "@/lib/research/taxonomy";

type CorpusTag = { kind: string; value: string; status: string; quote?: string };
const corpusTags: CorpusTag[] = (corpus as unknown as { facilities: { tags: CorpusTag[] }[] }).facilities.flatMap((f) => f.tags);

/** Saved tags whose quote supports the tag by interpretation rather than wording. */
const INTERPRETIVE = new Set([
  "product|baked goods", // "bakes bread and pastries" — pastries is its own value
  "process|canning", // "They couldn't can beer" — the verb "can" is too ambiguous to match
]);

describe("taxonomy vocabulary", () => {
  it("uses canonical lowercase values and unique (kind, value) pairs", () => {
    const seen = new Set<string>();
    for (const e of TAXONOMY) {
      expect(e.value).toBe(e.value.toLowerCase().trim());
      const key = `${e.kind}|${e.value}`;
      expect(seen.has(key), key).toBe(false);
      seen.add(key);
      if (e.kind === "product") expect(e.family, e.value).toBeTruthy();
    }
  });

  it("contains every tag value used in the saved corpus, with the same kind", () => {
    expect(corpusTags.length).toBeGreaterThan(20);
    for (const t of corpusTags) {
      expect(
        TAXONOMY.some((e) => e.kind === t.kind && e.value === t.value),
        `${t.kind}:${t.value}`,
      ).toBe(true);
    }
  });

  it("finds each published saved tag in its own quote (except documented interpretive tags)", () => {
    for (const t of corpusTags) {
      if (!t.quote) continue;
      const key = `${t.kind}|${t.value}`;
      const found = matchTaxonomy(t.quote).some((x) => x.kind === t.kind && x.value === t.value);
      if (INTERPRETIVE.has(key)) continue;
      expect(found, `${key} in "${t.quote}"`).toBe(true);
    }
  });

  it("resolves every first-batch criteria term (product terms and work steps)", () => {
    for (const def of FIRST_BATCH) {
      const hint = (def.input as DiscoveryInput).criteriaHint;
      if (!hint) continue;
      for (const term of [...(hint.productTerms ?? []), ...(hint.workSteps ?? [])]) {
        expect(lookupTerm(term).length, `slot ${def.slot}: ${term}`).toBeGreaterThan(0);
      }
    }
  });

  it("has a process entry for every ChemE process filter shown in the UI", () => {
    for (const p of PROCESS_FILTERS) {
      expect(TAXONOMY.some((e) => e.kind === "process" && e.value === p), p).toBe(true);
    }
    for (const p of ["molding", "extrusion", "fermentation"]) {
      expect(TAXONOMY.some((e) => e.kind === "process" && e.value === p), p).toBe(true);
    }
  });

  it("groups products into the documented families", () => {
    const fam = (v: string) => TAXONOMY.find((e) => e.kind === "product" && e.value === v)?.family;
    for (const v of ["crackers", "cookies", "biscuits", "snacks", "chips", "pretzels", "granola", "bread", "baked goods", "pastries", "tortillas"])
      expect(fam(v), v).toBe("dry_snack_bakery");
    for (const v of ["chocolate", "candy", "confectionery"]) expect(fam(v), v).toBe("confectionery");
    for (const v of ["coffee", "tea"]) expect(fam(v), v).toBe("coffee_tea");
    for (const v of ["beer", "wine", "kombucha", "juice", "spirits", "soda", "sparkling water"]) expect(fam(v), v).toBe("beverage");
    for (const v of ["deli meats", "sausages", "hot dogs", "cooked meats", "bacon", "poultry", "seafood", "fresh pork", "prepared foods", "chilled foods", "protein"])
      expect(fam(v), v).toBe("protein_chilled");
    for (const v of ["consumer packaged goods", "specialty foods", "gift sets", "subscription boxes", "ecommerce orders"]) expect(fam(v), v).toBe("cpg_fulfillment");
    for (const v of ["detergents", "cleaning products", "cosmetics", "personal care"]) expect(fam(v), v).toBe("household_personal");
  });
});

describe("matchTaxonomy", () => {
  it("returns one tag per (kind, value) with a verbatim quote", () => {
    const text = "We bake crackers. More crackers are bagged and packed into cases. Crackers again.";
    const tags = matchTaxonomy(text);
    const crackers = tags.filter((t) => t.kind === "product" && t.value === "crackers");
    expect(crackers).toHaveLength(1);
    expect(crackers[0].quote).toBe("We bake crackers.");
    expect(tags.some((t) => t.kind === "work_step" && t.value === "bagging")).toBe(true);
    expect(tags.some((t) => t.kind === "process" && t.value === "bagging")).toBe(true);
    expect(tags.some((t) => t.kind === "work_step" && t.value === "case packing")).toBe(true);
    for (const t of tags) expect(t.quote.length).toBeLessThanOrEqual(300);
  });

  it("is case-insensitive, plural-tolerant and treats hyphens and spaces alike", () => {
    expect(matchTaxonomy("One CRACKER").some((t) => t.value === "crackers")).toBe(true);
    expect(matchTaxonomy("a smoked sausage").some((t) => t.value === "sausages")).toBe(true);
    expect(matchTaxonomy("fresh pastry daily").some((t) => t.value === "pastries")).toBe(true);
    expect(matchTaxonomy("We are a co packer").some((t) => t.value === "co-packing")).toBe(true);
    expect(matchTaxonomy("vacuum-sealed retail packs").map((t) => `${t.kind}:${t.value}`)).toEqual(
      expect.arrayContaining(["work_step:sealing", "process:sealing", "pack_format:sealed retail packs"]),
    );
    expect(matchTaxonomy("pick-and-pack services").some((t) => t.value === "order fulfillment")).toBe(true);
  });

  it("respects word boundaries and exclusions", () => {
    const tags = (s: string) => matchTaxonomy(s).map((t) => `${t.kind}:${t.value}`);
    expect(tags("Our cartoning line")).not.toContain("pack_format:cartons");
    expect(tags("Our cartoning line")).toContain("work_step:cartoning");
    expect(tags("depalletizing cans")).not.toContain("work_step:palletizing");
    expect(tags("We can help with that")).not.toContain("pack_format:cans");
    expect(tags("chocolate chip cookies")).not.toContain("product:chips");
    expect(tags("chocolate chip cookies")).toContain("product:cookies");
    expect(tags("protein bars and protein powder")).not.toContain("product:protein");
    expect(tags("Mail to PO Box 12")).not.toContain("pack_format:boxes");
    expect(tags("apple pie filling")).not.toContain("process:filling");
    expect(tags("The bottle filling line")).toContain("process:filling");
    expect(tags("a press kit for media")).not.toContain("pack_format:kits");
    expect(tags("teamwork and steam")).not.toContain("product:tea");
    expect(tags("wholesale prices")).not.toContain("product:beer");
  });

  it("findTaxonomyHits orders by first occurrence and reports offsets", () => {
    const text = "Coffee roasting first, then bagging.";
    const hits = findTaxonomyHits(text);
    expect(hits[0].value).toBe("coffee");
    for (const h of hits) expect(text.slice(h.index, h.index + h.matched.length)).toBe(h.matched);
  });

  it("treats the industry classification 'Cookie and Cracker Manufacturing' as baking evidence, not a product claim", () => {
    const tags = matchTaxonomy("DESCRIPTION OF COMPANY'S NEVADA OPERATIONS Cookie and Cracker Manufacturing").map((t) => `${t.kind}:${t.value}`);
    expect(tags).toEqual(["process:baking"]);
  });

  it("ignores website cookie notices", () => {
    const tags = (s: string) => matchTaxonomy(s).map((t) => `${t.kind}:${t.value}`);
    expect(tags("By clicking Continue, you agree to LinkedIn’s User Agreement, Privacy Policy, and Cookie Policy.")).not.toContain("product:cookies");
    expect(tags("This website uses cookies to improve your experience. Accept all cookies")).not.toContain("product:cookies");
    expect(tags("We bake chocolate chip cookies and pack them into cartons.")).toContain("product:cookies");
  });

  it("handles empty input", () => {
    expect(matchTaxonomy("")).toEqual([]);
  });
});

describe("term helpers", () => {
  it("expandTerms returns canonical values first, then synonyms, deduped; unknown terms pass through", () => {
    const x = expandTerms(["case packing", "Case Packing", "flux capacitors"]);
    expect(x[0]).toBe("case packing");
    expect(x).toContain("case packer");
    expect(x).toContain("secondary packaging");
    expect(x).toContain("packed into cases");
    expect(x.filter((t) => t === "case packing")).toHaveLength(1);
    expect(x).toContain("flux capacitors");
  });

  it("expandTerms resolves synonyms to their entry (vacuum sealing → sealing)", () => {
    const x = expandTerms(["vacuum sealing"]);
    expect(x[0]).toBe("sealing");
    expect(x).toContain("vacuum sealed");
  });

  it("familiesOf maps canonical values and synonyms to families", () => {
    expect(familiesOf(["crackers", "deli meats"])).toEqual(["dry_snack_bakery", "protein_chilled"]);
    expect(familiesOf(["sausage"])).toEqual(["protein_chilled"]);
    expect(familiesOf(["case packing", "unknown thing"])).toEqual([]);
    expect(familiesOf(["kombucha", "coffee", "gift sets"])).toEqual(["beverage", "coffee_tea", "cpg_fulfillment"]);
  });

  it("kindsOf / canonicalValues", () => {
    expect(kindsOf("bagging").sort()).toEqual(["process", "work_step"]);
    expect(canonicalValues("cracker")).toEqual(["crackers"]);
    expect(canonicalValues("vacuum packed")).toEqual(["sealed retail packs"]);
  });

  it("phraseVariants keeps risky words exact", () => {
    expect(phraseVariants("cans")).toEqual(["cans"]);
    expect(phraseVariants("chips")).toEqual(["chips"]);
    expect(phraseVariants("boxes")).toContain("box");
    expect(phraseVariants("pastries")).toContain("pastry");
    expect(phraseVariants("bagging")).toEqual(["bagging"]);
  });
});

describe("quoteAround", () => {
  it("returns the containing sentence when it fits", () => {
    const t = "First sentence here. The plant at 9480 N. Virginia St. makes crackers. Last one.";
    const i = t.indexOf("crackers");
    expect(quoteAround(t, i, i + 8)).toBe("The plant at 9480 N. Virginia St. makes crackers.");
  });

  it("windows long sentences to ≤300 chars on word boundaries, keeping the match", () => {
    const words = Array.from({ length: 200 }, (_, i) => `word${i}`).join(" ");
    const t = `${words} crackers ${words}`;
    const i = t.indexOf("crackers");
    const q = quoteAround(t, i, i + 8);
    expect(q.length).toBeLessThanOrEqual(300);
    expect(q).toContain("crackers");
    expect(t.replace(/\s+/g, " ")).toContain(q);
    expect(q.startsWith("word")).toBe(true);
    expect(/word\d+$/.test(q)).toBe(true);
  });
});
