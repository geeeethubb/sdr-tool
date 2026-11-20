/**
 * Wave 2 polish: eligibility and wording that must agree across Matches, the facility record and campaigns.
 *   P4 — a row held for an unresolved identity leads with the identity problem and the question that resolves it
 *        (never a product claim); a duplicate hold reads its duplicate reason; the original reason stays in Details.
 *   P7 — the record labels live in src/lib/client/vocabulary.ts (the old local maps are re-exports, not copies).
 *   P8 — FacilityCard.callable only says a route exists: held (needs_review) and linked records are never counted
 *        callable, never offered for bulk adds from their record, and never shown with a callable number.
 *   P9 — no numeric lead score in the rendered UI.
 * TEST DATA ONLY: "(Fixture)" names on .fixture.example domains, 555-01xx numbers.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  FACILITY_RELATION_LABEL,
  LEAD_LABEL,
  PHONE_KIND_LABEL as VOCAB_PHONE_KIND_LABEL,
  REFERENCE_BASIS_LABEL as VOCAB_REFERENCE_BASIS_LABEL,
  REVIEW_DECISION_LABEL,
  TERRITORY_METHOD_LABEL,
  leadReviewReason,
  orderReviewReasons,
} from "@/lib/client/vocabulary";
import { applyFilters, EMPTY_FILTERS, filterOptions, groupResults, heldReason, isCallable } from "@/components/research/searchFilters";
import { REFERENCE_BASIS_LABEL } from "@/components/research/labels";
import { PHONE_KIND_LABEL } from "@/components/facility/contactModel";
import { addBlockedReason, primaryMatchLine, relationLabel } from "@/components/facility/facilityModel";
import { memberReadiness } from "@/components/campaigns/messages";
import { heldShortReason } from "@/lib/research/discovery";
import { identityQuestion } from "@/lib/talktrack";
import { tsxRenderer } from "./workflow-render-tsx";
import { BAYLINE, DIRECTORY, card, result } from "./ui-research-matches-fixtures";
import { matchReason } from "./ui-brief-render-fixtures";

const ROOT = path.resolve(__dirname, "..");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();

const IDENTITY = { code: "directory_or_map_page", text: "Identity unresolved: “Best 30 Wholesale Bakeries” (directory.fixture.example) is a directory page, not one business." };
const WEAK = { code: "weak_evidence_only", text: "Only a menu link mentions crackers." };
const DUP = { code: "possible_duplicate", text: "Possible duplicate of Cocoa Works (Fixture) (same street address; same website). Confirm whether this is the same site." };

describe("P4: held rows lead with the identity problem", () => {
  it("orders review reasons identity → duplicate → the rest, each text once", () => {
    expect(orderReviewReasons([WEAK, DUP, IDENTITY, WEAK]).map((r) => r.code)).toEqual(["directory_or_map_page", "possible_duplicate", "weak_evidence_only"]);
    expect(leadReviewReason([WEAK, DUP])?.code).toBe("possible_duplicate");
    expect(leadReviewReason([])).toBeNull();
    expect(leadReviewReason(null)).toBeNull();
  });

  it("a held identity row reads its review reason and the identity question, never the product claim", () => {
    const r = result(
      { reviewStatus: "needs_review", reviewReasons: [WEAK, IDENTITY], openingQuestion: "How do crackers get into shipping cases today?" },
      { id: "fac_dir2", addressLine: "530 Water Street", city: "Oakland", reviewStatus: "needs_review" },
    );
    const h = heldReason(r);
    expect(h).toMatchObject({ lead: IDENTITY.text, identity: true, duplicate: false, more: [WEAK.text] });
    // The packing opener is not an identity question: the identity question is built from the site's address.
    expect(h.question).toBe("Who operates the site at 530 Water Street in Oakland, and what work happens there?");
    expect(h.question).toBe(identityQuestion({ street: "530 Water Street", city: "Oakland" }));
    // The server's identity opener (with a suggested name) is used as is.
    expect(heldReason({ ...r, openingQuestion: "Is this Fortune Bakery (Fixture) at 530 Water Street in Oakland?" }).question).toBe(
      "Is this Fortune Bakery (Fixture) at 530 Water Street in Oakland?",
    );
  });

  it("a duplicate hold reads its duplicate reason (the facility's reason leads the result's weak-evidence note)", () => {
    const r = result({ reviewStatus: "needs_review", reviewReasons: [WEAK] }, { id: "fac_dup", reviewStatus: "needs_review", reviewReasons: [DUP] });
    expect(heldReason(r)).toMatchObject({ lead: DUP.text, duplicate: true, identity: false, question: null, more: [WEAK.text] });
  });

  it("the review row leads with the identity reason and question; the original match reason is kept in Details", () => {
    const row = { ...DIRECTORY, reviewReasons: [WEAK, IDENTITY], matchReason: "Bakes crackers and packs bags into cases (directory.fixture.example, dated Nov 18, 2026)." };
    const html = tsxRenderer("src/components/research/MatchRows.tsx")("ReviewRow", { r: row, searchId: "ss_snack", dateFallback: null, now: new Date("2026-11-19T12:00:00Z") });
    const reasonCell = text(html.slice(html.indexOf('data-field="review-reason"'), html.indexOf('data-field="route"')));
    expect(reasonCell).toContain(
      `Needs review ${IDENTITY.text} Ask first: “${identityQuestion({ street: DIRECTORY.facility.addressLine, city: DIRECTORY.facility.city })}”`,
    );
    expect(reasonCell).not.toContain("Bakes crackers");
    expect(html).toContain('data-held="identity"');
    const details = text(html.slice(html.indexOf('data-field="details"')));
    expect(details).toContain(`Also held because ${WEAK.text}`);
    expect(details).toContain("Original match reason Hand case packing — Bakes crackers and packs bags into cases");
    // No packing opener is offered while the site's identity is unresolved.
    expect(details).not.toContain("How do bagged crackers get into shipping cases");
  });

  it("server: the collapsed-row clause of an identity hold is the identity problem; other rows keep their match reason", () => {
    expect(heldShortReason("needs_review", [WEAK, IDENTITY])).toBe("Identity unresolved: “Best 30 Wholesale Bakeries” (directory.fixture.example) is a directory page, not one business.");
    expect(heldShortReason("needs_review", [WEAK, DUP])).toBeNull();
    expect(heldShortReason("eligible", [IDENTITY])).toBeNull();
  });

  it("the facility record's match line leads with the identity reason too", () => {
    const m = matchReason("ss_snack", { searchName: "East Bay snack & bakery plants", sharedWorkflow: "Case packing", reason: "Bakes crackers.", reviewStatus: "needs_review", reviewReasons: [WEAK, IDENTITY] });
    expect(primaryMatchLine([m], "search:ss_snack")).toMatchObject({ text: IDENTITY.text, workflow: null, held: true, fromSearch: true });
    const ok = matchReason("ss_snack", { sharedWorkflow: "Case packing", reason: "Packs cases by hand (example.fixture.example, dated Nov 18, 2026). Volume unknown." });
    // Only the source domain leaves the citation; the date and its kind stay with the claim (spec §2 historical qualifiers).
    expect(primaryMatchLine([ok], null)).toMatchObject({ text: "Packs cases by hand (dated Nov 18, 2026).", workflow: "Case packing", held: false, fromSearch: false });
    expect(primaryMatchLine([], null)).toBeNull();
  });
});

describe("P7: one vocabulary for record labels", () => {
  it("the old local maps are the vocabulary maps themselves", () => {
    expect(REFERENCE_BASIS_LABEL).toBe(VOCAB_REFERENCE_BASIS_LABEL);
    expect(PHONE_KIND_LABEL).toBe(VOCAB_PHONE_KIND_LABEL);
    expect(relationLabel("same_site")).toBe(FACILITY_RELATION_LABEL.same_site);
    expect(LEAD_LABEL.meeting_booked).toBe("Meeting booked");
    expect(TERRITORY_METHOD_LABEL.geocode).toBe("Geocoded point");
    expect(REVIEW_DECISION_LABEL.unlink).toBe("Marked a different site");
  });

  it("no component keeps its own copy of these maps", () => {
    const files = ["src/components/facility/FacilityDetail.tsx", "src/components/facility/FacilityParts.tsx", "src/components/facility/ReviewBanner.tsx", "src/components/facility/facilityModel.ts"];
    for (const f of files) {
      const src = fs.readFileSync(path.join(ROOT, f), "utf8");
      expect(src, f).not.toMatch(/const (LEAD_LABEL|METHOD_LABEL|REF_KIND_LABEL|RELATION_LABEL|DECISION_WORD)\b/);
    }
    const members = fs.readFileSync(path.join(ROOT, "src/components/campaigns/CampaignMembers.tsx"), "utf8");
    expect(members).not.toMatch(/>(Meeting booked|Disqualified)</);
  });
});

describe("P8: held and linked records are never callable or bulk-added", () => {
  const ok = result({ id: "r_ok", reviewStatus: "eligible" }, { id: "fac_ok" });
  const held = result({ id: "r_held", reviewStatus: "needs_review", reviewReasons: [IDENTITY] }, { id: "fac_held", reviewStatus: "needs_review", callable: true });
  const linkedOrphan = result({ id: "r_link", reviewStatus: "eligible" }, { id: "fac_link", reviewStatus: "linked", callable: true, linkedTo: { facilityId: "fac_elsewhere", name: "Main (Fixture)" } });
  const removed = result({ id: "r_gone", reviewStatus: "unsupported" }, { id: "fac_gone", callable: true });

  it("isCallable needs a callable route at a settled facility (FacilityCard.callable alone is not enough)", () => {
    expect(isCallable(ok)).toBe(true);
    expect(held.facility.callable).toBe(true);
    expect(isCallable(held)).toBe(false);
    expect(isCallable(linkedOrphan)).toBe(false);
    expect(isCallable(removed)).toBe(false);
    expect(isCallable(result({ reviewStatus: "eligible" }, { dnc: true, callable: true }))).toBe(false);
    // Legacy rows without review fields stay callable when the card says so.
    expect(isCallable(result({}, { callable: true }))).toBe(true);
  });

  it("the Callable chip counts and filters only settled facilities; held rows are never selectable", () => {
    const g = groupResults([ok, held, linkedOrphan, removed]);
    expect(g.eligible.map((r) => r.id)).toEqual(["r_ok", "r_link"]);
    expect(g.review.map((r) => r.id)).toEqual(["r_held"]);
    expect(filterOptions(g.eligible).route.find((x) => x.value === "callable")?.count).toBe(1);
    expect(applyFilters(g.eligible, { ...EMPTY_FILTERS, route: ["callable"] }).map((r) => r.id)).toEqual(["r_ok"]);
  });

  it("a held or linked record cannot be added to a campaign from its record, and says why", () => {
    expect(addBlockedReason({ status: "eligible", links: [] })).toBeNull();
    expect(addBlockedReason({ status: "needs_review", links: [] })).toBe("Held for review: confirm this site above before adding it to a campaign.");
    expect(addBlockedReason({ status: "linked", links: [{ facilityId: "fac_main", name: "Main (Fixture)", relation: "same_site", origin: "auto", isCanonical: true }] })).toBe(
      "Same site as Main (Fixture): add that record to a campaign instead.",
    );
    const html = tsxRenderer("src/components/campaigns/AddToCampaign.tsx")("AddToCampaign", { facilityIds: ["fac_held"], blockedReason: "Held for review: confirm this site above before adding it to a campaign." });
    expect(html).toMatch(/<button[^>]*class="btn\s+"[^>]*disabled=""[^>]*aria-describedby="([^"]+)-blocked"/);
    expect(html).toContain("Held for review: confirm this site above before adding it to a campaign.");
    const open = tsxRenderer("src/components/campaigns/AddToCampaign.tsx")("AddToCampaign", { facilityIds: ["fac_ok"] });
    expect(open).not.toContain("disabled");
    expect(open).toContain("btn-primary");
  });

  it("a campaign member held for review or linked never shows a callable number", () => {
    expect(memberReadiness(card())).toBe("callable");
    expect(memberReadiness(card({ reviewStatus: "needs_review", callable: true }))).toBe("held");
    expect(memberReadiness(card({ reviewStatus: "linked", callable: true }))).toBe("linked");
    expect(memberReadiness(card({ dnc: true, callable: false, reviewStatus: "needs_review" }))).toBe("dnc");
    expect(memberReadiness(card({ callable: false, bestPhone: null }))).toBe("needs_number");
  });
});

describe("P9: no numeric lead score in the rendered UI", () => {
  it("research, facility and campaign components never render a score, confidence or route rank", () => {
    const dirs = ["src/components/research", "src/components/facility", "src/components/campaigns"];
    for (const d of dirs) {
      for (const name of fs.readdirSync(path.join(ROOT, d)).filter((n) => n.endsWith(".tsx"))) {
        const src = fs.readFileSync(path.join(ROOT, d, name), "utf8");
        expect(src, `${d}/${name}`).not.toMatch(/\{[^}]*\b(?:score|routeScore|confidence)\b[^}]*\}/i);
      }
    }
    const row = tsxRenderer("src/components/research/MatchRows.tsx")("ResultRow", { r: BAYLINE, selected: false, isLast: false, onToggle: () => {}, onRemember: () => {}, dateFallback: null });
    expect(text(row)).not.toMatch(/\bscore\b|\d+\s*%|\b\d+\/100\b/i);
  });
});
