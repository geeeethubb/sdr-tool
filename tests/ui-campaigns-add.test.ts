/**
 * Campaigns: after Add to campaign the rep sees the actual added / already-present / held counts, each held facility
 * named with its review reason, mapped duplicates in words, and a link to that campaign's call queue — membership
 * never changes silently. Empty Campaigns offers one next action; members show review status in words.
 */
import { describe, expect, it } from "vitest";
import type { AddMembersResponse } from "../src/lib/api-types";
import { addResultLine, addedMessage, heldLines, mappedMessage } from "../src/components/campaigns/messages";
import { campaignView, card, member } from "./ui-daily-workflow-fixtures";
import { tsxRenderer } from "./workflow-render-tsx";

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

const harbor = card({ id: "fac_harbor", name: "Harbor Provisions (Fixture) — Emeryville site", operatorName: "Harbor Provisions (Fixture)" });
const estuary = card({ id: "fac_estuary", name: "Estuary Kitting Co. (Fixture) — Alameda site", operatorName: "Estuary Kitting Co. (Fixture)" });
const campaign = campaignView([member(harbor, 1), member(estuary, 2)]);
const HELD: NonNullable<AddMembersResponse["held"]> = [
  { facilityId: "fac_dir", name: "Best 30 Wholesale Bakeries in Oakland (sample)", reason: "Directory page title, not a named site" },
];

describe("add result in words", () => {
  it("appends the held count only when the server held facilities back (existing strings unchanged)", () => {
    expect(addResultLine({ added: 2, alreadyPresent: 1, held: HELD, campaign })).toBe("Added 2 to East Bay snacks · 1 already in campaign · 1 held for review");
    expect(addResultLine({ added: 2, alreadyPresent: 0, held: [], campaign })).toBe(addedMessage({ added: 2, alreadyPresent: 0, campaign }));
    expect(addResultLine({ added: 2, alreadyPresent: 0, campaign })).toBe("Added 2 to East Bay snacks");
  });

  it("never claims facilities were already present when everything was held", () => {
    expect(addResultLine({ added: 0, alreadyPresent: 0, held: [...HELD, { ...HELD[0], facilityId: "x" }], campaign })).toBe("None added to East Bay snacks · 2 held for review");
    expect(addedMessage({ added: 0, alreadyPresent: 1, campaign })).toBe("Already in East Bay snacks");
  });

  it("names each held facility with its reason", () => {
    expect(heldLines(HELD)).toEqual(["Best 30 Wholesale Bakeries in Oakland (sample) — Directory page title, not a named site"]);
    expect(heldLines(undefined)).toEqual([]);
  });

  it("says which site a linked duplicate was counted as", () => {
    expect(mappedMessage({ mapped: [{ fromFacilityId: "fac_dup", toFacilityId: "fac_harbor" }], campaign })).toBe(
      "1 selected record is the same site as Harbor Provisions (Fixture) — Emeryville site, so it was counted once.",
    );
    expect(mappedMessage({ mapped: [{ fromFacilityId: "a", toFacilityId: "zz" }, { fromFacilityId: "b", toFacilityId: "zz" }], campaign })).toBe(
      "2 selected records are the same site as another record, so they were counted once.",
    );
    expect(mappedMessage({ mapped: [], campaign })).toBeNull();
    expect(mappedMessage({ campaign })).toBeNull();
  });
});

describe("AddResultNote markup", () => {
  const render = (result: Record<string, unknown>) => tsxRenderer("src/components/campaigns/AddToCampaign.tsx")("AddResultNote", { result, onDismiss: () => {} });

  it("shows counts, held facilities with reasons, mapped duplicates and Open call queue", () => {
    const html = render({ added: 2, alreadyPresent: 1, held: HELD, mapped: [{ fromFacilityId: "fac_dup", toFacilityId: "fac_harbor" }], campaign });
    const t = text(html);
    expect(t).toContain("Added 2 to East Bay snacks · 1 already in campaign · 1 held for review");
    expect(t).toContain("Held for review, not added.");
    expect(t).toContain("Best 30 Wholesale Bakeries in Oakland (sample) — Directory page title, not a named site");
    expect(t).toContain("same site as Harbor Provisions (Fixture) — Emeryville site");
    expect(html).toMatch(/<a [^>]*href="\/campaigns\/c1"[^>]*>Open call queue<\/a>/);
    expect(html).toContain('role="status"');
    expect(html).toMatch(/<button [^>]*>Dismiss<\/button>/);
  });

  it("positive control: a clean add has no held or duplicate lines", () => {
    const t = text(render({ added: 2, alreadyPresent: 0, campaign }));
    expect(t).toContain("Added 2 to East Bay snacks");
    expect(t).not.toContain("held for review");
    expect(t).not.toContain("same site");
    expect(t).toContain("Open call queue");
  });

  it("the trigger keeps its name and the dialog stays closed until opened", () => {
    const html = tsxRenderer("src/components/campaigns/AddToCampaign.tsx")("AddToCampaign", { facilityIds: ["fac_1"] });
    expect(html).toMatch(/<button[^>]*aria-haspopup="dialog"[^>]*aria-expanded="false"[^>]*>.*Add to campaign<\/button>/s);
    expect(html).not.toContain('role="dialog"');
  });
});

describe("Campaigns screens", () => {
  it("no campaigns yet: one next action, creating an empty campaign behind a disclosure", () => {
    const html = tsxRenderer("src/components/campaigns/CampaignList.tsx")("CampaignsEmpty", { createForm: "FORM" });
    expect(html.match(/class="btn btn-primary"/g)).toHaveLength(1);
    expect(html).toMatch(/<a [^>]*href="\/research"[^>]*>Find facilities in Research<\/a>/);
    expect(html).toMatch(/<details class="disclosure"><summary>Create an empty campaign<\/summary>/);
  });

  it("members show review status and the reason in words, and do-not-contact / needs-a-number as words", () => {
    const held = card({
      id: "fac_held",
      name: "Interactive Properties Map (sample)",
      reviewStatus: "needs_review",
      reviewReasons: [{ code: "directory_or_map_page", text: "Map page; no operator named." }],
    });
    const dnc = card({ id: "fac_dnc", name: "Do-not-call Foods (sample)", dnc: true });
    const html = tsxRenderer("src/components/campaigns/CampaignMembers.tsx")("CampaignMembers", {
      campaign: campaignView([member(held, 1), member(dnc, 2), member(estuary, 3)]),
      onChange: () => {},
    });
    const t = text(html);
    expect(t).toContain("Needs review");
    expect(t).toContain("Map page; no operator named.");
    expect(t).toContain("Do not contact");
    expect(t).toContain("Needs a number");
    expect(t).toContain("Fixture (test data)");
    expect(html).not.toMatch(/\bscore\b/i);
  });
});
