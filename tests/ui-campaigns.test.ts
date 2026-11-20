import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { CampaignSummary } from "../src/lib/api-types";
import { CAMPAIGN_NAME_MAX } from "../src/lib/types";
import { addedMessage, cleanCampaignName, sortCampaigns } from "../src/components/campaigns/messages";
import { fmtMinutes, metricsPath, pct } from "../src/components/calls/metricsFormat";
import { tsxRenderer } from "./workflow-render-tsx";

const read = (rel: string) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

function camp(over: Partial<CampaignSummary>): CampaignSummary {
  return {
    id: "c",
    name: "C",
    description: null,
    status: "active",
    memberCount: 0,
    callableCount: 0,
    attemptCount: 0,
    lastActivityAt: null,
    createdAt: "2026-11-01T00:00:00Z",
    updatedAt: "2026-11-01T00:00:00Z",
    ...over,
  };
}

describe("Add to campaign confirmation", () => {
  it("reports added and already-present counts", () => {
    expect(addedMessage({ added: 3, alreadyPresent: 1, campaign: { name: "East Bay snacks" } })).toBe("Added 3 to East Bay snacks · 1 already in campaign");
    expect(addedMessage({ added: 2, alreadyPresent: 0, campaign: { name: "X" } })).toBe("Added 2 to X");
    expect(addedMessage({ added: 0, alreadyPresent: 1, campaign: { name: "X" } })).toBe("Already in X");
    expect(addedMessage({ added: 0, alreadyPresent: 4, campaign: { name: "X" } })).toBe("All 4 already in X");
  });

  it("lists active campaigns, most recently used first", () => {
    const list = sortCampaigns([
      camp({ id: "old", name: "Old", updatedAt: "2026-11-01T00:00:00Z" }),
      camp({ id: "arch", name: "Archived", status: "archived", updatedAt: "2026-11-30T00:00:00Z" }),
      camp({ id: "called", name: "Called", lastActivityAt: "2026-11-17T00:00:00Z" }),
      camp({ id: "new", name: "New", updatedAt: "2026-11-10T00:00:00Z" }),
    ]);
    expect(list.map((c) => c.id)).toEqual(["called", "new", "old"]);
  });

  it("cleans campaign names to the one limit the server enforces (K26: 80 characters)", () => {
    expect(CAMPAIGN_NAME_MAX).toBe(80);
    expect(cleanCampaignName("  Harbor   snacks  ")).toBe("Harbor snacks");
    expect(cleanCampaignName("   ")).toBeNull();
    expect(cleanCampaignName(null)).toBeNull();
    expect(cleanCampaignName("x".repeat(200))?.length).toBe(CAMPAIGN_NAME_MAX);
    // A cut never leaves a trailing space.
    expect(cleanCampaignName(`${"x".repeat(79)} yz`)).toBe("x".repeat(79));
  });

  it("the picker, the Campaigns form and the name helper all use CAMPAIGN_NAME_MAX (no other client limit)", () => {
    for (const rel of ["src/components/campaigns/AddToCampaign.tsx", "src/components/campaigns/CampaignList.tsx", "src/components/campaigns/messages.ts"]) {
      const src = read(rel);
      expect(src, rel).toContain("CAMPAIGN_NAME_MAX");
      expect(src, rel).not.toMatch(/maxLength=\{1[0-9]{2}\}|slice\(0, 1[0-9]{2}\)/);
    }
    const picker = tsxRenderer("src/components/campaigns/AddToCampaign.tsx")("CampaignPicker", {
      titleId: "t",
      nameId: "n",
      count: 1,
      preview: { suggestedName: "X", fromSearch: null, newCampaign: { campaignId: null, willAdd: 1, alreadyPresent: 0, alreadyPresentFacilityIds: [], held: [], mapped: [], facilities: [], unknown: [], noted: {} }, campaigns: [] },
      name: "X",
      onName: () => {},
      busy: null,
      onAdd: () => {},
      onCreate: () => {},
      onCancel: () => {},
    });
    expect(picker).toMatch(/<input[^>]*maxLength="80"|<input[^>]*maxlength="80"/i);
  });
});

describe("metrics formatting", () => {
  it("shows rates with denominators and a dash for zero", () => {
    expect(pct(12, 40)).toBe("30%");
    expect(pct(1, 30)).toBe("3.3%");
    expect(pct(0, 5)).toBe("0%");
    expect(pct(0, 0)).toBe("—");
  });

  it("formats research-to-first-dial minutes", () => {
    expect(fmtMinutes(null)).toBe("—");
    expect(fmtMinutes(35)).toBe("35 min");
    expect(fmtMinutes(125)).toBe("2 h 5 min");
    expect(fmtMinutes(120)).toBe("2 h");
    expect(fmtMinutes(60 * 24 * 3 + 60 * 4)).toBe("3 d 4 h");
  });

  it("builds the metrics query for a range", () => {
    const now = new Date("2026-11-18T17:00:00Z");
    expect(metricsPath("all", now)).toBe("/api/metrics");
    expect(metricsPath("7d", now)).toBe(`/api/metrics?from=${encodeURIComponent("2026-11-11T17:00:00.000Z")}`);
    expect(metricsPath("today", now)).toMatch(/^\/api\/metrics\?from=/);
  });
});

describe("Campaigns list: callbacks due (K11)", () => {
  const table = (list: CampaignSummary[]) => tsxRenderer("src/components/campaigns/CampaignList.tsx")("CampaignTable", { list });

  it("2 due: a Callbacks due column with the count, linking to that campaign's queue", () => {
    const html = table([camp({ id: "c_due", name: "Bakeries", dueCallbackCount: 2 }), camp({ id: "c_none", name: "Coffee", dueCallbackCount: 0 })]);
    expect(html).toMatch(/<th scope="col"[^>]*>Callbacks due<\/th>/);
    const cell = html.match(/<a [^>]*data-field="callbacks-due"[^>]*>[\s\S]*?<\/a>/g) ?? [];
    expect(cell).toHaveLength(1);
    expect(cell[0]).toContain('href="/campaigns/c_due"');
    expect(text(cell[0] ?? "")).toBe("2 callbacks due in Bakeries");
  });

  it("0 due anywhere: no column, nothing shown", () => {
    const html = table([camp({ id: "c1", dueCallbackCount: 0 }), camp({ id: "c2" })]);
    expect(html).not.toContain("Callbacks due");
    expect(html).not.toContain('data-field="callbacks-due"');
  });
});
