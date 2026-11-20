/**
 * Wave 2 P4 (server side): a saved-search row held because its site's identity is unresolved leads with the identity
 * problem — its collapsed-row clause (shortReason) is the identity reason and its opening question asks who operates
 * the site — while the stored match reason (the product claim) is kept unchanged for Details. A named business with a
 * single listing (positive control) keeps its own reason. TEST DATA ONLY: invented businesses; temp databases.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/lib/db";
import { revalidateWorkspace } from "@/lib/review/revalidate";
import { getSavedSearchView } from "@/lib/research/discovery";
import { reviewDb, seedSite } from "./helpers/review";

const NOW = new Date("2026-11-19T18:00:00.000Z");
const IDENTITY_QUESTION = /^(?:Who operates (?:the site at )?.+, and what work happens there\?|Is this .+ at .+\?)$/;

let db: DB;
let cleanup: () => void;

beforeEach(() => {
  ({ db, cleanup } = reviewDb());
});
afterEach(() => cleanup());

function savedList(facilityIds: string[]): string {
  const ts = "2026-11-18T18:00:00.000Z";
  const criteria = { productTerms: [], workSteps: [], facilityTypes: [], description: "", excludeOrgIds: [], excludeNames: [], excludeDomains: [], derivedFrom: { briefId: null, facts: [] } };
  db.prepare(
    `INSERT INTO saved_searches (id, name, query_text, input_kind, criteria_json, status, provenance, result_count, executed_at, created_at, updated_at)
     VALUES ('ss_held', 'Held test list', 'Held test list', 'saved_records', ?, 'succeeded', 'fixture', ?, ?, ?, ?)`,
  ).run(JSON.stringify(criteria), facilityIds.length, ts, ts, ts);
  facilityIds.forEach((fid, i) =>
    db
      .prepare(
        `INSERT INTO search_results (id, saved_search_id, facility_id, rank, match_kind, match_reason, provenance, created_at)
         VALUES (?, 'ss_held', ?, ?, 'company_peer', 'Bakes crackers and packs bags into cases at this site. Volume is unknown.', 'fixture', ?)`,
      )
      .run(`sr_held_${i}`, fid, i + 1, ts),
  );
  return "ss_held";
}

describe("rows held for an unresolved identity lead with the identity problem", () => {
  it("directory page and returns-policy address: identity reason as the row clause, identity question as the opener; the product reason is kept", () => {
    const directory = seedSite(db, {
      name: "Best 30 Wholesale Bakeries in Testville, CA with Reviews — Oakland site",
      org: { name: "Best 30 Wholesale Bakeries in Testville, CA with Reviews" },
      address: "530 Test Water Street",
      zip: "94607",
      source: { url: "https://www.yellowpages.com/testville-ca/wholesale-bakeries", title: "Best 30 Wholesale Bakeries in Testville, CA with Reviews" },
      addressQuote: "Fortune Test Factory 530 Test Water Street Oakland, CA 94607",
      phone: { raw: "510-555-0130", routeType: "company_line", label: "Listed number" },
    });
    const returns = seedSite(db, {
      name: "Harbor Test Pantry — Union City site",
      org: { name: "Harbor Test Pantry", domain: "harborpantry.example" },
      address: "77 Test Returns Way",
      city: "Union City",
      zip: "94587",
      website: "https://harborpantry.example",
      source: { url: "https://harborpantry.example/pages/returns-policy", title: "Returns policy — Harbor Test Pantry" },
      addressQuote: "Send returns to Harbor Test Pantry, 77 Test Returns Way, Union City, CA 94587",
      phone: { raw: "510-555-0132", routeType: "company_line", label: "Customer service" },
    });
    const listing = seedSite(db, {
      name: "Somerset Test Snacks — Berkeley site",
      org: { name: "Somerset Test Snacks" },
      address: "900 Test Gilman St",
      city: "Berkeley",
      zip: "94710",
      source: { url: "https://www.yellowpages.com/berkeley-ca/mip/somerset-test-snacks-184181", title: "Somerset Test Snacks - Berkeley, CA 94710" },
      addressQuote: "Somerset Test Snacks 900 Test Gilman St Berkeley, CA 94710",
      phone: { raw: "510-555-0131", routeType: "company_line", label: "Listed number" },
    });
    const search = savedList([directory.facilityId, returns.facilityId, listing.facilityId]);
    revalidateWorkspace(db, NOW);
    const view = getSavedSearchView(db, search)!;
    const row = (fid: string) => view.results.find((r) => r.facility.id === fid)!;

    for (const fid of [directory.facilityId, returns.facilityId]) {
      const r = row(fid);
      expect(r.reviewStatus, fid).toBe("needs_review");
      const codes = [...(r.reviewReasons ?? [])].map((x) => x.code);
      expect(codes.some((c) => ["directory_or_map_page", "unresolved_identity", "returns_or_policy_address", "site_unverified", "operator_conflict", "event_or_post_address"].includes(c)), fid).toBe(true);
      // The collapsed-row clause is the identity problem, never the product claim.
      expect(r.shortReason, fid).not.toMatch(/crackers/i);
      expect((r.reviewReasons ?? []).some((x) => x.text.startsWith(r.shortReason!.replace(/…$/, ""))), fid).toBe(true);
      // The opener verifies who is at the site before any packing question.
      expect(r.openingQuestion, fid).toMatch(IDENTITY_QUESTION);
      // The stored match reason is kept for Details.
      expect(r.matchReason, fid).toBe("Bakes crackers and packs bags into cases at this site. Volume is unknown.");
    }
    expect(row(directory.facilityId).openingQuestion).toContain("530 Test Water Street");
    expect(row(returns.facilityId).openingQuestion).toContain("77 Test Returns Way");

    // Positive control: a named business on a single listing is not held and keeps its own reason.
    const ok = row(listing.facilityId);
    expect(ok.reviewStatus).toBe("eligible");
    expect(ok.shortReason).toBe("Bakes crackers and packs bags into cases at this site.");
  });
});
