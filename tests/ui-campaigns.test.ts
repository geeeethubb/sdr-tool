import { describe, expect, it } from "vitest";
import type { CampaignSummary } from "../src/lib/api-types";
import { addedMessage, cleanCampaignName, sortCampaigns } from "../src/components/campaigns/messages";
import { fmtMinutes, metricsPath, pct } from "../src/components/calls/metricsFormat";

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

  it("cleans campaign names", () => {
    expect(cleanCampaignName("  East   Bay  ")).toBe("East Bay");
    expect(cleanCampaignName("   ")).toBeNull();
    expect(cleanCampaignName("x".repeat(200))?.length).toBe(120);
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
